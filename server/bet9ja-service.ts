const BET9JA_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  Accept: "application/json, text/plain, */*",
  Referer: "https://sports.bet9ja.com/",
};

const BET9JA_BOOK_HEADERS: Record<string, string> = {
  ...BET9JA_HEADERS,
  Origin: "https://sports.bet9ja.com",
  "Content-Type": "application/x-www-form-urlencoded",
};

const BET9JA_CACHE_VERSION = "1.333.2.253";

export interface Bet9jaEvent {
  id: number;
  code: string;
  groupId: number;
  superGroupId: number;
  homeTeam: string;
  awayTeam: string;
  league: string;
  country: string;
  startUtcIso: string;
  startDateRaw: string;
  isLive: boolean;
  oddsMap: Record<string, number>;
}

export interface Bet9jaBookLegInput {
  eventId: number;
  selectionKey: string; // e.g. "S_1X2_1" or "LIVES_OU@2.5_O"
  odds: number;
  stakeNgn: number;
}

export interface Bet9jaBookedResult {
  shareCode: string;
  shareUrl: string;
  mobileUrl: string;
  couponId: number | null;
  totalOdds: string;
  legsCount: number;
}

const PREMATCH_TTL_MS = 90_000;
const LIVE_TTL_MS = 5_000;

let prematchCache: { fetchedAt: number; events: Bet9jaEvent[] } | null = null;
let liveCache: { fetchedAt: number; events: Bet9jaEvent[] } | null = null;
let prematchInflight: Promise<Bet9jaEvent[]> | null = null;
let liveInflight: Promise<Bet9jaEvent[]> | null = null;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function splitBet9jaTeams(ds: string): [string, string] | null {
  const parts = ds.split(/\s+-\s+/);
  if (parts.length < 2) return null;
  if (parts.length === 2) {
    return [parts[0].trim(), parts[1].trim()];
  }
  const mid = Math.floor(parts.length / 2);
  return [parts.slice(0, mid).join(" - ").trim(), parts.slice(mid).join(" - ").trim()];
}

function parsePrematchOdds(rawO: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!rawO || typeof rawO !== "object") return out;
  for (const [k, v] of Object.entries(rawO as Record<string, unknown>)) {
    const num = typeof v === "number" ? v : parseFloat(String(v));
    if (Number.isFinite(num) && num > 1.01) {
      out[k] = num;
    }
  }
  return out;
}

