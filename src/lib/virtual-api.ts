export type HtFtCode =
  | "1/1"
  | "1/X"
  | "1/2"
  | "X/1"
  | "X/X"
  | "X/2"
  | "2/1"
  | "2/X"
  | "2/2";

export interface VirtualSettledMatch {
  id: string;
  seasonId: string;
  roundId: string;
  roundName: string;
  leagueId: string;
  leagueName: string;
  regionName: string;
  homeTeam: string;
  awayTeam: string;
  startTimeIso: string;
  htHome: number;
  htAway: number;
  shHome: number;
  shAway: number;
  ftHome: number;
  ftAway: number;
  htResult: "1" | "X" | "2";
  ftResult: "1" | "X" | "2";
  htFtCode: HtFtCode;
  isComeback: boolean;
  isLeadLost: boolean;
}

export interface VirtualHtFtPrice {
  code: HtFtCode;
  priceId: string;
  odds: number;
  engineProbPct: number;
  blendedProbPct: number;
  leagueHistPct: number;
  edgePct: number;
  fairOdds: number;
}

export interface VirtualStandingRow {
  teamId: string;
  name: string;
  leagueId: string;
  leagueName: string;
  position: number;
  points: number;
  won: number;
  draw: number;
  lost: number;
  scored: number;
  conceded: number;
  form: string[];
}

export interface VirtualUpcomingMatch {
  id: string;
  seasonId: string;
  roundId: string;
  roundName: string;
  seasonName?: string;
  seasonTotalRounds?: number;
  roundStartIso: string;
  roundEndIso: string;
  matchStartIso?: string;
  matchdayUrl?: string;
  leagueId: string;
  leagueName: string;
  regionName: string;
  homeTeam: string;
  awayTeam: string;
  fixture: string;
  odds1X2: {
    home: number;
    draw: number;
    away: number;
    priceIds?: { home: string; draw: string; away: string };
  } | null;
  probs1X2: { home: number; draw: number; away: number } | null;
  doubleChance: {
    dc1X: number;
    dcX2: number;
    dc12: number;
    priceIds?: { dc1X: string; dcX2: string; dc12: string };
  } | null;
  btts: {
    yes: number;
    no: number;
    yesProbPct: number;
    priceIds?: { yes: string; no: string };
  } | null;
  totals: Array<{
    line: string;
    over: number;
    under: number;
    overProbPct: number;
    overPriceId?: string;
    underPriceId?: string;
  }>;
  htFt: VirtualHtFtPrice[];
  topHtFt: VirtualHtFtPrice | null;
  topComeback: VirtualHtFtPrice | null;
  comebackScore: number;
  scoringRating: number;
  leagueComebackPct: number;
  homeAvgGoals: number;
  awayAvgGoals: number;
  homeComebackCount: number;
  awayComebackCount: number;
  homeLeadsLost: number;
  awayLeadsLost: number;
  homeStanding: VirtualStandingRow | null;
  awayStanding: VirtualStandingRow | null;
  recentH2H: VirtualSettledMatch[];
  thesis: string;
  poissonModel?: VirtualPoissonModel;
  preMatchTraits?: VirtualPreMatchTraits;
}

export interface VirtualPreMatchTraits {
  combTot: number;
  combDefLeak: number;
  comb2H: number;
  homeEdge: number;
  h2hAvgGoals: number | null;
  h2hSample: number;
  leagueO35Pct: number;
  leagueComebackPct: number;
  homeMatches: number;
  awayMatches: number;
}

export type PreMatchPatternId =
  | "over25"
  | "over35"
  | "comeback"
  | "draw"
  | "btts"
  | "htft11"
  | "htft22"
  | "under15";

export interface VirtualPreMatchPatternTrait {
  key: string;
  label: string;
  yesAvg: number;
  noAvg: number;
  effectSize: number;
  direction: "higher" | "lower";
}

export interface VirtualPreMatchPattern {
  id: PreMatchPatternId;
  label: string;
  shortLabel: string;
  basePct: number;
  top15Pct: number;
  top10Pct: number;
  lift10Pct: number;
  sampleCount: number;
  totalAnalyzed: number;
  verdict: "strong" | "moderate" | "weak";
  plainSummary: string;
  commonTraits: VirtualPreMatchPatternTrait[];
}

export interface VirtualPoissonModel {
  lambdaHome: number;
  lambdaAway: number;
  lambdaTotal: number;
  p1: number;
  pX: number;
  p2: number;
  p1X: number;
  pX2: number;
  p12: number;
  pOver05?: number;
  pUnder55?: number;
  pOver15: number;
  pUnder15: number;
  pOver25: number;
  pUnder25: number;
  pOver35: number;
  pUnder35: number;
  pBttsYes: number;
  pBttsNo: number;
  homeSample: number;
  awaySample: number;
  topScore: string;
  topScorePct: number;
  htFtProbs: Record<HtFtCode, number>;
  bestHtFtCode: HtFtCode;
  bestHtFtPct: number;
}

export interface VirtualHtFtStatCell {
  code: HtFtCode;
  count: number;
  pct: number;
  fairOdds: number;
  lastSeenRoundsAgo: number | null;
}

export interface VirtualScoreStat {
  score: string;
  count: number;
  pct: number;
}

export interface VirtualLeagueStat {
  leagueId: string;
  leagueName: string;
  regionName: string;
  matches: number;
  avgFtGoals: number;
  avgHtGoals: number;
  avgShGoals: number;
  bttsPct: number;
  over15Pct: number;
  over25Pct: number;
  over35Pct: number;
  comebackCount: number;
  comebackPct: number;
  flip12Count: number;
  flip21Count: number;
  leadLostCount: number;
  leadLostPct: number;
  topHtFt: HtFtCode;
  topHtFtPct: number;
  roundsSince12: number | null;
  roundsSince21: number | null;
  roundsSince1X: number | null;
  roundsSince2X: number | null;
  roundsSince00: number | null;
}

export interface VirtualTeamStat {
  teamKey: string;
  team: string;
  leagueId: string;
  leagueName: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  gf: number;
  ga: number;
  avgGoalsFor: number;
  avgGoalsAgainst: number;
  avgTotalGoals: number;
  bttsPct: number;
  over25Pct: number;
  htLeadPct: number;
  comebacksWon: number;
  leadsLost: number;
  code11Pct: number;
  codeX1Pct: number;
  code22Pct: number;
  standing: VirtualStandingRow | null;
}

export interface VirtualRoundSummary {
  id: string;
  seasonId: string;
  seasonName: string;
  seasonTotalRounds?: number;
  name: string;
  startIso: string;
  endIso: string;
  matchStartIso?: string;
  matchdayUrl?: string;
  hasMarkets: boolean;
  matchCount: number;
}

