import {
  BEST_INCLUDED_MARKETS,
  get1X2Pick,
  getMarketWinProbPct,
  type FullOddsTwinPick,
  type HtFtCode,
  type PreMatchPatternId,
  type TttMethodId,
  type VirtualPoissonModel,
} from "../src/lib/virtual-api.ts";

export interface FullOddsComparableTarget {
  id: string;
  startTimeMs?: number;
  leagueId?: string;
  leagueName?: string;
  roundName?: string;
  odds1X2: { home: number; draw: number; away: number } | null;
  dc?: { dc1X: number; dcX2: number; dc12: number } | null;
  o15?: { over: number; under: number } | null;
  o25?: { over: number; under: number } | null;
  o35?: { over: number; under: number } | null;
  btts?: { yes: number; no: number } | null;
  htFt?: Partial<Record<HtFtCode, number>> | null;
}

export type TttProfileMode = "default" | "bangbet";

export interface TttSearchOptions {
  profile?: TttProfileMode;
}

export interface FullOddsSettledTwin extends FullOddsComparableTarget {
  fixture: string;
  startTimeMs: number;
  htHome: number;
  htAway: number;
  ftHome: number;
  ftAway: number;
  ftResult: "1" | "X" | "2";
  htFtCode: HtFtCode;
}

export const FULL_ODDS_MIN_TWINS = 3;

const MARKET_LABEL_BY_ID: Record<PreMatchPatternId, string> = {
  "1x2": "1X2",
  dc12: "12",
  btts: "GG",
  ng: "NG",
  over15: "Over 1.5",
  under15: "Under 1.5",
  over25: "Over 2.5",
  under25: "Under 2.5",
  over35: "Over 3.5",
  under35: "Under 3.5",
  draw: "Draw",
  htft11: "1/1",
  htft22: "2/2",
  htftx1: "X/1",
  htftx2: "X/2",
  htftxx: "X/X",
  htft1x: "1/X",
  htft2x: "2/X",
  htft12: "1/2",
  htft21: "2/1",
  comeback: "CB",
  cap: "CAP",
};

const EDGE_VALUE_MARKETS: PreMatchPatternId[] = [
  "draw",
  "htft11",
  "htft22",
  "htftx1",
  "htftx2",
  "htftxx",
  "htft1x",
  "htft2x",
  "htft12",
  "htft21",
  "over25",
  "over35",
  "under25",
  "btts",
  "ng",
];

const MARKET_PRIORITY_INDEX = new Map<PreMatchPatternId, number>(
  BEST_INCLUDED_MARKETS.map((m, i) => [m, i]),
);

const HTFT_MIRROR: Record<HtFtCode, HtFtCode> = {
  "1/1": "2/2",
  "1/X": "2/X",
  "1/2": "2/1",
  "X/1": "X/2",
  "X/X": "X/X",
  "X/2": "X/1",
  "2/1": "1/2",
  "2/X": "1/X",
  "2/2": "1/1",
};

interface FairProbs {
  p1: number;
  pX: number;
  p2: number;
  pO15: number | null;
  pO25: number | null;
  pO35: number | null;
  pGG: number | null;
}

interface ShapeVector {
  favToDraw: number;
  o25ToO15: number | null;
  ggToO25: number | null;
  o35ToO25: number | null;
  dc12ToGg: number | null;
  ht11ToFav: number | null;
}

export interface PreparedSettledTwin {
  raw: FullOddsSettledTwin;
  fair: FairProbs | null;
  shape: ShapeVector | null;
  stage: "early" | "mid" | "late" | null;
  shortLabel: string;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function relDiff(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 1 || b <= 1) return Infinity;
  return Math.abs(a - b) / Math.max(a, b);
}

function parseStage(roundName?: string): "early" | "mid" | "late" | null {
  if (!roundName) return null;
  const n = Number.parseInt(roundName.replace(/\D+/g, ""), 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n <= 12) return "early";
  if (n <= 26) return "mid";
  return "late";
}

function computeFairProbs(t: FullOddsComparableTarget): FairProbs | null {
  if (!t.odds1X2 || t.odds1X2.home <= 1 || t.odds1X2.draw <= 1 || t.odds1X2.away <= 1) {
    return null;
  }
  const i1 = 1 / t.odds1X2.home;
  const iX = 1 / t.odds1X2.draw;
  const i2 = 1 / t.odds1X2.away;
  const s1x2 = i1 + iX + i2;
  if (s1x2 <= 0) return null;

  const twoWay = (a?: number, b?: number): number | null => {
    if (!a || !b || a <= 1 || b <= 1) return null;
    const ia = 1 / a;
    const ib = 1 / b;
    return ia / (ia + ib);
  };

  return {
    p1: i1 / s1x2,
    pX: iX / s1x2,
    p2: i2 / s1x2,
    pO15: twoWay(t.o15?.over, t.o15?.under),
    pO25: twoWay(t.o25?.over, t.o25?.under),
    pO35: twoWay(t.o35?.over, t.o35?.under),
    pGG: twoWay(t.btts?.yes, t.btts?.no),
  };
}

function computeShapeVector(t: FullOddsComparableTarget): ShapeVector | null {
  if (!t.odds1X2 || t.odds1X2.home <= 1 || t.odds1X2.draw <= 1 || t.odds1X2.away <= 1) {
    return null;
  }
  const fav = Math.min(t.odds1X2.home, t.odds1X2.away);
  const htLead =
    t.htFt && t.htFt["1/1"] && t.htFt["2/2"]
      ? t.odds1X2.home <= t.odds1X2.away
        ? t.htFt["1/1"]
        : t.htFt["2/2"]
      : null;

  return {
    favToDraw: fav / t.odds1X2.draw,
    o25ToO15: t.o25 && t.o15 && t.o15.over > 1 ? t.o25.over / t.o15.over : null,
    ggToO25: t.btts && t.o25 && t.o25.over > 1 ? t.btts.yes / t.o25.over : null,
    o35ToO25: t.o35 && t.o25 && t.o25.over > 1 ? t.o35.over / t.o25.over : null,
    dc12ToGg: t.dc && t.btts && t.btts.yes > 1 ? t.dc.dc12 / t.btts.yes : null,
    ht11ToFav: htLead && htLead > 1 ? htLead / fav : null,
  };
}