function parseLiveOdds(rawOd: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!rawOd || typeof rawOd !== "object") return out;
  for (const [k, v] of Object.entries(rawOd as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const item = v as { v?: unknown; a?: boolean; s?: number };
    if (item.a === false) continue;
    if (item.s != null && item.s !== 0) continue;
    const num = typeof item.v === "number" ? item.v : parseFloat(String(item.v));
    if (Number.isFinite(num) && num > 1.01) {
      out[k] = num;
    }
  }
  return out;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 10_000): Promise<any | null> {
  try {
    const res = await fetch(url, {
      headers: BET9JA_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function fetchBet9jaLiveEvents(forceRefresh = false): Promise<Bet9jaEvent[]> {
  const now = Date.now();
  if (!forceRefresh && liveCache && now - liveCache.fetchedAt < LIVE_TTL_MS) {
    return liveCache.events;
  }
  if (!forceRefresh && liveInflight) {
    return liveInflight;
  }

  const run = async (): Promise<Bet9jaEvent[]> => {
    const json = await fetchJsonWithTimeout(
      "https://sports.bet9ja.com/desktop/feapi/PalimpsestLiveAjax/GetLiveEventsV3?SID=3000001&DISP=0",
      9_000,
    );
    if (json?.R !== "OK" || !json?.D) return [];

    const rawGroups: Record<string, { G_DESC?: string; SG_DESC?: string }> = json.D.G ?? {};
    const rawEvents = json.D.E && typeof json.D.E === "object" ? Object.values(json.D.E) : [];
    const events: Bet9jaEvent[] = [];

    for (const item of rawEvents as any[]) {
      if (!item?.ID || !item?.DS) continue;
      // Skip virtual / eSoccer / zoom simulation feeds (e.g., PRV 60 or player handle parens like "(Pascal)")
      if (Number(item.PRV) === 60) continue;
      const ds = String(item.DS);
      const teams = splitBet9jaTeams(ds);
      if (!teams) continue;

      const grpInfo = rawGroups[String(item.SGID ?? item.GID)] ?? rawGroups[String(item.GID)] ?? {};
      const groupId = Number(item.GID || 0);
      const superGroupId = Number(String(item.SGID ?? "0").split("_").pop() || 0);
      const oddsMap = parseLiveOdds(item.EOD?.OD);
      if (Object.keys(oddsMap).length === 0) continue;

      const startIso = String(item.STARTDATEUTC ?? "").trim() || new Date().toISOString();
      const startRaw = String(item.STARTDATE ?? "").trim();

      events.push({
        id: Number(item.ID),
        code: String(item.C ?? ""),
        groupId,
        superGroupId,
        homeTeam: teams[0],
        awayTeam: teams[1],
        league: String(item.GN ?? grpInfo.G_DESC ?? "Live Football"),
        country: String(item.SG ?? grpInfo.SG_DESC ?? ""),
        startUtcIso: startIso,
        startDateRaw: startRaw,
        isLive: true,
        oddsMap,
      });
    }

    liveCache = { fetchedAt: Date.now(), events };
    return events;
  };

  liveInflight = run().finally(() => {
    liveInflight = null;
  });
  return liveInflight;
}

export async function fetchBet9jaPrematchEvents(forceRefresh = false): Promise<Bet9jaEvent[]> {
  const now = Date.now();
  if (!forceRefresh && prematchCache && now - prematchCache.fetchedAt < PREMATCH_TTL_MS) {
    return prematchCache.events;
  }
  if (!forceRefresh && prematchInflight) {
    return prematchInflight;
  }

  const run = async (): Promise<Bet9jaEvent[]> => {
    const sportsJson = await fetchJsonWithTimeout(
      "https://sports.bet9ja.com/desktop/feapi/PalimpsestAjax/GetSports?DISP=0",
      10_000,
    );
    const soccerNode = sportsJson?.D?.PAL?.["1"];
    if (!soccerNode?.SG) return [];

    const candidateGroups: Array<{
      gid: string;
      sgid: string;
      country: string;
      league: string;
      priority: number;
      next24hCount: number;
    }> = [];

    for (const [sgid, sgRaw] of Object.entries(soccerNode.SG as Record<string, any>)) {
      const country = String(sgRaw?.SG_DESC ?? "");
      const sgPrio = Number(sgRaw?.P ?? 999);
      const groupsObj = sgRaw?.G && typeof sgRaw.G === "object" ? sgRaw.G : {};
      for (const [gid, gRaw] of Object.entries(groupsObj as Record<string, any>)) {
        const tf = Array.isArray(gRaw?.TF) ? gRaw.TF : [];
        const next24h = Number(tf[3] ?? 0);
        const total = Number(gRaw?.NUM ?? 0);
        if (next24h <= 0 && total <= 0) continue;
        candidateGroups.push({
          gid,
          sgid,
          country,
          league: String(gRaw?.G_DESC ?? ""),
          priority: sgPrio * 1000 + Number(gRaw?.P ?? 999),
          next24hCount: next24h || total,
        });
      }
    }

    // Sort by Bet9ja priority (top leagues & active 24h fixtures first) and fetch top 42 groups in fast batches
    candidateGroups.sort((a, b) => {
      const aToday = a.next24hCount > 0 ? 0 : 1;
      const bToday = b.next24hCount > 0 ? 0 : 1;
      if (aToday !== bToday) return aToday - bToday;
      return a.priority - b.priority;
    });

    const targetGroups = candidateGroups.slice(0, 42);
    const eventsById = new Map<number, Bet9jaEvent>();

    for (let i = 0; i < targetGroups.length; i += 10) {
      const batch = targetGroups.slice(i, i + 10);
      await Promise.all(
        batch.map(async (g) => {
          const grpJson = await fetchJsonWithTimeout(
            `https://sports.bet9ja.com/desktop/feapi/PalimpsestAjax/GetEventsInGroupV2?DISP=0&GROUPID=${encodeURIComponent(
              g.gid,
            )}&GROUPMARKETID=1&EVENTID=0`,
            8_000,
          );
          const rows = Array.isArray(grpJson?.D?.E) ? grpJson.D.E : [];
          for (const ev of rows) {
            if (!ev?.ID || !ev?.DS) continue;
            const teams = splitBet9jaTeams(String(ev.DS));
            if (!teams) continue;
            const oddsMap = parsePrematchOdds(ev.O);
            if (Object.keys(oddsMap).length === 0) continue;

            const id = Number(ev.ID);
            if (eventsById.has(id)) continue;

            eventsById.set(id, {
              id,
              code: String(ev.C ?? ""),
              groupId: Number(ev.GID || g.gid || 0),
              superGroupId: Number(ev.SGID || g.sgid || 0),
              homeTeam: teams[0],
              awayTeam: teams[1],
              league: String(ev.GN ?? g.league),
              country: String(ev.SG ?? g.country),
              startUtcIso: String(ev.STARTDATEUTC ?? "").trim() || new Date().toISOString(),
              startDateRaw: String(ev.STARTDATE ?? "").trim(),
              isLive: false,
              oddsMap,
            });
          }
        }),
      );
    }

    const events = Array.from(eventsById.values());
    prematchCache = { fetchedAt: Date.now(), events };
    return events;
  };

  prematchInflight = run().finally(() => {
    prematchInflight = null;
  });
  return prematchInflight;
}

export async function fetchBet9jaEvents(liveOnly = false): Promise<Bet9jaEvent[]> {
  if (liveOnly) {
    return fetchBet9jaLiveEvents(true);
  }

  const [live, prematch] = await Promise.all([
    fetchBet9jaLiveEvents(false),
    fetchBet9jaPrematchEvents(false),
  ]);

  const byId = new Map<number, Bet9jaEvent>();
  for (const ev of [...live, ...prematch]) {
    if (!byId.has(ev.id)) byId.set(ev.id, ev);
  }
  return Array.from(byId.values());
}

export async function fetchBet9jaFullMarkets(
  eventId: number,
  isLive: boolean,
): Promise<Record<string, number>> {
  const endpoint = isLive
    ? `https://sports.bet9ja.com/desktop/feapi/PalimpsestLiveAjax/GetLiveEventV2?EVENTID=${eventId}&DISP=0`
    : `https://sports.bet9ja.com/desktop/feapi/PalimpsestAjax/GetEvent?DISP=0&EVENTID=${eventId}`;

  const json = await fetchJsonWithTimeout(endpoint, 8_000);
  if (json?.R !== "OK" || !json?.D) return {};

  if (isLive) {
    return parseLiveOdds(json.D.O ?? json.D.E?.EOD?.OD);
  }
  return parsePrematchOdds(json.D.O);
}

export async function postBet9jaBookABet(
  legs: Bet9jaBookLegInput[],
  isLive: boolean,
): Promise<Bet9jaBookedResult> {
  if (legs.length === 0) {
    throw new Error("No Bet9ja selections provided to book.");
  }

  // Build individual single bets (BSTYPE: 3, TAB: 3) — works for both single-leg hedges & multi-outcome 1X2
  const bets = legs.map((leg) => {
    const key = `${leg.eventId}$${leg.selectionKey}`;
    const stake = Math.max(100, Math.round(leg.stakeNgn));
    const potWin = round2(stake * leg.odds);
    return {
      BSTYPE: 3,
      TAB: 3,
      NUMLINES: 1,
      COMB: 1,
      TYPE: 1,
      STAKE: stake,
      POTWINMIN: potWin,
      POTWINMAX: potWin,
      BONUSMIN: 0,
      BONUSMAX: 0,
      ODDMIN: leg.odds,
      ODDMAX: leg.odds,
      ODDS: { [key]: leg.odds },
      FIXED: {},
    };
  });

  const betslip = {
    BETS: bets,
    IMPERSONIZE: 0,
  };

  const url = `https://apigw.bet9ja.com/sportsbook/placebet/BookABetV2?LIVE=${
    isLive ? 1 : 0
  }&source=mobile&v_cache_version=${BET9JA_CACHE_VERSION}`;

  const res = await fetch(url, {
    method: "POST",
    headers: BET9JA_BOOK_HEADERS,
    body: new URLSearchParams({
      BETSLIP: JSON.stringify(betslip),
      IS_PASSBET: "0",
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Bet9ja booking service unavailable (HTTP ${res.status}).`);
  }

  const json = await res.json();
  const row = Array.isArray(json?.data) ? json.data[0] : json?.data;
  const shareCode = row?.RIS ? String(row.RIS).trim() : "";

  if (json?.status !== 1 || !shareCode) {
    const errMsg =
      json?.error?.message ||
      row?.ERR?.message ||
      "Bet9ja temporarily suspended or rejected this selection.";
    throw new Error(errMsg);
  }

  const totalOdds = legs.reduce((acc, l) => acc * l.odds, 1).toFixed(2);
  return {
    shareCode,
    shareUrl: `https://sports.bet9ja.com/?bookABetCode=${encodeURIComponent(shareCode)}`,
    mobileUrl: `https://mobile.bet9ja.com/?bookABetCode=${encodeURIComponent(shareCode)}`,
    couponId: typeof row?.TEMPLATEID === "number" ? row.TEMPLATEID : null,
    totalOdds,
    legsCount: legs.length,
  };
}