export interface VirtualMarketHitRate {
  marketKey: VirtualMarketOption;
  label: string;
  code: string;
  group: "1X2 & Double Chance" | "Goals & BTTS" | "HT/FT";
  hits: number;
  total: number;
  hitRatePct: number;
  fairOdds: number;
}

export interface VirtualDecisionPathway {
  key: "wire_to_wire" | "second_half_decider" | "stalemate" | "blown_lead" | "comeback_flip";
  label: string;
  description: string;
  count: number;
  pct: number;
  avgHtGoals: number;
  avgShGoals: number;
  avgFtGoals: number;
}

export interface VirtualHtTransitionRow {
  key: string;
  label: string;
  count: number;
  holdPct: number;
  drawPct: number;
  flipPct: number;
  avgShGoals: number;
}

export interface VirtualMarginStat {
  key: string;
  label: string;
  count: number;
  pct: number;
}

export interface VirtualLeagueDecisionRow {
  leagueId: string;
  leagueName: string;
  regionName: string;
  matches: number;
  wireToWirePct: number;
  secondHalfDeciderPct: number;
  blownLeadPct: number;
  comebackPct: number;
  stalematePct: number;
  oneGoalMarginPct: number;
}

export interface VirtualRoundDecisionRow {
  roundId: string;
  roundName: string;
  startTimeIso: string;
  matches: number;
  wireToWirePct: number;
  secondHalfDeciderPct: number;
  blownLeadCount: number;
  comebackCount: number;
  drawCount: number;
  avgFtGoals: number;
}

export interface VirtualOddsBucketStat {
  key: string;
  label: string;
  picks: number;
  wins: number;
  losses: number;
  actualWinPct: number;
  impliedAvgPct: number;
  deltaPct: number;
}

export interface VirtualFavoriteTrapRow {
  id: string;
  regionName: string;
  leagueName: string;
  roundName: string;
  fixture: string;
  startTimeIso: string;
  marketLabel: string;
  odds: number;
  impliedProbPct: number;
  htScore: string;
  shScore: string;
  ftScore: string;
  htFtCode: HtFtCode;
  pathwayLabel: string;
  summary: string;
}

export interface VirtualOddsRealitySummary {
  trackedOpenMatches: number;
  settledWithOdds: number;
  favWins: number;
  favDraws: number;
  favLosses: number;
  favWinPct: number;
  favExpectedWinPct: number;
  favDeltaPct: number;
  lowOddsSub150Picks: number;
  lowOddsSub150Wins: number;
  lowOddsSub150WinPct: number;
  lowOddsSub150ExpectedPct: number;
  buckets: VirtualOddsBucketStat[];
  recentUpsets: VirtualFavoriteTrapRow[];
}

export interface VirtualRngScorelineRow {
  score: string;
  actualPct: number;
  poissonPct: number;
  deltaPct: number;
  count: number;
}

export interface VirtualRngTeamGoalRow {
  team: string;
  regionName: string;
  played: number;
  under15Pct: number;
  over15Pct: number;
  avgGoals: number;
}

export interface VirtualRegimeSeasonRow {
  seasonId: string;
  fromIso: string;
  toIso: string;
  matches: number;
  avgGoals: number;
  htSharePct: number;
  homeEdge: number;
  under15Pct: number;
  comebackPct: number;
  htShCorr: number;
  zScore: number;
  status: "steady" | "watch" | "shifted";
}

export interface VirtualBacktestRow {
  market: string;
  picks: number;
  wins: number;
  modelHitPct: number;
  baselineHitPct: number;
  liftPct: number;
}

export interface VirtualRngDiagnostics {
  cleanMatches: number;
  meanHtGoals: number;
  meanShGoals: number;
  htGoalSharePct: number;
  shGoalSharePct: number;
  htShCorrelation: number;
  homeHtAvg: number;
  awayHtAvg: number;
  homeShAvg: number;
  awayShAvg: number;
  leadingShGoals: number;
  trailingShGoals: number;
  tiedShGoals: number;
  htHomePlus1HoldPct: number;
  htHomePlus1DrawPct: number;
  htHomePlus1FlipPct: number;
  htAwayPlus1HoldPct: number;
  htAwayPlus1DrawPct: number;
  htAwayPlus1FlipPct: number;
  attackSignalRatio: number;
  defenseSignalRatio: number;
  roundObservedVar: number;
  roundRandomVar: number;
  roundAutocorrelation: number;
  scorelines: VirtualRngScorelineRow[];
  lowScoringTeams: VirtualRngTeamGoalRow[];
  highScoringTeams: VirtualRngTeamGoalRow[];
  regimeVerdict?: "steady" | "watch" | "shifted";
  earlyLateAtkCorr?: number;
  earlyLateDefCorr?: number;
  regimeTimeline?: VirtualRegimeSeasonRow[];
  poissonBacktest?: VirtualBacktestRow[];
  backtestTestMatches?: number;
}

export interface VirtualDecisionAnalysis {
  totalAnalyzed: number;
  pathways: VirtualDecisionPathway[];
  htTransitions: VirtualHtTransitionRow[];
  margins: VirtualMarginStat[];
  halfTiming: VirtualMarginStat[];
  leagueDecisions: VirtualLeagueDecisionRow[];
  recentRounds: VirtualRoundDecisionRow[];
  oddsReality: VirtualOddsRealitySummary;
  rngDiagnostics?: VirtualRngDiagnostics;
}

export interface VirtualO25HtGoalRow {
  label: string;
  count: number;
  sharePct: number;
  o25Pct: number;
  o35Pct: number;
  avgShGoals: number;
  avgFtGoals: number;
}

export interface VirtualO25HtScoreRow {
  score: string;
  count: number;
  sharePct: number;
  o25Pct: number;
  o35Pct: number;
  bttsPct: number;
  avgShGoals: number;
  comebackPct: number;
}

export interface VirtualO25LeagueRow {
  leagueId: string;
  leagueName: string;
  regionName: string;
  matches: number;
  o25Pct: number;
  o35Pct: number;
  bttsPct: number;
  avgFtGoals: number;
  comebackPct: number;
  c11Pct: number;
  c22Pct: number;
  cx1Pct: number;
  cxxPct: number;
}

export interface VirtualHtFtO25Row {
  code: HtFtCode;
  count: number;
  sharePct: number;
  avgHtGoals: number;
  avgShGoals: number;
  avgFtGoals: number;
  o25Pct: number;
  o35Pct: number;
  bttsPct: number;
}

export interface VirtualO25TeamRow {
  team: string;
  leagueId: string;
  leagueName: string;
  regionName: string;
  matches: number;
  o25Pct: number;
  o35Pct: number;
  bttsPct: number;
  avgTotalGoals: number;
  avgGf: number;
  avgGa: number;
  c11Pct: number;
  c22Pct: number;
}

