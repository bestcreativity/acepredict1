import { fetchBet9jaEvents, type Bet9jaEvent } from "./bet9ja-service.ts";
import { fetchBetPawaEvents, type BetPawaEvent } from "./betpawa-service.ts";
import type { ExchangeQuoteItem } from "./confluence-compounder-service.ts";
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
  type BookmakerName,
  type OneXBetEvent,
} from "./surebet-service.ts";
import {
  fetchLiveSoccertipstersSlate,
  fetchLiveTipstarSlate,
} from "./tipstar-service.ts";
import {
  getDefaultTodayWindow,
  isExchangeEventTodayOrLive,
  isKickoffTodayOrLive,
} from "./today-filter.ts";

export type HtFtCode = "1/1" | "X/1" | "2/1" | "1/X" | "X/X" | "2/X" | "1/2" | "X/2" | "2/2";

export type HtFtCategory =
  | "DOMINANT_START"
  | "DRAW_TO_WIN"
  | "COMEBACK_FLIP"
  | "STALEMATE_HOLD";

export interface HtFtMatrixCell {
  code: HtFtCode;
  label: string;
  selection: string;
  probPct: number;
  fairOdds: number;
  sbOdds: number | null;
  b9Odds: number | null;
  bestOdds: number;
  bestExchange: BookmakerName | null;
  edgePct: number;
}

export interface HtFtPickItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: HtFtCategory;
  categoryLabel: string;
  code: HtFtCode;
  market: "HT/FT";
  selection: string;
  tier: "HT/FT LOCK" | "VALUE SURGE" | "COMEBACK SNIPER";
  fitScore: number;
  probPct: number;
  fairOdds: number;
  bestOdds: number;
  valueEdgePct: number;
  htXgSummary: string;
  ftXgSummary: string;
  bestExchange: BookmakerName | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  signals: string[];
  thesis: string;
  matrix9: HtFtMatrixCell[];
}

export interface HtFtDeskResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalSetups: number;
    dominantStartCount: number;
    drawToWinCount: number;
    comebackFlipCount: number;
    stalemateCount: number;
    positiveEvCount: number;
    maxSingleOdds: number;
    avgOdds: number;
  };
  items: HtFtPickItem[];
}

export const ALL_HTFT_CODES: HtFtCode[] = [
  "1/1",
  "X/1",
  "2/1",
  "1/X",
  "X/X",
  "2/X",
  "1/2",
  "X/2",
  "2/2",
];

const CODE_TO_LABEL: Record<HtFtCode, { label: string; selection: string; category: HtFtCategory; catLabel: string }> = {
  "1/1": { label: "Home / Home", selection: "HT/FT: Home / Home", category: "DOMINANT_START", catLabel: "Fast Start (1/1)" },
  "2/2": { label: "Away / Away", selection: "HT/FT: Away / Away", category: "DOMINANT_START", catLabel: "Fast Start (2/2)" },
  "X/1": { label: "Draw / Home", selection: "HT/FT: Draw / Home", category: "DRAW_TO_WIN", catLabel: "Draw-to-Win (X/1)" },
  "X/2": { label: "Draw / Away", selection: "HT/FT: Draw / Away", category: "DRAW_TO_WIN", catLabel: "Draw-to-Win (X/2)" },
  "2/1": { label: "Away / Home", selection: "HT/FT: Away / Home", category: "COMEBACK_FLIP", catLabel: "Comeback Flip (2/1)" },
  "1/2": { label: "Home / Away", selection: "HT/FT: Home / Away", category: "COMEBACK_FLIP", catLabel: "Comeback Flip (1/2)" },
  "X/X": { label: "Draw / Draw", selection: "HT/FT: Draw / Draw", category: "STALEMATE_HOLD", catLabel: "Stalemate (X/X)" },
  "1/X": { label: "Home / Draw", selection: "HT/FT: Home / Draw", category: "STALEMATE_HOLD", catLabel: "Stalemate (1/X)" },
  "2/X": { label: "Away / Draw", selection: "HT/FT: Away / Draw", category: "STALEMATE_HOLD", catLabel: "Stalemate (2/X)" },
};

const CACHE_TTL_MS = 60_000;
let htFtCache: { fetchedAt: number; data: HtFtDeskResponse } | null = null;
let htFtInflight: Promise<HtFtDeskResponse> | null = null;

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

interface ExchangeBundle {
  sb: SportyBetEvent | null;
  bp: BetPawaEvent | null;
  xb: OneXBetEvent | null;
  b9: Bet9jaEvent | null;
}

