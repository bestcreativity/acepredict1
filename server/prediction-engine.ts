export interface TeamSide {
  id: string;
  name: string;
  shortName: string;
  abbr: string;
  logo: string;
  color: string;
  score: string;
  form: string;
  record: string;
  ppg: number;
  formIndex: number;
}

export interface MarketOdds {
  provider: string;
  homeDecimal: number | null;
  drawDecimal: number | null;
  awayDecimal: number | null;
  overLine: number | null;
  overDecimal: number | null;
  underDecimal: number | null;
  spreadLine: number | null;
  spreadHomeDecimal: number | null;
  spreadAwayDecimal: number | null;
  impliedHomePct: number | null;
  impliedDrawPct: number | null;
  impliedAwayPct: number | null;
  impliedOverPct: number | null;
  details: string;
}

export interface ScorelineProb {
  score: string;
  homeGoals: number;
  awayGoals: number;
  probability: number;
}

export interface MarketAngle {
  market: string;
  selection: string;
  category: "Win & GG" | "Win & Over" | "HT/FT" | "Correct Score";
  modelProb: number;
  fairOdds: number;
  minProfitableOdds: number;
  marketOdds: number | null;
  edgePct: number | null;
  kellyPct: number;
  rationale: string;
}

export interface FocusedMarkets {
  winAndGg: MarketAngle;
  winAndOver: MarketAngle;
  htFt: MarketAngle;
  correctScore: MarketAngle;
}

export interface AppliedCalibrationMeta {
  yesterdayDate: string;
  sampleSize: number;
  goalScalePct: number;
  homeShift: number;
  htGoalSharePct: number;
  oddsBracketLabel: string;
  topMarketYesterday: string;
  marketBoostPct: number;
  baselineSelection: string;
  baselineScore: string;
  baselineTotalGoals: number;
  changedFromBaseline: boolean;
  shiftReason: string;
  restNote?: string;
}

export interface PrecisionModel {
  lambdaHome: number;
  lambdaAway: number;
  expectedTotalGoals: number;
  probHome: number;
  probDraw: number;
  probAway: number;
  probOver15: number;
  probOver25: number;
  probUnder25: number;
  probOver35: number;
  probBttsYes: number;
  probHomeOrDraw: number;
  probAwayOrDraw: number;
  probHomeDnb: number;
  probAwayDnb: number;
  topScorelines: ScorelineProb[];
  scoreMatrix: number[][];
  bestPick: MarketAngle;
  focusedMarkets: FocusedMarkets;
  alternativeAngles: MarketAngle[];
  conviction: "High Conviction" | "Value Edge" | "Measured Lean" | "High Variance";
  precisionIndex: number;
  calibrationMeta?: AppliedCalibrationMeta;
}

export interface DailyMatch {
  id: string;
  date: string;
  statusState: "pre" | "in" | "post";
  statusDetail: string;
  displayClock: string;
  leagueName: string;
  leagueSlug: string;
  leagueTier: "elite" | "continental" | "domestic" | "global";
  venue: string;
  city: string;
  home: TeamSide;
  away: TeamSide;
  odds: MarketOdds | null;
  model: PrecisionModel;
}

export interface MatchFormResult {
  date: string;
  opponent: string;
  atVs: string;
  score: string;
  result: "W" | "D" | "L" | string;
}

export interface StandingsRow {
  rank: number;
  teamId: string;
  teamName: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalDiff: number;
  points: number;
  isFocusTeam: boolean;
}

export interface PlayerLeader {
  teamName: string;
  category: string;
  playerName: string;
  value: string;
}

export interface MatchNewsItem {
  headline: string;
  description: string;
  published: string;
  link: string;
}

export interface MatchSummaryDetails {
  eventId: string;
  homeLastFive: MatchFormResult[];
  awayLastFive: MatchFormResult[];
  standings: StandingsRow[];
  leaders: PlayerLeader[];
  news: MatchNewsItem[];
  oddsMovement: {
    homeOpen: string | null;
    homeClose: string | null;
    drawOpen: string | null;
    drawClose: string | null;
    awayOpen: string | null;
    awayClose: string | null;
    totalLine: string | null;
    overOpen: string | null;
    overClose: string | null;
    spreadLine: string | null;
  } | null;
  calibratedModel?: PrecisionModel;
}

export function americanToDecimal(raw: string | number | undefined | null): number | null {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim().toUpperCase();
  if (!str) return null;
  if (str === "EVEN" || str === "EV" || str === "PK") return 2.0;
  const num = Number(str.replace("+", ""));
  if (!Number.isFinite(num) || num === 0) return null;
  if (num > 0) {
    return round2(1 + num / 100);
  }
  return round2(1 + 100 / Math.abs(num));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function parseRecordMetrics(recordSummary: string): {
  played: number;
  ppg: number;
} {
  const parts = recordSummary.split("-").map((x) => parseInt(x.trim(), 10));
  if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) {
    return { played: 0, ppg: 1.35 };
  }
  const [w, d, l] = parts;
  const played = w + d + l;
  if (played <= 0) return { played: 0, ppg: 1.35 };
  return {
    played,
    ppg: round2((w * 3 + d) / played),
  };
}

