import { fetchBet9jaEvents, type Bet9jaEvent } from "./bet9ja-service.ts";
import { fetchBetPawaEvents, type BetPawaEvent } from "./betpawa-service.ts";
import {
  fetchDroppingOddsData,
  type DroppingOddsPick,
} from "./dropping-odds-service.ts";
import { fetchDailyMatches } from "./matches-service.ts";
import type { DailyMatch } from "./prediction-engine.ts";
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
import { scanLiveTradingSignals } from "./trading-service.ts";
import type { ExchangeQuoteItem } from "./confluence-compounder-service.ts";

export type HighOddsCategory =
  | "WIN_GG"
  | "WIN_OVER"
  | "HT_FT"
  | "SHARP_UNDERDOG";

export interface HighOddsAlphaItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: HighOddsCategory;
  categoryLabel: string;
  market: string;
  selection: string;
  tier: "ALPHA LOCK" | "STEAM LONGSHOT" | "COMBO EDGE";
  alphaScore: number;
  winProbPct: number;
  fairOdds: number;
  bestOdds: number;
  valueEdgePct: number;
  bestExchange: BookmakerName | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  signals: string[];
  thesis: string;
}

export interface HighOddsAlphaResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalAlphaPicks: number;
    alphaLocksCount: number;
    winComboCount: number;
    htFtLongshotCount: number;
    underdogSteamCount: number;
    maxSingleOdds: number;
    avgOdds: number;
  };
  items: HighOddsAlphaItem[];
}

export type ValueEdgeCategory = "1X2" | "OVER_UNDER" | "BTTS" | "DOUBLE_CHANCE";

export interface ValueEdgeItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: ValueEdgeCategory;
  market: string;
  selection: string;
  tier: "MAX +EV" | "SHARP +EV" | "VALUE +EV";
  fairProbPct: number;
  fairOdds: number;
  bestOdds: number;
  medianOdds: number;
  edgePct: number;
  kellyStakePct: number;
  bestExchange: BookmakerName | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  backingSources: string[];
  thesis: string;
}

export interface ValueEdgeResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalValueEdges: number;
    maxEvCount: number;
    sharpEvCount: number;
    avgEdgePct: number;
    topEdgePct: number;
    avgOdds: number;
  };
  items: ValueEdgeItem[];
}

export type FastSettleCategory =
  | "IN_PLAY_NOW"
  | "HT_OVER_05"
  | "HT_OVER_15"
  | "IMMINENT_KICKOFF";

export interface FastSettleItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  liveScore: string | null;
  matchClock: string | null;
  category: FastSettleCategory;
  settleWindow: "IN-PLAY (< 35m)" | "45M HALF-TIME" | "FAST KICKOFF";
  market: string;
  selection: string;
  confidencePct: number;
  fairOdds: number;
  bestOdds: number;
  edgePct: number | null;
  bestExchange: BookmakerName | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  pressureSummary: string;
  thesis: string;
}

export interface FastSettleResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalFastPicks: number;
    inPlayNowCount: number;
    halfTimeOverCount: number;
    imminentKickoffCount: number;
    avgConfidencePct: number;
    avgOdds: number;
  };
  items: FastSettleItem[];
}

const CACHE_TTL_MS = 60_000;
const FAST_CACHE_TTL_MS = 25_000;

let alphaCache: { fetchedAt: number; data: HighOddsAlphaResponse } | null = null;
let valueCache: { fetchedAt: number; data: ValueEdgeResponse } | null = null;
let fastCache: { fetchedAt: number; data: FastSettleResponse } | null = null;

let alphaInflight: Promise<HighOddsAlphaResponse> | null = null;
let valueInflight: Promise<ValueEdgeResponse> | null = null;
let fastInflight: Promise<FastSettleResponse> | null = null;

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

function findByTeams<T>(
  homeTeam: string,
  awayTeam: string,
  list: T[],
  getTeams: (ev: T) => [string, string],
): T | null {
  return findMatchingExchangeEvent(homeTeam, awayTeam, list, getTeams);
}

async function loadPools(forceRefresh: boolean) {
  const window = getDefaultTodayWindow();
  const [
    tip1Res,
    tip2Res,
    dropRes,
    espnRes,
    sbRes,
    bpRes,
    xbRes,
    b9Res,
  ] = await Promise.allSettled([
    fetchLiveTipstarSlate(forceRefresh),
    fetchLiveSoccertipstersSlate(forceRefresh),
    fetchDroppingOddsData(forceRefresh),
    fetchDailyMatches(window.todayDateKey, forceRefresh),
    getSportyBetEventPool(),
    fetchBetPawaEvents(false),
    fetch1xBetEvents(false),
    fetchBet9jaEvents(false),
  ]);

  const tip1 = (tip1Res.status === "fulfilled" ? tip1Res.value.tips : []).filter((t) =>
    isKickoffTodayOrLive({ kickoffIso: t.kickoffIso, kickoffDisplay: t.kickoffDisplay }, window),
  );
  const tip2 = (tip2Res.status === "fulfilled" ? tip2Res.value.tips : []).filter((t) =>
    isKickoffTodayOrLive({ kickoffIso: t.kickoffIso, kickoffDisplay: t.kickoffDisplay }, window),
  );
  const dropping = (dropRes.status === "fulfilled" ? dropRes.value.picks : []).filter((d) =>
    isKickoffTodayOrLive(
      { kickoffIso: d.kickoffIso, kickoffDisplay: d.kickoffTime, isLive: d.status === "live" },
      window,
    ),
  );
  const espnMatches = (espnRes.status === "fulfilled" ? espnRes.value.matches : []).filter(
    (m) =>
      m.statusState !== "post" &&
      isKickoffTodayOrLive(
        { kickoffIso: m.date, kickoffDisplay: m.displayClock, isLive: m.statusState === "in" },
        window,
      ),
  );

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
    tip1,
    tip2,
    dropping,
    espnMatches,
    sbEvents,
    bpEvents,
    xbEvents,
    b9Events,
  };
}

