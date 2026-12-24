import type { ScrapedPaidTip, TipsterMarketType, TipsterTier } from "./tipstar-service.ts";
import {
  getTrackerCalibrationFeedback,
  type TrackerCalibrationFeedback,
} from "./tipster-tracker.ts";
import {
  getDefaultTodayWindow,
  isExchangeEventTodayOrLive,
  isKickoffTodayOrLive,
  type TodayWindow,
} from "./today-filter.ts";

const SPORTYBET_BASE = "https://www.sportybet.com/api/ng";

const SPORTYBET_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Origin: "https://www.sportybet.com",
  Referer: "https://www.sportybet.com/ng/",
  clientid: "web",
  operid: "2",
  platform: "web",
};

export interface SportyBetOutcome {
  id: string;
  odds: string;
  desc: string;
  isActive?: number;
}

export interface SportyBetMarket {
  id: string;
  desc: string;
  specifier?: string;
  status?: number;
  outcomes?: SportyBetOutcome[];
}

export interface SportyBetEvent {
  eventId: string;
  estimateStartTime?: number;
  status?: number;
  matchStatus?: string;
  homeTeamName: string;
  awayTeamName: string;
  sport?: {
    category?: {
      name?: string;
      tournament?: {
        name?: string;
      };
    };
  };
  markets?: SportyBetMarket[];
}

export interface SportyBetBookedLeg {
  tipId: string;
  fixture: string;
  sportyEventName: string;
  eventId: string;
  league: string;
  tipsterName: string;
  tipsterTier: TipsterTier;
  marketType: TipsterMarketType;
  decodedPick: string;
  confidencePct: number;
  winScore: number;
  sportyMarketDesc: string;
  sportyOutcomeDesc: string;
  sportyOdds: string;
}

export interface SportyBetUnmatchedTip {
  tipId: string;
  fixture: string;
  reason: string;
}

export interface SportyBetBookingResponse {
  shareCode: string;
  shareUrl: string;
  totalOdds: string;
  bookedCount: number;
  totalMatchedAvailable: number;
  totalCandidateMatches: number;
  selectionLabel: string;
  bookedLegs: SportyBetBookedLeg[];
  skippedMatches: SportyBetUnmatchedTip[];
  generatedAt: string;
}