export interface VirtualO25RoundMemory {
  roundsAnalyzed: number;
  o25Autocorr: number;
  comebackAutocorr: number;
  c11Autocorr: number;
  c22Autocorr: number;
  cxxAutocorr: number;
}

export interface VirtualO25CalibrationRow {
  bucketLabel: string;
  matches: number;
  avgPredPct: number;
  actualO25Pct: number;
  gapPct: number;
}

export interface VirtualO25TopTierRow {
  tierLabel: string;
  matches: number;
  minPredPct: number;
  avgPredPct: number;
  actualO25Pct: number;
  liftPct: number;
}

export interface VirtualHtFtBacktestRow {
  code: HtFtCode;
  basePct: number;
  modelPct: number;
  top20Pct: number;
  top10Pct: number;
  liftTop10Pct: number;
  signalStrength: "strong" | "moderate" | "flat";
}

export interface VirtualOver25HtFtStudy {
  totalMatches: number;
  overallO25Pct: number;
  overallO35Pct: number;
  overallBttsPct: number;
  avgHtGoals: number;
  avgShGoals: number;
  avgFtGoals: number;
  htSharePct: number;
  htGoalBreakdown: VirtualO25HtGoalRow[];
  topHtScores: VirtualO25HtScoreRow[];
  leagueBreakdown: VirtualO25LeagueRow[];
  htFtCodeBreakdown: VirtualHtFtO25Row[];
  hotO25Teams: VirtualO25TeamRow[];
  coldO25Teams: VirtualO25TeamRow[];
  roundMemory: VirtualO25RoundMemory;
  o25Calibration: VirtualO25CalibrationRow[];
  o25TopTiers: VirtualO25TopTierRow[];
  htFtBacktest: VirtualHtFtBacktestRow[];
  modelMetrics: {
    trainMatches: number;
    testMatches: number;
    o25LogLoss: number;
    htFtLogLoss: number;
    priorUsed: number;
    usesHomeAwaySplit: boolean;
  };
}

export interface VirtualRngBrain {
  totalMatches: number;
  memoryTests: {
    goalsResidualCorr: number;
    o25ResidualCorr: number;
    pointsResidualCorr: number;
    h2hGoalsCorr: number;
    h2hDiffCorr: number;
    h2hPairs: number;
    ht1To2Corr: number;
    htHomeVsAwayCorr: number;
    shHomeVsAwayCorr: number;
  };
  streakProof: {
    after3Wins: { n: number; actualPts: number; expectedPts: number };
    after3Losses: { n: number; actualPts: number; expectedPts: number };
    after3O25: { n: number; actualPct: number; expectedPct: number };
    after3U25: { n: number; actualPct: number; expectedPct: number };
  };
  sameRoundCheck: {
    roundsAnalyzed: number;
    avgPerRound: number;
    homeWinObsSdPct: number;
    homeWinExpSdPct: number;
    homeWinRatio: number;
    drawObsSdPct: number;
    drawExpSdPct: number;
    drawRatio: number;
    o25ObsSdPct: number;
    o25ExpSdPct: number;
    o25Ratio: number;
    comebackObsSdPct: number;
    comebackExpSdPct: number;
    comebackRatio: number;
  };
  poissonFingerprint: Array<{
    label: string;
    mean: number;
    variance: number;
    vmr: number;
    max: number;
  }>;
  goalDistribution: Array<{
    goals: number;
    homeActualPct: number;
    homePoissonPct: number;
    awayActualPct: number;
    awayPoissonPct: number;
  }>;
  rngFormula: {
    homeAvg: number;
    awayAvg: number;
    homeBoostRatio: number;
    htSharePct: number;
    shSharePct: number;
    htHomeAvg: number;
    htAwayAvg: number;
    shHomeAvg: number;
    shAwayAvg: number;
  };
  trainingReport?: {
    trainMatches: number;
    testMatches: number;
    combinedLogLoss: number;
    ll1x2: number;
    llO25: number;
    llO15: number;
    llGG: number;
    llHtFt: number;
    signals: Array<{ label: string; setting: string; status: "kept" | "dropped"; note: string }>;
  };
}

export interface VirtualDeskResponse {
  generatedAt: string;
  sourceUrl: string;
  activeSeasonId: string;
  activeSeasonName: string;
  activeRound: VirtualRoundSummary | null;
  upcomingRounds: VirtualRoundSummary[];
  historySummary: {
    totalMatches: number;
    totalRoundsScanned: number;
    availablePastRounds: number;
    earliestIso: string | null;
    latestIso: string | null;
    avgFtGoals: number;
    avgHtGoals: number;
    avgShGoals: number;
    shGoalSharePct: number;
    bttsPct: number;
    over15Pct: number;
    over25Pct: number;
    over35Pct: number;
    comebackCount: number;
    comebackPct: number;
    leadLostCount: number;
    leadLostPct: number;
  };
  marketHitRates?: VirtualMarketHitRate[];
  decisionAnalysis?: VirtualDecisionAnalysis;
  over25HtFtStudy?: VirtualOver25HtFtStudy;
  rngBrain?: VirtualRngBrain;
  preMatchPatterns?: VirtualPreMatchPattern[];
  htFtMatrix: VirtualHtFtStatCell[];
  topFtScores: VirtualScoreStat[];
  topHtScores: VirtualScoreStat[];
  leagueStats: VirtualLeagueStat[];
  teamStats: VirtualTeamStat[];
  upcomingMatches: VirtualUpcomingMatch[];
  comebackRadar: VirtualUpcomingMatch[];
  recentResults: VirtualSettledMatch[];
}

export type VirtualMarketOption =
  | "ALL_MARKETS_POISSON"
  | "RNG_1X2_BEST"
  | "RNG_OU15_BEST"
  | "RNG_OU25_BEST"
  | "RNG_BTTS_BEST"
  | "RNG_HTFT_BEST"
  | "ALL_MARKETS_HIGH_HIT"
  | "ALL_MARKETS_MID_VALUE"
  | "ALL_MARKETS_BIG_ODDS"
  | "ALL_MARKETS_SAFE_VALUE"
  | "ALL_MARKETS_CORE_FT"
  | "ALL_MARKETS_BEST_EDGE"
  | "HTFT_COMEBACK"
  | "HTFT_1_1"
  | "HTFT_1_X"
  | "HTFT_1_2"
  | "HTFT_X_1"
  | "HTFT_X_X"
  | "HTFT_X_2"
  | "HTFT_2_1"
  | "HTFT_2_X"
  | "HTFT_2_2"
  | "HTFT_BASE_LOCK"
  | "HTFT_DRAW_WIN"
  | "FT_1"
  | "FT_X"
  | "FT_2"
  | "DC_BEST"
  | "DC_1X"
  | "DC_X2"
  | "DC_12"
  | "OVER_15"
  | "UNDER_15"
  | "OVER_25"
  | "UNDER_25"
  | "OVER_35"
  | "UNDER_35"
  | "BTTS_YES"
  | "BTTS_NO";