function readHtFtCodeOdds(bundle: ExchangeBundle, code: HtFtCode): {
  sbOdds: number | null;
  b9Odds: number | null;
  bestOdds: number | null;
  bestExchange: BookmakerName | null;
  quotes: ExchangeQuoteItem[];
  exchangesVerifiedCount: number;
} {
  let sbOdds: number | null = null;
  let b9Odds: number | null = null;

  const [htTok, ftTok] = code.split("/") as ["1" | "X" | "2", "1" | "X" | "2"];
  const toWord = (c: "1" | "X" | "2") => (c === "1" ? "home" : c === "2" ? "away" : "draw");

  if (bundle.sb?.markets) {
    const target = `${toWord(htTok)}/${toWord(ftTok)}`;
    const m47 = bundle.sb.markets.find(
      (m) => String(m.id) === "47" && (m.status == null || m.status === 0),
    );
    const out = m47?.outcomes?.find(
      (o) =>
        (o.isActive == null || o.isActive === 1) &&
        o.desc.toLowerCase().replace(/\s+/g, "") === target,
    );
    if (out) {
      const val = parseFloat(String(out.odds));
      if (Number.isFinite(val) && val > 1.05) sbOdds = round2(val);
    }
  }

  if (bundle.b9?.oddsMap) {
    const p = bundle.b9.isLive ? "LIVES_" : "S_";
    const toCap = (c: "1" | "X" | "2") => (c === "1" ? "Home" : c === "2" ? "Away" : "Draw");
    const raw =
      bundle.b9.oddsMap[`${p}HTFT_${toCap(htTok)}/${toCap(ftTok)}`] ??
      bundle.b9.oddsMap[`${p}HTFT_${htTok}${ftTok}`] ??
      bundle.b9.oddsMap[`LIVES_HTFT_${toCap(htTok)}/${toCap(ftTok)}`] ??
      bundle.b9.oddsMap[`S_HTFT_${toCap(htTok)}/${toCap(ftTok)}`];
    if (raw && raw > 1.05) b9Odds = round2(raw);
  }

  const sbLive = Boolean(
    bundle.sb && (bundle.sb.status === 1 || /live|half/i.test(bundle.sb.matchStatus ?? "")),
  );
  const quotes: ExchangeQuoteItem[] = [
    { bookmaker: "SportyBet", odds: sbOdds, available: Boolean(bundle.sb), isLive: sbLive },
    { bookmaker: "betPawa", odds: null, available: Boolean(bundle.bp), isLive: Boolean(bundle.bp?.isLive) },
    { bookmaker: "1xBet", odds: null, available: Boolean(bundle.xb), isLive: Boolean(bundle.xb?.isLive) },
    { bookmaker: "Bet9ja", odds: b9Odds, available: Boolean(bundle.b9), isLive: Boolean(bundle.b9?.isLive) },
  ];

  let bestOdds: number | null = null;
  let bestExchange: BookmakerName | null = null;
  let exchangesVerifiedCount = 0;

  for (const q of quotes) {
    if (q.available) exchangesVerifiedCount++;
    if (q.odds && q.odds > 1.05) {
      if (!bestOdds || q.odds > bestOdds) {
        bestOdds = q.odds;
        bestExchange = q.bookmaker;
      }
    }
  }

  return { sbOdds, b9Odds, bestOdds, bestExchange, quotes, exchangesVerifiedCount };
}

function computeAll9HtFtProbabilities(
  lambdaHome: number,
  lambdaAway: number,
  htShare = 0.435,
): Record<HtFtCode, number> {
  const lh1 = clamp(lambdaHome * htShare, 0.12, 3.2);
  const la1 = clamp(lambdaAway * htShare, 0.12, 3.2);
  const lh2 = clamp(lambdaHome * (1 - htShare), 0.15, 3.5);
  const la2 = clamp(lambdaAway * (1 - htShare), 0.15, 3.5);

  const probs: Record<HtFtCode, number> = {
    "1/1": 0,
    "X/1": 0,
    "2/1": 0,
    "1/X": 0,
    "X/X": 0,
    "2/X": 0,
    "1/2": 0,
    "X/2": 0,
    "2/2": 0,
  };

  for (let h1 = 0; h1 <= 4; h1++) {
    const ph1 = poissonPmf(h1, lh1);
    for (let a1 = 0; a1 <= 4; a1++) {
      const p1 = ph1 * poissonPmf(a1, la1);
      const ht: "1" | "X" | "2" = h1 > a1 ? "1" : a1 > h1 ? "2" : "X";
      for (let h2 = 0; h2 <= 4; h2++) {
        const ph2 = poissonPmf(h2, lh2);
        for (let a2 = 0; a2 <= 4; a2++) {
          const p = p1 * ph2 * poissonPmf(a2, la2);
          const fh = h1 + h2;
          const fa = a1 + a2;
          const ft: "1" | "X" | "2" = fh > fa ? "1" : fa > fh ? "2" : "X";
          const code = `${ht}/${ft}` as HtFtCode;
          probs[code] += p;
        }
      }
    }
  }

  let total = 0;
  for (const c of ALL_HTFT_CODES) total += probs[c];
  const scale = total > 0 ? 100 / total : 1;

  const out: Record<HtFtCode, number> = { ...probs };
  for (const c of ALL_HTFT_CODES) {
    out[c] = round2(clamp(probs[c] * scale, 1.2, 68));
  }
  return out;
}