function shortFixtureLabel(t: FullOddsSettledTwin): string {
  const [h, a] = t.fixture.split(" vs ");
  const hs = (h || "").trim().slice(0, 3).toUpperCase();
  const as = (a || "").trim().slice(0, 3).toUpperCase();
  return `${hs}-${as} ${t.ftHome}-${t.ftAway}`;
}

export function prepareFullOddsTwinPool(
  settledPool: FullOddsSettledTwin[],
): PreparedSettledTwin[] {
  return settledPool.map((raw) => ({
    raw,
    fair: computeFairProbs(raw),
    shape: computeShapeVector(raw),
    stage: parseStage(raw.roundName),
    shortLabel: shortFixtureLabel(raw),
  }));
}

function isFullOddsTwin(
  target: FullOddsComparableTarget,
  cand: FullOddsSettledTwin,
  mirrored = false,
): boolean {
  if (target.id === cand.id) return false;
  if (!target.odds1X2 || !cand.odds1X2) return false;

  if (typeof target.startTimeMs === "number" && target.startTimeMs > 0) {
    if (cand.startTimeMs >= target.startTimeMs) return false;
  }

  const candHome = mirrored ? cand.odds1X2.away : cand.odds1X2.home;
  const candAway = mirrored ? cand.odds1X2.home : cand.odds1X2.away;

  // Core 1X2 check
  if (
    Math.abs(candHome - target.odds1X2.home) / target.odds1X2.home > 0.1 ||
    Math.abs(cand.odds1X2.draw - target.odds1X2.draw) / target.odds1X2.draw > 0.08 ||
    Math.abs(candAway - target.odds1X2.away) / target.odds1X2.away > 0.12
  ) {
    return false;
  }

  // Double Chance
  if (target.dc && cand.dc) {
    const c1X = mirrored ? cand.dc.dcX2 : cand.dc.dc1X;
    const cX2 = mirrored ? cand.dc.dc1X : cand.dc.dcX2;
    if (
      Math.abs(c1X - target.dc.dc1X) / target.dc.dc1X > 0.09 ||
      Math.abs(cX2 - target.dc.dcX2) / target.dc.dcX2 > 0.11 ||
      Math.abs(cand.dc.dc12 - target.dc.dc12) / target.dc.dc12 > 0.05
    ) {
      return false;
    }
  }

  // O/U 1.5
  if (target.o15 && cand.o15) {
    if (
      Math.abs(cand.o15.over - target.o15.over) / target.o15.over > 0.03 ||
      Math.abs(cand.o15.under - target.o15.under) / target.o15.under > 0.1
    ) {
      return false;
    }
  }

  // O/U 2.5
  if (target.o25 && cand.o25) {
    if (
      Math.abs(cand.o25.over - target.o25.over) / target.o25.over > 0.06 ||
      Math.abs(cand.o25.under - target.o25.under) / target.o25.under > 0.06
    ) {
      return false;
    }
  }

  // O/U 3.5
  if (target.o35 && cand.o35) {
    if (
      Math.abs(cand.o35.over - target.o35.over) / target.o35.over > 0.18 ||
      Math.abs(cand.o35.under - target.o35.under) / target.o35.under > 0.1
    ) {
      return false;
    }
  }

  // BTTS (GG / NG)
  if (target.btts && cand.btts) {
    if (
      Math.abs(cand.btts.yes - target.btts.yes) / target.btts.yes > 0.05 ||
      Math.abs(cand.btts.no - target.btts.no) / target.btts.no > 0.06
    ) {
      return false;
    }
  }

  // Full 9-outcome HT/FT matrix when both snapshots archived it
  if (target.htFt && cand.htFt) {
    const tCodes = Object.keys(target.htFt) as HtFtCode[];
    let diffSum = 0;
    let shared = 0;
    for (const c of tCodes) {
      const tv = target.htFt[c];
      const cv = mirrored ? cand.htFt[HTFT_MIRROR[c]] : cand.htFt[c];
      if (typeof tv === "number" && typeof cv === "number" && tv > 1 && cv > 1) {
        diffSum += relDiff(tv, cv);
        shared += 1;
      }
    }
    if (shared >= 6 && diffSum / shared > 0.18) {
      return false;
    }
  }

  return true;
}

function fullOddsDistance(
  target: FullOddsComparableTarget,
  cand: FullOddsSettledTwin,
): number {
  if (target.id === cand.id) return Infinity;
  if (!target.odds1X2 || !cand.odds1X2) return Infinity;
  if (typeof target.startTimeMs === "number" && target.startTimeMs > 0) {
    if (cand.startTimeMs >= target.startTimeMs) return Infinity;
  }

  let sq = 0;
  let wSum = 0;
  const add = (a: number | undefined, b: number | undefined, weight: number) => {
    if (!a || !b || a <= 1 || b <= 1) return;
    const d = Math.abs(a - b) / Math.max(a, b);
    sq += weight * d * d;
    wSum += weight;
  };

  add(target.odds1X2.home, cand.odds1X2.home, 2.0);
  add(target.odds1X2.draw, cand.odds1X2.draw, 1.8);
  add(target.odds1X2.away, cand.odds1X2.away, 2.0);

  if (target.dc && cand.dc) {
    add(target.dc.dc1X, cand.dc.dc1X, 1.2);
    add(target.dc.dcX2, cand.dc.dcX2, 1.2);
    add(target.dc.dc12, cand.dc.dc12, 1.4);
  }
  if (target.o15 && cand.o15) {
    add(target.o15.over, cand.o15.over, 1.8);
    add(target.o15.under, cand.o15.under, 1.0);
  }
  if (target.o25 && cand.o25) {
    add(target.o25.over, cand.o25.over, 2.0);
    add(target.o25.under, cand.o25.under, 2.0);
  }
  if (target.o35 && cand.o35) {
    add(target.o35.over, cand.o35.over, 1.0);
    add(target.o35.under, cand.o35.under, 1.2);
  }
  if (target.btts && cand.btts) {
    add(target.btts.yes, cand.btts.yes, 2.0);
    add(target.btts.no, cand.btts.no, 1.8);
  }

  if (wSum === 0) return Infinity;
  return Math.sqrt(sq / wSum);
}