export interface VirtualMarketMeta {
  key: VirtualMarketOption;
  label: string;
  shortLabel: string;
  group:
    | "RNG Study (No Odds)"
    | "All Markets (Smart Auto)"
    | "Goals & BTTS"
    | "1X2 & Double Chance"
    | "HT/FT (All 9 & Comebacks)";
}

export const VIRTUAL_MARKET_OPTIONS: VirtualMarketMeta[] = [
  { key: "ALL_MARKETS_POISSON", label: "RNG STUDY · Best Call (No Odds)", shortLabel: "RNG Best", group: "RNG Study (No Odds)" },
  { key: "RNG_1X2_BEST", label: "RNG STUDY · 1X2 (1 / X / 2)", shortLabel: "RNG 1X2", group: "RNG Study (No Odds)" },
  { key: "RNG_OU15_BEST", label: "RNG STUDY · Goals O/U 1.5", shortLabel: "RNG O/U 1.5", group: "RNG Study (No Odds)" },
  { key: "RNG_OU25_BEST", label: "RNG STUDY · Goals O/U 2.5", shortLabel: "RNG O/U 2.5", group: "RNG Study (No Odds)" },
  { key: "RNG_BTTS_BEST", label: "RNG STUDY · BTTS (GG / NG)", shortLabel: "RNG BTTS", group: "RNG Study (No Odds)" },
  { key: "RNG_HTFT_BEST", label: "RNG STUDY · HT/FT (1H+2H Model)", shortLabel: "RNG HT/FT", group: "RNG Study (No Odds)" },
  { key: "ALL_MARKETS_HIGH_HIT", label: "ALL MARKETS · Safe (Highest Win-Rate)", shortLabel: "All·Safe", group: "All Markets (Smart Auto)" },
  { key: "ALL_MARKETS_MID_VALUE", label: "ALL MARKETS · Mid Value (@1.50–2.19)", shortLabel: "All·Mid", group: "All Markets (Smart Auto)" },
  { key: "ALL_MARKETS_BIG_ODDS", label: "ALL MARKETS · Big Odds (@2.20–10.00)", shortLabel: "All·Big", group: "All Markets (Smart Auto)" },
  { key: "ALL_MARKETS_SAFE_VALUE", label: "ALL MARKETS · Safe + Value Balance", shortLabel: "All·SafeVal", group: "All Markets (Smart Auto)" },
  { key: "ALL_MARKETS_CORE_FT", label: "ALL CORE FT · Best 1X2 / DC / O/U / BTTS", shortLabel: "All·FT", group: "All Markets (Smart Auto)" },
  { key: "ALL_MARKETS_BEST_EDGE", label: "ALL MARKETS · Best Value Edge", shortLabel: "All·Edge", group: "All Markets (Smart Auto)" },
  { key: "OVER_15", label: "Over 1.5 Goals", shortLabel: "O1.5", group: "Goals & BTTS" },
  { key: "UNDER_15", label: "Under 1.5 Goals", shortLabel: "U1.5", group: "Goals & BTTS" },
  { key: "OVER_25", label: "Over 2.5 Goals", shortLabel: "O2.5", group: "Goals & BTTS" },
  { key: "UNDER_25", label: "Under 2.5 Goals", shortLabel: "U2.5", group: "Goals & BTTS" },
  { key: "OVER_35", label: "Over 3.5 Goals", shortLabel: "O3.5", group: "Goals & BTTS" },
  { key: "UNDER_35", label: "Under 3.5 Goals", shortLabel: "U3.5", group: "Goals & BTTS" },
  { key: "BTTS_YES", label: "BTTS Yes (GG)", shortLabel: "GG", group: "Goals & BTTS" },
  { key: "BTTS_NO", label: "BTTS No (NG)", shortLabel: "NG", group: "Goals & BTTS" },
  { key: "DC_BEST", label: "Double Chance Best (1X / X2 / 12)", shortLabel: "Best DC", group: "1X2 & Double Chance" },
  { key: "DC_12", label: "Double Chance 12", shortLabel: "12", group: "1X2 & Double Chance" },
  { key: "DC_1X", label: "Double Chance 1X", shortLabel: "1X", group: "1X2 & Double Chance" },
  { key: "DC_X2", label: "Double Chance X2", shortLabel: "X2", group: "1X2 & Double Chance" },
  { key: "FT_1", label: "1X2 Home (1)", shortLabel: "1", group: "1X2 & Double Chance" },
  { key: "FT_X", label: "1X2 Draw (X)", shortLabel: "X", group: "1X2 & Double Chance" },
  { key: "FT_2", label: "1X2 Away (2)", shortLabel: "2", group: "1X2 & Double Chance" },
  { key: "HTFT_BASE_LOCK", label: "HT/FT Base Lock (1/1 · X/1 · 2/2)", shortLabel: "Base HT/FT", group: "HT/FT (All 9 & Comebacks)" },
  { key: "HTFT_DRAW_WIN", label: "HT/FT Draw/Win (X/1 · X/2)", shortLabel: "X/1·X/2", group: "HT/FT (All 9 & Comebacks)" },
  { key: "HTFT_COMEBACK", label: "HT/FT Comeback (1/2 · 2/1)", shortLabel: "Comeback", group: "HT/FT (All 9 & Comebacks)" },
  { key: "HTFT_1_1", label: "HT/FT 1/1 (Home HT · Home FT)", shortLabel: "1/1", group: "HT/FT (All 9 & Comebacks)" },
  { key: "HTFT_1_X", label: "HT/FT 1/X (Home HT · Draw FT)", shortLabel: "1/X", group: "HT/FT (All 9 & Comebacks)" },
  { key: "HTFT_1_2", label: "HT/FT 1/2 (Home HT · Away FT)", shortLabel: "1/2", group: "HT/FT (All 9 & Comebacks)" },
  { key: "HTFT_X_1", label: "HT/FT X/1 (Draw HT · Home FT)", shortLabel: "X/1", group: "HT/FT (All 9 & Comebacks)" },
  { key: "HTFT_X_X", label: "HT/FT X/X (Draw HT · Draw FT)", shortLabel: "X/X", group: "HT/FT (All 9 & Comebacks)" },
  { key: "HTFT_X_2", label: "HT/FT X/2 (Draw HT · Away FT)", shortLabel: "X/2", group: "HT/FT (All 9 & Comebacks)" },
  { key: "HTFT_2_1", label: "HT/FT 2/1 (Away HT · Home FT)", shortLabel: "2/1", group: "HT/FT (All 9 & Comebacks)" },
  { key: "HTFT_2_X", label: "HT/FT 2/X (Away HT · Draw FT)", shortLabel: "2/X", group: "HT/FT (All 9 & Comebacks)" },
  { key: "HTFT_2_2", label: "HT/FT 2/2 (Away HT · Away FT)", shortLabel: "2/2", group: "HT/FT (All 9 & Comebacks)" },
];

