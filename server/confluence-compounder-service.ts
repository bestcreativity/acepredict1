import {
  fetchBet9jaEvents,
  type Bet9jaEvent,
} from "./bet9ja-service.ts";
import {
  fetchBetPawaEvents,
  type BetPawaEvent,
} from "./betpawa-service.ts";
import {
  fetchDroppingOddsData,
  type DroppingOddsPick,
} from "./dropping-odds-service.ts";
import { scanFixedTradeSuspects, type FixedTradeSuspect } from "./fixed-trade-service.ts";
import { fetchDailyMatches } from "./matches-service.ts";
import { type DailyMatch } from "./prediction-engine.ts";
import {
  getSportyBetEventPool,
  teamSimilarity,
  type SportyBetEvent,
} from "./sportybet-service.ts";
import {
  fetch1xBetEvents,
  parseBpOdd,
  parseSbOdd,
  parseXbOdd,
  type BookmakerName,
  type OneXBetEvent,
} from "./surebet-service.ts";
import {
  fetchLiveSoccertipstersSlate,
  fetchLiveTipstarSlate,
  type ScrapedPaidTip,
} from "./tipstar-service.ts";
import {
  getDefaultTodayWindow,
  isExchangeEventTodayOrLive,
  isKickoffTodayOrLive,
} from "./today-filter.ts";

export type CanonicalDirection =
  | "HOME"
  | "AWAY"
  | "DRAW"
  | "DC_1X"
  | "DC_X2"
  | "OVER_15"
  | "OVER_25"
  | "UNDER_25"
  | "BTTS_YES"
  | "OTHER";

export type EngineSourceId =
  | "TIPSTAR ONE"
  | "TIPSTAR TWO"
  | "REAL ODDS"
  | "ESPN MODEL"
  | "FIXED-TRADE";

export interface ExchangeQuoteItem {
  bookmaker: BookmakerName;
  odds: number | null;
  available: boolean;
  isLive: boolean;
}

export interface ConfluenceEngineSignal {
  engine: EngineSourceId;
  pick: string;
  direction: CanonicalDirection;
  confidencePct: number;
  status: "AGREE" | "SUPPORT" | "CONFLICT" | "NEUTRAL";
  detail: string;
}

export interface ConfluenceMatchItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  market: string;
  selection: string;
  direction: CanonicalDirection;
  tier: "4+ LOCK" | "3+ CONSENSUS" | "2+ ALIGNED" | "CONFLICT WATCH";
  alignedEnginesCount: number;
  totalActiveEngines: number;
  conflictDetected: boolean;
  conflictSummary: string | null;
  confluenceScore: number;
  confidencePct: number;
  bestExchange: BookmakerName | null;
  bestOdds: number | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  signals: ConfluenceEngineSignal[];
  thesis: string;
}

export interface ConfluenceDeskResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalScanned: number;
    fourPlusLocks: number;
    threePlusConsensus: number;
    conflictWarnings: number;
    multiExchangeVerified: number;
    topConfluenceScore: number;
  };
  items: ConfluenceMatchItem[];
}

export type SafeMarketCategory =
  | "OVER_15"
  | "DOUBLE_CHANCE"
  | "DNB"
  | "ASIAN_HANDICAP";

export interface SafeCompounderPick {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: SafeMarketCategory;
  categoryLabel: string;
  market: string;
  selection: string;
  safetyScore: number;
  hitProbabilityPct: number;
  confidencePct: number;
  riskGrade: "FORTRESS" | "SHIELD" | "STEADY";
  bestExchange: BookmakerName | null;
  bestOdds: number;
  fairOdds: number;
  edgePct: number | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  backingEngines: string[];
  expectedGoalsTotal: number | null;
  safetyThesis: string;
  riskNote: string;
}

export interface SafeCompounderResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalSafePicks: number;
    fortressCount: number;
    over15Count: number;
    doubleChanceCount: number;
    dnbCount: number;
    asianHandicapCount: number;
    avgHitProbabilityPct: number;
  };
  picks: SafeCompounderPick[];
}

const CACHE_TTL_MS = 60_000;
let confluenceCache: { fetchedAt: number; data: ConfluenceDeskResponse } | null = null;
let safeCache: { fetchedAt: number; data: SafeCompounderResponse } | null = null;
let confluenceInflight: Promise<ConfluenceDeskResponse> | null = null;
let safeInflight: Promise<SafeCompounderResponse> | null = null;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function formatKickoffDisplay(iso: string, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback.trim();
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "Today";
  return dt.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Lagos",
  });
}

function normalizeDirection(
  rawText: string,
  homeTeam: string,
  awayTeam: string,
): CanonicalDirection {
  const lower = (rawText || "").toLowerCase();
  if (!lower) return "OTHER";

  if (/\b1x\b/.test(lower) || lower.includes("home or draw")) return "DC_1X";
  if (/\bx2\b/.test(lower) || lower.includes("draw or away")) return "DC_X2";

  if (lower.includes("over 1.5") || lower.includes("o1.5")) return "OVER_15";
  if (lower.includes("over 2") || lower.includes("over 3") || /\bover\b/.test(lower)) {
    return "OVER_25";
  }
  if (/\bunder\b/.test(lower)) return "UNDER_25";
  if (lower.includes("gg") || lower.includes("both teams") || lower.includes("btts yes")) {
    return "BTTS_YES";
  }

  const hSim = teamSimilarity(rawText, homeTeam);
  const aSim = teamSimilarity(rawText, awayTeam);
  if (hSim >= 0.45 && hSim > aSim + 0.08) return "HOME";
  if (aSim >= 0.45 && aSim > hSim + 0.08) return "AWAY";

  if (/\bhome\b|\(1\)|\b1\b/.test(lower) && !/\baway\b/.test(lower)) return "HOME";
  if (/\baway\b|\(2\)|\b2\b/.test(lower) && !/\bhome\b/.test(lower)) return "AWAY";
  if (/\bdraw\b|\(x\)/.test(lower)) return "DRAW";

  return "OTHER";
}

function directionFamily(dir: CanonicalDirection): string {
  switch (dir) {
    case "HOME":
    case "DC_1X":
      return "SIDE_HOME";
    case "AWAY":
    case "DC_X2":
      return "SIDE_AWAY";
    case "DRAW":
      return "SIDE_DRAW";
    case "OVER_15":
    case "OVER_25":
    case "BTTS_YES":
      return "GOALS_OVER";
    case "UNDER_25":
      return "GOALS_UNDER";
    default:
      return "OTHER";
  }
}

function areDirectionsCompatible(a: CanonicalDirection, b: CanonicalDirection): boolean {
  if (a === b) return true;
  if (a === "OTHER" || b === "OTHER") return false;
  const fa = directionFamily(a);
  const fb = directionFamily(b);
  if (fa === fb) return true;
  if (
    (a === "DRAW" && (b === "DC_1X" || b === "DC_X2")) ||
    (b === "DRAW" && (a === "DC_1X" || a === "DC_X2"))
  ) {
    return true;
  }
  return false;
}