export function parseFormIndex(formStr: string): number {
  if (!formStr) return 0.5;
  // ESPN orders form oldest->newest or newest->oldest; weighting linearly gives balanced form signal
  const chars = formStr.toUpperCase().replace(/[^WDL]/g, "").split("");
  if (chars.length === 0) return 0.5;
  let weightedSum = 0;
  let weightTotal = 0;
  chars.forEach((ch, idx) => {
    const weight = 1 + idx * 0.2;
    const score = ch === "W" ? 1 : ch === "D" ? 0.42 : 0;
    weightedSum += score * weight;
    weightTotal += weight;
  });
  return round2(weightedSum / weightTotal);
}

function factorial(n: number): number {
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}

function poissonPmf(k: number, lambda: number): number {
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
}

function dixonColesTau(h: number, a: number, lh: number, la: number, rho: number): number {
  if (h === 0 && a === 0) return 1 - lh * la * rho;
  if (h === 1 && a === 0) return 1 + la * rho;
  if (h === 0 && a === 1) return 1 + lh * rho;
  if (h === 1 && a === 1) return 1 - rho;
  return 1;
}

export interface TeamGoalContext {
  homeAvgScored?: number | null;
  homeAvgConceded?: number | null;
  awayAvgScored?: number | null;
  awayAvgConceded?: number | null;
  homeGdPerGame?: number | null;
  awayGdPerGame?: number | null;
}

export type FocusedCategory = "Win & GG" | "Win & Over" | "HT/FT" | "Correct Score";
export type OddsBracketKey = "strongFav" | "moderateFav" | "tightMatch";

export interface CategoryMarketStats {
  category: FocusedCategory;
  settled: number;
  wins: number;
  hitRatePct: number;
  expectedRatePct: number;
  simulatedRoiPct: number;
  weightMultiplier: number;
}

export interface TierCalibrationBias {
  settledCount: number;
  goalScaleFactor: number;
  homeMarginShift: number;
  rhoShift: number;
}

export interface OddsBracketBias {
  bracket: OddsBracketKey;
  label: string;
  settledCount: number;
  favGoalScale: number;
  favMarginShift: number;
}

export interface TeamYesterdaySignal {
  teamId: string;
  teamName: string;
  playedYesterday: boolean;
  yesterdayScore: string;
  goalResidual: number;
  fatigueFactor: number;
}

export interface YesterdayLossLessons {
  totalLosses: number;
  drawMisses: number;
  sideUpsets: number;
  goalLineMisses: number;
  drawRatePct: number;
  winOver15HitPct: number;
  winOver25HitPct: number;
  lowSepHitPct: number;
  highSepHitPct: number;
  over25Underperformed: boolean;
  highDrawEnvironment: boolean;
  recalibratedHitRatePct: number;
  topLessons: string[];
}

export interface MatchCalibrationInput {
  yesterdayDate: string;
  settledMatches: number;
  tierBias: TierCalibrationBias;
  bracketBias?: OddsBracketBias | null;
  htGoalShare: number;
  bttsGoalLift: number;
  leagueGoalScale?: number | null;
  teamFatigueHome?: TeamYesterdaySignal | null;
  teamFatigueAway?: TeamYesterdaySignal | null;
  categoryStats: Record<FocusedCategory, CategoryMarketStats>;
  lossLessons?: YesterdayLossLessons | null;
}