export interface VirtualBookingLeg {
  eventId: string;
  roundId: string;
  roundName: string;
  roundStartIso: string;
  leagueName: string;
  regionName: string;
  fixture: string;
  marketKey: VirtualMarketOption;
  marketLabel: string;
  selectionCode: string;
  outcomeLabel: string;
  priceId: string;
  odds: number;
  probPct: number;
  edgePct: number;
  rankScore: number;
  playUrl: string;
  xgHome?: number;
  xgAway?: number;
  topScore?: string;
  topScorePct?: number;
}

export interface VirtualBookingResponse {
  status: "booked" | "direct-link";
  shareCode: string | null;
  shareUrl: string;
  portalUrl: string;
  bookingNote: string;
  sourceLabel: string;
  marketKey: VirtualMarketOption;
  legsCount: number;
  stakeNgn: number;
  totalOdds: string;
  estimatedPayoutNgn: number;
  legs: VirtualBookingLeg[];
  copyText: string;
  generatedAt: string;
  historyRecord: import("./booked-history").BookedTradeRecord;
}

export interface GradedVirtualLeg {
  fixture: string;
  outcomeLabel: string;
  odds: number;
  status: "won" | "lost" | "pending";
  scoreText: string | null;
}

export interface GradedVirtualTicket {
  tradeId: string;
  status: "won" | "lost" | "pending";
  hitCount: number;
  settledCount: number;
  totalLegs: number;
  payoutNgn: number;
  note: string;
  legs: GradedVirtualLeg[];
}

const CLIENT_CORE_MARKETS: VirtualMarketOption[] = [
  "OVER_15",
  "UNDER_15",
  "OVER_25",
  "UNDER_25",
  "OVER_35",
  "UNDER_35",
  "BTTS_YES",
  "BTTS_NO",
  "DC_1X",
  "DC_X2",
  "DC_12",
  "FT_1",
  "FT_X",
  "FT_2",
];

const CLIENT_ALL_MARKETS: VirtualMarketOption[] = [
  ...CLIENT_CORE_MARKETS,
  "HTFT_1_1",
  "HTFT_1_X",
  "HTFT_1_2",
  "HTFT_X_1",
  "HTFT_X_X",
  "HTFT_X_2",
  "HTFT_2_1",
  "HTFT_2_X",
  "HTFT_2_2",
];

export function htFtCodeToMarketOption(code: HtFtCode): VirtualMarketOption {
  return `HTFT_${code.replace("/", "_")}` as VirtualMarketOption;
}