function areDirectionsConflicting(a: CanonicalDirection, b: CanonicalDirection): boolean {
  if (a === "OTHER" || b === "OTHER") return false;
  const fa = directionFamily(a);
  const fb = directionFamily(b);
  if (fa === "SIDE_HOME" && fb === "SIDE_AWAY") return true;
  if (fa === "SIDE_AWAY" && fb === "SIDE_HOME") return true;
  if (fa === "GOALS_OVER" && fb === "GOALS_UNDER") return true;
  if (fa === "GOALS_UNDER" && fb === "GOALS_OVER") return true;
  if (a === "HOME" && b === "DRAW") return true;
  if (a === "AWAY" && b === "DRAW") return true;
  return false;
}

function canonicalToMarketAndSelection(
  dir: CanonicalDirection,
  homeTeam: string,
  awayTeam: string,
): { market: string; selection: string } {
  switch (dir) {
    case "HOME":
      return { market: "1X2", selection: `${homeTeam} Win (1)` };
    case "AWAY":
      return { market: "1X2", selection: `${awayTeam} Win (2)` };
    case "DRAW":
      return { market: "1X2", selection: "Draw (X)" };
    case "DC_1X":
      return { market: "Double Chance", selection: `1X (${homeTeam} or Draw)` };
    case "DC_X2":
      return { market: "Double Chance", selection: `X2 (Draw or ${awayTeam})` };
    case "OVER_15":
      return { market: "Over/Under", selection: "Over 1.5 Goals" };
    case "OVER_25":
      return { market: "Over/Under", selection: "Over 2.5 Goals" };
    case "UNDER_25":
      return { market: "Over/Under", selection: "Under 2.5 Goals" };
    case "BTTS_YES":
      return { market: "BTTS", selection: "Yes (GG)" };
    default:
      return { market: "1X2", selection: `${homeTeam} Win (1)` };
  }
}

interface ExchangeBundle {
  sb: SportyBetEvent | null;
  bp: BetPawaEvent | null;
  xb: OneXBetEvent | null;
  b9: Bet9jaEvent | null;
}

function findMatchingExchangeEvent<T>(
  homeTeam: string,
  awayTeam: string,
  events: T[],
  getTeams: (ev: T) => [string, string],
): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const ev of events) {
    const [h, a] = getTeams(ev);
    const hSim = teamSimilarity(homeTeam, h);
    const aSim = teamSimilarity(awayTeam, a);
    if (hSim >= 0.62 && aSim >= 0.62) {
      const comb = hSim + aSim;
      if (comb > bestScore) {
        bestScore = comb;
        best = ev;
      }
    }
  }
  return best;
}

function buildExchangeBundle(
  homeTeam: string,
  awayTeam: string,
  pools: {
    sbEvents: SportyBetEvent[];
    bpEvents: BetPawaEvent[];
    xbEvents: OneXBetEvent[];
    b9Events: Bet9jaEvent[];
  },
): ExchangeBundle {
  return {
    sb: findMatchingExchangeEvent(homeTeam, awayTeam, pools.sbEvents, (e) => [
      e.homeTeamName,
      e.awayTeamName,
    ]),
    bp: findMatchingExchangeEvent(homeTeam, awayTeam, pools.bpEvents, (e) => [
      e.homeTeam,
      e.awayTeam,
    ]),
    xb: findMatchingExchangeEvent(homeTeam, awayTeam, pools.xbEvents, (e) => [
      e.O1E || e.O1,
      e.O2E || e.O2,
    ]),
    b9: findMatchingExchangeEvent(homeTeam, awayTeam, pools.b9Events, (e) => [
      e.homeTeam,
      e.awayTeam,
    ]),
  };
}

