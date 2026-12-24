const PAWA_BASE = "https://www.betpawa.ng";
const PAWA_GAME_ID = 127243;
const PAWA_GAME_URL = `${PAWA_BASE}/virtual-lobby/game/${PAWA_GAME_ID}?redirectBack=%2Fvirtual-lobby%2Fcategory%2Fpopular`;
const PAWA_LOBBY_URL = `${PAWA_BASE}/virtual-lobby/category/popular`;

const PAWA_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  "X-Pawa-Brand": "betpawa-nigeria",
  Accept: "application/json",
  "Content-Type": "application/json",
  Referer: PAWA_GAME_URL,
  Origin: PAWA_BASE,
};

const CACHE_TTL_MS = 60_000;

interface RawGameImage {
  url?: string;
  size?: string;
}

interface RawAggregatorGame {
  id?: number;
  name?: string;
  provider?: string;
  providerGameId?: string;
  images?: RawGameImage[];
}

export interface Pawa2LobbyGame {
  id: number;
  name: string;
  provider: string;
  providerGameId: string;
  thumbnailUrl: string;
  launchPageUrl: string;
  isPrimary: boolean;
}

export interface Pawa2FeedProbe {
  realLaunchStatus: number | null;
  realLaunchCode: string;
  demoLaunchStatus: number | null;
  demoLaunchCode: string;
  hasPublicOddsFeed: false;
  hasPublicResultsFeed: false;
}

export interface Pawa2StatusResponse {
  fetchedAtIso: string;
  sourceName: string;
  lobbyUrl: string;
  totalLobbyGames: number;
  providerSummary: string[];
  primaryGame: Pawa2LobbyGame | null;
  kironGames: Pawa2LobbyGame[];
  feedProbe: Pawa2FeedProbe;
  stale: boolean;
}