function didMarketHitOnTwin(
  twin: FullOddsSettledTwin,
  marketId: PreMatchPatternId,
  pick1X2Code: "1" | "2",
  mirrored = false,
): boolean {
  const totalGoals = twin.ftHome + twin.ftAway;
  const bothScored = twin.ftHome > 0 && twin.ftAway > 0;
  const ftResult: "1" | "X" | "2" =
    mirrored && twin.ftResult !== "X"
      ? twin.ftResult === "1"
        ? "2"
        : "1"
      : twin.ftResult;
  const htFtCode: HtFtCode = mirrored ? HTFT_MIRROR[twin.htFtCode] : twin.htFtCode;

  switch (marketId) {
    case "1x2":
      return ftResult === pick1X2Code;
    case "dc12":
      return ftResult !== "X";
    case "draw":
      return ftResult === "X";
    case "btts":
      return bothScored;
    case "ng":
      return !bothScored;
    case "over15":
      return totalGoals >= 2;
    case "under15":
      return totalGoals <= 1;
    case "over25":
      return totalGoals >= 3;
    case "under25":
      return totalGoals <= 2;
    case "over35":
      return totalGoals >= 4;
    case "under35":
      return totalGoals <= 3;
    case "htft11":
      return htFtCode === "1/1";
    case "htft22":
      return htFtCode === "2/2";
    case "htftx1":
      return htFtCode === "X/1";
    case "htftx2":
      return htFtCode === "X/2";
    case "htftxx":
      return htFtCode === "X/X";
    case "htft1x":
      return htFtCode === "1/X";
    case "htft2x":
      return htFtCode === "2/X";
    case "htft12":
      return htFtCode === "1/2";
    case "htft21":
      return htFtCode === "2/1";
    case "comeback":
      return htFtCode === "1/2" || htFtCode === "2/1";
    case "cap":
      return htFtCode !== "1/2" && htFtCode !== "2/1";
    default:
      return false;
  }
}

function getTargetMarketOdd(
  target: FullOddsComparableTarget,
  marketId: PreMatchPatternId,
): number | null {
  switch (marketId) {
    case "draw":
      return target.odds1X2?.draw ?? null;
    case "dc12":
      return target.dc?.dc12 ?? null;
    case "btts":
      return target.btts?.yes ?? null;
    case "ng":
      return target.btts?.no ?? null;
    case "over15":
      return target.o15?.over ?? null;
    case "under15":
      return target.o15?.under ?? null;
    case "over25":
      return target.o25?.over ?? null;
    case "under25":
      return target.o25?.under ?? null;
    case "over35":
      return target.o35?.over ?? null;
    case "under35":
      return target.o35?.under ?? null;
    case "htft11":
      return target.htFt?.["1/1"] ?? null;
    case "htft22":
      return target.htFt?.["2/2"] ?? null;
    case "htftx1":
      return target.htFt?.["X/1"] ?? null;
    case "htftx2":
      return target.htFt?.["X/2"] ?? null;
    case "htftxx":
      return target.htFt?.["X/X"] ?? null;
    case "htft1x":
      return target.htFt?.["1/X"] ?? null;
    case "htft2x":
      return target.htFt?.["2/X"] ?? null;
    case "htft12":
      return target.htFt?.["1/2"] ?? null;
    case "htft21":
      return target.htFt?.["2/1"] ?? null;
    default:
      return null;
  }
}

function isBangCupTier(t: { leagueId?: string; leagueName?: string }): boolean {
  const s = `${t.leagueName ?? ""} ${t.leagueId ?? ""}`;
  return /cup|world|nations|champions|euro|asian/i.test(s);
}

function isBangHighGoalLeague(t: { leagueId?: string; leagueName?: string }): boolean {
  const s = `${t.leagueName ?? ""} ${t.leagueId ?? ""}`;
  return /world|nations/i.test(s);
}

function isBangAsianCup(t: { leagueId?: string; leagueName?: string }): boolean {
  const s = `${t.leagueName ?? ""} ${t.leagueId ?? ""}`;
  return /asian/i.test(s);
}

function getTargetMarketOddWith1X2(
  target: FullOddsComparableTarget,
  marketId: PreMatchPatternId,
  pick1X2Code: "1" | "2",
): number | null {
  if (marketId === "1x2") {
    return target.odds1X2
      ? pick1X2Code === "2"
        ? target.odds1X2.away
        : target.odds1X2.home
      : null;
  }
  return getTargetMarketOdd(target, marketId);
}

function isBangTttTrap(
  target: FullOddsComparableTarget,
  mId: PreMatchPatternId,
  pick1X2Code: "1" | "2",
): boolean {
  const o1x2 = target.odds1X2;
  const asian = isBangAsianCup(target);
  const highGoal = isBangHighGoalLeague(target);
  if (mId === "draw" || mId === "under25" || mId === "under15" || mId === "ng") return true;
  if (mId === "over15" && !highGoal && !isBangCupTier(target)) return true;
  if (mId === "over25" && !highGoal) return true;
  if (mId === "1x2" && o1x2) {
    const pickOdd = pick1X2Code === "2" ? o1x2.away : o1x2.home;
    // Out-of-sample verified Bangbet mid-favorite trap (1.50-1.97 outside Asian Cup) & away dog trap
    if (pickOdd >= 1.50 && pickOdd < 1.98 && !asian) return true;
    if (pick1X2Code === "2" && pickOdd >= 1.95 && !asian) return true;
  }
  if (mId === "htft11" || mId === "htft22") return true;
  return false;
}