function readExchangeQuote(
  bundle: ExchangeBundle,
  kind:
    | { kind: "ML"; side: "home" | "draw" | "away" }
    | { kind: "DC"; dc: "1X" | "X2" }
    | { kind: "OU"; direction: "over" | "under"; line: number }
    | { kind: "BTTS" }
    | { kind: "DNB"; side: "home" | "away" }
    | { kind: "AH_PLUS"; side: "home" | "away"; line: number },
): {
  quotes: ExchangeQuoteItem[];
  bestExchange: BookmakerName | null;
  bestOdds: number | null;
  exchangesVerifiedCount: number;
} {
  let sbOdd: number | null = null;
  let bpOdd: number | null = null;
  let xbOdd: number | null = null;
  let b9Odd: number | null = null;

  if (bundle.sb?.markets) {
    const mk = bundle.sb.markets;
    if (kind.kind === "ML") {
      const id = kind.side === "away" ? "3" : kind.side === "draw" ? "2" : "1";
      sbOdd = parseSbOdd(mk, "1", id)?.odds ?? null;
    } else if (kind.kind === "DC") {
      const id = kind.dc === "X2" ? "11" : "9";
      sbOdd = parseSbOdd(mk, "10", id)?.odds ?? null;
    } else if (kind.kind === "OU") {
      const id = kind.direction === "under" ? "13" : "12";
      sbOdd = parseSbOdd(mk, "18", id, `total=${kind.line}`)?.odds ?? null;
    } else if (kind.kind === "BTTS") {
      sbOdd = parseSbOdd(mk, "29", "74")?.odds ?? null;
    } else if (kind.kind === "DNB") {
      const id = kind.side === "away" ? "5" : "4";
      sbOdd =
        parseSbOdd(mk, "11", id)?.odds ??
        (() => {
          const ml = parseSbOdd(mk, "1", kind.side === "away" ? "3" : "1")?.odds;
          const dr = parseSbOdd(mk, "1", "2")?.odds;
          if (!ml || !dr || dr <= 1.05) return null;
          const est = ml * (1 - 1 / dr);
          return est > 1.05 ? round2(est) : null;
        })();
    } else if (kind.kind === "AH_PLUS") {
      const outId = kind.side === "away" ? "1715" : "1714";
      const hcpSpec = kind.side === "home" ? kind.line : -kind.line;
      sbOdd =
        parseSbOdd(mk, "16", outId, `hcp=${hcpSpec}`)?.odds ??
        (kind.line === 0.5
          ? parseSbOdd(mk, "10", kind.side === "away" ? "11" : "9")?.odds ?? null
          : null);
    }
  }

  if (bundle.bp?.markets) {
    const mk = bundle.bp.markets;
    if (kind.kind === "ML") {
      const id = kind.side === "away" ? "3746" : kind.side === "draw" ? "3745" : "3744";
      bpOdd = parseBpOdd(mk, "3743", id)?.odds ?? null;
    } else if (kind.kind === "DC") {
      const id = kind.dc === "X2" ? "4695" : "4694";
      bpOdd = parseBpOdd(mk, "4693", id)?.odds ?? null;
    } else if (kind.kind === "OU") {
      const id = kind.direction === "under" ? "5002" : "5001";
      bpOdd = parseBpOdd(mk, "5000", id, kind.line)?.odds ?? null;
    } else if (kind.kind === "BTTS") {
      bpOdd = parseBpOdd(mk, "3795", "3796")?.odds ?? null;
    } else if (kind.kind === "DNB") {
      const id = kind.side === "away" ? "4705" : "4704";
      bpOdd =
        parseBpOdd(mk, "4703", id)?.odds ??
        (() => {
          const ml = parseBpOdd(mk, "3743", kind.side === "away" ? "3746" : "3744")?.odds;
          const dr = parseBpOdd(mk, "3743", "3745")?.odds;
          if (!ml || !dr || dr <= 1.05) return null;
          const est = ml * (1 - 1 / dr);
          return est > 1.05 ? round2(est) : null;
        })();
    } else if (kind.kind === "AH_PLUS") {
      const id = kind.side === "away" ? "3776" : "3775";
      bpOdd =
        parseBpOdd(mk, "3774", id, kind.line)?.odds ??
        (kind.line === 0.5
          ? parseBpOdd(mk, "4693", kind.side === "away" ? "4695" : "4694")?.odds ?? null
          : null);
    }
  }

  if (bundle.xb?.E) {
    const items = bundle.xb.E;
    if (kind.kind === "ML") {
      const t = kind.side === "away" ? 3 : kind.side === "draw" ? 2 : 1;
      xbOdd = parseXbOdd(items, 1, t)?.odds ?? null;
    } else if (kind.kind === "DC") {
      const t = kind.dc === "X2" ? 6 : 4;
      xbOdd = parseXbOdd(items, 8, t)?.odds ?? null;
    } else if (kind.kind === "OU") {
      const t = kind.direction === "under" ? 10 : 9;
      xbOdd = parseXbOdd(items, 17, t, kind.line)?.odds ?? null;
    } else if (kind.kind === "BTTS") {
      xbOdd = parseXbOdd(items, 19, 180)?.odds ?? null;
    } else if (kind.kind === "DNB") {
      const ml = parseXbOdd(items, 1, kind.side === "away" ? 3 : 1)?.odds;
      const dr = parseXbOdd(items, 1, 2)?.odds;
      if (ml && dr && dr > 1.05) {
        const est = ml * (1 - 1 / dr);
        if (est > 1.05) xbOdd = round2(est);
      }
    } else if (kind.kind === "AH_PLUS" && kind.line === 0.5) {
      xbOdd = parseXbOdd(items, 8, kind.side === "away" ? 6 : 4)?.odds ?? null;
    }
  }

  if (bundle.b9?.oddsMap) {
    const om = bundle.b9.oddsMap;
    const p = bundle.b9.isLive ? "LIVES_" : "S_";
    const read = (k: string) => {
      const v = om[k];
      return v && v > 1.01 ? round2(v) : null;
    };
    if (kind.kind === "ML") {
      b9Odd = read(`${p}1X2_${kind.side === "away" ? "2" : kind.side === "draw" ? "X" : "1"}`);
    } else if (kind.kind === "DC") {
      b9Odd = read(`${p}DC_${kind.dc}`);
    } else if (kind.kind === "OU") {
      b9Odd = read(`${p}OU@${kind.line}_${kind.direction === "under" ? "U" : "O"}`);
    } else if (kind.kind === "BTTS") {
      b9Odd = read(`${p}GGNG_Y`);
    } else if (kind.kind === "DNB") {
      b9Odd =
        read(`${p}DNB_${kind.side === "away" ? "2" : "1"}`) ??
        (() => {
          const ml = read(`${p}1X2_${kind.side === "away" ? "2" : "1"}`);
          const dr = read(`${p}1X2_X`);
          if (!ml || !dr || dr <= 1.05) return null;
          const est = ml * (1 - 1 / dr);
          return est > 1.05 ? round2(est) : null;
        })();
    } else if (kind.kind === "AH_PLUS" && kind.line === 0.5) {
      b9Odd = read(`${p}DC_${kind.side === "away" ? "X2" : "1X"}`);
    }
  }

  const quotes: ExchangeQuoteItem[] = [
    {
      bookmaker: "SportyBet",
      odds: sbOdd,
      available: Boolean(bundle.sb),
      isLive: Boolean(bundle.sb && (bundle.sb.status === 1 || /live|half/i.test(bundle.sb.matchStatus ?? ""))),
    },
    {
      bookmaker: "betPawa",
      odds: bpOdd,
      available: Boolean(bundle.bp),
      isLive: Boolean(bundle.bp?.isLive),
    },
    {
      bookmaker: "1xBet",
      odds: xbOdd,
      available: Boolean(bundle.xb),
      isLive: Boolean(bundle.xb?.isLive),
    },
    {
      bookmaker: "Bet9ja",
      odds: b9Odd,
      available: Boolean(bundle.b9),
      isLive: Boolean(bundle.b9?.isLive),
    },
  ];

  let bestExchange: BookmakerName | null = null;
  let bestOdds: number | null = null;
  let exchangesVerifiedCount = 0;
  for (const q of quotes) {
    if (q.available) exchangesVerifiedCount++;
    if (q.odds && (!bestOdds || q.odds > bestOdds)) {
      bestOdds = q.odds;
      bestExchange = q.bookmaker;
    }
  }

  return { quotes, bestExchange, bestOdds, exchangesVerifiedCount };
}

function directionToQuoteKind(dir: CanonicalDirection) {
  switch (dir) {
    case "HOME":
      return { kind: "ML" as const, side: "home" as const };
    case "AWAY":
      return { kind: "ML" as const, side: "away" as const };
    case "DRAW":
      return { kind: "ML" as const, side: "draw" as const };
    case "DC_1X":
      return { kind: "DC" as const, dc: "1X" as const };
    case "DC_X2":
      return { kind: "DC" as const, dc: "X2" as const };
    case "OVER_15":
      return { kind: "OU" as const, direction: "over" as const, line: 1.5 };
    case "OVER_25":
      return { kind: "OU" as const, direction: "over" as const, line: 2.5 };
    case "UNDER_25":
      return { kind: "OU" as const, direction: "under" as const, line: 2.5 };
    case "BTTS_YES":
      return { kind: "BTTS" as const };
    default:
      return { kind: "ML" as const, side: "home" as const };
  }
}

