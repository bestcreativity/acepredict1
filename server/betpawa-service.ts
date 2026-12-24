const BETPAWA_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  "X-Pawa-Brand": "betpawa-nigeria",
  "Content-Type": "application/json",
  Accept: "application/json",
};

export interface BetPawaPrice {
  id: string;
  name: string;
  typeId: string;
  odds: number;
  suspended: boolean;
  handicap?: string;
  specifier?: Record<string, string>;
}

export interface BetPawaMarket {
  marketTypeId: string;
  marketName: string;
  prices: Array<{
    priceId: string;
    typeId: string;
    name: string;
    odds: number;
    handicap?: string;
    specifier?: Record<string, string>;
  }>;
}

export interface BetPawaEvent {
  id: string;
  sportradarId: string | null;
  homeTeam: string;
  awayTeam: string;
  league: string;
  country: string;
  startUtcIso: string;
  isLive: boolean;
  markets: BetPawaMarket[];
}

export interface BetPawaBookedResult {
  shareCode: string;
  shareUrl: string;
  eventUrl: string;
  legsCount: number;
}

const PREMATCH_TTL_MS = 90_000;
const LIVE_TTL_MS = 5_000;

let prematchCache: { fetchedAt: number; events: BetPawaEvent[] } | null = null;
let liveCache: { fetchedAt: number; events: BetPawaEvent[] } | null = null;
let prematchInflight: Promise<BetPawaEvent[]> | null = null;
let liveInflight: Promise<BetPawaEvent[]> | null = null;

function splitTeams(ev: any): [string, string] | null {
  const parts: any[] = Array.isArray(ev?.participants) ? ev.participants : [];
  const p1 = parts.find((p) => Number(p?.position) === 1)?.name;
  const p2 = parts.find((p) => Number(p?.position) === 2)?.name;
  if (p1 && p2) return [String(p1).trim(), String(p2).trim()];

  const name = String(ev?.name ?? "");
  const split = name.split(/\s+-\s+/);
  if (split.length < 2) return null;
  if (split.length === 2) return [split[0].trim(), split[1].trim()];
  const mid = Math.floor(split.length / 2);
  return [split.slice(0, mid).join(" - ").trim(), split.slice(mid).join(" - ").trim()];
}

function parseBetPawaMarkets(rawMarkets: unknown): BetPawaMarket[] {
  if (!Array.isArray(rawMarkets)) return [];
  const out: BetPawaMarket[] = [];

  for (const m of rawMarkets as any[]) {
    const marketTypeId = String(m?.marketType?.id ?? "");
    const marketName = String(m?.marketType?.name ?? "");
    if (!marketTypeId) continue;

    const rows = Array.isArray(m?.row) ? m.row : [];
    const prices: BetPawaMarket["prices"] = [];

    for (const row of rows) {
      const rowSpec =
        row?.specifier && typeof row.specifier === "object" ? row.specifier : undefined;
      const rawPrices = Array.isArray(row?.prices) ? row.prices : [];
      for (const p of rawPrices) {
        if (p?.suspended === true) continue;
        const odds = Number(p?.odds);
        if (!Number.isFinite(odds) || odds <= 1.01) continue;
        const priceId = String(p?.id ?? "");
        const typeId = String(p?.typeId ?? "");
        if (!priceId || !typeId) continue;

        const priceSpec =
          p?.specifier && typeof p.specifier === "object" ? p.specifier : rowSpec;
        prices.push({
          priceId,
          typeId,
          name: String(p?.name ?? ""),
          odds,
          handicap: p?.handicap != null ? String(p.handicap) : undefined,
          specifier: priceSpec,
        });
      }
    }

    if (prices.length > 0) {
      out.push({ marketTypeId, marketName, prices });
    }
  }

  return out;
}

function mapRawEvent(ev: any, isLive: boolean): BetPawaEvent | null {
  const id = String(ev?.id ?? "");
  if (!id) return null;
  const teams = splitTeams(ev);
  if (!teams) return null;

  const markets = parseBetPawaMarkets(ev?.markets);
  if (markets.length === 0) return null;

  const widgets = Array.isArray(ev?.widgets) ? ev.widgets : [];
  const srWidget = widgets.find((w: any) => String(w?.type ?? "") === "SPORTRADAR");
  const sportradarId = srWidget?.id ? String(srWidget.id) : null;

  const regionName = String(ev?.region?.name ?? "").trim();
  const compName = String(ev?.competition?.name ?? "").trim();
  const league = regionName && compName ? `${regionName} · ${compName}` : compName || regionName || "Football";

  return {
    id,
    sportradarId,
    homeTeam: teams[0],
    awayTeam: teams[1],
    league,
    country: regionName,
    startUtcIso: String(ev?.startTime ?? new Date().toISOString()),
    isLive,
    markets,
  };
}