export function buildPrecisionModel(
  homeFormIndex: number,
  awayFormIndex: number,
  homePpg: number,
  awayPpg: number,
  odds: MarketOdds | null,
  goalContext?: TeamGoalContext | null,
  calibration?: MatchCalibrationInput | null,
): PrecisionModel {
  // 1. Structural strength differential from season PPG (0..3 -> centered ~1.35) & 5-match form (0..1)
  const gdEdgeHome = goalContext?.homeGdPerGame != null ? clamp(goalContext.homeGdPerGame * 0.22, -0.35, 0.35) : 0;
  const gdEdgeAway = goalContext?.awayGdPerGame != null ? clamp(goalContext.awayGdPerGame * 0.22, -0.35, 0.35) : 0;

  const homeStrength = (homePpg - 1.35) * 0.4 + (homeFormIndex - 0.5) * 0.46 + gdEdgeHome;
  const awayStrength = (awayPpg - 1.35) * 0.4 + (awayFormIndex - 0.5) * 0.46 + gdEdgeAway;

  // Baseline structural expected goals with home pitch advantage
  let structuralHome = clamp(1.42 + homeStrength - awayStrength * 0.36, 0.42, 3.35);
  let structuralAway = clamp(1.10 + awayStrength - homeStrength * 0.36, 0.32, 3.05);

  // 2. Real recent 5-match attack vs opponent defense matchup when available
  const hasGoalContext =
    goalContext &&
    goalContext.homeAvgScored != null &&
    goalContext.homeAvgConceded != null &&
    goalContext.awayAvgScored != null &&
    goalContext.awayAvgConceded != null;

  if (hasGoalContext) {
    const matchupHome = clamp(
      ((goalContext.homeAvgScored as number) * 0.55 +
        (goalContext.awayAvgConceded as number) * 0.45) *
        1.07,
      0.45,
      3.45,
    );
    const matchupAway = clamp(
      ((goalContext.awayAvgScored as number) * 0.55 +
        (goalContext.homeAvgConceded as number) * 0.45) *
        0.93,
      0.35,
      3.15,
    );
    structuralHome = clamp(matchupHome * 0.68 + structuralHome * 0.32, 0.42, 3.45);
    structuralAway = clamp(matchupAway * 0.68 + structuralAway * 0.32, 0.32, 3.15);
  }

  let lambdaHome = structuralHome;
  let lambdaAway = structuralAway;

  // 3. Calibrate against live sportsbook total, Asian handicap spread, and 1X2 implied odds
  if (odds && odds.impliedHomePct && odds.impliedAwayPct && odds.impliedDrawPct) {
    const marketHomeShare = clamp(odds.impliedHomePct / 100, 0.04, 0.92);
    const marketAwayShare = clamp(odds.impliedAwayPct / 100, 0.04, 0.92);

    const marketTotal =
      odds.overLine && odds.impliedOverPct
        ? clamp(odds.overLine + ((odds.impliedOverPct - 50) / 100) * 1.35, 1.75, 4.05)
        : clamp(structuralHome + structuralAway, 2.05, 3.3);

    // Log-odds win ratio maps accurately to expected goal difference
    const logRatioMargin = clamp(Math.log(marketHomeShare / marketAwayShare) * 0.72, -2.2, 2.2);
    let expectedMargin = logRatioMargin;

    if (odds.spreadLine != null && Number.isFinite(odds.spreadLine)) {
      const juiceShift =
        odds.spreadHomeDecimal && odds.spreadAwayDecimal
          ? (1 / odds.spreadHomeDecimal - 1 / odds.spreadAwayDecimal) * 0.42
          : 0;
      const spreadMargin = clamp(-odds.spreadLine + juiceShift, -2.5, 2.5);
      expectedMargin = spreadMargin * 0.58 + logRatioMargin * 0.42;
    }

    const marketLambdaHome = clamp((marketTotal + expectedMargin) / 2, 0.35, 3.55);
    const marketLambdaAway = clamp((marketTotal - expectedMargin) / 2, 0.28, 3.25);

    // Guard against uncalibrated mixed-competition PPG/form inverting sharp sportsbook favorites
    const rawStructTotal = structuralHome + structuralAway;
    const rawStructMargin = structuralHome - structuralAway;
    const guardedMargin = expectedMargin + clamp(rawStructMargin - expectedMargin, -0.36, 0.36);
    const guardedStructHome = clamp((rawStructTotal + guardedMargin) / 2, 0.4, 3.45);
    const guardedStructAway = clamp((rawStructTotal - guardedMargin) / 2, 0.3, 3.15);

    // Sharp sportsbook odds lead pricing; 5-match goal context fine-tunes tempo & residual edge
    const marketWeight = hasGoalContext ? 0.72 : 0.80;
    lambdaHome = clamp(
      marketLambdaHome * marketWeight + guardedStructHome * (1 - marketWeight),
      0.38,
      3.55,
    );
    lambdaAway = clamp(
      marketLambdaAway * marketWeight + guardedStructAway * (1 - marketWeight),
      0.30,
      3.25,
    );
  }

  // 4. Apply yesterday's empirical calibration & loss-prevention corrections
  let appliedGoalScale = 1;
  let appliedHomeShift = 0;
  let appliedRhoShift = 0;
  let appliedHtShare = 0.44;
  let restNote: string | undefined;

  if (calibration && calibration.settledMatches >= 4) {
    const bracketScale = calibration.bracketBias?.favGoalScale ?? 1;
    const bracketMargin = calibration.bracketBias?.favMarginShift ?? 0;

    // Dampen extreme single-day goal scaling surges (> +12%) to avoid forcing fragile Over 2.5 calls
    const rawCombinedScale =
      calibration.tierBias.goalScaleFactor * (calibration.leagueGoalScale ?? 1) * bracketScale;
    appliedGoalScale = clamp(1 + (rawCombinedScale - 1) * 0.78, 0.88, 1.15);

    // Apply bracket favorite margin strictly in the favorite's direction (never boost underdog away -> home!)
    const preCalHomeFav = lambdaHome >= lambdaAway;
    const favSignedMargin = preCalHomeFav ? bracketMargin : -bracketMargin;
    appliedHomeShift = clamp(
      calibration.tierBias.homeMarginShift + favSignedMargin * 0.75,
      -0.14,
      0.14,
    );

    const drawSpikeShift = calibration.lossLessons?.highDrawEnvironment ? -0.014 : 0;
    appliedRhoShift = clamp(calibration.tierBias.rhoShift + drawSpikeShift, -0.038, 0.025);
    appliedHtShare = clamp(calibration.htGoalShare || 0.44, 0.37, 0.52);

    lambdaHome = lambdaHome * appliedGoalScale + appliedHomeShift * 0.5;
    lambdaAway = lambdaAway * appliedGoalScale - appliedHomeShift * 0.5;

    // Yesterday BTTS surge boosts both-sides scoring floor modestly
    if (calibration.bttsGoalLift > 0) {
      lambdaHome += calibration.bttsGoalLift * 0.35;
      lambdaAway += calibration.bttsGoalLift * 0.65;
    }

    if (calibration.teamFatigueHome?.playedYesterday) {
      const residualNudge = clamp(calibration.teamFatigueHome.goalResidual * 0.05, -0.08, 0.08);
      lambdaHome = lambdaHome * calibration.teamFatigueHome.fatigueFactor + residualNudge;
      restNote = `${calibration.teamFatigueHome.teamName} played yesterday (fatigue adj)`;
    }
    if (calibration.teamFatigueAway?.playedYesterday) {
      const residualNudge = clamp(calibration.teamFatigueAway.goalResidual * 0.05, -0.08, 0.08);
      lambdaAway = lambdaAway * calibration.teamFatigueAway.fatigueFactor + residualNudge;
      restNote = restNote
        ? "Both sides played yesterday (fatigue adj)"
        : `${calibration.teamFatigueAway.teamName} played yesterday (fatigue adj)`;
    }
  }

  lambdaHome = round2(clamp(lambdaHome, 0.35, 3.85));
  lambdaAway = round2(clamp(lambdaAway, 0.28, 3.55));

  // Build 7x7 adaptive Dixon-Coles adjusted Poisson scoreline matrix
  const combinedLambda = lambdaHome + lambdaAway;
  const baseRho = combinedLambda <= 2.35 ? -0.04 : combinedLambda >= 3.0 ? -0.02 : -0.03;
  const rho = clamp(baseRho + appliedRhoShift, -0.065, 0.01);
  const fullGrid: number[][] = [];
  let gridSum = 0;

  for (let h = 0; h <= 6; h++) {
    const row: number[] = [];
    for (let a = 0; a <= 6; a++) {
      const base = poissonPmf(h, lambdaHome) * poissonPmf(a, lambdaAway);
      const tau = Math.max(0.1, dixonColesTau(h, a, lambdaHome, lambdaAway, rho));
      const p = base * tau;
      row.push(p);
      gridSum += p;
    }
    fullGrid.push(row);
  }

  let pHome = 0;
  let pDraw = 0;
  let pAway = 0;
  let pOver15 = 0;
  let pOver25 = 0;
  let pOver35 = 0;
  let pBtts = 0;

  const scorelines: ScorelineProb[] = [];
  const matrix5x5: number[][] = Array.from({ length: 5 }, () => Array(5).fill(0));

  for (let h = 0; h <= 6; h++) {
    for (let a = 0; a <= 6; a++) {
      const p = fullGrid[h][a] / gridSum;
      if (h > a) pHome += p;
      else if (h === a) pDraw += p;
      else pAway += p;

      const total = h + a;
      if (total >= 2) pOver15 += p;
      if (total >= 3) pOver25 += p;
      if (total >= 4) pOver35 += p;
      if (h >= 1 && a >= 1) pBtts += p;

      if (h <= 4 && a <= 4) {
        matrix5x5[h][a] = round1(p * 100);
        scorelines.push({
          score: `${h}-${a}`,
          homeGoals: h,
          awayGoals: a,
          probability: round1(p * 100),
        });
      }
    }
  }

  scorelines.sort((x, y) => y.probability - x.probability);

  const probHome = round1(pHome * 100);
  const probDraw = round1(pDraw * 100);
  const probAway = round1(Math.max(1, 100 - probHome - probDraw));
  const probOver15 = round1(pOver15 * 100);
  const probOver25 = round1(pOver25 * 100);
  const probUnder25 = round1(100 - probOver25);
  const probOver35 = round1(pOver35 * 100);
  const probBttsYes = round1(pBtts * 100);
  const probHomeOrDraw = round1(probHome + probDraw);
  const probAwayOrDraw = round1(probAway + probDraw);
  const probHomeDnb = round1((pHome / Math.max(0.01, pHome + pAway)) * 100);
  const probAwayDnb = round1((pAway / Math.max(0.01, pHome + pAway)) * 100);

  const rawCandidates: Array<Omit<MarketAngle, "minProfitableOdds" | "kellyPct">> = [];

  const homeEdge =
    odds?.impliedHomePct != null ? round1(probHome - odds.impliedHomePct) : null;
  const drawEdge =
    odds?.impliedDrawPct != null ? round1(probDraw - odds.impliedDrawPct) : null;
  const awayEdge =
    odds?.impliedAwayPct != null ? round1(probAway - odds.impliedAwayPct) : null;
  const over25Edge =
    odds?.overLine === 2.5 && odds?.impliedOverPct != null
      ? round1(probOver25 - odds.impliedOverPct)
      : null;
  const under25Edge =
    odds?.overLine === 2.5 && odds?.impliedOverPct != null
      ? round1(probUnder25 - (100 - odds.impliedOverPct))
      : null;

  const toAngle = (
    c: Omit<MarketAngle, "minProfitableOdds" | "kellyPct">,
  ): MarketAngle => {
    const minProfitableOdds = round2(c.fairOdds * 1.03);
    const effectiveOdds = c.marketOdds ?? minProfitableOdds;
    const p = clamp(c.modelProb / 100, 0.03, 0.95);
    const b = Math.max(0.15, effectiveOdds - 1);
    const fullKelly = ((b * p - (1 - p)) / b) * 100;
    const kellyPct =
      c.edgePct != null && c.edgePct > 0
        ? round2(clamp(fullKelly * 0.5, 0.75, 5.0))
        : round2(clamp(c.modelProb * 0.055, 0.5, 3.0));
    return {
      ...c,
      minProfitableOdds,
      kellyPct,
    };
  };

  // 1. WIN & GG (Home Win & Both Teams to Score / Away Win & Both Teams to Score)
  const homeWinGgProb = round1(
    clamp(
      scorelines
        .filter((s) => s.homeGoals > s.awayGoals && s.awayGoals >= 1)
        .reduce((acc, s) => acc + s.probability, 0),
      3,
      65,
    ),
  );
  const awayWinGgProb = round1(
    clamp(
      scorelines
        .filter((s) => s.awayGoals > s.homeGoals && s.homeGoals >= 1)
        .reduce((acc, s) => acc + s.probability, 0),
      3,
      65,
    ),
  );

  const homeWinGgAngle = toAngle({
    market: "Win & GG",
    selection: "Home Win & GG",
    category: "Win & GG",
    modelProb: homeWinGgProb,
    fairOdds: round2(100 / homeWinGgProb),
    marketOdds: null,
    edgePct: homeEdge != null ? round1(homeEdge + (probBttsYes - 50) * 0.14) : null,
    rationale: `Home team wins while both sides find the net (${lambdaHome.toFixed(2)} vs ${lambdaAway.toFixed(2)} exp. goals, ${probBttsYes}% BTTS rate).`,
  });

  const awayWinGgAngle = toAngle({
    market: "Win & GG",
    selection: "Away Win & GG",
    category: "Win & GG",
    modelProb: awayWinGgProb,
    fairOdds: round2(100 / awayWinGgProb),
    marketOdds: null,
    edgePct: awayEdge != null ? round1(awayEdge + (probBttsYes - 50) * 0.14) : null,
    rationale: `Visiting side claims all 3 points in an open match where the home side also scores.`,
  });

  const bestWinAndGg =
    homeWinGgProb >= awayWinGgProb ? homeWinGgAngle : awayWinGgAngle;

  // 2. WIN & OVER (Win & Over 1.5 / Win & Over 2.5)
  const homeWinOver15Prob = round1(
    clamp(
      scorelines
        .filter((s) => s.homeGoals > s.awayGoals && s.homeGoals + s.awayGoals >= 2)
        .reduce((acc, s) => acc + s.probability, 0),
      4,
      82,
    ),
  );
  const homeWinOver25Prob = round1(
    clamp(
      scorelines
        .filter((s) => s.homeGoals > s.awayGoals && s.homeGoals + s.awayGoals >= 3)
        .reduce((acc, s) => acc + s.probability, 0),
      3,
      75,
    ),
  );
  const awayWinOver15Prob = round1(
    clamp(
      scorelines
        .filter((s) => s.awayGoals > s.homeGoals && s.homeGoals + s.awayGoals >= 2)
        .reduce((acc, s) => acc + s.probability, 0),
      4,
      82,
    ),
  );
  const awayWinOver25Prob = round1(
    clamp(
      scorelines
        .filter((s) => s.awayGoals > s.homeGoals && s.homeGoals + s.awayGoals >= 3)
        .reduce((acc, s) => acc + s.probability, 0),
      3,
      75,
    ),
  );

  const homeWinOver15Angle = toAngle({
    market: "Win & Over",
    selection: "Home Win & Over 1.5",
    category: "Win & Over",
    modelProb: homeWinOver15Prob,
    fairOdds: round2(100 / homeWinOver15Prob),
    marketOdds: null,
    edgePct: homeEdge != null ? round1(homeEdge + 1.4) : null,
    rationale: `Home victory with at least 2 total goals (${lambdaHome.toFixed(2)} home exp. goals), eliminating slow 1-0 risk at higher payout.`,
  });

  const homeWinOver25Angle = toAngle({
    market: "Win & Over",
    selection: "Home Win & Over 2.5",
    category: "Win & Over",
    modelProb: homeWinOver25Prob,
    fairOdds: round2(100 / homeWinOver25Prob),
    marketOdds: null,
    edgePct:
      homeEdge != null && over25Edge != null
        ? round1(homeEdge * 0.7 + over25Edge * 0.5)
        : homeEdge != null
          ? round1(homeEdge + 1.1)
          : null,
    rationale: `Home wins an attack-minded contest producing 3+ total goals (${round2(lambdaHome + lambdaAway)} combined exp. goals).`,
  });

  const awayWinOver15Angle = toAngle({
    market: "Win & Over",
    selection: "Away Win & Over 1.5",
    category: "Win & Over",
    modelProb: awayWinOver15Prob,
    fairOdds: round2(100 / awayWinOver15Prob),
    marketOdds: null,
    edgePct: awayEdge != null ? round1(awayEdge + 1.4) : null,
    rationale: `Stronger visiting attack wins a match with 2 or more total goals.`,
  });

  const awayWinOver25Angle = toAngle({
    market: "Win & Over",
    selection: "Away Win & Over 2.5",
    category: "Win & Over",
    modelProb: awayWinOver25Prob,
    fairOdds: round2(100 / awayWinOver25Prob),
    marketOdds: null,
    edgePct:
      awayEdge != null && over25Edge != null
        ? round1(awayEdge * 0.7 + over25Edge * 0.5)
        : awayEdge != null
          ? round1(awayEdge + 1.1)
          : null,
    rationale: `Visiting side dominates an open matchup yielding 3+ goals.`,
  });

  const over25Underperformed = calibration?.lossLessons?.over25Underperformed ?? false;
  const minOver25Prob = over25Underperformed ? 41 : 33;
  const winAndOverPool = [
    homeWinOver15Angle,
    ...(homeWinOver25Prob >= minOver25Prob ? [homeWinOver25Angle] : []),
    awayWinOver15Angle,
    ...(awayWinOver25Prob >= minOver25Prob ? [awayWinOver25Angle] : []),
  ].sort((a, b) => b.modelProb - a.modelProb);

  const bestWinAndOver = winAndOverPool[0];

  // 3. HT/FT (Empirical 1st-half share from yesterday + 2nd-half Poisson goal convolution)
  const secondHalfShare = 1 - appliedHtShare;
  const lh1 = lambdaHome * appliedHtShare;
  const la1 = lambdaAway * appliedHtShare;
  const lh2 = lambdaHome * secondHalfShare;
  const la2 = lambdaAway * secondHalfShare;

  let pHtHomeFtHome = 0;
  let pHtDrawFtHome = 0;
  let pHtAwayFtAway = 0;
  let pHtDrawFtAway = 0;
  let pHtDrawFtDraw = 0;

  for (let h1 = 0; h1 <= 4; h1++) {
    const ph1 = poissonPmf(h1, lh1);
    for (let a1 = 0; a1 <= 4; a1++) {
      const p1 = ph1 * poissonPmf(a1, la1);
      for (let h2 = 0; h2 <= 4; h2++) {
        const ph2 = poissonPmf(h2, lh2);
        for (let a2 = 0; a2 <= 4; a2++) {
          const p = p1 * ph2 * poissonPmf(a2, la2);
          const fh = h1 + h2;
          const fa = a1 + a2;
          if (h1 > a1 && fh > fa) pHtHomeFtHome += p;
          else if (h1 === a1 && fh > fa) pHtDrawFtHome += p;
          else if (a1 > h1 && fa > fh) pHtAwayFtAway += p;
          else if (h1 === a1 && fa > fh) pHtDrawFtAway += p;
          else if (h1 === a1 && fh === fa) pHtDrawFtDraw += p;
        }
      }
    }
  }

  const htFtCandidates: MarketAngle[] = [
    toAngle({
      market: "HT/FT",
      selection: "HT/FT: Home / Home",
      category: "HT/FT",
      modelProb: round1(clamp(pHtHomeFtHome * 100, 4, 72)),
      fairOdds: round2(100 / clamp(pHtHomeFtHome * 100, 4, 72)),
      marketOdds: null,
      edgePct: homeEdge != null ? round1(homeEdge * 0.9) : null,
      rationale: `Home team starts fast before half-time and protects the lead through full-time.`,
    }),
    toAngle({
      market: "HT/FT",
      selection: "HT/FT: Draw / Home",
      category: "HT/FT",
      modelProb: round1(clamp(pHtDrawFtHome * 100, 4, 55)),
      fairOdds: round2(100 / clamp(pHtDrawFtHome * 100, 4, 55)),
      marketOdds: null,
      edgePct: homeEdge != null ? round1(homeEdge * 0.75) : null,
      rationale: `Cautious opening half ends level before home quality breaks through in the second 45.`,
    }),
    toAngle({
      market: "HT/FT",
      selection: "HT/FT: Away / Away",
      category: "HT/FT",
      modelProb: round1(clamp(pHtAwayFtAway * 100, 4, 72)),
      fairOdds: round2(100 / clamp(pHtAwayFtAway * 100, 4, 72)),
      marketOdds: null,
      edgePct: awayEdge != null ? round1(awayEdge * 0.9) : null,
      rationale: `Stronger away side leads at the break and closes out the victory.`,
    }),
    toAngle({
      market: "HT/FT",
      selection: "HT/FT: Draw / Away",
      category: "HT/FT",
      modelProb: round1(clamp(pHtDrawFtAway * 100, 4, 55)),
      fairOdds: round2(100 / clamp(pHtDrawFtAway * 100, 4, 55)),
      marketOdds: null,
      edgePct: awayEdge != null ? round1(awayEdge * 0.75) : null,
      rationale: `Tight first half stays level before the visitors edge ahead after the interval.`,
    }),
    toAngle({
      market: "HT/FT",
      selection: "HT/FT: Draw / Draw",
      category: "HT/FT",
      modelProb: round1(clamp(pHtDrawFtDraw * 100, 4, 50)),
      fairOdds: round2(100 / clamp(pHtDrawFtDraw * 100, 4, 50)),
      marketOdds: null,
      edgePct: drawEdge != null ? round1(drawEdge * 0.8) : null,
      rationale: `Evenly matched low-margin matchup points to a stalemate at both half-time and full-time.`,
    }),
  ].sort((a, b) => b.modelProb - a.modelProb);

  const bestHtFt = htFtCandidates[0];

  // 4. CORRECT SCORE (top Dixon-Coles exact scoreline)
  const topRawScore = scorelines[0] ?? { score: "1-0", homeGoals: 1, awayGoals: 0, probability: 11 };
  const rawCorrectScoreAngle = toAngle({
    market: "Correct Score",
    selection: `Correct Score ${topRawScore.score}`,
    category: "Correct Score",
    modelProb: topRawScore.probability,
    fairOdds: round2(100 / Math.max(4, topRawScore.probability)),
    marketOdds: null,
    edgePct:
      topRawScore.homeGoals > topRawScore.awayGoals && homeEdge != null
        ? round1(homeEdge * 0.6)
        : topRawScore.awayGoals > topRawScore.homeGoals && awayEdge != null
          ? round1(awayEdge * 0.6)
          : drawEdge != null
            ? round1(drawEdge * 0.6)
            : null,
    rationale: `Highest-probability exact scoreline (${topRawScore.probability}%) from our ${lambdaHome.toFixed(2)} vs ${lambdaAway.toFixed(2)} goal projection.`,
  });

  // Evaluate ONLY across the 4 focused markets: Win & GG, Win & Over, HT/FT, Correct Score
  const allFocusedPool: MarketAngle[] = [
    homeWinGgAngle,
    awayWinGgAngle,
    ...winAndOverPool,
    ...htFtCandidates.slice(0, 3),
    rawCorrectScoreAngle,
  ];

  const over25MarketConfirmed =
    (odds?.overLine != null && odds.overLine >= 3.0) ||
    (odds?.overLine === 2.5 && odds.overDecimal != null && odds.overDecimal <= 1.78);
  const scored = allFocusedPool
    .map((c) => {
      const cappedEdge =
        c.edgePct != null
          ? clamp(c.edgePct, -4, c.modelProb >= 35 ? 4.5 : 1.5)
          : 0;
      const edgeBonus = cappedEdge * 1.15;
      const categoryBonus =
        c.category === "Win & Over"
          ? 7.0
          : c.category === "Win & GG"
            ? 4.6
            : c.category === "HT/FT"
              ? 3.8
              : 0.5;
      // Only consider Over 2.5 upgrade over Over 1.5 when total goals are high AND Over 2.5 didn't leak vs Over 1.5 yesterday
      const tempoUpsideBonus =
        c.selection.includes("Over 2.5") &&
        combinedLambda >= 3.1 &&
        c.modelProb >= 40 &&
        (!over25Underperformed || over25MarketConfirmed)
          ? clamp((combinedLambda - 2.95) * 6.5, 0, 3.6)
          : c.selection.includes("Over 2.5") && over25Underperformed && !over25MarketConfirmed
            ? -4.5
            : c.category === "Win & GG" && probBttsYes >= 56
              ? clamp((probBttsYes - 53) * 0.4, 0, 4.5)
              : 0;
      const probScore = c.modelProb * 1.08;
      const yesterdayMult = calibration?.categoryStats?.[c.category]?.weightMultiplier ?? 1;
      // Weight empirical hit reliability heavily for Correct Score so rare lottery hits never hijack safer picks
      const reliabilityScale = c.category === "Correct Score" ? 10 : 28;
      const empiricalFeedbackScore = (yesterdayMult - 1) * reliabilityScale;
      return {
        angle: c,
        score: edgeBonus + probScore + categoryBonus + tempoUpsideBonus + empiricalFeedbackScore,
      };
    })
    .sort((a, b) => b.score - a.score);

  const bestPick = scored[0].angle;
  const alternativeAngles = scored.slice(1, 4).map((x) => x.angle);

  // Strictly align topScorelines with bestPick so Correct Score never contradicts the primary play
  const alignedScorelines = scorelines.filter((s) => {
    const sel = bestPick.selection.toLowerCase();
    const total = s.homeGoals + s.awayGoals;
    if (sel.includes("home win & gg")) return s.homeGoals > s.awayGoals && s.awayGoals >= 1;
    if (sel.includes("away win & gg")) return s.awayGoals > s.homeGoals && s.homeGoals >= 1;
    if (sel.includes("home win & over 2.5")) return s.homeGoals > s.awayGoals && total >= 3;
    if (sel.includes("away win & over 2.5")) return s.awayGoals > s.homeGoals && total >= 3;
    if (sel.includes("home win & over 1.5")) return s.homeGoals > s.awayGoals && total >= 2;
    if (sel.includes("away win & over 1.5")) return s.awayGoals > s.homeGoals && total >= 2;
    if (sel.includes("/ home")) return s.homeGoals > s.awayGoals;
    if (sel.includes("/ away")) return s.awayGoals > s.homeGoals;
    if (sel.includes("/ draw")) return s.homeGoals === s.awayGoals;
    if (sel.startsWith("correct score")) return `correct score ${s.score}` === sel;
    return true;
  });

  const displayTopScorelines =
    alignedScorelines.length > 0 ? alignedScorelines.slice(0, 4) : scorelines.slice(0, 4);

  const alignedTopScore = displayTopScorelines[0] ?? topRawScore;
  const bestCorrectScore = toAngle({
    market: "Correct Score",
    selection: `Correct Score ${alignedTopScore.score}`,
    category: "Correct Score",
    modelProb: alignedTopScore.probability,
    fairOdds: round2(100 / Math.max(4, alignedTopScore.probability)),
    marketOdds: null,
    edgePct: rawCorrectScoreAngle.edgePct,
    rationale: `Exact scoreline aligned with ${bestPick.selection} (${alignedTopScore.probability}% hit rate).`,
  });

  const focusedMarkets: FocusedMarkets = {
    winAndGg: bestWinAndGg,
    winAndOver: bestWinAndOver,
    htFt: bestHtFt,
    correctScore: bestCorrectScore,
  };

  // Precision Index & Conviction (calibrated against yesterday's draw-upset & tight-separation losses)
  const sideSeparation = Math.abs(probHome - probAway);
  const effectivePickEdge = bestPick.edgePct != null ? clamp(bestPick.edgePct, -8, 8) : 0;
  const highDrawEnv = calibration?.lossLessons?.highDrawEnvironment ?? false;
  const drawRiskCutoff = highDrawEnv ? 25.0 : 26.5;
  const tightSepCutoff = highDrawEnv ? 16.0 : 14.0;
  const isTightDrawProne = probDraw >= drawRiskCutoff || sideSeparation < tightSepCutoff;

  let rawPrecision = Math.round(
    clamp(
      bestPick.modelProb * 0.78 +
        Math.max(0, effectivePickEdge) * 1.6 +
        Math.min(10, sideSeparation * 0.22) +
        (probDraw < 22 ? 4 : probDraw >= 26 ? -5 : 0) +
        18,
      42,
      93,
    ),
  );
  if (isTightDrawProne) {
    rawPrecision = Math.min(rawPrecision, 61);
  }
  if (bestPick.edgePct != null && bestPick.edgePct < -1.0) {
    rawPrecision = Math.min(rawPrecision, 63);
  }

  let conviction: PrecisionModel["conviction"] = "Measured Lean";
  if (
    !isTightDrawProne &&
    sideSeparation >= 18 &&
    bestPick.modelProb >= 42 &&
    (bestPick.edgePct == null || bestPick.edgePct >= -0.8) &&
    (rawPrecision >= 72 || (effectivePickEdge >= 3.2 && bestPick.modelProb >= 44))
  ) {
    conviction = "High Conviction";
  } else if (
    !isTightDrawProne &&
    sideSeparation >= 12 &&
    effectivePickEdge >= 1.5 &&
    bestPick.modelProb >= 34
  ) {
    conviction = "Value Edge";
  } else if (rawPrecision < 53 || isTightDrawProne) {
    conviction = "High Variance";
  }

  let calibrationMeta: AppliedCalibrationMeta | undefined;
  if (calibration && calibration.settledMatches >= 4) {
    const baseline = buildPrecisionModel(
      homeFormIndex,
      awayFormIndex,
      homePpg,
      awayPpg,
      odds,
      goalContext,
      null,
    );
    const baselineSelection = baseline.bestPick.selection;
    const baselineScore = baseline.topScorelines[0]?.score ?? "1-0";
    const baselineTotalGoals = baseline.expectedTotalGoals;
    const calScore = displayTopScorelines[0]?.score ?? alignedTopScore.score;
    const calTotalGoals = round2(lambdaHome + lambdaAway);

    const pickChanged = bestPick.selection !== baselineSelection;
    const scoreChanged = calScore !== baselineScore;
    const goalsDelta = round2(calTotalGoals - baselineTotalGoals);
    const changedFromBaseline =
      pickChanged || scoreChanged || Math.abs(goalsDelta) >= 0.15;

    const reasons: string[] = [];
    const scalePct = round1((appliedGoalScale - 1) * 100);
    if (Math.abs(scalePct) >= 2) {
      reasons.push(`Yesterday tempo ${scalePct > 0 ? "+" : ""}${scalePct}%`);
    }
    if (Math.abs(appliedHomeShift) >= 0.04) {
      reasons.push(
        `Home/Away margin ${appliedHomeShift > 0 ? "+" : ""}${appliedHomeShift.toFixed(2)}`,
      );
    }
    if (pickChanged) {
      reasons.push(`upgraded ${baselineSelection} → ${bestPick.selection}`);
    } else if (scoreChanged) {
      reasons.push(`Correct Score ${baselineScore} → ${calScore}`);
    }
    if (restNote) {
      reasons.push(restNote);
    }

    const sortedCats = Object.values(calibration.categoryStats).sort(
      (a, b) => b.weightMultiplier - a.weightMultiplier,
    );
    const bestCat = sortedCats[0];
    const bestCatMult = calibration.categoryStats[bestPick.category]?.weightMultiplier ?? 1;

    calibrationMeta = {
      yesterdayDate: calibration.yesterdayDate,
      sampleSize: calibration.settledMatches,
      goalScalePct: scalePct,
      homeShift: round2(appliedHomeShift),
      htGoalSharePct: round1(appliedHtShare * 100),
      oddsBracketLabel: calibration.bracketBias?.label ?? "All Odds Brackets",
      topMarketYesterday: bestCat
        ? `${bestCat.category} (${bestCat.hitRatePct}% hit, ${bestCat.simulatedRoiPct >= 0 ? "+" : ""}${bestCat.simulatedRoiPct}% ROI)`
        : "Win & Over",
      marketBoostPct: round1((bestCatMult - 1) * 100),
      baselineSelection,
      baselineScore,
      baselineTotalGoals,
      changedFromBaseline,
      shiftReason:
        reasons.length > 0
          ? reasons.join(" · ")
          : "Aligned with yesterday's calibrated goal & market baseline",
      ...(restNote ? { restNote } : {}),
    };
  }

  return {
    lambdaHome,
    lambdaAway,
    expectedTotalGoals: round2(lambdaHome + lambdaAway),
    probHome,
    probDraw,
    probAway,
    probOver15,
    probOver25,
    probUnder25,
    probOver35,
    probBttsYes,
    probHomeOrDraw,
    probAwayOrDraw,
    probHomeDnb,
    probAwayDnb,
    topScorelines: displayTopScorelines,
    scoreMatrix: matrix5x5,
    bestPick,
    focusedMarkets,
    alternativeAngles,
    conviction,
    precisionIndex: rawPrecision,
    ...(calibrationMeta ? { calibrationMeta } : {}),
  };
}