async function loadSharedTodayPools(forceRefresh: boolean) {
  const window = getDefaultTodayWindow();
  const [
    tipstar1Res,
    tipstar2Res,
    droppingRes,
    espnRes,
    fixedRes,
    sbRes,
    bpRes,
    xbRes,
    b9Res,
  ] = await Promise.allSettled([
    fetchLiveTipstarSlate(forceRefresh),
    fetchLiveSoccertipstersSlate(forceRefresh),
    fetchDroppingOddsData(forceRefresh),
    fetchDailyMatches(window.todayDateKey, forceRefresh),
    scanFixedTradeSuspects(forceRefresh),
    getSportyBetEventPool(),
    fetchBetPawaEvents(false),
    fetch1xBetEvents(false),
    fetchBet9jaEvents(false),
  ]);

  const tipstar1 = tipstar1Res.status === "fulfilled" ? tipstar1Res.value.tips : [];
  const tipstar2 = tipstar2Res.status === "fulfilled" ? tipstar2Res.value.tips : [];
  const dropping = droppingRes.status === "fulfilled" ? droppingRes.value.picks : [];
  const espnMatches = espnRes.status === "fulfilled" ? espnRes.value.matches : [];
  const fixedSuspects = fixedRes.status === "fulfilled" ? fixedRes.value.suspects : [];

  const sbEvents = (
    sbRes.status === "fulfilled" ? Array.from(sbRes.value.values()) : []
  ).filter((e) =>
    isExchangeEventTodayOrLive(
      e.estimateStartTime,
      e.status === 1 || /live|half/i.test(e.matchStatus ?? ""),
      window,
    ),
  );
  const bpEvents = (bpRes.status === "fulfilled" ? bpRes.value : []).filter((e) =>
    isExchangeEventTodayOrLive(e.startUtcIso, e.isLive, window),
  );
  const xbEvents = (xbRes.status === "fulfilled" ? xbRes.value : []).filter((e) =>
    isExchangeEventTodayOrLive(e.S, e.isLive, window),
  );
  const b9Events = (b9Res.status === "fulfilled" ? b9Res.value : []).filter((e) =>
    isExchangeEventTodayOrLive(e.startUtcIso, e.isLive, window),
  );

  return {
    window,
    tipstar1: tipstar1.filter((t) =>
      isKickoffTodayOrLive({ kickoffIso: t.kickoffIso, kickoffDisplay: t.kickoffDisplay }, window),
    ),
    tipstar2: tipstar2.filter((t) =>
      isKickoffTodayOrLive({ kickoffIso: t.kickoffIso, kickoffDisplay: t.kickoffDisplay }, window),
    ),
    dropping: dropping.filter((d) =>
      isKickoffTodayOrLive(
        { kickoffIso: d.kickoffIso, kickoffDisplay: d.kickoffTime, isLive: d.status === "live" },
        window,
      ),
    ),
    espnMatches: espnMatches.filter(
      (m) =>
        m.statusState !== "post" &&
        isKickoffTodayOrLive(
          { kickoffIso: m.date, kickoffDisplay: m.displayClock, isLive: m.statusState === "in" },
          window,
        ),
    ),
    fixedSuspects: fixedSuspects.filter((f) =>
      isKickoffTodayOrLive(
        { kickoffIso: f.kickoffIso, kickoffDisplay: f.kickoffTime, isLive: f.isLive },
        window,
      ),
    ),
    sbEvents,
    bpEvents,
    xbEvents,
    b9Events,
  };
}

interface FixtureClusterAccumulator {
  id: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffIso: string;
  kickoffTime: string;
  isLive: boolean;
  tip1?: ScrapedPaidTip;
  tip2?: ScrapedPaidTip;
  drop?: DroppingOddsPick;
  espn?: DailyMatch;
  fixed?: FixedTradeSuspect;
}

function espnBestDirection(m: DailyMatch): {
  dir: CanonicalDirection;
  pickLabel: string;
  conf: number;
  detail: string;
} {
  const { probHome, probAway, probDraw, probOver25, probOver15, probBttsYes, expectedTotalGoals } =
    m.model;
  const bestSide =
    probHome >= probAway && probHome >= probDraw
      ? { dir: "HOME" as const, p: probHome, label: `${m.home.name} Win` }
      : probAway >= probHome && probAway >= probDraw
        ? { dir: "AWAY" as const, p: probAway, label: `${m.away.name} Win` }
        : { dir: "DRAW" as const, p: probDraw, label: "Draw (X)" };

  if (probOver25 >= bestSide.p && probOver25 >= 57) {
    return {
      dir: "OVER_25",
      pickLabel: `Over 2.5 Goals (${Math.round(probOver25)}%)`,
      conf: Math.round(probOver25),
      detail: `xG ${expectedTotalGoals.toFixed(2)} · O1.5 ${Math.round(probOver15)}% · BTTS ${Math.round(probBttsYes)}%`,
    };
  }
  return {
    dir: bestSide.dir,
    pickLabel: `${bestSide.label} (${Math.round(bestSide.p)}%)`,
    conf: Math.round(bestSide.p),
    detail: `Poisson ${Math.round(probHome)}/${Math.round(probDraw)}/${Math.round(probAway)} · xG ${expectedTotalGoals.toFixed(2)}`,
  };
}

