import {
  fetchBet9jaEvents,
  fetchBet9jaFullMarkets,
  type Bet9jaEvent,
} from "./bet9ja-service.ts";
import { fetchBetPawaEvents, type BetPawaEvent } from "./betpawa-service.ts";
import type { ExchangeQuoteItem } from "./confluence-compounder-service.ts";
import {
  fetchDroppingOddsData,
  type DroppingOddsPick,
} from "./dropping-odds-service.ts";
import { fetchDailyMatches } from "./matches-service.ts";
import type { DailyMatch } from "./prediction-engine.ts";
import {
  fetchFullEventMarkets,
  getSportyBetEventPool,
  teamSimilarity,
  type SportyBetEvent,
  type SportyBetMarket,
} from "./sportybet-service.ts";
import {
  fetch1xBetEvents,
  type BookmakerName,
  type OneXBetEvent,
} from "./surebet-service.ts";
import {
  getDefaultTodayWindow,
  isExchangeEventTodayOrLive,
  isKickoffTodayOrLive,
} from "./today-filter.ts";

/* ─────────────────────────── Shared Types ─────────────────────────── */

export interface CorrectScoreCell {
  score: string;
  homeGoals: number;
  awayGoals: number;
  probPct: number;
  fairOdds: number;
  sbOdds: number | null;
  b9Odds: number | null;
  bestOdds: number;
  bestExchange: BookmakerName | null;
  edgePct: number;
}

export interface CorrectScoreFixtureItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  topScore: string;
  topSelection: string;
  topOdds: number;
  topFairOdds: number;
  topProbPct: number;
  topEdgePct: number;
  bestExchange: BookmakerName | null;
  xgLabel: string;
  dutchCluster: Array<{
    score: string;
    odds: number;
    probPct: number;
    bestExchange: BookmakerName | null;
  }>;
  dutchHitPct: number;
  dutchCombinedOdds: number;
  dutchRoiPct: number;
  scores12: CorrectScoreCell[];
  quotes: ExchangeQuoteItem[];
  thesis: string;
}

export interface CorrectScoreDeskResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalFixtures: number;
    positiveEvFixtures: number;
    profitableDutchCount: number;
    maxSingleOdds: number;
    avgDutchRoiPct: number;
  };
  items: CorrectScoreFixtureItem[];
}

export type ComboCategory = "WIN_OVER" | "WIN_GG" | "DC_OVER" | "DC_GG";

export interface ComboEdgeItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: ComboCategory;
  categoryLabel: string;
  market: string;
  selection: string;
  tier: "SWEET-SPOT LOCK" | "VALUE COMBO" | "HIGH PAYOUT";
  probPct: number;
  fairOdds: number;
  bestOdds: number;
  valueEdgePct: number;
  fitScore: number;
  bestExchange: BookmakerName | null;
  xgLabel: string;
  quotes: ExchangeQuoteItem[];
  signals: string[];
  thesis: string;
}

export interface ComboEdgeDeskResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalSetups: number;
    winOverCount: number;
    winGgCount: number;
    dcOverCount: number;
    dcGgCount: number;
    positiveEvCount: number;
    avgOdds: number;
  };
  items: ComboEdgeItem[];
}

export type CornersCardsCategory = "CORNERS_OU" | "CORNERS_1X2" | "CARDS_OU";

export interface CornersCardsItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: CornersCardsCategory;
  categoryLabel: string;
  market: string;
  selection: string;
  tier: "SOFT-LINE EDGE" | "TEMPO PLAY" | "HIGH-CONVICTION";
  projectedStat: string;
  probPct: number;
  fairOdds: number;
  bestOdds: number;
  valueEdgePct: number;
  fitScore: number;
  bestExchange: BookmakerName | null;
  quotes: ExchangeQuoteItem[];
  signals: string[];
  thesis: string;
}

export interface CornersCardsDeskResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalSetups: number;
    cornersOuCount: number;
    corners1x2Count: number;
    cardsOuCount: number;
    positiveEvCount: number;
    avgOdds: number;
  };
  items: CornersCardsItem[];
}