function bangTttMarketScore(
  target: FullOddsComparableTarget,
  mId: PreMatchPatternId,
  pick1X2Code: "1" | "2",
  hitPct: number,
  poissonModel?: VirtualPoissonModel,
): number {
  const o1x2 = target.odds1X2;
  const isCup = isBangCupTier(target);
  const highGoal = isBangHighGoalLeague(target);
  const asian = isBangAsianCup(target);
  const favOdd = o1x2 ? Math.min(o1x2.home, o1x2.away) : 2.0;
  const odd = getTargetMarketOddWith1X2(target, mId, pick1X2Code);
  const modProb = (getMarketWinProbPct(poissonModel, mId) ?? hitPct) / 100;

  let bonus = 0;
  if (mId === "1x2" && o1x2) {
    if (pick1X2Code === "1" && o1x2.home >= 1.98 && o1x2.home <= 2.55 && o1x2.home <= o1x2.away + 0.12) {
      bonus += 0.16;
    } else if (odd && odd < 1.50) {
      bonus += 0.05;
    } else if (asian) {
      bonus += 0.11;
    } else {
      bonus -= 0.22;
    }
  } else if (mId === "dc12") {
    if (isCup && favOdd >= 1.85) bonus += 0.16;
    else if (isCup || favOdd >= 1.95) bonus += 0.09;
    else bonus += 0.02;
  } else if (mId === "over15") {
    if (highGoal) bonus += 0.12;
    else if (isCup) bonus += 0.03;
    else bonus -= 0.06;
  } else if (mId === "over25") {
    if (highGoal) bonus += 0.11;
    else if (odd && odd <= 1.90) bonus += 0.02;
    else bonus -= 0.08;
  } else if (mId === "btts") {
    if (odd && odd >= 1.65 && odd <= 2.15) bonus += 0.04;
    else bonus -= 0.04;
  } else if (mId === "under35") {
    bonus -= 0.11;
  } else if (mId === "ng") {
    bonus -= 0.10;
  } else if (mId === "htft11" && o1x2 && o1x2.home >= 2.0 && o1x2.home <= o1x2.away) {
    bonus += 0.04;
  } else {
    bonus -= 0.20;
  }

  const ev = odd && odd > 1 ? modProb * odd - 1 : -0.08;
  return ev + bonus + ((hitPct - 85) / 100) * 0.25;
}

function sortBangTttCandidates(
  marketIds: PreMatchPatternId[],
  target: FullOddsComparableTarget,
  pick1X2Code: "1" | "2",
  poissonModel?: VirtualPoissonModel,
): PreMatchPatternId[] {
  const nonTrap = marketIds.filter((m) => !isBangTttTrap(target, m, pick1X2Code));
  const list = nonTrap.length > 0 ? nonTrap : marketIds;
  return [...list].sort(
    (a, b) =>
      bangTttMarketScore(target, b, pick1X2Code, 95, poissonModel) -
      bangTttMarketScore(target, a, pick1X2Code, 95, poissonModel),
  );
}

function sortBestMarketCandidates(
  marketIds: PreMatchPatternId[],
  poissonModel?: VirtualPoissonModel,
): PreMatchPatternId[] {
  return [...marketIds].sort((a, b) => {
    const pa = getMarketWinProbPct(poissonModel, a) ?? 0;
    const pb = getMarketWinProbPct(poissonModel, b) ?? 0;
    if (pb !== pa) return pb - pa;
    return (MARKET_PRIORITY_INDEX.get(a) ?? 99) - (MARKET_PRIORITY_INDEX.get(b) ?? 99);
  });
}

function buildPickFromMatches(
  primary: PreMatchPatternId,
  otherMarkets: PreMatchPatternId[],
  twins: Array<{ raw: FullOddsSettledTwin; shortLabel: string }>,
  pick1X2Code: "1" | "2",
  hitCount: number,
  hitRatePct: number,
  extra?: { edgePct?: number; impliedPct?: number; methodNote?: string },
): FullOddsTwinPick {
  const avgGoals =
    twins.reduce((sum, t) => sum + t.raw.ftHome + t.raw.ftAway, 0) / twins.length;
  const sampleFixtures = [...twins]
    .sort((a, b) => b.raw.startTimeMs - a.raw.startTimeMs)
    .slice(0, 3)
    .map((t) => t.shortLabel);

  return {
    marketId: primary,
    marketLabel:
      primary === "1x2"
        ? `1X2 (${pick1X2Code})`
        : (MARKET_LABEL_BY_ID[primary] ?? primary.toUpperCase()),
    twinCount: twins.length,
    hitCount,
    hitRatePct: round1(hitRatePct),
    other100Markets: otherMarkets.map((m) => MARKET_LABEL_BY_ID[m] ?? m),
    avgGoals: round2(avgGoals),
    sampleFixtures,
    ...(extra?.edgePct !== undefined ? { edgePct: round1(extra.edgePct) } : {}),
    ...(extra?.impliedPct !== undefined ? { impliedPct: round1(extra.impliedPct) } : {}),
    ...(extra?.methodNote ? { methodNote: extra.methodNote } : {}),
  };
}