const POOL_FRESH_TTL_MS = 15 * 60_000;
const POOL_STALE_TTL_MS = 60 * 60_000;
let upcomingCooldownUntil = 0;
let eventPoolCache: {
  fetchedAt: number;
  upcomingFetchedAt: number;
  eventsById: Map<string, SportyBetEvent>;
} | null = null;
let poolInflight: Promise<Map<string, SportyBetEvent>> | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function extractAgeOrReserveTag(name: string): string {
  const lower = name.toLowerCase();
  if (/\bu17\b/.test(lower)) return "u17";
  if (/\bu19\b/.test(lower)) return "u19";
  if (/\bu20\b/.test(lower)) return "u20";
  if (/\bu21\b/.test(lower)) return "u21";
  if (/\bu23\b/.test(lower)) return "u23";
  if (/\b(women|ladies|fem|feminino|frauen|wfc|women's)\b/.test(lower)) return "w";
  if (/\b(reserves|ii|b)\b/.test(lower)) return "res";
  return "";
}

function normalizeTeamTokens(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/å/g, "a")
    .replace(/\boe/g, "o")
    .replace(/oe\b/g, "o")
    .replace(/([a-z])oe([a-z])/g, "$1o$2")
    .replace(
      /\b(fc|sc|ac|cf|afc|cd|ud|sd|fk|sk|bk|if|ik|sv|vfl|vfb|sg|ssc|us|rc|club|deportivo|sporting|real|independiente|atletico|linz|istanbul|niksic|podgorica|1907|1899|03|04|05)\b/g,
      " ",
    )
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

export function teamSimilarity(aRaw: string, bRaw: string): number {
  if (extractAgeOrReserveTag(aRaw) !== extractAgeOrReserveTag(bRaw)) return 0;

  const a = normalizeTeamTokens(aRaw);
  const b = normalizeTeamTokens(bRaw);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return 0.9;

  const tokA = a.split(" ").filter((w) => w.length >= 2);
  const tokB = b.split(" ").filter((w) => w.length >= 2);
  if (tokA.length === 0 || tokB.length === 0) return 0;

  let hits = 0;
  for (const ta of tokA) {
    if (
      tokB.some(
        (tb) =>
          tb === ta ||
          (ta.length >= 4 && tb.length >= 4 && (tb.includes(ta) || ta.includes(tb))) ||
          (ta.length >= 5 && tb.length >= 5 && editDistance(ta, tb) <= 2),
      )
    ) {
      hits += 1;
    }
  }
  return hits / Math.max(tokA.length, tokB.length);
}

function findSportyBetEventForTip(
  homeTeam: string,
  awayTeam: string,
  events: SportyBetEvent[],
): SportyBetEvent | null {
  let best: SportyBetEvent | null = null;
  let bestScore = 0;

  for (const ev of events) {
    const hSim = teamSimilarity(homeTeam, ev.homeTeamName);
    const aSim = teamSimilarity(awayTeam, ev.awayTeamName);
    if (hSim >= 0.6 && aSim >= 0.6) {
      const combined = hSim + aSim;
      if (combined > bestScore) {
        bestScore = combined;
        best = ev;
      }
    }
  }
  return best;
}

async function fetchSportyBetJson(pathAndQuery: string): Promise<any | null> {
  try {
    const res = await fetch(`${SPORTYBET_BASE}${pathAndQuery}`, {
      headers: SPORTYBET_HEADERS,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function mergeEventsInto(target: Map<string, SportyBetEvent>, list: SportyBetEvent[]) {
  for (const ev of list) {
    if (!ev?.eventId) continue;
    const prev = target.get(ev.eventId);
    if (!prev || (ev.markets?.length ?? 0) > (prev.markets?.length ?? 0)) {
      target.set(ev.eventId, ev);
    }
  }
}

export async function getSportyBetEventPool(): Promise<Map<string, SportyBetEvent>> {
  const now = Date.now();
  const isFresh =
    eventPoolCache &&
    now - eventPoolCache.fetchedAt < POOL_FRESH_TTL_MS &&
    (eventPoolCache.upcomingFetchedAt > 0 || now < upcomingCooldownUntil);
  if (isFresh && eventPoolCache) {
    return eventPoolCache.eventsById;
  }
  if (poolInflight) {
    return poolInflight;
  }

  poolInflight = (async () => {
    const merged = new Map<string, SportyBetEvent>();
    if (eventPoolCache && now - eventPoolCache.fetchedAt < POOL_STALE_TTL_MS) {
      for (const [k, v] of eventPoolCache.eventsById.entries()) {
        merged.set(k, v);
      }
    }

    const marketIds = "1,18,16,10,60,68,66";

    // Always pull live + important featured events (low/no rate limit)
    const [liveJson, impJson] = await Promise.all([
      fetchSportyBetJson(
        `/factsCenter/liveOrPrematchEvents?sportId=sr:sport:1&marketId=${encodeURIComponent(marketIds)}&pageSize=100&pageNum=1`,
      ),
      fetchSportyBetJson(
        `/factsCenter/importantEvents?sportId=sr:sport:1&marketId=${encodeURIComponent(marketIds)}&pageSize=100&pageNum=1`,
      ),
    ]);

    if (liveJson?.bizCode === 10000 && Array.isArray(liveJson.data)) {
      const liveEvents = liveJson.data.flatMap((t: any) =>
        Array.isArray(t?.events) ? t.events : [],
      );
      mergeEventsInto(merged, liveEvents);
    }

    if (impJson?.bizCode === 10000 && Array.isArray(impJson.data)) {
      const impEvents = impJson.data.flatMap((t: any) =>
        Array.isArray(t?.events) ? t.events : [],
      );
      mergeEventsInto(merged, impEvents);
    }

    // Sequentially fetch pcUpcomingEvents only if not in cooldown & stale
    let upcomingFetchedAt = eventPoolCache?.upcomingFetchedAt ?? 0;
    const upcomingStale = now - upcomingFetchedAt >= POOL_FRESH_TTL_MS;
    if (upcomingStale && now >= upcomingCooldownUntil) {
      const p1 = await fetchSportyBetJson(
        `/factsCenter/pcUpcomingEvents?sportId=sr%3Asport%3A1&marketId=${encodeURIComponent(marketIds)}&timeline=24&pageSize=100&pageNum=1`,
      );
      if (p1?.bizCode === 19411) {
        upcomingCooldownUntil = Date.now() + 90_000;
      } else if (p1?.bizCode === 10000) {
        const page1Events = (p1.data?.tournaments ?? []).flatMap((t: any) =>
          Array.isArray(t?.events) ? t.events : [],
        );
        mergeEventsInto(merged, page1Events);
        upcomingFetchedAt = Date.now();

        const total24 = Number(p1.data?.totalNum ?? page1Events.length);
        if (total24 > 100) {
          await sleep(1_500);
          const p2 = await fetchSportyBetJson(
            `/factsCenter/pcUpcomingEvents?sportId=sr%3Asport%3A1&marketId=${encodeURIComponent(marketIds)}&timeline=24&pageSize=100&pageNum=2`,
          );
          if (p2?.bizCode === 19411) {
            upcomingCooldownUntil = Date.now() + 90_000;
          } else if (p2?.bizCode === 10000) {
            const page2Events = (p2.data?.tournaments ?? []).flatMap((t: any) =>
              Array.isArray(t?.events) ? t.events : [],
            );
            mergeEventsInto(merged, page2Events);
          }
        }

        // Also pull page 1 of major upcoming fixtures (e.g., Champions League tomorrow)
        if (Date.now() >= upcomingCooldownUntil) {
          await sleep(1_500);
          const pFeatured = await fetchSportyBetJson(
            `/factsCenter/pcUpcomingEvents?sportId=sr%3Asport%3A1&marketId=${encodeURIComponent(marketIds)}&pageSize=100&pageNum=1`,
          );
          if (pFeatured?.bizCode === 19411) {
            upcomingCooldownUntil = Date.now() + 90_000;
          } else if (pFeatured?.bizCode === 10000) {
            const featuredEvents = (pFeatured.data?.tournaments ?? []).flatMap((t: any) =>
              Array.isArray(t?.events) ? t.events : [],
            );
            mergeEventsInto(merged, featuredEvents);
          }
        }
      }
    }

    eventPoolCache = {
      fetchedAt: Date.now(),
      upcomingFetchedAt,
      eventsById: merged,
    };
    return merged;
  })();

  try {
    return await poolInflight;
  } finally {
    poolInflight = null;
  }
}

export async function refreshSportyBetLiveEvents(): Promise<SportyBetEvent[]> {
  const marketIds = "1,18,16,10,60,68,66";
  const liveJson = await fetchSportyBetJson(
    `/factsCenter/liveOrPrematchEvents?sportId=sr:sport:1&marketId=${encodeURIComponent(marketIds)}&pageSize=100&pageNum=1`,
  );

  const liveEvents: SportyBetEvent[] =
    liveJson?.bizCode === 10000 && Array.isArray(liveJson.data)
      ? liveJson.data.flatMap((t: any) => (Array.isArray(t?.events) ? t.events : []))
      : [];

  if (liveEvents.length > 0 && eventPoolCache) {
    mergeEventsInto(eventPoolCache.eventsById, liveEvents);
  }
  return liveEvents;
}

export async function fetchFullEventMarkets(eventId: string): Promise<SportyBetMarket[]> {
  const j = await fetchSportyBetJson(
    `/factsCenter/event?eventId=${encodeURIComponent(eventId)}&productId=3`,
  );
  if (j?.bizCode === 10000 && Array.isArray(j.data?.markets)) {
    return j.data.markets;
  }
  return [];
}

function parseLineNumber(text: string): number | null {
  const m = text.match(/([+-]?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const val = parseFloat(m[1]);
  return Number.isFinite(val) ? val : null;
}

function parseSpecifierTotal(specifier?: string): number | null {
  if (!specifier) return null;
  const m = specifier.match(/total=([0-9.]+)/i);
  if (!m) return null;
  const v = parseFloat(m[1]);
  return Number.isFinite(v) ? v : null;
}

function isMarketActive(m: SportyBetMarket): boolean {
  return m.status == null || m.status === 0;
}

function findActiveOutcome(
  m: SportyBetMarket,
  outcomeId: string,
): SportyBetOutcome | null {
  const out = (m.outcomes ?? []).find(
    (o) => String(o.id) === outcomeId && (o.isActive == null || o.isActive === 1),
  );
  return out ?? null;
}

interface MappedSportySelection {
  eventId: string;
  marketId: string;
  outcomeId: string;
  specifier: string;
  sportyMarketDesc: string;
  sportyOutcomeDesc: string;
  sportyOdds: string;
}

function mapOverUnderMarket(
  markets: SportyBetMarket[],
  marketId: string,
  pickText: string,
): MappedSportySelection | null {
  const lower = pickText.toLowerCase();
  const isUnder = lower.includes("under");
  const targetOutcomeId = isUnder ? "13" : "12";
  const targetLine = parseLineNumber(pickText) ?? (marketId === "68" ? 0.5 : 2.5);

  const candidates: Array<{
    market: SportyBetMarket;
    outcome: SportyBetOutcome;
    line: number;
    diff: number;
    isHalfLine: boolean;
  }> = [];

  for (const m of markets) {
    if (String(m.id) !== marketId || !isMarketActive(m)) continue;
    const line = parseSpecifierTotal(m.specifier);
    if (line == null) continue;
    const out = findActiveOutcome(m, targetOutcomeId);
    if (!out) continue;
    candidates.push({
      market: m,
      outcome: out,
      line,
      diff: Math.abs(line - targetLine),
      isHalfLine: Math.abs((line * 2) % 2 - 1) < 0.05,
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (Math.abs(a.diff - b.diff) > 0.01) return a.diff - b.diff;
    if (a.isHalfLine !== b.isHalfLine) return a.isHalfLine ? -1 : 1;
    return a.line - b.line;
  });

  const best = candidates[0];
  return {
    eventId: "",
    marketId: String(best.market.id),
    outcomeId: String(best.outcome.id),
    specifier: best.market.specifier ?? "",
    sportyMarketDesc: best.market.desc,
    sportyOutcomeDesc: best.outcome.desc,
    sportyOdds: String(best.outcome.odds || "1.85"),
  };
}

function mapAsianHandicapMarket(
  markets: SportyBetMarket[],
  marketId: string,
  tip: ScrapedPaidTip,
  pickText: string,
): MappedSportySelection | null {
  const cleanPick = pickText.replace(/^1H\s+/i, "");
  const isAwaySide =
    teamSimilarity(cleanPick, tip.awayTeam) > teamSimilarity(cleanPick, tip.homeTeam) &&
    teamSimilarity(cleanPick, tip.awayTeam) >= 0.4;
  const targetOutcomeId = isAwaySide ? "1715" : "1714";

  // Extract the signed line like -0.25, +0.5, 0.0
  const lineMatch = cleanPick.match(/([+-]?\d+(?:\.\d+)?)\s*AH/i) ??
    cleanPick.match(/([+-]\d+(?:\.\d+)?)/);
  const targetLine = lineMatch ? parseFloat(lineMatch[1]) : 0;

  const candidates: Array<{
    market: SportyBetMarket;
    outcome: SportyBetOutcome;
    line: number;
    diff: number;
  }> = [];

  for (const m of markets) {
    if (String(m.id) !== marketId || !isMarketActive(m)) continue;
    const out = findActiveOutcome(m, targetOutcomeId);
    if (!out) continue;
    const outLineMatch = out.desc.match(/\(([+-]?\d+(?:\.\d+)?)\)/);
    const outLine = outLineMatch ? parseFloat(outLineMatch[1]) : null;
    if (outLine == null || !Number.isFinite(outLine)) continue;
    candidates.push({
      market: m,
      outcome: out,
      line: outLine,
      diff: Math.abs(outLine - targetLine),
    });
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => a.diff - b.diff);
    const best = candidates[0];
    return {
      eventId: "",
      marketId: String(best.market.id),
      outcomeId: String(best.outcome.id),
      specifier: best.market.specifier ?? "",
      sportyMarketDesc: best.market.desc,
      sportyOutcomeDesc: best.outcome.desc,
      sportyOdds: String(best.outcome.odds || "1.90"),
    };
  }

  // Exact mathematical fallbacks when SportyBet doesn't open AH on a lower-tier match
  if (marketId === "16") {
    if (targetLine <= -0.25) {
      const m1 = markets.find((m) => String(m.id) === "1" && isMarketActive(m));
      const out = m1 ? findActiveOutcome(m1, isAwaySide ? "3" : "1") : null;
      if (m1 && out) {
        return {
          eventId: "",
          marketId: "1",
          outcomeId: out.id,
          specifier: "",
          sportyMarketDesc: "1X2",
          sportyOutcomeDesc: out.desc,
          sportyOdds: String(out.odds || "1.90"),
        };
      }
    } else if (targetLine >= 0.25) {
      const m10 = markets.find((m) => String(m.id) === "10" && isMarketActive(m));
      const out = m10 ? findActiveOutcome(m10, isAwaySide ? "11" : "9") : null;
      if (m10 && out) {
        return {
          eventId: "",
          marketId: "10",
          outcomeId: out.id,
          specifier: "",
          sportyMarketDesc: "Double Chance",
          sportyOutcomeDesc: out.desc,
          sportyOdds: String(out.odds || "1.65"),
        };
      }
    }
  }

  return null;
}

function mapTipToSportyBetSelection(
  tip: ScrapedPaidTip,
  pickText: string,
  event: SportyBetEvent,
  marketsOverride?: SportyBetMarket[],
): MappedSportySelection | null {
  const markets = marketsOverride ?? event.markets ?? [];
  const lower = pickText.toLowerCase();

  let mapped: MappedSportySelection | null = null;

  if (tip.marketType === "1X2 Full Time") {
    const m = markets.find((mk) => String(mk.id) === "1" && isMarketActive(mk));
    if (m) {
      const outId = lower.includes("draw")
        ? "2"
        : teamSimilarity(pickText, tip.awayTeam) > teamSimilarity(pickText, tip.homeTeam)
          ? "3"
          : "1";
      const out = findActiveOutcome(m, outId);
      if (out) {
        mapped = {
          eventId: event.eventId,
          marketId: "1",
          outcomeId: out.id,
          specifier: "",
          sportyMarketDesc: m.desc,
          sportyOutcomeDesc: out.desc,
          sportyOdds: String(out.odds || "1.95"),
        };
      }
    }
  } else if (tip.marketType === "1X2 Half Time") {
    const m = markets.find((mk) => String(mk.id) === "60" && isMarketActive(mk));
    if (m) {
      const clean = pickText.replace(/^1H\s+/i, "");
      const outId = lower.includes("draw")
        ? "2"
        : teamSimilarity(clean, tip.awayTeam) > teamSimilarity(clean, tip.homeTeam)
          ? "3"
          : "1";
      const out = findActiveOutcome(m, outId);
      if (out) {
        mapped = {
          eventId: event.eventId,
          marketId: "60",
          outcomeId: out.id,
          specifier: "",
          sportyMarketDesc: m.desc,
          sportyOutcomeDesc: out.desc,
          sportyOdds: String(out.odds || "2.10"),
        };
      }
    }
  } else if (tip.marketType === "Total Goal FT") {
    mapped = mapOverUnderMarket(markets, "18", pickText);
  } else if (tip.marketType === "Total Goal HT") {
    mapped = mapOverUnderMarket(markets, "68", pickText);
  } else if (tip.marketType === "Asian Handicap FT") {
    mapped = mapAsianHandicapMarket(markets, "16", tip, pickText);
  } else if (tip.marketType === "Asian Handicap HT") {
    mapped = mapAsianHandicapMarket(markets, "66", tip, pickText);
  } else {
    // Generic fallback for "Other"
    const m1 = markets.find((mk) => String(mk.id) === "1" && isMarketActive(mk));
    const out = m1 ? findActiveOutcome(m1, "1") : null;
    if (m1 && out) {
      mapped = {
        eventId: event.eventId,
        marketId: "1",
        outcomeId: out.id,
        specifier: "",
        sportyMarketDesc: m1.desc,
        sportyOutcomeDesc: out.desc,
        sportyOdds: String(out.odds || "1.90"),
      };
    }
  }

  if (!mapped) return null;
  return { ...mapped, eventId: event.eventId };
}

export async function postSportyBetShare(
  selections: Array<{
    eventId: string;
    marketId: string;
    outcomeId: string;
    specifier: string;
  }>,
): Promise<any> {
  const res = await fetch(`${SPORTYBET_BASE}/orders/share`, {
    method: "POST",
    headers: SPORTYBET_HEADERS,
    body: JSON.stringify({ selections }),
    signal: AbortSignal.timeout(12_000),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Unexpected response from SportyBet share service (HTTP ${res.status}).`);
  }
}

function computeLegWinScore(
  tip: ScrapedPaidTip,
  modelConfidence: number,
  sportyOddsStr: string,
  trackerFeedback?: TrackerCalibrationFeedback | null,
): number {
  const oddsNum = Math.max(1.05, parseFloat(sportyOddsStr) || 2.0);
  const impliedSportyProb = Math.min(92, (100 / oddsNum) * 0.94);
  const consensusBonus = tip.consensusCount >= 3 ? 7 : tip.consensusCount === 2 ? 4 : 0;
  const espnBonus = tip.espnMatched ? 5 : 0;
  const rec = tip.tipsterRecord;
  const tipsterFormBonus =
    rec && rec.wins + rec.losses >= 3
      ? Math.max(-5, Math.min(6, (rec.winRatePct - 50) * 0.2))
      : 0;

  // Penalize high-variance straight 1X2 coin-flips (>2.45 odds) based on yesterday's 30.6% draw loss audit
  const straightDrawRiskPenalty =
    (tip.marketType === "1X2 Full Time" || tip.marketType === "1X2 Half Time") &&
    oddsNum >= 2.45
      ? -6
      : 0;

  // Adjust by settled tracker accuracy on this market & tipster when sample >= 4
  const mktStat = trackerFeedback?.marketHitRates?.[tip.marketType];
  const mktTrackerBonus =
    mktStat && mktStat.total >= 4
      ? Math.max(-4, Math.min(4, (mktStat.hitRatePct - 50) * 0.14))
      : 0;
  const tStat =
    trackerFeedback?.tipsterStats?.get(tip.tipsterSlug) ??
    trackerFeedback?.tipsterStats?.get(tip.tipsterName.toLowerCase());
  const tipsterTrackerBonus =
    tStat && tStat.hits + tStat.misses >= 3
      ? Math.max(-4, Math.min(4, (tStat.hitRatePct - 50) * 0.16))
      : 0;

  return (
    Math.round(
      (modelConfidence * 0.48 +
        impliedSportyProb * 0.52 +
        consensusBonus +
        espnBonus +
        tipsterFormBonus +
        straightDrawRiskPenalty +
        mktTrackerBonus +
        tipsterTrackerBonus) *
        10,
    ) / 10
  );
}

export async function bookTipsOnSportyBet(
  candidateTips: ScrapedPaidTip[],
  deepDecodedPicks: Record<string, string> = {},
  deepDecodedConfidences: Record<string, number> = {},
  maxLegs: number | null = null,
  todayWindow?: TodayWindow,
): Promise<SportyBetBookingResponse> {
  if (candidateTips.length === 0) {
    const err = new Error("No paid tipster selections available to book.") as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const activeWindow = todayWindow ?? getDefaultTodayWindow();
  const todayTips = candidateTips.filter((t) =>
    isKickoffTodayOrLive(
      { kickoffIso: t.kickoffIso, kickoffDisplay: t.kickoffDisplay },
      activeWindow,
    ),
  );
  if (todayTips.length === 0) {
    const err = new Error(
      "Only today's games can be booked. Tomorrow fixtures are excluded.",
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const eventPoolMap = await getSportyBetEventPool();
  const sportyEvents = Array.from(eventPoolMap.values()).filter((ev) =>
    isExchangeEventTodayOrLive(ev.estimateStartTime, ev.status === 1, activeWindow),
  );

  if (sportyEvents.length === 0) {
    const err = new Error(
      "SportyBet Nigeria fixtures feed is temporarily busy. Wait a few seconds and try again.",
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  // Group candidate tips by normalized match so each unique fixture gets 1 strongest leg.
  const groupedByMatch = new Map<string, ScrapedPaidTip[]>();
  for (const tip of todayTips) {
    const key = `${normalizeTeamTokens(tip.homeTeam)}|${normalizeTeamTokens(tip.awayTeam)}`;
    const arr = groupedByMatch.get(key) ?? [];
    arr.push(tip);
    groupedByMatch.set(key, arr);
  }

  interface CandidateLeg {
    tip: ScrapedPaidTip;
    pickText: string;
    confidencePct: number;
    winScore: number;
    event: SportyBetEvent;
    selection: MappedSportySelection;
  }

  const matchedLegs: CandidateLeg[] = [];
  const skippedMatches: SportyBetUnmatchedTip[] = [];
  const usedEventIds = new Set<string>();

  const trackerFeedbackTipstar = getTrackerCalibrationFeedback("tipstar");
  const trackerFeedbackSoccer = getTrackerCalibrationFeedback("soccertipsters");

  for (const groupTips of groupedByMatch.values()) {
    const leadTip = groupTips[0];
    const sportyEv = findSportyBetEventForTip(
      leadTip.homeTeam,
      leadTip.awayTeam,
      sportyEvents,
    );

    if (!sportyEv) {
      skippedMatches.push({
        tipId: leadTip.id,
        fixture: leadTip.fixture,
        reason: "Not open in SportyBet NG active/upcoming football markets",
      });
      continue;
    }

    if (usedEventIds.has(sportyEv.eventId)) continue;

    let fullMarketsCache: SportyBetMarket[] | null = null;
    const candidatesForMatch: CandidateLeg[] = [];

    for (const t of groupTips) {
      const pickText = deepDecodedPicks[t.id]?.trim() || t.decodedPick;
      const conf = deepDecodedConfidences[t.id] ?? t.decodedConfidence;
      let sel = mapTipToSportyBetSelection(t, pickText, sportyEv);
      if (!sel) {
        if (fullMarketsCache === null) {
          fullMarketsCache = await fetchFullEventMarkets(sportyEv.eventId);
        }
        if (fullMarketsCache.length > 0) {
          sel = mapTipToSportyBetSelection(t, pickText, sportyEv, fullMarketsCache);
        }
      }
      if (sel) {
        const fb = t.id.startsWith("st-") || t.tipUrl.includes("soccertipsters")
          ? trackerFeedbackSoccer
          : trackerFeedbackTipstar;
        const winScore = computeLegWinScore(t, conf, sel.sportyOdds, fb);
        candidatesForMatch.push({
          tip: t,
          pickText,
          confidencePct: conf,
          winScore,
          event: sportyEv,
          selection: sel,
        });
      }
    }

    if (candidatesForMatch.length > 0) {
      candidatesForMatch.sort((a, b) => b.winScore - a.winScore);
      usedEventIds.add(sportyEv.eventId);
      matchedLegs.push(candidatesForMatch[0]);
    } else {
      skippedMatches.push({
        tipId: leadTip.id,
        fixture: leadTip.fixture,
        reason: `Market (${leadTip.marketType}) currently suspended or unavailable on SportyBet`,
      });
    }
  }

  if (matchedLegs.length === 0) {
    const err = new Error(
      "None of today's visible tipster fixtures are currently active for booking on SportyBet NG (some may have already kicked off/finished or belong to unlisted regional leagues).",
    ) as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }

  // Rank all matched fixtures from highest likelihood of winning to lowest
  matchedLegs.sort((a, b) => {
    if (b.winScore !== a.winScore) return b.winScore - a.winScore;
    const oA = parseFloat(a.selection.sportyOdds) || 99;
    const oB = parseFloat(b.selection.sportyOdds) || 99;
    return oA - oB;
  });

  const normalizedMax =
    typeof maxLegs === "number" && Number.isFinite(maxLegs) && maxLegs > 0
      ? Math.min(35, Math.floor(maxLegs))
      : 35;
  const selectionLabel =
    typeof maxLegs === "number" && Number.isFinite(maxLegs) && maxLegs > 0
      ? `Best ${normalizedMax} Likely to Win`
      : "All Available (Max 35)";

  let activeLegs = matchedLegs.slice(0, normalizedMax);
  const reserveLegs = matchedLegs.slice(normalizedMax);

  let shareRes = await postSportyBetShare(
    activeLegs.map((l) => ({
      eventId: l.selection.eventId,
      marketId: l.selection.marketId,
      outcomeId: l.selection.outcomeId,
      specifier: l.selection.specifier,
    })),
  );

  // If SportyBet reports any suspended/unavailable legs, swap in reserve ranked legs if available
  const badIds = new Set<string>(
    Array.isArray(shareRes?.data?.unavailableOutcomes)
      ? shareRes.data.unavailableOutcomes
          .map((u: any) => String(u?.eventId ?? ""))
          .filter(Boolean)
      : [],
  );

  if (badIds.size > 0) {
    for (const leg of activeLegs) {
      if (badIds.has(leg.event.eventId)) {
        skippedMatches.push({
          tipId: leg.tip.id,
          fixture: leg.tip.fixture,
          reason: "Suspended or settled on SportyBet at booking time",
        });
      }
    }
    const cleanActive = activeLegs.filter((l) => !badIds.has(l.event.eventId));
    for (const resLeg of reserveLegs) {
      if (cleanActive.length >= normalizedMax) break;
      if (!badIds.has(resLeg.event.eventId)) {
        cleanActive.push(resLeg);
      }
    }
    activeLegs = cleanActive;

    if (activeLegs.length > 0) {
      shareRes = await postSportyBetShare(
        activeLegs.map((l) => ({
          eventId: l.selection.eventId,
          marketId: l.selection.marketId,
          outcomeId: l.selection.outcomeId,
          specifier: l.selection.specifier,
        })),
      );
    }
  }

  if (shareRes?.bizCode !== 10000 || !shareRes?.data?.shareCode) {
    const err = new Error(
      shareRes?.message || "SportyBet could not generate a booking code for these selections.",
    ) as Error & { statusCode?: number };
    err.statusCode = 502;
    throw err;
  }

  const shareCode = String(shareRes.data.shareCode);
  const shareUrl = `https://www.sportybet.com/ng/?shareCode=${encodeURIComponent(shareCode)}`;

  const bookedLegs: SportyBetBookedLeg[] = activeLegs.map((leg) => {
    const cat = leg.event.sport?.category?.name;
    const tour = leg.event.sport?.category?.tournament?.name;
    const leagueLabel =
      cat && tour ? `${cat} · ${tour}` : leg.tip.league;
    return {
      tipId: leg.tip.id,
      fixture: leg.tip.fixture,
      sportyEventName: `${leg.event.homeTeamName} vs ${leg.event.awayTeamName}`,
      eventId: leg.event.eventId,
      league: leagueLabel,
      tipsterName: leg.tip.tipsterName,
      tipsterTier: leg.tip.tipsterTier,
      marketType: leg.tip.marketType,
      decodedPick: leg.pickText,
      confidencePct: leg.confidencePct,
      winScore: leg.winScore,
      sportyMarketDesc: leg.selection.sportyMarketDesc,
      sportyOutcomeDesc: leg.selection.sportyOutcomeDesc,
      sportyOdds: leg.selection.sportyOdds,
    };
  });

  const combinedOdds = bookedLegs.reduce(
    (acc, leg) => acc * Math.max(1.01, parseFloat(leg.sportyOdds) || 1.01),
    1,
  );

  return {
    shareCode,
    shareUrl,
    totalOdds: combinedOdds.toFixed(2),
    bookedCount: bookedLegs.length,
    totalMatchedAvailable: matchedLegs.length,
    totalCandidateMatches: groupedByMatch.size,
    selectionLabel,
    bookedLegs,
    skippedMatches,
    generatedAt: new Date().toISOString(),
  };
}

export interface VipMatchBookInput {
  id: string;
  homeTeam: string;
  awayTeam: string;
  leagueName: string;
  market: string;
  selection: string;
  modelProb: number;
  edgePct: number | null;
  kickoffIso?: string;
  kickoffDisplay?: string;
  isLive?: boolean;
}

function mapVipPickToSportyBetSelection(
  item: VipMatchBookInput,
  event: SportyBetEvent,
  marketsOverride?: SportyBetMarket[],
): MappedSportySelection | null {
  const markets = marketsOverride ?? event.markets ?? [];
  const lower = item.selection.toLowerCase();
  const isHome = lower.includes("home");
  const isAway = lower.includes("away");

  // 1. Win & GG -> Market 35 (1X2 & GG/NG): 78 = Home & yes, 86 = Away & yes
  if (lower.includes("& gg") || item.market === "Win & GG") {
    const m35 = markets.find((mk) => String(mk.id) === "35" && isMarketActive(mk));
    if (m35) {
      const out = findActiveOutcome(m35, isAway ? "86" : "78");
      if (out) {
        return {
          eventId: event.eventId,
          marketId: "35",
          outcomeId: out.id,
          specifier: m35.specifier ?? "",
          sportyMarketDesc: m35.desc,
          sportyOutcomeDesc: out.desc,
          sportyOdds: String(out.odds || "3.20"),
        };
      }
    }
    const m1 = markets.find((mk) => String(mk.id) === "1" && isMarketActive(mk));
    const out1 = m1 ? findActiveOutcome(m1, isAway ? "3" : "1") : null;
    if (m1 && out1) {
      return {
        eventId: event.eventId,
        marketId: "1",
        outcomeId: out1.id,
        specifier: "",
        sportyMarketDesc: m1.desc,
        sportyOutcomeDesc: out1.desc,
        sportyOdds: String(out1.odds || "1.90"),
      };
    }
  }

  // 2. Win & Over 1.5 / 2.5 -> Market 37 (1X2 & Over/Under): 796 = Home & Over, 804 = Away & Over
  if (lower.includes("& over") || item.market === "Win & Over") {
    const targetLine = parseLineNumber(item.selection) ?? 1.5;
    const targetOutId = isAway ? "804" : "796";
    const candidates = markets
      .filter((mk) => String(mk.id) === "37" && isMarketActive(mk))
      .map((mk) => ({
        mk,
        line: parseSpecifierTotal(mk.specifier),
        out: findActiveOutcome(mk, targetOutId),
      }))
      .filter(
        (x): x is { mk: SportyBetMarket; line: number; out: SportyBetOutcome } =>
          x.line !== null && x.out !== null,
      )
      .sort((a, b) => Math.abs(a.line - targetLine) - Math.abs(b.line - targetLine));

    if (candidates.length > 0) {
      const best = candidates[0];
      return {
        eventId: event.eventId,
        marketId: "37",
        outcomeId: best.out.id,
        specifier: best.mk.specifier ?? "",
        sportyMarketDesc: best.mk.desc,
        sportyOutcomeDesc: best.out.desc,
        sportyOdds: String(best.out.odds || "2.20"),
      };
    }
    const m1 = markets.find((mk) => String(mk.id) === "1" && isMarketActive(mk));
    const out1 = m1 ? findActiveOutcome(m1, isAway ? "3" : "1") : null;
    if (m1 && out1) {
      return {
        eventId: event.eventId,
        marketId: "1",
        outcomeId: out1.id,
        specifier: "",
        sportyMarketDesc: m1.desc,
        sportyOutcomeDesc: out1.desc,
        sportyOdds: String(out1.odds || "1.85"),
      };
    }
  }

  // 3. Correct Score -> Market 45 (Correct Score), fallback 1X2
  const csMatch = item.selection.match(/(\d+)\s*[-:]\s*(\d+)/);
  if ((lower.includes("correct score") || item.market === "Correct Score") && csMatch) {
    const scoreDesc = `${csMatch[1]}:${csMatch[2]}`;
    const m45 = markets.find((mk) => String(mk.id) === "45" && isMarketActive(mk));
    if (m45) {
      const out = (m45.outcomes ?? []).find(
        (o) =>
          o.desc.trim() === scoreDesc &&
          (o.isActive == null || o.isActive === 1),
      );
      if (out) {
        return {
          eventId: event.eventId,
          marketId: "45",
          outcomeId: out.id,
          specifier: m45.specifier ?? "",
          sportyMarketDesc: m45.desc,
          sportyOutcomeDesc: out.desc,
          sportyOdds: String(out.odds || "7.50"),
        };
      }
    }
    const gh = Number(csMatch[1]);
    const ga = Number(csMatch[2]);
    const outId = gh > ga ? "1" : ga > gh ? "3" : "2";
    const m1 = markets.find((mk) => String(mk.id) === "1" && isMarketActive(mk));
    const out1 = m1 ? findActiveOutcome(m1, outId) : null;
    if (m1 && out1) {
      return {
        eventId: event.eventId,
        marketId: "1",
        outcomeId: out1.id,
        specifier: "",
        sportyMarketDesc: m1.desc,
        sportyOutcomeDesc: out1.desc,
        sportyOdds: String(out1.odds || "2.00"),
      };
    }
  }

  // 4. HT/FT -> Market 47 (Halftime/Fulltime), fallback 1X2 full-time side
  const isShortHtFt = /^\s*(?:ht\/ft\s*:?\s*)?[1x2]\s*\/\s*[1x2]\s*$/i.test(item.selection);
  if (lower.includes("ht/ft") || item.market === "HT/FT" || isShortHtFt) {
    const cleaned = item.selection.replace(/^ht\/ft\s*:?\s*/i, "").trim().toLowerCase();
    const parts = cleaned.split("/").map((p) => p.trim());
    const mapToken = (tok: string): "home" | "draw" | "away" => {
      if (tok === "1" || tok.includes("home")) return "home";
      if (tok === "2" || tok.includes("away")) return "away";
      if (tok === "x" || tok.includes("draw")) return "draw";
      return "home";
    };
    const htSide = mapToken(parts[0] ?? "draw");
    const ftSide = mapToken(parts[1] ?? "home");
    const targetNorm = `${htSide}/${ftSide}`;
    const m47 = markets.find((mk) => String(mk.id) === "47" && isMarketActive(mk));
    if (m47) {
      const out = (m47.outcomes ?? []).find((o) => {
        if (o.isActive != null && o.isActive !== 1) return false;
        const norm = o.desc.toLowerCase().replace(/\s+/g, "");
        return norm === targetNorm;
      });
      if (out) {
        return {
          eventId: event.eventId,
          marketId: "47",
          outcomeId: out.id,
          specifier: m47.specifier ?? "",
          sportyMarketDesc: m47.desc,
          sportyOutcomeDesc: out.desc,
          sportyOdds: String(out.odds || "3.50"),
        };
      }
    }
    const outId = ftSide === "away" ? "3" : ftSide === "draw" ? "2" : "1";
    const m1 = markets.find((mk) => String(mk.id) === "1" && isMarketActive(mk));
    const out1 = m1 ? findActiveOutcome(m1, outId) : null;
    if (m1 && out1) {
      return {
        eventId: event.eventId,
        marketId: "1",
        outcomeId: out1.id,
        specifier: "",
        sportyMarketDesc: m1.desc,
        sportyOutcomeDesc: out1.desc,
        sportyOdds: String(out1.odds || "2.10"),
      };
    }
  }

  // 5. Generic 1X2 / Over-Under fallback
  const m1 = markets.find((mk) => String(mk.id) === "1" && isMarketActive(mk));
  const outId = isAway ? "3" : lower.includes("draw") && !isHome ? "2" : "1";
  const out1 = m1 ? findActiveOutcome(m1, outId) : null;
  if (m1 && out1) {
    return {
      eventId: event.eventId,
      marketId: "1",
      outcomeId: out1.id,
      specifier: "",
      sportyMarketDesc: m1.desc,
      sportyOutcomeDesc: out1.desc,
      sportyOdds: String(out1.odds || "1.90"),
    };
  }

  return null;
}

export async function bookVipMatchesOnSportyBet(
  vipPicks: VipMatchBookInput[],
  options?: {
    maxLegs?: number;
    selectionLabel?: string;
    sourceTag?: string;
    todayWindow?: TodayWindow;
  },
): Promise<SportyBetBookingResponse> {
  if (vipPicks.length === 0) {
    const err = new Error("No selections available to book.") as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const activeWindow = options?.todayWindow ?? getDefaultTodayWindow();
  const todayPicks = vipPicks.filter((p) =>
    isKickoffTodayOrLive(
      {
        kickoffIso: p.kickoffIso,
        kickoffDisplay: p.kickoffDisplay,
        isLive: p.isLive,
      },
      activeWindow,
    ),
  );
  if (todayPicks.length === 0) {
    const err = new Error(
      "Only today's games can be booked. Tomorrow fixtures are excluded.",
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const maxLegs = Math.min(15, Math.max(1, options?.maxLegs ?? 5));
  const selectionLabel = options?.selectionLabel ?? "VIP Card Picks";
  const sourceTag = options?.sourceTag ?? "ACE VIP Card";

  const eventPoolMap = await getSportyBetEventPool();
  const sportyEvents = Array.from(eventPoolMap.values()).filter((ev) =>
    isExchangeEventTodayOrLive(ev.estimateStartTime, ev.status === 1, activeWindow),
  );

  if (sportyEvents.length === 0) {
    const err = new Error(
      "SportyBet Nigeria fixtures feed is temporarily busy. Wait a few seconds and try again.",
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  interface VipCandidateLeg {
    item: VipMatchBookInput;
    event: SportyBetEvent;
    selection: MappedSportySelection;
  }

  const matchedLegs: VipCandidateLeg[] = [];
  const skippedMatches: SportyBetUnmatchedTip[] = [];
  const usedEventIds = new Set<string>();

  for (const item of todayPicks.slice(0, 25)) {
    if (matchedLegs.length >= maxLegs) break;
    const fixture = `${item.homeTeam} vs ${item.awayTeam}`;
    const sportyEv = findSportyBetEventForTip(item.homeTeam, item.awayTeam, sportyEvents);
    if (!sportyEv) {
      skippedMatches.push({
        tipId: item.id,
        fixture,
        reason: "Not open in SportyBet NG active/upcoming football markets",
      });
      continue;
    }
    if (usedEventIds.has(sportyEv.eventId)) continue;

    const fullMarkets = await fetchFullEventMarkets(sportyEv.eventId);
    const sel = mapVipPickToSportyBetSelection(
      item,
      sportyEv,
      fullMarkets.length > 0 ? fullMarkets : undefined,
    );

    if (!sel) {
      skippedMatches.push({
        tipId: item.id,
        fixture,
        reason: `Market (${item.selection}) currently suspended or unavailable on SportyBet`,
      });
      continue;
    }

    usedEventIds.add(sportyEv.eventId);
    matchedLegs.push({ item, event: sportyEv, selection: sel });
  }

  if (matchedLegs.length === 0) {
    const err = new Error(
      "None of today's VIP picks are currently open for booking on SportyBet NG (some may have already kicked off/finished or belong to unlisted leagues).",
    ) as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }

  let activeLegs = matchedLegs;
  let shareRes = await postSportyBetShare(
    activeLegs.map((l) => ({
      eventId: l.selection.eventId,
      marketId: l.selection.marketId,
      outcomeId: l.selection.outcomeId,
      specifier: l.selection.specifier,
    })),
  );

  const badIds = new Set<string>(
    Array.isArray(shareRes?.data?.unavailableOutcomes)
      ? shareRes.data.unavailableOutcomes
          .map((u: any) => String(u?.eventId ?? ""))
          .filter(Boolean)
      : [],
  );

  if (badIds.size > 0) {
    for (const leg of activeLegs) {
      if (badIds.has(leg.event.eventId)) {
        skippedMatches.push({
          tipId: leg.item.id,
          fixture: `${leg.item.homeTeam} vs ${leg.item.awayTeam}`,
          reason: "Suspended or settled on SportyBet at booking time",
        });
      }
    }
    activeLegs = activeLegs.filter((l) => !badIds.has(l.event.eventId));
    if (activeLegs.length > 0) {
      shareRes = await postSportyBetShare(
        activeLegs.map((l) => ({
          eventId: l.selection.eventId,
          marketId: l.selection.marketId,
          outcomeId: l.selection.outcomeId,
          specifier: l.selection.specifier,
        })),
      );
    }
  }

  if (shareRes?.bizCode !== 10000 || !shareRes?.data?.shareCode) {
    const err = new Error(
      shareRes?.message || "SportyBet could not generate a booking code for these selections.",
    ) as Error & { statusCode?: number };
    err.statusCode = 502;
    throw err;
  }

  const shareCode = String(shareRes.data.shareCode);
  const shareUrl = `https://www.sportybet.com/ng/?shareCode=${encodeURIComponent(shareCode)}`;

  const bookedLegs: SportyBetBookedLeg[] = activeLegs.map((leg) => {
    const cat = leg.event.sport?.category?.name;
    const tour = leg.event.sport?.category?.tournament?.name;
    const leagueLabel =
      cat && tour ? `${cat} · ${tour}` : leg.item.leagueName;
    return {
      tipId: leg.item.id,
      fixture: `${leg.item.homeTeam} vs ${leg.item.awayTeam}`,
      sportyEventName: `${leg.event.homeTeamName} vs ${leg.event.awayTeamName}`,
      eventId: leg.event.eventId,
      league: leagueLabel,
      tipsterName: sourceTag,
      tipsterTier: "Exclusive",
      marketType: "Other",
      decodedPick: leg.item.selection,
      confidencePct: leg.item.modelProb,
      winScore: leg.item.modelProb,
      sportyMarketDesc: leg.selection.sportyMarketDesc,
      sportyOutcomeDesc: leg.selection.sportyOutcomeDesc,
      sportyOdds: leg.selection.sportyOdds,
    };
  });

  const combinedOdds = bookedLegs.reduce(
    (acc, leg) => acc * Math.max(1.01, parseFloat(leg.sportyOdds) || 1.01),
    1,
  );

  return {
    shareCode,
    shareUrl,
    totalOdds: combinedOdds.toFixed(2),
    bookedCount: bookedLegs.length,
    totalMatchedAvailable: matchedLegs.length,
    totalCandidateMatches: Math.min(maxLegs, vipPicks.length),
    selectionLabel,
    bookedLegs,
    skippedMatches,
    generatedAt: new Date().toISOString(),
  };
}

