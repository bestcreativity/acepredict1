import {
  fetchDroppingOddsData,
  type DroppingOddsPick,
} from "./dropping-odds-service.ts";
import { fetchDailyMatches } from "./matches-service.ts";
import { type DailyMatch } from "./prediction-engine.ts";
import {
  getSportyBetEventPool,
  teamSimilarity,
  type SportyBetEvent,
} from "./sportybet-service.ts";
import { fetchBet9jaEvents, type Bet9jaEvent } from "./bet9ja-service.ts";
import { fetchBetPawaEvents, type BetPawaEvent } from "./betpawa-service.ts";
import {
  clusterFixtures,
  fetch1xBetEvents,
  parseBpOdd,
  parseSbOdd,
  parseXbOdd,
  type BookmakerName,
  type MatchedFixtureCluster,
  type OneXBetEvent,
} from "./surebet-service.ts";

export interface FixedFactorDetail {
  id: string;
  label: string;
  score: number;
  maxScore: number;
  triggered: boolean;
  evidence: string;
}

export interface FixedExchangeQuote {
  bookmaker: BookmakerName;
  odds: number | null;
  available: boolean;
  isLive: boolean;
}

export interface FixedTradeSuspect {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  suspicionScore: number;
  riskTier: "CRITICAL" | "HIGH" | "WATCH";
  confidencePct: number;
  suspectedPattern: string;
  suspectedMarket: string;
  suspectedSelection: string;
  alternativeAngle: string;
  dropPct: number;
  openOdds: number | null;
  currentOdds: number | null;
  bookmakerPct: number | null;
  bookmakerRatio: string | null;
  pinnacleConfirmed: boolean;
  lateSteam: boolean;
  crossExchangeSpreadPct: number;
  drawOdds: number | null;
  topHtFtCode: string | null;
  forensicSummary: string;
  factors: FixedFactorDetail[];
  quotes: FixedExchangeQuote[];
  bestExchange: BookmakerName | null;
  bestOdds: number | null;
}

export interface FixedTradeResponse {
  generatedAt: string;
  summary: {
    totalScanned: number;
    flaggedCount: number;
    criticalCount: number;
    highRiskCount: number;
    multiExchangeVerifiedCount: number;
    avgSuspicionScore: number;
    maxDropPct: number;
  };
  suspects: FixedTradeSuspect[];
}

const CACHE_TTL_MS = 60_000;
let fixedCache: { fetchedAt: number; data: FixedTradeResponse } | null = null;
let fixedInflight: Promise<FixedTradeResponse> | null = null;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isLowLiquidityLeagueOrTeam(league: string, home: string, away: string): {
  isLowTier: boolean;
  reason: string;
} {
  const combined = `${league} ${home} ${away}`.toLowerCase();
  if (/\b(u17|u18|u19|u20|u21|u23|youth|juvenil|primavera)\b/.test(combined)) {
    return { isLowTier: true, reason: "Youth / Academy bracket (high volatility & thin limits)" };
  }
  if (/\b(reserves|ii\b|b team|amateur|friendly|friendlies|club friendl)\b/.test(combined)) {
    return { isLowTier: true, reason: "Reserve / Friendly fixture with low regulatory scrutiny" };
  }
  if (
    /\b(division 2|division 3|div 2|div 3|serie c|serie d|ligue 2|national league|oberliga|regionalliga|3\. liga|2\. liga|segunda|tercera|liga 2|liga 3|cup|pokal|copa|coupe|regional|womens|women|fem)\b/.test(
      combined,
    )
  ) {
    return { isLowTier: true, reason: `Lower-tier or domestic cup competition (${league})` };
  }
  return { isLowTier: false, reason: "Top-flight or mainstream regulated competition" };
}