export async function scanConfluenceDesk(
  forceRefresh = false,
): Promise<ConfluenceDeskResponse> {
  if (!forceRefresh && confluenceCache && Date.now() - confluenceCache.fetchedAt < CACHE_TTL_MS) {
    return confluenceCache.data;
  }
  if (!forceRefresh && confluenceInflight) {
    return confluenceInflight;
  }

  confluenceInflight = (async () => {
    try {
      const pools = await loadSharedTodayPools(forceRefresh);
      const accumulators: FixtureClusterAccumulator[] = [];

      const findOrCreateAcc = (
        home: string,
        away: string,
        league: string,
        kickoffIso: string,
        kickoffDisplay: string,
        isLive: boolean,
        fallbackId: string,
      ): FixtureClusterAccumulator => {
        let best: FixtureClusterAccumulator | null = null;
        let bestScore = 0;
        for (const acc of accumulators) {
          const hSim = teamSimilarity(home, acc.homeTeam);
          const aSim = teamSimilarity(away, acc.awayTeam);
          if (hSim >= 0.62 && aSim >= 0.62 && hSim + aSim > bestScore) {
            bestScore = hSim + aSim;
            best = acc;
          }
        }
        if (best) {
          if (isLive) best.isLive = true;
          if (!best.kickoffIso && kickoffIso) best.kickoffIso = kickoffIso;
          if (!best.league || best.league === "Football") best.league = league;
          return best;
        }
        const created: FixtureClusterAccumulator = {
          id: fallbackId,
          homeTeam: home,
          awayTeam: away,
          league: league || "Football",
          kickoffIso,
          kickoffTime: formatKickoffDisplay(kickoffIso, kickoffDisplay),
          isLive,
        };
        accumulators.push(created);
        return created;
      };

      for (const t of pools.tipstar1) {
        const acc = findOrCreateAcc(
          t.homeTeam,
          t.awayTeam,
          t.league,
          t.kickoffIso,
          t.kickoffDisplay,
          false,
          `conf-t1-${t.id}`,
        );
        if (!acc.tip1 || t.decodedConfidence > acc.tip1.decodedConfidence) {
          acc.tip1 = t;
        }
      }

      for (const t of pools.tipstar2) {
        const acc = findOrCreateAcc(
          t.homeTeam,
          t.awayTeam,
          t.league,
          t.kickoffIso,
          t.kickoffDisplay,
          false,
          `conf-t2-${t.id}`,
        );
        if (!acc.tip2 || t.decodedConfidence > acc.tip2.decodedConfidence) {
          acc.tip2 = t;
        }
      }

      for (const d of pools.dropping) {
        const acc = findOrCreateAcc(
          d.homeTeam,
          d.awayTeam,
          d.league,
          d.kickoffIso,
          d.kickoffTime,
          d.status === "live",
          `conf-dr-${d.id}`,
        );
        if (!acc.drop || d.steamScore > acc.drop.steamScore) {
          acc.drop = d;
        }
      }

      for (const m of pools.espnMatches) {
        const acc = findOrCreateAcc(
          m.home.name,
          m.away.name,
          m.leagueName,
          m.date,
          m.displayClock,
          m.statusState === "in",
          `conf-espn-${m.id}`,
        );
        acc.espn = m;
      }

      for (const f of pools.fixedSuspects) {
        const acc = findOrCreateAcc(
          f.homeTeam,
          f.awayTeam,
          f.league,
          f.kickoffIso,
          f.kickoffTime,
          f.isLive,
          `conf-fx-${f.id}`,
        );
        if (!acc.fixed || f.suspicionScore > acc.fixed.suspicionScore) {
          acc.fixed = f;
        }
      }

      const items: ConfluenceMatchItem[] = [];

      for (const acc of accumulators) {
        const rawSignals: Array<{
          engine: EngineSourceId;
          pick: string;
          dir: CanonicalDirection;
          conf: number;
          detail: string;
          weight: number;
        }> = [];

        if (acc.tip1) {
          const dir = normalizeDirection(acc.tip1.decodedPick, acc.homeTeam, acc.awayTeam);
          rawSignals.push({
            engine: "TIPSTAR ONE",
            pick: acc.tip1.decodedPick,
            dir,
            conf: acc.tip1.decodedConfidence,
            detail: `${acc.tip1.tipsterName} · ${acc.tip1.marketType}`,
            weight: 1.15,
          });
        }
        if (acc.tip2) {
          const dir = normalizeDirection(acc.tip2.decodedPick, acc.homeTeam, acc.awayTeam);
          rawSignals.push({
            engine: "TIPSTAR TWO",
            pick: acc.tip2.decodedPick,
            dir,
            conf: acc.tip2.decodedConfidence,
            detail: `${acc.tip2.tipsterName} · ${acc.tip2.marketType}`,
            weight: 1.05,
          });
        }
        if (acc.drop) {
          const dir = normalizeDirection(acc.drop.predictedPick, acc.homeTeam, acc.awayTeam);
          rawSignals.push({
            engine: "REAL ODDS",
            pick: acc.drop.predictedPick,
            dir,
            conf: acc.drop.confidencePct,
            detail: `${acc.drop.dropPct.toFixed(1)}% drop${acc.drop.pinnacleConfirmed ? " · Pinnacle" : ""}`,
            weight: acc.drop.pinnacleConfirmed ? 1.35 : 1.1,
          });
        }
        if (acc.espn) {
          const em = espnBestDirection(acc.espn);
          rawSignals.push({
            engine: "ESPN MODEL",
            pick: em.pickLabel,
            dir: em.dir,
            conf: em.conf,
            detail: em.detail,
            weight: 1.0,
          });
        }
        if (acc.fixed) {
          const dir = normalizeDirection(
            `${acc.fixed.suspectedMarket} ${acc.fixed.suspectedSelection}`,
            acc.homeTeam,
            acc.awayTeam,
          );
          rawSignals.push({
            engine: "FIXED-TRADE",
            pick: acc.fixed.suspectedSelection,
            dir,
            conf: acc.fixed.confidencePct,
            detail: `${acc.fixed.riskTier} (${acc.fixed.suspicionScore}pts) · ${acc.fixed.suspectedPattern}`,
            weight: acc.fixed.riskTier === "CRITICAL" ? 1.1 : 0.9,
          });
        }

        if (rawSignals.length < 2) continue;

        // Vote for strongest supported canonical direction
        const voteMap = new Map<
          CanonicalDirection,
          { score: number; count: number; confSum: number }
        >();
        for (const sig of rawSignals) {
          if (sig.dir === "OTHER") continue;
          const prev = voteMap.get(sig.dir) ?? { score: 0, count: 0, confSum: 0 };
          voteMap.set(sig.dir, {
            score: prev.score + sig.weight * (sig.conf / 100),
            count: prev.count + 1,
            confSum: prev.confSum + sig.conf,
          });
        }

        // Also credit compatible signals (e.g. HOME + DC_1X both favor HOME)
        let primaryDir: CanonicalDirection = "HOME";
        let bestVoteScore = -1;
        for (const [candDir, base] of voteMap.entries()) {
          let totalWeight = base.score;
          for (const sig of rawSignals) {
            if (sig.dir !== candDir && areDirectionsCompatible(candDir, sig.dir)) {
              totalWeight += sig.weight * 0.72 * (sig.conf / 100);
            }
          }
          if (totalWeight > bestVoteScore) {
            bestVoteScore = totalWeight;
            primaryDir = candDir;
          }
        }
        if (bestVoteScore < 0) continue;

        const signals: ConfluenceEngineSignal[] = [];
        let alignedEnginesCount = 0;
        const conflicts: string[] = [];
        let confWeightedSum = 0;
        let confWeightTotal = 0;

        for (const sig of rawSignals) {
          let status: ConfluenceEngineSignal["status"] = "NEUTRAL";
          if (sig.dir === primaryDir) {
            status = "AGREE";
            alignedEnginesCount++;
            confWeightedSum += sig.conf * sig.weight;
            confWeightTotal += sig.weight;
          } else if (areDirectionsCompatible(primaryDir, sig.dir)) {
            status = "SUPPORT";
            alignedEnginesCount++;
            confWeightedSum += sig.conf * sig.weight * 0.9;
            confWeightTotal += sig.weight * 0.9;
          } else if (areDirectionsConflicting(primaryDir, sig.dir)) {
            status = "CONFLICT";
            conflicts.push(`${sig.engine} leans ${sig.pick}`);
          }

          signals.push({
            engine: sig.engine,
            pick: sig.pick,
            direction: sig.dir,
            confidencePct: sig.conf,
            status,
            detail: sig.detail,
          });
        }

        if (alignedEnginesCount < 2) continue;

        const conflictDetected = conflicts.length > 0;
        const bundle = buildExchangeBundle(acc.homeTeam, acc.awayTeam, pools);
        const quoteRead = readExchangeQuote(bundle, directionToQuoteKind(primaryDir));
        const { market, selection } = canonicalToMarketAndSelection(
          primaryDir,
          acc.homeTeam,
          acc.awayTeam,
        );

        const avgConf = confWeightTotal > 0 ? confWeightedSum / confWeightTotal : 64;
        const pinnacleBonus = acc.drop?.pinnacleConfirmed && signals.some((s) => s.engine === "REAL ODDS" && s.status !== "CONFLICT") ? 8 : 0;
        const liquidityBonus = quoteRead.exchangesVerifiedCount >= 3 ? 6 : quoteRead.exchangesVerifiedCount >= 2 ? 3 : 0;
        const conflictPenalty = conflictDetected ? conflicts.length * 18 : 0;
        const confluenceScore = Math.round(
          clamp(
            alignedEnginesCount * 20 + (avgConf - 50) * 0.45 + pinnacleBonus + liquidityBonus - conflictPenalty,
            32,
            99,
          ),
        );

        const tier: ConfluenceMatchItem["tier"] = conflictDetected
          ? "CONFLICT WATCH"
          : alignedEnginesCount >= 4
            ? "4+ LOCK"
            : alignedEnginesCount === 3
              ? "3+ CONSENSUS"
              : "2+ ALIGNED";

        const agreeNames = signals
          .filter((s) => s.status === "AGREE" || s.status === "SUPPORT")
          .map((s) => s.engine)
          .join(" + ");
        const thesis = conflictDetected
          ? `${alignedEnginesCount} engines favor ${selection}, but conflict flagged (${conflicts[0]}). Reduce size or hedge.`
          : `${alignedEnginesCount} independent engines (${agreeNames}) align on ${selection} with ${quoteRead.exchangesVerifiedCount}/4 exchanges live.`;

        items.push({
          id: acc.id,
          fixture: `${acc.homeTeam} vs ${acc.awayTeam}`,
          homeTeam: acc.homeTeam,
          awayTeam: acc.awayTeam,
          league: acc.league,
          kickoffTime: acc.kickoffTime,
          kickoffIso: acc.kickoffIso,
          isLive: acc.isLive,
          market,
          selection,
          direction: primaryDir,
          tier,
          alignedEnginesCount,
          totalActiveEngines: rawSignals.length,
          conflictDetected,
          conflictSummary: conflicts.length > 0 ? conflicts.join(" · ") : null,
          confluenceScore,
          confidencePct: Math.round(clamp(avgConf + (alignedEnginesCount - 2) * 3 - (conflictDetected ? 8 : 0), 50, 95)),
          bestExchange: quoteRead.bestExchange,
          bestOdds: quoteRead.bestOdds,
          exchangesVerifiedCount: quoteRead.exchangesVerifiedCount,
          quotes: quoteRead.quotes,
          signals,
          thesis,
        });
      }

      items.sort((a, b) => {
        if (a.conflictDetected !== b.conflictDetected) return a.conflictDetected ? 1 : -1;
        if (b.alignedEnginesCount !== a.alignedEnginesCount) {
          return b.alignedEnginesCount - a.alignedEnginesCount;
        }
        if (b.confluenceScore !== a.confluenceScore) return b.confluenceScore - a.confluenceScore;
        return b.exchangesVerifiedCount - a.exchangesVerifiedCount;
      });

      const response: ConfluenceDeskResponse = {
        generatedAt: new Date().toISOString(),
        todayDateKey: pools.window.todayDateKey,
        summary: {
          totalScanned: items.length,
          fourPlusLocks: items.filter((i) => i.tier === "4+ LOCK").length,
          threePlusConsensus: items.filter((i) => i.tier === "3+ CONSENSUS" || i.tier === "4+ LOCK").length,
          conflictWarnings: items.filter((i) => i.conflictDetected).length,
          multiExchangeVerified: items.filter((i) => i.exchangesVerifiedCount >= 2).length,
          topConfluenceScore: items[0]?.confluenceScore ?? 0,
        },
        items,
      };

      confluenceCache = { fetchedAt: Date.now(), data: response };
      return response;
    } finally {
      confluenceInflight = null;
    }
  })();

  return confluenceInflight;
}