export function resolveClientVirtualSelection(
  match: VirtualUpcomingMatch,
  marketKey: VirtualMarketOption,
  filters?: { minOdds?: number; minProbPct?: number; ignoreOdds?: boolean },
): VirtualBookingLeg | null {
  const isPureRngKey =
    marketKey === "ALL_MARKETS_POISSON" ||
    marketKey === "RNG_1X2_BEST" ||
    marketKey === "RNG_OU15_BEST" ||
    marketKey === "RNG_OU25_BEST" ||
    marketKey === "RNG_BTTS_BEST" ||
    marketKey === "RNG_HTFT_BEST";
  const ignoreOdds = Boolean(filters?.ignoreOdds || isPureRngKey);
  const minOdds = ignoreOdds
    ? 0
    : Number.isFinite(filters?.minOdds)
      ? Math.max(1.01, Number(filters?.minOdds))
      : 1.01;
  const minProbPct = Number.isFinite(filters?.minProbPct) ? Math.max(0, Number(filters?.minProbPct)) : 0;

  const pm = match.poissonModel;
  const rngMeta = pm
    ? {
        xgHome: pm.lambdaHome,
        xgAway: pm.lambdaAway,
        topScore: pm.topScore,
        topScorePct: pm.topScorePct,
      }
    : {};
  const r1Local = (n: number) => Math.round(n * 10) / 10;
  const r2Local = (n: number) => Math.round(n * 100) / 100;

  const rngProbForKey = (k: VirtualMarketOption): number | null => {
    if (!pm) return null;
    switch (k) {
      case "FT_1": return pm.p1;
      case "FT_X": return pm.pX;
      case "FT_2": return pm.p2;
      case "DC_1X": return pm.p1X;
      case "DC_X2": return pm.pX2;
      case "DC_12": return pm.p12;
      case "OVER_15": return pm.pOver15;
      case "UNDER_15": return pm.pUnder15;
      case "OVER_25": return pm.pOver25;
      case "UNDER_25": return pm.pUnder25;
      case "OVER_35": return pm.pOver35;
      case "UNDER_35": return pm.pUnder35;
      case "BTTS_YES": return pm.pBttsYes;
      case "BTTS_NO": return pm.pBttsNo;
      case "HTFT_1_1":
      case "HTFT_1_X":
      case "HTFT_1_2":
      case "HTFT_X_1":
      case "HTFT_X_X":
      case "HTFT_X_2":
      case "HTFT_2_1":
      case "HTFT_2_X":
      case "HTFT_2_2": {
        const code = k.replace("HTFT_", "").replace("_", "/") as HtFtCode;
        return Number.isFinite(pm.htFtProbs?.[code]) ? pm.htFtProbs[code] : null;
      }
      default: return null;
    }
  };

  const makeRngFallbackLeg = (
    k: VirtualMarketOption,
    prob: number,
  ): VirtualBookingLeg => {
    const labelMap: Partial<Record<VirtualMarketOption, { marketLabel: string; code: string; outcomeLabel: string }>> = {
      FT_1: { marketLabel: "1X2 Home", code: "1", outcomeLabel: "1X2 Home (1)" },
      FT_X: { marketLabel: "1X2 Draw", code: "X", outcomeLabel: "1X2 Draw (X)" },
      FT_2: { marketLabel: "1X2 Away", code: "2", outcomeLabel: "1X2 Away (2)" },
      DC_1X: { marketLabel: "Double Chance", code: "1X", outcomeLabel: "Double Chance 1X" },
      DC_X2: { marketLabel: "Double Chance", code: "X2", outcomeLabel: "Double Chance X2" },
      DC_12: { marketLabel: "Double Chance", code: "12", outcomeLabel: "Double Chance 12" },
      OVER_15: { marketLabel: "Over 1.5", code: "O1.5", outcomeLabel: "Over 1.5 Goals" },
      UNDER_15: { marketLabel: "Under 1.5", code: "U1.5", outcomeLabel: "Under 1.5 Goals" },
      OVER_25: { marketLabel: "Over 2.5", code: "O2.5", outcomeLabel: "Over 2.5 Goals" },
      UNDER_25: { marketLabel: "Under 2.5", code: "U2.5", outcomeLabel: "Under 2.5 Goals" },
      OVER_35: { marketLabel: "Over 3.5", code: "O3.5", outcomeLabel: "Over 3.5 Goals" },
      UNDER_35: { marketLabel: "Under 3.5", code: "U3.5", outcomeLabel: "Under 3.5 Goals" },
      BTTS_YES: { marketLabel: "BTTS Yes", code: "GG", outcomeLabel: "BTTS Yes (GG)" },
      BTTS_NO: { marketLabel: "BTTS No", code: "NG", outcomeLabel: "BTTS No (NG)" },
    };
    const isHtFt = k.startsWith("HTFT_");
    const htCode = isHtFt ? k.replace("HTFT_", "").replace("_", "/") : "";
    const meta = labelMap[k] ?? {
      marketLabel: isHtFt ? `HT/FT ${htCode}` : k,
      code: isHtFt ? htCode : k,
      outcomeLabel: isHtFt ? `HT/FT ${htCode}` : k,
    };
    const sampleTie = pm ? Math.min(0.09, (pm.homeSample + pm.awaySample) / 20000) : 0;
    return {
      eventId: match.id,
      roundId: match.roundId,
      roundName: match.roundName,
      roundStartIso: match.roundStartIso,
      leagueName: match.leagueName,
      regionName: match.regionName || match.leagueName,
      fixture: match.fixture,
      marketKey: k,
      marketLabel: meta.marketLabel,
      selectionCode: meta.code,
      outcomeLabel: meta.outcomeLabel,
      priceId: "",
      odds: 0,
      probPct: r1Local(prob),
      edgePct: 0,
      rankScore: prob + sampleTie,
      playUrl: `https://www.betpawa.ng/virtual-sports/match/${encodeURIComponent(match.id)}?virtualTab=upcoming`,
      ...rngMeta,
    };
  };

  if (
    isPureRngKey ||
    (ignoreOdds &&
      (marketKey === "ALL_MARKETS_HIGH_HIT" ||
        marketKey === "ALL_MARKETS_CORE_FT" ||
        marketKey === "ALL_MARKETS_SAFE_VALUE" ||
        marketKey === "ALL_MARKETS_BEST_EDGE" ||
        marketKey === "DC_BEST" ||
        marketKey === "HTFT_BASE_LOCK" ||
        marketKey === "HTFT_DRAW_WIN" ||
        marketKey === "HTFT_COMEBACK"))
  ) {
    if (!pm) return null;
    const poolKeys: VirtualMarketOption[] =
      marketKey === "RNG_1X2_BEST"
        ? ["FT_1", "FT_X", "FT_2"]
        : marketKey === "RNG_OU15_BEST"
          ? ["OVER_15", "UNDER_15"]
          : marketKey === "RNG_OU25_BEST"
            ? ["OVER_25", "UNDER_25"]
            : marketKey === "RNG_BTTS_BEST"
              ? ["BTTS_YES", "BTTS_NO"]
              : marketKey === "DC_BEST"
                ? ["DC_1X", "DC_X2", "DC_12"]
                : marketKey === "RNG_HTFT_BEST"
                  ? ["HTFT_1_1", "HTFT_1_X", "HTFT_1_2", "HTFT_X_1", "HTFT_X_X", "HTFT_X_2", "HTFT_2_1", "HTFT_2_X", "HTFT_2_2"]
                  : marketKey === "HTFT_BASE_LOCK"
                    ? ["HTFT_1_1", "HTFT_X_1", "HTFT_2_2"]
                    : marketKey === "HTFT_DRAW_WIN"
                      ? ["HTFT_X_1", "HTFT_X_2"]
                      : marketKey === "HTFT_COMEBACK"
                        ? ["HTFT_1_2", "HTFT_2_1"]
                        : CLIENT_CORE_MARKETS;

    const sampleTie = Math.min(0.09, (pm.homeSample + pm.awaySample) / 20000);
    const pCandidates = poolKeys
      .map((k) => {
        const pProb = rngProbForKey(k);
        if (pProb === null || !Number.isFinite(pProb)) return null;
        const priced = resolveClientVirtualSelection(match, k, { ignoreOdds: false });
        const leg: VirtualBookingLeg = priced
          ? {
              ...priced,
              probPct: r1Local(pProb),
              edgePct: priced.odds > 0 ? r2Local(((pProb / 100) * priced.odds - 1) * 100) : 0,
              rankScore: pProb + sampleTie,
              ...rngMeta,
            }
          : makeRngFallbackLeg(k, pProb);
        return leg;
      })
      .filter((x): x is VirtualBookingLeg => Boolean(x))
      .filter((leg) => leg.probPct >= minProbPct);

    if (pCandidates.length === 0) return null;
    pCandidates.sort((a, b) => b.rankScore - a.rankScore);
    return pCandidates[0];
  }

  if (ignoreOdds && pm) {
    const pProb = rngProbForKey(marketKey);
    if (pProb !== null && Number.isFinite(pProb)) {
      if (pProb < minProbPct) return null;
      const priced = resolveClientVirtualSelection(match, marketKey, { ignoreOdds: false });
      const sampleTie = Math.min(0.09, (pm.homeSample + pm.awaySample) / 20000);
      return priced
        ? {
            ...priced,
            probPct: r1Local(pProb),
            edgePct: priced.odds > 0 ? r2Local(((pProb / 100) * priced.odds - 1) * 100) : 0,
            rankScore: pProb + sampleTie,
            ...rngMeta,
          }
        : makeRngFallbackLeg(marketKey, pProb);
    }
  }

  if (
    marketKey === "ALL_MARKETS_HIGH_HIT" ||
    marketKey === "ALL_MARKETS_MID_VALUE" ||
    marketKey === "ALL_MARKETS_BIG_ODDS" ||
    marketKey === "ALL_MARKETS_SAFE_VALUE" ||
    marketKey === "ALL_MARKETS_CORE_FT" ||
    marketKey === "ALL_MARKETS_BEST_EDGE"
  ) {
    const poolKeys =
      marketKey === "ALL_MARKETS_CORE_FT" ? CLIENT_CORE_MARKETS : CLIENT_ALL_MARKETS;
    const candidates = poolKeys
      .map((k) => resolveClientVirtualSelection(match, k))
      .filter((leg): leg is VirtualBookingLeg => Boolean(leg))
      .filter((leg) => leg.odds >= minOdds && leg.probPct >= minProbPct);
    if (candidates.length === 0) return null;

    if (marketKey === "ALL_MARKETS_HIGH_HIT" || marketKey === "ALL_MARKETS_CORE_FT") {
      candidates.sort(
        (a, b) =>
          b.probPct - a.probPct || b.edgePct - a.edgePct || b.odds - a.odds,
      );
      const best = candidates[0];
      return { ...best, rankScore: best.probPct * 10 + best.edgePct * 0.25 };
    }
    if (marketKey === "ALL_MARKETS_MID_VALUE") {
      const band = candidates.filter((c) => c.odds >= 1.5 && c.odds < 2.2);
      if (band.length === 0) return null;
      const score = (c: VirtualBookingLeg) =>
        c.probPct * 0.7 + c.edgePct * 2.4 + (c.odds - 1.5) * 6;
      band.sort((a, b) => score(b) - score(a));
      const best = band[0];
      return { ...best, rankScore: score(best) };
    }
    if (marketKey === "ALL_MARKETS_BIG_ODDS") {
      const band = candidates.filter((c) => c.odds >= 2.2 && c.odds <= 10.0);
      if (band.length === 0) return null;
      const score = (c: VirtualBookingLeg) => c.probPct * 1.15 + c.edgePct * 1.9;
      band.sort((a, b) => score(b) - score(a));
      const best = band[0];
      return { ...best, rankScore: score(best) };
    }
    if (marketKey === "ALL_MARKETS_SAFE_VALUE") {
      const safePool = candidates.filter((c) => c.probPct >= Math.max(60, minProbPct));
      const pool = safePool.length > 0 ? safePool : candidates;
      pool.sort((a, b) => {
        const sA = a.probPct * 1.4 + a.edgePct * 2.2 + Math.min(a.odds, 2.2) * 8;
        const sB = b.probPct * 1.4 + b.edgePct * 2.2 + Math.min(b.odds, 2.2) * 8;
        return sB - sA;
      });
      const best = pool[0];
      return {
        ...best,
        rankScore: best.probPct * 1.4 + best.edgePct * 2.2 + Math.min(best.odds, 2.2) * 8,
      };
    }
    candidates.sort((a, b) => b.edgePct - a.edgePct || b.probPct - a.probPct);
    const best = candidates[0];
    return { ...best, rankScore: best.edgePct * 10 + best.probPct * 0.3 };
  }

  const playUrl = `https://www.betpawa.ng/virtual-sports/match/${encodeURIComponent(match.id)}?virtualTab=upcoming`;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const base = {
    eventId: match.id,
    roundId: match.roundId,
    roundName: match.roundName,
    roundStartIso: match.roundStartIso,
    leagueName: match.leagueName,
    regionName: match.regionName || match.leagueName,
    fixture: match.fixture,
    marketKey,
    playUrl,
  };
  const pickCode = (code: HtFtCode) => match.htFt.find((h) => h.code === code) ?? null;
  const fromHtFt = (
    cell: VirtualHtFtPrice | null,
    marketLabel: string,
    rankScore: number,
  ): VirtualBookingLeg | null => {
    if (!cell || cell.odds <= 1) return null;
    return {
      ...base,
      marketLabel,
      selectionCode: cell.code,
      outcomeLabel: `HT/FT ${cell.code}`,
      priceId: cell.priceId,
      odds: r2(cell.odds),
      probPct: r2(cell.blendedProbPct),
      edgePct: r2(cell.edgePct),
      rankScore,
    };
  };

  let leg: VirtualBookingLeg | null = null;

  switch (marketKey) {
    case "HTFT_COMEBACK":
      leg = fromHtFt(match.topComeback, "HT/FT Comeback", match.comebackScore);
      break;
    case "HTFT_1_1":
    case "HTFT_1_X":
    case "HTFT_1_2":
    case "HTFT_X_1":
    case "HTFT_X_X":
    case "HTFT_X_2":
    case "HTFT_2_1":
    case "HTFT_2_X":
    case "HTFT_2_2": {
      const code = marketKey.replace("HTFT_", "").replace("_", "/") as HtFtCode;
      const c = pickCode(code);
      leg = fromHtFt(c, `HT/FT ${code}`, c ? c.blendedProbPct * 10 + c.edgePct * 0.4 : 0);
      break;
    }
    case "HTFT_BASE_LOCK": {
      const top = (["1/1", "X/1", "2/2"] as HtFtCode[])
        .map(pickCode)
        .filter((x): x is VirtualHtFtPrice => Boolean(x))
        .sort((a, b) => b.blendedProbPct - a.blendedProbPct)[0] ?? null;
      leg = fromHtFt(top, "HT/FT Base Lock", top ? top.blendedProbPct * 10 + top.edgePct * 0.25 : 0);
      break;
    }
    case "HTFT_DRAW_WIN": {
      const top = (["X/1", "X/2"] as HtFtCode[])
        .map(pickCode)
        .filter((x): x is VirtualHtFtPrice => Boolean(x))
        .sort((a, b) => b.blendedProbPct - a.blendedProbPct)[0] ?? null;
      leg = fromHtFt(top, "HT/FT Draw/Win", top ? top.blendedProbPct * 10 + top.edgePct * 0.3 : 0);
      break;
    }
    case "FT_1":
    case "FT_X":
    case "FT_2": {
      if (!match.odds1X2) return null;
      const is1 = marketKey === "FT_1";
      const isX = marketKey === "FT_X";
      const odds = is1 ? match.odds1X2.home : isX ? match.odds1X2.draw : match.odds1X2.away;
      if (!odds) return null;
      const prob = is1
        ? (match.probs1X2?.home ?? r1(100 / odds))
        : isX
          ? (match.probs1X2?.draw ?? r1(100 / odds))
          : (match.probs1X2?.away ?? r1(100 / odds));
      const code = is1 ? "1" : isX ? "X" : "2";
      const label = is1 ? "1X2 Home" : isX ? "1X2 Draw" : "1X2 Away";
      leg = {
        ...base,
        marketLabel: label,
        selectionCode: code,
        outcomeLabel: `${label} (${code})`,
        priceId: is1
          ? (match.odds1X2.priceIds?.home ?? "")
          : isX
            ? (match.odds1X2.priceIds?.draw ?? "")
            : (match.odds1X2.priceIds?.away ?? ""),
        odds: r2(odds),
        probPct: r1(prob),
        edgePct: r2((prob / 100) * odds * 100 - 100),
        rankScore: prob,
      };
      break;
    }
    case "DC_BEST":
    case "DC_1X":
    case "DC_X2":
    case "DC_12": {
      if (!match.doubleChance) return null;
      const p1 = match.probs1X2?.home ?? 33;
      const px = match.probs1X2?.draw ?? 28;
      const p2 = match.probs1X2?.away ?? 39;
      const opts = [
        { key: "1X" as const, odds: match.doubleChance.dc1X, priceId: match.doubleChance.priceIds?.dc1X ?? "", prob: Math.min(96, r1(p1 + px)) },
        { key: "X2" as const, odds: match.doubleChance.dcX2, priceId: match.doubleChance.priceIds?.dcX2 ?? "", prob: Math.min(96, r1(p2 + px)) },
        { key: "12" as const, odds: match.doubleChance.dc12, priceId: match.doubleChance.priceIds?.dc12 ?? "", prob: Math.min(96, r1(p1 + p2)) },
      ];
      const chosen =
        marketKey === "DC_BEST"
          ? [...opts].sort((a, b) => b.prob - a.prob)[0]
          : opts.find((o) => `DC_${o.key}` === marketKey);
      if (!chosen || !chosen.odds) return null;
      leg = {
        ...base,
        marketLabel: "Double Chance",
        selectionCode: chosen.key,
        outcomeLabel: `Double Chance ${chosen.key}`,
        priceId: chosen.priceId,
        odds: r2(chosen.odds),
        probPct: chosen.prob,
        edgePct: r2((chosen.prob / 100) * chosen.odds * 100 - 100),
        rankScore: chosen.prob,
      };
      break;
    }
    case "OVER_15":
    case "OVER_25":
    case "OVER_35": {
      const targetLine = marketKey === "OVER_15" ? "1.5" : marketKey === "OVER_25" ? "2.5" : "3.5";
      const t = match.totals.find((row) => row.line === targetLine);
      if (!t || !t.over) return null;
      leg = {
        ...base,
        marketLabel: `Over ${targetLine}`,
        selectionCode: `O${targetLine}`,
        outcomeLabel: `Over ${targetLine} Goals`,
        priceId: t.overPriceId ?? "",
        odds: r2(t.over),
        probPct: r1(t.overProbPct),
        edgePct: r2((t.overProbPct / 100) * t.over * 100 - 100),
        rankScore: t.overProbPct + match.scoringRating * 0.12,
      };
      break;
    }
    case "UNDER_15":
    case "UNDER_25":
    case "UNDER_35": {
      const targetLine = marketKey === "UNDER_15" ? "1.5" : marketKey === "UNDER_25" ? "2.5" : "3.5";
      const t = match.totals.find((row) => row.line === targetLine);
      if (!t || !t.under) return null;
      const prob = Math.max(3, Math.min(96, r1(100 - t.overProbPct)));
      leg = {
        ...base,
        marketLabel: `Under ${targetLine}`,
        selectionCode: `U${targetLine}`,
        outcomeLabel: `Under ${targetLine} Goals`,
        priceId: t.underPriceId ?? "",
        odds: r2(t.under),
        probPct: prob,
        edgePct: r2((prob / 100) * t.under * 100 - 100),
        rankScore: prob,
      };
      break;
    }
    case "BTTS_YES": {
      if (!match.btts?.yes) return null;
      leg = {
        ...base,
        marketLabel: "BTTS Yes",
        selectionCode: "GG",
        outcomeLabel: "BTTS Yes (GG)",
        priceId: match.btts.priceIds?.yes ?? "",
        odds: r2(match.btts.yes),
        probPct: r1(match.btts.yesProbPct),
        edgePct: r2((match.btts.yesProbPct / 100) * match.btts.yes * 100 - 100),
        rankScore: match.btts.yesProbPct + match.scoringRating * 0.08,
      };
      break;
    }
    case "BTTS_NO": {
      if (!match.btts?.no) return null;
      const prob = Math.max(3, Math.min(96, r1(100 - match.btts.yesProbPct)));
      leg = {
        ...base,
        marketLabel: "BTTS No",
        selectionCode: "NG",
        outcomeLabel: "BTTS No (NG)",
        priceId: match.btts.priceIds?.no ?? "",
        odds: r2(match.btts.no),
        probPct: prob,
        edgePct: r2((prob / 100) * match.btts.no * 100 - 100),
        rankScore: prob,
      };
      break;
    }
    default:
      return null;
  }

  if (!leg) return null;
  if (filters && (leg.odds < minOdds || leg.probPct < minProbPct)) return null;
  return leg;
}