function findMatchingCluster(
  homeTeam: string,
  awayTeam: string,
  clusters: MatchedFixtureCluster[],
): MatchedFixtureCluster | null {
  let best: MatchedFixtureCluster | null = null;
  let bestScore = 0;
  for (const c of clusters) {
    const hSim = teamSimilarity(homeTeam, c.homeTeam);
    const aSim = teamSimilarity(awayTeam, c.awayTeam);
    if (hSim >= 0.62 && aSim >= 0.62) {
      const s = hSim + aSim;
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
  }
  return best;
}

function findMatchingDailyMatch(
  homeTeam: string,
  awayTeam: string,
  slate: DailyMatch[],
): DailyMatch | null {
  let best: DailyMatch | null = null;
  let bestScore = 0;
  for (const m of slate) {
    const hSim = teamSimilarity(homeTeam, m.home.name);
    const aSim = teamSimilarity(awayTeam, m.away.name);
    if (hSim >= 0.6 && aSim >= 0.6) {
      const s = hSim + aSim;
      if (s > bestScore) {
        bestScore = s;
        best = m;
      }
    }
  }
  return best;
}

function extract1X2FromCluster(
  cluster: MatchedFixtureCluster | null,
  sideHint: string,
  homeTeam: string,
  awayTeam: string,
): {
  quotes: FixedExchangeQuote[];
  spreadPct: number;
  drawOdds: number | null;
} {
  if (!cluster) {
    return {
      quotes: [
        { bookmaker: "SportyBet", odds: null, available: false, isLive: false },
        { bookmaker: "betPawa", odds: null, available: false, isLive: false },
        { bookmaker: "1xBet", odds: null, available: false, isLive: false },
        { bookmaker: "Bet9ja", odds: null, available: false, isLive: false },
      ],
      spreadPct: 0,
      drawOdds: null,
    };
  }

  const lower = sideHint.toLowerCase();
  const isOver = lower.includes("over");
  const isUnder = lower.includes("under");
  const isDraw = lower.includes("draw") || lower === "x";
  const isAway =
    !isDraw &&
    !isOver &&
    !isUnder &&
    (teamSimilarity(sideHint, awayTeam) > teamSimilarity(sideHint, homeTeam) ||
      lower.includes("away"));

  const lineMatch = sideHint.match(/(\d+\.\d+)/);
  const ouLine = lineMatch ? parseFloat(lineMatch[1]) : 2.5;

  const getSbOdd = (ev?: SportyBetEvent): number | null => {
    if (!ev?.markets) return null;
    if (isOver || isUnder) {
      return (
        parseSbOdd(ev.markets, "18", isUnder ? "13" : "12", `total=${ouLine}`)
          ?.odds ?? null
      );
    }
    const outId = isDraw ? "2" : isAway ? "3" : "1";
    return parseSbOdd(ev.markets, "1", outId)?.odds ?? null;
  };

  const getBpOdd = (ev?: BetPawaEvent): number | null => {
    if (!ev?.markets) return null;
    if (isOver || isUnder) {
      return (
        parseBpOdd(ev.markets, "5000", isUnder ? "5002" : "5001", ouLine)?.odds ??
        null
      );
    }
    const typeId = isDraw ? "3745" : isAway ? "3746" : "3744";
    return parseBpOdd(ev.markets, "3743", typeId)?.odds ?? null;
  };

  const getXbOdd = (ev?: OneXBetEvent): number | null => {
    if (!ev?.E) return null;
    if (isOver || isUnder) {
      return (
        parseXbOdd(ev.E, 17, isUnder ? 10 : 9, ouLine)?.odds ?? null
      );
    }
    const typeId = isDraw ? 2 : isAway ? 3 : 1;
    return parseXbOdd(ev.E, 1, typeId)?.odds ?? null;
  };

  const getB9Odd = (ev?: Bet9jaEvent): number | null => {
    if (!ev?.oddsMap) return null;
    const prefix = ev.isLive ? "LIVES_" : "S_";
    if (isOver || isUnder) {
      const k = `${prefix}OU@${ouLine}_${isUnder ? "U" : "O"}`;
      const v = ev.oddsMap[k];
      return v && v > 1.01 ? round2(v) : null;
    }
    const suffix = isDraw ? "1X2_X" : isAway ? "1X2_2" : "1X2_1";
    const v = ev.oddsMap[`${prefix}${suffix}`];
    return v && v > 1.01 ? round2(v) : null;
  };

  // Also grab Draw odds for draw-compression signal
  const sbDraw = cluster.sb?.markets ? parseSbOdd(cluster.sb.markets, "1", "2")?.odds ?? null : null;
  const bpDraw = cluster.bp?.markets ? parseBpOdd(cluster.bp.markets, "3743", "3745")?.odds ?? null : null;
  const xbDraw = cluster.xb?.E ? parseXbOdd(cluster.xb.E, 1, 2)?.odds ?? null : null;
  const b9Draw = cluster.b9?.oddsMap
    ? cluster.b9.oddsMap[`${cluster.b9.isLive ? "LIVES_" : "S_"}1X2_X`] ?? null
    : null;
  const validDraws = [sbDraw, bpDraw, xbDraw, b9Draw].filter(
    (d): d is number => typeof d === "number" && d > 1.01,
  );
  const drawOdds =
    validDraws.length > 0
      ? round2(validDraws.reduce((a, b) => a + b, 0) / validDraws.length)
      : null;

  const quotes: FixedExchangeQuote[] = [
    {
      bookmaker: "SportyBet",
      odds: getSbOdd(cluster.sb),
      available: Boolean(cluster.sb),
      isLive: Boolean(cluster.sb && (cluster.sb.status === 1 || String(cluster.sb.matchStatus ?? "").toLowerCase() === "live")),
    },
    {
      bookmaker: "betPawa",
      odds: getBpOdd(cluster.bp),
      available: Boolean(cluster.bp),
      isLive: Boolean(cluster.bp?.isLive),
    },
    {
      bookmaker: "1xBet",
      odds: getXbOdd(cluster.xb),
      available: Boolean(cluster.xb),
      isLive: Boolean(cluster.xb?.isLive),
    },
    {
      bookmaker: "Bet9ja",
      odds: getB9Odd(cluster.b9),
      available: Boolean(cluster.b9),
      isLive: Boolean(cluster.b9?.isLive),
    },
  ];

  const validPrices = quotes
    .map((q) => q.odds)
    .filter((o): o is number => typeof o === "number" && o > 1.01);

  const spreadPct =
    validPrices.length >= 2
      ? round2(((Math.max(...validPrices) - Math.min(...validPrices)) / Math.min(...validPrices)) * 100)
      : 0;

  return { quotes, spreadPct, drawOdds };
}

function scoreDroppingPickForFixing(
  pick: DroppingOddsPick,
  cluster: MatchedFixtureCluster | null,
  espnMatch: DailyMatch | null,
): FixedTradeSuspect {
  const { quotes, spreadPct, drawOdds } = extract1X2FromCluster(
    cluster,
    pick.predictedPick || pick.steamedSide,
    pick.homeTeam,
    pick.awayTeam,
  );

  const effDrawOdds = pick.oddsX ?? drawOdds;

  // Factor 1: Rapid Odds Crash Velocity (max 28)
  let f1Score = 0;
  if (pick.dropPct >= 30) f1Score = 24;
  else if (pick.dropPct >= 20) f1Score = 19;
  else if (pick.dropPct >= 12) f1Score = 14;
  else if (pick.dropPct >= 7) f1Score = 8;
  else if (pick.dropPct >= 4) f1Score = 4;
  if (pick.lateSteam) f1Score += 2;
  if (pick.pinnacleConfirmed) f1Score += 2;
  f1Score = Math.min(28, f1Score);

  const factor1: FixedFactorDetail = {
    id: "crash-velocity",
    label: "Odds Crash Velocity",
    score: f1Score,
    maxScore: 28,
    triggered: f1Score >= 14,
    evidence:
      pick.openOdds && pick.currentOdds
        ? `-${pick.dropPct.toFixed(1)}% line drop (${pick.openOdds.toFixed(2)} -> ${pick.currentOdds.toFixed(2)})${pick.lateSteam ? " within 2h kickoff" : ""}${pick.pinnacleConfirmed ? " · sharp alert" : ""}`
        : pick.flaggedNote || "Sharp market alert triggered pre-kickoff",
  };

  // Factor 2: One-Sided Market Consensus (max 18)
  const bPct = pick.bookmakerPct ?? 0;
  const f2Score =
    bPct >= 90 ? 18 : bPct >= 78 ? 14 : bPct >= 65 ? 9 : bPct >= 50 ? 4 : 0;
  const factor2: FixedFactorDetail = {
    id: "book-consensus",
    label: "One-Sided Book Sync",
    score: f2Score,
    maxScore: 18,
    triggered: f2Score >= 12,
    evidence:
      pick.bookmakerPct !== null
        ? `${pick.bookmakerPct}% of tracked books (${pick.bookmakerRatio ?? "majority"}) cut simultaneously`
        : "Partial book sync telemetry",
  };

  // Factor 3: League / Liquidity Exposure (max 16)
  const tierInfo = isLowLiquidityLeagueOrTeam(pick.league, pick.homeTeam, pick.awayTeam);
  const f3Score = tierInfo.isLowTier ? 16 : 4;
  const factor3: FixedFactorDetail = {
    id: "liquidity-exposure",
    label: "Liquidity & Tier Risk",
    score: f3Score,
    maxScore: 16,
    triggered: tierInfo.isLowTier,
    evidence: tierInfo.reason,
  };

  // Factor 4: Cross-Exchange Spread / Desync (max 16)
  const f4Score =
    spreadPct >= 14 ? 16 : spreadPct >= 8 ? 12 : spreadPct >= 4 ? 7 : spreadPct >= 2 ? 3 : 0;
  const validCount = quotes.filter((q) => q.odds !== null).length;
  const factor4: FixedFactorDetail = {
    id: "exchange-desync",
    label: "Cross-Exchange Desync",
    score: f4Score,
    maxScore: 16,
    triggered: f4Score >= 7,
    evidence:
      validCount >= 2
        ? `${spreadPct.toFixed(1)}% price spread across ${validCount}/4 active desks (S·B·X·9)`
        : `${validCount}/4 exchanges currently quoting this fixture`,
  };

  // Factor 5: Draw Compression / HT-FT Turnaround Signature (max 14)
  const topHtFt = pick.htFtAngles?.[0] ?? null;
  let f5Score = 0;
  const drawCompressed = effDrawOdds !== null && effDrawOdds <= 2.7;
  if (effDrawOdds !== null && effDrawOdds <= 2.35) f5Score += 10;
  else if (drawCompressed) f5Score += 6;
  if (topHtFt && (topHtFt.code === "1/2" || topHtFt.code === "2/1") && topHtFt.fitScore >= 36) {
    f5Score += 8;
  } else if (topHtFt && topHtFt.steamFit === "Strong Fit") {
    f5Score += 5;
  }
  f5Score = Math.min(14, f5Score);

  const factor5: FixedFactorDetail = {
    id: "draw-htft-anomaly",
    label: "Draw / HT-FT Signature",
    score: f5Score,
    maxScore: 14,
    triggered: f5Score >= 6,
    evidence: drawCompressed
      ? `Compressed Draw @${effDrawOdds?.toFixed(2)}${topHtFt ? ` · Top turnaround ${topHtFt.code} (${topHtFt.probPct.toFixed(1)}%)` : ""}`
      : topHtFt
        ? `HT/FT turnaround angle ${topHtFt.code} (${topHtFt.probPct.toFixed(1)}% fit)`
        : "Normal draw / half-time distribution",
  };

  // Factor 6: Model vs Market Divergence (max 10)
  let f6Score = 0;
  let f6Evidence = "Aligned with baseline Poisson expectation";
  if (espnMatch && pick.impliedCurrentPct !== null) {
    const lowerSide = pick.steamedSide.toLowerCase();
    const modelForSide = lowerSide.includes("home")
      ? espnMatch.model.probHome
      : lowerSide.includes("away")
        ? espnMatch.model.probAway
        : lowerSide.includes("draw")
          ? espnMatch.model.probDraw
          : lowerSide.includes("over")
            ? espnMatch.model.probOver25
            : espnMatch.model.probHome;
    const gap = Math.abs(pick.impliedCurrentPct - modelForSide);
    if (gap >= 20) f6Score = 10;
    else if (gap >= 12) f6Score = 6;
    else if (gap >= 7) f6Score = 3;
    f6Evidence = `Market implies ${pick.impliedCurrentPct.toFixed(1)}% vs Poisson model ${modelForSide.toFixed(1)}% (Δ ${gap.toFixed(1)}%)`;
  } else if (pick.predictionCategory === "Longshot Alert" && pick.dropPct >= 18) {
    f6Score = 8;
    f6Evidence = `Massive underdog collapse (-${pick.dropPct.toFixed(1)}%) against pre-open odds priors`;
  }

  const factor6: FixedFactorDetail = {
    id: "model-divergence",
    label: "Model Divergence",
    score: f6Score,
    maxScore: 10,
    triggered: f6Score >= 6,
    evidence: f6Evidence,
  };

  const factors = [factor1, factor2, factor3, factor4, factor5, factor6];
  const suspicionScore = Math.min(
    99,
    factors.reduce((sum, f) => sum + f.score, 0),
  );
  const riskTier: FixedTradeSuspect["riskTier"] =
    suspicionScore >= 60 ? "CRITICAL" : suspicionScore >= 42 ? "HIGH" : "WATCH";

  let suspectedPattern = "Abnormal Syndicate Steam";
  if (drawCompressed && effDrawOdds && effDrawOdds <= 2.5) {
    suspectedPattern = "Draw Stalemate Compression";
  } else if (pick.predictionCategory === "Longshot Alert" && pick.dropPct >= 16) {
    suspectedPattern = "Underdog Liquidity Collapse";
  } else if (topHtFt && (topHtFt.code === "1/2" || topHtFt.code === "2/1") && topHtFt.steamFit === "Strong Fit") {
    suspectedPattern = "HT/FT Turnaround Signature";
  } else if (spreadPct >= 8) {
    suspectedPattern = "Cross-Exchange Desync Move";
  } else if (pick.lateSteam) {
    suspectedPattern = "Late Pre-Kickoff Money Dump";
  }

  const pricedQuotes = quotes.filter(
    (q): q is FixedExchangeQuote & { odds: number } =>
      typeof q.odds === "number" && q.odds > 1.01,
  );
  pricedQuotes.sort((a, b) => b.odds - a.odds);

  const suspectedMarket =
    drawCompressed && effDrawOdds && effDrawOdds <= 2.45 && pick.steamedSide.toLowerCase().includes("draw")
      ? "1X2 Draw Compression"
      : pick.marketType === "Pinnacle Steam"
        ? "Steam Direction"
        : pick.marketType;

  const suspectedSelection = pick.predictedPick;
  const confidencePct = Math.min(
    92,
    Math.max(48, Math.round(pick.confidencePct * 0.55 + suspicionScore * 0.45)),
  );

  const triggeredLabels = factors
    .filter((f) => f.triggered)
    .map((f) => f.label)
    .slice(0, 3);

  const forensicSummary =
    triggeredLabels.length > 0
      ? `${suspectedPattern}: ${triggeredLabels.join(" + ")}. ${pick.reasoning}`
      : `${suspectedPattern}: ${pick.reasoning}`;

  return {
    id: `fix-${pick.id}`,
    fixture: pick.fixture,
    homeTeam: pick.homeTeam,
    awayTeam: pick.awayTeam,
    league: pick.league,
    kickoffTime: pick.kickoffTime,
    kickoffIso: pick.kickoffIso,
    isLive: pick.status === "live" || quotes.some((q) => q.isLive),
    suspicionScore,
    riskTier,
    confidencePct,
    suspectedPattern,
    suspectedMarket,
    suspectedSelection,
    alternativeAngle:
      topHtFt && topHtFt.steamFit === "Strong Fit"
        ? `${topHtFt.sportySelection} (${topHtFt.probPct.toFixed(1)}%)`
        : pick.alternativePick,
    dropPct: pick.dropPct,
    openOdds: pick.openOdds,
    currentOdds: pick.currentOdds,
    bookmakerPct: pick.bookmakerPct,
    bookmakerRatio: pick.bookmakerRatio,
    pinnacleConfirmed: pick.pinnacleConfirmed,
    lateSteam: pick.lateSteam,
    crossExchangeSpreadPct: spreadPct,
    drawOdds: effDrawOdds,
    topHtFtCode: topHtFt ? topHtFt.code : null,
    forensicSummary,
    factors,
    quotes,
    bestExchange: pricedQuotes[0]?.bookmaker ?? null,
    bestOdds: pricedQuotes[0]?.odds ?? pick.currentOdds ?? null,
  };
}

function scanClusterOnlyAnomalies(
  clusters: MatchedFixtureCluster[],
  alreadySeenFixtures: Set<string>,
): FixedTradeSuspect[] {
  const extras: FixedTradeSuspect[] = [];

  for (const c of clusters) {
    const key = `${c.homeTeam.toLowerCase()}|${c.awayTeam.toLowerCase()}`;
    if (alreadySeenFixtures.has(key)) continue;

    // Check Draw compression + multi-exchange spread on 1X2
    const sb1 = c.sb?.markets ? parseSbOdd(c.sb.markets, "1", "1")?.odds ?? null : null;
    const sbX = c.sb?.markets ? parseSbOdd(c.sb.markets, "1", "2")?.odds ?? null : null;
    const sb2 = c.sb?.markets ? parseSbOdd(c.sb.markets, "1", "3")?.odds ?? null : null;

    const bp1 = c.bp?.markets ? parseBpOdd(c.bp.markets, "3743", "3744")?.odds ?? null : null;
    const bpX = c.bp?.markets ? parseBpOdd(c.bp.markets, "3743", "3745")?.odds ?? null : null;
    const bp2 = c.bp?.markets ? parseBpOdd(c.bp.markets, "3743", "3746")?.odds ?? null : null;

    const xb1 = c.xb?.E ? parseXbOdd(c.xb.E, 1, 1)?.odds ?? null : null;
    const xbX = c.xb?.E ? parseXbOdd(c.xb.E, 1, 2)?.odds ?? null : null;
    const xb2 = c.xb?.E ? parseXbOdd(c.xb.E, 1, 3)?.odds ?? null : null;

    const b91 = c.b9?.oddsMap ? c.b9.oddsMap[`${c.b9.isLive ? "LIVES_" : "S_"}1X2_1`] ?? null : null;
    const b9X = c.b9?.oddsMap ? c.b9.oddsMap[`${c.b9.isLive ? "LIVES_" : "S_"}1X2_X`] ?? null : null;
    const b92 = c.b9?.oddsMap ? c.b9.oddsMap[`${c.b9.isLive ? "LIVES_" : "S_"}1X2_2`] ?? null : null;

    const calcSpread = (vals: Array<number | null>) => {
      const valid = vals.filter((v): v is number => typeof v === "number" && v > 1.01);
      if (valid.length < 2) return 0;
      return round2(((Math.max(...valid) - Math.min(...valid)) / Math.min(...valid)) * 100);
    };

    const sp1 = calcSpread([sb1, bp1, xb1, b91]);
    const spX = calcSpread([sbX, bpX, xbX, b9X]);
    const sp2 = calcSpread([sb2, bp2, xb2, b92]);

    const validDraws = [sbX, bpX, xbX, b9X].filter(
      (v): v is number => typeof v === "number" && v > 1.01,
    );
    const avgDraw =
      validDraws.length > 0
        ? round2(validDraws.reduce((a, b) => a + b, 0) / validDraws.length)
        : null;

    const maxSpread = Math.max(sp1, spX, sp2);
    const tierInfo = isLowLiquidityLeagueOrTeam(c.league, c.homeTeam, c.awayTeam);
    const isDrawCompressed = avgDraw !== null && avgDraw <= 2.55;

    if (maxSpread < 10 && !isDrawCompressed) continue;

    let sideLabel = `Home Win (${c.homeTeam})`;
    let quotesForSide: FixedExchangeQuote[] = [
      { bookmaker: "SportyBet", odds: sb1, available: Boolean(c.sb), isLive: c.isLive },
      { bookmaker: "betPawa", odds: bp1, available: Boolean(c.bp), isLive: c.isLive },
      { bookmaker: "1xBet", odds: xb1, available: Boolean(c.xb), isLive: c.isLive },
      { bookmaker: "Bet9ja", odds: b91, available: Boolean(c.b9), isLive: c.isLive },
    ];
    if (isDrawCompressed && (avgDraw! <= 2.45 || spX >= maxSpread)) {
      sideLabel = "Draw (X)";
      quotesForSide = [
        { bookmaker: "SportyBet", odds: sbX, available: Boolean(c.sb), isLive: c.isLive },
        { bookmaker: "betPawa", odds: bpX, available: Boolean(c.bp), isLive: c.isLive },
        { bookmaker: "1xBet", odds: xbX, available: Boolean(c.xb), isLive: c.isLive },
        { bookmaker: "Bet9ja", odds: b9X, available: Boolean(c.b9), isLive: c.isLive },
      ];
    } else if (sp2 === maxSpread && sp2 >= 10) {
      sideLabel = `Away Win (${c.awayTeam})`;
      quotesForSide = [
        { bookmaker: "SportyBet", odds: sb2, available: Boolean(c.sb), isLive: c.isLive },
        { bookmaker: "betPawa", odds: bp2, available: Boolean(c.bp), isLive: c.isLive },
        { bookmaker: "1xBet", odds: xb2, available: Boolean(c.xb), isLive: c.isLive },
        { bookmaker: "Bet9ja", odds: b92, available: Boolean(c.b9), isLive: c.isLive },
      ];
    }

    const fSpread = maxSpread >= 18 ? 22 : maxSpread >= 10 ? 15 : 6;
    const fDraw = isDrawCompressed ? (avgDraw! <= 2.3 ? 18 : 13) : 0;
    const fTier = tierInfo.isLowTier ? 15 : 4;

    const factors: FixedFactorDetail[] = [
      {
        id: "exchange-desync",
        label: "Cross-Exchange Desync",
        score: fSpread,
        maxScore: 22,
        triggered: maxSpread >= 10,
        evidence: `${maxSpread.toFixed(1)}% outlier price gap detected across S·B·X·9 desks`,
      },
      {
        id: "draw-compression",
        label: "Draw Compression",
        score: fDraw,
        maxScore: 18,
        triggered: isDrawCompressed,
        evidence: avgDraw
          ? `Draw compressed to average @${avgDraw.toFixed(2)}`
          : "Standard draw pricing",
      },
      {
        id: "liquidity-exposure",
        label: "Liquidity & Tier Risk",
        score: fTier,
        maxScore: 15,
        triggered: tierInfo.isLowTier,
        evidence: tierInfo.reason,
      },
    ];

    const suspicionScore = Math.min(95, fSpread + fDraw + fTier);
    if (suspicionScore < 34) continue;

    const priced = quotesForSide
      .filter((q): q is FixedExchangeQuote & { odds: number } => typeof q.odds === "number")
      .sort((a, b) => b.odds - a.odds);

    const kickoffIso = c.startSec
      ? new Date(c.startSec * 1000).toISOString()
      : new Date().toISOString();

    extras.push({
      id: `fix-cluster-${c.clusterId}`,
      fixture: `${c.homeTeam} vs ${c.awayTeam}`,
      homeTeam: c.homeTeam,
      awayTeam: c.awayTeam,
      league: c.league,
      kickoffTime: `${kickoffIso.slice(11, 16)} UTC`,
      kickoffIso,
      isLive: c.isLive,
      suspicionScore,
      riskTier: suspicionScore >= 60 ? "CRITICAL" : suspicionScore >= 42 ? "HIGH" : "WATCH",
      confidencePct: Math.min(88, Math.max(52, suspicionScore + 12)),
      suspectedPattern: isDrawCompressed
        ? "Draw Stalemate Compression"
        : "Cross-Exchange Price Desync",
      suspectedMarket: "1X2 Anomaly",
      suspectedSelection: sideLabel,
      alternativeAngle: isDrawCompressed ? "Under 2.5 Goals" : `${sideLabel} DNB`,
      dropPct: round2(maxSpread),
      openOdds: null,
      currentOdds: priced[0]?.odds ?? avgDraw ?? null,
      bookmakerPct: null,
      bookmakerRatio: null,
      pinnacleConfirmed: false,
      lateSteam: c.isLive,
      crossExchangeSpreadPct: maxSpread,
      drawOdds: avgDraw,
      topHtFtCode: null,
      forensicSummary: isDrawCompressed
        ? `Draw Stalemate Compression: 1X2 Draw priced unusually low (@${avgDraw?.toFixed(2)}) with ${maxSpread.toFixed(1)}% exchange dispersion.`
        : `Cross-Exchange Price Desync: ${maxSpread.toFixed(1)}% outlier spread between local desks on ${sideLabel}.`,
      factors,
      quotes: quotesForSide,
      bestExchange: priced[0]?.bookmaker ?? null,
      bestOdds: priced[0]?.odds ?? null,
    });
  }

  return extras;
}

export async function scanFixedTradeSuspects(
  forceRefresh = false,
): Promise<FixedTradeResponse> {
  const now = Date.now();
  if (!forceRefresh && fixedCache && now - fixedCache.fetchedAt < CACHE_TTL_MS) {
    return fixedCache.data;
  }
  if (!forceRefresh && fixedInflight) {
    return fixedInflight;
  }

  const run = async (): Promise<FixedTradeResponse> => {
    const todayStr = new Date().toISOString().slice(0, 10);

    const [droppingData, dailyData, sbPoolMap, xbEvents, b9Events, bpEvents] =
      await Promise.all([
        fetchDroppingOddsData(forceRefresh),
        fetchDailyMatches(todayStr, false).catch(() => ({ matches: [] as DailyMatch[] })),
        getSportyBetEventPool(),
        fetch1xBetEvents(false),
        fetchBet9jaEvents(false),
        fetchBetPawaEvents(false),
      ]);

    const sbEvents = Array.from(sbPoolMap.values());
    const clusters = clusterFixtures(sbEvents, xbEvents, b9Events, bpEvents);
    const slate = dailyData.matches ?? [];

    const suspects: FixedTradeSuspect[] = [];
    const seenFixtures = new Set<string>();

    for (const pick of droppingData.picks) {
      const fKey = `${pick.homeTeam.toLowerCase()}|${pick.awayTeam.toLowerCase()}`;
      if (seenFixtures.has(fKey)) continue;
      seenFixtures.add(fKey);

      const cluster = findMatchingCluster(pick.homeTeam, pick.awayTeam, clusters);
      const espnMatch = findMatchingDailyMatch(pick.homeTeam, pick.awayTeam, slate);
      const suspect = scoreDroppingPickForFixing(pick, cluster, espnMatch);
      if (suspect.suspicionScore >= 26) {
        suspects.push(suspect);
      }
    }

    const clusterExtras = scanClusterOnlyAnomalies(clusters, seenFixtures);
    suspects.push(...clusterExtras);

    suspects.sort((a, b) => {
      if (b.suspicionScore !== a.suspicionScore) {
        return b.suspicionScore - a.suspicionScore;
      }
      return b.dropPct - a.dropPct;
    });

    const trimmed = suspects.slice(0, 80);
    const criticalCount = trimmed.filter((s) => s.riskTier === "CRITICAL").length;
    const highRiskCount = trimmed.filter((s) => s.riskTier === "HIGH").length;
    const multiExchangeVerifiedCount = trimmed.filter(
      (s) => s.quotes.filter((q) => q.odds !== null).length >= 2,
    ).length;
    const avgSuspicionScore =
      trimmed.length > 0
        ? Math.round(
            trimmed.reduce((sum, s) => sum + s.suspicionScore, 0) / trimmed.length,
          )
        : 0;
    const maxDropPct =
      trimmed.length > 0
        ? round2(Math.max(...trimmed.map((s) => s.dropPct)))
        : 0;

    const payload: FixedTradeResponse = {
      generatedAt: new Date().toISOString(),
      summary: {
        totalScanned: droppingData.picks.length + clusters.length,
        flaggedCount: trimmed.length,
        criticalCount,
        highRiskCount,
        multiExchangeVerifiedCount,
        avgSuspicionScore,
        maxDropPct,
      },
      suspects: trimmed,
    };

    fixedCache = { fetchedAt: Date.now(), data: payload };
    return payload;
  };

  fixedInflight = run().finally(() => {
    fixedInflight = null;
  });
  return fixedInflight;
}