function findEspnMatch(home: string, away: string, espnMatches: DailyMatch[]): DailyMatch | null {
  let best: DailyMatch | null = null;
  let bestScore = 0;
  for (const m of espnMatches) {
    const hSim = teamSimilarity(home, m.home.name);
    const aSim = teamSimilarity(away, m.away.name);
    if (hSim >= 0.6 && aSim >= 0.6 && hSim + aSim > bestScore) {
      bestScore = hSim + aSim;
      best = m;
    }
  }
  return best;
}

export async function scanSafeCompounderDesk(
  forceRefresh = false,
): Promise<SafeCompounderResponse> {
  if (!forceRefresh && safeCache && Date.now() - safeCache.fetchedAt < CACHE_TTL_MS) {
    return safeCache.data;
  }
  if (!forceRefresh && safeInflight) {
    return safeInflight;
  }

  safeInflight = (async () => {
    try {
      const pools = await loadSharedTodayPools(forceRefresh);
      const picks: SafeCompounderPick[] = [];
      const seenKeys = new Set<string>();

      interface SafeUniverseItem {
        id: string;
        homeTeam: string;
        awayTeam: string;
        league: string;
        kickoffIso: string;
        kickoffTime: string;
        isLive: boolean;
        espn: DailyMatch | null;
        drop: DroppingOddsPick | null;
        tip: ScrapedPaidTip | null;
      }

      const universe: SafeUniverseItem[] = [];
      const addOrMergeUniverse = (item: SafeUniverseItem) => {
        const existing = universe.find(
          (u) =>
            teamSimilarity(u.homeTeam, item.homeTeam) >= 0.62 &&
            teamSimilarity(u.awayTeam, item.awayTeam) >= 0.62,
        );
        if (existing) {
          if (!existing.espn && item.espn) existing.espn = item.espn;
          if (!existing.drop && item.drop) existing.drop = item.drop;
          if (!existing.tip && item.tip) existing.tip = item.tip;
          if (item.isLive) existing.isLive = true;
          return;
        }
        universe.push(item);
      };

      for (const m of pools.espnMatches) {
        addOrMergeUniverse({
          id: `safe-espn-${m.id}`,
          homeTeam: m.home.name,
          awayTeam: m.away.name,
          league: m.leagueName,
          kickoffIso: m.date,
          kickoffTime: formatKickoffDisplay(m.date, m.displayClock),
          isLive: m.statusState === "in",
          espn: m,
          drop: null,
          tip: null,
        });
      }
      for (const d of pools.dropping) {
        addOrMergeUniverse({
          id: `safe-dr-${d.id}`,
          homeTeam: d.homeTeam,
          awayTeam: d.awayTeam,
          league: d.league,
          kickoffIso: d.kickoffIso,
          kickoffTime: formatKickoffDisplay(d.kickoffIso, d.kickoffTime),
          isLive: d.status === "live",
          espn: findEspnMatch(d.homeTeam, d.awayTeam, pools.espnMatches),
          drop: d,
          tip: null,
        });
      }
      for (const t of [...pools.tipstar1, ...pools.tipstar2]) {
        addOrMergeUniverse({
          id: `safe-tip-${t.id}`,
          homeTeam: t.homeTeam,
          awayTeam: t.awayTeam,
          league: t.league,
          kickoffIso: t.kickoffIso,
          kickoffTime: formatKickoffDisplay(t.kickoffIso, t.kickoffDisplay),
          isLive: false,
          espn: findEspnMatch(t.homeTeam, t.awayTeam, pools.espnMatches),
          drop: null,
          tip: t,
        });
      }
      // Also include high-liquidity multi-exchange fixtures from SportyBet pool
      for (const sb of pools.sbEvents.slice(0, 80)) {
        const leagueName =
          sb.sport?.category?.tournament?.name ?? sb.sport?.category?.name ?? "Football";
        const kickoffIso = sb.estimateStartTime
          ? new Date(sb.estimateStartTime).toISOString()
          : "";
        addOrMergeUniverse({
          id: `safe-sb-${sb.eventId}`,
          homeTeam: sb.homeTeamName,
          awayTeam: sb.awayTeamName,
          league: leagueName,
          kickoffIso,
          kickoffTime: formatKickoffDisplay(kickoffIso),
          isLive: sb.status === 1 || /live|half/i.test(sb.matchStatus ?? ""),
          espn: findEspnMatch(sb.homeTeamName, sb.awayTeamName, pools.espnMatches),
          drop: null,
          tip: null,
        });
      }

      const pushPick = (p: SafeCompounderPick) => {
        const k = `${p.homeTeam.toLowerCase()}|${p.awayTeam.toLowerCase()}|${p.category}`;
        if (seenKeys.has(k)) return;
        seenKeys.add(k);
        picks.push(p);
      };

      for (const item of universe) {
        const bundle = buildExchangeBundle(item.homeTeam, item.awayTeam, pools);
        const hasAnyExchange = Boolean(bundle.sb || bundle.bp || bundle.xb || bundle.b9);
        if (!hasAnyExchange) continue;

        const backingForOver = (): string[] => {
          const out: string[] = [];
          if (item.espn && item.espn.model.probOver15 >= 72) {
            out.push(`ESPN O1.5 ${Math.round(item.espn.model.probOver15)}%`);
          }
          if (item.drop && /over/i.test(item.drop.predictedPick)) {
            out.push(`REAL ODDS ${item.drop.dropPct.toFixed(0)}% drop`);
          }
          if (item.tip && /over/i.test(item.tip.decodedPick)) {
            out.push(`TIPSTER ${item.tip.decodedConfidence}%`);
          }
          return out;
        };

        // 1. Over 1.5 Goals Candidate
        {
          const quote = readExchangeQuote(bundle, {
            kind: "OU",
            direction: "over",
            line: 1.5,
          });
          const bestOdds = quote.bestOdds;
          if (bestOdds && bestOdds >= 1.12 && bestOdds <= 1.62) {
            const impliedHit = (1 / bestOdds) * 100;
            const espnProbPct = item.espn ? item.espn.model.probOver15 : null;
            const dropBonus =
              item.drop && /over/i.test(item.drop.predictedPick) ? 4 : 0;
            const tipBonus =
              item.tip && /over/i.test(item.tip.decodedPick) ? 3 : 0;
            const hitProb = Math.round(
              clamp(
                (espnProbPct ? espnProbPct * 0.65 + impliedHit * 0.35 : impliedHit + 2) +
                  dropBonus +
                  tipBonus,
                68,
                93,
              ),
            );
            const engines = backingForOver();
            if (espnProbPct == null || espnProbPct >= 70 || engines.length > 0) {
              const fairOdds = round2(100 / hitProb);
              const edgePct = round2(((bestOdds / fairOdds) - 1) * 100);
              const safetyScore = Math.round(
                clamp(
                  hitProb * 0.9 +
                    engines.length * 4 +
                    (quote.exchangesVerifiedCount >= 3 ? 4 : 0) +
                    (bestOdds >= 1.18 && bestOdds <= 1.42 ? 4 : 0),
                  55,
                  98,
                ),
              );
              if (hitProb >= 74) {
                pushPick({
                  id: `${item.id}-o15`,
                  fixture: `${item.homeTeam} vs ${item.awayTeam}`,
                  homeTeam: item.homeTeam,
                  awayTeam: item.awayTeam,
                  league: item.league,
                  kickoffTime: item.kickoffTime,
                  kickoffIso: item.kickoffIso,
                  isLive: item.isLive,
                  category: "OVER_15",
                  categoryLabel: "Over 1.5 Goals",
                  market: "Over/Under",
                  selection: "Over 1.5 Goals",
                  safetyScore,
                  hitProbabilityPct: hitProb,
                  confidencePct: hitProb,
                  riskGrade: hitProb >= 84 ? "FORTRESS" : hitProb >= 78 ? "SHIELD" : "STEADY",
                  bestExchange: quote.bestExchange,
                  bestOdds,
                  fairOdds,
                  edgePct,
                  exchangesVerifiedCount: quote.exchangesVerifiedCount,
                  quotes: quote.quotes,
                  backingEngines:
                    engines.length > 0 ? engines : [`Exchange Consensus (${quote.exchangesVerifiedCount}/4)`],
                  expectedGoalsTotal: item.espn ? round2(item.espn.model.expectedTotalGoals) : null,
                  safetyThesis: item.espn
                    ? `Projected ${item.espn.model.expectedTotalGoals.toFixed(2)} xG keeps 2+ match goals at ${hitProb}% probability.`
                    : `Market pricing across ${quote.exchangesVerifiedCount}/4 exchanges signals low 0-0 / 1-0 stall risk.`,
                  riskNote: "Avoid if heavy rain or defensive cup leg 0-0 grind develops.",
                });
              }
            }
          }
        }

        // 2. Double Chance (1X or X2)
        for (const dcSide of ["1X", "X2"] as const) {
          const quote = readExchangeQuote(bundle, { kind: "DC", dc: dcSide });
          const bestOdds = quote.bestOdds;
          if (!bestOdds || bestOdds < 1.12 || bestOdds > 1.72) continue;

          const teamSide = dcSide === "1X" ? item.homeTeam : item.awayTeam;
          const espnProbPct = item.espn
            ? dcSide === "1X"
              ? item.espn.model.probHomeOrDraw
              : item.espn.model.probAwayOrDraw
            : null;
          const impliedHit = (1 / bestOdds) * 100;
          if (espnProbPct != null && espnProbPct < 70) continue;

          const dropSupports =
            item.drop &&
            ((dcSide === "1X" &&
              (teamSimilarity(item.drop.predictedPick, item.homeTeam) >= 0.45 ||
                /\b1x\b/i.test(item.drop.predictedPick))) ||
              (dcSide === "X2" &&
                (teamSimilarity(item.drop.predictedPick, item.awayTeam) >= 0.45 ||
                  /\bx2\b/i.test(item.drop.predictedPick))));
          const tipSupports =
            item.tip &&
            ((dcSide === "1X" && teamSimilarity(item.tip.decodedPick, item.homeTeam) >= 0.45) ||
              (dcSide === "X2" && teamSimilarity(item.tip.decodedPick, item.awayTeam) >= 0.45));

          const hitProb = Math.round(
            clamp(
              (espnProbPct ? espnProbPct * 0.65 + impliedHit * 0.35 : impliedHit + 1.5) +
                (dropSupports ? 4 : 0) +
                (tipSupports ? 3 : 0),
              68,
              92,
            ),
          );
          if (hitProb < 73) continue;

          const engines: string[] = [];
          if (espnProbPct) engines.push(`ESPN ${Math.round(espnProbPct)}%`);
          if (dropSupports && item.drop) engines.push(`REAL ODDS ${item.drop.dropPct.toFixed(0)}%`);
          if (tipSupports) engines.push("TIPSTER");

          const fairOdds = round2(100 / hitProb);
          const edgePct = round2(((bestOdds / fairOdds) - 1) * 100);
          const safetyScore = Math.round(
            clamp(
              hitProb * 0.9 +
                engines.length * 4.5 +
                (quote.exchangesVerifiedCount >= 3 ? 4 : 0),
              55,
              98,
            ),
          );

          pushPick({
            id: `${item.id}-dc-${dcSide}`,
            fixture: `${item.homeTeam} vs ${item.awayTeam}`,
            homeTeam: item.homeTeam,
            awayTeam: item.awayTeam,
            league: item.league,
            kickoffTime: item.kickoffTime,
            kickoffIso: item.kickoffIso,
            isLive: item.isLive,
            category: "DOUBLE_CHANCE",
            categoryLabel: `Double Chance ${dcSide}`,
            market: "Double Chance",
            selection:
              dcSide === "1X"
                ? `1X (${item.homeTeam} or Draw)`
                : `X2 (Draw or ${item.awayTeam})`,
            safetyScore,
            hitProbabilityPct: hitProb,
            confidencePct: hitProb,
            riskGrade: hitProb >= 84 ? "FORTRESS" : hitProb >= 78 ? "SHIELD" : "STEADY",
            bestExchange: quote.bestExchange,
            bestOdds,
            fairOdds,
            edgePct,
            exchangesVerifiedCount: quote.exchangesVerifiedCount,
            quotes: quote.quotes,
            backingEngines:
              engines.length > 0 ? engines : [`2-Way Draw Shield (${quote.exchangesVerifiedCount}/4)`],
            expectedGoalsTotal: item.espn ? round2(item.espn.model.expectedTotalGoals) : null,
            safetyThesis: `Covers 2 of 3 full-time outcomes (Win + Draw) behind ${teamSide}.`,
            riskNote: "Only loses on an outright defeat by the protected side.",
          });
        }

        // 3. Draw No Bet (DNB)
        for (const side of ["home", "away"] as const) {
          const espnDnbPct = item.espn
            ? side === "home"
              ? item.espn.model.probHomeDnb
              : item.espn.model.probAwayDnb
            : null;
          if (espnDnbPct != null && espnDnbPct < 69) continue;

          const quote = readExchangeQuote(bundle, { kind: "DNB", side });
          const bestOdds = quote.bestOdds;
          if (!bestOdds || bestOdds < 1.15 || bestOdds > 1.85) continue;

          const teamName = side === "home" ? item.homeTeam : item.awayTeam;
          const dropSupports =
            item.drop && teamSimilarity(item.drop.predictedPick, teamName) >= 0.45;
          const impliedNoDraw = (1 / bestOdds) * 100;
          const hitProb = Math.round(
            clamp(
              (espnDnbPct ? espnDnbPct * 0.65 + impliedNoDraw * 0.35 : impliedNoDraw + 2) +
                (dropSupports ? 4 : 0),
              68,
              90,
            ),
          );
          if (hitProb < 71) continue;

          const engines: string[] = [];
          if (espnDnbPct) engines.push(`ESPN DNB ${Math.round(espnDnbPct)}%`);
          if (dropSupports && item.drop) engines.push(`REAL ODDS ${item.drop.dropPct.toFixed(0)}%`);
          const fairOdds = round2(100 / hitProb);
          const edgePct = round2(((bestOdds / fairOdds) - 1) * 100);
          const safetyScore = Math.round(
            clamp(hitProb * 0.88 + engines.length * 4 + (bestOdds >= 1.24 ? 3 : 0), 54, 96),
          );

          pushPick({
            id: `${item.id}-dnb-${side}`,
            fixture: `${item.homeTeam} vs ${item.awayTeam}`,
            homeTeam: item.homeTeam,
            awayTeam: item.awayTeam,
            league: item.league,
            kickoffTime: item.kickoffTime,
            kickoffIso: item.kickoffIso,
            isLive: item.isLive,
            category: "DNB",
            categoryLabel: "Draw No Bet",
            market: "Draw No Bet",
            selection: `${teamName} DNB`,
            safetyScore,
            hitProbabilityPct: hitProb,
            confidencePct: hitProb,
            riskGrade: hitProb >= 82 ? "FORTRESS" : hitProb >= 76 ? "SHIELD" : "STEADY",
            bestExchange: quote.bestExchange,
            bestOdds,
            fairOdds,
            edgePct,
            exchangesVerifiedCount: quote.exchangesVerifiedCount,
            quotes: quote.quotes,
            backingEngines:
              engines.length > 0 ? engines : [`Void-on-Draw Protection (${quote.exchangesVerifiedCount}/4)`],
            expectedGoalsTotal: item.espn ? round2(item.espn.model.expectedTotalGoals) : null,
            safetyThesis: `Full stake refund on draw while capturing higher yield than Double Chance.`,
            riskNote: "Draw voids this leg to 1.00 odds inside multi-leg slips.",
          });
        }

        // 4. Asian Handicap +0.5 / +1.0 (only when AH or clear favorite/underdog spread qualifies)
        if (item.espn) {
          const favorSide: "home" | "away" =
            item.espn.model.probHomeOrDraw >= item.espn.model.probAwayOrDraw
              ? "home"
              : "away";
          const probCover =
            favorSide === "home"
              ? item.espn.model.probHomeOrDraw
              : item.espn.model.probAwayOrDraw;
          if (probCover >= 74) {
            const quote = readExchangeQuote(bundle, {
              kind: "AH_PLUS",
              side: favorSide,
              line: 0.5,
            });
            const bestOdds = quote.bestOdds;
            if (bestOdds && bestOdds >= 1.14 && bestOdds <= 1.78) {
              const teamName = favorSide === "home" ? item.homeTeam : item.awayTeam;
              const hitProb = Math.round(clamp(probCover, 72, 91));
              const fairOdds = round2(100 / hitProb);
              const edgePct = round2(((bestOdds / fairOdds) - 1) * 100);
              pushPick({
                id: `${item.id}-ah-${favorSide}`,
                fixture: `${item.homeTeam} vs ${item.awayTeam}`,
                homeTeam: item.homeTeam,
                awayTeam: item.awayTeam,
                league: item.league,
                kickoffTime: item.kickoffTime,
                kickoffIso: item.kickoffIso,
                isLive: item.isLive,
                category: "ASIAN_HANDICAP",
                categoryLabel: "Asian Handicap +0.5",
                market: "Asian Handicap",
                selection: `${teamName} +0.5 AH`,
                safetyScore: Math.round(clamp(hitProb * 0.89 + (quote.exchangesVerifiedCount >= 3 ? 4 : 1), 54, 96)),
                hitProbabilityPct: hitProb,
                confidencePct: hitProb,
                riskGrade: hitProb >= 84 ? "FORTRESS" : hitProb >= 78 ? "SHIELD" : "STEADY",
                bestExchange: quote.bestExchange,
                bestOdds,
                fairOdds,
                edgePct,
                exchangesVerifiedCount: quote.exchangesVerifiedCount,
                quotes: quote.quotes,
                backingEngines: [`ESPN Model ${Math.round(probCover)}%`],
                expectedGoalsTotal: round2(item.espn.model.expectedTotalGoals),
                safetyThesis: `${teamName} starts +0.5 ahead — wins on any victory or draw with Asian pricing.`,
                riskNote: "Falls back to Double Chance if +0.5 line closes prior to kickoff.",
              });
            }
          }
        }
      }

      picks.sort((a, b) => {
        if (b.safetyScore !== a.safetyScore) return b.safetyScore - a.safetyScore;
        if (b.hitProbabilityPct !== a.hitProbabilityPct) {
          return b.hitProbabilityPct - a.hitProbabilityPct;
        }
        return b.exchangesVerifiedCount - a.exchangesVerifiedCount;
      });

      const avgHit =
        picks.length > 0
          ? round2(picks.reduce((s, p) => s + p.hitProbabilityPct, 0) / picks.length)
          : 0;

      const response: SafeCompounderResponse = {
        generatedAt: new Date().toISOString(),
        todayDateKey: pools.window.todayDateKey,
        summary: {
          totalSafePicks: picks.length,
          fortressCount: picks.filter((p) => p.riskGrade === "FORTRESS").length,
          over15Count: picks.filter((p) => p.category === "OVER_15").length,
          doubleChanceCount: picks.filter((p) => p.category === "DOUBLE_CHANCE").length,
          dnbCount: picks.filter((p) => p.category === "DNB").length,
          asianHandicapCount: picks.filter((p) => p.category === "ASIAN_HANDICAP").length,
          avgHitProbabilityPct: avgHit,
        },
        picks,
      };

      safeCache = { fetchedAt: Date.now(), data: response };
      return response;
    } finally {
      safeInflight = null;
    }
  })();

  return safeInflight;
}