export function findFullOddsBest100Pick(
  target: FullOddsComparableTarget,
  settledPool: FullOddsSettledTwin[],
  poissonModel?: VirtualPoissonModel,
  opts?: TttSearchOptions,
): FullOddsTwinPick | null {
  if (!target.odds1X2 || settledPool.length < FULL_ODDS_MIN_TWINS) return null;

  const isBang = opts?.profile === "bangbet";
  const allDirectTwins = settledPool.filter((cand) => isFullOddsTwin(target, cand, false));
  let twins = allDirectTwins;
  if (isBang) {
    const targetCup = isBangCupTier(target);
    const sameTierTwins = allDirectTwins.filter((cand) => isBangCupTier(cand) === targetCup);
    if (sameTierTwins.length >= FULL_ODDS_MIN_TWINS) {
      twins = sameTierTwins;
    }
  }
  if (twins.length < FULL_ODDS_MIN_TWINS) return null;

  const pick1X2 = get1X2Pick(poissonModel)?.code;
  const pick1X2Code: "1" | "2" =
    pick1X2 === "2" || (!pick1X2 && target.odds1X2.away < target.odds1X2.home) ? "2" : "1";

  const hitMarkets: PreMatchPatternId[] = [];
  for (const mId of BEST_INCLUDED_MARKETS) {
    if (twins.every((t) => didMarketHitOnTwin(t, mId, pick1X2Code, false))) {
      hitMarkets.push(mId);
    }
  }
  if (hitMarkets.length === 0) return null;

  const filtered = isBang
    ? hitMarkets.filter((m) => !isBangTttTrap(target, m, pick1X2Code))
    : hitMarkets;
  if (isBang && filtered.length === 0) return null;

  const sorted = isBang
    ? sortBangTttCandidates(filtered, target, pick1X2Code, poissonModel)
    : sortBestMarketCandidates(hitMarkets, poissonModel);
  if (isBang && bangTttMarketScore(target, sorted[0], pick1X2Code, 100, poissonModel) < -0.05) {
    return null;
  }
  const prepared = twins.map((raw) => ({ raw, shortLabel: shortFixtureLabel(raw) }));
  return buildPickFromMatches(
    sorted[0],
    sorted.slice(1),
    prepared,
    pick1X2Code,
    twins.length,
    100,
  );
}

interface TttPoolEntry {
  p: PreparedSettledTwin;
  mirrored: boolean;
  weight: number;
  dist?: number;
}

interface SharedTttPools {
  mirrored: { list: TttPoolEntry[]; directCount: number; mirroredCount: number } | null;
  knn90: { list: TttPoolEntry[]; avgDistPct: number } | null;
  fair: { list: TttPoolEntry[] } | null;
  shape: { list: TttPoolEntry[] } | null;
  context: { list: TttPoolEntry[]; label: string } | null;
  edge: { list: TttPoolEntry[] } | null;
}