async function fetchEventsByQuery(qObj: unknown, timeoutMs = 10_000): Promise<any[]> {
  try {
    const url = `https://www.betpawa.ng/api/sportsbook/v4/events/lists/by-queries?q=${encodeURIComponent(
      JSON.stringify(qObj),
    )}`;
    const res = await fetch(url, {
      headers: BETPAWA_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    return Array.isArray(data?.responses) ? data.responses : [];
  } catch {
    return [];
  }
}

export async function fetchBetPawaLiveEvents(forceRefresh = false): Promise<BetPawaEvent[]> {
  const now = Date.now();
  if (!forceRefresh && liveCache && now - liveCache.fetchedAt < LIVE_TTL_MS) {
    return liveCache.events;
  }
  if (!forceRefresh && liveInflight) {
    return liveInflight;
  }

  const run = async (): Promise<BetPawaEvent[]> => {
    const query = {
      queries: [
        {
          query: { eventType: "LIVE", categories: ["2"], hasOdds: true },
          view: { marketTypes: ["3743", "4693", "3795", "5000", "4703", "3774"] },
          sort: { startTime: "ASC" },
          take: 100,
          skip: 0,
        },
        {
          query: { eventType: "LIVE", categories: ["2"], hasOdds: true },
          view: { marketTypes: ["3743", "4693", "3795", "5000", "4703", "3774"] },
          sort: { startTime: "ASC" },
          take: 100,
          skip: 100,
        },
      ],
    };

    const batches = await fetchEventsByQuery(query, 8_000);
    const byId = new Map<string, BetPawaEvent>();
    for (const b of batches) {
      const list = Array.isArray(b?.responses) ? b.responses : [];
      for (const raw of list) {
        const mapped = mapRawEvent(raw, true);
        if (mapped && !byId.has(mapped.id)) {
          byId.set(mapped.id, mapped);
        }
      }
    }

    const events = Array.from(byId.values());
    liveCache = { fetchedAt: Date.now(), events };
    return events;
  };

  liveInflight = run().finally(() => {
    liveInflight = null;
  });
  return liveInflight;
}

export async function fetchBetPawaPrematchEvents(forceRefresh = false): Promise<BetPawaEvent[]> {
  const now = Date.now();
  if (!forceRefresh && prematchCache && now - prematchCache.fetchedAt < PREMATCH_TTL_MS) {
    return prematchCache.events;
  }
  if (!forceRefresh && prematchInflight) {
    return prematchInflight;
  }

  const run = async (): Promise<BetPawaEvent[]> => {
    const viewMkts = { marketTypes: ["3743", "4693", "3795", "5000", "4703", "3774"] };
    const query = {
      queries: [
        {
          query: { eventType: "UPCOMING", categories: ["2"], hasOdds: true },
          view: viewMkts,
          sort: { startTime: "ASC" },
          take: 100,
          skip: 0,
        },
        {
          query: { eventType: "UPCOMING", categories: ["2"], hasOdds: true },
          view: viewMkts,
          sort: { startTime: "ASC" },
          take: 100,
          skip: 100,
        },
        {
          query: { eventType: "UPCOMING", categories: ["2"], hasOdds: true },
          view: viewMkts,
          sort: { startTime: "ASC" },
          take: 100,
          skip: 200,
        },
        {
          query: { eventType: "UPCOMING", categories: ["2"], hasOdds: true },
          view: viewMkts,
          sort: { startTime: "ASC" },
          take: 100,
          skip: 300,
        },
      ],
    };

    const batches = await fetchEventsByQuery(query, 10_000);
    const byId = new Map<string, BetPawaEvent>();
    for (const b of batches) {
      const list = Array.isArray(b?.responses) ? b.responses : [];
      for (const raw of list) {
        const mapped = mapRawEvent(raw, false);
        if (mapped && !byId.has(mapped.id)) {
          byId.set(mapped.id, mapped);
        }
      }
    }

    const events = Array.from(byId.values());
    prematchCache = { fetchedAt: Date.now(), events };
    return events;
  };

  prematchInflight = run().finally(() => {
    prematchInflight = null;
  });
  return prematchInflight;
}

export async function fetchBetPawaEvents(liveOnly = false): Promise<BetPawaEvent[]> {
  if (liveOnly) {
    return fetchBetPawaLiveEvents(true);
  }
  const [live, prematch] = await Promise.all([
    fetchBetPawaLiveEvents(false),
    fetchBetPawaPrematchEvents(false),
  ]);
  const byId = new Map<string, BetPawaEvent>();
  for (const e of live) byId.set(e.id, e);
  for (const e of prematch) {
    if (!byId.has(e.id)) byId.set(e.id, e);
  }
  return Array.from(byId.values());
}

export async function fetchBetPawaFullMarkets(eventId: string): Promise<BetPawaMarket[]> {
  try {
    const res = await fetch(`https://www.betpawa.ng/api/sportsbook/v4/events/${encodeURIComponent(eventId)}`, {
      headers: BETPAWA_HEADERS,
      signal: AbortSignal.timeout(7_000),
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    return parseBetPawaMarkets(data?.markets);
  } catch {
    return [];
  }
}

export async function postBetPawaBookingCode(
  priceIds: string[],
  fallbackEventId?: string,
): Promise<BetPawaBookedResult> {
  const numericSelections = priceIds
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id) && id > 0);

  if (numericSelections.length === 0) {
    throw new Error("Missing valid betPawa selection price IDs.");
  }

  const payload = {
    selections: {
      selections: numericSelections.map((id) => ({
        type: "SINGLE",
        selections: [id],
      })),
    },
  };

  const res = await fetch("https://www.betpawa.ng/api/sportsbook/v3/booking-number", {
    method: "POST",
    headers: BETPAWA_HEADERS,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8_000),
  });

  const json: any = await res.json().catch(() => null);
  if (!res.ok || !json?.code) {
    const errMsg =
      json?.error === "SPORTSBOOK_WRONG_SELECTION"
        ? "betPawa paused or changed odds for this selection."
        : json?.error || `betPawa booking request failed (${res.status}).`;
    const err = new Error(errMsg) as Error & { statusCode?: number };
    err.statusCode = 502;
    throw err;
  }

  const shareCode = String(json.code);
  const shareUrl = `https://www.betpawa.ng/share-betslip/${encodeURIComponent(shareCode)}`;
  const eventUrl = fallbackEventId
    ? `https://www.betpawa.ng/event/${encodeURIComponent(fallbackEventId)}`
    : "https://www.betpawa.ng/";

  return {
    shareCode,
    shareUrl,
    eventUrl,
    legsCount: numericSelections.length,
  };
}