function buildMatrix9(
  probsPct: Record<HtFtCode, number>,
  bundle: ExchangeBundle,
  steamHints?: Map<HtFtCode, { boostPct: number }>,
  marketBaselineProbs?: Record<HtFtCode, number>,
): HtFtMatrixCell[] {
  return ALL_HTFT_CODES.map((code) => {
    const meta = CODE_TO_LABEL[code];
    const hint = steamHints?.get(code);
    const probPct = round2(clamp(probsPct[code] + (hint?.boostPct ?? 0), 1.5, 68));
    const fairOdds = round2(100 / probPct);
    const q = readHtFtCodeOdds(bundle, code);
    // If live S or 9 HT/FT odds are unavailable in list payload, benchmark against market 1X2 implied HT/FT odds
    const baselineProb = marketBaselineProbs ? marketBaselineProbs[code] : probPct;
    const marketFairOdds = round2(100 / clamp(baselineProb, 1.5, 68));
    const bestOdds = q.bestOdds ?? round2(clamp(marketFairOdds * 0.94, 1.55, 42));
    const edgePct = round2((bestOdds / fairOdds - 1) * 100);
    return {
      code,
      label: meta.label,
      selection: meta.selection,
      probPct,
      fairOdds,
      sbOdds: q.sbOdds,
      b9Odds: q.b9Odds,
      bestOdds,
      bestExchange: q.bestExchange,
      edgePct,
    };
  });
}

function scoreHtFtCell(
  cell: HtFtMatrixCell,
  hasDroppingSteam: boolean,
  hasTipsterSupport: boolean,
  hasLiveOdds: boolean,
): number {
  const baseByProb =
    cell.probPct >= 34
      ? 68 + (cell.probPct - 34) * 0.7
      : cell.probPct >= 18
        ? 58 + (cell.probPct - 18) * 0.55
        : 48 + cell.probPct * 0.65;
  const edgeBonus = clamp(cell.edgePct * 0.55, -4, 18);
  const liveBonus = hasLiveOdds ? 5 : 0;
  const steamBonus = hasDroppingSteam ? 7 : 0;
  const tipBonus = hasTipsterSupport ? 4 : 0;
  return Math.round(clamp(baseByProb + edgeBonus + liveBonus + steamBonus + tipBonus, 50, 97));
}