function computeSharedTttPools(
  target: FullOddsComparableTarget,
  validPool: PreparedSettledTwin[],
  isBang = false,
): SharedTttPools {
  const targetFair = computeFairProbs(target);
  const targetShape = computeShapeVector(target);
  const targetStage = parseStage(target.roundName);
  const targetCup = isBang ? isBangCupTier(target) : false;

  const withDist: Array<{ p: PreparedSettledTwin; dist: number; sameTier: boolean }> = [];
  for (const p of validPool) {
    const d = fullOddsDistance(target, p.raw);
    if (d <= 0.16) {
      withDist.push({ p, dist: d, sameTier: !isBang || isBangCupTier(p.raw) === targetCup });
    }
  }
  withDist.sort((a, b) => a.dist - b.dist);

  // 1. Mirrored Twins
  let mirrored: SharedTttPools["mirrored"] = null;
  {
    const allowFlip =
      !isBang ||
      (target.odds1X2 !== null &&
        Math.max(target.odds1X2.home, target.odds1X2.away) /
          Math.max(1.01, Math.min(target.odds1X2.home, target.odds1X2.away)) <=
          1.26);
    const matched: TttPoolEntry[] = [];
    let mirroredCount = 0;
    for (const p of validPool) {
      if (isBang && isBangCupTier(p.raw) !== targetCup) continue;
      if (isFullOddsTwin(target, p.raw, false)) {
        matched.push({ p, mirrored: false, weight: 1 });
      } else if (allowFlip && isFullOddsTwin(target, p.raw, true)) {
        matched.push({ p, mirrored: true, weight: 1 });
        mirroredCount += 1;
      }
    }
    if (matched.length >= FULL_ODDS_MIN_TWINS) {
      mirrored = {
        list: matched,
        directCount: matched.length - mirroredCount,
        mirroredCount,
      };
    }
  }

  // 2. Closest-Neighbor Similarity (Top-8 Weighted)
  let knn90: SharedTttPools["knn90"] = null;
  {
    const tierKnn = isBang ? withDist.filter((x) => x.sameTier && x.dist <= 0.12).slice(0, 8) : [];
    const knn = tierKnn.length >= 4 ? tierKnn : withDist.filter((x) => x.dist <= 0.12).slice(0, 8);
    if (knn.length >= 4) {
      const avgDistPct = Math.max(
        0,
        100 - (knn.reduce((s, x) => s + x.dist, 0) / knn.length) * 100,
      );
      knn90 = {
        list: knn.map((x) => ({
          p: x.p,
          mirrored: false,
          weight: 1 / (0.015 + x.dist),
          dist: x.dist,
        })),
        avgDistPct,
      };
    }
  }

  // 3. Margin-Free Fair Odds
  let fair: SharedTttPools["fair"] = null;
  if (targetFair) {
    const allFairTwins = validPool.filter((p) => {
      const f = p.fair;
      if (!f) return false;
      if (
        Math.abs(f.p1 - targetFair.p1) > 0.032 ||
        Math.abs(f.pX - targetFair.pX) > 0.028 ||
        Math.abs(f.p2 - targetFair.p2) > 0.032
      ) {
        return false;
      }
      if (
        targetFair.pO15 !== null &&
        f.pO15 !== null &&
        Math.abs(f.pO15 - targetFair.pO15) > 0.03
      ) {
        return false;
      }
      if (
        targetFair.pO25 !== null &&
        f.pO25 !== null &&
        Math.abs(f.pO25 - targetFair.pO25) > 0.032
      ) {
        return false;
      }
      if (
        targetFair.pO35 !== null &&
        f.pO35 !== null &&
        Math.abs(f.pO35 - targetFair.pO35) > 0.04
      ) {
        return false;
      }
      if (
        targetFair.pGG !== null &&
        f.pGG !== null &&
        Math.abs(f.pGG - targetFair.pGG) > 0.032
      ) {
        return false;
      }
      return true;
    });
    const tierFair = isBang ? allFairTwins.filter((p) => isBangCupTier(p.raw) === targetCup) : [];
    const fairTwins = tierFair.length >= FULL_ODDS_MIN_TWINS ? tierFair : allFairTwins;
    if (fairTwins.length >= FULL_ODDS_MIN_TWINS) {
      fair = { list: fairTwins.map((p) => ({ p, mirrored: false, weight: 1 })) };
    }
  }

  // 4. Market Shape / Cross-Market Ratios
  let shape: SharedTttPools["shape"] = null;
  if (targetShape) {
    const shapeMatches: Array<{ p: PreparedSettledTwin; err: number; sameTier: boolean }> = [];
    for (const p of validPool) {
      const s = p.shape;
      if (!s) continue;
      const ratios: Array<[number, number]> = [[targetShape.favToDraw, s.favToDraw]];
      if (targetShape.o25ToO15 && s.o25ToO15) ratios.push([targetShape.o25ToO15, s.o25ToO15]);
      if (targetShape.ggToO25 && s.ggToO25) ratios.push([targetShape.ggToO25, s.ggToO25]);
      if (targetShape.o35ToO25 && s.o35ToO25) ratios.push([targetShape.o35ToO25, s.o35ToO25]);
      if (targetShape.dc12ToGg && s.dc12ToGg) ratios.push([targetShape.dc12ToGg, s.dc12ToGg]);
      if (targetShape.ht11ToFav && s.ht11ToFav) ratios.push([targetShape.ht11ToFav, s.ht11ToFav]);
      if (ratios.length < 3) continue;

      let sumErr = 0;
      let ok = true;
      for (const [a, b] of ratios) {
        const d = Math.abs(a - b) / Math.max(a, b);
        if (d > 0.12) {
          ok = false;
          break;
        }
        sumErr += d;
      }
      if (!ok) continue;
      const meanErr = sumErr / ratios.length;
      if (meanErr <= 0.065) {
        shapeMatches.push({ p, err: meanErr, sameTier: !isBang || isBangCupTier(p.raw) === targetCup });
      }
    }
    shapeMatches.sort((a, b) => a.err - b.err);
    const tierShape = isBang ? shapeMatches.filter((x) => x.sameTier).slice(0, 10) : [];
    const topShape = tierShape.length >= 4 ? tierShape : shapeMatches.slice(0, 10);
    if (topShape.length >= 4) {
      shape = { list: topShape.map((x) => ({ p: x.p, mirrored: false, weight: 1 })) };
    }
  }

  // 5. Context Twins (League / Round Stage / Polarity + Odds)
  let context: SharedTttPools["context"] = null;
  {
    const sameLeague = target.leagueId
      ? withDist.filter((x) => x.p.raw.leagueId === target.leagueId && x.dist <= 0.13)
      : [];
    const sameTierList = isBang ? withDist.filter((x) => x.sameTier && x.dist <= 0.115) : [];
    const sameStage = targetStage
      ? withDist.filter((x) => x.p.stage === targetStage && x.dist <= 0.12)
      : [];
    const samePolarity = withDist.filter((x) => {
      if (x.dist > 0.11 || !x.p.raw.odds1X2 || !target.odds1X2) return false;
      const tFavHome = target.odds1X2.home <= target.odds1X2.away;
      const cFavHome = x.p.raw.odds1X2.home <= x.p.raw.odds1X2.away;
      return tFavHome === cFavHome;
    });

    const chosen =
      sameLeague.length >= 3
        ? { list: sameLeague.slice(0, 8), label: "Same league + odds" }
        : isBang && sameTierList.length >= 3
          ? { list: sameTierList.slice(0, 8), label: targetCup ? "Cup tier + odds" : "League tier + odds" }
          : sameStage.length >= 3
            ? { list: sameStage.slice(0, 8), label: `${targetStage} MD stage + odds` }
            : samePolarity.length >= 4
              ? { list: samePolarity.slice(0, 8), label: "Same fav polarity + odds" }
              : null;
    if (chosen) {
      context = {
        list: chosen.list.map((x) => ({ p: x.p, mirrored: false, weight: 1 })),
        label: chosen.label,
      };
    }
  }

  // 6. Value Edge Pool (Top-12 closest overall)
  let edge: SharedTttPools["edge"] = null;
  {
    const edgeTwins = withDist.filter((x) => x.dist <= 0.13).slice(0, 12);
    if (edgeTwins.length >= 4) {
      edge = { list: edgeTwins.map((x) => ({ p: x.p, mirrored: false, weight: 1 })) };
    }
  }

  return { mirrored, knn90, fair, shape, context, edge };
}

function formatEntriesForPick(list: TttPoolEntry[]) {
  return list.map((x) => ({
    raw: x.p.raw,
    shortLabel: x.mirrored ? `${x.p.shortLabel} (M)` : x.p.shortLabel,
  }));
}

/**
 * Computes all 6 separate TTT twin-matching methods independently over strictly earlier settled twins.
 */