function makeBundle(
  homeTeam: string,
  awayTeam: string,
  pools: Awaited<ReturnType<typeof loadPools>>,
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

type MarketReadSpec =
  | { kind: "ML"; side: "home" | "draw" | "away" }
  | { kind: "DC"; dc: "1X" | "X2" }
  | { kind: "OU"; direction: "over" | "under"; line: number; halfTime?: boolean }
  | { kind: "BTTS"; yes: boolean }
  | { kind: "WIN_GG"; side: "home" | "away" }
  | { kind: "WIN_OVER"; side: "home" | "away"; line: number }
  | { kind: "HTFT"; ht: "1" | "X" | "2"; ft: "1" | "X" | "2" };

function summarizeQuotes(
  bundle: ExchangeBundle,
  odds: { sb: number | null; bp: number | null; xb: number | null; b9: number | null },
) {
  const quotes: ExchangeQuoteItem[] = [
    {
      bookmaker: "SportyBet",
      odds: odds.sb,
      available: Boolean(bundle.sb),
      isLive: Boolean(bundle.sb && (bundle.sb.status === 1 || /live|half/i.test(bundle.sb.matchStatus ?? ""))),
    },
    {
      bookmaker: "betPawa",
      odds: odds.bp,
      available: Boolean(bundle.bp),
      isLive: Boolean(bundle.bp?.isLive),
    },
    {
      bookmaker: "1xBet",
      odds: odds.xb,
      available: Boolean(bundle.xb),
      isLive: Boolean(bundle.xb?.isLive),
    },
    {
      bookmaker: "Bet9ja",
      odds: odds.b9,
      available: Boolean(bundle.b9),
      isLive: Boolean(bundle.b9?.isLive),
    },
  ];
  let bestExchange: BookmakerName | null = null;
  let bestOdds: number | null = null;
  let exchangesVerifiedCount = 0;
  const validOdds: number[] = [];

  for (const q of quotes) {
    if (q.available) exchangesVerifiedCount++;
    if (q.odds && q.odds > 1.01) {
      validOdds.push(q.odds);
      if (!bestOdds || q.odds > bestOdds) {
        bestOdds = q.odds;
        bestExchange = q.bookmaker;
      }
    }
  }

  validOdds.sort((a, b) => a - b);
  const medianOdds =
    validOdds.length > 0 ? validOdds[Math.floor(validOdds.length / 2)] : null;

  return { quotes, bestExchange, bestOdds, medianOdds, exchangesVerifiedCount };
}

function readExchangeMarketOdds(bundle: ExchangeBundle, spec: MarketReadSpec) {
  let sb: number | null = null;
  let bp: number | null = null;
  let xb: number | null = null;
  let b9: number | null = null;

  if (bundle.sb?.markets) {
    const mk = bundle.sb.markets;
    if (spec.kind === "ML") {
      const id = spec.side === "away" ? "3" : spec.side === "draw" ? "2" : "1";
      sb = parseSbOdd(mk, "1", id)?.odds ?? null;
    } else if (spec.kind === "DC") {
      const id = spec.dc === "X2" ? "11" : "9";
      sb = parseSbOdd(mk, "10", id)?.odds ?? null;
    } else if (spec.kind === "OU") {
      const mktId = spec.halfTime ? "68" : "18";
      const outId = spec.direction === "under" ? "13" : "12";
      sb = parseSbOdd(mk, mktId, outId, `total=${spec.line}`)?.odds ?? null;
    } else if (spec.kind === "BTTS") {
      sb = parseSbOdd(mk, "29", spec.yes ? "74" : "76")?.odds ?? null;
    } else if (spec.kind === "WIN_GG") {
      sb = parseSbOdd(mk, "35", spec.side === "away" ? "86" : "78")?.odds ?? null;
    } else if (spec.kind === "WIN_OVER") {
      sb =
        parseSbOdd(
          mk,
          "37",
          spec.side === "away" ? "804" : "796",
          `total=${spec.line}`,
        )?.odds ?? null;
    } else if (spec.kind === "HTFT") {
      const toWord = (c: "1" | "X" | "2") => (c === "1" ? "home" : c === "2" ? "away" : "draw");
      const target = `${toWord(spec.ht)}/${toWord(spec.ft)}`;
      const m47 = mk.find((m) => String(m.id) === "47" && (m.status == null || m.status === 0));
      const out = m47?.outcomes?.find(
        (o) => (o.isActive == null || o.isActive === 1) && o.desc.toLowerCase().replace(/\s+/g, "") === target,
      );
      if (out) {
        const val = parseFloat(String(out.odds));
        if (Number.isFinite(val) && val > 1.05) sb = round2(val);
      }
    }
  }

  if (bundle.bp?.markets) {
    const mk = bundle.bp.markets;
    if (spec.kind === "ML") {
      const id = spec.side === "away" ? "3746" : spec.side === "draw" ? "3745" : "3744";
      bp = parseBpOdd(mk, "3743", id)?.odds ?? null;
    } else if (spec.kind === "DC") {
      bp = parseBpOdd(mk, "4693", spec.dc === "X2" ? "4695" : "4694")?.odds ?? null;
    } else if (spec.kind === "OU" && !spec.halfTime) {
      bp = parseBpOdd(mk, "5000", spec.direction === "under" ? "5002" : "5001", spec.line)?.odds ?? null;
    } else if (spec.kind === "BTTS") {
      bp = parseBpOdd(mk, "3795", spec.yes ? "3796" : "3797")?.odds ?? null;
    }
  }

  if (bundle.xb?.E) {
    const items = bundle.xb.E;
    if (spec.kind === "ML") {
      xb = parseXbOdd(items, 1, spec.side === "away" ? 3 : spec.side === "draw" ? 2 : 1)?.odds ?? null;
    } else if (spec.kind === "DC") {
      xb = parseXbOdd(items, 8, spec.dc === "X2" ? 6 : 4)?.odds ?? null;
    } else if (spec.kind === "OU" && !spec.halfTime) {
      xb = parseXbOdd(items, 17, spec.direction === "under" ? 10 : 9, spec.line)?.odds ?? null;
    } else if (spec.kind === "BTTS") {
      xb = parseXbOdd(items, 19, spec.yes ? 180 : 181)?.odds ?? null;
    }
  }

  if (bundle.b9?.oddsMap) {
    const om = bundle.b9.oddsMap;
    const p = bundle.b9.isLive ? "LIVES_" : "S_";
    const r = (k: string) => {
      const v = om[k];
      return v && v > 1.01 ? round2(v) : null;
    };
    if (spec.kind === "ML") {
      b9 = r(`${p}1X2_${spec.side === "away" ? "2" : spec.side === "draw" ? "X" : "1"}`);
    } else if (spec.kind === "DC") {
      b9 = r(`${p}DC_${spec.dc}`);
    } else if (spec.kind === "OU" && !spec.halfTime) {
      b9 = r(`${p}OU@${spec.line}_${spec.direction === "under" ? "U" : "O"}`);
    } else if (spec.kind === "BTTS") {
      b9 = r(`${p}${spec.yes ? "GGNG_Y" : "GGNG_N"}`);
    } else if (spec.kind === "HTFT") {
      const toCap = (c: "1" | "X" | "2") => (c === "1" ? "Home" : c === "2" ? "Away" : "Draw");
      b9 =
        r(`${p}HTFT_${toCap(spec.ht)}/${toCap(spec.ft)}`) ??
        r(`${p}HTFT_${spec.ht}${spec.ft}`);
    }
  }

  return summarizeQuotes(bundle, { sb, bp, xb, b9 });
}

export async function scanHighOddsAlphaDesk(
  forceRefresh = false,
): Promise<HighOddsAlphaResponse> {
  if (!forceRefresh && alphaCache && Date.now() - alphaCache.fetchedAt < CACHE_TTL_MS) {
    return alphaCache.data;
  }
  if (!forceRefresh && alphaInflight) {
    return alphaInflight;
  }

  alphaInflight = (async () => {
    try {
      const pools = await loadPools(forceRefresh);
      const items: HighOddsAlphaItem[] = [];
      const seen = new Set<string>();

      const pushAlpha = (item: HighOddsAlphaItem) => {
        const key = `${item.homeTeam.toLowerCase()}|${item.awayTeam.toLowerCase()}|${item.category}|${item.selection}`;
        if (seen.has(key)) return;
        seen.add(key);
        items.push(item);
      };

      // 1. ESPN Focused High-Odds Markets (Win & GG, Win & Over 2.5, HT/FT)
      for (const m of pools.espnMatches) {
        const bundle = makeBundle(m.home.name, m.away.name, pools);
        const isLive = m.statusState === "in";
        const kickoffTime = formatKickoffDisplay(m.date, m.displayClock);

        const matchingDrop = findByTeams(m.home.name, m.away.name, pools.dropping, (d) => [
          d.homeTeam,
          d.awayTeam,
        ]);
        const matchingTip = findByTeams(
          m.home.name,
          m.away.name,
          [...pools.tip1, ...pools.tip2],
          (t) => [t.homeTeam, t.awayTeam],
        );

        // Win & GG
        const wg = m.model.focusedMarkets.winAndGg;
        const wgSide: "home" | "away" = /away/i.test(wg.selection) ? "away" : "home";
        const wgTeam = wgSide === "home" ? m.home.name : m.away.name;
        const wgSelection = `${wgTeam} Win & GG`;
        const wgQuotes = readExchangeMarketOdds(bundle, { kind: "WIN_GG", side: wgSide });
        const mlQuote = readExchangeMarketOdds(bundle, { kind: "ML", side: wgSide });
        const ggQuote = readExchangeMarketOdds(bundle, { kind: "BTTS", yes: true });
        const estWgOdds =
          wgQuotes.bestOdds ??
          (mlQuote.bestOdds && ggQuote.bestOdds
            ? round2(clamp(mlQuote.bestOdds * ggQuote.bestOdds * 0.88, 2.2, 9.5))
            : round2(clamp(wg.minProfitableOdds, 2.2, 8.5)));

        if (wg.modelProb >= 18 && estWgOdds >= 2.15) {
          const edgePct = round2(((estWgOdds / wg.fairOdds) - 1) * 100);
          const signals: string[] = [
            `Poisson ${wg.modelProb.toFixed(0)}% (Fair ${wg.fairOdds.toFixed(2)})`,
            `BTTS ${Math.round(m.model.probBttsYes)}%`,
          ];
          if (matchingDrop) signals.push(`Steam ${matchingDrop.dropPct.toFixed(0)}%`);
          if (matchingTip) signals.push(`Tipster ${matchingTip.decodedConfidence}%`);

          const score = Math.round(
            clamp(
              58 +
                wg.modelProb * 0.75 +
                Math.max(-5, edgePct * 0.6) +
                (matchingDrop ? 7 : 0) +
                (matchingTip ? 5 : 0),
              52,
              97,
            ),
          );
          pushAlpha({
            id: `alpha-wg-${m.id}`,
            fixture: `${m.home.name} vs ${m.away.name}`,
            homeTeam: m.home.name,
            awayTeam: m.away.name,
            league: m.leagueName,
            kickoffTime,
            kickoffIso: m.date,
            isLive,
            category: "WIN_GG",
            categoryLabel: "Win & GG",
            market: "Win & GG",
            selection: wgSelection,
            tier: score >= 82 ? "ALPHA LOCK" : "COMBO EDGE",
            alphaScore: score,
            winProbPct: Math.round(wg.modelProb),
            fairOdds: round2(wg.fairOdds),
            bestOdds: estWgOdds,
            valueEdgePct: edgePct,
            bestExchange: wgQuotes.bestExchange ?? mlQuote.bestExchange,
            exchangesVerifiedCount: wgQuotes.exchangesVerifiedCount,
            quotes: wgQuotes.bestOdds ? wgQuotes.quotes : mlQuote.quotes,
            signals,
            thesis: wg.rationale,
          });
        }

        // Win & Over 2.5
        const wo = m.model.focusedMarkets.winAndOver;
        const woSide: "home" | "away" = /away/i.test(wo.selection) ? "away" : "home";
        const woTeam = woSide === "home" ? m.home.name : m.away.name;
        const woSelection = `${woTeam} Win & Over 2.5`;
        const woQuotes = readExchangeMarketOdds(bundle, {
          kind: "WIN_OVER",
          side: woSide,
          line: 2.5,
        });
        const o25Quote = readExchangeMarketOdds(bundle, {
          kind: "OU",
          direction: "over",
          line: 2.5,
        });
        const estWoOdds =
          woQuotes.bestOdds ??
          (mlQuote.bestOdds && o25Quote.bestOdds
            ? round2(clamp(mlQuote.bestOdds * o25Quote.bestOdds * 0.78, 2.05, 7.5))
            : round2(clamp(wo.minProfitableOdds, 2.05, 6.8)));

        if (wo.modelProb >= 24 && estWoOdds >= 2.05) {
          const edgePct = round2(((estWoOdds / wo.fairOdds) - 1) * 100);
          const signals: string[] = [
            `Poisson ${wo.modelProb.toFixed(0)}% (Fair ${wo.fairOdds.toFixed(2)})`,
            `xG ${m.model.expectedTotalGoals.toFixed(2)}`,
          ];
          if (matchingDrop) signals.push(`Steam ${matchingDrop.dropPct.toFixed(0)}%`);
          const score = Math.round(
            clamp(60 + wo.modelProb * 0.7 + Math.max(-5, edgePct * 0.55) + (matchingDrop ? 7 : 0), 54, 97),
          );
          pushAlpha({
            id: `alpha-wo-${m.id}`,
            fixture: `${m.home.name} vs ${m.away.name}`,
            homeTeam: m.home.name,
            awayTeam: m.away.name,
            league: m.leagueName,
            kickoffTime,
            kickoffIso: m.date,
            isLive,
            category: "WIN_OVER",
            categoryLabel: "Win & Over 2.5",
            market: "Win & Over 2.5",
            selection: woSelection,
            tier: score >= 82 ? "ALPHA LOCK" : "COMBO EDGE",
            alphaScore: score,
            winProbPct: Math.round(wo.modelProb),
            fairOdds: round2(wo.fairOdds),
            bestOdds: estWoOdds,
            valueEdgePct: edgePct,
            bestExchange: woQuotes.bestExchange ?? mlQuote.bestExchange,
            exchangesVerifiedCount: woQuotes.exchangesVerifiedCount,
            quotes: woQuotes.bestOdds ? woQuotes.quotes : mlQuote.quotes,
            signals,
            thesis: wo.rationale,
          });
        }
      }

      // 2. Dropping Odds: HT/FT Comebacks / Turnarounds & High-Odds Sharp Underdog Steam
      for (const d of pools.dropping) {
        const bundle = makeBundle(d.homeTeam, d.awayTeam, pools);
        const isLive = d.status === "live";
        const kickoffTime = formatKickoffDisplay(d.kickoffIso, d.kickoffTime);

        // HT/FT special angles from Pinnacle/Steam engine
        for (const ang of d.htFtAngles.slice(0, 2)) {
          if (ang.steamFit === "Longshot" && ang.fitScore < 64) continue;
          const [htRaw, ftRaw] = ang.code.split("/") as ["1" | "X" | "2", "1" | "X" | "2"];
          const htQuotes = readExchangeMarketOdds(bundle, { kind: "HTFT", ht: htRaw, ft: ftRaw });
          const displayOdds = htQuotes.bestOdds ?? round2(clamp(ang.fairOdds * 0.94, 3.8, 34));
          const edgePct = round2(((displayOdds / ang.fairOdds) - 1) * 100);
          const score = Math.round(
            clamp(ang.fitScore + (d.pinnacleConfirmed ? 8 : 0) + (htQuotes.bestOdds ? 6 : 0), 55, 96),
          );

          pushAlpha({
            id: `alpha-htft-${d.id}-${ang.code}`,
            fixture: d.fixture,
            homeTeam: d.homeTeam,
            awayTeam: d.awayTeam,
            league: d.league,
            kickoffTime,
            kickoffIso: d.kickoffIso,
            isLive,
            category: "HT_FT",
            categoryLabel: `HT/FT (${ang.code})`,
            market: "HT/FT",
            selection: ang.code,
            tier: d.pinnacleConfirmed && ang.fitScore >= 72 ? "ALPHA LOCK" : "STEAM LONGSHOT",
            alphaScore: score,
            winProbPct: Math.round(ang.probPct),
            fairOdds: round2(ang.fairOdds),
            bestOdds: displayOdds,
            valueEdgePct: edgePct,
            bestExchange: htQuotes.bestExchange,
            exchangesVerifiedCount: htQuotes.exchangesVerifiedCount,
            quotes: htQuotes.quotes,
            signals: [
              `HT/FT Fit ${ang.fitScore}/100`,
              `${d.dropPct.toFixed(1)}% Steam Drop`,
              d.pinnacleConfirmed ? "Pinnacle Confirmed" : "Multi-Market Drop",
            ],
            thesis: ang.reason,
          });
        }

        // Sharp Underdog / High-Odds 1X2 Steam (>= 2.15)
        const curOdds = d.bestOdd ?? d.currentOdds;
        if (curOdds && curOdds >= 2.15 && (d.dropPct >= 6 || d.pinnacleConfirmed)) {
          const isAway = teamSimilarity(d.predictedPick, d.awayTeam) > teamSimilarity(d.predictedPick, d.homeTeam);
          const isDraw = /\bdraw\b|\(x\)/i.test(d.predictedPick);
          const side: "home" | "draw" | "away" = isDraw ? "draw" : isAway ? "away" : "home";
          const mlQuotes = readExchangeMarketOdds(bundle, { kind: "ML", side });
          const bestOdds = mlQuotes.bestOdds ?? round2(curOdds);
          const fairOdds = round2(100 / Math.max(18, d.confidencePct));
          const edgePct = round2(((bestOdds / fairOdds) - 1) * 100);
          const score = Math.round(
            clamp(d.steamScore * 0.65 + (d.pinnacleConfirmed ? 14 : 5) + Math.min(18, d.dropPct), 56, 98),
          );

          pushAlpha({
            id: `alpha-ud-${d.id}`,
            fixture: d.fixture,
            homeTeam: d.homeTeam,
            awayTeam: d.awayTeam,
            league: d.league,
            kickoffTime,
            kickoffIso: d.kickoffIso,
            isLive,
            category: "SHARP_UNDERDOG",
            categoryLabel: "Sharp Steam (2.15+)",
            market: "1X2",
            selection: d.predictedPick,
            tier: d.pinnacleConfirmed ? "ALPHA LOCK" : "STEAM LONGSHOT",
            alphaScore: score,
            winProbPct: Math.round(d.confidencePct),
            fairOdds,
            bestOdds,
            valueEdgePct: edgePct,
            bestExchange: mlQuotes.bestExchange,
            exchangesVerifiedCount: mlQuotes.exchangesVerifiedCount,
            quotes: mlQuotes.quotes,
            signals: [
              `Drop ${d.dropPct.toFixed(1)}% (${d.openOdds?.toFixed(2) ?? "—"} -> ${d.currentOdds?.toFixed(2) ?? bestOdds.toFixed(2)})`,
              d.pinnacleConfirmed ? "Pinnacle Sharp Money" : "Exchange Drop",
              d.lateSteam ? "Late Steam <30m" : "Active Steam",
            ],
            thesis: d.reasoning,
          });
        }
      }

      items.sort((a, b) => {
        if (b.alphaScore !== a.alphaScore) return b.alphaScore - a.alphaScore;
        return b.valueEdgePct - a.valueEdgePct;
      });

      const avgOdds =
        items.length > 0
          ? round2(items.reduce((s, i) => s + i.bestOdds, 0) / items.length)
          : 0;

      const response: HighOddsAlphaResponse = {
        generatedAt: new Date().toISOString(),
        todayDateKey: pools.window.todayDateKey,
        summary: {
          totalAlphaPicks: items.length,
          alphaLocksCount: items.filter((i) => i.tier === "ALPHA LOCK").length,
          winComboCount: items.filter((i) => i.category === "WIN_GG" || i.category === "WIN_OVER").length,
          htFtLongshotCount: items.filter((i) => i.category === "HT_FT").length,
          underdogSteamCount: items.filter((i) => i.category === "SHARP_UNDERDOG").length,
          maxSingleOdds: items.reduce((mx, i) => Math.max(mx, i.bestOdds), 0),
          avgOdds,
        },
        items,
      };
      alphaCache = { fetchedAt: Date.now(), data: response };
      return response;
    } finally {
      alphaInflight = null;
    }
  })();

  return alphaInflight;
}

export async function scanValueEdgeDesk(
  forceRefresh = false,
): Promise<ValueEdgeResponse> {
  if (!forceRefresh && valueCache && Date.now() - valueCache.fetchedAt < CACHE_TTL_MS) {
    return valueCache.data;
  }
  if (!forceRefresh && valueInflight) {
    return valueInflight;
  }

  valueInflight = (async () => {
    try {
      const pools = await loadPools(forceRefresh);
      const items: ValueEdgeItem[] = [];
      const seen = new Set<string>();

      const pushEdge = (item: ValueEdgeItem) => {
        const k = `${item.homeTeam.toLowerCase()}|${item.awayTeam.toLowerCase()}|${item.market}|${item.selection}`;
        if (seen.has(k)) return;
        seen.add(k);
        items.push(item);
      };

      for (const m of pools.espnMatches) {
        const bundle = makeBundle(m.home.name, m.away.name, pools);
        const hasAny = Boolean(bundle.sb || bundle.bp || bundle.xb || bundle.b9);
        if (!hasAny) continue;

        const isLive = m.statusState === "in";
        const kickoffTime = formatKickoffDisplay(m.date, m.displayClock);
        const drop = findByTeams(m.home.name, m.away.name, pools.dropping, (d) => [
          d.homeTeam,
          d.awayTeam,
        ]);
        const tip = findByTeams(
          m.home.name,
          m.away.name,
          [...pools.tip1, ...pools.tip2],
          (t) => [t.homeTeam, t.awayTeam],
        );

        const candidates: Array<{
          category: ValueEdgeCategory;
          market: string;
          selection: string;
          modelProbPct: number;
          spec: MarketReadSpec;
          directionSupports: boolean;
        }> = [
          {
            category: "1X2",
            market: "1X2",
            selection: `${m.home.name} Win (1)`,
            modelProbPct: m.model.probHome,
            spec: { kind: "ML", side: "home" },
            directionSupports: Boolean(
              (drop && teamSimilarity(drop.predictedPick, m.home.name) >= 0.45) ||
                (tip && teamSimilarity(tip.decodedPick, m.home.name) >= 0.45),
            ),
          },
          {
            category: "1X2",
            market: "1X2",
            selection: `${m.away.name} Win (2)`,
            modelProbPct: m.model.probAway,
            spec: { kind: "ML", side: "away" },
            directionSupports: Boolean(
              (drop && teamSimilarity(drop.predictedPick, m.away.name) >= 0.45) ||
                (tip && teamSimilarity(tip.decodedPick, m.away.name) >= 0.45),
            ),
          },
          {
            category: "OVER_UNDER",
            market: "Over/Under",
            selection: "Over 2.5 Goals",
            modelProbPct: m.model.probOver25,
            spec: { kind: "OU", direction: "over", line: 2.5 },
            directionSupports: Boolean(
              (drop && /over/i.test(drop.predictedPick)) ||
                (tip && /over/i.test(tip.decodedPick)),
            ),
          },
          {
            category: "BTTS",
            market: "BTTS",
            selection: "Yes (GG)",
            modelProbPct: m.model.probBttsYes,
            spec: { kind: "BTTS", yes: true },
            directionSupports: Boolean(
              (drop && /gg|btts/i.test(drop.predictedPick)) ||
                (tip && /gg|btts/i.test(tip.decodedPick)),
            ),
          },
          {
            category: "DOUBLE_CHANCE",
            market: "Double Chance",
            selection: `1X (${m.home.name} or Draw)`,
            modelProbPct: m.model.probHomeOrDraw,
            spec: { kind: "DC", dc: "1X" },
            directionSupports: Boolean(
              (drop && teamSimilarity(drop.predictedPick, m.home.name) >= 0.45) ||
                (tip && teamSimilarity(tip.decodedPick, m.home.name) >= 0.45),
            ),
          },
        ];

        for (const c of candidates) {
          const qr = readExchangeMarketOdds(bundle, c.spec);
          if (!qr.bestOdds || !qr.medianOdds || qr.bestOdds < 1.35 || qr.bestOdds > 8.5) continue;

          // Blend ESPN Poisson prob with market median implied prob (shrunk for 5% vig)
          const marketNoVigPct = clamp((1 / qr.medianOdds) * 100 * 0.96, 8, 92);
          const fairProbPct = round2(
            clamp(
              c.modelProbPct * 0.55 + marketNoVigPct * 0.45 + (c.directionSupports ? 3.5 : 0),
              12,
              90,
            ),
          );
          const fairOdds = round2(100 / fairProbPct);
          const edgePct = round2(((qr.bestOdds / fairOdds) - 1) * 100);
          if (edgePct < 4.0) continue;

          const p = fairProbPct / 100;
          const b = qr.bestOdds - 1;
          const fullKelly = ((b * p - (1 - p)) / b) * 100;
          const kellyStakePct = round2(clamp(fullKelly * 0.35, 0.5, 6.0));

          const backingSources: string[] = [
            `Poisson ${Math.round(c.modelProbPct)}%`,
            `Median ${qr.medianOdds.toFixed(2)}`,
          ];
          if (c.directionSupports && drop) backingSources.push(`Steam ${drop.dropPct.toFixed(0)}%`);
          if (c.directionSupports && tip) backingSources.push("Tipster Confirm");

          pushEdge({
            id: `ev-${m.id}-${c.category}-${c.selection.slice(0, 6)}`,
            fixture: `${m.home.name} vs ${m.away.name}`,
            homeTeam: m.home.name,
            awayTeam: m.away.name,
            league: m.leagueName,
            kickoffTime,
            kickoffIso: m.date,
            isLive,
            category: c.category,
            market: c.market,
            selection: c.selection,
            tier: edgePct >= 15 ? "MAX +EV" : edgePct >= 8 ? "SHARP +EV" : "VALUE +EV",
            fairProbPct,
            fairOdds,
            bestOdds: qr.bestOdds,
            medianOdds: qr.medianOdds,
            edgePct,
            kellyStakePct,
            bestExchange: qr.bestExchange,
            exchangesVerifiedCount: qr.exchangesVerifiedCount,
            quotes: qr.quotes,
            backingSources,
            thesis: `Exchange offers ${qr.bestOdds.toFixed(2)} vs ${fairOdds.toFixed(2)} no-vig fair price (+${edgePct.toFixed(1)}% expected value, ${kellyStakePct.toFixed(1)}% fractional Kelly).`,
          });
        }
      }

      // Cross-Exchange Outlier Pricing across S · B · X · 9 (when 2+ exchanges price same match)
      for (const sb of pools.sbEvents.slice(0, 75)) {
        const league = sb.sport?.category?.tournament?.name ?? sb.sport?.category?.name ?? "Football";
        const kickoffIso = sb.estimateStartTime ? new Date(sb.estimateStartTime).toISOString() : "";
        const kickoffTime = formatKickoffDisplay(kickoffIso);
        const bundle = makeBundle(sb.homeTeamName, sb.awayTeamName, pools);
        const matchCount =
          (bundle.sb ? 1 : 0) + (bundle.bp ? 1 : 0) + (bundle.xb ? 1 : 0) + (bundle.b9 ? 1 : 0);
        if (matchCount < 2) continue;

        for (const side of ["home", "away"] as const) {
          const qr = readExchangeMarketOdds(bundle, { kind: "ML", side });
          const quotedOdds = qr.quotes.map((q) => q.odds).filter((o): o is number => Boolean(o));
          if (quotedOdds.length < 2 || !qr.bestOdds || !qr.medianOdds) continue;
          if (qr.bestOdds < 1.5 || qr.bestOdds > 7.5) continue;

          const noVigFairProb = round2(clamp((1 / qr.medianOdds) * 100 * 0.96, 12, 85));
          const fairOdds = round2(100 / noVigFairProb);
          const edgePct = round2(((qr.bestOdds / fairOdds) - 1) * 100);
          if (edgePct < 6.0) continue;

          const p = noVigFairProb / 100;
          const b = qr.bestOdds - 1;
          const kellyStakePct = round2(clamp((((b * p - (1 - p)) / b) * 100) * 0.35, 0.5, 5.5));
          const teamName = side === "home" ? sb.homeTeamName : sb.awayTeamName;

          pushEdge({
            id: `ev-mkt-${sb.eventId}-${side}`,
            fixture: `${sb.homeTeamName} vs ${sb.awayTeamName}`,
            homeTeam: sb.homeTeamName,
            awayTeam: sb.awayTeamName,
            league,
            kickoffTime,
            kickoffIso,
            isLive: sb.status === 1 || /live|half/i.test(sb.matchStatus ?? ""),
            category: "1X2",
            market: "1X2",
            selection: `${teamName} Win (${side === "home" ? "1" : "2"})`,
            tier: edgePct >= 15 ? "MAX +EV" : edgePct >= 8 ? "SHARP +EV" : "VALUE +EV",
            fairProbPct: noVigFairProb,
            fairOdds,
            bestOdds: qr.bestOdds,
            medianOdds: qr.medianOdds,
            edgePct,
            kellyStakePct,
            bestExchange: qr.bestExchange,
            exchangesVerifiedCount: qr.exchangesVerifiedCount,
            quotes: qr.quotes,
            backingSources: [`${quotedOdds.length}-Exchange Outlier`, `Median ${qr.medianOdds.toFixed(2)}`],
            thesis: `Cross-exchange mispricing: best price ${qr.bestOdds.toFixed(2)} beats exchange median ${qr.medianOdds.toFixed(2)} (+${edgePct.toFixed(1)}% +EV).`,
          });
        }
      }

      items.sort((a, b) => {
        if (b.edgePct !== a.edgePct) return b.edgePct - a.edgePct;
        return b.exchangesVerifiedCount - a.exchangesVerifiedCount;
      });

      const avgEdgePct =
        items.length > 0 ? round2(items.reduce((s, i) => s + i.edgePct, 0) / items.length) : 0;
      const avgOdds =
        items.length > 0 ? round2(items.reduce((s, i) => s + i.bestOdds, 0) / items.length) : 0;

      const response: ValueEdgeResponse = {
        generatedAt: new Date().toISOString(),
        todayDateKey: pools.window.todayDateKey,
        summary: {
          totalValueEdges: items.length,
          maxEvCount: items.filter((i) => i.tier === "MAX +EV").length,
          sharpEvCount: items.filter((i) => i.tier === "SHARP +EV").length,
          avgEdgePct,
          topEdgePct: items[0]?.edgePct ?? 0,
          avgOdds,
        },
        items,
      };
      valueCache = { fetchedAt: Date.now(), data: response };
      return response;
    } finally {
      valueInflight = null;
    }
  })();

  return valueInflight;
}

export async function scanFastSettleDesk(
  forceRefresh = false,
): Promise<FastSettleResponse> {
  if (!forceRefresh && fastCache && Date.now() - fastCache.fetchedAt < FAST_CACHE_TTL_MS) {
    return fastCache.data;
  }
  if (!forceRefresh && fastInflight) {
    return fastInflight;
  }

  fastInflight = (async () => {
    try {
      const [pools, liveScanRes] = await Promise.all([
        loadPools(forceRefresh),
        scanLiveTradingSignals(forceRefresh).catch(() => null),
      ]);

      const items: FastSettleItem[] = [];
      const seen = new Set<string>();
      const pushFast = (item: FastSettleItem) => {
        const k = `${item.homeTeam.toLowerCase()}|${item.awayTeam.toLowerCase()}|${item.category}|${item.selection}`;
        if (seen.has(k)) return;
        seen.add(k);
        items.push(item);
      };

      // 1. Live In-Play Signals (fastest settlement: minutes!)
      if (liveScanRes?.signals) {
        for (const sig of liveScanRes.signals.slice(0, 35)) {
          const bundle = makeBundle(sig.homeTeam, sig.awayTeam, pools);
          const quotes: ExchangeQuoteItem[] = (["SportyBet", "betPawa", "1xBet", "Bet9ja"] as BookmakerName[]).map(
            (bm) => {
              const found = sig.quotes.find((q) => q.bookmaker === bm);
              return {
                bookmaker: bm,
                odds: found?.odds ?? null,
                available: Boolean(found),
                isLive: true,
              };
            },
          );
          const pressureParts: string[] = [];
          if (sig.stats?.dangerousHome != null && sig.stats?.dangerousAway != null) {
            pressureParts.push(`DA ${sig.stats.dangerousHome}-${sig.stats.dangerousAway}`);
          }
          if (sig.stats?.shotsOnHome != null && sig.stats?.shotsOnAway != null) {
            pressureParts.push(`SOT ${sig.stats.shotsOnHome}-${sig.stats.shotsOnAway}`);
          }
          pushFast({
            id: `fast-live-${sig.id}`,
            fixture: sig.fixture,
            homeTeam: sig.homeTeam,
            awayTeam: sig.awayTeam,
            league: sig.league,
            kickoffTime: sig.matchClock || "LIVE",
            kickoffIso: new Date().toISOString(),
            isLive: true,
            liveScore: sig.liveScore,
            matchClock: sig.matchClock,
            category: "IN_PLAY_NOW",
            settleWindow: "IN-PLAY (< 35m)",
            market: sig.marketLabel,
            selection: sig.outcomeLabel,
            confidencePct: sig.confidencePct,
            fairOdds: round2(sig.consensusFairOdds),
            bestOdds: round2(sig.bestOdds),
            edgePct: round2(sig.edgePct),
            bestExchange: sig.bestBookmaker,
            exchangesVerifiedCount: Math.max(sig.bookmakers.length, bundle.sb ? 1 : 0),
            quotes,
            pressureSummary: pressureParts.join(" · ") || `${sig.matchPeriod} Live Action`,
            thesis: sig.signalReason,
          });
        }
      }

      // 2. First-Half Goals (1H Over 0.5 / 1H Over 1.5) — Settles in 45 mins!
      const nowMs = Date.now();
      for (const m of pools.espnMatches) {
        const bundle = makeBundle(m.home.name, m.away.name, pools);
        const kickoffMs = Date.parse(m.date);
        const minsUntil = Number.isFinite(kickoffMs) ? Math.round((kickoffMs - nowMs) / 60_000) : 999;
        const isLive = m.statusState === "in";
        const kickoffTime = formatKickoffDisplay(m.date, m.displayClock);

        // 1H Poisson expected goals (approx 44% of full-time xG falls in 1H)
        const lambda1H = m.model.expectedTotalGoals * 0.44;
        const p1hOver05 = Math.round(clamp((1 - Math.exp(-lambda1H)) * 100, 45, 88));
        const p1hOver15 = Math.round(
          clamp((1 - (1 + lambda1H) * Math.exp(-lambda1H)) * 100, 15, 65),
        );

        if (p1hOver05 >= 68 && !isLive) {
          const qr = readExchangeMarketOdds(bundle, {
            kind: "OU",
            direction: "over",
            line: 0.5,
            halfTime: true,
          });
          const fairOdds = round2(100 / p1hOver05);
          const bestOdds = qr.bestOdds ?? round2(clamp(fairOdds * 0.96, 1.24, 1.68));
          const edgePct = round2(((bestOdds / fairOdds) - 1) * 100);

          pushFast({
            id: `fast-1h05-${m.id}`,
            fixture: `${m.home.name} vs ${m.away.name}`,
            homeTeam: m.home.name,
            awayTeam: m.away.name,
            league: m.leagueName,
            kickoffTime,
            kickoffIso: m.date,
            isLive: false,
            liveScore: null,
            matchClock: minsUntil >= 0 && minsUntil <= 180 ? `Starts in ${minsUntil}m` : kickoffTime,
            category: "HT_OVER_05",
            settleWindow: "45M HALF-TIME",
            market: "1st Half Over/Under",
            selection: "1H Over 0.5 Goals",
            confidencePct: p1hOver05,
            fairOdds,
            bestOdds,
            edgePct,
            bestExchange: qr.bestExchange,
            exchangesVerifiedCount: qr.exchangesVerifiedCount,
            quotes: qr.quotes,
            pressureSummary: `1H xG ${lambda1H.toFixed(2)} · FT O1.5 ${Math.round(m.model.probOver15)}%`,
            thesis: `Settles at Half-Time (45m): projected ${lambda1H.toFixed(2)} 1H xG gives ${p1hOver05}% chance of an opening-half goal.`,
          });
        }

        if (p1hOver15 >= 35 && !isLive) {
          const qr = readExchangeMarketOdds(bundle, {
            kind: "OU",
            direction: "over",
            line: 1.5,
            halfTime: true,
          });
          const fairOdds = round2(100 / p1hOver15);
          const bestOdds = qr.bestOdds ?? round2(clamp(fairOdds * 0.97, 2.25, 3.6));
          const edgePct = round2(((bestOdds / fairOdds) - 1) * 100);

          pushFast({
            id: `fast-1h15-${m.id}`,
            fixture: `${m.home.name} vs ${m.away.name}`,
            homeTeam: m.home.name,
            awayTeam: m.away.name,
            league: m.leagueName,
            kickoffTime,
            kickoffIso: m.date,
            isLive: false,
            liveScore: null,
            matchClock: minsUntil >= 0 && minsUntil <= 180 ? `Starts in ${minsUntil}m` : kickoffTime,
            category: "HT_OVER_15",
            settleWindow: "45M HALF-TIME",
            market: "1st Half Over/Under",
            selection: "1H Over 1.5 Goals",
            confidencePct: p1hOver15,
            fairOdds,
            bestOdds,
            edgePct,
            bestExchange: qr.bestExchange,
            exchangesVerifiedCount: qr.exchangesVerifiedCount,
            quotes: qr.quotes,
            pressureSummary: `High-Tempo 1H xG ${lambda1H.toFixed(2)} · FT xG ${m.model.expectedTotalGoals.toFixed(2)}`,
            thesis: `Big-odds 45-minute target (${bestOdds.toFixed(2)}): high opening tempo (${lambda1H.toFixed(2)} 1H xG) favors 2+ first-half goals.`,
          });
        }

        // Imminent Kickoff (< 3 hours from now)
        if (!isLive && minsUntil >= -5 && minsUntil <= 180) {
          const bestAngle = m.model.bestPick;
          const fairOdds = round2(bestAngle.fairOdds);
          const mlQuote = readExchangeMarketOdds(bundle, {
            kind: "OU",
            direction: "over",
            line: 2.5,
          });
          const bestOdds = mlQuote.bestOdds ?? round2(clamp(bestAngle.minProfitableOdds, 1.55, 3.4));
          pushFast({
            id: `fast-ko-${m.id}`,
            fixture: `${m.home.name} vs ${m.away.name}`,
            homeTeam: m.home.name,
            awayTeam: m.away.name,
            league: m.leagueName,
            kickoffTime,
            kickoffIso: m.date,
            isLive: false,
            liveScore: null,
            matchClock: `KO in ${Math.max(1, minsUntil)}m`,
            category: "IMMINENT_KICKOFF",
            settleWindow: "FAST KICKOFF",
            market: bestAngle.market,
            selection: bestAngle.selection,
            confidencePct: Math.round(bestAngle.modelProb),
            fairOdds,
            bestOdds,
            edgePct: bestAngle.edgePct ?? null,
            bestExchange: mlQuote.bestExchange,
            exchangesVerifiedCount: mlQuote.exchangesVerifiedCount,
            quotes: mlQuote.quotes,
            pressureSummary: `Starts in ${Math.max(1, minsUntil)} min · ${m.model.conviction}`,
            thesis: bestAngle.rationale,
          });
        }
      }

      items.sort((a, b) => {
        if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
        if (a.category === "HT_OVER_05" && b.category !== "HT_OVER_05" && !b.isLive) return -1;
        if (b.category === "HT_OVER_05" && a.category !== "HT_OVER_05" && !a.isLive) return 1;
        return b.confidencePct - a.confidencePct;
      });

      const avgConfidencePct =
        items.length > 0
          ? round2(items.reduce((s, i) => s + i.confidencePct, 0) / items.length)
          : 0;
      const avgOdds =
        items.length > 0 ? round2(items.reduce((s, i) => s + i.bestOdds, 0) / items.length) : 0;

      const response: FastSettleResponse = {
        generatedAt: new Date().toISOString(),
        todayDateKey: pools.window.todayDateKey,
        summary: {
          totalFastPicks: items.length,
          inPlayNowCount: items.filter((i) => i.category === "IN_PLAY_NOW").length,
          halfTimeOverCount: items.filter(
            (i) => i.category === "HT_OVER_05" || i.category === "HT_OVER_15",
          ).length,
          imminentKickoffCount: items.filter((i) => i.category === "IMMINENT_KICKOFF").length,
          avgConfidencePct,
          avgOdds,
        },
        items,
      };
      fastCache = { fetchedAt: Date.now(), data: response };
      return response;
    } finally {
      fastInflight = null;
    }
  })();

  return fastInflight;
}