function resolveImageUrl(images: RawGameImage[] | undefined): string {
  if (!Array.isArray(images) || images.length === 0) return "";
  const external = images.find((img) => typeof img.url === "string" && /^https?:\/\//i.test(img.url));
  if (external?.url) return external.url;
  const first = images[0]?.url ?? "";
  if (!first) return "";
  if (first.startsWith("/")) return `${PAWA_BASE}${first}`;
  return first;
}

function mapGame(raw: RawAggregatorGame): Pawa2LobbyGame | null {
  if (typeof raw.id !== "number" || !raw.name) return null;
  const isPrimary = raw.id === PAWA_GAME_ID;
  return {
    id: raw.id,
    name: raw.name.trim(),
    provider: String(raw.provider ?? "unknown").trim(),
    providerGameId: String(raw.providerGameId ?? "").trim(),
    thumbnailUrl: resolveImageUrl(raw.images),
    launchPageUrl: `${PAWA_BASE}/virtual-lobby/game/${raw.id}?redirectBack=%2Fvirtual-lobby%2Fcategory%2Fpopular`,
    isPrimary,
  };
}

async function fetchJsonWithTimeout(url: string, init: RequestInit, timeoutMs = 8_000): Promise<{
  status: number;
  data: Record<string, unknown> | null;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let data: Record<string, unknown> | null = null;
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      data = null;
    }
    return { status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

let cachedResponse: Pawa2StatusResponse | null = null;
let cachedAtMs = 0;
let inFlight: Promise<Pawa2StatusResponse> | null = null;

async function fetchLivePawa2Status(): Promise<Pawa2StatusResponse> {
  const lookupRes = await fetchJsonWithTimeout(`${PAWA_BASE}/api/integration/v3/aggregator/games/lookup`, {
    method: "POST",
    headers: PAWA_HEADERS,
    body: JSON.stringify({ lobbyType: "VIRTUALS", ids: [PAWA_GAME_ID] }),
  });

  const rawPrimaryList = Array.isArray(lookupRes.data?.result)
    ? (lookupRes.data.result as RawAggregatorGame[])
    : [];
  const primaryGame = rawPrimaryList.map(mapGame).find((g): g is Pawa2LobbyGame => Boolean(g)) ?? null;

  const allGamesMap = new Map<number, RawAggregatorGame>();
  let totalLobbyGames = 0;
  for (const skip of [0, 30, 60]) {
    const pageRes = await fetchJsonWithTimeout(`${PAWA_BASE}/api/integration/v3/aggregator/games`, {
      method: "POST",
      headers: PAWA_HEADERS,
      body: JSON.stringify({ lobbyType: "VIRTUALS", limit: 30, skip }),
    });
    if (typeof pageRes.data?.totalCount === "number" && pageRes.data.totalCount > totalLobbyGames) {
      totalLobbyGames = pageRes.data.totalCount;
    }
    const items = Array.isArray(pageRes.data?.result)
      ? (pageRes.data.result as RawAggregatorGame[])
      : [];
    for (const item of items) {
      if (typeof item.id === "number") {
        allGamesMap.set(item.id, item);
      }
    }
    if (items.length < 30) break;
  }

  const allGames = [...allGamesMap.values()];
  const providerSummary = [
    ...new Set(allGames.map((g) => String(g.provider ?? "").trim()).filter(Boolean)),
  ].sort();

  const kironGames = allGames
    .filter((g) => String(g.provider ?? "").toLowerCase() === "kiron")
    .map(mapGame)
    .filter((g): g is Pawa2LobbyGame => Boolean(g))
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name));

  if (primaryGame && !kironGames.some((g) => g.id === primaryGame.id)) {
    kironGames.unshift(primaryGame);
  }

  const [realProbe, demoProbe] = await Promise.all([
    fetchJsonWithTimeout(`${PAWA_BASE}/api/integration/v3/launch-url`, {
      method: "POST",
      headers: PAWA_HEADERS,
      body: JSON.stringify({
        gameId: PAWA_GAME_ID,
        lobbyUrl: PAWA_LOBBY_URL,
        mode: "REAL",
        currency: "NGN",
      }),
    }).catch(() => ({ status: 0, data: null })),
    fetchJsonWithTimeout(`${PAWA_BASE}/api/integration/v3/launch-url`, {
      method: "POST",
      headers: PAWA_HEADERS,
      body: JSON.stringify({
        gameId: PAWA_GAME_ID,
        lobbyUrl: PAWA_LOBBY_URL,
        mode: "DEMO",
      }),
    }).catch(() => ({ status: 0, data: null })),
  ]);

  const realLaunchCode =
    typeof realProbe.data?.error === "string"
      ? realProbe.data.error
      : realProbe.status === 200
        ? "OK"
        : "UNAVAILABLE";

  const demoLaunchCode =
    typeof demoProbe.data?.error === "string"
      ? demoProbe.data.error
      : demoProbe.status === 200
        ? "OK"
        : "UNAVAILABLE";

  return {
    fetchedAtIso: new Date().toISOString(),
    sourceName: "Pawa Virtual Lobby",
    lobbyUrl: PAWA_LOBBY_URL,
    totalLobbyGames: totalLobbyGames || allGames.length,
    providerSummary,
    primaryGame,
    kironGames,
    feedProbe: {
      realLaunchStatus: realProbe.status || null,
      realLaunchCode,
      demoLaunchStatus: demoProbe.status || null,
      demoLaunchCode,
      hasPublicOddsFeed: false,
      hasPublicResultsFeed: false,
    },
    stale: false,
  };
}

export async function getPawa2Status(forceRefresh = false): Promise<Pawa2StatusResponse> {
  const now = Date.now();
  if (!forceRefresh && cachedResponse && now - cachedAtMs < CACHE_TTL_MS) {
    return cachedResponse;
  }
  if (!forceRefresh && inFlight) {
    return inFlight;
  }

  const task = fetchLivePawa2Status()
    .then((result) => {
      cachedResponse = result;
      cachedAtMs = Date.now();
      return result;
    })
    .catch((err) => {
      if (cachedResponse) {
        return { ...cachedResponse, stale: true };
      }
      throw err;
    })
    .finally(() => {
      if (inFlight === task) {
        inFlight = null;
      }
    });

  inFlight = task;
  return task;
}