export function findAllTttTwinPicks(
  target: FullOddsComparableTarget,
  pool: PreparedSettledTwin[],
  poissonModel?: VirtualPoissonModel,
  opts?: TttSearchOptions,
): Partial<Record<TttMethodId, FullOddsTwinPick>> | null {
  if (!target.odds1X2 || pool.length < FULL_ODDS_MIN_TWINS) return null;

  const isBang = opts?.profile === "bangbet";
  const pick1X2 = get1X2Pick(poissonModel)?.code;
  const pick1X2Code: "1" | "2" =
    pick1X2 === "2" || (!pick1X2 && target.odds1X2.away < target.odds1X2.home) ? "2" : "1";

  let validPool =
    typeof target.startTimeMs === "number" && target.startTimeMs > 0
      ? pool.filter(
          (p) => p.raw.id !== target.id && p.raw.startTimeMs < target.startTimeMs!,
        )
      : pool.filter((p) => p.raw.id !== target.id);

  if (validPool.length < FULL_ODDS_MIN_TWINS) {
    validPool = pool.filter((p) => p.raw.id !== target.id);
  }

  if (validPool.length < 1) return null;

  const pools = computeSharedTttPools(target, validPool, isBang);
  const result: Partial<Record<TttMethodId, FullOddsTwinPick>> = {};

  // ── 1. Mirrored Twins (Direct + H/A Flipped, 100%) ──────────────────────
  if (pools.mirrored) {
    const { list, directCount, mirroredCount } = pools.mirrored;
    const hitMarkets = BEST_INCLUDED_MARKETS.filter((mId) =>
      list.every(({ p, mirrored }) =>
        didMarketHitOnTwin(p.raw, mId, pick1X2Code, mirrored),
      ),
    );
    const filteredHits = isBang
      ? hitMarkets.filter((m) => !isBangTttTrap(target, m, pick1X2Code))
      : hitMarkets;
    if (filteredHits.length > 0) {
      const sorted = isBang
        ? sortBangTttCandidates(filteredHits, target, pick1X2Code, poissonModel)
        : sortBestMarketCandidates(filteredHits, poissonModel);
      if (!isBang || bangTttMarketScore(target, sorted[0], pick1X2Code, 100, poissonModel) > -0.04) {
        result.mirrored = buildPickFromMatches(
          sorted[0],
          sorted.slice(1),
          formatEntriesForPick(list),
          pick1X2Code,
          list.length,
          100,
          {
            methodNote:
              mirroredCount > 0
                ? `${directCount} direct + ${mirroredCount} flipped`
                : isBang
                  ? `${directCount} same-tier direct`
                  : `${directCount} direct`,
          },
        );
      }
    }
  }

  // ── 2. Closest-Neighbor Similarity (Top-8 Weighted >=90%) ───────────────
  if (pools.knn90) {
    const { list, avgDistPct } = pools.knn90;
    const totalW = list.reduce((s, x) => s + x.weight, 0);
    const candidates: Array<{
      mId: PreMatchPatternId;
      hits: number;
      weightedPct: number;
      rawPct: number;
      evScore: number;
    }> = [];
    for (const mId of BEST_INCLUDED_MARKETS) {
      if (isBang && isBangTttTrap(target, mId, pick1X2Code)) continue;
      let hits = 0;
      let hitW = 0;
      for (const x of list) {
        if (didMarketHitOnTwin(x.p.raw, mId, pick1X2Code, false)) {
          hits += 1;
          hitW += x.weight;
        }
      }
      const rawPct = (hits / list.length) * 100;
      const weightedPct = (hitW / totalW) * 100;
      const minW = isBang && mId === "1x2" ? 85 : 90;
      const minR = isBang && mId === "1x2" ? 83 : 85;
      if (weightedPct >= minW && rawPct >= minR) {
        const evScore = isBang
          ? bangTttMarketScore(target, mId, pick1X2Code, weightedPct, poissonModel)
          : weightedPct;
        if (!isBang || evScore > -0.04) {
          candidates.push({ mId, hits, weightedPct, rawPct, evScore });
        }
      }
    }
    if (candidates.length > 0) {
      if (isBang) {
        candidates.sort((a, b) => b.evScore - a.evScore || b.weightedPct - a.weightedPct);
      } else {
        candidates.sort(
          (a, b) =>
            b.weightedPct - a.weightedPct ||
            b.rawPct - a.rawPct ||
            (getMarketWinProbPct(poissonModel, b.mId) ?? 0) -
              (getMarketWinProbPct(poissonModel, a.mId) ?? 0),
        );
      }
      const top = candidates[0];
      result.knn90 = buildPickFromMatches(
        top.mId,
        candidates.slice(1).map((c) => c.mId),
        list.map((x) => x.p),
        pick1X2Code,
        top.hits,
        top.weightedPct,
        {
          methodNote: `${round1(avgDistPct)}% avg match · ${top.hits}/${list.length} raw`,
        },
      );
    }
  }

  // ── 3. Margin-Free Fair Odds Matching (100%) ────────────────────────────
  if (pools.fair) {
    const { list } = pools.fair;
    const hitMarkets = BEST_INCLUDED_MARKETS.filter((mId) =>
      list.every(({ p }) => didMarketHitOnTwin(p.raw, mId, pick1X2Code, false)),
    );
    const filteredHits = isBang
      ? hitMarkets.filter((m) => !isBangTttTrap(target, m, pick1X2Code))
      : hitMarkets;
    if (filteredHits.length > 0) {
      const sorted = isBang
        ? sortBangTttCandidates(filteredHits, target, pick1X2Code, poissonModel)
        : sortBestMarketCandidates(filteredHits, poissonModel);
      if (!isBang || bangTttMarketScore(target, sorted[0], pick1X2Code, 100, poissonModel) > -0.05) {
        result.fair = buildPickFromMatches(
          sorted[0],
          sorted.slice(1),
          list.map((x) => x.p),
          pick1X2Code,
          list.length,
          100,
          { methodNote: "Overround stripped" },
        );
      }
    }
  }

  // ── 4. Market Shape / Cross-Market Ratio Twins (>=90%) ──────────────────
  if (pools.shape) {
    const { list } = pools.shape;
    const candidates: Array<{ mId: PreMatchPatternId; hits: number; pct: number; evScore: number }> = [];
    for (const mId of BEST_INCLUDED_MARKETS) {
      if (isBang && isBangTttTrap(target, mId, pick1X2Code)) continue;
      let hits = 0;
      for (const x of list) {
        if (didMarketHitOnTwin(x.p.raw, mId, pick1X2Code, false)) hits += 1;
      }
      const pct = (hits / list.length) * 100;
      const minNeed = isBang && mId === "1x2" ? 85 : 90;
      if (pct >= minNeed) {
        const evScore = isBang
          ? bangTttMarketScore(target, mId, pick1X2Code, pct, poissonModel)
          : pct;
        if (!isBang || evScore > -0.04) {
          candidates.push({ mId, hits, pct, evScore });
        }
      }
    }
    if (candidates.length > 0) {
      if (isBang) {
        candidates.sort((a, b) => b.evScore - a.evScore || b.pct - a.pct);
      } else {
        candidates.sort(
          (a, b) =>
            b.pct - a.pct ||
            (getMarketWinProbPct(poissonModel, b.mId) ?? 0) -
              (getMarketWinProbPct(poissonModel, a.mId) ?? 0),
        );
      }
      const best = candidates[0];
      result.shape = buildPickFromMatches(
        best.mId,
        candidates.slice(1).map((c) => c.mId),
        list.map((x) => x.p),
        pick1X2Code,
        best.hits,
        best.pct,
        { methodNote: "Cross-market ratio match" },
      );
    }
  }

  // ── 5. Context Twins (League / Round Stage + Odds, >=90%) ───────────────
  if (pools.context) {
    const { list, label } = pools.context;
    const candidates: Array<{ mId: PreMatchPatternId; hits: number; pct: number; evScore: number }> = [];
    for (const mId of BEST_INCLUDED_MARKETS) {
      if (isBang && isBangTttTrap(target, mId, pick1X2Code)) continue;
      let hits = 0;
      for (const x of list) {
        if (didMarketHitOnTwin(x.p.raw, mId, pick1X2Code, false)) hits += 1;
      }
      const pct = (hits / list.length) * 100;
      const minNeed = isBang && mId === "1x2" ? 85 : isBang ? 87.5 : 90;
      if (pct >= minNeed) {
        const evScore = isBang
          ? bangTttMarketScore(target, mId, pick1X2Code, pct, poissonModel)
          : pct;
        if (!isBang || evScore > -0.03) {
          candidates.push({ mId, hits, pct, evScore });
        }
      }
    }
    if (candidates.length > 0) {
      if (isBang) {
        candidates.sort((a, b) => b.evScore - a.evScore || b.pct - a.pct);
      } else {
        candidates.sort(
          (a, b) =>
            b.pct - a.pct ||
            (getMarketWinProbPct(poissonModel, b.mId) ?? 0) -
              (getMarketWinProbPct(poissonModel, a.mId) ?? 0),
        );
      }
      const best = candidates[0];
      result.context = buildPickFromMatches(
        best.mId,
        candidates.slice(1).map((c) => c.mId),
        list.map((x) => x.p),
        pick1X2Code,
        best.hits,
        best.pct,
        { methodNote: label },
      );
    }
  }

  // ── 6. Value Edge Hunter (Totals/1X2/BTTS/DC12 vs Implied %) ──────────
  if (pools.edge) {
    const { list } = pools.edge;
    const edgeUniverse: PreMatchPatternId[] = isBang
      ? ["1x2", "btts", "over35", "dc12"]
      : EDGE_VALUE_MARKETS;
    const edges: Array<{
      mId: PreMatchPatternId;
      hits: number;
      hitPct: number;
      impliedPct: number;
      edgePct: number;
      odd: number;
    }> = [];

    for (const mId of edgeUniverse) {
      if (isBang && isBangTttTrap(target, mId, pick1X2Code)) continue;
      const odd = isBang
        ? getTargetMarketOddWith1X2(target, mId, pick1X2Code)
        : getTargetMarketOdd(target, mId);
      const minOdd = isBang && mId === "dc12" ? 1.24 : 1.75;
      if (!odd || odd < minOdd) continue;
      const impliedPct = (1 / odd) * 100;
      let hits = 0;
      for (const x of list) {
        if (didMarketHitOnTwin(x.p.raw, mId, pick1X2Code, false)) hits += 1;
      }
      const hitPct = (hits / list.length) * 100;
      const edgePct = hitPct - impliedPct;
      const minEdgeReq = isBang && mId === "dc12" ? 9 : 14;
      const minHitReq = isBang && mId === "dc12" ? 80 : 50;
      if (hitPct >= minHitReq && edgePct >= minEdgeReq) {
        edges.push({ mId, hits, hitPct, impliedPct, edgePct, odd });
      }
    }

    if (edges.length > 0) {
      edges.sort(
        (a, b) =>
          b.edgePct * (b.hitPct / 100) - a.edgePct * (a.hitPct / 100) ||
          b.hitPct - a.hitPct,
      );
      const top = edges[0];
      result.edge = buildPickFromMatches(
        top.mId,
        edges.slice(1, 4).map((e) => e.mId),
        list.map((x) => x.p),
        pick1X2Code,
        top.hits,
        top.hitPct,
        {
          edgePct: top.edgePct,
          impliedPct: top.impliedPct,
          methodNote: `@${top.odd.toFixed(2)} (${round1(top.impliedPct)}% imp vs ${round1(top.hitPct)}% twins)`,
        },
      );
    }
  }

  const marketMethodCounts = new Map<PreMatchPatternId, number>();
  for (const methodKey of Object.keys(result) as TttMethodId[]) {
    const pick = result[methodKey];
    if (pick) {
      marketMethodCounts.set(pick.marketId, (marketMethodCounts.get(pick.marketId) ?? 0) + 1);
    }
  }

  for (const methodKey of Object.keys(result) as TttMethodId[]) {
    const pick = result[methodKey];
    if (pick) {
      pick.confluenceCount = marketMethodCounts.get(pick.marketId) ?? 1;
    }
  }

  return Object.keys(result).length > 0 ? result : null;
}