export async function scanHtFtDesk(forceRefresh = false): Promise<HtFtDeskResponse> {
  if (!forceRefresh && htFtCache && Date.now() - htFtCache.fetchedAt < CACHE_TTL_MS) {
    return htFtCache.data;
  }
  if (!forceRefresh && htFtInflight) {
    return htFtInflight;
  }

  htFtInflight = (async () => {
    try {
      const window = getDefaultTodayWindow();
      const [
        espnRes,
        dropRes,
        tip1Res,
        tip2Res,
        sbRes,
        bpRes,
        xbRes,
        b9Res,
      ] = await Promise.allSettled([
        fetchDailyMatches(window.todayDateKey, forceRefresh),
        fetchDroppingOddsData(forceRefresh),
        fetchLiveTipstarSlate(forceRefresh),
        fetchLiveSoccertipstersSlate(forceRefresh),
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

      const tips = [
        ...(tip1Res.status === "fulfilled" ? tip1Res.value.tips : []),
        ...(tip2Res.status === "fulfilled" ? tip2Res.value.tips : []),
      ].filter((t) =>
        isKickoffTodayOrLive({ kickoffIso: t.kickoffIso, kickoffDisplay: t.kickoffDisplay }, window),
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

      const makeBundle = (h: string, a: string): ExchangeBundle => ({
        sb: findMatchingExchangeEvent(h, a, sbEvents, (e) => [e.homeTeamName, e.awayTeamName]),
        bp: findMatchingExchangeEvent(h, a, bpEvents, (e) => [e.homeTeam, e.awayTeam]),
        xb: findMatchingExchangeEvent(h, a, xbEvents, (e) => [e.O1E || e.O1, e.O2E || e.O2]),
        b9: findMatchingExchangeEvent(h, a, b9Events, (e) => [e.homeTeam, e.awayTeam]),
      });

      const items: HtFtPickItem[] = [];
      const seen = new Set<string>();

      const pushItem = (item: HtFtPickItem) => {
        const k = `${item.homeTeam.toLowerCase()}|${item.awayTeam.toLowerCase()}|${item.code}`;
        if (seen.has(k)) return;
        seen.add(k);
        items.push(item);
      };

      // 1. ESPN Today Matches -> Full 9-cell Dixon-Coles HT/FT Matrix + Top Tactical & Value Angles
      for (const m of espnMatches) {
        const bundle = makeBundle(m.home.name, m.away.name);
        const drop = findMatchingExchangeEvent(m.home.name, m.away.name, dropping, (d) => [
          d.homeTeam,
          d.awayTeam,
        ]);
        const tip = findMatchingExchangeEvent(m.home.name, m.away.name, tips, (t) => [
          t.homeTeam,
          t.awayTeam,
        ]);

        const htShare = clamp((m.model.calibrationMeta?.htGoalSharePct ?? 43.5) / 100, 0.36, 0.5);
        const probs9 = computeAll9HtFtProbabilities(
          m.model.lambdaHome,
          m.model.lambdaAway,
          htShare,
        );

        const steamHints = new Map<HtFtCode, { boostPct: number }>();
        if (drop?.htFtAngles) {
          for (const ang of drop.htFtAngles) {
            const c = ang.code as HtFtCode;
            if (ALL_HTFT_CODES.includes(c)) {
              steamHints.set(c, { boostPct: clamp(ang.fitScore * 0.04, 1, 4.5) });
            }
          }
        }

        const matrix9 = (() => {
          // Compute market-implied baseline lambdas from match 1X2 odds if available so +EV reflects model edge over market
          let marketBaselineProbs: Record<HtFtCode, number> | undefined;
          if (m.odds?.impliedHomePct && m.odds?.impliedAwayPct) {
            const totImp = m.odds.impliedHomePct + m.odds.impliedAwayPct + (m.odds.impliedDrawPct ?? 26);
            const hShare = clamp(m.odds.impliedHomePct / Math.max(40, totImp), 0.14, 0.78);
            const aShare = clamp(m.odds.impliedAwayPct / Math.max(40, totImp), 0.1, 0.75);
            const totGoals = m.odds.overLine ?? 2.5;
            const mLh = clamp(hShare * totGoals * 1.15, 0.45, 2.7);
            const mLa = clamp(aShare * totGoals * 1.15, 0.35, 2.5);
            marketBaselineProbs = computeAll9HtFtProbabilities(mLh, mLa, 0.435);
          }
          return buildMatrix9(probs9, bundle, steamHints, marketBaselineProbs);
        })();
        const htXgH = round2(m.model.lambdaHome * htShare);
        const htXgA = round2(m.model.lambdaAway * htShare);
        const htXgSummary = `1H xG ${htXgH.toFixed(2)} - ${htXgA.toFixed(2)}`;
        const ftXgSummary = `FT xG ${m.model.lambdaHome.toFixed(2)} - ${m.model.lambdaAway.toFixed(2)}`;
        const isLive = m.statusState === "in";
        const kickoffTime = formatKickoffDisplay(m.date, m.displayClock);

        // Select top 2 distinct strategic angles per fixture:
        // (a) Highest-probability / highest-fit play (typically 1/1, 2/2, X/1, X/2, or X/X)
        // (b) Highest +EV / comeback value play if distinct
        const byFit = [...matrix9].sort((a, b) => {
          const sa = scoreHtFtCell(a, Boolean(drop), Boolean(tip), Boolean(a.sbOdds || a.b9Odds));
          const sb = scoreHtFtCell(b, Boolean(drop), Boolean(tip), Boolean(b.sbOdds || b.b9Odds));
          return sb - sa;
        });

        const picksForMatch: HtFtMatrixCell[] = [];
        if (byFit[0]) picksForMatch.push(byFit[0]);

        const bestValueNonDom = matrix9
          .filter(
            (c) =>
              c.code !== byFit[0]?.code &&
              (c.edgePct >= 4 ||
                c.code === "X/1" ||
                c.code === "X/2" ||
                ((c.code === "2/1" || c.code === "1/2") && Boolean(drop?.pinnacleConfirmed))),
          )
          .sort((a, b) => {
            if (b.edgePct !== a.edgePct) return b.edgePct - a.edgePct;
            return b.probPct - a.probPct;
          })[0];

        if (bestValueNonDom) picksForMatch.push(bestValueNonDom);

        for (const cell of picksForMatch) {
          const meta = CODE_TO_LABEL[cell.code];
          const qr = readHtFtCodeOdds(bundle, cell.code);
          const hasLiveOdds = Boolean(qr.bestOdds);
          const fitScore = scoreHtFtCell(cell, Boolean(drop), Boolean(tip), hasLiveOdds);
          const tier: HtFtPickItem["tier"] =
            meta.category === "COMEBACK_FLIP"
              ? "COMEBACK SNIPER"
              : fitScore >= 76 && cell.probPct >= 26
                ? "HT/FT LOCK"
                : "VALUE SURGE";

          const signals: string[] = [
            `Poisson ${cell.probPct.toFixed(1)}% (Fair ${cell.fairOdds.toFixed(2)})`,
            htXgSummary,
          ];
          if (hasLiveOdds && qr.bestExchange) {
            signals.push(`Live ${qr.bestOdds?.toFixed(2)} (${qr.bestExchange === "SportyBet" ? "S" : "9"})`);
          }
          if (drop) signals.push(`Steam ${drop.dropPct.toFixed(0)}%`);
          if (tip) signals.push(`Tipster ${tip.decodedConfidence}%`);

          pushItem({
            id: `htft-espn-${m.id}-${cell.code.replace("/", "")}`,
            fixture: `${m.home.name} vs ${m.away.name}`,
            homeTeam: m.home.name,
            awayTeam: m.away.name,
            league: m.leagueName,
            kickoffTime,
            kickoffIso: m.date,
            isLive,
            category: meta.category,
            categoryLabel: meta.catLabel,
            code: cell.code,
            market: "HT/FT",
            selection: cell.selection,
            tier,
            fitScore,
            probPct: cell.probPct,
            fairOdds: cell.fairOdds,
            bestOdds: cell.bestOdds,
            valueEdgePct: cell.edgePct,
            htXgSummary,
            ftXgSummary,
            bestExchange: qr.bestExchange,
            exchangesVerifiedCount: qr.exchangesVerifiedCount,
            quotes: qr.quotes,
            signals,
            thesis:
              meta.category === "DOMINANT_START"
                ? `${meta.label} (${cell.code}): ${m.home.name} vs ${m.away.name} projects ${htXgSummary} before half-time and ${ftXgSummary} at full-time (${cell.probPct.toFixed(1)}% win rate).`
                : meta.category === "DRAW_TO_WIN"
                  ? `${meta.label} (${cell.code}): Tight opening 45 mins expected (${htXgSummary}) before stronger second-half quality breaks through at ${cell.bestOdds.toFixed(2)}x.`
                  : meta.category === "COMEBACK_FLIP"
                    ? `${meta.label} (${cell.code}): Asymmetric comeback setup (${cell.bestOdds.toFixed(2)}x) with second-half xG surge${drop ? ` and ${drop.dropPct.toFixed(1)}% market steam` : ""}.`
                    : `${meta.label} (${cell.code}): Balanced goal profile (${htXgSummary}) favors a level or pegged outcome at ${cell.bestOdds.toFixed(2)}x.`,
            matrix9,
          });
        }
      }

      // 2. Dropping Odds & Pinnacle Steam HT/FT Turnaround Alerts (covers non-ESPN global fixtures too)
      for (const d of dropping) {
        if (!d.htFtAngles || d.htFtAngles.length === 0) continue;
        const bundle = makeBundle(d.homeTeam, d.awayTeam);
        const isLive = d.status === "live";
        const kickoffTime = formatKickoffDisplay(d.kickoffIso, d.kickoffTime);

        // Estimate balanced lambdas from 1X2 odds if available
        const pH = d.odds1 && d.odds1 > 1.05 ? 1 / d.odds1 : 0.42;
        const pA = d.odds2 && d.odds2 > 1.05 ? 1 / d.odds2 : 0.30;
        const normSum = Math.max(0.5, pH + pA);
        const estLh = clamp((pH / normSum) * 2.55, 0.55, 2.45);
        const estLa = clamp((pA / normSum) * 2.55, 0.45, 2.25);

        const steamHints = new Map<HtFtCode, { boostPct: number }>();
        for (const a of d.htFtAngles) {
          const c = a.code as HtFtCode;
          if (ALL_HTFT_CODES.includes(c)) {
            steamHints.set(c, { boostPct: clamp(a.probPct * 0.25, 1.5, 6) });
          }
        }
        const probs9 = computeAll9HtFtProbabilities(estLh, estLa, 0.435);
        const matrix9 = buildMatrix9(probs9, bundle, steamHints);

        for (const ang of d.htFtAngles.slice(0, 2)) {
          const code = ang.code as HtFtCode;
          if (!ALL_HTFT_CODES.includes(code)) continue;
          const meta = CODE_TO_LABEL[code];
          const qr = readHtFtCodeOdds(bundle, code);
          const bestOdds = qr.bestOdds ?? round2(clamp(ang.fairOdds * 0.94, 2.1, 38));
          const fairOdds = round2(ang.fairOdds);
          const edgePct = round2((bestOdds / fairOdds - 1) * 100);
          const fitScore = Math.round(
            clamp(ang.fitScore + (d.pinnacleConfirmed ? 8 : 0) + (qr.bestOdds ? 6 : 0), 54, 97),
          );

          pushItem({
            id: `htft-drop-${d.id}-${code.replace("/", "")}`,
            fixture: d.fixture,
            homeTeam: d.homeTeam,
            awayTeam: d.awayTeam,
            league: d.league,
            kickoffTime,
            kickoffIso: d.kickoffIso,
            isLive,
            category: meta.category,
            categoryLabel: meta.catLabel,
            code,
            market: "HT/FT",
            selection: meta.selection,
            tier:
              code === "2/1" || code === "1/2"
                ? "COMEBACK SNIPER"
                : d.pinnacleConfirmed && fitScore >= 75
                  ? "HT/FT LOCK"
                  : "VALUE SURGE",
            fitScore,
            probPct: round2(ang.probPct),
            fairOdds,
            bestOdds,
            valueEdgePct: edgePct,
            htXgSummary: `Est 1H ${(estLh * 0.435).toFixed(2)} - ${(estLa * 0.435).toFixed(2)}`,
            ftXgSummary: `Steam ${d.dropPct.toFixed(1)}% Drop`,
            bestExchange: qr.bestExchange,
            exchangesVerifiedCount: qr.exchangesVerifiedCount,
            quotes: qr.quotes,
            signals: [
              `HT/FT Fit ${ang.fitScore}/100`,
              `${d.dropPct.toFixed(1)}% Odds Drop`,
              d.pinnacleConfirmed ? "Pinnacle Sharp Steam" : "Market Steam",
            ],
            thesis: ang.reason,
            matrix9,
          });
        }
      }

      // 3. Direct SportyBet + Bet9ja Matched Events with Live Market 47 / HTFT Odds
      for (const sb of sbEvents.slice(0, 75)) {
        const m47 = sb.markets?.find((m) => String(m.id) === "47");
        if (!m47?.outcomes?.length) continue;

        const b9 = findMatchingExchangeEvent(sb.homeTeamName, sb.awayTeamName, b9Events, (e) => [
          e.homeTeam,
          e.awayTeam,
        ]);
        const bp = findMatchingExchangeEvent(sb.homeTeamName, sb.awayTeamName, bpEvents, (e) => [
          e.homeTeam,
          e.awayTeam,
        ]);
        const xb = findMatchingExchangeEvent(sb.homeTeamName, sb.awayTeamName, xbEvents, (e) => [
          e.O1E || e.O1,
          e.O2E || e.O2,
        ]);
        const bundle: ExchangeBundle = { sb, bp, xb, b9 };

        // Quick 1X2 implied lambda estimate from SportyBet Market 1
        const m1 = sb.markets?.find((m) => String(m.id) === "1");
        const o1 = parseFloat(String(m1?.outcomes?.find((o) => String(o.id) === "1")?.odds ?? "2.4"));
        const o2 = parseFloat(String(m1?.outcomes?.find((o) => String(o.id) === "3")?.odds ?? "2.9"));
        const pH = Number.isFinite(o1) && o1 > 1.05 ? 1 / o1 : 0.42;
        const pA = Number.isFinite(o2) && o2 > 1.05 ? 1 / o2 : 0.32;
        const sum = Math.max(0.5, pH + pA);
        const lh = clamp((pH / sum) * 2.55, 0.55, 2.45);
        const la = clamp((pA / sum) * 2.55, 0.45, 2.25);

        const probs9 = computeAll9HtFtProbabilities(lh, la, 0.435);
        const matrix9 = buildMatrix9(probs9, bundle);

        const bestValCell = [...matrix9]
          .filter((c) => c.sbOdds != null || c.b9Odds != null)
          .sort((a, b) => {
            const sa = scoreHtFtCell(a, false, false, true);
            const sbScore = scoreHtFtCell(b, false, false, true);
            return sbScore - sa;
          })[0];
        if (!bestValCell) continue;

        const meta = CODE_TO_LABEL[bestValCell.code];
        const qr = readHtFtCodeOdds(bundle, bestValCell.code);
        const kickoffIso = sb.estimateStartTime
          ? new Date(sb.estimateStartTime).toISOString()
          : "";
        const isLive = sb.status === 1 || /live|half/i.test(sb.matchStatus ?? "");
        const kickoffTime = formatKickoffDisplay(kickoffIso);
        const league =
          sb.sport?.category?.tournament?.name ?? sb.sport?.category?.name ?? "Football";
        const fitScore = scoreHtFtCell(bestValCell, false, false, true);

        pushItem({
          id: `htft-sb-${sb.eventId}-${bestValCell.code.replace("/", "")}`,
          fixture: `${sb.homeTeamName} vs ${sb.awayTeamName}`,
          homeTeam: sb.homeTeamName,
          awayTeam: sb.awayTeamName,
          league,
          kickoffTime,
          kickoffIso,
          isLive,
          category: meta.category,
          categoryLabel: meta.catLabel,
          code: bestValCell.code,
          market: "HT/FT",
          selection: bestValCell.selection,
          tier: fitScore >= 76 && bestValCell.probPct >= 26 ? "HT/FT LOCK" : "VALUE SURGE",
          fitScore,
          probPct: bestValCell.probPct,
          fairOdds: bestValCell.fairOdds,
          bestOdds: bestValCell.bestOdds,
          valueEdgePct: bestValCell.edgePct,
          htXgSummary: `1H Implied ${(lh * 0.435).toFixed(2)} - ${(la * 0.435).toFixed(2)}`,
          ftXgSummary: `Live Market 47 Priced`,
          bestExchange: qr.bestExchange,
          exchangesVerifiedCount: qr.exchangesVerifiedCount,
          quotes: qr.quotes,
          signals: [
            `Prob ${bestValCell.probPct.toFixed(1)}% (Fair ${bestValCell.fairOdds.toFixed(2)})`,
            `Live @${bestValCell.bestOdds.toFixed(2)}`,
            `${qr.exchangesVerifiedCount}/4 Exchanges`,
          ],
          thesis: `Live exchange HT/FT price ${bestValCell.bestOdds.toFixed(2)} vs implied fair ${bestValCell.fairOdds.toFixed(2)} (${bestValCell.edgePct >= 0 ? "+" : ""}${bestValCell.edgePct.toFixed(1)}% value spread).`,
          matrix9,
        });
      }

      // 4. Live Bet9ja Events with Full 9-Outcome HT/FT Prices (LIVES_HTFT_* / S_HTFT_*)
      for (const b9 of b9Events.slice(0, 60)) {
        const hasHtft = Object.keys(b9.oddsMap ?? {}).some((k) => /HTFT_/i.test(k));
        if (!hasHtft) continue;

        const sb = findMatchingExchangeEvent(b9.homeTeam, b9.awayTeam, sbEvents, (e) => [
          e.homeTeamName,
          e.awayTeamName,
        ]);
        const bp = findMatchingExchangeEvent(b9.homeTeam, b9.awayTeam, bpEvents, (e) => [
          e.homeTeam,
          e.awayTeam,
        ]);
        const xb = findMatchingExchangeEvent(b9.homeTeam, b9.awayTeam, xbEvents, (e) => [
          e.O1E || e.O1,
          e.O2E || e.O2,
        ]);
        const bundle: ExchangeBundle = { sb, bp, xb, b9 };

        const pPrefix = b9.isLive ? "LIVES_" : "S_";
        const o1 = b9.oddsMap[`${pPrefix}1X2_1`] ?? 2.35;
        const o2 = b9.oddsMap[`${pPrefix}1X2_2`] ?? 2.95;
        const pH = o1 > 1.05 ? 1 / o1 : 0.42;
        const pA = o2 > 1.05 ? 1 / o2 : 0.32;
        const sum = Math.max(0.5, pH + pA);
        const lh = clamp((pH / sum) * 2.55, 0.55, 2.45);
        const la = clamp((pA / sum) * 2.55, 0.45, 2.25);
        const probs9 = computeAll9HtFtProbabilities(lh, la, 0.435);
        const matrix9 = buildMatrix9(probs9, bundle);

        const bestValCell = [...matrix9]
          .filter((c) => c.b9Odds != null || c.sbOdds != null)
          .sort((a, b) => {
            const sa = scoreHtFtCell(a, false, false, true);
            const sbScore = scoreHtFtCell(b, false, false, true);
            return sbScore - sa;
          })[0];
        if (!bestValCell) continue;

        const meta = CODE_TO_LABEL[bestValCell.code];
        const qr = readHtFtCodeOdds(bundle, bestValCell.code);
        const kickoffIso = b9.startUtcIso || "";
        const kickoffTime = formatKickoffDisplay(kickoffIso, b9.isLive ? "LIVE" : undefined);
        const fitScore = scoreHtFtCell(bestValCell, false, false, true);

        pushItem({
          id: `htft-b9-${b9.id}-${bestValCell.code.replace("/", "")}`,
          fixture: `${b9.homeTeam} vs ${b9.awayTeam}`,
          homeTeam: b9.homeTeam,
          awayTeam: b9.awayTeam,
          league: b9.league || "Live Football",
          kickoffTime,
          kickoffIso,
          isLive: b9.isLive,
          category: meta.category,
          categoryLabel: meta.catLabel,
          code: bestValCell.code,
          market: "HT/FT",
          selection: bestValCell.selection,
          tier: fitScore >= 76 && bestValCell.probPct >= 26 ? "HT/FT LOCK" : "VALUE SURGE",
          fitScore,
          probPct: bestValCell.probPct,
          fairOdds: bestValCell.fairOdds,
          bestOdds: bestValCell.bestOdds,
          valueEdgePct: bestValCell.edgePct,
          htXgSummary: `Live 1H ${(lh * 0.435).toFixed(2)} - ${(la * 0.435).toFixed(2)}`,
          ftXgSummary: "Live 9-Cell Priced",
          bestExchange: qr.bestExchange,
          exchangesVerifiedCount: qr.exchangesVerifiedCount,
          quotes: qr.quotes,
          signals: [
            `Prob ${bestValCell.probPct.toFixed(1)}% (Fair ${bestValCell.fairOdds.toFixed(2)})`,
            `Live 9 @${bestValCell.bestOdds.toFixed(2)}`,
            `${qr.exchangesVerifiedCount}/4 Exchanges`,
          ],
          thesis: `Live 9-Cell HT/FT quote ${bestValCell.bestOdds.toFixed(2)} vs implied fair ${bestValCell.fairOdds.toFixed(2)} (${bestValCell.edgePct >= 0 ? "+" : ""}${bestValCell.edgePct.toFixed(1)}% edge).`,
          matrix9,
        });
      }

      items.sort((a, b) => {
        if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
        return b.valueEdgePct - a.valueEdgePct;
      });

      const avgOdds =
        items.length > 0
          ? round2(items.reduce((s, i) => s + i.bestOdds, 0) / items.length)
          : 0;

      const response: HtFtDeskResponse = {
        generatedAt: new Date().toISOString(),
        todayDateKey: window.todayDateKey,
        summary: {
          totalSetups: items.length,
          dominantStartCount: items.filter((i) => i.category === "DOMINANT_START").length,
          drawToWinCount: items.filter((i) => i.category === "DRAW_TO_WIN").length,
          comebackFlipCount: items.filter((i) => i.category === "COMEBACK_FLIP").length,
          stalemateCount: items.filter((i) => i.category === "STALEMATE_HOLD").length,
          positiveEvCount: items.filter((i) => i.valueEdgePct > 0).length,
          maxSingleOdds: items.reduce((mx, i) => Math.max(mx, i.bestOdds), 0),
          avgOdds,
        },
        items,
      };

      htFtCache = { fetchedAt: Date.now(), data: response };
      return response;
    } finally {
      htFtInflight = null;
    }
  })();

  return htFtInflight;
}