async function fetchJsonWithRetry<T>(
  url: string,
  init?: RequestInit,
  fallbackError = "Request failed",
): Promise<T> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
      const text = await res.text().catch(() => "");
      let data: unknown = null;
      let parseFailed = false;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          parseFailed = true;
        }
      } else {
        parseFailed = true;
      }

      if (!res.ok) {
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
        const errMsg =
          data && typeof data === "object" && "error" in data && typeof (data as { error: unknown }).error === "string"
            ? (data as { error: string }).error
            : `${fallbackError} (${res.status})`;
        throw new Error(errMsg);
      }

      if (parseFailed || data === null || typeof data !== "object") {
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
        throw new Error(
          "Received an incomplete response from the server. Please refresh and try again.",
        );
      }

      return data as T;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg === "Failed to fetch" ||
        /network|timeout|abort|load failed|fetch|incomplete response/i.test(msg);
      if (isTransient && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        continue;
      }
      if (isTransient) {
        throw new Error(
          "Temporary connection issue while reaching the server. Please wait a second and try again.",
        );
      }
      throw err instanceof Error ? err : new Error(fallbackError);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(fallbackError);
}

export async function fetchVirtualDesk(forceRefresh = false): Promise<VirtualDeskResponse> {
  return fetchJsonWithRetry<VirtualDeskResponse>(
    `/api/virtual-desk${forceRefresh ? "?refresh=1" : ""}`,
    undefined,
    "Request failed",
  );
}

export async function scanMoreVirtualRounds(
  extraPastRounds = 6,
): Promise<VirtualDeskResponse> {
  return fetchJsonWithRetry<VirtualDeskResponse>(
    "/api/virtual-desk/scan-more",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ extraPastRounds }),
    },
    "Request failed",
  );
}

export async function bookVirtualDeskPicks(payload: {
  marketKey: VirtualMarketOption;
  count: number;
  stakeNgn: number;
  minOdds?: number;
  minProbPct?: number;
  ignoreOdds?: boolean;
  leagueId?: string;
  eventIds?: string[];
  customSelections?: Array<{ eventId: string; marketKey: VirtualMarketOption }>;
  sourceLabel?: string;
}): Promise<VirtualBookingResponse> {
  return fetchJsonWithRetry<VirtualBookingResponse>(
    "/api/virtual-desk/book",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
    "Booking request failed",
  );
}

export async function gradeVirtualTickets(
  records: import("./booked-history").BookedTradeRecord[],
): Promise<{ generatedAt: string; graded: GradedVirtualTicket[] }> {
  return fetchJsonWithRetry<{ generatedAt: string; graded: GradedVirtualTicket[] }>(
    "/api/virtual-desk/grade",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ records }),
    },
    "Grading request failed",
  );
}