/* ─────────────────────────── Helpers & Pool ─────────────────────────── */

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function factorial(n: number): number {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function poissonPmf(k: number, lambda: number): number {
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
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

function findMatch<T>(
  homeTeam: string,
  awayTeam: string,
  events: T[],
  getTeams: (ev: T) => [string, string],
): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const ev of events) {
    const [h, a] = getTeams(ev);
    const hs = teamSimilarity(homeTeam, h);
    const as = teamSimilarity(awayTeam, a);
    if (hs >= 0.62 && as >= 0.62) {
      const comb = hs + as;
      if (comb > bestScore) {
        bestScore = comb;
        best = ev;
      }
    }
  }
  return best;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

interface EnrichedMatch {
  key: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffIso: string;
  kickoffTime: string;
  isLive: boolean;
  lambdaHome: number;
  lambdaAway: number;
  marketImpliedHomePct: number | null;
  marketImpliedAwayPct: number | null;
  drop: DroppingOddsPick | null;
  sb: SportyBetEvent | null;
  sbMarkets: SportyBetMarket[];
  bp: BetPawaEvent | null;
  xb: OneXBetEvent | null;
  b9: Bet9jaEvent | null;
  b9Odds: Record<string, number>;
}

const POOL_TTL_MS = 90_000;
let enrichedCache: { fetchedAt: number; todayDateKey: string; matches: EnrichedMatch[] } | null = null;
let enrichedInflight: Promise<{ todayDateKey: string; matches: EnrichedMatch[] }> | null = null;

async function getEnrichedTodayMatches(forceRefresh = false): Promise<{
  todayDateKey: string;
  matches: EnrichedMatch[];
}> {
  if (!forceRefresh && enrichedCache && Date.now() - enrichedCache.fetchedAt < POOL_TTL_MS) {
    return { todayDateKey: enrichedCache.todayDateKey, matches: enrichedCache.matches };
  }
  if (!forceRefresh && enrichedInflight) {
    return enrichedInflight;
  }

  enrichedInflight = (async () => {
    try {
      const window = getDefaultTodayWindow();
      const [espnRes, dropRes, sbRes, bpRes, xbRes, b9Res] = await Promise.allSettled([
        fetchDailyMatches(window.todayDateKey, forceRefresh),
        fetchDroppingOddsData(forceRefresh),
        getSportyBetEventPool(),
        fetchBetPawaEvents(false),
        fetch1xBetEvents(false),
        fetchBet9jaEvents(false),
      ]);

      const espnMatches: DailyMatch[] = (
        espnRes.status === "fulfilled" ? espnRes.value.matches : []
      ).filter(
        (m) =>
          m.statusState !== "post" &&
          isKickoffTodayOrLive(
            { kickoffIso: m.date, kickoffDisplay: m.displayClock, isLive: m.statusState === "in" },
            window,
          ),
      );

      const dropping: DroppingOddsPick[] = (
        dropRes.status === "fulfilled" ? dropRes.value.picks : []
      ).filter((d) =>
        isKickoffTodayOrLive(
          { kickoffIso: d.kickoffIso, kickoffDisplay: d.kickoffTime, isLive: d.status === "live" },
          window,
        ),
      );

      const sbEvents = (sbRes.status === "fulfilled" ? Array.from(sbRes.value.values()) : []).filter((e) =>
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

      const candidates: EnrichedMatch[] = [];
      const seenKey = new Set<string>();

      const addCandidate = (entry: Omit<EnrichedMatch, "sbMarkets" | "b9Odds">) => {
        if (!entry.sb && !entry.b9) return;
        const normKey = `${entry.homeTeam.toLowerCase().replace(/[^a-z0-9]/g, "")}|${entry.awayTeam
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "")}`;
        if (seenKey.has(normKey)) return;
        seenKey.add(normKey);
        candidates.push({
          ...entry,
          sbMarkets: entry.sb?.markets ?? [],
          b9Odds: entry.b9?.oddsMap ?? {},
        });
      };

      // 1. ESPN matches first (have calibrated lambdaHome / lambdaAway)
      for (const m of espnMatches) {
        const sb = findMatch(m.home.name, m.away.name, sbEvents, (e) => [e.homeTeamName, e.awayTeamName]);
        const bp = findMatch(m.home.name, m.away.name, bpEvents, (e) => [e.homeTeam, e.awayTeam]);
        const xb = findMatch(m.home.name, m.away.name, xbEvents, (e) => [e.O1E || e.O1, e.O2E || e.O2]);
        const b9 = findMatch(m.home.name, m.away.name, b9Events, (e) => [e.homeTeam, e.awayTeam]);
        const drop = findMatch(m.home.name, m.away.name, dropping, (d) => [d.homeTeam, d.awayTeam]);
        const isLive =
          m.statusState === "in" ||
          Boolean(sb && (sb.status === 1 || /live|half/i.test(sb.matchStatus ?? ""))) ||
          Boolean(b9?.isLive);

        addCandidate({
          key: `espn-${m.id}`,
          homeTeam: m.home.name,
          awayTeam: m.away.name,
          league: m.leagueName,
          kickoffIso: m.date,
          kickoffTime: formatKickoffDisplay(m.date, m.displayClock),
          isLive,
          lambdaHome: clamp(m.model.lambdaHome, 0.35, 3.6),
          lambdaAway: clamp(m.model.lambdaAway, 0.35, 3.6),
          marketImpliedHomePct: m.odds?.impliedHomePct ?? null,
          marketImpliedAwayPct: m.odds?.impliedAwayPct ?? null,
          drop,
          sb,
          bp,
          xb,
          b9,
        });
      }

      // 2. Dropping Odds matches
      for (const d of dropping) {
        const sb = findMatch(d.homeTeam, d.awayTeam, sbEvents, (e) => [e.homeTeamName, e.awayTeamName]);
        const bp = findMatch(d.homeTeam, d.awayTeam, bpEvents, (e) => [e.homeTeam, e.awayTeam]);
        const xb = findMatch(d.homeTeam, d.awayTeam, xbEvents, (e) => [e.O1E || e.O1, e.O2E || e.O2]);
        const b9 = findMatch(d.homeTeam, d.awayTeam, b9Events, (e) => [e.homeTeam, e.awayTeam]);
        const o1 = d.odds1 && d.odds1 > 1.01 ? d.odds1 : 2.3;
        const ox = d.oddsX && d.oddsX > 1.01 ? d.oddsX : 3.3;
        const o2 = d.odds2 && d.odds2 > 1.01 ? d.odds2 : 3.1;
        const i1 = 1 / o1;
        const ix = 1 / ox;
        const i2 = 1 / o2;
        const invSum = i1 + ix + i2;
        const pH = clamp(i1 / invSum, 0.12, 0.8);
        const pA = clamp(i2 / invSum, 0.12, 0.8);
        const hasHighGoalsHint = /over\s*2\.5|over\s*3\.5|btts|gg/i.test(
          `${d.predictedPick} ${d.alternativePick}`,
        );
        const totalGoals = clamp(hasHighGoalsHint ? 2.95 : 2.55, 1.85, 3.8);
        const shareH = pH / Math.max(0.15, pH + pA);
        addCandidate({
          key: `drop-${d.id}`,
          homeTeam: d.homeTeam,
          awayTeam: d.awayTeam,
          league: d.league,
          kickoffIso: d.kickoffIso,
          kickoffTime: formatKickoffDisplay(d.kickoffIso, d.kickoffTime),
          isLive: d.status === "live",
          lambdaHome: clamp(round2(totalGoals * shareH), 0.4, 3.1),
          lambdaAway: clamp(round2(totalGoals * (1 - shareH)), 0.4, 3.1),
          marketImpliedHomePct: round2(pH * 100),
          marketImpliedAwayPct: round2(pA * 100),
          drop: d,
          sb,
          bp,
          xb,
          b9,
        });
      }

      // 3. Direct Bet9ja + SportyBet matched fixtures
      for (const b9 of b9Events) {
        const sb = findMatch(b9.homeTeam, b9.awayTeam, sbEvents, (e) => [e.homeTeamName, e.awayTeamName]);
        if (!sb) continue;
        const bp = findMatch(b9.homeTeam, b9.awayTeam, bpEvents, (e) => [e.homeTeam, e.awayTeam]);
        const xb = findMatch(b9.homeTeam, b9.awayTeam, xbEvents, (e) => [e.O1E || e.O1, e.O2E || e.O2]);
        const pfx = b9.isLive ? "LIVES_" : "S_";
        const o1 = b9.oddsMap[`${pfx}1X2_1`] || 2.3;
        const ox = b9.oddsMap[`${pfx}1X2_X`] || 3.3;
        const o2 = b9.oddsMap[`${pfx}1X2_2`] || 3.1;
        const oo = b9.oddsMap[`${pfx}OU@2.5_O`] || 1.9;
        const ou = b9.oddsMap[`${pfx}OU@2.5_U`] || 1.9;
        const i1 = 1 / o1;
        const ix = 1 / ox;
        const i2 = 1 / o2;
        const sum1x2 = i1 + ix + i2;
        const p1 = i1 / sum1x2;
        const p2 = i2 / sum1x2;
        const pOver = (1 / oo) / (1 / oo + 1 / ou);
        const totalExp = clamp(1.95 + (pOver - 0.35) * 2.2, 1.85, 3.6);
        const shareH = clamp(p1 / Math.max(0.15, p1 + p2), 0.25, 0.78);
        addCandidate({
          key: `b9sb-${b9.id}`,
          homeTeam: b9.homeTeam,
          awayTeam: b9.awayTeam,
          league: b9.league,
          kickoffIso: b9.startUtcIso,
          kickoffTime: formatKickoffDisplay(b9.startUtcIso),
          isLive: b9.isLive,
          lambdaHome: round2(totalExp * shareH),
          lambdaAway: round2(totalExp * (1 - shareH)),
          marketImpliedHomePct: round2(p1 * 100),
          marketImpliedAwayPct: round2(p2 * 100),
          drop: null,
          sb,
          bp,
          xb,
          b9,
        });
      }

      // Rank candidates so we enrich the highest-liquidity dual-exchange matches first
      candidates.sort((a, b) => {
        const aDual = a.sb && a.b9 ? 2 : 1;
        const bDual = b.sb && b.b9 ? 2 : 1;
        if (bDual !== aDual) return bDual - aDual;
        const aEspn = a.key.startsWith("espn-") ? 1 : 0;
        const bEspn = b.key.startsWith("espn-") ? 1 : 0;
        return bEspn - aEspn;
      });

      const topToEnrich = candidates.slice(0, 26);

      // Enrich Bet9ja full markets in parallel batches of 7 (fast & reliable)
      for (let i = 0; i < topToEnrich.length; i += 7) {
        const batch = topToEnrich.slice(i, i + 7);
        await Promise.all(
          batch.map(async (item) => {
            if (!item.b9) return;
            const full = await fetchBet9jaFullMarkets(item.b9.id, item.b9.isLive);
            if (Object.keys(full).length > 0) {
              item.b9Odds = full;
            }
          }),
        );
      }

      // Enrich SportyBet full markets in careful small batches of 3 with 180ms pause
      for (let i = 0; i < topToEnrich.length; i += 3) {
        const batch = topToEnrich.slice(i, i + 3);
        await Promise.all(
          batch.map(async (item) => {
            if (!item.sb) return;
            const full = await fetchFullEventMarkets(item.sb.eventId);
            if (full.length > 0) {
              item.sbMarkets = full;
            }
          }),
        );
        if (i + 3 < topToEnrich.length) await sleep(180);
      }

      enrichedCache = {
        fetchedAt: Date.now(),
        todayDateKey: window.todayDateKey,
        matches: topToEnrich,
      };
      return { todayDateKey: window.todayDateKey, matches: topToEnrich };
    } finally {
      enrichedInflight = null;
    }
  })();

  return enrichedInflight;
}

function buildQuotes(
  m: EnrichedMatch,
  sbOdds: number | null,
  b9Odds: number | null,
): {
  quotes: ExchangeQuoteItem[];
  bestOdds: number | null;
  bestExchange: BookmakerName | null;
} {
  const quotes: ExchangeQuoteItem[] = [
    { bookmaker: "SportyBet", odds: sbOdds, available: Boolean(m.sb), isLive: m.isLive },
    { bookmaker: "betPawa", odds: null, available: Boolean(m.bp), isLive: Boolean(m.bp?.isLive) },
    { bookmaker: "1xBet", odds: null, available: Boolean(m.xb), isLive: Boolean(m.xb?.isLive) },
    { bookmaker: "Bet9ja", odds: b9Odds, available: Boolean(m.b9), isLive: Boolean(m.b9?.isLive) },
  ];

  let bestOdds: number | null = null;
  let bestExchange: BookmakerName | null = null;
  for (const q of quotes) {
    if (q.odds && q.odds > 1.01) {
      if (!bestOdds || q.odds > bestOdds) {
        bestOdds = q.odds;
        bestExchange = q.bookmaker;
      }
    }
  }
  return { quotes, bestOdds, bestExchange };
}

/* ─────────────────────── 1. CORRECT SCORE DESK ─────────────────────── */

const CORE_SCORES: Array<[number, number]> = [
  [1, 0],
  [2, 0],
  [2, 1],
  [1, 1],
  [0, 0],
  [0, 1],
  [1, 2],
  [0, 2],
  [2, 2],
  [3, 0],
  [3, 1],
  [3, 2],
];

function computeScoreProbPct(
  h: number,
  a: number,
  lh: number,
  la: number,
): number {
  let p = poissonPmf(h, lh) * poissonPmf(a, la);
  // Subtle Dixon-Coles low-score correlation adjustment
  if (h === 0 && a === 0) p *= 1.07;
  else if (h === 1 && a === 1) p *= 1.05;
  else if ((h === 1 && a === 0) || (h === 0 && a === 1)) p *= 0.98;
  return round2(clamp(p * 100, 0.8, 28));
}

export async function scanCorrectScoreDesk(
  forceRefresh = false,
): Promise<CorrectScoreDeskResponse> {
  const { todayDateKey, matches } = await getEnrichedTodayMatches(forceRefresh);
  const items: CorrectScoreFixtureItem[] = [];

  for (const m of matches) {
    const m45 = m.sbMarkets.find(
      (mk) => String(mk.id) === "45" && (mk.status == null || mk.status === 0),
    );
    const pfx = m.b9?.isLive ? "LIVES_" : "S_";

    const cells: CorrectScoreCell[] = [];
    for (const [hg, ag] of CORE_SCORES) {
      const score = `${hg}:${ag}`;
      const probPct = computeScoreProbPct(hg, ag, m.lambdaHome, m.lambdaAway);
      const fairOdds = round2(100 / probPct);

      let sbOdds: number | null = null;
      const out = m45?.outcomes?.find(
        (o) => (o.isActive == null || o.isActive === 1) && o.desc.trim() === score,
      );
      if (out) {
        const v = parseFloat(String(out.odds));
        if (Number.isFinite(v) && v > 1.05) sbOdds = round2(v);
      }

      let b9Odds: number | null = null;
      const b9Raw =
        m.b9Odds[`${pfx}CSFT_${score}`] ??
        m.b9Odds[`S_CSFT_${score}`] ??
        m.b9Odds[`LIVES_CSFT_${score}`];
      if (b9Raw && b9Raw > 1.05) b9Odds = round2(b9Raw);

      if (!sbOdds && !b9Odds) continue;

      const bestOdds = Math.max(sbOdds ?? 0, b9Odds ?? 0);
      const bestExchange: BookmakerName | null =
        sbOdds && (!b9Odds || sbOdds >= b9Odds)
          ? "SportyBet"
          : b9Odds
            ? "Bet9ja"
            : null;
      const edgePct = round2((bestOdds / fairOdds - 1) * 100);

      cells.push({
        score,
        homeGoals: hg,
        awayGoals: ag,
        probPct,
        fairOdds,
        sbOdds,
        b9Odds,
        bestOdds,
        bestExchange,
        edgePct,
      });
    }

    if (cells.length < 4) continue;

    // Sort score cells by combined Value Edge + Probability so top sniper pick appears first
    const bySniper = [...cells].sort((a, b) => {
      const sa = a.edgePct * 0.7 + a.probPct * 1.4;
      const sb = b.edgePct * 0.7 + b.probPct * 1.4;
      return sb - sa;
    });
    const top = bySniper[0];

    // Pick top 3 probability scorelines with edge > -18% for Dutching cluster
    const dutchPool = [...cells]
      .filter((c) => c.bestOdds >= 4.2 && c.edgePct >= -20)
      .sort((a, b) => b.probPct * (1 + Math.max(-0.2, b.edgePct / 100)) - a.probPct * (1 + Math.max(-0.2, a.edgePct / 100)))
      .slice(0, 3);
    const chosenDutch = dutchPool.length >= 2 ? dutchPool : cells.slice(0, 2);

    const invSum = chosenDutch.reduce((s, c) => s + 1 / c.bestOdds, 0);
    const dutchCombinedOdds = invSum > 0 ? round2(1 / invSum) : 1;
    const dutchRoiPct = round2((dutchCombinedOdds - 1) * 100);
    const dutchHitPct = round2(chosenDutch.reduce((s, c) => s + c.probPct, 0));

    const { quotes } = buildQuotes(m, top.sbOdds, top.b9Odds);

    items.push({
      id: `cs-${m.key}`,
      fixture: `${m.homeTeam} vs ${m.awayTeam}`,
      homeTeam: m.homeTeam,
      awayTeam: m.awayTeam,
      league: m.league,
      kickoffTime: m.kickoffTime,
      kickoffIso: m.kickoffIso,
      isLive: m.isLive,
      topScore: top.score,
      topSelection: `Correct Score ${top.score}`,
      topOdds: top.bestOdds,
      topFairOdds: top.fairOdds,
      topProbPct: top.probPct,
      topEdgePct: top.edgePct,
      bestExchange: top.bestExchange,
      xgLabel: `${m.lambdaHome.toFixed(2)} - ${m.lambdaAway.toFixed(2)} xG`,
      dutchCluster: chosenDutch.map((c) => ({
        score: c.score,
        odds: c.bestOdds,
        probPct: c.probPct,
        bestExchange: c.bestExchange,
      })),
      dutchHitPct,
      dutchCombinedOdds,
      dutchRoiPct,
      scores12: cells,
      quotes,
      thesis: `Top sniper ${top.score} at @${top.bestOdds.toFixed(2)} (${top.edgePct >= 0 ? "+" : ""}${top.edgePct}% EV vs ${top.fairOdds.toFixed(2)} fair). 3-score Dutch (${chosenDutch.map((c) => c.score).join(", ")}) covers ${dutchHitPct.toFixed(1)}% probability at @${dutchCombinedOdds.toFixed(2)} (${dutchRoiPct >= 0 ? "+" : ""}${dutchRoiPct}% ROI).`,
    });
  }

  items.sort((a, b) => {
    const scoreA = a.dutchRoiPct * 0.4 + a.topEdgePct * 0.6;
    const scoreB = b.dutchRoiPct * 0.4 + b.topEdgePct * 0.6;
    return scoreB - scoreA;
  });

  const profitableDutch = items.filter((i) => i.dutchRoiPct > 0);
  const avgDutchRoiPct =
    items.length > 0
      ? round2(items.reduce((s, i) => s + i.dutchRoiPct, 0) / items.length)
      : 0;

  return {
    generatedAt: new Date().toISOString(),
    todayDateKey,
    summary: {
      totalFixtures: items.length,
      positiveEvFixtures: items.filter((i) => i.topEdgePct > 0).length,
      profitableDutchCount: profitableDutch.length,
      maxSingleOdds: items.reduce((mx, i) => Math.max(mx, i.topOdds), 0),
      avgDutchRoiPct,
    },
    items,
  };
}

/* ─────────────────────── 2. COMBO SWEET-SPOT DESK ─────────────────────── */

function computeComboProbs(lh: number, la: number) {
  let homeOver15 = 0;
  let awayOver15 = 0;
  let homeOver25 = 0;
  let awayOver25 = 0;
  let homeGg = 0;
  let awayGg = 0;
  let dc1xOver15 = 0;
  let dcx2Over15 = 0;
  let dc1xGg = 0;
  let dcx2Gg = 0;

  for (let h = 0; h <= 6; h++) {
    const ph = poissonPmf(h, lh);
    for (let a = 0; a <= 6; a++) {
      const p = ph * poissonPmf(a, la);
      const tot = h + a;
      const gg = h >= 1 && a >= 1;
      if (h > a) {
        if (tot >= 2) homeOver15 += p;
        if (tot >= 3) homeOver25 += p;
        if (gg) homeGg += p;
      } else if (a > h) {
        if (tot >= 2) awayOver15 += p;
        if (tot >= 3) awayOver25 += p;
        if (gg) awayGg += p;
      }
      if (h >= a) {
        if (tot >= 2) dc1xOver15 += p;
        if (gg) dc1xGg += p;
      }
      if (a >= h) {
        if (tot >= 2) dcx2Over15 += p;
        if (gg) dcx2Gg += p;
      }
    }
  }

  return {
    homeOver15: round2(clamp(homeOver15 * 100, 3, 75)),
    awayOver15: round2(clamp(awayOver15 * 100, 3, 75)),
    homeOver25: round2(clamp(homeOver25 * 100, 2, 65)),
    awayOver25: round2(clamp(awayOver25 * 100, 2, 65)),
    homeGg: round2(clamp(homeGg * 100, 2, 48)),
    awayGg: round2(clamp(awayGg * 100, 2, 48)),
    dc1xOver15: round2(clamp(dc1xOver15 * 100, 8, 86)),
    dcx2Over15: round2(clamp(dcx2Over15 * 100, 8, 86)),
    dc1xGg: round2(clamp(dc1xGg * 100, 6, 65)),
    dcx2Gg: round2(clamp(dcx2Gg * 100, 6, 65)),
  };
}

export async function scanComboEdgeDesk(
  forceRefresh = false,
): Promise<ComboEdgeDeskResponse> {
  const { todayDateKey, matches } = await getEnrichedTodayMatches(forceRefresh);
  const items: ComboEdgeItem[] = [];

  for (const m of matches) {
    const probs = computeComboProbs(m.lambdaHome, m.lambdaAway);
    const pfx = m.b9?.isLive ? "LIVES_" : "S_";

    const readSb = (mktId: string, outId: string, total?: number): number | null => {
      const mkt = m.sbMarkets.find((mk) => {
        if (String(mk.id) !== mktId) return false;
        if (mk.status != null && mk.status !== 0) return false;
        if (total != null) {
          return (mk.specifier ?? "").includes(`total=${total}`);
        }
        return true;
      });
      const out = mkt?.outcomes?.find(
        (o) => String(o.id) === outId && (o.isActive == null || o.isActive === 1),
      );
      if (!out) return null;
      const v = parseFloat(String(out.odds));
      return Number.isFinite(v) && v > 1.05 ? round2(v) : null;
    };

    const readB9 = (suffix: string): number | null => {
      const v = m.b9Odds[`${pfx}${suffix}`] ?? m.b9Odds[`S_${suffix}`] ?? m.b9Odds[`LIVES_${suffix}`];
      return v && v > 1.05 ? round2(v) : null;
    };

    const specs: Array<{
      category: ComboCategory;
      categoryLabel: string;
      market: string;
      selection: string;
      probPct: number;
      sbOdds: number | null;
      b9Odds: number | null;
    }> = [
      {
        category: "WIN_OVER",
        categoryLabel: "Win & Over",
        market: "Win & Over",
        selection: `${m.homeTeam} & Over 1.5`,
        probPct: probs.homeOver15,
        sbOdds: readSb("37", "796", 1.5),
        b9Odds: readB9("1X2OU@1.5_1O"),
      },
      {
        category: "WIN_OVER",
        categoryLabel: "Win & Over",
        market: "Win & Over",
        selection: `${m.awayTeam} & Over 1.5`,
        probPct: probs.awayOver15,
        sbOdds: readSb("37", "804", 1.5),
        b9Odds: readB9("1X2OU@1.5_2O"),
      },
      {
        category: "WIN_OVER",
        categoryLabel: "Win & Over",
        market: "Win & Over",
        selection: `${m.homeTeam} & Over 2.5`,
        probPct: probs.homeOver25,
        sbOdds: readSb("37", "796", 2.5),
        b9Odds: readB9("1X2OU@2.5_1O"),
      },
      {
        category: "WIN_GG",
        categoryLabel: "Win & GG",
        market: "Win & GG",
        selection: `${m.homeTeam} & GG`,
        probPct: probs.homeGg,
        sbOdds: readSb("35", "78"),
        b9Odds: readB9("1X2GGNG_1ANDGG"),
      },
      {
        category: "WIN_GG",
        categoryLabel: "Win & GG",
        market: "Win & GG",
        selection: `${m.awayTeam} & GG`,
        probPct: probs.awayGg,
        sbOdds: readSb("35", "86"),
        b9Odds: readB9("1X2GGNG_2ANDGG"),
      },
      {
        category: "DC_OVER",
        categoryLabel: "DC & Over",
        market: "DC & Over",
        selection: `1X & Over 1.5`,
        probPct: probs.dc1xOver15,
        sbOdds: readSb("547", "1727", 1.5),
        b9Odds: readB9("DCOU@1.5_1XO"),
      },
      {
        category: "DC_OVER",
        categoryLabel: "DC & Over",
        market: "DC & Over",
        selection: `X2 & Over 1.5`,
        probPct: probs.dcx2Over15,
        sbOdds: readSb("547", "1729", 1.5),
        b9Odds: readB9("DCOU@1.5_X2O"),
      },
      {
        category: "DC_GG",
        categoryLabel: "DC & GG",
        market: "DC & GG",
        selection: `1X & GG`,
        probPct: probs.dc1xGg,
        sbOdds: readSb("546", "1718"),
        b9Odds: readB9("DCGGNG_1XGG"),
      },
      {
        category: "DC_GG",
        categoryLabel: "DC & GG",
        market: "DC & GG",
        selection: `X2 & GG`,
        probPct: probs.dcx2Gg,
        sbOdds: readSb("546", "1722"),
        b9Odds: readB9("DCGGNG_X2GG"),
      },
    ];

    const matchPicks: ComboEdgeItem[] = [];
    for (const sp of specs) {
      const { quotes, bestOdds, bestExchange } = buildQuotes(m, sp.sbOdds, sp.b9Odds);
      if (!bestOdds || bestOdds < 1.55 || bestOdds > 7.5) continue;

      const fairOdds = round2(100 / sp.probPct);
      const valueEdgePct = round2((bestOdds / fairOdds - 1) * 100);
      if (valueEdgePct < -12) continue;

      const sweetSpotBonus = bestOdds >= 2.0 && bestOdds <= 4.5 ? 10 : 4;
      const fitScore = Math.round(
        clamp(48 + sp.probPct * 0.65 + valueEdgePct * 0.8 + sweetSpotBonus, 50, 97),
      );
      const tier: ComboEdgeItem["tier"] =
        bestOdds >= 3.6
          ? "HIGH PAYOUT"
          : sp.probPct >= 44 && valueEdgePct >= 2
            ? "SWEET-SPOT LOCK"
            : "VALUE COMBO";

      matchPicks.push({
        id: `combo-${m.key}-${sp.category}-${sp.selection.replace(/[^a-zA-Z0-9]/g, "")}`,
        fixture: `${m.homeTeam} vs ${m.awayTeam}`,
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        league: m.league,
        kickoffTime: m.kickoffTime,
        kickoffIso: m.kickoffIso,
        isLive: m.isLive,
        category: sp.category,
        categoryLabel: sp.categoryLabel,
        market: sp.market,
        selection: sp.selection,
        tier,
        probPct: sp.probPct,
        fairOdds,
        bestOdds,
        valueEdgePct,
        fitScore,
        bestExchange,
        xgLabel: `${m.lambdaHome.toFixed(2)} - ${m.lambdaAway.toFixed(2)} xG`,
        quotes,
        signals: [
          `${sp.probPct.toFixed(1)}% Model Prob`,
          `${valueEdgePct >= 0 ? "+" : ""}${valueEdgePct}% Edge`,
          `${m.lambdaHome.toFixed(2)}-${m.lambdaAway.toFixed(2)} xG`,
        ],
        thesis: `${sp.selection} trades at @${bestOdds.toFixed(2)} vs ${fairOdds.toFixed(2)} Poisson fair (${valueEdgePct >= 0 ? "+" : ""}${valueEdgePct}% +EV). Targets the sweet-spot multiplier zone with ${sp.probPct.toFixed(1)}% combined hit rate.`,
      });
    }

    matchPicks.sort((a, b) => b.fitScore - a.fitScore);
    for (const top of matchPicks.slice(0, 2)) {
      items.push(top);
    }
  }

  items.sort((a, b) => b.fitScore - a.fitScore);
  const avgOdds =
    items.length > 0
      ? round2(items.reduce((s, i) => s + i.bestOdds, 0) / items.length)
      : 0;

  return {
    generatedAt: new Date().toISOString(),
    todayDateKey,
    summary: {
      totalSetups: items.length,
      winOverCount: items.filter((i) => i.category === "WIN_OVER").length,
      winGgCount: items.filter((i) => i.category === "WIN_GG").length,
      dcOverCount: items.filter((i) => i.category === "DC_OVER").length,
      dcGgCount: items.filter((i) => i.category === "DC_GG").length,
      positiveEvCount: items.filter((i) => i.valueEdgePct > 0).length,
      avgOdds,
    },
    items,
  };
}

/* ─────────────────────── 3. CORNERS & CARDS DESK ─────────────────────── */

export async function scanCornersCardsDesk(
  forceRefresh = false,
): Promise<CornersCardsDeskResponse> {
  const { todayDateKey, matches } = await getEnrichedTodayMatches(forceRefresh);
  const items: CornersCardsItem[] = [];

  for (const m of matches) {
    const pfx = m.b9?.isLive ? "LIVES_" : "S_";
    const totalXg = m.lambdaHome + m.lambdaAway;
    const xgDiff = Math.abs(m.lambdaHome - m.lambdaAway);
    // Attacking intensity drives expected corners (~8.2 base + 0.9 * xG)
    const expCorners = round2(clamp(7.7 + totalXg * 0.95 + (m.drop ? 0.35 : 0), 7.4, 12.6));
    // Tight/competitive fixtures drive expected cards (~3.6 base + closeness boost)
    const expCards = round2(clamp(4.45 - xgDiff * 0.45 + (m.drop ? 0.2 : 0), 3.1, 5.6));

    // A) Corners Over/Under (8.5, 9.5, 10.5)
    for (const line of [8.5, 9.5, 10.5]) {
      const m166 = m.sbMarkets.find(
        (mk) =>
          String(mk.id) === "166" &&
          (mk.status == null || mk.status === 0) &&
          (mk.specifier ?? "").includes(`total=${line}`),
      );
      const sbOver = m166?.outcomes?.find(
        (o) => String(o.id) === "12" && (o.isActive == null || o.isActive === 1),
      );
      const sbUnder = m166?.outcomes?.find(
        (o) => String(o.id) === "13" && (o.isActive == null || o.isActive === 1),
      );
      const sbO = sbOver ? parseFloat(String(sbOver.odds)) : null;
      const sbU = sbUnder ? parseFloat(String(sbUnder.odds)) : null;

      const b9O = m.b9Odds[`${pfx}OUCORNERS@${line}_O`] ?? m.b9Odds[`S_OUCORNERS@${line}_O`] ?? null;
      const b9U = m.b9Odds[`${pfx}OUCORNERS@${line}_U`] ?? m.b9Odds[`S_OUCORNERS@${line}_U`] ?? null;

      // Evaluate Over if expCorners > line + 0.35, else Under if expCorners < line - 0.35
      const leanOver = expCorners >= line;
      const modelProbPct = round2(
        clamp(50 + (leanOver ? expCorners - line : line - expCorners) * 14, 42, 76),
      );
      const fairOdds = round2(100 / modelProbPct);

      const { quotes, bestOdds, bestExchange } = buildQuotes(
        m,
        leanOver ? (sbO && sbO > 1.05 ? round2(sbO) : null) : (sbU && sbU > 1.05 ? round2(sbU) : null),
        leanOver ? (b9O && b9O > 1.05 ? round2(b9O) : null) : (b9U && b9U > 1.05 ? round2(b9U) : null),
      );
      if (!bestOdds || bestOdds < 1.38) continue;

      const edgePct = round2((bestOdds / fairOdds - 1) * 100);
      if (edgePct < -8) continue;

      const fitScore = Math.round(clamp(50 + modelProbPct * 0.45 + edgePct * 1.1, 52, 95));
      items.push({
        id: `cc-co-${m.key}-${line}-${leanOver ? "O" : "U"}`,
        fixture: `${m.homeTeam} vs ${m.awayTeam}`,
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        league: m.league,
        kickoffTime: m.kickoffTime,
        kickoffIso: m.kickoffIso,
        isLive: m.isLive,
        category: "CORNERS_OU",
        categoryLabel: "Corners O/U",
        market: `Corners O/U ${line}`,
        selection: `${leanOver ? "Over" : "Under"} ${line} Corners`,
        tier: edgePct >= 6 ? "SOFT-LINE EDGE" : modelProbPct >= 60 ? "HIGH-CONVICTION" : "TEMPO PLAY",
        projectedStat: `${expCorners.toFixed(1)} Proj Corners`,
        probPct: modelProbPct,
        fairOdds,
        bestOdds,
        valueEdgePct: edgePct,
        fitScore,
        bestExchange,
        quotes,
        signals: [
          `${expCorners.toFixed(1)} Exp Corners`,
          `${totalXg.toFixed(2)} Total xG`,
          `${edgePct >= 0 ? "+" : ""}${edgePct}% Edge`,
        ],
        thesis: `Attacking tempo projects ${expCorners.toFixed(1)} total corners against the ${line} line (${modelProbPct.toFixed(1)}% implied). ${bestExchange ?? "Exchange"} offers @${bestOdds.toFixed(2)} (${edgePct >= 0 ? "+" : ""}${edgePct}% EV).`,
      });
    }

    // B) Corners 1X2 (Dominant Attacking Side Most Corners)
    if (Math.abs(m.lambdaHome - m.lambdaAway) >= 0.45) {
      const homeDom = m.lambdaHome > m.lambdaAway;
      const m162 = m.sbMarkets.find(
        (mk) => String(mk.id) === "162" && (mk.status == null || mk.status === 0),
      );
      const sbOut = m162?.outcomes?.find(
        (o) => String(o.id) === (homeDom ? "1" : "3") && (o.isActive == null || o.isActive === 1),
      );
      const sbOdds = sbOut ? round2(parseFloat(String(sbOut.odds))) : null;
      const b9OddsRaw =
        m.b9Odds[`${pfx}TEAMCORNER_${homeDom ? "1" : "2"}`] ??
        m.b9Odds[`S_TEAMCORNER_${homeDom ? "1" : "2"}`] ??
        null;
      const b9Odds = b9OddsRaw && b9OddsRaw > 1.05 ? round2(b9OddsRaw) : null;

      const { quotes, bestOdds, bestExchange } = buildQuotes(m, sbOdds, b9Odds);
      if (bestOdds && bestOdds >= 1.4 && bestOdds <= 3.6) {
        const probPct = round2(clamp(48 + xgDiff * 16, 46, 76));
        const fairOdds = round2(100 / probPct);
        const edgePct = round2((bestOdds / fairOdds - 1) * 100);
        if (edgePct >= -8) {
          items.push({
            id: `cc-c1x2-${m.key}`,
            fixture: `${m.homeTeam} vs ${m.awayTeam}`,
            homeTeam: m.homeTeam,
            awayTeam: m.awayTeam,
            league: m.league,
            kickoffTime: m.kickoffTime,
            kickoffIso: m.kickoffIso,
            isLive: m.isLive,
            category: "CORNERS_1X2",
            categoryLabel: "Most Corners",
            market: "Corners 1X2",
            selection: `Most Corners: ${homeDom ? m.homeTeam : m.awayTeam}`,
            tier: edgePct >= 6 ? "SOFT-LINE EDGE" : "TEMPO PLAY",
            projectedStat: `${m.lambdaHome.toFixed(2)} vs ${m.lambdaAway.toFixed(2)} xG`,
            probPct,
            fairOdds,
            bestOdds,
            valueEdgePct: edgePct,
            fitScore: Math.round(clamp(54 + probPct * 0.4 + edgePct, 54, 94)),
            bestExchange,
            quotes,
            signals: [
              `xG Gap ${xgDiff.toFixed(2)}`,
              `${probPct.toFixed(0)}% Model`,
              `${edgePct >= 0 ? "+" : ""}${edgePct}% Edge`,
            ],
            thesis: `Clear territorial advantage (${m.lambdaHome.toFixed(2)} vs ${m.lambdaAway.toFixed(2)} xG) favors ${homeDom ? m.homeTeam : m.awayTeam} in corner count at @${bestOdds.toFixed(2)}.`,
          });
        }
      }
    }

    // C) Match Bookings / Cards Over 3.5 (4+) & Over 4.5 (5+)
    for (const cardLine of [3.5, 4.5]) {
      const b9O = m.b9Odds[`${pfx}OUBOOK@${cardLine}_O`] ?? m.b9Odds[`S_OUBOOK@${cardLine}_O`] ?? null;
      const neededPlus = `${Math.ceil(cardLine)}+`;
      const mCards = m.sbMarkets.find(
        (mk) => String(mk.id) === "800063" && (mk.status == null || mk.status === 0),
      );
      const sbOut = mCards?.outcomes?.find(
        (o) => (o.isActive == null || o.isActive === 1) && o.desc.trim() === neededPlus,
      );
      const sbOdds = sbOut ? round2(parseFloat(String(sbOut.odds))) : null;
      const b9Odds = b9O && b9O > 1.05 ? round2(b9O) : null;

      const { quotes, bestOdds, bestExchange } = buildQuotes(m, sbOdds, b9Odds);
      if (!bestOdds || bestOdds < 1.38 || bestOdds > 4.2) continue;

      const probPct = round2(clamp(52 + (expCards - cardLine) * 18, 38, 76));
      const fairOdds = round2(100 / probPct);
      const edgePct = round2((bestOdds / fairOdds - 1) * 100);
      if (edgePct < -8) continue;

      items.push({
        id: `cc-bk-${m.key}-${cardLine}`,
        fixture: `${m.homeTeam} vs ${m.awayTeam}`,
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        league: m.league,
        kickoffTime: m.kickoffTime,
        kickoffIso: m.kickoffIso,
        isLive: m.isLive,
        category: "CARDS_OU",
        categoryLabel: "Cards & Bookings",
        market: `Bookings O/U ${cardLine}`,
        selection: `Over ${cardLine} Cards`,
        tier: edgePct >= 6 ? "SOFT-LINE EDGE" : "HIGH-CONVICTION",
        projectedStat: `${expCards.toFixed(1)} Proj Cards`,
        probPct,
        fairOdds,
        bestOdds,
        valueEdgePct: edgePct,
        fitScore: Math.round(clamp(50 + probPct * 0.45 + edgePct * 1.1, 52, 95)),
        bestExchange,
        quotes,
        signals: [
          `${expCards.toFixed(1)} Exp Cards`,
          `${neededPlus} Threshold`,
          `${edgePct >= 0 ? "+" : ""}${edgePct}% Edge`,
        ],
        thesis: `Competitive matchup tension projects ${expCards.toFixed(1)} cards. Over ${cardLine} (${neededPlus}) pays @${bestOdds.toFixed(2)} (${edgePct >= 0 ? "+" : ""}${edgePct}% EV).`,
      });
    }
  }

  // Keep best 2–3 distinct opportunities per match sorted by fitScore
  const perMatch = new Map<string, number>();
  items.sort((a, b) => b.fitScore - a.fitScore);
  const filtered: CornersCardsItem[] = [];
  for (const item of items) {
    const c = perMatch.get(item.fixture) ?? 0;
    if (c >= 2) continue;
    perMatch.set(item.fixture, c + 1);
    filtered.push(item);
  }

  const avgOdds =
    filtered.length > 0
      ? round2(filtered.reduce((s, i) => s + i.bestOdds, 0) / filtered.length)
      : 0;

  return {
    generatedAt: new Date().toISOString(),
    todayDateKey,
    summary: {
      totalSetups: filtered.length,
      cornersOuCount: filtered.filter((i) => i.category === "CORNERS_OU").length,
      corners1x2Count: filtered.filter((i) => i.category === "CORNERS_1X2").length,
      cardsOuCount: filtered.filter((i) => i.category === "CARDS_OU").length,
      positiveEvCount: filtered.filter((i) => i.valueEdgePct > 0).length,
      avgOdds,
    },
    items: filtered,
  };
}
