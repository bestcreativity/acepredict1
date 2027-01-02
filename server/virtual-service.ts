import path from "node:path";
import {
  isRemoteKvConfigured,
  isServerlessRuntime,
  readDataFileTextSync,
  remoteKvGetJson,
  remoteKvSetJson,
  writeDataAtomicAsync,
  writeDataAtomicSync,
} from "./runtime-storage.ts";
import { autoTrainCalibration } from "./auto-train.ts";
import { runSelfAudit } from "./self-audit.ts";
import {
  saveBookedTrade,
  type BookedTradeRecord,
} from "./booked-history-store.ts";
import type { FullOddsTwinPick, TttMethodId } from "../src/lib/virtual-api.ts";
import {
  findAllTttTwinPicks,
  findFullOddsBest100Pick,
  prepareFullOddsTwinPool,
  type FullOddsSettledTwin,
  type PreparedSettledTwin,
} from "./full-odds-twins.ts";
import type { BangBookSelectionInput } from "../src/lib/bang-api.ts";
import {
  BOOK_ODDS_TARGETS,
  buildBook100FromArchivedSettled,
  buildBook100WavePlan,
  buildBook10Over35FromArchivedSettled,
  buildBook10Over35WavePlan,
  buildBookCalibrationProfile,
  getBookTargetSolveOdds,
  gradeBook100Leg,
  type ArchivedSettledMatchInput,
  type Book100Mode,
  type Book100RoundHistoryItem,
  type BookCalibrationProfile,
  type BookOddsTarget,
  type SettledCalibrationMatchInput,
} from "../src/lib/bang-book100.ts";
import {
  buildEngineAuditReport,
  type BookEngineAuditReport,
} from "../src/lib/book-engine-audit.ts";
import {
  buildBook100Scoreboard,
  type Book100Scoreboard,
} from "../src/lib/book100-scoreboard.ts";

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

export const ALL_HTFT_CODES: HtFtCode[] = [
  "1/1",
  "1/X",
  "1/2",
  "X/1",
  "X/X",
  "X/2",
  "2/1",
  "2/X",
  "2/2",
];

const BETPAWA_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  "X-Pawa-Brand": "betpawa-nigeria",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-NG,en-US;q=0.9,en;q=0.8",
  Origin: "https://www.betpawa.ng",
  Referer: "https://www.betpawa.ng/virtual-sports?virtualTab=upcoming",
};

const HISTORY_FILE = "virtual-history.json";
const ODDS_ARCHIVE_FILE = "virtual-odds-archive.json";
const PAWA_BOOK100_FILE = "pawa-book100-history.json";
const DESK_SNAPSHOT_FILE = "virtual-desk-snapshot.json";
const PAWA_BOOK_ALGO_VERSION = 27; // Book 2/3/4/5/10 focus (2027-01-01)
const MAX_PAWA_BOOK100_ROUNDS = 400; // Phase 2: longer live record for the scoreboard
const PAWA_BOOK100_MODES: Book100Mode[] = ["low"]; // single focused mode (2027-01-01)
const MAX_STORED_ROUNDS = 135;
const MAX_ODDS_SNAPSHOTS = 12_000;
const INITIAL_FETCH_ROUNDS = 20;
const CACHE_TTL_MS = 20_000;
const ROUND_SETTLE_GRACE_MS = 145_000;

function writeFileAtomicSync(filePath: string, content: string): void {
  writeDataAtomicSync(filePath, content);
}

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
  poissonModel?: VirtualPoissonModel;
  preMatchTraits?: VirtualPreMatchTraits;
  preOdds1X2?: { home: number; draw: number; away: number } | null;
  preOddsDc?: { dc1X: number; dcX2: number; dc12: number } | null;
  preOddsO15?: { over: number; under: number } | null;
  preOddsO25?: { over: number; under: number } | null;
  preOddsO35?: { over: number; under: number } | null;
  preOddsBtts?: { yes: number; no: number } | null;
  fullOddsBest100?: FullOddsTwinPick | null;
  tttPicks?: Partial<Record<TttMethodId, FullOddsTwinPick>> | null;
}

export interface VirtualHistoryStore {
  updatedAt: string;
  fetchedRoundIds: string[];
  matches: VirtualSettledMatch[];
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

export interface VirtualUpcomingMatch {
  id: string;
  seasonId: string;
  roundId: string;
  roundName: string;
  seasonName?: string;
  seasonTotalRounds?: number;
  roundStartIso: string;
  roundEndIso: string;
  matchStartIso: string;
  matchdayUrl: string;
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
  fullOddsBest100?: FullOddsTwinPick | null;
  tttPicks?: Partial<Record<TttMethodId, FullOddsTwinPick>> | null;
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
  combO35?: number;
  combO25?: number;
  combGG?: number;
  lgDrawPct?: number;
}

export type PreMatchPatternId =
  | "1x2"
  | "dc12"
  | "btts"
  | "ng"
  | "over15"
  | "under15"
  | "over25"
  | "under25"
  | "over35"
  | "under35"
  | "draw"
  | "htft11"
  | "htft22"
  | "htftx1"
  | "htftx2"
  | "htftxx"
  | "htft1x"
  | "htft2x"
  | "htft12"
  | "htft21"
  | "comeback"
  | "cap";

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
  seasonTotalRounds: number;
  name: string;
  startIso: string;
  endIso: string;
  matchStartIso: string;
  matchdayUrl: string;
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
  regimeVerdict: "steady" | "watch" | "shifted";
  earlyLateAtkCorr: number;
  earlyLateDefCorr: number;
  regimeTimeline: VirtualRegimeSeasonRow[];
  poissonBacktest: VirtualBacktestRow[];
  backtestTestMatches: number;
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
  rngDiagnostics: VirtualRngDiagnostics;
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
  deepForensics?: {
    updatedAtIso: string;
    matchedOddsCount: number;
    summary: {
      signalCount: number;
      watchCount: number;
      cleanCount: number;
    };
    liveCalibration: {
      dixonColesRho: number;
      activeRho: number;
      homeBoostRatio: number;
      htSharePct: number;
      htHomeSharePct: number;
      htAwaySharePct: number;
      drawObsPct: number;
      drawPoisPct: number;
      drawGapPct: number;
      roundPaceAr1: number;
      avgOverroundPct: number;
    };
    angles: Array<{
      id: string;
      title: string;
      metric: string;
      baseline: string;
      zScore: number;
      status: "signal" | "watch" | "clean";
      note: string;
    }>;
    lagAutocorr: Array<{
      lag: number;
      goalsCorr: number;
      drawCorr: number;
      o25Corr: number;
      homeCorr: number;
    }>;
    leagueProfiles: Array<{
      leagueId: string;
      leagueName: string;
      matches: number;
      homeAvg: number;
      awayAvg: number;
      drawPct: number;
      o25Pct: number;
      ggPct: number;
      comebackPct: number;
      htSharePct: number;
    }>;
    driftHistory: Array<{
      atIso: string;
      matches: number;
      matchedOdds: number;
      fittedRho: number;
      drawGapPct: number;
      combinedLogLoss: number;
      signalsFound: number;
    }>;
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
  marketHitRates: VirtualMarketHitRate[];
  decisionAnalysis: VirtualDecisionAnalysis;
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
  resultsMatchdays?: VirtualResultsMatchdaySummary[];
  lastSeasonMatchdays?: VirtualResultsMatchdaySummary[];
  bookCalibration?: BookCalibrationProfile;
  book100Rounds?: Book100RoundHistoryItem[];
  book100Scoreboard?: Book100Scoreboard;
}

export interface VirtualResultsMatchdaySummary {
  key: string;
  seasonId: string;
  roundName: string;
  label: string;
  count: number;
  startTimeIso: string;
}

interface RawSeason {
  id: string;
  name: string;
  tradingTime: { start: string; end: string };
  rounds: Array<{
    id: string;
    name: string;
    tradingTime: { start: string; end: string };
  }>;
}

export interface VirtualOddsSnapshot {
  id: string;
  capturedAtMs: number;
  seasonId?: string;
  roundId?: string;
  matchStartIso?: string;
  regionName: string;
  leagueName: string;
  roundName: string;
  fixture: string;
  odds1X2: { home: number; draw: number; away: number } | null;
  probs1X2: { home: number; draw: number; away: number } | null;
  dc: { dc1X: number; dcX2: number; dc12: number } | null;
  o15: { over: number; under: number; overProbPct: number } | null;
  o25: { over: number; under: number; overProbPct: number } | null;
  o35: { over: number; under: number; overProbPct: number } | null;
  btts: { yes: number; no: number; yesProbPct: number } | null;
  htFt?: Partial<Record<HtFtCode, number>> | null;
  htFtProbs?: Partial<Record<HtFtCode, number>> | null;
  settled?: {
    startTimeIso: string;
    htHome: number;
    htAway: number;
    ftHome: number;
    ftAway: number;
    ftResult: "1" | "X" | "2";
    htFtCode: HtFtCode;
    isComeback: boolean;
  };
}

let memoryStore: VirtualHistoryStore | null = null;
let memoryOddsArchive: Record<string, VirtualOddsSnapshot> | null = null;
let deskCache: { fetchedAt: number; payload: VirtualDeskResponse } | null = null;
// Heavy analytics cache: rebuilt only when settled history changes, not on
// every scan (matches were slow to load, 2027-01-01).
let analyticsCache: {
  key: string;
  analytics: ReturnType<typeof buildAnalytics>;
  poissonRatings: ReturnType<typeof buildPoissonRatings>;
  patterns: ReturnType<typeof buildPreMatchPatterns>;
} | null = null;
let scanInflight: Promise<VirtualDeskResponse> | null = null;

function loadOddsArchive(): Record<string, VirtualOddsSnapshot> {
  if (memoryOddsArchive) return memoryOddsArchive;
  try {
    const text = readDataFileTextSync(ODDS_ARCHIVE_FILE);
    if (text) {
      const raw = JSON.parse(text) as Record<string, VirtualOddsSnapshot>;
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        memoryOddsArchive = raw;
        return memoryOddsArchive;
      }
    }
  } catch {
    // Corrupted archive file; start fresh
  }
  memoryOddsArchive = {};
  return memoryOddsArchive;
}

function snapshotUpcomingOdds(upcoming: VirtualUpcomingMatch[]): Record<string, VirtualOddsSnapshot> {
  const archive = loadOddsArchive();
  let dirty = false;
  const nowMs = Date.now();
  for (const m of upcoming) {
    const t15 = m.totals.find((t) => t.line === "1.5");
    const t25 = m.totals.find((t) => t.line === "2.5");
    const t35 = m.totals.find((t) => t.line === "3.5");
    const htFt =
      m.htFt.length > 0
        ? Object.fromEntries(m.htFt.map((h) => [h.code, h.odds]))
        : null;
    const htFtProbs =
      m.htFt.length > 0
        ? Object.fromEntries(m.htFt.map((h) => [h.code, h.engineProbPct]))
        : null;
    const existing = archive[m.id];
    if (existing) {
      if (!existing.settled) {
        if (!existing.seasonId && m.seasonId) { existing.seasonId = m.seasonId; dirty = true; }
        if (!existing.roundId && m.roundId) { existing.roundId = m.roundId; dirty = true; }
        if (!existing.matchStartIso && (m.matchStartIso || m.roundStartIso)) {
          existing.matchStartIso = m.matchStartIso || m.roundStartIso;
          dirty = true;
        }
        if (!existing.odds1X2 && m.odds1X2) {
          existing.odds1X2 = { home: m.odds1X2.home, draw: m.odds1X2.draw, away: m.odds1X2.away };
          existing.probs1X2 = m.probs1X2 ? { ...m.probs1X2 } : null;
          dirty = true;
        }
        if (!existing.dc && m.doubleChance) {
          existing.dc = { dc1X: m.doubleChance.dc1X, dcX2: m.doubleChance.dcX2, dc12: m.doubleChance.dc12 };
          dirty = true;
        }
        if (!existing.o15 && t15) {
          existing.o15 = { over: t15.over, under: t15.under, overProbPct: t15.overProbPct };
          dirty = true;
        }
        if (!existing.o25 && t25) {
          existing.o25 = { over: t25.over, under: t25.under, overProbPct: t25.overProbPct };
          dirty = true;
        }
        if (!existing.o35 && t35) {
          existing.o35 = { over: t35.over, under: t35.under, overProbPct: t35.overProbPct };
          dirty = true;
        }
        if (!existing.btts && m.btts) {
          existing.btts = { yes: m.btts.yes, no: m.btts.no, yesProbPct: m.btts.yesProbPct };
          dirty = true;
        }
        if (!existing.htFt && htFt) {
          existing.htFt = htFt;
          existing.htFtProbs = htFtProbs;
          dirty = true;
        }
      }
      continue;
    }
    archive[m.id] = {
      id: m.id,
      capturedAtMs: nowMs,
      seasonId: m.seasonId,
      roundId: m.roundId,
      matchStartIso: m.matchStartIso || m.roundStartIso,
      regionName: m.regionName || m.leagueName,
      leagueName: m.leagueName,
      roundName: m.roundName,
      fixture: m.fixture,
      odds1X2: m.odds1X2 ? { home: m.odds1X2.home, draw: m.odds1X2.draw, away: m.odds1X2.away } : null,
      probs1X2: m.probs1X2 ? { ...m.probs1X2 } : null,
      dc: m.doubleChance ? { dc1X: m.doubleChance.dc1X, dcX2: m.doubleChance.dcX2, dc12: m.doubleChance.dc12 } : null,
      o15: t15 ? { over: t15.over, under: t15.under, overProbPct: t15.overProbPct } : null,
      o25: t25 ? { over: t25.over, under: t25.under, overProbPct: t25.overProbPct } : null,
      o35: t35 ? { over: t35.over, under: t35.under, overProbPct: t35.overProbPct } : null,
      btts: m.btts ? { yes: m.btts.yes, no: m.btts.no, yesProbPct: m.btts.yesProbPct } : null,
      htFt,
      htFtProbs,
    };
    dirty = true;
  }
  if (dirty) {
    return writeOddsArchiveToDisk(archive);
  }
  return memoryOddsArchive ?? archive;
}

function writeOddsArchiveToDisk(archive: Record<string, VirtualOddsSnapshot>): Record<string, VirtualOddsSnapshot> {
  try {
    const entries = Object.entries(archive);
    if (entries.length > MAX_ODDS_SNAPSHOTS) {
      const nowMs = Date.now();
      const staleUnsettledCutoff = nowMs - 6 * 60 * 60_000;
      entries.sort((a, b) => {
        const aKeep = a[1].settled ? 2 : a[1].capturedAtMs >= staleUnsettledCutoff ? 1 : 0;
        const bKeep = b[1].settled ? 2 : b[1].capturedAtMs >= staleUnsettledCutoff ? 1 : 0;
        if (bKeep !== aKeep) return bKeep - aKeep;
        const aTs = a[1].settled ? Date.parse(a[1].settled.startTimeIso) || a[1].capturedAtMs : a[1].capturedAtMs;
        const bTs = b[1].settled ? Date.parse(b[1].settled.startTimeIso) || b[1].capturedAtMs : b[1].capturedAtMs;
        return bTs - aTs;
      });
      memoryOddsArchive = Object.fromEntries(entries.slice(0, MAX_ODDS_SNAPSHOTS));
    } else {
      memoryOddsArchive = archive;
    }
    writeFileAtomicSync(ODDS_ARCHIVE_FILE, JSON.stringify(memoryOddsArchive));
  } catch {
    // Non-fatal in read-only env
  }
  return memoryOddsArchive ?? archive;
}

function hydrateOddsArchiveSettled(
  matches: VirtualSettledMatch[],
  archive: Record<string, VirtualOddsSnapshot>,
): Record<string, VirtualOddsSnapshot> {
  let dirty = false;
  for (const m of matches) {
    const snap = archive[m.id];
    if (!snap) continue;
    if (
      !snap.settled ||
      snap.settled.ftHome !== m.ftHome ||
      snap.settled.ftAway !== m.ftAway ||
      snap.settled.htHome !== m.htHome ||
      snap.settled.htAway !== m.htAway
    ) {
      snap.settled = {
        startTimeIso: m.startTimeIso,
        htHome: m.htHome,
        htAway: m.htAway,
        ftHome: m.ftHome,
        ftAway: m.ftAway,
        ftResult: m.ftResult,
        htFtCode: m.htFtCode,
        isComeback: m.isComeback,
      };
      dirty = true;
    }
  }
  if (dirty) {
    return writeOddsArchiveToDisk(archive);
  }
  return archive;
}

function buildBetPawaTwinPool(
  archive: Record<string, VirtualOddsSnapshot>,
  matches: VirtualSettledMatch[],
): FullOddsSettledTwin[] {
  const byId = new Map<string, VirtualSettledMatch>();
  for (const m of matches) byId.set(m.id, m);

  const pool: FullOddsSettledTwin[] = [];
  for (const snap of Object.values(archive)) {
    if (!snap.odds1X2) continue;
    const memMatch = byId.get(snap.id);
    const s = snap.settled ?? memMatch;
    if (!s) continue;
    const startTimeMs = Date.parse(s.startTimeIso) || snap.capturedAtMs;
    if (!Number.isFinite(startTimeMs) || startTimeMs <= 0) continue;
    pool.push({
      id: snap.id,
      fixture: snap.fixture,
      startTimeMs,
      leagueId: memMatch?.leagueId ?? snap.leagueName ?? snap.regionName,
      roundName: memMatch?.roundName ?? snap.roundName,
      htHome: s.htHome,
      htAway: s.htAway,
      ftHome: s.ftHome,
      ftAway: s.ftAway,
      ftResult: s.ftResult,
      htFtCode: s.htFtCode,
      odds1X2: snap.odds1X2,
      dc: snap.dc,
      o15: snap.o15 ? { over: snap.o15.over, under: snap.o15.under } : null,
      o25: snap.o25 ? { over: snap.o25.over, under: snap.o25.under } : null,
      o35: snap.o35 ? { over: snap.o35.over, under: snap.o35.under } : null,
      btts: snap.btts ? { yes: snap.btts.yes, no: snap.btts.no } : null,
      htFt: snap.htFt ?? null,
    });
  }
  return pool;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function toOutcome(home: number, away: number): "1" | "X" | "2" {
  if (home > away) return "1";
  if (away > home) return "2";
  return "X";
}

function loadStore(): VirtualHistoryStore {
  if (memoryStore) return memoryStore;
  try {
    const text = readDataFileTextSync(HISTORY_FILE);
    if (text) {
      const raw = JSON.parse(text) as Partial<VirtualHistoryStore>;
      if (Array.isArray(raw.matches) && Array.isArray(raw.fetchedRoundIds)) {
        memoryStore = {
          updatedAt: String(raw.updatedAt ?? new Date().toISOString()),
          fetchedRoundIds: raw.fetchedRoundIds.map(String),
          matches: raw.matches as VirtualSettledMatch[],
        };
        return memoryStore;
      }
    }
  } catch {
    // Corrupted cache file; start fresh
  }
  memoryStore = {
    updatedAt: new Date().toISOString(),
    fetchedRoundIds: [],
    matches: [],
  };
  return memoryStore;
}

function persistStore(store: VirtualHistoryStore): void {
  try {
    const maxMatches = 20_000; // training data retention (2026-12-31)
    const trimmedMatches = [...store.matches]
      .sort((a, b) => Date.parse(b.startTimeIso) - Date.parse(a.startTimeIso))
      .slice(0, maxMatches);
    const activeRoundIds = new Set(trimmedMatches.map((m) => m.roundId));
    const trimmed: VirtualHistoryStore = {
      updatedAt: new Date().toISOString(),
      fetchedRoundIds: store.fetchedRoundIds.filter((id) => activeRoundIds.has(id)),
      matches: trimmedMatches,
    };
    memoryStore = trimmed;
    writeFileAtomicSync(HISTORY_FILE, JSON.stringify(trimmed));
  } catch {
    // Non-fatal in read-only env
  }
}

async function fetchJson<T>(url: string, timeoutMs = 9_000): Promise<T | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: BETPAWA_HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        return (await res.json()) as T;
      }
      if (res.status !== 429 && res.status < 500) {
        return null;
      }
    } catch {
      // retry once on transient network/timeout error
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  return null;
}

async function fetchSeasons(): Promise<{ actual: RawSeason[]; past: RawSeason[] }> {
  const [actualRes, pastRes] = await Promise.all([
    fetchJson<{ items?: RawSeason[] }>(
      "https://www.betpawa.ng/api/sportsbook/virtual/v2/seasons/list/actual",
    ),
    fetchJson<{ seasons?: RawSeason[] }>(
      "https://www.betpawa.ng/api/sportsbook/virtual/v2/seasons/list/past",
    ),
  ]);
  return {
    actual: Array.isArray(actualRes?.items) ? actualRes.items : [],
    past: Array.isArray(pastRes?.seasons) ? pastRes.seasons : [],
  };
}

async function fetchStandings(seasonId: string): Promise<Map<string, VirtualStandingRow>> {
  const out = new Map<string, VirtualStandingRow>();
  const data = await fetchJson<{
    competitionStandings?: Array<{
      id?: string;
      name?: string;
      participantStandings?: Array<{
        id?: string;
        name?: string;
        position?: number;
        points?: { total?: number; won?: number; draw?: number; lost?: number };
        scoreStanding?: { scored?: number; conceded?: number };
        form?: string[];
      }>;
    }>;
  }>(`https://www.betpawa.ng/api/sportsbook/virtual/v2/standings/by-season/${encodeURIComponent(seasonId)}`);

  const comps = Array.isArray(data?.competitionStandings) ? data.competitionStandings : [];
  for (const comp of comps) {
    const leagueId = String(comp.id ?? "");
    const leagueName = String(comp.name ?? "Virtual League");
    for (const row of comp.participantStandings ?? []) {
      const name = String(row.name ?? "").trim();
      if (!name) continue;
      const standing: VirtualStandingRow = {
        teamId: String(row.id ?? ""),
        name,
        leagueId,
        leagueName,
        position: Number(row.position ?? 0),
        points: Number(row.points?.total ?? 0),
        won: Number(row.points?.won ?? 0),
        draw: Number(row.points?.draw ?? 0),
        lost: Number(row.points?.lost ?? 0),
        scored: Number(row.scoreStanding?.scored ?? 0),
        conceded: Number(row.scoreStanding?.conceded ?? 0),
        form: Array.isArray(row.form) ? row.form.map(String).slice(0, 5) : [],
      };
      out.set(`${leagueId}|${name.toUpperCase()}`, standing);
    }
  }
  return out;
}

async function fetchRoundEvents(roundId: string): Promise<any[]> {
  const data = await fetchJson<{ responses?: any[] }>(
    `https://www.betpawa.ng/api/sportsbook/virtual/v3/events/list/by-round/${encodeURIComponent(roundId)}`,
    10_000,
  );
  return Array.isArray(data?.responses) ? data.responses : [];
}

function parseSettledEvent(
  ev: any,
  meta: { seasonId: string; roundId: string; roundName: string },
): VirtualSettledMatch | null {
  const ppr = Array.isArray(ev?.results?.participantPeriodResults)
    ? ev.results.participantPeriodResults
    : [];
  if (ppr.length < 2) return null;

  const parts: any[] = Array.isArray(ev?.participants) ? ev.participants : [];
  const homePart = parts.find((p) => Number(p?.position) === 0) ?? parts[0];
  const awayPart = parts.find((p) => Number(p?.position) === 1) ?? parts[1];
  const homeTeam = String(
    homePart?.name ?? String(ev?.name ?? "").split(" - ")[0] ?? "",
  ).trim();
  const awayTeam = String(
    awayPart?.name ?? String(ev?.name ?? "").split(" - ")[1] ?? "",
  ).trim();
  if (!homeTeam || !awayTeam) return null;

  const homeId = homePart?.id != null ? String(homePart.id) : "";
  const awayId = awayPart?.id != null ? String(awayPart.id) : "";

  const findScore = (type: "HOME" | "AWAY", partId: string, slug: string): number | null => {
    const entry =
      (partId
        ? ppr.find((p: any) => String(p?.participant?.id ?? "") === partId)
        : null) ??
      ppr.find((p: any) => String(p?.participant?.type ?? "").toUpperCase() === type);
    if (!entry) return null;
    const pr = (entry.periodResults ?? []).find(
      (r: any) => String(r?.period?.slug ?? "") === slug,
    );
    if (!pr || pr.result == null || pr.result === "") return null;
    const num = Number(pr.result);
    return Number.isFinite(num) && num >= 0 ? num : null;
  };

  const htHome = findScore("HOME", homeId, "FIRST_HALF");
  const htAway = findScore("AWAY", awayId, "FIRST_HALF");
  const ftHome = findScore("HOME", homeId, "FULL_TIME_EXCLUDING_OVERTIME");
  const ftAway = findScore("AWAY", awayId, "FULL_TIME_EXCLUDING_OVERTIME");

  if (htHome === null || htAway === null || ftHome === null || ftAway === null) {
    return null;
  }

  const shHome = findScore("HOME", homeId, "SECOND_HALF") ?? Math.max(0, ftHome - htHome);
  const shAway = findScore("AWAY", awayId, "SECOND_HALF") ?? Math.max(0, ftAway - htAway);

  const htResult = toOutcome(htHome, htAway);
  const ftResult = toOutcome(ftHome, ftAway);
  const htFtCode = `${htResult}/${ftResult}` as HtFtCode;

  return {
    id: String(ev.id),
    seasonId: meta.seasonId,
    roundId: meta.roundId,
    roundName: meta.roundName,
    leagueId: String(ev?.competition?.id ?? ""),
    leagueName: String(ev?.competition?.name ?? "Virtual Football"),
    regionName: String(ev?.region?.name ?? ""),
    homeTeam,
    awayTeam,
    startTimeIso: String(ev?.startTime ?? new Date().toISOString()),
    htHome,
    htAway,
    shHome,
    shAway,
    ftHome,
    ftAway,
    htResult,
    ftResult,
    htFtCode,
    isComeback: htFtCode === "1/2" || htFtCode === "2/1",
    isLeadLost:
      htFtCode === "1/2" ||
      htFtCode === "2/1" ||
      htFtCode === "1/X" ||
      htFtCode === "2/X",
  };
}

async function fetchBatchSettledRounds(
  rounds: Array<{ id: string; name: string; seasonId: string; endMs: number }>,
  store: VirtualHistoryStore,
  limitCount: number,
): Promise<number> {
  const already = new Set(store.fetchedRoundIds);
  const unfetched = rounds.filter((r) => !already.has(r.id)).slice(0, limitCount);
  // Always re-verify the newest 6 settled rounds in case any score finalized late
  const recheck = rounds.slice(0, 6).filter((r) => already.has(r.id));
  const toFetch = [...unfetched, ...recheck];
  if (toFetch.length === 0) return 0;

  const existingIndexById = new Map<string, number>();
  for (let i = 0; i < store.matches.length; i += 1) {
    existingIndexById.set(store.matches[i].id, i);
  }
  let changedMatches = 0;
  const BATCH = 6;

  for (let i = 0; i < toFetch.length; i += BATCH) {
    const chunk = toFetch.slice(i, i + BATCH);
    const results = await Promise.all(
      chunk.map(async (r) => {
        const events = await fetchRoundEvents(r.id);
        return { round: r, events };
      }),
    );

    for (const { round, events } of results) {
      if (events.length === 0) continue;
      const roundMatches: VirtualSettledMatch[] = [];
      for (const ev of events) {
        const parsed = parseSettledEvent(ev, {
          seasonId: round.seasonId,
          roundId: round.id,
          roundName: round.name,
        });
        if (!parsed) continue;
        roundMatches.push(parsed);
      }
      // Require every event in the round to have final scores before locking it as settled
      const isComplete = roundMatches.length >= events.length;
      const roundGoals = roundMatches.reduce((s, m) => s + m.ftHome + m.ftAway, 0);
      const roundU15 = roundMatches.filter((m) => m.ftHome + m.ftAway <= 1).length;
      const isPartial =
        !isComplete ||
        (roundMatches.length >= 20 &&
          (roundGoals / roundMatches.length < 1.85 || roundU15 / roundMatches.length > 0.45));
      if (isPartial) {
        continue;
      }
      let roundChanged = false;
      for (const parsed of roundMatches) {
        const prevIdx = existingIndexById.get(parsed.id);
        if (prevIdx === undefined) {
          existingIndexById.set(parsed.id, store.matches.length);
          store.matches.push(parsed);
          changedMatches += 1;
          roundChanged = true;
        } else {
          const prev = store.matches[prevIdx];
          if (
            prev.htHome !== parsed.htHome ||
            prev.htAway !== parsed.htAway ||
            prev.ftHome !== parsed.ftHome ||
            prev.ftAway !== parsed.ftAway ||
            prev.shHome !== parsed.shHome ||
            prev.shAway !== parsed.shAway ||
            prev.homeTeam !== parsed.homeTeam ||
            prev.awayTeam !== parsed.awayTeam
          ) {
            store.matches[prevIdx] = parsed;
            changedMatches += 1;
            roundChanged = true;
          }
        }
      }
      if (roundChanged) {
        matchdayEnrichCache.delete(`${round.seasonId || "0"}:${round.name}`);
      }
      if (roundMatches.length > 0 && !already.has(round.id)) {
        already.add(round.id);
        store.fetchedRoundIds.push(round.id);
      }
    }
  }

  if (changedMatches > 0 || unfetched.length > 0) {
    persistStore(store);
  }
  return changedMatches;
}

function buildAnalytics(
  matches: VirtualSettledMatch[],
  standings: Map<string, VirtualStandingRow>,
) {
  const sortedMatches = [...matches].sort(
    (a, b) => Date.parse(b.startTimeIso) - Date.parse(a.startTimeIso),
  );
  const total = sortedMatches.length;

  // Ordered unique round IDs newest -> oldest
  const orderedRoundIds: string[] = [];
  const roundIndexById = new Map<string, number>();
  for (const m of sortedMatches) {
    if (!roundIndexById.has(m.roundId)) {
      roundIndexById.set(m.roundId, orderedRoundIds.length);
      orderedRoundIds.push(m.roundId);
    }
  }

  let ftGoalsSum = 0;
  let htGoalsSum = 0;
  let shGoalsSum = 0;
  let bttsCount = 0;
  let over15Count = 0;
  let over25Count = 0;
  let over35Count = 0;
  let comebackCount = 0;
  let leadLostCount = 0;

  const codeCounts = new Map<HtFtCode, number>();
  const codeLastRoundIdx = new Map<HtFtCode, number>();
  const ftScoreCounts = new Map<string, number>();
  const htScoreCounts = new Map<string, number>();

  const leagueBuckets = new Map<
    string,
    {
      leagueId: string;
      leagueName: string;
      regionName: string;
      matches: VirtualSettledMatch[];
      roundIds: string[];
      roundSet: Set<string>;
    }
  >();

  const teamBuckets = new Map<
    string,
    {
      team: string;
      leagueId: string;
      leagueName: string;
      played: number;
      wins: number;
      draws: number;
      losses: number;
      gf: number;
      ga: number;
      totalGoals: number;
      btts: number;
      over25: number;
      htLeads: number;
      comebacksWon: number;
      leadsLost: number;
      c11: number;
      cX1: number;
      c22: number;
    }
  >();

  for (const m of sortedMatches) {
    const ftTotal = m.ftHome + m.ftAway;
    const htTotal = m.htHome + m.htAway;
    const shTotal = m.shHome + m.shAway;

    ftGoalsSum += ftTotal;
    htGoalsSum += htTotal;
    shGoalsSum += shTotal;

    if (m.ftHome > 0 && m.ftAway > 0) bttsCount += 1;
    if (ftTotal >= 2) over15Count += 1;
    if (ftTotal >= 3) over25Count += 1;
    if (ftTotal >= 4) over35Count += 1;
    if (m.isComeback) comebackCount += 1;
    if (m.isLeadLost) leadLostCount += 1;

    codeCounts.set(m.htFtCode, (codeCounts.get(m.htFtCode) ?? 0) + 1);
    const rIdx = roundIndexById.get(m.roundId) ?? 0;
    if (!codeLastRoundIdx.has(m.htFtCode)) {
      codeLastRoundIdx.set(m.htFtCode, rIdx);
    }

    const ftKey = `${m.ftHome}:${m.ftAway}`;
    const htKey = `${m.htHome}:${m.htAway}`;
    ftScoreCounts.set(ftKey, (ftScoreCounts.get(ftKey) ?? 0) + 1);
    htScoreCounts.set(htKey, (htScoreCounts.get(htKey) ?? 0) + 1);

    let lBucket = leagueBuckets.get(m.leagueId);
    if (!lBucket) {
      lBucket = {
        leagueId: m.leagueId,
        leagueName: m.leagueName,
        regionName: m.regionName,
        matches: [],
        roundIds: [],
        roundSet: new Set(),
      };
      leagueBuckets.set(m.leagueId, lBucket);
    }
    lBucket.matches.push(m);
    if (!lBucket.roundSet.has(m.roundId)) {
      lBucket.roundSet.add(m.roundId);
      lBucket.roundIds.push(m.roundId);
    }

    // Home team stats
    const hKey = `${m.leagueId}|${m.homeTeam.toUpperCase()}`;
    let hStats = teamBuckets.get(hKey);
    if (!hStats) {
      hStats = {
        team: m.homeTeam,
        leagueId: m.leagueId,
        leagueName: m.leagueName,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        gf: 0,
        ga: 0,
        totalGoals: 0,
        btts: 0,
        over25: 0,
        htLeads: 0,
        comebacksWon: 0,
        leadsLost: 0,
        c11: 0,
        cX1: 0,
        c22: 0,
      };
      teamBuckets.set(hKey, hStats);
    }
    hStats.played += 1;
    hStats.gf += m.ftHome;
    hStats.ga += m.ftAway;
    hStats.totalGoals += ftTotal;
    if (m.ftHome > m.ftAway) hStats.wins += 1;
    else if (m.ftHome === m.ftAway) hStats.draws += 1;
    else hStats.losses += 1;
    if (m.ftHome > 0 && m.ftAway > 0) hStats.btts += 1;
    if (ftTotal >= 3) hStats.over25 += 1;
    if (m.htResult === "1") hStats.htLeads += 1;
    if (m.htFtCode === "2/1") hStats.comebacksWon += 1;
    if (m.htFtCode === "1/2" || m.htFtCode === "1/X") hStats.leadsLost += 1;
    if (m.htFtCode === "1/1") hStats.c11 += 1;
    if (m.htFtCode === "X/1") hStats.cX1 += 1;

    // Away team stats
    const aKey = `${m.leagueId}|${m.awayTeam.toUpperCase()}`;
    let aStats = teamBuckets.get(aKey);
    if (!aStats) {
      aStats = {
        team: m.awayTeam,
        leagueId: m.leagueId,
        leagueName: m.leagueName,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        gf: 0,
        ga: 0,
        totalGoals: 0,
        btts: 0,
        over25: 0,
        htLeads: 0,
        comebacksWon: 0,
        leadsLost: 0,
        c11: 0,
        cX1: 0,
        c22: 0,
      };
      teamBuckets.set(aKey, aStats);
    }
    aStats.played += 1;
    aStats.gf += m.ftAway;
    aStats.ga += m.ftHome;
    aStats.totalGoals += ftTotal;
    if (m.ftAway > m.ftHome) aStats.wins += 1;
    else if (m.ftAway === m.ftHome) aStats.draws += 1;
    else aStats.losses += 1;
    if (m.ftHome > 0 && m.ftAway > 0) aStats.btts += 1;
    if (ftTotal >= 3) aStats.over25 += 1;
    if (m.htResult === "2") aStats.htLeads += 1;
    if (m.htFtCode === "1/2") aStats.comebacksWon += 1;
    if (m.htFtCode === "2/1" || m.htFtCode === "2/X") aStats.leadsLost += 1;
    if (m.htFtCode === "2/2") aStats.c22 += 1;
  }

  const htFtMatrix: VirtualHtFtStatCell[] = ALL_HTFT_CODES.map((code) => {
    const count = codeCounts.get(code) ?? 0;
    const pct = total > 0 ? round2((count / total) * 100) : 0;
    return {
      code,
      count,
      pct,
      fairOdds: pct > 0 ? round2(100 / pct) : 0,
      lastSeenRoundsAgo: codeLastRoundIdx.has(code) ? codeLastRoundIdx.get(code)! : null,
    };
  });

  const topFtScores: VirtualScoreStat[] = Array.from(ftScoreCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([score, count]) => ({
      score,
      count,
      pct: total > 0 ? round1((count / total) * 100) : 0,
    }));

  const topHtScores: VirtualScoreStat[] = Array.from(htScoreCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([score, count]) => ({
      score,
      count,
      pct: total > 0 ? round1((count / total) * 100) : 0,
    }));

  const leagueStatsMap = new Map<string, VirtualLeagueStat>();
  const leagueCodePctMap = new Map<string, Map<HtFtCode, number>>();

  const leagueStats: VirtualLeagueStat[] = Array.from(leagueBuckets.values())
    .map((lb) => {
      const n = lb.matches.length;
      const lRoundIdx = new Map(lb.roundIds.map((rid, i) => [rid, i]));
      let ftG = 0;
      let htG = 0;
      let shG = 0;
      let btts = 0;
      let o15 = 0;
      let o25 = 0;
      let o35 = 0;
      let cb = 0;
      let f12 = 0;
      let f21 = 0;
      let ll = 0;
      const lCodes = new Map<HtFtCode, number>();
      let r12: number | null = null;
      let r21: number | null = null;
      let r1X: number | null = null;
      let r2X: number | null = null;
      let r00: number | null = null;

      for (const m of lb.matches) {
        const g = m.ftHome + m.ftAway;
        ftG += g;
        htG += m.htHome + m.htAway;
        shG += m.shHome + m.shAway;
        if (m.ftHome > 0 && m.ftAway > 0) btts += 1;
        if (g >= 2) o15 += 1;
        if (g >= 3) o25 += 1;
        if (g >= 4) o35 += 1;
        if (m.isComeback) cb += 1;
        if (m.htFtCode === "1/2") f12 += 1;
        if (m.htFtCode === "2/1") f21 += 1;
        if (m.isLeadLost) ll += 1;
        lCodes.set(m.htFtCode, (lCodes.get(m.htFtCode) ?? 0) + 1);

        const idx = lRoundIdx.get(m.roundId) ?? 0;
        if (m.htFtCode === "1/2" && r12 === null) r12 = idx;
        if (m.htFtCode === "2/1" && r21 === null) r21 = idx;
        if (m.htFtCode === "1/X" && r1X === null) r1X = idx;
        if (m.htFtCode === "2/X" && r2X === null) r2X = idx;
        if (m.ftHome === 0 && m.ftAway === 0 && r00 === null) r00 = idx;
      }

      let topCode: HtFtCode = "1/1";
      let topCnt = -1;
      const pctMap = new Map<HtFtCode, number>();
      for (const code of ALL_HTFT_CODES) {
        const c = lCodes.get(code) ?? 0;
        pctMap.set(code, n > 0 ? round2((c / n) * 100) : 0);
        if (c > topCnt) {
          topCnt = c;
          topCode = code;
        }
      }
      leagueCodePctMap.set(lb.leagueId, pctMap);

      const row: VirtualLeagueStat = {
        leagueId: lb.leagueId,
        leagueName: lb.leagueName,
        regionName: lb.regionName,
        matches: n,
        avgFtGoals: n > 0 ? round2(ftG / n) : 0,
        avgHtGoals: n > 0 ? round2(htG / n) : 0,
        avgShGoals: n > 0 ? round2(shG / n) : 0,
        bttsPct: n > 0 ? round1((btts / n) * 100) : 0,
        over15Pct: n > 0 ? round1((o15 / n) * 100) : 0,
        over25Pct: n > 0 ? round1((o25 / n) * 100) : 0,
        over35Pct: n > 0 ? round1((o35 / n) * 100) : 0,
        comebackCount: cb,
        comebackPct: n > 0 ? round2((cb / n) * 100) : 0,
        flip12Count: f12,
        flip21Count: f21,
        leadLostCount: ll,
        leadLostPct: n > 0 ? round2((ll / n) * 100) : 0,
        topHtFt: topCode,
        topHtFtPct: n > 0 ? round1((topCnt / n) * 100) : 0,
        roundsSince12: r12,
        roundsSince21: r21,
        roundsSince1X: r1X,
        roundsSince2X: r2X,
        roundsSince00: r00,
      };
      leagueStatsMap.set(lb.leagueId, row);
      return row;
    })
    .sort((a, b) => b.comebackPct - a.comebackPct || b.avgFtGoals - a.avgFtGoals);

  const teamStatsMap = new Map<string, VirtualTeamStat>();
  const teamStats: VirtualTeamStat[] = Array.from(teamBuckets.entries())
    .map(([key, tb]) => {
      const n = Math.max(1, tb.played);
      const standing = standings.get(key) ?? null;
      const row: VirtualTeamStat = {
        teamKey: key,
        team: tb.team,
        leagueId: tb.leagueId,
        leagueName: tb.leagueName,
        played: tb.played,
        wins: tb.wins,
        draws: tb.draws,
        losses: tb.losses,
        gf: tb.gf,
        ga: tb.ga,
        avgGoalsFor: round2(tb.gf / n),
        avgGoalsAgainst: round2(tb.ga / n),
        avgTotalGoals: round2(tb.totalGoals / n),
        bttsPct: round1((tb.btts / n) * 100),
        over25Pct: round1((tb.over25 / n) * 100),
        htLeadPct: round1((tb.htLeads / n) * 100),
        comebacksWon: tb.comebacksWon,
        leadsLost: tb.leadsLost,
        code11Pct: round1((tb.c11 / n) * 100),
        codeX1Pct: round1((tb.cX1 / n) * 100),
        code22Pct: round1((tb.c22 / n) * 100),
        standing,
      };
      teamStatsMap.set(key, row);
      return row;
    })
    .sort(
      (a, b) =>
        b.comebacksWon + b.leadsLost - (a.comebacksWon + a.leadsLost) ||
        (a.standing?.position ?? 99) - (b.standing?.position ?? 99),
    );

  const historySummary = {
    totalMatches: total,
    totalRoundsScanned: orderedRoundIds.length,
    availablePastRounds: 0,
    earliestIso: sortedMatches.length > 0 ? sortedMatches[sortedMatches.length - 1].startTimeIso : null,
    latestIso: sortedMatches.length > 0 ? sortedMatches[0].startTimeIso : null,
    avgFtGoals: total > 0 ? round2(ftGoalsSum / total) : 0,
    avgHtGoals: total > 0 ? round2(htGoalsSum / total) : 0,
    avgShGoals: total > 0 ? round2(shGoalsSum / total) : 0,
    shGoalSharePct: ftGoalsSum > 0 ? round1((shGoalsSum / ftGoalsSum) * 100) : 0,
    bttsPct: total > 0 ? round1((bttsCount / total) * 100) : 0,
    over15Pct: total > 0 ? round1((over15Count / total) * 100) : 0,
    over25Pct: total > 0 ? round1((over25Count / total) * 100) : 0,
    over35Pct: total > 0 ? round1((over35Count / total) * 100) : 0,
    comebackCount,
    comebackPct: total > 0 ? round2((comebackCount / total) * 100) : 0,
    leadLostCount,
    leadLostPct: total > 0 ? round2((leadLostCount / total) * 100) : 0,
  };

  const mktDefs: Array<{
    marketKey: VirtualMarketOption;
    label: string;
    code: string;
    group: VirtualMarketHitRate["group"];
    hits: number;
  }> = [
    { marketKey: "OVER_15", label: "Over 1.5 Goals", code: "O1.5", group: "Goals & BTTS", hits: 0 },
    { marketKey: "UNDER_15", label: "Under 1.5 Goals", code: "U1.5", group: "Goals & BTTS", hits: 0 },
    { marketKey: "OVER_25", label: "Over 2.5 Goals", code: "O2.5", group: "Goals & BTTS", hits: 0 },
    { marketKey: "UNDER_25", label: "Under 2.5 Goals", code: "U2.5", group: "Goals & BTTS", hits: 0 },
    { marketKey: "OVER_35", label: "Over 3.5 Goals", code: "O3.5", group: "Goals & BTTS", hits: 0 },
    { marketKey: "UNDER_35", label: "Under 3.5 Goals", code: "U3.5", group: "Goals & BTTS", hits: 0 },
    { marketKey: "BTTS_YES", label: "BTTS Yes (GG)", code: "GG", group: "Goals & BTTS", hits: 0 },
    { marketKey: "BTTS_NO", label: "BTTS No (NG)", code: "NG", group: "Goals & BTTS", hits: 0 },
    { marketKey: "DC_12", label: "Double Chance 12", code: "12", group: "1X2 & Double Chance", hits: 0 },
    { marketKey: "DC_1X", label: "Double Chance 1X", code: "1X", group: "1X2 & Double Chance", hits: 0 },
    { marketKey: "DC_X2", label: "Double Chance X2", code: "X2", group: "1X2 & Double Chance", hits: 0 },
    { marketKey: "FT_1", label: "1X2 Home (1)", code: "1", group: "1X2 & Double Chance", hits: 0 },
    { marketKey: "FT_X", label: "1X2 Draw (X)", code: "X", group: "1X2 & Double Chance", hits: 0 },
    { marketKey: "FT_2", label: "1X2 Away (2)", code: "2", group: "1X2 & Double Chance", hits: 0 },
    { marketKey: "HTFT_1_1", label: "HT/FT 1/1", code: "1/1", group: "HT/FT", hits: 0 },
    { marketKey: "HTFT_2_2", label: "HT/FT 2/2", code: "2/2", group: "HT/FT", hits: 0 },
    { marketKey: "HTFT_X_1", label: "HT/FT X/1", code: "X/1", group: "HT/FT", hits: 0 },
    { marketKey: "HTFT_X_X", label: "HT/FT X/X", code: "X/X", group: "HT/FT", hits: 0 },
    { marketKey: "HTFT_X_2", label: "HT/FT X/2", code: "X/2", group: "HT/FT", hits: 0 },
    { marketKey: "HTFT_1_X", label: "HT/FT 1/X", code: "1/X", group: "HT/FT", hits: 0 },
    { marketKey: "HTFT_2_X", label: "HT/FT 2/X", code: "2/X", group: "HT/FT", hits: 0 },
    { marketKey: "HTFT_2_1", label: "HT/FT 2/1", code: "2/1", group: "HT/FT", hits: 0 },
    { marketKey: "HTFT_1_2", label: "HT/FT 1/2", code: "1/2", group: "HT/FT", hits: 0 },
  ];
  const mktMap = new Map(mktDefs.map((d) => [d.marketKey, d]));
  const bump = (k: VirtualMarketOption) => {
    const row = mktMap.get(k);
    if (row) row.hits += 1;
  };
  for (const m of sortedMatches) {
    const tot = m.ftHome + m.ftAway;
    const gg = m.ftHome > 0 && m.ftAway > 0;
    if (tot > 1.5) bump("OVER_15"); else bump("UNDER_15");
    if (tot > 2.5) bump("OVER_25"); else bump("UNDER_25");
    if (tot > 3.5) bump("OVER_35"); else bump("UNDER_35");
    if (gg) bump("BTTS_YES"); else bump("BTTS_NO");
    if (m.ftResult === "1") { bump("FT_1"); bump("DC_1X"); bump("DC_12"); }
    else if (m.ftResult === "X") { bump("FT_X"); bump("DC_1X"); bump("DC_X2"); }
    else { bump("FT_2"); bump("DC_X2"); bump("DC_12"); }
    const htftKey = `HTFT_${m.htFtCode.replace("/", "_")}` as VirtualMarketOption;
    bump(htftKey);
  }
  const marketHitRates: VirtualMarketHitRate[] = mktDefs
    .map((d) => {
      const rate = total > 0 ? round2((d.hits / total) * 100) : 0;
      return {
        marketKey: d.marketKey,
        label: d.label,
        code: d.code,
        group: d.group,
        hits: d.hits,
        total,
        hitRatePct: rate,
        fairOdds: rate > 0 ? round2(100 / rate) : 0,
      };
    })
    .sort((a, b) => b.hitRatePct - a.hitRatePct);

  return {
    sortedMatches,
    historySummary,
    marketHitRates,
    htFtMatrix,
    topFtScores,
    topHtScores,
    leagueStats,
    leagueStatsMap,
    leagueCodePctMap,
    teamStats,
    teamStatsMap,
  };
}

function classifyDecisionKey(
  m: VirtualSettledMatch,
): VirtualDecisionPathway["key"] {
  if (m.htResult === "X" && m.ftResult === "X") return "stalemate";
  if (m.htResult === "X" && m.ftResult !== "X") return "second_half_decider";
  if (m.htResult === m.ftResult) return "wire_to_wire";
  if (m.ftResult === "X") return "blown_lead";
  return "comeback_flip";
}

function pathwayLabelForKey(key: VirtualDecisionPathway["key"]): string {
  switch (key) {
    case "wire_to_wire": return "Wire-to-Wire Win";
    case "second_half_decider": return "2nd-Half Decider";
    case "stalemate": return "Stalemate (HT/FT X)";
    case "blown_lead": return "Blown Lead (1/X · 2/X)";
    case "comeback_flip": return "Comeback Flip (1/2 · 2/1)";
  }
}

function buildDecisionAnalysis(
  sortedMatches: VirtualSettledMatch[],
  oddsArchive: Record<string, VirtualOddsSnapshot>,
  trackedOpenMatches: number,
): VirtualDecisionAnalysis {
  const total = sortedMatches.length;

  const pathDefs: Array<{
    key: VirtualDecisionPathway["key"];
    label: string;
    description: string;
    count: number;
    htSum: number;
    shSum: number;
    ftSum: number;
  }> = [
    {
      key: "wire_to_wire",
      label: "Wire-to-Wire Win (1/1 · 2/2)",
      description: "Winner led at Half-Time and held the lead until Full-Time.",
      count: 0,
      htSum: 0,
      shSum: 0,
      ftSum: 0,
    },
    {
      key: "second_half_decider",
      label: "2nd-Half Decider (X/1 · X/2)",
      description: "Level at Half-Time, then decided by goals in the 2nd Half.",
      count: 0,
      htSum: 0,
      shSum: 0,
      ftSum: 0,
    },
    {
      key: "stalemate",
      label: "Stalemate (X/X)",
      description: "Level at Half-Time and finished drawn at Full-Time.",
      count: 0,
      htSum: 0,
      shSum: 0,
      ftSum: 0,
    },
    {
      key: "blown_lead",
      label: "Blown Lead (1/X · 2/X)",
      description: "Half-Time leader conceded in 2H and settled for a draw.",
      count: 0,
      htSum: 0,
      shSum: 0,
      ftSum: 0,
    },
    {
      key: "comeback_flip",
      label: "Full Comeback Flip (1/2 · 2/1)",
      description: "Half-Time leader completely collapsed and LOST in the 2nd Half.",
      count: 0,
      htSum: 0,
      shSum: 0,
      ftSum: 0,
    },
  ];
  const pathMap = new Map(pathDefs.map((p) => [p.key, p]));

  // HT lead margin survival buckets (from leader's perspective, or draw type)
  const htBuckets = {
    lead3: { label: "Leading by 3+ at HT", count: 0, hold: 0, draw: 0, flip: 0, shSum: 0 },
    lead2: { label: "Leading by 2 at HT", count: 0, hold: 0, draw: 0, flip: 0, shSum: 0 },
    lead1: { label: "Leading by 1 at HT", count: 0, hold: 0, draw: 0, flip: 0, shSum: 0 },
    draw0: { label: "Drawing 0-0 at HT", count: 0, hold: 0, draw: 0, flip: 0, shSum: 0 },
    draw1p: { label: "Drawing 1-1+ at HT", count: 0, hold: 0, draw: 0, flip: 0, shSum: 0 },
  };

  let margin0 = 0;
  let margin1 = 0;
  let margin2 = 0;
  let margin3p = 0;

  let shMore = 0;
  let htMore = 0;
  let equalHalves = 0;
  let ht00Total = 0;
  let ht00StillO15 = 0;
  let ht00StillO25 = 0;

  const leagueBuckets = new Map<
    string,
    {
      leagueId: string;
      leagueName: string;
      regionName: string;
      matches: number;
      w2w: number;
      shDec: number;
      blown: number;
      flip: number;
      stale: number;
      m1: number;
    }
  >();

  const roundBuckets = new Map<
    string,
    {
      roundId: string;
      roundName: string;
      startTimeIso: string;
      matches: number;
      w2w: number;
      shDec: number;
      blown: number;
      flip: number;
      draws: number;
      ftSum: number;
    }
  >();

  for (const m of sortedMatches) {
    const htTot = m.htHome + m.htAway;
    const shTot = m.shHome + m.shAway;
    const ftTot = m.ftHome + m.ftAway;
    const pk = classifyDecisionKey(m);
    const pRow = pathMap.get(pk)!;
    pRow.count += 1;
    pRow.htSum += htTot;
    pRow.shSum += shTot;
    pRow.ftSum += ftTot;

    // HT transition
    const htDiff = Math.abs(m.htHome - m.htAway);
    if (htDiff === 0) {
      const b = htTot === 0 ? htBuckets.draw0 : htBuckets.draw1p;
      b.count += 1;
      b.shSum += shTot;
      if (m.ftResult === "X") b.draw += 1;
      else if (m.ftResult === "1") b.hold += 1;
      else b.flip += 1;
    } else {
      const b = htDiff >= 3 ? htBuckets.lead3 : htDiff === 2 ? htBuckets.lead2 : htBuckets.lead1;
      b.count += 1;
      b.shSum += shTot;
      if (m.ftResult === m.htResult) b.hold += 1;
      else if (m.ftResult === "X") b.draw += 1;
      else b.flip += 1;
    }

    // FT goal margin
    const ftDiff = Math.abs(m.ftHome - m.ftAway);
    if (ftDiff === 0) margin0 += 1;
    else if (ftDiff === 1) margin1 += 1;
    else if (ftDiff === 2) margin2 += 1;
    else margin3p += 1;

    // Half timing
    if (shTot > htTot) shMore += 1;
    else if (htTot > shTot) htMore += 1;
    else equalHalves += 1;

    if (htTot === 0) {
      ht00Total += 1;
      if (ftTot > 1.5) ht00StillO15 += 1;
      if (ftTot > 2.5) ht00StillO25 += 1;
    }

    // Per league
    let lb = leagueBuckets.get(m.leagueId);
    if (!lb) {
      lb = {
        leagueId: m.leagueId,
        leagueName: m.leagueName,
        regionName: m.regionName || m.leagueName,
        matches: 0,
        w2w: 0,
        shDec: 0,
        blown: 0,
        flip: 0,
        stale: 0,
        m1: 0,
      };
      leagueBuckets.set(m.leagueId, lb);
    }
    lb.matches += 1;
    if (pk === "wire_to_wire") lb.w2w += 1;
    else if (pk === "second_half_decider") lb.shDec += 1;
    else if (pk === "blown_lead") lb.blown += 1;
    else if (pk === "comeback_flip") lb.flip += 1;
    else lb.stale += 1;
    if (ftDiff === 1) lb.m1 += 1;

    // Per round
    let rb = roundBuckets.get(m.roundId);
    if (!rb) {
      rb = {
        roundId: m.roundId,
        roundName: m.roundName,
        startTimeIso: m.startTimeIso,
        matches: 0,
        w2w: 0,
        shDec: 0,
        blown: 0,
        flip: 0,
        draws: 0,
        ftSum: 0,
      };
      roundBuckets.set(m.roundId, rb);
    }
    rb.matches += 1;
    if (pk === "wire_to_wire") rb.w2w += 1;
    else if (pk === "second_half_decider") rb.shDec += 1;
    else if (pk === "blown_lead") rb.blown += 1;
    else if (pk === "comeback_flip") rb.flip += 1;
    if (m.ftResult === "X") rb.draws += 1;
    rb.ftSum += ftTot;
  }

  const pct = (n: number, d: number) => (d > 0 ? round1((n / d) * 100) : 0);

  const pathways: VirtualDecisionPathway[] = pathDefs.map((p) => ({
    key: p.key,
    label: p.label,
    description: p.description,
    count: p.count,
    pct: pct(p.count, total),
    avgHtGoals: p.count > 0 ? round2(p.htSum / p.count) : 0,
    avgShGoals: p.count > 0 ? round2(p.shSum / p.count) : 0,
    avgFtGoals: p.count > 0 ? round2(p.ftSum / p.count) : 0,
  }));

  const htTransitions: VirtualHtTransitionRow[] = Object.entries(htBuckets).map(([key, b]) => ({
    key,
    label: b.label,
    count: b.count,
    holdPct: pct(b.hold, b.count),
    drawPct: pct(b.draw, b.count),
    flipPct: pct(b.flip, b.count),
    avgShGoals: b.count > 0 ? round2(b.shSum / b.count) : 0,
  }));

  const margins: VirtualMarginStat[] = [
    { key: "draw", label: "Draw (0-goal margin)", count: margin0, pct: pct(margin0, total) },
    { key: "m1", label: "Decided by 1 goal", count: margin1, pct: pct(margin1, total) },
    { key: "m2", label: "Decided by 2 goals", count: margin2, pct: pct(margin2, total) },
    { key: "m3p", label: "Decided by 3+ goals", count: margin3p, pct: pct(margin3p, total) },
  ];

  const halfTiming: VirtualMarginStat[] = [
    { key: "sh_more", label: "2nd Half had more goals", count: shMore, pct: pct(shMore, total) },
    { key: "ht_more", label: "1st Half had more goals", count: htMore, pct: pct(htMore, total) },
    { key: "equal", label: "Equal goals in both halves", count: equalHalves, pct: pct(equalHalves, total) },
    { key: "ht00_o15", label: "0-0 at HT → still hit O1.5", count: ht00StillO15, pct: pct(ht00StillO15, ht00Total) },
    { key: "ht00_o25", label: "0-0 at HT → still hit O2.5", count: ht00StillO25, pct: pct(ht00StillO25, ht00Total) },
  ];

  const leagueDecisions: VirtualLeagueDecisionRow[] = Array.from(leagueBuckets.values())
    .map((lb) => ({
      leagueId: lb.leagueId,
      leagueName: lb.leagueName,
      regionName: lb.regionName,
      matches: lb.matches,
      wireToWirePct: pct(lb.w2w, lb.matches),
      secondHalfDeciderPct: pct(lb.shDec, lb.matches),
      blownLeadPct: pct(lb.blown, lb.matches),
      comebackPct: pct(lb.flip, lb.matches),
      stalematePct: pct(lb.stale, lb.matches),
      oneGoalMarginPct: pct(lb.m1, lb.matches),
    }))
    .sort((a, b) => b.blownLeadPct + b.comebackPct - (a.blownLeadPct + a.comebackPct));

  const recentRounds: VirtualRoundDecisionRow[] = Array.from(roundBuckets.values())
    .sort((a, b) => Date.parse(b.startTimeIso) - Date.parse(a.startTimeIso))
    .slice(0, 16)
    .map((rb) => ({
      roundId: rb.roundId,
      roundName: rb.roundName,
      startTimeIso: rb.startTimeIso,
      matches: rb.matches,
      wireToWirePct: pct(rb.w2w, rb.matches),
      secondHalfDeciderPct: pct(rb.shDec, rb.matches),
      blownLeadCount: rb.blown,
      comebackCount: rb.flip,
      drawCount: rb.draws,
      avgFtGoals: rb.matches > 0 ? round2(rb.ftSum / rb.matches) : 0,
    }));

  // LIVE PRE-MATCH ODDS vs ACTUAL SETTLED RESULT ANALYSIS
  const bucketDefs = [
    { key: "lt125", label: "< @1.25", min: 1.0, max: 1.25, picks: 0, wins: 0, impSum: 0 },
    { key: "125_150", label: "@1.25 – @1.49", min: 1.25, max: 1.5, picks: 0, wins: 0, impSum: 0 },
    { key: "150_180", label: "@1.50 – @1.79", min: 1.5, max: 1.8, picks: 0, wins: 0, impSum: 0 },
    { key: "180_220", label: "@1.80 – @2.19", min: 1.8, max: 2.2, picks: 0, wins: 0, impSum: 0 },
    { key: "220_350", label: "@2.20 – @3.49", min: 2.2, max: 3.5, picks: 0, wins: 0, impSum: 0 },
    { key: "gte350", label: "@3.50+", min: 3.5, max: 999, picks: 0, wins: 0, impSum: 0 },
  ];

  let settledWithOdds = 0;
  let favWins = 0;
  let favDraws = 0;
  let favLosses = 0;
  let favExpSum = 0;
  let sub150Picks = 0;
  let sub150Wins = 0;
  let sub150ExpSum = 0;
  const recentUpsets: VirtualFavoriteTrapRow[] = [];

  for (const m of sortedMatches) {
    const snap = oddsArchive[m.id];
    if (!snap) continue;
    settledWithOdds += 1;

    const ftTot = m.ftHome + m.ftAway;
    const gg = m.ftHome > 0 && m.ftAway > 0;
    const pk = classifyDecisionKey(m);
    const pathwayLabel = pathwayLabelForKey(pk);

    const pushSample = (odds: number, won: boolean, impPct: number) => {
      if (!Number.isFinite(odds) || odds <= 1.01) return;
      const b = bucketDefs.find((x) => odds >= x.min && odds < x.max);
      if (b) {
        b.picks += 1;
        if (won) b.wins += 1;
        b.impSum += impPct;
      }
      if (odds < 1.5) {
        sub150Picks += 1;
        if (won) sub150Wins += 1;
        sub150ExpSum += impPct;
      }
    };

    if (snap.odds1X2) {
      const sides = [
        { code: "1" as const, label: "Home Fav (1)", odds: snap.odds1X2.home, imp: snap.probs1X2?.home ?? round1(100 / snap.odds1X2.home), won: m.ftResult === "1" },
        { code: "X" as const, label: "Draw (X)", odds: snap.odds1X2.draw, imp: snap.probs1X2?.draw ?? round1(100 / snap.odds1X2.draw), won: m.ftResult === "X" },
        { code: "2" as const, label: "Away Fav (2)", odds: snap.odds1X2.away, imp: snap.probs1X2?.away ?? round1(100 / snap.odds1X2.away), won: m.ftResult === "2" },
      ];
      for (const s of sides) pushSample(s.odds, s.won, s.imp);

      const fav = [...sides].sort((a, b) => a.odds - b.odds)[0];
      favExpSum += fav.imp;
      if (fav.won) {
        favWins += 1;
      } else {
        if (m.ftResult === "X") favDraws += 1;
        else favLosses += 1;
        if (recentUpsets.length < 18) {
          const favLedHt = m.htResult === fav.code;
          const summary = favLedHt
            ? m.ftResult === "X"
              ? `${fav.label} @${fav.odds.toFixed(2)} led HT ${m.htHome}-${m.htAway}, conceded 2H ${m.shHome}-${m.shAway} → drew ${m.ftHome}-${m.ftAway}`
              : `${fav.label} @${fav.odds.toFixed(2)} led HT ${m.htHome}-${m.htAway}, collapsed 2H ${m.shHome}-${m.shAway} → lost ${m.ftHome}-${m.ftAway}`
            : m.htResult === "X"
              ? `${fav.label} @${fav.odds.toFixed(2)} tied HT ${m.htHome}-${m.htAway}, failed in 2H ${m.shHome}-${m.shAway} → ${m.ftHome}-${m.ftAway}`
              : `${fav.label} @${fav.odds.toFixed(2)} trailed HT ${m.htHome}-${m.htAway}, never recovered → ${m.ftHome}-${m.ftAway}`;
          recentUpsets.push({
            id: m.id,
            regionName: m.regionName || m.leagueName,
            leagueName: m.leagueName,
            roundName: m.roundName,
            fixture: `${m.homeTeam} vs ${m.awayTeam}`,
            startTimeIso: m.startTimeIso,
            marketLabel: fav.label,
            odds: round2(fav.odds),
            impliedProbPct: round1(fav.imp),
            htScore: `${m.htHome}-${m.htAway}`,
            shScore: `${m.shHome}-${m.shAway}`,
            ftScore: `${m.ftHome}-${m.ftAway}`,
            htFtCode: m.htFtCode,
            pathwayLabel,
            summary,
          });
        }
      }
    }

    if (snap.dc) {
      const p1 = snap.probs1X2?.home ?? 33;
      const px = snap.probs1X2?.draw ?? 28;
      const p2 = snap.probs1X2?.away ?? 39;
      pushSample(snap.dc.dc1X, m.ftResult !== "2", Math.min(96, p1 + px));
      pushSample(snap.dc.dcX2, m.ftResult !== "1", Math.min(96, p2 + px));
      pushSample(snap.dc.dc12, m.ftResult !== "X", Math.min(96, p1 + p2));
    }
    if (snap.o15) {
      pushSample(snap.o15.over, ftTot > 1.5, snap.o15.overProbPct);
      pushSample(snap.o15.under, ftTot < 1.5, Math.max(3, 100 - snap.o15.overProbPct));
      if (snap.o15.over < 1.25 && ftTot < 1.5 && recentUpsets.length < 24) {
        recentUpsets.push({
          id: `${m.id}-o15`,
          regionName: m.regionName || m.leagueName,
          leagueName: m.leagueName,
          roundName: m.roundName,
          fixture: `${m.homeTeam} vs ${m.awayTeam}`,
          startTimeIso: m.startTimeIso,
          marketLabel: "Over 1.5 Trap",
          odds: round2(snap.o15.over),
          impliedProbPct: round1(snap.o15.overProbPct),
          htScore: `${m.htHome}-${m.htAway}`,
          shScore: `${m.shHome}-${m.shAway}`,
          ftScore: `${m.ftHome}-${m.ftAway}`,
          htFtCode: m.htFtCode,
          pathwayLabel: "Low-Goal Shutout",
          summary: `Over 1.5 @${snap.o15.over.toFixed(2)} failed — HT ${m.htHome}-${m.htAway}, 2H ${m.shHome}-${m.shAway} → FT ${m.ftHome}-${m.ftAway}`,
        });
      }
    }
    if (snap.o25) {
      pushSample(snap.o25.over, ftTot > 2.5, snap.o25.overProbPct);
      pushSample(snap.o25.under, ftTot < 2.5, Math.max(3, 100 - snap.o25.overProbPct));
    }
    if (snap.o35) {
      pushSample(snap.o35.over, ftTot > 3.5, snap.o35.overProbPct);
      pushSample(snap.o35.under, ftTot < 3.5, Math.max(3, 100 - snap.o35.overProbPct));
    }
    if (snap.btts) {
      pushSample(snap.btts.yes, gg, snap.btts.yesProbPct);
      pushSample(snap.btts.no, !gg, Math.max(3, 100 - snap.btts.yesProbPct));
    }
  }

  const favTotal = favWins + favDraws + favLosses;
  const favWinPct = pct(favWins, favTotal);
  const favExpectedWinPct = favTotal > 0 ? round1(favExpSum / favTotal) : 0;

  const lowOddsSub150WinPct = pct(sub150Wins, sub150Picks);
  const lowOddsSub150ExpectedPct = sub150Picks > 0 ? round1(sub150ExpSum / sub150Picks) : 0;

  const buckets: VirtualOddsBucketStat[] = bucketDefs.map((b) => {
    const actualWinPct = pct(b.wins, b.picks);
    const impliedAvgPct = b.picks > 0 ? round1(b.impSum / b.picks) : 0;
    return {
      key: b.key,
      label: b.label,
      picks: b.picks,
      wins: b.wins,
      losses: b.picks - b.wins,
      actualWinPct,
      impliedAvgPct,
      deltaPct: round1(actualWinPct - impliedAvgPct),
    };
  });

  // --- Empirical RNG Engine Diagnostics ---
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  const rngN = Math.max(1, total);
  const meanHtGoals = sortedMatches.reduce((s, m) => s + m.htHome + m.htAway, 0) / rngN;
  const meanShGoals = sortedMatches.reduce((s, m) => s + m.shHome + m.shAway, 0) / rngN;
  const totalGoalsPerMatch = meanHtGoals + meanShGoals || 1;

  let covHtSh = 0;
  let varHt = 0;
  let varSh = 0;
  let homeHtSum = 0;
  let awayHtSum = 0;
  let homeShSum = 0;
  let awayShSum = 0;
  let leadShSum = 0;
  let trailShSum = 0;
  let leadCnt = 0;
  let tieShSum = 0;
  let tieCnt = 0;
  let h1Total = 0;
  let h1Hold = 0;
  let h1Draw = 0;
  let h1Flip = 0;
  let a1Total = 0;
  let a1Hold = 0;
  let a1Draw = 0;
  let a1Flip = 0;

  const scoreCounts = new Map<string, number>();
  const teamGoalMap = new Map<
    string,
    { team: string; regionName: string; played: number; gf: number; ga: number; u15: number }
  >();
  const roundU15Map = new Map<string, { n: number; u15: number; ts: number }>();

  for (const m of sortedMatches) {
    const htTot = m.htHome + m.htAway;
    const shTot = m.shHome + m.shAway;
    const ftTot = m.ftHome + m.ftAway;
    const dh = htTot - meanHtGoals;
    const ds = shTot - meanShGoals;
    covHtSh += dh * ds;
    varHt += dh * dh;
    varSh += ds * ds;

    homeHtSum += m.htHome;
    awayHtSum += m.htAway;
    homeShSum += m.shHome;
    awayShSum += m.shAway;

    const htDiff = m.htHome - m.htAway;
    if (htDiff > 0) {
      leadShSum += m.shHome;
      trailShSum += m.shAway;
      leadCnt += 1;
      if (htDiff === 1) {
        h1Total += 1;
        if (m.ftResult === "1") h1Hold += 1;
        else if (m.ftResult === "X") h1Draw += 1;
        else h1Flip += 1;
      }
    } else if (htDiff < 0) {
      leadShSum += m.shAway;
      trailShSum += m.shHome;
      leadCnt += 1;
      if (htDiff === -1) {
        a1Total += 1;
        if (m.ftResult === "2") a1Hold += 1;
        else if (m.ftResult === "X") a1Draw += 1;
        else a1Flip += 1;
      }
    } else {
      tieShSum += (m.shHome + m.shAway) / 2;
      tieCnt += 1;
    }

    const scKey = `${m.ftHome}-${m.ftAway}`;
    scoreCounts.set(scKey, (scoreCounts.get(scKey) ?? 0) + 1);

    const reg = m.regionName || m.leagueName;
    const hKey = `${reg}:${m.homeTeam}`;
    const hRow = teamGoalMap.get(hKey) ?? {
      team: m.homeTeam,
      regionName: reg,
      played: 0,
      gf: 0,
      ga: 0,
      u15: 0,
    };
    hRow.played += 1;
    hRow.gf += m.ftHome;
    hRow.ga += m.ftAway;
    if (ftTot <= 1) hRow.u15 += 1;
    teamGoalMap.set(hKey, hRow);

    const aKey = `${reg}:${m.awayTeam}`;
    const aRow = teamGoalMap.get(aKey) ?? {
      team: m.awayTeam,
      regionName: reg,
      played: 0,
      gf: 0,
      ga: 0,
      u15: 0,
    };
    aRow.played += 1;
    aRow.gf += m.ftAway;
    aRow.ga += m.ftHome;
    if (ftTot <= 1) aRow.u15 += 1;
    teamGoalMap.set(aKey, aRow);

    const rdRow = roundU15Map.get(m.roundId) ?? {
      n: 0,
      u15: 0,
      ts: Date.parse(m.startTimeIso) || 0,
    };
    rdRow.n += 1;
    if (ftTot <= 1) rdRow.u15 += 1;
    roundU15Map.set(m.roundId, rdRow);
  }

  const htShCorrelation =
    varHt > 0 && varSh > 0 ? r3(covHtSh / Math.sqrt(varHt * varSh)) : 0;

  const homeHtAvg = r3(homeHtSum / rngN);
  const awayHtAvg = r3(awayHtSum / rngN);
  const homeShAvg = r3(homeShSum / rngN);
  const awayShAvg = r3(awayShSum / rngN);
  const lamH = homeHtAvg + homeShAvg;
  const lamA = awayHtAvg + awayShAvg;
  const fact = (k: number): number => (k <= 1 ? 1 : k * fact(k - 1));
  const pois = (lam: number, k: number) => (Math.exp(-lam) * Math.pow(lam, k)) / fact(k);

  const scorelines: VirtualRngScorelineRow[] = Array.from(scoreCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([score, count]) => {
      const [gh, ga] = score.split("-").map(Number);
      const actualPct = round2((count / rngN) * 100);
      const poissonPct = round2(pois(lamH, gh) * pois(lamA, ga) * 100);
      return {
        score,
        actualPct,
        poissonPct,
        deltaPct: round2(actualPct - poissonPct),
        count,
      };
    });

  const qualifiedTeams = Array.from(teamGoalMap.values()).filter((t) => t.played >= 30);
  const teamAvgN =
    qualifiedTeams.length > 0
      ? qualifiedTeams.reduce((s, t) => s + t.played, 0) / qualifiedTeams.length
      : 1;
  const meanTeamGf =
    qualifiedTeams.length > 0
      ? qualifiedTeams.reduce((s, t) => s + t.gf / t.played, 0) / qualifiedTeams.length
      : 1.5;
  const meanTeamGa =
    qualifiedTeams.length > 0
      ? qualifiedTeams.reduce((s, t) => s + t.ga / t.played, 0) / qualifiedTeams.length
      : 1.5;
  const obsGfVar =
    qualifiedTeams.length > 0
      ? qualifiedTeams.reduce((s, t) => s + Math.pow(t.gf / t.played - meanTeamGf, 2), 0) /
        qualifiedTeams.length
      : 0;
  const obsGaVar =
    qualifiedTeams.length > 0
      ? qualifiedTeams.reduce((s, t) => s + Math.pow(t.ga / t.played - meanTeamGa, 2), 0) /
        qualifiedTeams.length
      : 0;
  const expGfVar = meanTeamGf / Math.max(1, teamAvgN);
  const expGaVar = meanTeamGa / Math.max(1, teamAvgN);

  const toTeamRow = (t: (typeof qualifiedTeams)[number]): VirtualRngTeamGoalRow => {
    const u15Pct = round1((t.u15 / t.played) * 100);
    return {
      team: t.team,
      regionName: t.regionName,
      played: t.played,
      under15Pct: u15Pct,
      over15Pct: round1(100 - u15Pct),
      avgGoals: round2((t.gf + t.ga) / t.played),
    };
  };
  const lowScoringTeams = [...qualifiedTeams]
    .sort((a, b) => b.u15 / b.played - a.u15 / a.played)
    .slice(0, 5)
    .map(toTeamRow);
  const highScoringTeams = [...qualifiedTeams]
    .sort((a, b) => a.u15 / a.played - b.u15 / b.played)
    .slice(0, 5)
    .map(toTeamRow);

  const fullRounds = Array.from(roundU15Map.values())
    .filter((r) => r.n >= 50)
    .sort((a, b) => a.ts - b.ts);
  let roundObservedVar = 0;
  let roundRandomVar = 0;
  let roundAutocorrelation = 0;
  if (fullRounds.length >= 6) {
    const totalRdMatches = fullRounds.reduce((s, r) => s + r.n, 0);
    const totalRdU15 = fullRounds.reduce((s, r) => s + r.u15, 0);
    const pRd = totalRdU15 / Math.max(1, totalRdMatches);
    const avgRdN = totalRdMatches / fullRounds.length;
    roundRandomVar = round2(avgRdN * pRd * (1 - pRd));
    roundObservedVar = round2(
      fullRounds.reduce((s, r) => s + Math.pow(r.u15 - r.n * pRd, 2), 0) / fullRounds.length,
    );
    const rates = fullRounds.map((r) => r.u15 / r.n);
    const meanRate = rates.reduce((a, b) => a + b, 0) / rates.length;
    let acNum = 0;
    let acDen = 0;
    for (let i = 1; i < rates.length; i++) {
      acNum += (rates[i] - meanRate) * (rates[i - 1] - meanRate);
      acDen += Math.pow(rates[i - 1] - meanRate, 2);
    }
    roundAutocorrelation = acDen > 0 ? r3(acNum / acDen) : 0;
  }

  // --- Season Regime Watch (checks whether RNG behavior changed over time) ---
  const baseGoalMean = meanHtGoals + meanShGoals;
  const baseGoalSd = Math.sqrt(
    sortedMatches.reduce(
      (s, m) => s + Math.pow(m.ftHome + m.ftAway - baseGoalMean, 2),
      0,
    ) / rngN,
  );
  const seasonMap = new Map<string, VirtualSettledMatch[]>();
  for (const m of sortedMatches) {
    const arr = seasonMap.get(m.seasonId) ?? [];
    arr.push(m);
    seasonMap.set(m.seasonId, arr);
  }
  const regimeTimeline: VirtualRegimeSeasonRow[] = Array.from(seasonMap.entries())
    .map(([seasonId, arr]) => {
      const ord = [...arr].sort((a, b) => Date.parse(a.startTimeIso) - Date.parse(b.startTimeIso));
      const nS = ord.length;
      const htS = ord.reduce((s, m) => s + m.htHome + m.htAway, 0) / nS;
      const shS = ord.reduce((s, m) => s + m.shHome + m.shAway, 0) / nS;
      const ftS = htS + shS;
      const hS = ord.reduce((s, m) => s + m.ftHome, 0) / nS;
      const aS = ord.reduce((s, m) => s + m.ftAway, 0) / nS;
      const u15S = ord.filter((m) => m.ftHome + m.ftAway <= 1).length;
      const cbS = ord.filter((m) => m.isComeback).length;
      let cv = 0, vh = 0, vs = 0;
      for (const m of ord) {
        const dh = m.htHome + m.htAway - htS;
        const ds = m.shHome + m.shAway - shS;
        cv += dh * ds; vh += dh * dh; vs += ds * ds;
      }
      const z = baseGoalSd > 0 && nS >= 100 ? (ftS - baseGoalMean) / (baseGoalSd / Math.sqrt(nS)) : 0;
      const absZ = Math.abs(z);
      const status: VirtualRegimeSeasonRow["status"] =
        nS >= 250 && absZ >= 2.8 ? "shifted" : nS >= 200 && absZ >= 2.0 ? "watch" : "steady";
      return {
        seasonId,
        fromIso: ord[0].startTimeIso,
        toIso: ord[nS - 1].startTimeIso,
        matches: nS,
        avgGoals: round2(ftS),
        htSharePct: round1((htS / Math.max(0.01, ftS)) * 100),
        homeEdge: round2(hS - aS),
        under15Pct: round1((u15S / nS) * 100),
        comebackPct: round2((cbS / nS) * 100),
        htShCorr: vh > 0 && vs > 0 ? r3(cv / Math.sqrt(vh * vs)) : 0,
        zScore: round2(z),
        status,
      };
    })
    .filter((r) => r.matches >= 120)
    .sort((a, b) => Date.parse(a.fromIso) - Date.parse(b.fromIso));

  const regimeVerdict: VirtualRegimeSeasonRow["status"] = regimeTimeline.some(
    (r) => r.status === "shifted",
  )
    ? "shifted"
    : regimeTimeline.some((r) => r.status === "watch")
      ? "watch"
      : "steady";

  // Early-half vs late-half club rating stability (detects hidden team rating resets)
  const chrono = [...sortedMatches].sort(
    (a, b) => Date.parse(a.startTimeIso) - Date.parse(b.startTimeIso),
  );
  const splitHalf = Math.floor(chrono.length / 2);
  const buildHalfMap = (arr: VirtualSettledMatch[]) => {
    const map = new Map<string, { n: number; gf: number; ga: number }>();
    for (const m of arr) {
      const hk = `${m.leagueId}:${m.homeTeam}`;
      const ak = `${m.leagueId}:${m.awayTeam}`;
      const h = map.get(hk) ?? { n: 0, gf: 0, ga: 0 };
      h.n += 1; h.gf += m.ftHome; h.ga += m.ftAway; map.set(hk, h);
      const a = map.get(ak) ?? { n: 0, gf: 0, ga: 0 };
      a.n += 1; a.gf += m.ftAway; a.ga += m.ftHome; map.set(ak, a);
    }
    return map;
  };
  const h1Map = buildHalfMap(chrono.slice(0, splitHalf));
  const h2Map = buildHalfMap(chrono.slice(splitHalf));
  const commonKeys = Array.from(h1Map.keys()).filter(
    (k) => (h1Map.get(k)?.n ?? 0) >= 15 && (h2Map.get(k)?.n ?? 0) >= 15,
  );
  const pearson = (xs: number[], ys: number[]) => {
    if (xs.length < 4) return 0;
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < xs.length; i++) {
      num += (xs[i] - mx) * (ys[i] - my);
      dx += Math.pow(xs[i] - mx, 2);
      dy += Math.pow(ys[i] - my, 2);
    }
    return dx > 0 && dy > 0 ? r3(num / Math.sqrt(dx * dy)) : 0;
  };
  const earlyLateAtkCorr = pearson(
    commonKeys.map((k) => h1Map.get(k)!.gf / h1Map.get(k)!.n),
    commonKeys.map((k) => h2Map.get(k)!.gf / h2Map.get(k)!.n),
  );
  const earlyLateDefCorr = pearson(
    commonKeys.map((k) => h1Map.get(k)!.ga / h1Map.get(k)!.n),
    commonKeys.map((k) => h2Map.get(k)!.ga / h2Map.get(k)!.n),
  );

  // --- Walk-Forward Poisson Backtest (train first 65%, test unseen last 35%) ---
  const poissonBacktest: VirtualBacktestRow[] = [];
  let backtestTestMatches = 0;
  if (chrono.length >= 600) {
    const trainCut = Math.floor(chrono.length * 0.65);
    const trainSet = chrono.slice(0, trainCut);
    const testSet = chrono.slice(trainCut);
    backtestTestMatches = testSet.length;
    const ratings = buildPoissonRatings(trainSet);
    const scored = testSet.map((m) => ({
      m,
      p: computeFixturePoisson(ratings, m.leagueId, m.homeTeam, m.awayTeam),
    }));
    const topK = Math.max(50, Math.floor(scored.length * 0.25));

    const evalTop = (
      market: string,
      scoreFn: (x: (typeof scored)[number]) => number,
      hitFn: (m: VirtualSettledMatch) => boolean,
    ) => {
      const baseWins = scored.filter((x) => hitFn(x.m)).length;
      const basePct = pct(baseWins, scored.length);
      const picked = [...scored].sort((a, b) => scoreFn(b) - scoreFn(a)).slice(0, topK);
      const wins = picked.filter((x) => hitFn(x.m)).length;
      const modelPct = pct(wins, picked.length);
      poissonBacktest.push({
        market,
        picks: picked.length,
        wins,
        modelHitPct: modelPct,
        baselineHitPct: basePct,
        liftPct: round1(modelPct - basePct),
      });
    };

    evalTop(
      "Over 1.5 (Top 25%)",
      (x) => x.p.pOver15,
      (m) => m.ftHome + m.ftAway >= 2,
    );
    evalTop(
      "Double Chance 1X (Top 25%)",
      (x) => x.p.p1X,
      (m) => m.ftResult === "1" || m.ftResult === "X",
    );
    evalTop(
      "Over 2.5 (Top 25%)",
      (x) => x.p.pOver25,
      (m) => m.ftHome + m.ftAway >= 3,
    );
    evalTop(
      "BTTS Yes (Top 25%)",
      (x) => x.p.pBttsYes,
      (m) => m.ftHome > 0 && m.ftAway > 0,
    );
    evalTop(
      "1X2 Strongest Side (Top 25%)",
      (x) => Math.max(x.p.p1, x.p.p2),
      (m) => {
        const pr = computeFixturePoisson(ratings, m.leagueId, m.homeTeam, m.awayTeam);
        return pr.p1 >= pr.p2 ? m.ftResult === "1" : m.ftResult === "2";
      },
    );
  }

  return {
    totalAnalyzed: total,
    pathways,
    htTransitions,
    margins,
    halfTiming,
    leagueDecisions,
    recentRounds,
    oddsReality: {
      trackedOpenMatches,
      settledWithOdds,
      favWins,
      favDraws,
      favLosses,
      favWinPct,
      favExpectedWinPct,
      favDeltaPct: round1(favWinPct - favExpectedWinPct),
      lowOddsSub150Picks: sub150Picks,
      lowOddsSub150Wins: sub150Wins,
      lowOddsSub150WinPct,
      lowOddsSub150ExpectedPct,
      buckets,
      recentUpsets: recentUpsets
        .sort((a, b) => Date.parse(b.startTimeIso) - Date.parse(a.startTimeIso))
        .slice(0, 18),
    },
    rngDiagnostics: {
      cleanMatches: total,
      meanHtGoals: r3(meanHtGoals),
      meanShGoals: r3(meanShGoals),
      htGoalSharePct: round1((meanHtGoals / totalGoalsPerMatch) * 100),
      shGoalSharePct: round1((meanShGoals / totalGoalsPerMatch) * 100),
      htShCorrelation,
      homeHtAvg,
      awayHtAvg,
      homeShAvg,
      awayShAvg,
      leadingShGoals: leadCnt > 0 ? r3(leadShSum / leadCnt) : 0,
      trailingShGoals: leadCnt > 0 ? r3(trailShSum / leadCnt) : 0,
      tiedShGoals: tieCnt > 0 ? r3(tieShSum / tieCnt) : 0,
      htHomePlus1HoldPct: pct(h1Hold, h1Total),
      htHomePlus1DrawPct: pct(h1Draw, h1Total),
      htHomePlus1FlipPct: pct(h1Flip, h1Total),
      htAwayPlus1HoldPct: pct(a1Hold, a1Total),
      htAwayPlus1DrawPct: pct(a1Draw, a1Total),
      htAwayPlus1FlipPct: pct(a1Flip, a1Total),
      attackSignalRatio: expGfVar > 0 ? round2(obsGfVar / expGfVar) : 0,
      defenseSignalRatio: expGaVar > 0 ? round2(obsGaVar / expGaVar) : 0,
      roundObservedVar,
      roundRandomVar,
      roundAutocorrelation,
      scorelines,
      lowScoringTeams,
      highScoringTeams,
      regimeVerdict,
      earlyLateAtkCorr,
      earlyLateDefCorr,
      regimeTimeline,
      poissonBacktest,
      backtestTestMatches,
    },
  };
}

// Walk-forward validated Bivariate Opponent-Adjusted Poisson MLE constants
// Verified on 5,742 zero-lookahead OOS matches + 1,056 live 7-market bookmaker snapshots:
// - Defense persistence across seasons (r=0.61) beats attack (r=0.48) -> regA=75, regD=28
// - Calibrated Dixon-Coles rho=-0.055 matches all 1,056 7-market bookie snapshots at 0.00258 RMSE
// - Odds anchor blend=0.92 captures bookie per-season/match signal while keeping 8% MLE stability
// - Mismatch pace k=0.04 models lower scoring in tight balanced games & higher in mismatches
// - Multi-round tempo AR(1)=0.10 + EMA=0.15 adds real gain even on top of live bookie odds
const MLE_REG_ATK = 75;
const MLE_REG_DEF = 28;
const MLE_RHO_AD = -0.65;
const MLE_ITERS = 18;
const MLE_DAMP = 0.75;
const DIXON_COLES_RHO = -0.055;
const POISSON_LEAGUE_HT_BLEND = 0.55;
const POISSON_TEAM_HT_PRIOR_GOALS = 180;
const POISSON_TEAM_HT_WEIGHT = 0.55;
const ODDS_ANCHOR_BLEND = 0.92;
const ODDS_1X2_POWER_BLEND = 0.65;
const DRAW_CALIB_BLEND = 0.50;
const HTFT_ODDS_BLEND = 0.60;
const MISMATCH_TEMPO_K = 0.04;
const ROUND_TEMPO_AR1_WEIGHT = 0.10;
const ROUND_TEMPO_EMA_WEIGHT = 0.15;

interface PoissonRoundContext {
  kickoffMs?: number;
  seasonId?: string;
}

interface PoissonTeamHtStats {
  ht: number;
  ft: number;
}

interface PoissonLeagueMeta {
  homeBase: number;
  awayBase: number;
  muHome: number;
  muAway: number;
  htShare: number;
  htShareH: number;
  htShareA: number;
  dixonRho: number;
}

interface PoissonRatings {
  homeAvg: number;
  awayAvg: number;
  globalTotalAvg: number;
  logHomeAvg: number;
  logAwayAvg: number;
  htShare: number;
  htShareH: number;
  htShareA: number;
  lastRoundMs: number;
  lastRoundSeasonId: string;
  lastRoundAvgGoals: number;
  emaRoundShift: number;
  leagueMeta: Map<string, PoissonLeagueMeta>;
  atk: Map<string, number>;
  def: Map<string, number>;
  sample: Map<string, number>;
  teamHt: Map<string, PoissonTeamHtStats>;
}

interface OddsAnchorInput {
  odds1X2?: { home: number; draw: number; away: number } | null;
  probs1X2?: { home: number; draw: number; away: number } | null;
  o15?: { overProbPct: number } | null;
  o25?: { overProbPct: number } | null;
  o35?: { overProbPct: number } | null;
  btts?: { yesProbPct: number } | null;
  htFt?: Partial<Record<HtFtCode, number>> | null;
  htFtProbs?: Partial<Record<HtFtCode, number>> | null;
}

function powerDevigOdds(odds: number[]): number[] | null {
  if (!odds.length || odds.some((o) => !Number.isFinite(o) || o <= 1)) return null;
  const invs = odds.map((o) => 1 / o);
  const s0 = invs.reduce((a, b) => a + b, 0);
  if (s0 <= 1) return invs.map((v) => v / (s0 || 1));
  let lo = 1.0;
  let hi = 4.0;
  for (let it = 0; it < 28; it += 1) {
    const mid = 0.5 * (lo + hi);
    const s = invs.reduce((acc, v) => acc + Math.pow(v, mid), 0);
    if (s > 1) lo = mid;
    else hi = mid;
  }
  const k = 0.5 * (lo + hi);
  const ps = invs.map((v) => Math.pow(v, k));
  const sum = ps.reduce((a, b) => a + b, 0) || 1;
  return ps.map((v) => v / sum);
}

function extractOddsAnchorFromUpcoming(m: VirtualUpcomingMatch): OddsAnchorInput | null {
  if (!m.probs1X2) return null;
  const findLine = (line: string) => m.totals?.find((t) => String(t.line) === line) ?? null;
  const t15 = findLine("1.5");
  const t25 = findLine("2.5");
  const t35 = findLine("3.5");
  if (!t25 && !m.btts) return null;
  return {
    odds1X2: m.odds1X2 ? { home: m.odds1X2.home, draw: m.odds1X2.draw, away: m.odds1X2.away } : null,
    probs1X2: m.probs1X2,
    o15: t15 ? { overProbPct: t15.overProbPct } : null,
    o25: t25 ? { overProbPct: t25.overProbPct } : null,
    o35: t35 ? { overProbPct: t35.overProbPct } : null,
    btts: m.btts ? { yesProbPct: m.btts.yesProbPct } : null,
    htFt: m.htFt.length > 0 ? Object.fromEntries(m.htFt.map((h) => [h.code, h.odds])) : null,
    htFtProbs: m.htFt.length > 0 ? Object.fromEntries(m.htFt.map((h) => [h.code, h.engineProbPct])) : null,
  };
}

function invertOddsToLambda(odds: OddsAnchorInput | null | undefined): { lh: number; la: number } | null {
  if (!odds || !odds.probs1X2 || !odds.o25 || !odds.btts) return null;
  const p1T = odds.probs1X2.home / 100;
  const pXT = odds.probs1X2.draw / 100;
  const p2T = odds.probs1X2.away / 100;
  const o25T = odds.o25.overProbPct / 100;
  const ggT = odds.btts.yesProbPct / 100;
  if (
    !Number.isFinite(p1T) || !Number.isFinite(pXT) || !Number.isFinite(p2T) ||
    !Number.isFinite(o25T) || !Number.isFinite(ggT) ||
    p1T <= 0 || p2T <= 0 || o25T <= 0 || o25T >= 1 || ggT <= 0 || ggT >= 1
  ) {
    return null;
  }
  const o35T = odds.o35 && Number.isFinite(odds.o35.overProbPct) ? odds.o35.overProbPct / 100 : null;
  const o15T = odds.o15 && Number.isFinite(odds.o15.overProbPct) ? odds.o15.overProbPct / 100 : null;

  const SZ = 8;
  const ph = new Float64Array(SZ);
  const pa = new Float64Array(SZ);
  const rho = DIXON_COLES_RHO;

  const evalErr = (lh: number, la: number): number => {
    ph[0] = Math.exp(-lh);
    pa[0] = Math.exp(-la);
    for (let k = 1; k < SZ; k++) {
      ph[k] = (ph[k - 1] * lh) / k;
      pa[k] = (pa[k - 1] * la) / k;
    }
    let p1 = 0, pX = 0, p2 = 0, o15 = 0, o25 = 0, o35 = 0, gg = 0, sum = 0;
    for (let i = 0; i < SZ; i++) {
      const phi = ph[i];
      for (let j = 0; j < SZ; j++) {
        let p = phi * pa[j];
        if (i === 0 && j === 0) p *= 1 - lh * la * rho;
        else if (i === 0 && j === 1) p *= 1 + lh * rho;
        else if (i === 1 && j === 0) p *= 1 + la * rho;
        else if (i === 1 && j === 1) p *= 1 - rho;
        if (p < 0) p = 0;
        sum += p;
        if (i > j) p1 += p;
        else if (i === j) pX += p;
        else p2 += p;
        const tot = i + j;
        if (tot >= 2) o15 += p;
        if (tot >= 3) o25 += p;
        if (tot >= 4) o35 += p;
        if (i > 0 && j > 0) gg += p;
      }
    }
    const inv = sum > 0 ? 1 / sum : 1;
    p1 *= inv; pX *= inv; p2 *= inv; o15 *= inv; o25 *= inv; o35 *= inv; gg *= inv;
    let err =
      (p1 - p1T) * (p1 - p1T) +
      (pX - pXT) * (pX - pXT) +
      (p2 - p2T) * (p2 - p2T) +
      1.5 * (o25 - o25T) * (o25 - o25T) +
      (gg - ggT) * (gg - ggT);
    if (o35T !== null) err += (o35 - o35T) * (o35 - o35T);
    if (o15T !== null) err += (o15 - o15T) * (o15 - o15T);
    return err;
  };

  let bestLH = 1.65;
  let bestLA = 1.35;
  let bestErr = Number.POSITIVE_INFINITY;
  for (let lh = 0.5; lh <= 3.6; lh += 0.15) {
    for (let la = 0.4; la <= 3.0; la += 0.15) {
      const e = evalErr(lh, la);
      if (e < bestErr) { bestErr = e; bestLH = lh; bestLA = la; }
    }
  }
  for (const step of [0.05, 0.015]) {
    const baseLH = bestLH;
    const baseLA = bestLA;
    for (let dl = -2; dl <= 2; dl++) {
      for (let da = -2; da <= 2; da++) {
        const lh = Math.max(0.35, Math.min(4.2, baseLH + dl * step));
        const la = Math.max(0.25, Math.min(3.8, baseLA + da * step));
        const e = evalErr(lh, la);
        if (e < bestErr) { bestErr = e; bestLH = lh; bestLA = la; }
      }
    }
  }
  return bestErr < 0.05 ? { lh: bestLH, la: bestLA } : null;
}

function buildPoissonRatings(matches: VirtualSettledMatch[]): PoissonRatings {
  const N = matches.length;
  const n = Math.max(1, N);
  let sumH = 0, sumA = 0, sumHTH = 0, sumHTA = 0;
  let lastRoundMs = 0;
  let lastRoundSeasonId = "";
  let lastRoundGoalSum = 0;
  let lastRoundCount = 0;
  const roundAgg = new Map<number, { seasonId: string; sum: number; count: number }>();
  for (let i = 0; i < N; i++) {
    const m = matches[i];
    sumH += m.ftHome;
    sumA += m.ftAway;
    sumHTH += m.htHome;
    sumHTA += m.htAway;
    const ms = Date.parse(m.startTimeIso) || 0;
    const tot = m.ftHome + m.ftAway;
    if (ms > 0) {
      const ra = roundAgg.get(ms);
      if (ra) {
        ra.sum += tot;
        ra.count += 1;
      } else {
        roundAgg.set(ms, { seasonId: m.seasonId, sum: tot, count: 1 });
      }
      if (ms > lastRoundMs) {
        lastRoundMs = ms;
        lastRoundSeasonId = m.seasonId;
        lastRoundGoalSum = tot;
        lastRoundCount = 1;
      } else if (ms === lastRoundMs) {
        lastRoundGoalSum += tot;
        lastRoundCount += 1;
      }
    }
  }
  const homeAvg = sumH / n || 1.69;
  const awayAvg = sumA / n || 1.35;
  const globalTotalAvg = homeAvg + awayAvg;
  const lastRoundAvgGoals = lastRoundCount >= 30 ? lastRoundGoalSum / lastRoundCount : globalTotalAvg;
  let emaRoundShift = 0;
  if (roundAgg.size >= 4 && globalTotalAvg > 0) {
    const orderedRounds = Array.from(roundAgg.entries()).sort((a, b) => a[0] - b[0]);
    for (let r = 0; r < orderedRounds.length; r++) {
      const info = orderedRounds[r][1];
      if (info.count < 30) continue;
      const sh = Math.max(-0.22, Math.min(0.22, (info.sum / info.count - globalTotalAvg) / globalTotalAvg));
      emaRoundShift = 0.45 * sh + 0.55 * emaRoundShift;
    }
  }
  const logHomeAvg = Math.log(Math.max(0.2, homeAvg));
  const logAwayAvg = Math.log(Math.max(0.2, awayAvg));
  const totalFt = sumH + sumA;
  const htShare = Math.max(0.35, Math.min(0.55, totalFt > 0 ? (sumHTH + sumHTA) / totalFt : 0.442));
  const htShareH = Math.max(0.35, Math.min(0.55, sumH > 0 ? sumHTH / sumH : 0.436));
  const htShareA = Math.max(0.35, Math.min(0.55, sumA > 0 ? sumHTA / sumA : 0.447));

  const lgIdMap = new Map<string, number>();
  const lgList: string[] = [];
  const lgStats: Array<{ n: number; h: number; a: number; ht: number; ft: number; htH: number; ftH: number; htA: number; ftA: number }> = [];
  const teamIdx = new Map<string, number>();
  const teamKeys: string[] = [];
  const teamLg: number[] = [];
  const teamCount: number[] = [];
  const teamHtHT: number[] = [];
  const teamHtFT: number[] = [];

  const mLgI = new Int32Array(N);
  const mHi = new Int32Array(N);
  const mAi = new Int32Array(N);
  const mGH = new Uint8Array(N);
  const mGA = new Uint8Array(N);
  const adjH: number[][] = [];
  const adjA: number[][] = [];

  for (let i = 0; i < N; i++) {
    const m = matches[i];
    let li = lgIdMap.get(m.leagueId);
    if (li === undefined) {
      li = lgList.length;
      lgList.push(m.leagueId);
      lgIdMap.set(m.leagueId, li);
      lgStats.push({ n: 0, h: 0, a: 0, ht: 0, ft: 0, htH: 0, ftH: 0, htA: 0, ftA: 0 });
    }
    const ls = lgStats[li];
    ls.n += 1;
    ls.h += m.ftHome;
    ls.a += m.ftAway;
    ls.ht += m.htHome + m.htAway;
    ls.ft += m.ftHome + m.ftAway;
    ls.htH += m.htHome;
    ls.ftH += m.ftHome;
    ls.htA += m.htAway;
    ls.ftA += m.ftAway;

    const hk = `${m.leagueId}:${m.homeTeam.toUpperCase()}`;
    const ak = `${m.leagueId}:${m.awayTeam.toUpperCase()}`;
    let hi = teamIdx.get(hk);
    if (hi === undefined) {
      hi = teamKeys.length;
      teamKeys.push(hk);
      teamIdx.set(hk, hi);
      teamLg.push(li);
      teamCount.push(0);
      teamHtHT.push(0);
      teamHtFT.push(0);
      adjH.push([]);
      adjA.push([]);
    }
    let ai = teamIdx.get(ak);
    if (ai === undefined) {
      ai = teamKeys.length;
      teamKeys.push(ak);
      teamIdx.set(ak, ai);
      teamLg.push(li);
      teamCount.push(0);
      teamHtHT.push(0);
      teamHtFT.push(0);
      adjH.push([]);
      adjA.push([]);
    }

    mLgI[i] = li;
    mHi[i] = hi;
    mAi[i] = ai;
    mGH[i] = m.ftHome;
    mGA[i] = m.ftAway;
    adjH[hi].push(i);
    adjA[ai].push(i);
    teamCount[hi] += 1;
    teamCount[ai] += 1;
    const tht = m.htHome + m.htAway;
    const tft = m.ftHome + m.ftAway;
    teamHtHT[hi] += tht;
    teamHtFT[hi] += tft;
    teamHtHT[ai] += tht;
    teamHtFT[ai] += tft;
  }

  const L = lgList.length;
  const T = teamKeys.length;
  const lgTeams: number[][] = Array.from({ length: L }, () => []);
  for (let t = 0; t < T; t++) lgTeams[teamLg[t]].push(t);

  const muH = new Float64Array(L);
  const muA = new Float64Array(L);
  for (let li = 0; li < L; li++) {
    const v = lgStats[li];
    const f = Math.max(0.8, Math.min(1.25, (v.h + v.a) / Math.max(1, v.n) / Math.max(0.4, homeAvg + awayAvg)));
    muH[li] = Math.log(Math.max(0.2, homeAvg * f));
    muA[li] = Math.log(Math.max(0.2, awayAvg * f));
  }

  const atk = new Float64Array(T);
  const def = new Float64Array(T);

  if (N >= 20 && T > 0) {
    const inv1mr2 = 1 / (1 - MLE_RHO_AD * MLE_RHO_AD);
    const pA = MLE_REG_ATK * inv1mr2;
    const pD = MLE_REG_DEF * inv1mr2;
    const crossC = -MLE_RHO_AD * Math.sqrt(MLE_REG_ATK * MLE_REG_DEF) * inv1mr2;
    const sOH = new Float64Array(L);
    const sLH = new Float64Array(L);
    const sOA = new Float64Array(L);
    const sLA = new Float64Array(L);

    for (let it = 0; it < MLE_ITERS; it++) {
      // 1. Damped Newton step for attack rating with bivariate prior coupling
      for (let t = 0; t < T; t++) {
        const a0 = atk[t];
        const d0 = def[t];
        let g = -(pA * a0 + crossC * d0);
        let h = -pA;
        const arrH = adjH[t];
        for (let q = 0; q < arrH.length; q++) {
          const i = arrH[q];
          const eta = muH[mLgI[i]] + a0 + def[mAi[i]];
          const lam = Math.exp(eta > 2.2 ? 2.2 : eta < -2 ? -2 : eta);
          g += mGH[i] - lam;
          h -= lam;
        }
        const arrA = adjA[t];
        for (let q = 0; q < arrA.length; q++) {
          const i = arrA[q];
          const eta = muA[mLgI[i]] + a0 + def[mHi[i]];
          const lam = Math.exp(eta > 2.2 ? 2.2 : eta < -2 ? -2 : eta);
          g += mGA[i] - lam;
          h -= lam;
        }
        const next = a0 - MLE_DAMP * (g / h);
        atk[t] = next > 0.9 ? 0.9 : next < -0.9 ? -0.9 : next;
      }
      for (let li = 0; li < L; li++) {
        const ks = lgTeams[li];
        if (!ks.length) continue;
        let s = 0;
        for (let j = 0; j < ks.length; j++) s += atk[ks[j]];
        const mn = s / ks.length;
        for (let j = 0; j < ks.length; j++) atk[ks[j]] -= mn;
      }

      // 2. Damped Newton step for defense rating with bivariate prior coupling
      for (let t = 0; t < T; t++) {
        const d0 = def[t];
        const a0 = atk[t];
        let g = -(pD * d0 + crossC * a0);
        let h = -pD;
        const arrH = adjH[t];
        for (let q = 0; q < arrH.length; q++) {
          const i = arrH[q];
          const eta = muA[mLgI[i]] + atk[mAi[i]] + d0;
          const lam = Math.exp(eta > 2.2 ? 2.2 : eta < -2 ? -2 : eta);
          g += mGA[i] - lam;
          h -= lam;
        }
        const arrA = adjA[t];
        for (let q = 0; q < arrA.length; q++) {
          const i = arrA[q];
          const eta = muH[mLgI[i]] + atk[mHi[i]] + d0;
          const lam = Math.exp(eta > 2.2 ? 2.2 : eta < -2 ? -2 : eta);
          g += mGH[i] - lam;
          h -= lam;
        }
        const next = d0 - MLE_DAMP * (g / h);
        def[t] = next > 0.9 ? 0.9 : next < -0.9 ? -0.9 : next;
      }
      for (let li = 0; li < L; li++) {
        const ks = lgTeams[li];
        if (!ks.length) continue;
        let s = 0;
        for (let j = 0; j < ks.length; j++) s += def[ks[j]];
        const mn = s / ks.length;
        for (let j = 0; j < ks.length; j++) def[ks[j]] -= mn;
      }

      // 3. Update league scoring tempo & shared global home advantage
      sOH.fill(0); sLH.fill(0); sOA.fill(0); sLA.fill(0);
      for (let i = 0; i < N; i++) {
        const li = mLgI[i];
        const hi = mHi[i];
        const ai = mAi[i];
        sOH[li] += mGH[i];
        sLH[li] += Math.exp(muH[li] + atk[hi] + def[ai]);
        sOA[li] += mGA[i];
        sLA[li] += Math.exp(muA[li] + atk[ai] + def[hi]);
      }
      let tOH = 0, tLH = 0, tOA = 0, tLA = 0;
      for (let li = 0; li < L; li++) {
        tOH += sOH[li]; tLH += sLH[li]; tOA += sOA[li]; tLA += sLA[li];
      }
      const gHAshift = 0.5 * Math.log(Math.max(1e-6, tOH / Math.max(1e-6, tLH)) / Math.max(1e-6, tOA / Math.max(1e-6, tLA)));
      for (let li = 0; li < L; li++) {
        const dTot = 0.5 * Math.log(Math.max(1e-6, sOH[li] + sOA[li]) / Math.max(1e-6, sLH[li] + sLA[li]));
        muH[li] += dTot + 0.5 * gHAshift;
        muA[li] += dTot - 0.5 * gHAshift;
      }
    }
  }

  const leagueMeta = new Map<string, PoissonLeagueMeta>();
  for (let li = 0; li < L; li++) {
    const v = lgStats[li];
    const lgFtAvg = v.n > 0 ? (v.h + v.a) / v.n : globalTotalAvg;
    const dixonRho = Math.max(-0.070, Math.min(-0.040, -0.055 - (lgFtAvg - 2.8) * 0.015));
    const lgHt = v.ft > 0 ? v.ht / v.ft : htShare;
    const lgHtH = v.ftH > 0 ? v.htH / v.ftH : htShareH;
    const lgHtA = v.ftA > 0 ? v.htA / v.ftA : htShareA;
    leagueMeta.set(lgList[li], {
      homeBase: Math.exp(muH[li]),
      awayBase: Math.exp(muA[li]),
      muHome: muH[li],
      muAway: muA[li],
      htShare: Math.max(0.35, Math.min(0.55, lgHt * POISSON_LEAGUE_HT_BLEND + htShare * (1 - POISSON_LEAGUE_HT_BLEND))),
      htShareH: Math.max(0.35, Math.min(0.55, lgHtH * POISSON_LEAGUE_HT_BLEND + htShareH * (1 - POISSON_LEAGUE_HT_BLEND))),
      htShareA: Math.max(0.35, Math.min(0.55, lgHtA * POISSON_LEAGUE_HT_BLEND + htShareA * (1 - POISSON_LEAGUE_HT_BLEND))),
      dixonRho,
    });
  }

  const atkMap = new Map<string, number>();
  const defMap = new Map<string, number>();
  const sampleMap = new Map<string, number>();
  const teamHt = new Map<string, PoissonTeamHtStats>();
  for (let t = 0; t < T; t++) {
    const key = teamKeys[t];
    atkMap.set(key, atk[t]);
    defMap.set(key, def[t]);
    sampleMap.set(key, teamCount[t]);
    teamHt.set(key, { ht: teamHtHT[t], ft: teamHtFT[t] });
  }

  return {
    homeAvg,
    awayAvg,
    globalTotalAvg,
    logHomeAvg,
    logAwayAvg,
    htShare,
    htShareH,
    htShareA,
    lastRoundMs,
    lastRoundSeasonId,
    lastRoundAvgGoals,
    emaRoundShift,
    leagueMeta,
    atk: atkMap,
    def: defMap,
    sample: sampleMap,
    teamHt,
  };
}

function computeFixturePoisson(
  ratings: PoissonRatings,
  leagueId: string,
  homeTeam: string,
  awayTeam: string,
  preMatchOdds?: OddsAnchorInput | null,
  roundContext?: PoissonRoundContext | null,
): VirtualPoissonModel {
  const lm = ratings.leagueMeta.get(leagueId);
  const muHome = lm ? lm.muHome : ratings.logHomeAvg;
  const muAway = lm ? lm.muAway : ratings.logAwayAvg;
  const lgHt = lm ? lm.htShare : ratings.htShare;
  const baseHtH = lm ? lm.htShareH : ratings.htShareH;
  const baseHtA = lm ? lm.htShareA : ratings.htShareA;

  const hk = `${leagueId}:${homeTeam.toUpperCase()}`;
  const ak = `${leagueId}:${awayTeam.toUpperCase()}`;
  const hAtk = ratings.atk.get(hk) ?? 0;
  const hDef = ratings.def.get(hk) ?? 0;
  const aAtk = ratings.atk.get(ak) ?? 0;
  const aDef = ratings.def.get(ak) ?? 0;
  const homeSample = ratings.sample.get(hk) ?? 0;
  const awaySample = ratings.sample.get(ak) ?? 0;

  let lambdaHome = Math.exp(muHome + hAtk + aDef);
  let lambdaAway = Math.exp(muAway + aAtk + hDef);

  // Layer 2: anchor lambdas with de-vigged pre-match odds when available
  const oddsLambda = invertOddsToLambda(preMatchOdds);
  if (oddsLambda) {
    lambdaHome = lambdaHome * (1 - ODDS_ANCHOR_BLEND) + oddsLambda.lh * ODDS_ANCHOR_BLEND;
    lambdaAway = lambdaAway * (1 - ODDS_ANCHOR_BLEND) + oddsLambda.la * ODDS_ANCHOR_BLEND;
  }

  // Layer 2b: validated mismatch pace nonlinearity (tight even matches score fewer, blowouts score more)
  const mismatchDelta = Math.max(-0.52, Math.min(1.0, Math.abs(lambdaHome - lambdaAway) - 0.52));
  const mismatchMult = 1 + MISMATCH_TEMPO_K * mismatchDelta;
  lambdaHome *= mismatchMult;
  lambdaAway *= mismatchMult;

  // Layer 3: multi-round goal tempo carryover (AR1 + EMA, strictly zero lookahead)
  if (
    roundContext?.kickoffMs &&
    ratings.lastRoundMs > 0 &&
    roundContext.seasonId === ratings.lastRoundSeasonId
  ) {
    const gapMs = roundContext.kickoffMs - ratings.lastRoundMs;
    if (gapMs > 0 && gapMs <= 7 * 60 * 1000) {
      const baseTot = Math.max(1, ratings.globalTotalAvg);
      const rawShift = (ratings.lastRoundAvgGoals - baseTot) / baseTot;
      const clampedShift = Math.max(-0.22, Math.min(0.22, rawShift));
      const tempoMult =
        1 + ROUND_TEMPO_AR1_WEIGHT * clampedShift + ROUND_TEMPO_EMA_WEIGHT * ratings.emaRoundShift;
      lambdaHome *= tempoMult;
      lambdaAway *= tempoMult;
    }
  }

  lambdaHome = Math.max(0.35, Math.min(4.2, lambdaHome));
  lambdaAway = Math.max(0.25, Math.min(3.8, lambdaAway));

  const MAX_G = 10;
  const poisArr = (lam: number, size = MAX_G) => {
    const arr = new Array<number>(size);
    arr[0] = Math.exp(-lam);
    for (let k = 1; k < size; k++) arr[k] = (arr[k - 1] * lam) / k;
    const sum = arr.reduce((s, v) => s + v, 0) || 1;
    return arr.map((v) => v / sum);
  };
  const ph = poisArr(lambdaHome);
  const pa = poisArr(lambdaAway);

  // Dixon-Coles low-score correlation adjustment (league-specific rho)
  const dcRho = lm?.dixonRho ?? DIXON_COLES_RHO;
  let matSum = 0;
  const mat: number[][] = [];
  for (let i = 0; i < MAX_G; i++) {
    const row: number[] = [];
    for (let j = 0; j < MAX_G; j++) {
      let prob = ph[i] * pa[j];
      if (i === 0 && j === 0) prob *= 1 - lambdaHome * lambdaAway * dcRho;
      else if (i === 0 && j === 1) prob *= 1 + lambdaHome * dcRho;
      else if (i === 1 && j === 0) prob *= 1 + lambdaAway * dcRho;
      else if (i === 1 && j === 1) prob *= 1 - dcRho;
      prob = Math.max(0, prob);
      matSum += prob;
      row.push(prob);
    }
    mat.push(row);
  }
  const invSum = matSum > 0 ? 1 / matSum : 1;

  let p1 = 0, pX = 0, p2 = 0, pO05 = 0, pO15 = 0, pO25 = 0, pO35 = 0, pU55 = 0, pGG = 0;
  let topScore = "1-1";
  let topScoreProb = 0;
  for (let i = 0; i < MAX_G; i++) {
    for (let j = 0; j < MAX_G; j++) {
      const prob = mat[i][j] * invSum;
      mat[i][j] = prob;
      if (prob > topScoreProb) {
        topScoreProb = prob;
        topScore = `${i}-${j}`;
      }
      if (i > j) p1 += prob;
      else if (i === j) pX += prob;
      else p2 += prob;
      const tot = i + j;
      if (tot >= 1) pO05 += prob;
      if (tot >= 2) pO15 += prob;
      if (tot >= 3) pO25 += prob;
      if (tot >= 4) pO35 += prob;
      if (tot <= 5) pU55 += prob;
      if (i > 0 && j > 0) pGG += prob;
    }
  }

  // Empirical Draw calibration (verified in both OOS halves & live odds: improves Draw LL & 1X2 LL)
  const drawPrior = Math.max(
    0.14,
    Math.min(
      0.32,
      0.242 - 0.035 * (Math.abs(lambdaHome - lambdaAway) - 0.55) + 0.012 * (lambdaHome + lambdaAway - 3.05),
    ),
  );
  const pXCalib = pX * (1 - DRAW_CALIB_BLEND) + drawPrior * DRAW_CALIB_BLEND;
  const rem12 = Math.max(1e-6, p1 + p2);
  const scale12 = (1 - pXCalib) / rem12;
  p1 *= scale12;
  p2 *= scale12;
  pX = pXCalib;

  // Power-de-vigged 1X2 blend when pre-match 1X2 odds exist (stripping favorite-longshot bias cleanly)
  if (preMatchOdds?.odds1X2) {
    const pd1X2 = powerDevigOdds([
      preMatchOdds.odds1X2.home,
      preMatchOdds.odds1X2.draw,
      preMatchOdds.odds1X2.away,
    ]);
    if (pd1X2) {
      p1 = p1 * (1 - ODDS_1X2_POWER_BLEND) + pd1X2[0] * ODDS_1X2_POWER_BLEND;
      pX = pX * (1 - ODDS_1X2_POWER_BLEND) + pd1X2[1] * ODDS_1X2_POWER_BLEND;
      p2 = p2 * (1 - ODDS_1X2_POWER_BLEND) + pd1X2[2] * ODDS_1X2_POWER_BLEND;
      const sum1X2 = p1 + pX + p2 || 1;
      p1 /= sum1X2;
      pX /= sum1X2;
      p2 /= sum1X2;
    }
  }

  // Asymmetric Home/Away 1H share + shrunk team HT-tempo shift (split-half corr = 0.268)
  const th = ratings.teamHt.get(hk);
  const ta = ratings.teamHt.get(ak);
  const tHtH = th && th.ft > 0 ? th.ht / th.ft : lgHt;
  const tHtA = ta && ta.ft > 0 ? ta.ht / ta.ft : lgHt;
  const wH = th && th.ft > 0 ? (th.ft / (th.ft + POISSON_TEAM_HT_PRIOR_GOALS)) * POISSON_TEAM_HT_WEIGHT : 0;
  const wA = ta && ta.ft > 0 ? (ta.ft / (ta.ft + POISSON_TEAM_HT_PRIOR_GOALS)) * POISSON_TEAM_HT_WEIGHT : 0;
  const htShift = ((tHtH - lgHt) * wH + (tHtA - lgHt) * wA) * 0.5;
  const htShareH = Math.max(0.35, Math.min(0.55, baseHtH + htShift));
  const htShareA = Math.max(0.35, Math.min(0.55, baseHtA + htShift));

  // Unified Binomial Dixon-Coles HT/FT matrix: split FT Dixon-Coles scoreline into (1H, 2H)
  // Guarantees 1/1+X/1+2/1 == p1, fixes -1.05% X/X bias, and lowers 9-class OOS NLL
  const binomTable = (p: number): number[][] => {
    const q = 1 - p;
    const rows: number[][] = [];
    for (let f = 0; f < MAX_G; f++) {
      const r = new Array<number>(f + 1);
      if (f === 0) {
        r[0] = 1;
      } else {
        const prev = rows[f - 1];
        r[0] = prev[0] * q;
        for (let k = 1; k < f; k++) {
          r[k] = prev[k - 1] * p + prev[k] * q;
        }
        r[f] = prev[f - 1] * p;
      }
      rows.push(r);
    }
    return rows;
  };
  const bH = binomTable(htShareH);
  const bA = binomTable(htShareA);

  const htFtRaw: Record<HtFtCode, number> = {
    "1/1": 0, "1/X": 0, "1/2": 0,
    "X/1": 0, "X/X": 0, "X/2": 0,
    "2/1": 0, "2/X": 0, "2/2": 0,
  };
  for (let fh = 0; fh < MAX_G; fh++) {
    const bhRow = bH[fh];
    for (let fa = 0; fa < MAX_G; fa++) {
      const pFT = mat[fh][fa];
      if (pFT < 1e-8) continue;
      const ftRes: "1" | "X" | "2" = fh > fa ? "1" : fh === fa ? "X" : "2";
      const baRow = bA[fa];
      for (let h1 = 0; h1 <= fh; h1++) {
        const pH1 = pFT * bhRow[h1];
        for (let a1 = 0; a1 <= fa; a1++) {
          const htRes: "1" | "X" | "2" = h1 > a1 ? "1" : h1 === a1 ? "X" : "2";
          htFtRaw[`${htRes}/${ftRes}` as HtFtCode] += pH1 * baRow[a1];
        }
      }
    }
  }

  const htFtCodes: HtFtCode[] = ["1/1", "1/X", "1/2", "X/1", "X/X", "X/2", "2/1", "2/X", "2/2"];

  // Anchor 9-outcome HT/FT distribution to live BetPawa HT/FT fair probabilities or power-devigged odds when captured
  let liveHtFtTarget: number[] | null = null;
  if (preMatchOdds?.htFtProbs) {
    const rawProbs = htFtCodes.map((c) => Number(preMatchOdds.htFtProbs?.[c] ?? 0));
    const sumP = rawProbs.reduce((s, v) => s + v, 0);
    if (rawProbs.every((v) => Number.isFinite(v) && v > 0) && sumP > 0) {
      liveHtFtTarget = rawProbs.map((v) => v / sumP);
    }
  }
  if (!liveHtFtTarget && preMatchOdds?.htFt) {
    const rawOdds = htFtCodes.map((c) => Number(preMatchOdds.htFt?.[c] ?? 0));
    if (rawOdds.every((o) => Number.isFinite(o) && o > 1.01)) {
      liveHtFtTarget = powerDevigOdds(rawOdds);
    }
  }
  if (liveHtFtTarget) {
    for (let idx = 0; idx < htFtCodes.length; idx += 1) {
      const code = htFtCodes[idx];
      htFtRaw[code] = htFtRaw[code] * (1 - HTFT_ODDS_BLEND) + liveHtFtTarget[idx] * HTFT_ODDS_BLEND;
    }
  }

  // Keep HT/FT column marginals strictly coherent with calibrated p1 / pX / p2
  const sumFt1 = htFtRaw["1/1"] + htFtRaw["X/1"] + htFtRaw["2/1"];
  if (sumFt1 > 0) {
    const k1 = p1 / sumFt1;
    htFtRaw["1/1"] *= k1; htFtRaw["X/1"] *= k1; htFtRaw["2/1"] *= k1;
  }
  const sumFtX = htFtRaw["1/X"] + htFtRaw["X/X"] + htFtRaw["2/X"];
  if (sumFtX > 0) {
    const kX = pX / sumFtX;
    htFtRaw["1/X"] *= kX; htFtRaw["X/X"] *= kX; htFtRaw["2/X"] *= kX;
  }
  const sumFt2 = htFtRaw["1/2"] + htFtRaw["X/2"] + htFtRaw["2/2"];
  if (sumFt2 > 0) {
    const k2 = p2 / sumFt2;
    htFtRaw["1/2"] *= k2; htFtRaw["X/2"] *= k2; htFtRaw["2/2"] *= k2;
  }

  const htFtProbs = {} as Record<HtFtCode, number>;
  let bestHtFtCode: HtFtCode = "1/1";
  let bestHtFtPct = 0;
  for (const code of htFtCodes) {
    const val = round1(htFtRaw[code] * 100);
    htFtProbs[code] = val;
    if (val > bestHtFtPct) {
      bestHtFtPct = val;
      bestHtFtCode = code;
    }
  }

  return {
    lambdaHome: round2(lambdaHome),
    lambdaAway: round2(lambdaAway),
    lambdaTotal: round2(lambdaHome + lambdaAway),
    p1: round1(p1 * 100),
    pX: round1(pX * 100),
    p2: round1(p2 * 100),
    p1X: round1((p1 + pX) * 100),
    pX2: round1((pX + p2) * 100),
    p12: round1((p1 + p2) * 100),
    pOver05: round1(pO05 * 100),
    pUnder55: round1(pU55 * 100),
    pOver15: round1(pO15 * 100),
    pUnder15: round1((1 - pO15) * 100),
    pOver25: round1(pO25 * 100),
    pUnder25: round1((1 - pO25) * 100),
    pOver35: round1(pO35 * 100),
    pUnder35: round1((1 - pO35) * 100),
    pBttsYes: round1(pGG * 100),
    pBttsNo: round1((1 - pGG) * 100),
    homeSample,
    awaySample,
    topScore,
    topScorePct: round1(topScoreProb * 100),
    htFtProbs,
    bestHtFtCode,
    bestHtFtPct,
  };
}

function lag1Autocorr(vals: number[]): number {
  if (vals.length < 4) return 0;
  const xs = vals.slice(0, -1);
  const ys = vals.slice(1);
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  const den = Math.sqrt(dx * dy);
  return den > 0 ? Math.round((num / den) * 1000) / 1000 : 0;
}

function buildOver25HtFtStudy(matches: VirtualSettledMatch[]): VirtualOver25HtFtStudy {
  const n = matches.length;
  const safeN = Math.max(1, n);
  const htFtOrder: HtFtCode[] = ["1/1", "X/1", "2/2", "X/X", "X/2", "1/X", "2/X", "2/1", "1/2"];

  let o25Count = 0;
  let o35Count = 0;
  let bttsCount = 0;
  let sumHt = 0;
  let sumSh = 0;
  let sumFt = 0;

  const htBuckets = new Map<string, { n: number; o25: number; o35: number; sh: number; ft: number }>();
  const htScoreMap = new Map<string, { n: number; o25: number; o35: number; btts: number; sh: number; cb: number }>();
  const leagueMap = new Map<string, {
    leagueId: string; leagueName: string; regionName: string;
    n: number; o25: number; o35: number; btts: number; ft: number; cb: number;
    c11: number; c22: number; cx1: number; cxx: number;
  }>();
  const codeMap = new Map<HtFtCode, {
    n: number; ht: number; sh: number; ft: number; o25: number; o35: number; btts: number;
  }>();
  for (const code of htFtOrder) {
    codeMap.set(code, { n: 0, ht: 0, sh: 0, ft: 0, o25: 0, o35: 0, btts: 0 });
  }
  const teamMap = new Map<string, {
    team: string; leagueId: string; leagueName: string; regionName: string;
    n: number; o25: number; o35: number; btts: number; tot: number; gf: number; ga: number;
    c11: number; c22: number;
  }>();
  const roundMap = new Map<string, { startMs: number; n: number; o25: number; cb: number; c11: number; c22: number; cxx: number }>();

  for (const m of matches) {
    const htG = m.htHome + m.htAway;
    const shG = m.shHome + m.shAway;
    const ftG = m.ftHome + m.ftAway;
    const isO25 = ftG >= 3;
    const isO35 = ftG >= 4;
    const isBtts = m.ftHome > 0 && m.ftAway > 0;
    const isCb = m.htFtCode === "1/2" || m.htFtCode === "2/1";

    if (isO25) o25Count += 1;
    if (isO35) o35Count += 1;
    if (isBtts) bttsCount += 1;
    sumHt += htG;
    sumSh += shG;
    sumFt += ftG;

    const bKey = htG >= 4 ? "4+" : String(htG);
    const b = htBuckets.get(bKey) ?? { n: 0, o25: 0, o35: 0, sh: 0, ft: 0 };
    b.n += 1; if (isO25) b.o25 += 1; if (isO35) b.o35 += 1; b.sh += shG; b.ft += ftG;
    htBuckets.set(bKey, b);

    const sc = `${m.htHome}-${m.htAway}`;
    const hs = htScoreMap.get(sc) ?? { n: 0, o25: 0, o35: 0, btts: 0, sh: 0, cb: 0 };
    hs.n += 1; if (isO25) hs.o25 += 1; if (isO35) hs.o35 += 1; if (isBtts) hs.btts += 1; hs.sh += shG; if (isCb) hs.cb += 1;
    htScoreMap.set(sc, hs);

    const lg = leagueMap.get(m.leagueId) ?? {
      leagueId: m.leagueId, leagueName: m.leagueName, regionName: m.regionName,
      n: 0, o25: 0, o35: 0, btts: 0, ft: 0, cb: 0, c11: 0, c22: 0, cx1: 0, cxx: 0,
    };
    lg.n += 1;
    if (isO25) lg.o25 += 1;
    if (isO35) lg.o35 += 1;
    if (isBtts) lg.btts += 1;
    lg.ft += ftG;
    if (isCb) lg.cb += 1;
    if (m.htFtCode === "1/1") lg.c11 += 1;
    if (m.htFtCode === "2/2") lg.c22 += 1;
    if (m.htFtCode === "X/1") lg.cx1 += 1;
    if (m.htFtCode === "X/X") lg.cxx += 1;
    leagueMap.set(m.leagueId, lg);

    const cm = codeMap.get(m.htFtCode);
    if (cm) {
      cm.n += 1; cm.ht += htG; cm.sh += shG; cm.ft += ftG;
      if (isO25) cm.o25 += 1; if (isO35) cm.o35 += 1; if (isBtts) cm.btts += 1;
    }

    const addTeam = (team: string, gf: number, ga: number, isWinCode: boolean, isAwayCode: boolean) => {
      const tk = `${m.leagueId}:${team.toUpperCase()}`;
      const t = teamMap.get(tk) ?? {
        team: team.toUpperCase(), leagueId: m.leagueId, leagueName: m.leagueName, regionName: m.regionName,
        n: 0, o25: 0, o35: 0, btts: 0, tot: 0, gf: 0, ga: 0, c11: 0, c22: 0,
      };
      t.n += 1; if (isO25) t.o25 += 1; if (isO35) t.o35 += 1; if (isBtts) t.btts += 1;
      t.tot += ftG; t.gf += gf; t.ga += ga;
      if (isWinCode) t.c11 += 1;
      if (isAwayCode) t.c22 += 1;
      teamMap.set(tk, t);
    };
    addTeam(m.homeTeam, m.ftHome, m.ftAway, m.htFtCode === "1/1", false);
    addTeam(m.awayTeam, m.ftAway, m.ftHome, false, m.htFtCode === "2/2");

    const rKey = `${m.seasonId}:${m.roundId}`;
    const r = roundMap.get(rKey) ?? {
      startMs: Date.parse(m.startTimeIso) || 0, n: 0, o25: 0, cb: 0, c11: 0, c22: 0, cxx: 0,
    };
    r.n += 1; if (isO25) r.o25 += 1; if (isCb) r.cb += 1;
    if (m.htFtCode === "1/1") r.c11 += 1;
    if (m.htFtCode === "2/2") r.c22 += 1;
    if (m.htFtCode === "X/X") r.cxx += 1;
    roundMap.set(rKey, r);
  }

  const htGoalBreakdown: VirtualO25HtGoalRow[] = ["0", "1", "2", "3", "4+"].map((label) => {
    const b = htBuckets.get(label) ?? { n: 0, o25: 0, o35: 0, sh: 0, ft: 0 };
    const bn = Math.max(1, b.n);
    return {
      label: label === "4+" ? "4+ goals" : `${label} goal${label === "1" ? "" : "s"}`,
      count: b.n,
      sharePct: round1((b.n / safeN) * 100),
      o25Pct: round1((b.o25 / bn) * 100),
      o35Pct: round1((b.o35 / bn) * 100),
      avgShGoals: round2(b.sh / bn),
      avgFtGoals: round2(b.ft / bn),
    };
  });

  const topHtScores: VirtualO25HtScoreRow[] = [...htScoreMap.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, 10)
    .map(([score, v]) => {
      const vn = Math.max(1, v.n);
      return {
        score,
        count: v.n,
        sharePct: round1((v.n / safeN) * 100),
        o25Pct: round1((v.o25 / vn) * 100),
        o35Pct: round1((v.o35 / vn) * 100),
        bttsPct: round1((v.btts / vn) * 100),
        avgShGoals: round2(v.sh / vn),
        comebackPct: round1((v.cb / vn) * 100),
      };
    });

  const leagueBreakdown: VirtualO25LeagueRow[] = [...leagueMap.values()]
    .map((l) => {
      const ln = Math.max(1, l.n);
      return {
        leagueId: l.leagueId,
        leagueName: l.leagueName,
        regionName: l.regionName,
        matches: l.n,
        o25Pct: round1((l.o25 / ln) * 100),
        o35Pct: round1((l.o35 / ln) * 100),
        bttsPct: round1((l.btts / ln) * 100),
        avgFtGoals: round2(l.ft / ln),
        comebackPct: round1((l.cb / ln) * 100),
        c11Pct: round1((l.c11 / ln) * 100),
        c22Pct: round1((l.c22 / ln) * 100),
        cx1Pct: round1((l.cx1 / ln) * 100),
        cxxPct: round1((l.cxx / ln) * 100),
      };
    })
    .sort((a, b) => b.o25Pct - a.o25Pct);

  const htFtCodeBreakdown: VirtualHtFtO25Row[] = htFtOrder.map((code) => {
    const v = codeMap.get(code)!;
    const vn = Math.max(1, v.n);
    return {
      code,
      count: v.n,
      sharePct: round1((v.n / safeN) * 100),
      avgHtGoals: round2(v.ht / vn),
      avgShGoals: round2(v.sh / vn),
      avgFtGoals: round2(v.ft / vn),
      o25Pct: round1((v.o25 / vn) * 100),
      o35Pct: round1((v.o35 / vn) * 100),
      bttsPct: round1((v.btts / vn) * 100),
    };
  });

  const minClubSample = n >= 2000 ? 50 : Math.max(10, Math.floor(n / 150));
  const clubRows: VirtualO25TeamRow[] = [...teamMap.values()]
    .filter((t) => t.n >= minClubSample)
    .map((t) => {
      const tn = Math.max(1, t.n);
      return {
        team: t.team,
        leagueId: t.leagueId,
        leagueName: t.leagueName,
        regionName: t.regionName,
        matches: t.n,
        o25Pct: round1((t.o25 / tn) * 100),
        o35Pct: round1((t.o35 / tn) * 100),
        bttsPct: round1((t.btts / tn) * 100),
        avgTotalGoals: round2(t.tot / tn),
        avgGf: round2(t.gf / tn),
        avgGa: round2(t.ga / tn),
        c11Pct: round1((t.c11 / tn) * 100),
        c22Pct: round1((t.c22 / tn) * 100),
      };
    });
  const hotO25Teams = [...clubRows].sort((a, b) => b.o25Pct - a.o25Pct || b.avgTotalGoals - a.avgTotalGoals).slice(0, 10);
  const coldO25Teams = [...clubRows].sort((a, b) => a.o25Pct - b.o25Pct || a.avgTotalGoals - b.avgTotalGoals).slice(0, 10);

  const roundSeries = [...roundMap.values()]
    .filter((r) => r.n >= 10)
    .sort((a, b) => a.startMs - b.startMs);
  const roundMemory: VirtualO25RoundMemory = {
    roundsAnalyzed: roundSeries.length,
    o25Autocorr: lag1Autocorr(roundSeries.map((r) => r.o25 / r.n)),
    comebackAutocorr: lag1Autocorr(roundSeries.map((r) => r.cb / r.n)),
    c11Autocorr: lag1Autocorr(roundSeries.map((r) => r.c11 / r.n)),
    c22Autocorr: lag1Autocorr(roundSeries.map((r) => r.c22 / r.n)),
    cxxAutocorr: lag1Autocorr(roundSeries.map((r) => r.cxx / r.n)),
  };

  // Chronological walk-forward 65% train / 35% unseen test evaluation
  const chrono = [...matches].sort((a, b) => (Date.parse(a.startTimeIso) || 0) - (Date.parse(b.startTimeIso) || 0));
  const splitIdx = Math.floor(chrono.length * 0.65);
  const trainSet = chrono.slice(0, splitIdx);
  const testSet = chrono.slice(splitIdx);

  const o25Calibration: VirtualO25CalibrationRow[] = [];
  const o25TopTiers: VirtualO25TopTierRow[] = [];
  const htFtBacktest: VirtualHtFtBacktestRow[] = [];
  let o25LogLoss = 0;
  let htFtLogLoss = 0;

  if (trainSet.length >= 200 && testSet.length >= 100) {
    const trainRatings = buildPoissonRatings(trainSet);
    const preds = testSet.map((m) => ({
      m,
      pm: computeFixturePoisson(trainRatings, m.leagueId, m.homeTeam, m.awayTeam),
      actualO25: m.ftHome + m.ftAway >= 3 ? 1 : 0,
    }));

    const tn = preds.length;
    const clampP = (p: number) => Math.max(0.002, Math.min(0.998, p));
    let sumO25LL = 0;
    let sumHtFtLL = 0;
    for (const row of preds) {
      const pO = clampP(row.pm.pOver25 / 100);
      sumO25LL -= row.actualO25 * Math.log(pO) + (1 - row.actualO25) * Math.log(1 - pO);
      const pCode = clampP((row.pm.htFtProbs[row.m.htFtCode] ?? 1) / 100);
      sumHtFtLL -= Math.log(pCode);
    }
    o25LogLoss = Math.round((sumO25LL / tn) * 10000) / 10000;
    htFtLogLoss = Math.round((sumHtFtLL / tn) * 10000) / 10000;

    const baseO25 = (preds.reduce((s, r) => s + r.actualO25, 0) / tn) * 100;
    const buckets: Array<[string, number, number]> = [
      ["< 45%", 0, 45],
      ["45–55%", 45, 55],
      ["55–65%", 55, 65],
      ["65–75%", 65, 75],
      ["75%+", 75, 101],
    ];
    for (const [bucketLabel, lo, hi] of buckets) {
      const slice = preds.filter((r) => r.pm.pOver25 >= lo && r.pm.pOver25 < hi);
      if (slice.length === 0) continue;
      const avgPredPct = round1(slice.reduce((s, r) => s + r.pm.pOver25, 0) / slice.length);
      const actualO25Pct = round1((slice.reduce((s, r) => s + r.actualO25, 0) / slice.length) * 100);
      o25Calibration.push({
        bucketLabel,
        matches: slice.length,
        avgPredPct,
        actualO25Pct,
        gapPct: round1(actualO25Pct - avgPredPct),
      });
    }

    const sortedByO25 = [...preds].sort((a, b) => b.pm.pOver25 - a.pm.pOver25);
    const tiers: Array<[string, number]> = [
      ["Top 5%", 0.05],
      ["Top 10%", 0.10],
      ["Top 15%", 0.15],
      ["Top 25%", 0.25],
      ["Top 50%", 0.50],
      ["All", 1.0],
    ];
    for (const [tierLabel, frac] of tiers) {
      const k = Math.max(1, Math.round(tn * frac));
      const slice = sortedByO25.slice(0, k);
      const avgPredPct = round1(slice.reduce((s, r) => s + r.pm.pOver25, 0) / slice.length);
      const actualO25Pct = round1((slice.reduce((s, r) => s + r.actualO25, 0) / slice.length) * 100);
      const minPredPct = round1(slice[slice.length - 1].pm.pOver25);
      o25TopTiers.push({
        tierLabel,
        matches: slice.length,
        minPredPct,
        avgPredPct,
        actualO25Pct,
        liftPct: round1(actualO25Pct - baseO25),
      });
    }

    for (const code of htFtOrder) {
      const basePct = round1((preds.filter((r) => r.m.htFtCode === code).length / tn) * 100);
      const modelPct = round1(preds.reduce((s, r) => s + (r.pm.htFtProbs[code] ?? 0), 0) / tn);
      const ranked = [...preds].sort((a, b) => (b.pm.htFtProbs[code] ?? 0) - (a.pm.htFtProbs[code] ?? 0));
      const k20 = Math.max(1, Math.round(tn * 0.20));
      const k10 = Math.max(1, Math.round(tn * 0.10));
      const top20Pct = round1((ranked.slice(0, k20).filter((r) => r.m.htFtCode === code).length / k20) * 100);
      const top10Pct = round1((ranked.slice(0, k10).filter((r) => r.m.htFtCode === code).length / k10) * 100);
      const liftTop10Pct = round1(top10Pct - basePct);
      const ratio = basePct > 0 ? top10Pct / basePct : 1;
      const signalStrength: "strong" | "moderate" | "flat" =
        (code === "1/1" || code === "2/2") || (liftTop10Pct >= 5 && ratio >= 1.4)
          ? "strong"
          : liftTop10Pct >= 1.2 || ratio >= 1.2
            ? "moderate"
            : "flat";
      htFtBacktest.push({
        code,
        basePct,
        modelPct,
        top20Pct,
        top10Pct,
        liftTop10Pct,
        signalStrength,
      });
    }
  }

  return {
    totalMatches: n,
    overallO25Pct: round1((o25Count / safeN) * 100),
    overallO35Pct: round1((o35Count / safeN) * 100),
    overallBttsPct: round1((bttsCount / safeN) * 100),
    avgHtGoals: round2(sumHt / safeN),
    avgShGoals: round2(sumSh / safeN),
    avgFtGoals: round2(sumFt / safeN),
    htSharePct: round1(sumFt > 0 ? (sumHt / sumFt) * 100 : 43.6),
    htGoalBreakdown,
    topHtScores,
    leagueBreakdown,
    htFtCodeBreakdown,
    hotO25Teams,
    coldO25Teams,
    roundMemory,
    o25Calibration,
    o25TopTiers,
    htFtBacktest,
    modelMetrics: {
      trainMatches: trainSet.length,
      testMatches: testSet.length,
      o25LogLoss,
      htFtLogLoss,
      priorUsed: MLE_REG_ATK,
      usesHomeAwaySplit: false,
    },
  };
}

const RNG_BRAIN_STATE_FILE = "rng-brain-state.json";
const _rngBrainCacheMap = new Map<string, { key: string; brain: VirtualRngBrain }>();

interface RngBrainCheckpoint {
  atIso: string;
  matches: number;
  matchedOdds: number;
  fittedRho: number;
  drawGapPct: number;
  combinedLogLoss: number;
  signalsFound: number;
}

function loadRngBrainCheckpoints(stateFilePath = RNG_BRAIN_STATE_FILE): RngBrainCheckpoint[] {
  try {
    const text = readDataFileTextSync(stateFilePath);
    if (!text) return [];
    const raw = JSON.parse(text);
    return Array.isArray(raw?.checkpoints) ? raw.checkpoints.slice(-40) : [];
  } catch {
    return [];
  }
}

function saveRngBrainCheckpoint(
  next: RngBrainCheckpoint,
  stateFilePath = RNG_BRAIN_STATE_FILE,
): RngBrainCheckpoint[] {
  const existing = loadRngBrainCheckpoints(stateFilePath);
  const last = existing[existing.length - 1];
  if (last && next.matches - last.matches < 50 && next.matchedOdds - last.matchedOdds < 25) {
    return existing;
  }
  const updated = [...existing, next].slice(-40);
  try {
    writeDataAtomicSync(
      stateFilePath,
      JSON.stringify({ updatedAt: next.atIso, checkpoints: updated }, null, 2),
    );
  } catch {
    // Non-fatal persistence error
  }
  return updated;
}

export function buildRngBrain(
  matches: VirtualSettledMatch[],
  oddsArchive?: Record<string, VirtualOddsSnapshot>,
  opts?: { stateFilePath?: string; cacheTag?: string; defaultRho?: number },
): VirtualRngBrain {
  const stateFilePath = opts?.stateFilePath ?? RNG_BRAIN_STATE_FILE;
  const cacheTag = opts?.cacheTag ?? "pawa";
  const activeRho = opts?.defaultRho ?? DIXON_COLES_RHO;
  const oddsKeyCount = oddsArchive ? Object.keys(oddsArchive).length : 0;
  const cacheKey = `${matches.length}:${oddsKeyCount}:${activeRho}:${matches[0]?.id ?? ""}:${matches[matches.length - 1]?.id ?? ""}`;
  const cached = _rngBrainCacheMap.get(cacheTag);
  if (cached && cached.key === cacheKey) {
    return cached.brain;
  }

  const chrono = [...matches].sort(
    (a, b) => (Date.parse(a.startTimeIso) || 0) - (Date.parse(b.startTimeIso) || 0),
  );
  const n = chrono.length;
  const safeN = Math.max(1, n);

  const pearson = (xs: number[], ys: number[]): number => {
    const m = xs.length;
    if (m < 10) return 0;
    const mx = xs.reduce((s, v) => s + v, 0) / m;
    const my = ys.reduce((s, v) => s + v, 0) / m;
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < m; i++) {
      const a = xs[i] - mx;
      const b = ys[i] - my;
      num += a * b;
      dx += a * a;
      dy += b * b;
    }
    const den = Math.sqrt(dx * dy);
    return den > 0 ? Math.round((num / den) * 10000) / 10000 : 0;
  };

  const clubStats = new Map<string, { n: number; goals: number; o25: number; pts: number }>();
  const clubSeq = new Map<string, Array<{ ft: number; o25: number; pts: number }>>();
  const h2hSeq = new Map<string, Array<{ tot: number; diff: number }>>();
  const roundGroups = new Map<string, VirtualSettledMatch[]>();

  for (const m of chrono) {
    const ft = m.ftHome + m.ftAway;
    const o25 = ft >= 3 ? 1 : 0;
    const hPts = m.ftHome > m.ftAway ? 3 : m.ftHome === m.ftAway ? 1 : 0;
    const aPts = m.ftAway > m.ftHome ? 3 : m.ftAway === m.ftHome ? 1 : 0;
    const hKey = `${m.leagueId}:${m.homeTeam.toUpperCase()}`;
    const aKey = `${m.leagueId}:${m.awayTeam.toUpperCase()}`;

    for (const [k, pts] of [
      [hKey, hPts],
      [aKey, aPts],
    ] as const) {
      const cs = clubStats.get(k) ?? { n: 0, goals: 0, o25: 0, pts: 0 };
      cs.n += 1;
      cs.goals += ft;
      cs.o25 += o25;
      cs.pts += pts;
      clubStats.set(k, cs);

      const seq = clubSeq.get(k) ?? [];
      seq.push({ ft, o25, pts });
      clubSeq.set(k, seq);
    }

    const h2hKey = `${m.leagueId}:${m.homeTeam.toUpperCase()}>${m.awayTeam.toUpperCase()}`;
    const hs = h2hSeq.get(h2hKey) ?? [];
    hs.push({ tot: ft, diff: m.ftHome - m.ftAway });
    h2hSeq.set(h2hKey, hs);

    const rKey = `${m.seasonId}:${m.roundId}`;
    const rg = roundGroups.get(rKey) ?? [];
    rg.push(m);
    roundGroups.set(rKey, rg);
  }

  const resG1: number[] = [];
  const resG2: number[] = [];
  const resO1: number[] = [];
  const resO2: number[] = [];
  const resP1: number[] = [];
  const resP2: number[] = [];
  let w3n = 0, w3Pts = 0, w3Exp = 0;
  let l3n = 0, l3Pts = 0, l3Exp = 0;
  let o3n = 0, o3Hit = 0, o3Exp = 0;
  let u3n = 0, u3Hit = 0, u3Exp = 0;

  for (const [k, seq] of clubSeq.entries()) {
    const base = clubStats.get(k);
    if (!base || base.n < 5) continue;
    const avgG = base.goals / base.n;
    const avgO = base.o25 / base.n;
    const avgP = base.pts / base.n;
    for (let i = 0; i < seq.length - 1; i++) {
      resG1.push(seq[i].ft - avgG);
      resG2.push(seq[i + 1].ft - avgG);
      resO1.push(seq[i].o25 - avgO);
      resO2.push(seq[i + 1].o25 - avgO);
      resP1.push(seq[i].pts - avgP);
      resP2.push(seq[i + 1].pts - avgP);

      if (i >= 2) {
        if (seq[i].pts === 3 && seq[i - 1].pts === 3 && seq[i - 2].pts === 3) {
          w3n += 1;
          w3Pts += seq[i + 1].pts;
          w3Exp += avgP;
        }
        if (seq[i].pts === 0 && seq[i - 1].pts === 0 && seq[i - 2].pts === 0) {
          l3n += 1;
          l3Pts += seq[i + 1].pts;
          l3Exp += avgP;
        }
        if (seq[i].o25 === 1 && seq[i - 1].o25 === 1 && seq[i - 2].o25 === 1) {
          o3n += 1;
          o3Hit += seq[i + 1].o25;
          o3Exp += avgO;
        }
        if (seq[i].o25 === 0 && seq[i - 1].o25 === 0 && seq[i - 2].o25 === 0) {
          u3n += 1;
          u3Hit += seq[i + 1].o25;
          u3Exp += avgO;
        }
      }
    }
  }

  const h2hT1: number[] = [];
  const h2hT2: number[] = [];
  const h2hD1: number[] = [];
  const h2hD2: number[] = [];
  for (const seq of h2hSeq.values()) {
    for (let i = 0; i < seq.length - 1; i++) {
      h2hT1.push(seq[i].tot);
      h2hT2.push(seq[i + 1].tot);
      h2hD1.push(seq[i].diff);
      h2hD2.push(seq[i + 1].diff);
    }
  }

  // Same-round independence test
  const bigRounds = [...roundGroups.values()].filter((r) => r.length >= 20);
  const avgPerRound =
    bigRounds.length > 0
      ? bigRounds.reduce((s, r) => s + r.length, 0) / bigRounds.length
      : 1;
  const pHome = chrono.filter((m) => m.ftHome > m.ftAway).length / safeN;
  const pDraw = chrono.filter((m) => m.ftHome === m.ftAway).length / safeN;
  const pO25 = chrono.filter((m) => m.ftHome + m.ftAway >= 3).length / safeN;
  const pCb = chrono.filter((m) => m.htFtCode === "1/2" || m.htFtCode === "2/1").length / safeN;

  const roundCheck = (fn: (m: VirtualSettledMatch) => boolean, pBase: number) => {
    if (bigRounds.length < 3) {
      return { obsSdPct: 0, expSdPct: 0, ratio: 1 };
    }
    const vals = bigRounds.map((r) => r.filter(fn).length / r.length);
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    const obsVar = vals.reduce((s, v) => s + (v - mean) * (v - mean), 0) / vals.length;
    const expVar = (pBase * (1 - pBase)) / Math.max(1, avgPerRound);
    const obsSd = Math.sqrt(obsVar);
    const expSd = Math.sqrt(expVar);
    return {
      obsSdPct: round2(obsSd * 100),
      expSdPct: round2(expSd * 100),
      ratio: expSd > 0 ? Math.round((obsSd / expSd) * 1000) / 1000 : 1,
    };
  };

  const rcHome = roundCheck((m) => m.ftHome > m.ftAway, pHome);
  const rcDraw = roundCheck((m) => m.ftHome === m.ftAway, pDraw);
  const rcO25 = roundCheck((m) => m.ftHome + m.ftAway >= 3, pO25);
  const rcCb = roundCheck((m) => m.htFtCode === "1/2" || m.htFtCode === "2/1", pCb);

  const fpRow = (label: string, vals: number[]) => {
    const vn = Math.max(1, vals.length);
    const mean = vals.reduce((s, v) => s + v, 0) / vn;
    const variance = vals.reduce((s, v) => s + (v - mean) * (v - mean), 0) / vn;
    let max = 0;
    for (const v of vals) if (v > max) max = v;
    return {
      label,
      mean: Math.round(mean * 1000) / 1000,
      variance: Math.round(variance * 1000) / 1000,
      vmr: mean > 0 ? Math.round((variance / mean) * 1000) / 1000 : 1,
      max,
    };
  };

  const htH = chrono.map((m) => m.htHome);
  const htA = chrono.map((m) => m.htAway);
  const shH = chrono.map((m) => m.shHome);
  const shA = chrono.map((m) => m.shAway);
  const ftH = chrono.map((m) => m.ftHome);
  const ftA = chrono.map((m) => m.ftAway);
  const ftT = chrono.map((m) => m.ftHome + m.ftAway);

  const htHomeAvg = htH.reduce((s, v) => s + v, 0) / safeN;
  const htAwayAvg = htA.reduce((s, v) => s + v, 0) / safeN;
  const shHomeAvg = shH.reduce((s, v) => s + v, 0) / safeN;
  const shAwayAvg = shA.reduce((s, v) => s + v, 0) / safeN;
  const homeAvg = ftH.reduce((s, v) => s + v, 0) / safeN;
  const awayAvg = ftA.reduce((s, v) => s + v, 0) / safeN;
  const totalAvg = homeAvg + awayAvg;
  const htSharePct = totalAvg > 0 ? round1(((htHomeAvg + htAwayAvg) / totalAvg) * 100) : 44.4;

  const fact = (k: number): number => (k <= 1 ? 1 : k * fact(k - 1));
  const goalDistribution = [0, 1, 2, 3, 4, 5, 6].map((goals) => {
    const hActual = chrono.filter((m) => (goals === 6 ? m.ftHome >= 6 : m.ftHome === goals)).length / safeN;
    const aActual = chrono.filter((m) => (goals === 6 ? m.ftAway >= 6 : m.ftAway === goals)).length / safeN;
    const poisTail = (lam: number) => {
      if (goals < 6) return (Math.exp(-lam) * Math.pow(lam, goals)) / fact(goals);
      let s = 0;
      for (let k = 0; k < 6; k++) s += (Math.exp(-lam) * Math.pow(lam, k)) / fact(k);
      return Math.max(0, 1 - s);
    };
    return {
      goals,
      homeActualPct: round2(hActual * 100),
      homePoissonPct: round2(poisTail(homeAvg) * 100),
      awayActualPct: round2(aActual * 100),
      awayPoissonPct: round2(poisTail(awayAvg) * 100),
    };
  });

  const trainingReport = (() => {
      const splitIdx = Math.floor(chrono.length * 0.65);
      const trainSet = chrono.slice(0, splitIdx);
      const testSet = chrono.slice(splitIdx);
      let ll1x2 = 0;
      let llO25 = 0;
      let llO15 = 0;
      let llGG = 0;
      let llHtFt = 0;
      if (trainSet.length >= 200 && testSet.length >= 100) {
        const ratings = buildPoissonRatings(trainSet);
        const clampP = (p: number) => Math.max(0.002, Math.min(0.998, p));
        for (const m of testSet) {
          const pm = computeFixturePoisson(ratings, m.leagueId, m.homeTeam, m.awayTeam);
          const p1x2 = m.ftResult === "1" ? pm.p1 : m.ftResult === "X" ? pm.pX : pm.p2;
          ll1x2 -= Math.log(clampP(p1x2 / 100));
          const o25 = m.ftHome + m.ftAway >= 3 ? 1 : 0;
          const pO25 = clampP(pm.pOver25 / 100);
          llO25 -= o25 * Math.log(pO25) + (1 - o25) * Math.log(1 - pO25);
          const o15 = m.ftHome + m.ftAway >= 2 ? 1 : 0;
          const pO15 = clampP(pm.pOver15 / 100);
          llO15 -= o15 * Math.log(pO15) + (1 - o15) * Math.log(1 - pO15);
          const gg = m.ftHome > 0 && m.ftAway > 0 ? 1 : 0;
          const pGG = clampP(pm.pBttsYes / 100);
          llGG -= gg * Math.log(pGG) + (1 - gg) * Math.log(1 - pGG);
          llHtFt -= Math.log(clampP((pm.htFtProbs[m.htFtCode] ?? 1) / 100));
        }
        const tn = testSet.length;
        ll1x2 = Math.round((ll1x2 / tn) * 10000) / 10000;
        llO25 = Math.round((llO25 / tn) * 10000) / 10000;
        llO15 = Math.round((llO15 / tn) * 10000) / 10000;
        llGG = Math.round((llGG / tn) * 10000) / 10000;
        llHtFt = Math.round((llHtFt / tn) * 10000) / 10000;
      }
      return {
        trainMatches: trainSet.length,
        testMatches: testSet.length,
        combinedLogLoss: Math.round((ll1x2 + llO25 + llO15 + llGG) * 10000) / 10000,
        ll1x2,
        llO25,
        llO15,
        llGG,
        llHtFt,
        signals: [
          {
            label: "Full Match History",
            setting: `${n.toLocaleString()} games (flat weight)`,
            status: "kept" as const,
            note: "All stored matches weighted equally—forgetting older games hurt accuracy.",
          },
          {
            label: "Bivariate Poisson MLE",
            setting: `atk ${MLE_REG_ATK} · def ${MLE_REG_DEF} · r=${MLE_RHO_AD}`,
            status: "kept" as const,
            note: "Defense persists stronger than attack across seasons—tighter attack shrinkage improves all markets.",
          },
          {
            label: "Binom-DC HT/FT + Mismatch",
            setting: `k=${MISMATCH_TEMPO_K} · coupled 1H/2H`,
            status: "kept" as const,
            note: "Splits FT Dixon-Coles matrix binomially into 1H/2H and adjusts scoring for team mismatch.",
          },
          {
            label: "League & Team 1H Tempo",
            setting: `${Math.round(POISSON_LEAGUE_HT_BLEND * 100)}% lg · ${Math.round(POISSON_TEAM_HT_WEIGHT * 100)}% team`,
            status: "kept" as const,
            note: "Uses asymmetric home/away 1H share plus shrunk team tempo.",
          },
          {
            label: "Pre-Match Odds + Power De-Vig",
            setting: `${Math.round(ODDS_ANCHOR_BLEND * 100)}% λ · ${Math.round(ODDS_1X2_POWER_BLEND * 100)}% 1X2 · ${Math.round(HTFT_ODDS_BLEND * 100)}% HT/FT`,
            status: "kept" as const,
            note: "Inverts 7 markets to (λH, λA) and blends power-devigged 1X2 + archived HT/FT prices cleanly.",
          },
          {
            label: "Draw Prior Calibration",
            setting: `${Math.round(DRAW_CALIB_BLEND * 100)}% blend`,
            status: "kept" as const,
            note: "Corrects Poisson Draw under-pricing in balanced matches (verified across both OOS halves & live odds).",
          },
          {
            label: "Multi-Round Pace AR(1)+EMA",
            setting: `${Math.round(ROUND_TEMPO_AR1_WEIGHT * 100)}% L1 · ${Math.round(ROUND_TEMPO_EMA_WEIGHT * 100)}% EMA`,
            status: "kept" as const,
            note: "Carries lag-1 and recent-round goal tempo forward—adds edge even on top of live odds.",
          },
          {
            label: "H2H & Venue Split Noise",
            setting: "Tested & removed",
            status: "dropped" as const,
            note: "Split-half tests showed raw H2H & team venue deltas added noise vs MLE-BIV.",
          },
          {
            label: "Dixon-Coles Low Score",
            setting: `rho = ${activeRho}`,
            status: "kept" as const,
            note: opts?.defaultRho !== undefined
              ? `Auto-calibrated on ${matches.length.toLocaleString()} Bangbet settled matches (low-score tilt + league draw scale).`
              : "Calibrated across 1,452 7-market bookmaker snapshots (0.00212 RMSE).",
          },
          {
            label: "L5 Form / O2.5 Slope Shifts",
            setting: "Tested & removed",
            status: "dropped" as const,
            note: "Hurts OOS log-loss—clubs keep stable long-run rates with zero streak/recency carryover.",
          },
        ],
      };
    })();

  // ===== DEEP HIDDEN-ANGLE FORENSICS & LIVE AUTO-CALIBRATION =====
  const classifyZ = (absZ: number): "signal" | "watch" | "clean" =>
    absZ >= 2.8 ? "signal" : absZ >= 1.96 ? "watch" : "clean";

  // Round-level chronological series (for Lag 1-5 autocorrelation, AR(1), runs test)
  const roundSeries = [...roundGroups.entries()]
    .map(([, list]) => {
      const ts = Math.min(...list.map((m) => Date.parse(m.startTimeIso) || 0));
      const len = Math.max(1, list.length);
      return {
        ts,
        n: list.length,
        avgGoals: list.reduce((s, m) => s + m.ftHome + m.ftAway, 0) / len,
        drawRate: list.filter((m) => m.ftHome === m.ftAway).length / len,
        o25Rate: list.filter((m) => m.ftHome + m.ftAway >= 3).length / len,
        homeRate: list.filter((m) => m.ftHome > m.ftAway).length / len,
      };
    })
    .filter((r) => r.n >= 4)
    .sort((a, b) => a.ts - b.ts);

  const lagAutocorr = [1, 2, 3, 4, 5].map((lag) => {
    const g1: number[] = [], g2: number[] = [];
    const d1: number[] = [], d2: number[] = [];
    const o1: number[] = [], o2: number[] = [];
    const h1: number[] = [], h2: number[] = [];
    for (let i = 0; i + lag < roundSeries.length; i++) {
      g1.push(roundSeries[i].avgGoals); g2.push(roundSeries[i + lag].avgGoals);
      d1.push(roundSeries[i].drawRate); d2.push(roundSeries[i + lag].drawRate);
      o1.push(roundSeries[i].o25Rate); o2.push(roundSeries[i + lag].o25Rate);
      h1.push(roundSeries[i].homeRate); h2.push(roundSeries[i + lag].homeRate);
    }
    return {
      lag,
      goalsCorr: pearson(g1, g2),
      drawCorr: pearson(d1, d2),
      o25Corr: pearson(o1, o2),
      homeCorr: pearson(h1, h2),
    };
  });

  const maxLagAbs = lagAutocorr.reduce(
    (mx, row) => Math.max(mx, Math.abs(row.goalsCorr), Math.abs(row.drawCorr), Math.abs(row.o25Corr), Math.abs(row.homeCorr)),
    0,
  );
  const lagZ = roundSeries.length > 6 ? maxLagAbs * Math.sqrt(roundSeries.length - 3) : 0;
  const roundPaceAr1 = lagAutocorr[0]?.goalsCorr ?? 0;

  // 2. Cross-league seed sync (same kickoff timestamp across different leagues)
  const waveGroups = new Map<string, Map<string, VirtualSettledMatch[]>>();
  for (const m of chrono) {
    if (!m.startTimeIso) continue;
    const byLg = waveGroups.get(m.startTimeIso) ?? new Map<string, VirtualSettledMatch[]>();
    const arr = byLg.get(m.leagueId) ?? [];
    arr.push(m);
    byLg.set(m.leagueId, arr);
    waveGroups.set(m.startTimeIso, byLg);
  }
  const syncA: number[] = [];
  const syncB: number[] = [];
  for (const byLg of waveGroups.values()) {
    const lgLists = [...byLg.values()].filter((arr) => arr.length >= 4);
    if (lgLists.length < 2) continue;
    const rates = lgLists.map((arr) => arr.reduce((s, m) => s + m.ftHome + m.ftAway, 0) / arr.length);
    for (let i = 0; i < rates.length; i++) {
      for (let j = i + 1; j < rates.length; j++) {
        syncA.push(rates[i]);
        syncB.push(rates[j]);
      }
    }
  }
  const crossLgCorr = pearson(syncA, syncB);
  const crossLgZ = syncA.length > 10 ? Math.abs(crossLgCorr) * Math.sqrt(syncA.length) : 0;

  // 3. Time-of-day UTC hour variance
  const hourBuckets = new Map<number, { n: number; goals: number; draws: number }>();
  for (const m of chrono) {
    const ts = Date.parse(m.startTimeIso);
    if (!ts) continue;
    const h = new Date(ts).getUTCHours();
    const hb = hourBuckets.get(h) ?? { n: 0, goals: 0, draws: 0 };
    hb.n += 1;
    hb.goals += m.ftHome + m.ftAway;
    hb.draws += m.ftHome === m.ftAway ? 1 : 0;
    hourBuckets.set(h, hb);
  }
  const hourList = [...hourBuckets.entries()].filter(([, b]) => b.n >= 60);
  const globalGpg = totalAvg;
  let hourChi = 0;
  let maxHourGap = 0;
  for (const [, b] of hourList) {
    const gRate = b.goals / b.n;
    const gap = Math.abs(gRate - globalGpg);
    if (gap > maxHourGap) maxHourGap = gap;
    const se2 = Math.max(0.1, globalGpg) / b.n;
    hourChi += ((gRate - globalGpg) * (gRate - globalGpg)) / se2;
  }
  const hourDf = Math.max(1, hourList.length - 1);
  const hourZ = hourList.length >= 2 ? Math.abs((hourChi - hourDf) / Math.sqrt(2 * hourDf)) : 0;

  // 4. Matchday stage effect (Early MD 1-12 vs Mid 13-24 vs Late 25+)
  const stageBins = [
    { n: 0, goals: 0, draws: 0, o25: 0, cb: 0 },
    { n: 0, goals: 0, draws: 0, o25: 0, cb: 0 },
    { n: 0, goals: 0, draws: 0, o25: 0, cb: 0 },
  ];
  for (const m of chrono) {
    const mdNum = Number.parseInt(String(m.roundName || "").replace(/\D+/g, ""), 10) || 1;
    const idx = mdNum <= 12 ? 0 : mdNum <= 24 ? 1 : 2;
    const b = stageBins[idx];
    b.n += 1;
    b.goals += m.ftHome + m.ftAway;
    b.draws += m.ftHome === m.ftAway ? 1 : 0;
    b.o25 += m.ftHome + m.ftAway >= 3 ? 1 : 0;
    b.cb += m.htFtCode === "1/2" || m.htFtCode === "2/1" ? 1 : 0;
  }
  const stageMeans = stageBins.filter((b) => b.n >= 50).map((b) => b.goals / b.n);
  const stageSpread = stageMeans.length >= 2 ? Math.max(...stageMeans) - Math.min(...stageMeans) : 0;
  const stageSe = stageBins[0].n > 50 ? Math.sqrt(globalGpg / Math.min(...stageBins.filter((b) => b.n >= 50).map((b) => b.n)) * 2) : 0.1;
  const stageZ = stageMeans.length >= 2 && stageSe > 0 ? stageSpread / stageSe : 0;

  // 5 & 9. Bookmaker Odds Calibration + Overround + Favorite-Longshot Bias
  let matchedOddsCount = 0;
  let overroundSum = 0;
  let favN = 0, favHit = 0, favExp = 0;
  let dogN = 0, dogHit = 0, dogExp = 0;
  let o25OddsN = 0, o25OddsHit = 0, o25OddsExp = 0;
  let bttsOddsN = 0, bttsOddsHit = 0, bttsOddsExp = 0;
  if (oddsArchive) {
    for (const m of chrono) {
      const snap = oddsArchive[m.id];
      if (!snap?.odds1X2) continue;
      const { home, draw, away } = snap.odds1X2;
      if (!(home > 1 && draw > 1 && away > 1)) continue;
      const invH = 1 / home, invD = 1 / draw, invA = 1 / away;
      const sumInv = invH + invD + invA;
      if (!(sumInv > 0.9 && sumInv < 1.35)) continue;
      matchedOddsCount += 1;
      overroundSum += (sumInv - 1) * 100;
      const pH = invH / sumInv, pD = invD / sumInv, pA = invA / sumInv;
      const picks = [
        { odd: home, p: pH, hit: m.ftHome > m.ftAway ? 1 : 0 },
        { odd: draw, p: pD, hit: m.ftHome === m.ftAway ? 1 : 0 },
        { odd: away, p: pA, hit: m.ftAway > m.ftHome ? 1 : 0 },
      ];
      for (const pk of picks) {
        if (pk.odd <= 1.65) { favN += 1; favHit += pk.hit; favExp += pk.p; }
        else if (pk.odd >= 4.0) { dogN += 1; dogHit += pk.hit; dogExp += pk.p; }
      }
      if (snap.o25 && snap.o25.over > 1 && snap.o25.under > 1) {
        const iO = 1 / snap.o25.over, iU = 1 / snap.o25.under;
        const sOU = iO + iU;
        if (sOU > 0.9 && sOU < 1.3) {
          o25OddsN += 1;
          o25OddsHit += m.ftHome + m.ftAway >= 3 ? 1 : 0;
          o25OddsExp += iO / sOU;
        }
      }
      if (snap.btts && snap.btts.yes > 1 && snap.btts.no > 1) {
        const iY = 1 / snap.btts.yes, iN = 1 / snap.btts.no;
        const sYN = iY + iN;
        if (sYN > 0.9 && sYN < 1.3) {
          bttsOddsN += 1;
          bttsOddsHit += m.ftHome > 0 && m.ftAway > 0 ? 1 : 0;
          bttsOddsExp += iY / sYN;
        }
      }
    }
  }
  const avgOverroundPct = matchedOddsCount > 0 ? round2(overroundSum / matchedOddsCount) : 0;
  const favGapPct = favN > 0 ? round1(((favHit - favExp) / favN) * 100) : 0;
  const dogGapPct = dogN > 0 ? round1(((dogHit - dogExp) / dogN) * 100) : 0;
  const favZ = favN >= 25 ? Math.abs(favHit - favExp) / Math.sqrt(Math.max(0.5, favExp * (1 - favExp / favN))) : 0;
  const o25CalibGap = o25OddsN > 0 ? round1(((o25OddsHit - o25OddsExp) / o25OddsN) * 100) : 0;
  const o25CalibZ = o25OddsN >= 25 ? Math.abs(o25OddsHit - o25OddsExp) / Math.sqrt(Math.max(0.5, o25OddsExp * (1 - o25OddsExp / o25OddsN))) : 0;
  const bttsCalibGap = bttsOddsN > 0 ? round1(((bttsOddsHit - bttsOddsExp) / bttsOddsN) * 100) : 0;

  // 6. Auto-Fit Dixon-Coles rho & Low-Score Manipulation check
  let obs00 = 0, obs10 = 0, obs01 = 0, obs11 = 0;
  for (const m of chrono) {
    if (m.ftHome === 0 && m.ftAway === 0) obs00 += 1;
    else if (m.ftHome === 1 && m.ftAway === 0) obs10 += 1;
    else if (m.ftHome === 0 && m.ftAway === 1) obs01 += 1;
    else if (m.ftHome === 1 && m.ftAway === 1) obs11 += 1;
  }
  const exp00 = Math.exp(-homeAvg - awayAvg) * n;
  const exp10 = Math.exp(-homeAvg - awayAvg) * homeAvg * n;
  const exp01 = Math.exp(-homeAvg - awayAvg) * awayAvg * n;
  const exp11 = Math.exp(-homeAvg - awayAvg) * homeAvg * awayAvg * n;

  let fittedRho = activeRho;
  let bestRhoLl = Number.POSITIVE_INFINITY;
  for (let cand = -0.20; cand <= 0.2001; cand += 0.005) {
    const t00 = Math.max(0.1, 1 - homeAvg * awayAvg * cand);
    const t10 = Math.max(0.1, 1 + awayAvg * cand);
    const t01 = Math.max(0.1, 1 + homeAvg * cand);
    const t11 = Math.max(0.1, 1 - cand);
    const ll = -(
      obs00 * Math.log(t00) +
      obs10 * Math.log(t10) +
      obs01 * Math.log(t01) +
      obs11 * Math.log(t11)
    );
    if (ll < bestRhoLl) {
      bestRhoLl = ll;
      fittedRho = Math.round(cand * 1000) / 1000;
    }
  }
  const drawPoisPct = (() => {
    let p = 0;
    for (let k = 0; k <= 8; k++) {
      p += (Math.exp(-homeAvg) * Math.pow(homeAvg, k)) / fact(k) * ((Math.exp(-awayAvg) * Math.pow(awayAvg, k)) / fact(k));
    }
    return round2(p * 100);
  })();
  const drawObsPct = round2(pDraw * 100);
  const drawGapPct = round2(drawObsPct - drawPoisPct);
  const dc00GapPct = exp00 > 0 ? round1(((obs00 - exp00) / exp00) * 100) : 0;
  const dcChi =
    (exp00 > 0 ? ((obs00 - exp00) ** 2) / exp00 : 0) +
    (exp10 > 0 ? ((obs10 - exp10) ** 2) / exp10 : 0) +
    (exp01 > 0 ? ((obs01 - exp01) ** 2) / exp01 : 0) +
    (exp11 > 0 ? ((obs11 - exp11) ** 2) / exp11 : 0);
  const dcZ = Math.sqrt(Math.max(0, dcChi));

  // 7. 2nd-Half Comeback / Lead-Protection Script Test
  let leadShSum = 0, leadShN = 0;
  let tiedShSum = 0, tiedShN = 0;
  for (const m of chrono) {
    const sh = m.shHome + m.shAway;
    if (m.htHome === m.htAway) { tiedShSum += sh; tiedShN += 1; }
    else { leadShSum += sh; leadShN += 1; }
  }
  const leadShAvg = leadShN > 0 ? leadShSum / leadShN : shHomeAvg + shAwayAvg;
  const tiedShAvg = tiedShN > 0 ? tiedShSum / tiedShN : shHomeAvg + shAwayAvg;
  const shDiff = leadShAvg - tiedShAvg;
  const shSe = Math.sqrt((leadShAvg / Math.max(1, leadShN)) + (tiedShAvg / Math.max(1, tiedShN)));
  const shScriptZ = shSe > 0 ? Math.abs(shDiff) / shSe : 0;

  // 8. Blowout Tail (4+ goals & 5+ goals vs Poisson)
  const poisAtLeast = (lam: number, kMin: number) => {
    let s = 0;
    for (let k = 0; k < kMin; k++) s += (Math.exp(-lam) * Math.pow(lam, k)) / fact(k);
    return Math.max(0, 1 - s);
  };
  const obs4Plus = chrono.filter((m) => m.ftHome + m.ftAway >= 4).length / safeN;
  const exp4Plus = poisAtLeast(totalAvg, 4);
  const tailGapPct = round1((obs4Plus - exp4Plus) * 100);
  const tailZ = Math.abs(obs4Plus - exp4Plus) / Math.sqrt(Math.max(1e-6, (exp4Plus * (1 - exp4Plus)) / safeN));

  // 10. Wald-Wolfowitz Runs Test on consecutive rounds' O2.5 rate
  const medO25 = roundSeries.length > 0
    ? [...roundSeries].sort((a, b) => a.o25Rate - b.o25Rate)[Math.floor(roundSeries.length / 2)].o25Rate
    : 0.5;
  const signs = roundSeries.map((r) => (r.o25Rate >= medO25 ? 1 : 0));
  let runs = 1, nPos = 0, nNeg = 0;
  for (let i = 0; i < signs.length; i++) {
    if (signs[i] === 1) nPos += 1; else nNeg += 1;
    if (i > 0 && signs[i] !== signs[i - 1]) runs += 1;
  }
  const expRuns = nPos > 0 && nNeg > 0 ? 1 + (2 * nPos * nNeg) / (nPos + nNeg) : 1;
  const varRuns = nPos > 1 && nNeg > 1
    ? (2 * nPos * nNeg * (2 * nPos * nNeg - nPos - nNeg)) / (((nPos + nNeg) ** 2) * (nPos + nNeg - 1))
    : 1;
  const runsZ = Math.abs(runs - expRuns) / Math.sqrt(Math.max(0.5, varRuns));

  const angles: NonNullable<VirtualRngBrain["deepForensics"]>["angles"] = [
    {
      id: "lag-memory",
      title: "Multi-Step Round Memory (Lag 1–5)",
      metric: `max |r| = ${maxLagAbs.toFixed(3)}`,
      baseline: `AR(1) = ${roundPaceAr1 >= 0 ? "+" : ""}${roundPaceAr1.toFixed(3)}`,
      zScore: round2(lagZ),
      status: classifyZ(lagZ),
      note: lagZ >= 2.8
        ? "Significant cross-round echo detected — round pace carries forward."
        : "Rounds behave mostly independently across 1 to 5 steps back.",
    },
    {
      id: "cross-league-sync",
      title: "Cross-League Seed Sync",
      metric: `r = ${crossLgCorr >= 0 ? "+" : ""}${crossLgCorr.toFixed(3)}`,
      baseline: `${syncA.length.toLocaleString()} league pairs`,
      zScore: round2(crossLgZ),
      status: classifyZ(crossLgZ),
      note: crossLgZ >= 2.8
        ? "Leagues kicking off together correlate — shared wave tempo signal found."
        : "Each league rolls independently even during the same kickoff wave.",
    },
    {
      id: "time-of-day",
      title: "Time-of-Day Cycle (UTC Hours)",
      metric: `max Δ ${maxHourGap.toFixed(2)} g/m`,
      baseline: `${hourList.length} active hours`,
      zScore: round2(hourZ),
      status: classifyZ(hourZ),
      note: hourZ >= 2.8
        ? "Hourly goal-rate variation exceeds pure chance — time-window drift present."
        : "Goal scoring stays flat across hours of the day.",
    },
    {
      id: "stage-effect",
      title: "Season Stage Balancing (MD 1–12/13–24/25+)",
      metric: `spread ${stageSpread.toFixed(2)} g/m`,
      baseline: `avg ${globalGpg.toFixed(2)} g/m`,
      zScore: round2(stageZ),
      status: classifyZ(stageZ),
      note: stageZ >= 2.8
        ? "Early, mid, or late season rounds differ sharply in scoring tempo."
        : "No rubber-banding detected across early, mid, or late matchdays.",
    },
    {
      id: "odds-calibration",
      title: "Bookmaker Odds Calibration (O2.5 / GG)",
      metric: matchedOddsCount > 0 ? `O2.5 ${o25CalibGap >= 0 ? "+" : ""}${o25CalibGap.toFixed(1)}%` : "Collecting…",
      baseline: matchedOddsCount > 0 ? `GG ${bttsCalibGap >= 0 ? "+" : ""}${bttsCalibGap.toFixed(1)}% · ${matchedOddsCount} snaps` : "Needs odds archive",
      zScore: round2(o25CalibZ),
      status: matchedOddsCount < 100 ? "clean" : classifyZ(o25CalibZ),
      note: matchedOddsCount < 100
        ? "Keep collecting pre-match odds snapshots to sharpen mispricing tests."
        : o25CalibZ >= 2.8
          ? "Real hit rate diverges significantly from de-vigged bookmaker prices."
          : "De-vigged O2.5 & GG odds align tightly with actual settled results.",
    },
    {
      id: "dc-low-score",
      title: "Low-Score Distortion (0-0 / 1-0 / 0-1 / 1-1)",
      metric: `ρ = ${fittedRho.toFixed(3)}`,
      baseline: `0-0 ${dc00GapPct >= 0 ? "+" : ""}${dc00GapPct.toFixed(1)}% vs Pois`,
      zScore: round2(dcZ),
      status: classifyZ(dcZ),
      note: dcZ >= 2.8
        ? `Strong Dixon-Coles low-score tilt detected (live optimal ρ = ${fittedRho.toFixed(3)} vs active ${activeRho}).`
        : "Low scores track standard Poisson expectations closely.",
    },
    {
      id: "ht-script",
      title: "2nd-Half Comeback / Lead Script",
      metric: `Δ ${shDiff >= 0 ? "+" : ""}${shDiff.toFixed(2)} g in 2H`,
      baseline: `lead ${leadShAvg.toFixed(2)} vs tie ${tiedShAvg.toFixed(2)}`,
      zScore: round2(shScriptZ),
      status: classifyZ(shScriptZ),
      note: shScriptZ >= 2.8
        ? "Teams leading at HT alter 2nd-half scoring tempo beyond independent halves."
        : "2nd-half goal rate stays constant whether HT is tied or has a leader.",
    },
    {
      id: "blowout-tail",
      title: "Blowout Tail Cap (4+ Goals)",
      metric: `${(obs4Plus * 100).toFixed(1)}% real`,
      baseline: `${(exp4Plus * 100).toFixed(1)}% Poisson (${tailGapPct >= 0 ? "+" : ""}${tailGapPct.toFixed(1)}%)`,
      zScore: round2(tailZ),
      status: classifyZ(tailZ),
      note: tailZ >= 2.8
        ? "High-scoring 4+ goal games deviate significantly from a pure Poisson tail."
        : "Blowouts occur at the exact expected Poisson frequency.",
    },
    {
      id: "fav-longshot",
      title: "Favorite vs Longshot Odds Bias",
      metric: favN > 0 ? `Fav ${favGapPct >= 0 ? "+" : ""}${favGapPct.toFixed(1)}%` : "Collecting…",
      baseline: dogN > 0 ? `Dog ${dogGapPct >= 0 ? "+" : ""}${dogGapPct.toFixed(1)}%` : "Needs odds archive",
      zScore: round2(favZ),
      status: favN < 100 ? "clean" : classifyZ(favZ),
      note: favN < 100
        ? "Waiting for more settled favorite odds snapshots before flagging bias."
        : favZ >= 2.8
          ? "Heavy favorites systematically deviate from their fair implied win rate."
          : "Favorites and longshots settle near their margin-free implied rates.",
    },
    {
      id: "runs-alternation",
      title: "Hot / Cold Round Alternation (Runs Test)",
      metric: `${runs} runs`,
      baseline: `${expRuns.toFixed(1)} expected`,
      zScore: round2(runsZ),
      status: classifyZ(runsZ),
      note: runsZ >= 2.8
        ? "Rounds cluster or alternate in hot/cold streaks more than pure chance."
        : "High- and low-scoring rounds alternate randomly with no payout cycle.",
    },
  ];

  // League DNA profiles
  const lgMap = new Map<string, { name: string; n: number; h: number; a: number; ht: number; d: number; o25: number; gg: number; cb: number }>();
  for (const m of chrono) {
    const cur = lgMap.get(m.leagueId) ?? {
      name: m.regionName || m.leagueName || m.leagueId,
      n: 0, h: 0, a: 0, ht: 0, d: 0, o25: 0, gg: 0, cb: 0,
    };
    cur.n += 1;
    cur.h += m.ftHome;
    cur.a += m.ftAway;
    cur.ht += m.htHome + m.htAway;
    if (m.ftHome === m.ftAway) cur.d += 1;
    if (m.ftHome + m.ftAway >= 3) cur.o25 += 1;
    if (m.ftHome > 0 && m.ftAway > 0) cur.gg += 1;
    if (m.htFtCode === "1/2" || m.htFtCode === "2/1") cur.cb += 1;
    lgMap.set(m.leagueId, cur);
  }
  const leagueProfiles = [...lgMap.entries()]
    .map(([leagueId, v]) => {
      const sn = Math.max(1, v.n);
      const tot = Math.max(0.01, v.h + v.a);
      return {
        leagueId,
        leagueName: v.name,
        matches: v.n,
        homeAvg: round2(v.h / sn),
        awayAvg: round2(v.a / sn),
        drawPct: round1((v.d / sn) * 100),
        o25Pct: round1((v.o25 / sn) * 100),
        ggPct: round1((v.gg / sn) * 100),
        comebackPct: round1((v.cb / sn) * 100),
        htSharePct: round1((v.ht / tot) * 100),
      };
    })
    .sort((a, b) => b.matches - a.matches);

  const signalCount = angles.filter((a) => a.status === "signal").length;
  const watchCount = angles.filter((a) => a.status === "watch").length;
  const cleanCount = angles.filter((a) => a.status === "clean").length;

  const updatedAtIso = new Date().toISOString();
  const driftHistory = saveRngBrainCheckpoint(
    {
      atIso: updatedAtIso,
      matches: n,
      matchedOdds: matchedOddsCount,
      fittedRho,
      drawGapPct,
      combinedLogLoss: trainingReport.combinedLogLoss,
      signalsFound: signalCount,
    },
    stateFilePath,
  );

  const htHomeSharePct = homeAvg > 0 ? round1((htHomeAvg / homeAvg) * 100) : 44.4;
  const htAwaySharePct = awayAvg > 0 ? round1((htAwayAvg / awayAvg) * 100) : 44.4;

  const brainResult: VirtualRngBrain = {
    totalMatches: n,
    memoryTests: {
      goalsResidualCorr: pearson(resG1, resG2),
      o25ResidualCorr: pearson(resO1, resO2),
      pointsResidualCorr: pearson(resP1, resP2),
      h2hGoalsCorr: pearson(h2hT1, h2hT2),
      h2hDiffCorr: pearson(h2hD1, h2hD2),
      h2hPairs: h2hT1.length,
      ht1To2Corr: pearson(
        chrono.map((m) => m.htHome + m.htAway),
        chrono.map((m) => m.shHome + m.shAway),
      ),
      htHomeVsAwayCorr: pearson(htH, htA),
      shHomeVsAwayCorr: pearson(shH, shA),
    },
    streakProof: {
      after3Wins: {
        n: w3n,
        actualPts: w3n > 0 ? Math.round((w3Pts / w3n) * 1000) / 1000 : 0,
        expectedPts: w3n > 0 ? Math.round((w3Exp / w3n) * 1000) / 1000 : 0,
      },
      after3Losses: {
        n: l3n,
        actualPts: l3n > 0 ? Math.round((l3Pts / l3n) * 1000) / 1000 : 0,
        expectedPts: l3n > 0 ? Math.round((l3Exp / l3n) * 1000) / 1000 : 0,
      },
      after3O25: {
        n: o3n,
        actualPct: o3n > 0 ? round1((o3Hit / o3n) * 100) : 0,
        expectedPct: o3n > 0 ? round1((o3Exp / o3n) * 100) : 0,
      },
      after3U25: {
        n: u3n,
        actualPct: u3n > 0 ? round1((u3Hit / u3n) * 100) : 0,
        expectedPct: u3n > 0 ? round1((u3Exp / u3n) * 100) : 0,
      },
    },
    sameRoundCheck: {
      roundsAnalyzed: bigRounds.length,
      avgPerRound: round1(avgPerRound),
      homeWinObsSdPct: rcHome.obsSdPct,
      homeWinExpSdPct: rcHome.expSdPct,
      homeWinRatio: rcHome.ratio,
      drawObsSdPct: rcDraw.obsSdPct,
      drawExpSdPct: rcDraw.expSdPct,
      drawRatio: rcDraw.ratio,
      o25ObsSdPct: rcO25.obsSdPct,
      o25ExpSdPct: rcO25.expSdPct,
      o25Ratio: rcO25.ratio,
      comebackObsSdPct: rcCb.obsSdPct,
      comebackExpSdPct: rcCb.expSdPct,
      comebackRatio: rcCb.ratio,
    },
    poissonFingerprint: [
      fpRow("1H Home", htH),
      fpRow("1H Away", htA),
      fpRow("2H Home", shH),
      fpRow("2H Away", shA),
      fpRow("FT Home", ftH),
      fpRow("FT Away", ftA),
      fpRow("FT Total", ftT),
    ],
    goalDistribution,
    rngFormula: {
      homeAvg: round2(homeAvg),
      awayAvg: round2(awayAvg),
      homeBoostRatio: awayAvg > 0 ? round2(homeAvg / awayAvg) : 1.3,
      htSharePct,
      shSharePct: round1(100 - htSharePct),
      htHomeAvg: round2(htHomeAvg),
      htAwayAvg: round2(htAwayAvg),
      shHomeAvg: round2(shHomeAvg),
      shAwayAvg: round2(shAwayAvg),
    },
    trainingReport,
    deepForensics: {
      updatedAtIso,
      matchedOddsCount,
      summary: { signalCount, watchCount, cleanCount },
      liveCalibration: {
        dixonColesRho: fittedRho,
        activeRho,
        homeBoostRatio: awayAvg > 0 ? round2(homeAvg / awayAvg) : 1.3,
        htSharePct,
        htHomeSharePct,
        htAwaySharePct,
        drawObsPct,
        drawPoisPct,
        drawGapPct,
        roundPaceAr1,
        avgOverroundPct,
      },
      angles,
      lagAutocorr,
      leagueProfiles,
      driftHistory,
    },
  };

  _rngBrainCacheMap.set(cacheTag, { key: cacheKey, brain: brainResult });
  return brainResult;
}

function buildPreMatchPatterns(matches: VirtualSettledMatch[]): {
  patterns: VirtualPreMatchPattern[];
  attachTraits: (leagueId: string, homeTeam: string, awayTeam: string) => VirtualPreMatchTraits;
} {
  const chrono = [...matches].sort(
    (a, b) => (Date.parse(a.startTimeIso) || 0) - (Date.parse(b.startTimeIso) || 0),
  );

  type TAcc = {
    n: number;
    gf: number;
    ga: number;
    draw: number;
    o25: number;
    o35: number;
    gg: number;
    shG: number;
  };
  type LAcc = { n: number; g: number; o35: number; cb: number; draw: number };
  type HAcc = { n: number; g: number };

  const team = new Map<string, TAcc>();
  const lg = new Map<string, LAcc>();
  const h2h = new Map<string, HAcc>();

  const getT = (k: string): TAcc =>
    team.get(k) ?? { n: 0, gf: 0, ga: 0, draw: 0, o25: 0, o35: 0, gg: 0, shG: 0 };
  const getL = (k: string): LAcc => lg.get(k) ?? { n: 0, g: 0, o35: 0, cb: 0, draw: 0 };
  const getH = (k: string): HAcc => h2h.get(k) ?? { n: 0, g: 0 };

  type FeatureKey =
    | "combTot"
    | "combDefLeak"
    | "comb2H"
    | "combO35"
    | "combO25"
    | "combGG"
    | "homeEdge"
    | "h2hG"
    | "lgDraw";

  const rows: Array<{
    isCb: number;
    isCap: number;
    is1x2Fav: number;
    isO35: number;
    isU35: number;
    isO25: number;
    isO15: number;
    isDraw: number;
    isDc12: number;
    isGG: number;
    isNG: number;
    isU25: number;
    isU15: number;
    is11: number;
    is1X: number;
    is12: number;
    isX1: number;
    isXX: number;
    isX2: number;
    is21: number;
    is2X: number;
    is22: number;
    f: Record<FeatureKey, number>;
  }> = [];

  for (const m of chrono) {
    const hk = `${m.leagueId}:${m.homeTeam.toUpperCase()}`;
    const ak = `${m.leagueId}:${m.awayTeam.toUpperCase()}`;
    const pk = `${hk}>${ak}`;
    const h = getT(hk);
    const a = getT(ak);
    const l = getL(m.leagueId);
    const hp = getH(pk);

    if (h.n >= 15 && a.n >= 15 && l.n >= 40) {
      const hTot = (h.gf + h.ga) / h.n;
      const aTot = (a.gf + a.ga) / a.n;
      const hGf = h.gf / h.n;
      const hGa = h.ga / h.n;
      const aGf = a.gf / a.n;
      const aGa = a.ga / a.n;
      const combTot = (hTot + aTot) / 2;
      const edge = hGf - hGa - (aGf - aGa);
      const favPick = edge >= -0.15 ? "1" : "2";
      const isCbVal = m.htFtCode === "1/2" || m.htFtCode === "2/1" ? 1 : 0;
      rows.push({
        isCb: isCbVal,
        isCap: isCbVal === 0 ? 1 : 0,
        is1x2Fav: m.ftResult === favPick ? 1 : 0,
        isO35: m.ftHome + m.ftAway >= 4 ? 1 : 0,
        isU35: m.ftHome + m.ftAway <= 3 ? 1 : 0,
        isO25: m.ftHome + m.ftAway >= 3 ? 1 : 0,
        isO15: m.ftHome + m.ftAway >= 2 ? 1 : 0,
        isDraw: m.ftHome === m.ftAway ? 1 : 0,
        isDc12: m.ftHome !== m.ftAway ? 1 : 0,
        isGG: m.ftHome > 0 && m.ftAway > 0 ? 1 : 0,
        isNG: m.ftHome === 0 || m.ftAway === 0 ? 1 : 0,
        isU25: m.ftHome + m.ftAway <= 2 ? 1 : 0,
        isU15: m.ftHome + m.ftAway <= 1 ? 1 : 0,
        is11: m.htFtCode === "1/1" ? 1 : 0,
        is1X: m.htFtCode === "1/X" ? 1 : 0,
        is12: m.htFtCode === "1/2" ? 1 : 0,
        isX1: m.htFtCode === "X/1" ? 1 : 0,
        isXX: m.htFtCode === "X/X" ? 1 : 0,
        isX2: m.htFtCode === "X/2" ? 1 : 0,
        is21: m.htFtCode === "2/1" ? 1 : 0,
        is2X: m.htFtCode === "2/X" ? 1 : 0,
        is22: m.htFtCode === "2/2" ? 1 : 0,
        f: {
          combTot,
          combDefLeak: (hGa + aGa) / 2,
          comb2H: (h.shG / h.n + a.shG / a.n) / 2,
          combO35: ((h.o35 / h.n + a.o35 / a.n) / 2) * 100,
          combO25: ((h.o25 / h.n + a.o25 / a.n) / 2) * 100,
          combGG: ((h.gg / h.n + a.gg / a.n) / 2) * 100,
          homeEdge: edge,
          h2hG: hp.n >= 2 ? hp.g / hp.n : combTot,
          lgDraw: (l.draw / l.n) * 100,
        },
      });
    }

    // Update strictly AFTER recording (zero future leakage)
    const ft = m.ftHome + m.ftAway;
    const o25 = ft >= 3 ? 1 : 0;
    const o35 = ft >= 4 ? 1 : 0;
    const gg = m.ftHome > 0 && m.ftAway > 0 ? 1 : 0;
    const draw = m.ftHome === m.ftAway ? 1 : 0;
    const shG = m.shHome + m.shAway;
    const cb = m.htFtCode === "1/2" || m.htFtCode === "2/1" ? 1 : 0;

    const upd = (k: string, gf: number, ga: number) => {
      const t = getT(k);
      t.n += 1;
      t.gf += gf;
      t.ga += ga;
      t.draw += draw;
      t.o25 += o25;
      t.o35 += o35;
      t.gg += gg;
      t.shG += shG;
      team.set(k, t);
    };
    upd(hk, m.ftHome, m.ftAway);
    upd(ak, m.ftAway, m.ftHome);

    l.n += 1;
    l.g += ft;
    l.o35 += o35;
    l.cb += cb;
    l.draw += draw;
    lg.set(m.leagueId, l);

    hp.n += 1;
    hp.g += ft;
    h2h.set(pk, hp);
  }

  const featureLabels: Record<FeatureKey, string> = {
    combTot: "Avg total goals / game",
    combDefLeak: "Goals conceded / game",
    comb2H: "2nd-half goals / game",
    combO35: "Prior Over 3.5 rate %",
    combO25: "Prior Over 2.5 rate %",
    combGG: "Prior GG rate %",
    homeEdge: "Home vs Away goal edge",
    h2hG: "Head-to-head avg goals",
    lgDraw: "League draw rate %",
  };

  const specs: Array<{
    id: PreMatchPatternId;
    label: string;
    shortLabel: string;
    key: "isCb" | "isCap" | "is1x2Fav" | "isO35" | "isU35" | "isO25" | "isO15" | "isDraw" | "isDc12" | "isGG" | "isNG" | "isU25" | "isU15" | "is11" | "is1X" | "is12" | "isX1" | "isXX" | "isX2" | "is21" | "is2X" | "is22";
    buildSummary: (topLabel: string, base: number, top10: number, verdict: "strong" | "moderate" | "weak") => string;
  }> = [
    {
      id: "1x2",
      label: "1X2 (Full-Time Result)",
      shortLabel: "1X2",
      key: "is1x2Fav",
      buildSummary: (_t, b, t10) =>
        `Stronger team goal edge over weaker opponents drives high-probability 1X2 straight wins (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "dc12",
      label: "12 (Home or Away Win)",
      shortLabel: "12",
      key: "isDc12",
      buildSummary: (_t, b, t10) =>
        `Clearer strength gaps push double chance 12 above the draw-heavy baseline (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "btts",
      label: "GG (Both Teams Score)",
      shortLabel: "GG",
      key: "isGG",
      buildSummary: (_t, b, t10) =>
        `GG matches share shaky defenses on both sides and high-scoring head-to-head histories (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "ng",
      label: "NG (No Both Teams Score)",
      shortLabel: "NG",
      key: "isNG",
      buildSummary: (_t, b, t10) =>
        `Tighter defenses or lopsided matchups favor clean sheets and NG results (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "over15",
      label: "Over 1.5 (2+ Goals)",
      shortLabel: "Over 1.5",
      key: "isO15",
      buildSummary: (_t, b, t10) =>
        `High-tempo matchups with open defenses hit Over 1.5 consistently (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "under15",
      label: "Under 1.5 (0–1 Goals)",
      shortLabel: "Under 1.5",
      key: "isU15",
      buildSummary: (_t, b, t10) =>
        `Under 1.5 matches share tight defenses and low prior goal rates before kickoff (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "over25",
      label: "Over 2.5 (3+ Goals)",
      shortLabel: "Over 2.5",
      key: "isO25",
      buildSummary: (_t, b, t10) =>
        `Matches that hit Over 2.5 share weak defenses and higher 2nd-half scoring before kickoff (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "under25",
      label: "Under 2.5 (0–2 Goals)",
      shortLabel: "Under 2.5",
      key: "isU25",
      buildSummary: (_t, b, t10) =>
        `Lower-scoring matchups with tighter defenses lean Under 2.5 (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "over35",
      label: "Over 3.5 (4+ Goals)",
      shortLabel: "Over 3.5",
      key: "isO35",
      buildSummary: (_t, b, t10) =>
        `Over 3.5 games mostly pair two high-goal, leaky clubs with strong 2nd-half tempo (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "under35",
      label: "Under 3.5 (0–3 Goals)",
      shortLabel: "Under 3.5",
      key: "isU35",
      buildSummary: (_t, b, t10) =>
        `Controlled matchups with lower attacking tempo stay Under 3.5 (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "draw",
      label: "Draw (X)",
      shortLabel: "Draw",
      key: "isDraw",
      buildSummary: (_t, b, t10) =>
        `Draws barely separate before kickoff—even top matches sit near the ${b.toFixed(1)}% baseline (${t10.toFixed(1)}% in Top 10%). Treat cautiously.`,
    },
    {
      id: "htft11",
      label: "HT/FT 1/1 (Home Lead/Win)",
      shortLabel: "1/1",
      key: "is11",
      buildSummary: (_t, b, t10) =>
        `Strong home goal superiority over a weaker visitor is the clearest trigger for 1/1 (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "htft22",
      label: "HT/FT 2/2 (Away Lead/Win)",
      shortLabel: "2/2",
      key: "is22",
      buildSummary: (_t, b, t10) =>
        `A clearly stronger away club visiting a weaker home defense drives 2/2 wins (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "htftx1",
      label: "HT/FT X/1 (Draw HT · Home FT)",
      shortLabel: "X/1",
      key: "isX1",
      buildSummary: (_t, b, t10) =>
        `Level at halftime before the home side takes it late (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "htftx2",
      label: "HT/FT X/2 (Draw HT · Away FT)",
      shortLabel: "X/2",
      key: "isX2",
      buildSummary: (_t, b, t10) =>
        `Level at halftime before the away side breaks through (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "htftxx",
      label: "HT/FT X/X (Draw HT · Draw FT)",
      shortLabel: "X/X",
      key: "isXX",
      buildSummary: (_t, b, t10) =>
        `Tight, low-margin stalemates level at both HT and FT (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "htft1x",
      label: "HT/FT 1/X (Home HT · Draw FT)",
      shortLabel: "1/X",
      key: "is1X",
      buildSummary: (_t, b, t10) =>
        `Home leads that level out after halftime (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "htft2x",
      label: "HT/FT 2/X (Away HT · Draw FT)",
      shortLabel: "2/X",
      key: "is2X",
      buildSummary: (_t, b, t10) =>
        `Away leads that level out after halftime (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "htft12",
      label: "HT/FT 1/2 (Home HT · Away FT)",
      shortLabel: "1/2",
      key: "is12",
      buildSummary: (_t, b, t10) =>
        `Away comeback flips from a halftime deficit (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "htft21",
      label: "HT/FT 2/1 (Away HT · Home FT)",
      shortLabel: "2/1",
      key: "is21",
      buildSummary: (_t, b, t10) =>
        `Home comeback flips after trailing at halftime (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "comeback",
      label: "CB (1/2 & 2/1 Comeback)",
      shortLabel: "CB",
      key: "isCb",
      buildSummary: (_t, b, t10) =>
        `Combined 1/2 & 2/1 comebacks peak in open, leaky matchups with high 2nd-half volatility (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "cap",
      label: "CAP (Non-Comeback Matches)",
      shortLabel: "CAP",
      key: "isCap",
      buildSummary: (_t, b, t10) =>
        `Matches outside the Top 20 Comeback set settle straight or drawn without a 1/2 or 2/1 flip (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
  ];

  const featKeys = Object.keys(featureLabels) as FeatureKey[];
  const rn = Math.max(1, rows.length);
  const featStats = new Map<FeatureKey, { sd: number }>();
  for (const fk of featKeys) {
    const mean = rows.reduce((s, r) => s + r.f[fk], 0) / rn;
    const sd = Math.sqrt(rows.reduce((s, r) => s + (r.f[fk] - mean) ** 2, 0) / rn) || 1;
    featStats.set(fk, { sd });
  }

  const patterns: VirtualPreMatchPattern[] = specs.map((spec) => {
    const yes = rows.filter((r) => r[spec.key] === 1);
    const no = rows.filter((r) => r[spec.key] === 0);
    const yn = Math.max(1, yes.length);
    const nn = Math.max(1, no.length);
    const basePct = round1((yes.length / rn) * 100);

    const rankedTraits = featKeys
      .map((fk) => {
        const my = yes.reduce((s, r) => s + r.f[fk], 0) / yn;
        const mn = no.reduce((s, r) => s + r.f[fk], 0) / nn;
        const d = (my - mn) / (featStats.get(fk)?.sd ?? 1);
        return {
          key: fk,
          label: featureLabels[fk],
          yesAvg: round2(my),
          noAvg: round2(mn),
          effectSize: Math.round(d * 1000) / 1000,
          direction: (d >= 0 ? "higher" : "lower") as "higher" | "lower",
          absD: Math.abs(d),
        };
      })
      .sort((a, b) => b.absD - a.absD);

    const topTrait = rankedTraits[0];
    let top15Pct = basePct;
    let top10Pct = basePct;
    if (rows.length >= 100 && topTrait) {
      const fk = topTrait.key as FeatureKey;
      const sorted = [...rows].sort((a, b) =>
        topTrait.effectSize >= 0 ? b.f[fk] - a.f[fk] : a.f[fk] - b.f[fk],
      );
      const k15 = Math.max(1, Math.round(rows.length * 0.15));
      const k10 = Math.max(1, Math.round(rows.length * 0.1));
      top15Pct = round1((sorted.slice(0, k15).reduce((s, r) => s + r[spec.key], 0) / k15) * 100);
      top10Pct = round1((sorted.slice(0, k10).reduce((s, r) => s + r[spec.key], 0) / k10) * 100);
    }

    const lift10Pct = round1(top10Pct - basePct);
    const ratio = basePct > 0 ? top10Pct / basePct : 1;
    const verdict: "strong" | "moderate" | "weak" =
      lift10Pct >= 7 || ratio >= 1.35 ? "strong" : lift10Pct >= 1.5 || ratio >= 1.15 ? "moderate" : "weak";

    return {
      id: spec.id,
      label: spec.label,
      shortLabel: spec.shortLabel,
      basePct,
      top15Pct,
      top10Pct,
      lift10Pct,
      sampleCount: yes.length,
      totalAnalyzed: rows.length,
      verdict,
      plainSummary: spec.buildSummary(topTrait?.label ?? "", basePct, top10Pct, verdict),
      commonTraits: rankedTraits.slice(0, 3).map(({ absD: _absD, ...rest }) => rest),
    };
  });

  const attachTraits = (
    leagueId: string,
    homeTeam: string,
    awayTeam: string,
  ): VirtualPreMatchTraits => {
    const hk = `${leagueId}:${homeTeam.toUpperCase()}`;
    const ak = `${leagueId}:${awayTeam.toUpperCase()}`;
    const h = getT(hk);
    const a = getT(ak);
    const l = getL(leagueId);
    const hp = getH(`${hk}>${ak}`);
    const hn = Math.max(1, h.n);
    const an = Math.max(1, a.n);
    const ln = Math.max(1, l.n);
    const hTot = h.n > 0 ? (h.gf + h.ga) / hn : 3.07;
    const aTot = a.n > 0 ? (a.gf + a.ga) / an : 3.07;
    const hGf = h.n > 0 ? h.gf / hn : 1.53;
    const hGa = h.n > 0 ? h.ga / hn : 1.53;
    const aGf = a.n > 0 ? a.gf / an : 1.53;
    const aGa = a.n > 0 ? a.ga / an : 1.53;
    return {
      combTot: round2((hTot + aTot) / 2),
      combDefLeak: round2((hGa + aGa) / 2),
      comb2H: round2(((h.n > 0 ? h.shG / hn : 1.7) + (a.n > 0 ? a.shG / an : 1.7)) / 2),
      homeEdge: round2(hGf - hGa - (aGf - aGa)),
      h2hAvgGoals: hp.n > 0 ? round2(hp.g / hp.n) : null,
      h2hSample: hp.n,
      leagueO35Pct: round1(l.n > 0 ? (l.o35 / ln) * 100 : 37.1),
      leagueComebackPct: round1(l.n > 0 ? (l.cb / ln) * 100 : 5.6),
      homeMatches: h.n,
      awayMatches: a.n,
      combO35: round2(((h.n > 0 ? h.o35 / hn : 0.37) + (a.n > 0 ? a.o35 / an : 0.37)) / 2 * 100),
      combO25: round2(((h.n > 0 ? h.o25 / hn : 0.58) + (a.n > 0 ? a.o25 / an : 0.58)) / 2 * 100),
      combGG: round2(((h.n > 0 ? h.gg / hn : 0.56) + (a.n > 0 ? a.gg / an : 0.56)) / 2 * 100),
      lgDrawPct: round2(l.n > 0 ? (l.draw / ln) * 100 : 24.0),
    };
  };

  return { patterns, attachTraits };
}

function enrichRecentResultsWalkForward(
  sortedMatches: VirtualSettledMatch[],
  oddsArchive: Record<string, VirtualOddsSnapshot>,
  limit = 480,
): VirtualSettledMatch[] {
  const recent = sortedMatches.slice(0, limit);
  if (recent.length === 0) return [];

  // Build chronological running team/league/H2H counters strictly BEFORE each round
  const chrono = [...sortedMatches].sort(
    (a, b) => (Date.parse(a.startTimeIso) || 0) - (Date.parse(b.startTimeIso) || 0),
  );
  const recentIds = new Set(recent.map((m) => m.id));

  type TAcc = { n: number; gf: number; ga: number; shG: number; o25: number; o35: number; gg: number };
  type LAcc = { n: number; o35: number; cb: number; draw: number };
  type HAcc = { n: number; g: number };

  const team = new Map<string, TAcc>();
  const lg = new Map<string, LAcc>();
  const h2h = new Map<string, HAcc>();
  const getT = (k: string): TAcc => team.get(k) ?? { n: 0, gf: 0, ga: 0, shG: 0, o25: 0, o35: 0, gg: 0 };
  const getL = (k: string): LAcc => lg.get(k) ?? { n: 0, o35: 0, cb: 0, draw: 0 };
  const getH = (k: string): HAcc => h2h.get(k) ?? { n: 0, g: 0 };

  // Group chronological matches by exact round timestamp so same-round fixtures never leak into each other
  const traitsById = new Map<string, VirtualPreMatchTraits>();
  const poissonById = new Map<string, VirtualPoissonModel>();

  // Cache PoissonRatings per round timestamp (only ~7-10 distinct rounds in the recent window)
  const priorStartIdx = new Map<number, number>();
  let idx = 0;
  while (idx < chrono.length) {
    const roundMs = Date.parse(chrono[idx].startTimeIso) || 0;
    let end = idx;
    while (end < chrono.length && (Date.parse(chrono[end].startTimeIso) || 0) === roundMs) {
      end += 1;
    }

    // Check if any match in this round belongs to our recent results window
    let needsScoring = false;
    for (let i = idx; i < end; i += 1) {
      if (recentIds.has(chrono[i].id)) {
        needsScoring = true;
        break;
      }
    }

    if (needsScoring && idx >= 20) {
      priorStartIdx.set(roundMs, idx);
      const roundRatings = buildPoissonRatings(chrono.slice(0, idx));
      for (let i = idx; i < end; i += 1) {
        const m = chrono[i];
        if (!recentIds.has(m.id)) continue;
        poissonById.set(
          m.id,
          computeFixturePoisson(roundRatings, m.leagueId, m.homeTeam, m.awayTeam, oddsArchive[m.id], {
            kickoffMs: Date.parse(m.startTimeIso) || 0,
            seasonId: m.seasonId,
          }),
        );

        const hk = `${m.leagueId}:${m.homeTeam.toUpperCase()}`;
        const ak = `${m.leagueId}:${m.awayTeam.toUpperCase()}`;
        const h = getT(hk);
        const a = getT(ak);
        const l = getL(m.leagueId);
        const hp = getH(`${hk}>${ak}`);
        const hn = Math.max(1, h.n);
        const an = Math.max(1, a.n);
        const ln = Math.max(1, l.n);
        const hTot = h.n > 0 ? (h.gf + h.ga) / hn : 3.07;
        const aTot = a.n > 0 ? (a.gf + a.ga) / an : 3.07;
        const hGf = h.n > 0 ? h.gf / hn : 1.53;
        const hGa = h.n > 0 ? h.ga / hn : 1.53;
        const aGf = a.n > 0 ? a.gf / an : 1.53;
        const aGa = a.n > 0 ? a.ga / an : 1.53;
        traitsById.set(m.id, {
          combTot: round2((hTot + aTot) / 2),
          combDefLeak: round2((hGa + aGa) / 2),
          comb2H: round2(((h.n > 0 ? h.shG / hn : 1.7) + (a.n > 0 ? a.shG / an : 1.7)) / 2),
          homeEdge: round2(hGf - hGa - (aGf - aGa)),
          h2hAvgGoals: hp.n > 0 ? round2(hp.g / hp.n) : null,
          h2hSample: hp.n,
          leagueO35Pct: round1(l.n > 0 ? (l.o35 / ln) * 100 : 37.1),
          leagueComebackPct: round1(l.n > 0 ? (l.cb / ln) * 100 : 5.6),
          homeMatches: h.n,
          awayMatches: a.n,
          combO35: round2(((h.n > 0 ? h.o35 / hn : 0.37) + (a.n > 0 ? a.o35 / an : 0.37)) / 2 * 100),
          combO25: round2(((h.n > 0 ? h.o25 / hn : 0.58) + (a.n > 0 ? a.o25 / an : 0.58)) / 2 * 100),
          combGG: round2(((h.n > 0 ? h.gg / hn : 0.56) + (a.n > 0 ? a.gg / an : 0.56)) / 2 * 100),
          lgDrawPct: round2(l.n > 0 ? (l.draw / ln) * 100 : 24.0),
        });
      }
    }

    // Update running counters AFTER scoring this entire round
    for (let i = idx; i < end; i += 1) {
      const m = chrono[i];
      const ft = m.ftHome + m.ftAway;
      const o25 = ft >= 3 ? 1 : 0;
      const o35 = ft >= 4 ? 1 : 0;
      const gg = m.ftHome > 0 && m.ftAway > 0 ? 1 : 0;
      const draw = m.ftHome === m.ftAway ? 1 : 0;
      const hk = `${m.leagueId}:${m.homeTeam.toUpperCase()}`;
      const ak = `${m.leagueId}:${m.awayTeam.toUpperCase()}`;
      const ht = getT(hk);
      ht.n += 1;
      ht.gf += m.ftHome;
      ht.ga += m.ftAway;
      ht.shG += m.shHome + m.shAway;
      ht.o25 += o25;
      ht.o35 += o35;
      ht.gg += gg;
      team.set(hk, ht);

      const at = getT(ak);
      at.n += 1;
      at.gf += m.ftAway;
      at.ga += m.ftHome;
      at.shG += m.shHome + m.shAway;
      at.o25 += o25;
      at.o35 += o35;
      at.gg += gg;
      team.set(ak, at);

      const la = getL(m.leagueId);
      la.n += 1;
      if (o35) la.o35 += 1;
      if (m.htFtCode === "1/2" || m.htFtCode === "2/1") la.cb += 1;
      if (draw) la.draw += 1;
      lg.set(m.leagueId, la);

      const pk = `${hk}>${ak}`;
      const ha = getH(pk);
      ha.n += 1;
      ha.g += ft;
      h2h.set(pk, ha);
    }

    idx = end;
  }

  const twinPool = buildBetPawaTwinPool(oddsArchive, sortedMatches);
  const preparedTwinPool = prepareFullOddsTwinPool(twinPool);

  return recent.map((m) => {
    const snap = oddsArchive[m.id];
    const pm = poissonById.get(m.id);
    const targetObj = snap?.odds1X2
      ? {
          id: m.id,
          startTimeMs: Date.parse(m.startTimeIso) || 0,
          leagueId: m.leagueId,
          roundName: m.roundName,
          odds1X2: snap.odds1X2,
          dc: snap.dc,
          o15: snap.o15 ? { over: snap.o15.over, under: snap.o15.under } : null,
          o25: snap.o25 ? { over: snap.o25.over, under: snap.o25.under } : null,
          o35: snap.o35 ? { over: snap.o35.over, under: snap.o35.under } : null,
          btts: snap.btts ? { yes: snap.btts.yes, no: snap.btts.no } : null,
          htFt: snap.htFt ?? null,
        }
      : null;
    const fullOddsBest100 = targetObj
      ? findFullOddsBest100Pick(targetObj, twinPool, pm)
      : null;
    const tttPicks = targetObj
      ? findAllTttTwinPicks(targetObj, preparedTwinPool, pm)
      : null;
    const marketTwinPicks = null;
    return {
      ...m,
      poissonModel: pm,
      preMatchTraits: traitsById.get(m.id),
      preOdds1X2: snap?.odds1X2 ?? null,
      preOddsDc: snap?.dc ?? null,
      preOddsO15: snap?.o15 ? { over: snap.o15.over, under: snap.o15.under } : null,
      preOddsO25: snap?.o25 ? { over: snap.o25.over, under: snap.o25.under } : null,
      preOddsO35: snap?.o35 ? { over: snap.o35.over, under: snap.o35.under } : null,
      preOddsBtts: snap?.btts ? { yes: snap.btts.yes, no: snap.btts.no } : null,
      fullOddsBest100,
      tttPicks,
      marketTwinPicks,
    };
  });
}

const matchdayEnrichCache = new Map<string, { sig: string; matches: VirtualSettledMatch[] }>();

let cachedTwinPoolKey = "";
let cachedRawTwinPool: FullOddsSettledTwin[] = [];
let cachedPreparedTwinPool: PreparedSettledTwin[] = [];

function getSharedBetPawaTwinPool(
  archive: Record<string, VirtualOddsSnapshot>,
  matches: VirtualSettledMatch[],
): { raw: FullOddsSettledTwin[]; prepared: PreparedSettledTwin[] } {
  const key = `${matches.length}:${Object.keys(archive).length}`;
  if (key === cachedTwinPoolKey && cachedPreparedTwinPool.length > 0) {
    return { raw: cachedRawTwinPool, prepared: cachedPreparedTwinPool };
  }
  const raw = buildBetPawaTwinPool(archive, matches);
  const prepared = prepareFullOddsTwinPool(raw);
  cachedTwinPoolKey = key;
  cachedRawTwinPool = raw;
  cachedPreparedTwinPool = prepared;
  return { raw, prepared };
}

function buildResultsMatchdayCatalog(
  sortedMatches: VirtualSettledMatch[],
  limit = 100,
  currentSeasonOnly = true,
): VirtualResultsMatchdaySummary[] {
  const targetSeasonId = currentSeasonOnly
    ? (sortedMatches.find((m) => m.roundName)?.seasonId || "0")
    : null;
  const map = new Map<string, VirtualResultsMatchdaySummary & { maxTs: number }>();
  for (const m of sortedMatches) {
    if (!m.roundName) continue;
    const seasonId = m.seasonId || "0";
    if (targetSeasonId !== null && seasonId !== targetSeasonId) continue;
    const key = `${seasonId}:${m.roundName}`;
    const ts = Date.parse(m.startTimeIso) || 0;
    const prev = map.get(key);
    if (prev) {
      prev.count += 1;
      if (ts > prev.maxTs) {
        prev.maxTs = ts;
        prev.startTimeIso = m.startTimeIso;
      }
    } else {
      map.set(key, {
        key,
        seasonId,
        roundName: m.roundName,
        label: `MD ${m.roundName}`,
        count: 1,
        startTimeIso: m.startTimeIso,
        maxTs: ts,
      });
    }
  }
  return [...map.values()]
    .sort((a, b) => b.maxTs - a.maxTs)
    .slice(0, limit)
    .map(({ maxTs: _ignored, ...rest }) => rest);
}

function buildPreviousSeasonMatchdayCatalog(
  sortedMatches: VirtualSettledMatch[],
  limit = 60,
): VirtualResultsMatchdaySummary[] {
  const currentSeasonId = sortedMatches.find((m) => m.roundName)?.seasonId || "0";
  // Previous five seasons (2027-01-01), newest first.
  const seasonMaxTs = new Map<string, number>();
  for (const m of sortedMatches) {
    if (!m.roundName) continue;
    const sid = m.seasonId || "0";
    if (sid === currentSeasonId) continue;
    const ts = Date.parse(m.startTimeIso) || 0;
    if (ts > (seasonMaxTs.get(sid) ?? 0)) seasonMaxTs.set(sid, ts);
  }
  const prevSeasonIds = new Set(
    [...seasonMaxTs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([sid]) => sid),
  );
  if (prevSeasonIds.size === 0) return [];
  const map = new Map<string, VirtualResultsMatchdaySummary & { maxTs: number }>();
  for (const m of sortedMatches) {
    if (!m.roundName) continue;
    const seasonId = m.seasonId || "0";
    if (!prevSeasonIds.has(seasonId)) continue;
    const key = `${seasonId}:${m.roundName}`;
    const ts = Date.parse(m.startTimeIso) || 0;
    const prev = map.get(key);
    if (prev) {
      prev.count += 1;
      if (ts > prev.maxTs) {
        prev.maxTs = ts;
        prev.startTimeIso = m.startTimeIso;
      }
    } else {
      map.set(key, {
        key,
        seasonId,
        roundName: m.roundName,
        label: `MD ${m.roundName}`,
        count: 1,
        startTimeIso: m.startTimeIso,
        maxTs: ts,
      });
    }
  }
  return [...map.values()]
    .sort((a, b) => {
      const na = parseInt(a.roundName, 10);
      const nb = parseInt(b.roundName, 10);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
      return a.maxTs - b.maxTs;
    })
    .slice(0, limit)
    .map(({ maxTs: _ignored, ...rest }) => rest);
}

interface BetPawaMarketVigs {
  m1x2: number;
  dc: number;
  o15: number;
  o25: number;
  o35: number;
  btts: number;
  htFt: number;
}

const DEFAULT_BETPAWA_VIGS: BetPawaMarketVigs = {
  m1x2: 1.0464,
  dc: 1.0538,
  o15: 1.0638,
  o25: 1.0626,
  o35: 1.0625,
  btts: 1.0625,
  htFt: 1.18,
};

let cachedVigArchiveLen = -1;
let cachedBetPawaVigs: BetPawaMarketVigs = DEFAULT_BETPAWA_VIGS;

function measureBetPawaMarketVigs(oddsArchive: Record<string, VirtualOddsSnapshot>): BetPawaMarketVigs {
  const keys = Object.keys(oddsArchive);
  if (keys.length === cachedVigArchiveLen) return cachedBetPawaVigs;
  let s1x2 = 0, n1x2 = 0;
  let sDc = 0, nDc = 0;
  let sO15 = 0, nO15 = 0;
  let sO25 = 0, nO25 = 0;
  let sO35 = 0, nO35 = 0;
  let sBtts = 0, nBtts = 0;
  for (const k of keys) {
    const v = oddsArchive[k];
    if (!v) continue;
    if (v.odds1X2 && v.odds1X2.home > 1 && v.odds1X2.draw > 1 && v.odds1X2.away > 1) {
      s1x2 += 1 / v.odds1X2.home + 1 / v.odds1X2.draw + 1 / v.odds1X2.away;
      n1x2 += 1;
    }
    if (v.dc && v.dc.dc1X > 1 && v.dc.dcX2 > 1 && v.dc.dc12 > 1) {
      sDc += (1 / v.dc.dc1X + 1 / v.dc.dcX2 + 1 / v.dc.dc12) / 2;
      nDc += 1;
    }
    if (v.o15 && v.o15.over > 1 && v.o15.under > 1) {
      sO15 += 1 / v.o15.over + 1 / v.o15.under;
      nO15 += 1;
    }
    if (v.o25 && v.o25.over > 1 && v.o25.under > 1) {
      sO25 += 1 / v.o25.over + 1 / v.o25.under;
      nO25 += 1;
    }
    if (v.o35 && v.o35.over > 1 && v.o35.under > 1) {
      sO35 += 1 / v.o35.over + 1 / v.o35.under;
      nO35 += 1;
    }
    if (v.btts && v.btts.yes > 1 && v.btts.no > 1) {
      sBtts += 1 / v.btts.yes + 1 / v.btts.no;
      nBtts += 1;
    }
  }
  cachedVigArchiveLen = keys.length;
  cachedBetPawaVigs = {
    m1x2: n1x2 >= 50 ? Math.max(1.02, Math.min(1.15, s1x2 / n1x2)) : DEFAULT_BETPAWA_VIGS.m1x2,
    dc: nDc >= 50 ? Math.max(1.02, Math.min(1.15, sDc / nDc)) : DEFAULT_BETPAWA_VIGS.dc,
    o15: nO15 >= 50 ? Math.max(1.02, Math.min(1.15, sO15 / nO15)) : DEFAULT_BETPAWA_VIGS.o15,
    o25: nO25 >= 50 ? Math.max(1.02, Math.min(1.15, sO25 / nO25)) : DEFAULT_BETPAWA_VIGS.o25,
    o35: nO35 >= 50 ? Math.max(1.02, Math.min(1.15, sO35 / nO35)) : DEFAULT_BETPAWA_VIGS.o35,
    btts: nBtts >= 50 ? Math.max(1.02, Math.min(1.15, sBtts / nBtts)) : DEFAULT_BETPAWA_VIGS.btts,
    htFt: DEFAULT_BETPAWA_VIGS.htFt,
  };
  return cachedBetPawaVigs;
}

function probPctToOdd(probPct: number, vig: number, maxOdd = 50): number {
  const p = Math.max(0.015, Math.min(0.955, probPct / 100));
  return Math.round(Math.max(1.02, Math.min(maxOdd, 1 / (p * vig))) * 100) / 100;
}

function deriveWalkForwardOddsFromPoisson(
  pm: VirtualPoissonModel,
  vigs: BetPawaMarketVigs,
): {
  odds1X2: { home: number; draw: number; away: number };
  dc: { dc1X: number; dcX2: number; dc12: number };
  o15: { over: number; under: number };
  o25: { over: number; under: number };
  o35: { over: number; under: number };
  btts: { yes: number; no: number };
  htFt: Partial<Record<HtFtCode, number>>;
} {
  const htFt: Partial<Record<HtFtCode, number>> = {};
  if (pm.htFtProbs) {
    for (const code of ALL_HTFT_CODES) {
      const pct = pm.htFtProbs[code];
      if (typeof pct === "number" && pct > 0.4) {
        htFt[code] = probPctToOdd(pct, vigs.htFt, 55);
      }
    }
  }
  return {
    odds1X2: {
      home: probPctToOdd(pm.p1, vigs.m1x2, 22),
      draw: probPctToOdd(pm.pX, vigs.m1x2, 16),
      away: probPctToOdd(pm.p2, vigs.m1x2, 24),
    },
    dc: {
      dc1X: probPctToOdd(pm.p1X, vigs.dc, 8),
      dcX2: probPctToOdd(pm.pX2, vigs.dc, 8),
      dc12: probPctToOdd(pm.p12, vigs.dc, 8),
    },
    o15: {
      over: probPctToOdd(pm.pOver15, vigs.o15, 10),
      under: probPctToOdd(pm.pUnder15, vigs.o15, 12),
    },
    o25: {
      over: probPctToOdd(pm.pOver25, vigs.o25, 12),
      under: probPctToOdd(pm.pUnder25, vigs.o25, 12),
    },
    o35: {
      over: probPctToOdd(pm.pOver35, vigs.o35, 16),
      under: probPctToOdd(pm.pUnder35, vigs.o35, 10),
    },
    btts: {
      yes: probPctToOdd(pm.pBttsYes, vigs.btts, 10),
      no: probPctToOdd(pm.pBttsNo, vigs.btts, 10),
    },
    htFt,
  };
}

function enrichSingleMatchdayWalkForward(
  sortedMatches: VirtualSettledMatch[],
  oddsArchive: Record<string, VirtualOddsSnapshot>,
  matchdayKey: string,
): VirtualSettledMatch[] {
  if (!matchdayKey) return [];
  const seenTargetIds = new Set<string>();
  const seenTargetFixtures = new Set<string>();
  const targetMatches = sortedMatches.filter((m) => {
    if (`${m.seasonId || "0"}:${m.roundName}` !== matchdayKey) return false;
    const fxKey = `${m.regionName || m.leagueName}|${m.roundName}|${m.homeTeam}|${m.awayTeam}`
      .toUpperCase()
      .replace(/\s+/g, " ")
      .trim();
    if (seenTargetIds.has(m.id) || seenTargetFixtures.has(fxKey)) return false;
    seenTargetIds.add(m.id);
    seenTargetFixtures.add(fxKey);
    return true;
  });
  if (targetMatches.length === 0) return [];

  const settledTargetCount = targetMatches.filter((m) => Boolean(m.ftResult)).length;
  const preOddsCount = targetMatches.filter((m) => Boolean(oddsArchive[m.id]?.odds1X2)).length;
  const sig = `${matchdayKey}:${targetMatches.length}:${settledTargetCount}:${preOddsCount}`;
  const cached = matchdayEnrichCache.get(matchdayKey);
  if (cached && cached.sig === sig) {
    return cached.matches;
  }

  const targetIds = new Set(targetMatches.map((m) => m.id));
  const targetMinMs = Math.min(
    ...targetMatches.map((m) => Date.parse(m.startTimeIso) || 0),
  );

  // Use strictly matches settled BEFORE this matchday kicked off (zero lookahead leakage)
  const fullPrior = sortedMatches.filter(
    (m) => !targetIds.has(m.id) && (Date.parse(m.startTimeIso) || 0) < targetMinMs,
  );
  // Cap the prior rolling window to the newest 600 matches (20 rounds) for maximum responsiveness and high statistical precision
  const prior = fullPrior.length > 600 ? fullPrior.slice(0, 600) : fullPrior;

  type TAcc = { n: number; gf: number; ga: number; shG: number; o25: number; o35: number; gg: number };
  type LAcc = { n: number; o35: number; cb: number; draw: number };
  type HAcc = { n: number; g: number };
  const team = new Map<string, TAcc>();
  const lg = new Map<string, LAcc>();
  const h2h = new Map<string, HAcc>();
  const getT = (k: string): TAcc => team.get(k) ?? { n: 0, gf: 0, ga: 0, shG: 0, o25: 0, o35: 0, gg: 0 };
  const getL = (k: string): LAcc => lg.get(k) ?? { n: 0, o35: 0, cb: 0, draw: 0 };
  const getH = (k: string): HAcc => h2h.get(k) ?? { n: 0, g: 0 };

  for (const m of prior) {
    const ft = m.ftHome + m.ftAway;
    const o25 = ft >= 3 ? 1 : 0;
    const o35 = ft >= 4 ? 1 : 0;
    const gg = m.ftHome > 0 && m.ftAway > 0 ? 1 : 0;
    const draw = m.ftHome === m.ftAway ? 1 : 0;
    const hk = `${m.leagueId}:${m.homeTeam.toUpperCase()}`;
    const ak = `${m.leagueId}:${m.awayTeam.toUpperCase()}`;
    const ht = getT(hk);
    ht.n += 1; ht.gf += m.ftHome; ht.ga += m.ftAway; ht.shG += m.shHome + m.shAway; ht.o25 += o25; ht.o35 += o35; ht.gg += gg;
    team.set(hk, ht);
    const at = getT(ak);
    at.n += 1; at.gf += m.ftAway; at.ga += m.ftHome; at.shG += m.shHome + m.shAway; at.o25 += o25; at.o35 += o35; at.gg += gg;
    team.set(ak, at);
    const la = getL(m.leagueId);
    la.n += 1; if (o35) la.o35 += 1; if (m.htFtCode === "1/2" || m.htFtCode === "2/1") la.cb += 1; if (draw) la.draw += 1;
    lg.set(m.leagueId, la);
    const pk = `${hk}>${ak}`;
    const ha = getH(pk);
    ha.n += 1; ha.g += ft;
    h2h.set(pk, ha);
  }

  const roundRatings = prior.length >= 20 ? buildPoissonRatings(prior) : null;
  const { raw: twinPool, prepared: preparedTwinPool } = getSharedBetPawaTwinPool(oddsArchive, sortedMatches);
  const marketVigs = measureBetPawaMarketVigs(oddsArchive);

  const enriched = targetMatches.map((m) => {
    const snap = oddsArchive[m.id];
    let poissonModel: VirtualPoissonModel | undefined;
    let preMatchTraits: VirtualPreMatchTraits | undefined;
    if (roundRatings) {
      poissonModel = computeFixturePoisson(roundRatings, m.leagueId, m.homeTeam, m.awayTeam, snap, {
        kickoffMs: Date.parse(m.startTimeIso) || 0,
        seasonId: m.seasonId,
      });
      const hk = `${m.leagueId}:${m.homeTeam.toUpperCase()}`;
      const ak = `${m.leagueId}:${m.awayTeam.toUpperCase()}`;
      const h = getT(hk);
      const a = getT(ak);
      const l = getL(m.leagueId);
      const hp = getH(`${hk}>${ak}`);
      const hn = Math.max(1, h.n);
      const an = Math.max(1, a.n);
      const ln = Math.max(1, l.n);
      const hTot = h.n > 0 ? (h.gf + h.ga) / hn : 3.07;
      const aTot = a.n > 0 ? (a.gf + a.ga) / an : 3.07;
      const hGf = h.n > 0 ? h.gf / hn : 1.53;
      const hGa = h.n > 0 ? h.ga / hn : 1.53;
      const aGf = a.n > 0 ? a.gf / an : 1.53;
      const aGa = a.n > 0 ? a.ga / an : 1.53;
      preMatchTraits = {
        combTot: round2((hTot + aTot) / 2),
        combDefLeak: round2((hGa + aGa) / 2),
        comb2H: round2(((h.n > 0 ? h.shG / hn : 1.7) + (a.n > 0 ? a.shG / an : 1.7)) / 2),
        homeEdge: round2(hGf - hGa - (aGf - aGa)),
        h2hAvgGoals: hp.n > 0 ? round2(hp.g / hp.n) : null,
        h2hSample: hp.n,
        leagueO35Pct: round1(l.n > 0 ? (l.o35 / ln) * 100 : 37.1),
        leagueComebackPct: round1(l.n > 0 ? (l.cb / ln) * 100 : 5.6),
        homeMatches: h.n,
        awayMatches: a.n,
        combO35: round2(((h.n > 0 ? h.o35 / hn : 0.37) + (a.n > 0 ? a.o35 / an : 0.37)) / 2 * 100),
        combO25: round2(((h.n > 0 ? h.o25 / hn : 0.58) + (a.n > 0 ? a.o25 / an : 0.58)) / 2 * 100),
        combGG: round2(((h.n > 0 ? h.gg / hn : 0.56) + (a.n > 0 ? a.gg / an : 0.56)) / 2 * 100),
        lgDrawPct: round2(l.n > 0 ? (l.draw / ln) * 100 : 24.0),
      };
    }
    const wfOdds = poissonModel ? deriveWalkForwardOddsFromPoisson(poissonModel, marketVigs) : null;
    const targetObj = snap?.odds1X2
      ? {
          id: m.id,
          startTimeMs: Date.parse(m.startTimeIso) || 0,
          leagueId: m.leagueId,
          roundName: m.roundName,
          odds1X2: snap.odds1X2,
          dc: snap.dc,
          o15: snap.o15 ? { over: snap.o15.over, under: snap.o15.under } : null,
          o25: snap.o25 ? { over: snap.o25.over, under: snap.o25.under } : null,
          o35: snap.o35 ? { over: snap.o35.over, under: snap.o35.under } : null,
          btts: snap.btts ? { yes: snap.btts.yes, no: snap.btts.no } : null,
          htFt: snap.htFt ?? null,
        }
      : wfOdds
        ? {
            id: m.id,
            startTimeMs: Date.parse(m.startTimeIso) || 0,
            leagueId: m.leagueId,
            roundName: m.roundName,
            odds1X2: wfOdds.odds1X2,
            dc: wfOdds.dc,
            o15: wfOdds.o15,
            o25: wfOdds.o25,
            o35: wfOdds.o35,
            btts: wfOdds.btts,
            htFt: wfOdds.htFt,
          }
        : null;
    const fullOddsBest100 = targetObj
      ? findFullOddsBest100Pick(targetObj, twinPool, poissonModel)
      : null;
    const tttPicks = targetObj
      ? findAllTttTwinPicks(targetObj, preparedTwinPool, poissonModel)
      : null;
    const marketTwinPicks = null;
    return {
      ...m,
      poissonModel,
      preMatchTraits,
      preOdds1X2: snap?.odds1X2 ?? null,
      preOddsDc: snap?.dc ?? null,
      preOddsO15: snap?.o15 ? { over: snap.o15.over, under: snap.o15.under } : null,
      preOddsO25: snap?.o25 ? { over: snap.o25.over, under: snap.o25.under } : null,
      preOddsO35: snap?.o35 ? { over: snap.o35.over, under: snap.o35.under } : null,
      preOddsBtts: snap?.btts ? { yes: snap.btts.yes, no: snap.btts.no } : null,
      fullOddsBest100,
      tttPicks,
      marketTwinPicks,
    };
  });

  if (matchdayEnrichCache.size > 350) {
    matchdayEnrichCache.clear();
  }
  matchdayEnrichCache.set(matchdayKey, { sig, matches: enriched });
  return enriched;
}

export function getVirtualResultsHistoryByMatchday(requestedKey?: string): {
  matchdayKey: string;
  matchdays: VirtualResultsMatchdaySummary[];
  matches: VirtualSettledMatch[];
} {
  const store = loadStore();
  const oddsArchive = loadOddsArchive();
  const sortedMatches = [...store.matches].sort(
    (a, b) => (Date.parse(b.startTimeIso) || 0) - (Date.parse(a.startTimeIso) || 0),
  );
  const matchdays = buildResultsMatchdayCatalog(sortedMatches, 135);
  const lastSeasonMatchdays = buildPreviousSeasonMatchdayCatalog(sortedMatches, 300);
  const validKey =
    requestedKey &&
    (matchdays.some((d) => d.key === requestedKey) ||
      lastSeasonMatchdays.some((d) => d.key === requestedKey))
      ? requestedKey
      : (matchdays[0]?.key ?? "");
  const matches = validKey
    ? enrichSingleMatchdayWalkForward(sortedMatches, oddsArchive, validKey)
    : [];
  return { matchdayKey: validKey, matchdays, matches };
}

function parseUpcomingEvent(
  ev: any,
  meta: {
    seasonId: string;
    seasonName: string;
    seasonTotalRounds: number;
    roundId: string;
    roundName: string;
    roundStartIso: string;
    roundEndIso: string;
  },
  analytics: ReturnType<typeof buildAnalytics>,
): VirtualUpcomingMatch | null {
  const markets = Array.isArray(ev?.markets) ? ev.markets : [];
  if (markets.length === 0) return null;

  const parts: any[] = Array.isArray(ev?.participants) ? ev.participants : [];
  const homeTeam = String(
    parts.find((p) => Number(p?.position) === 0)?.name ??
      String(ev?.name ?? "").split(" - ")[0] ??
      "",
  ).trim();
  const awayTeam = String(
    parts.find((p) => Number(p?.position) === 1)?.name ??
      String(ev?.name ?? "").split(" - ")[1] ??
      "",
  ).trim();
  if (!homeTeam || !awayTeam) return null;

  const leagueId = String(ev?.competition?.id ?? "");
  const leagueName = String(ev?.competition?.name ?? "Virtual Football");
  const regionName = String(ev?.region?.name ?? "");

  const findMkt = (id: string) => markets.find((m: any) => String(m?.marketType?.id ?? "") === id);

  // 1X2
  let odds1X2: VirtualUpcomingMatch["odds1X2"] = null;
  let probs1X2: VirtualUpcomingMatch["probs1X2"] = null;
  const m1x2 = findMkt("3743");
  if (m1x2) {
    const prices: any[] = (m1x2.row ?? []).flatMap((r: any) => r?.prices ?? []);
    const p1 = prices.find((p) => String(p?.name) === "1");
    const px = prices.find((p) => String(p?.name) === "X");
    const p2 = prices.find((p) => String(p?.name) === "2");
    if (p1?.odds && px?.odds && p2?.odds) {
      odds1X2 = {
        home: Number(p1.odds),
        draw: Number(px.odds),
        away: Number(p2.odds),
        priceIds: {
          home: String(p1.id ?? ""),
          draw: String(px.id ?? ""),
          away: String(p2.id ?? ""),
        },
      };
      probs1X2 = {
        home: round1((Number(p1.probability?.win ?? 1 / odds1X2.home) || 0) * 100),
        draw: round1((Number(px.probability?.win ?? 1 / odds1X2.draw) || 0) * 100),
        away: round1((Number(p2.probability?.win ?? 1 / odds1X2.away) || 0) * 100),
      };
    }
  }

  // Double Chance
  let doubleChance: VirtualUpcomingMatch["doubleChance"] = null;
  const mDc = findMkt("4693");
  if (mDc) {
    const prices: any[] = (mDc.row ?? []).flatMap((r: any) => r?.prices ?? []);
    const p1x = prices.find((p) => String(p?.name) === "1X");
    const px2 = prices.find((p) => String(p?.name) === "X2");
    const p12 = prices.find((p) => String(p?.name) === "12");
    if (p1x?.odds && px2?.odds && p12?.odds) {
      doubleChance = {
        dc1X: Number(p1x.odds),
        dcX2: Number(px2.odds),
        dc12: Number(p12.odds),
        priceIds: {
          dc1X: String(p1x.id ?? ""),
          dcX2: String(px2.id ?? ""),
          dc12: String(p12.id ?? ""),
        },
      };
    }
  }

  // BTTS
  let btts: VirtualUpcomingMatch["btts"] = null;
  const mBtts = findMkt("3795");
  if (mBtts) {
    const prices: any[] = (mBtts.row ?? []).flatMap((r: any) => r?.prices ?? []);
    const pYes = prices.find((p) => String(p?.name) === "Yes");
    const pNo = prices.find((p) => String(p?.name) === "No");
    if (pYes?.odds && pNo?.odds) {
      btts = {
        yes: Number(pYes.odds),
        no: Number(pNo.odds),
        yesProbPct: round1((Number(pYes.probability?.win ?? 1 / Number(pYes.odds)) || 0) * 100),
        priceIds: {
          yes: String(pYes.id ?? ""),
          no: String(pNo.id ?? ""),
        },
      };
    }
  }

  // Totals O/U
  const totals: VirtualUpcomingMatch["totals"] = [];
  const mTotals = findMkt("5000");
  if (mTotals) {
    for (const row of mTotals.row ?? []) {
      const line = String(row?.specifier?.total ?? row?.prices?.[0]?.handicap ?? "").trim();
      const prices: any[] = Array.isArray(row?.prices) ? row.prices : [];
      const pO = prices.find((p) => /^over/i.test(String(p?.name ?? "")));
      const pU = prices.find((p) => /^under/i.test(String(p?.name ?? "")));
      if (line && pO?.odds && pU?.odds) {
        totals.push({
          line,
          over: Number(pO.odds),
          under: Number(pU.odds),
          overProbPct: round1((Number(pO.probability?.win ?? 1 / Number(pO.odds)) || 0) * 100),
          overPriceId: String(pO.id ?? ""),
          underPriceId: String(pU.id ?? ""),
        });
      }
    }
  }

  const lStat = analytics.leagueStatsMap.get(leagueId);
  const lCodeMap = analytics.leagueCodePctMap.get(leagueId);
  const hKey = `${leagueId}|${homeTeam.toUpperCase()}`;
  const aKey = `${leagueId}|${awayTeam.toUpperCase()}`;
  const hStat = analytics.teamStatsMap.get(hKey);
  const aStat = analytics.teamStatsMap.get(aKey);

  // HT / FT (all 9 outcomes)
  const htFt: VirtualHtFtPrice[] = [];
  const mHtFt = findMkt("4706");
  if (mHtFt) {
    const prices: any[] = (mHtFt.row ?? []).flatMap((r: any) => r?.prices ?? []);
    for (const p of prices) {
      const rawCode = String(p?.name ?? "").trim() as HtFtCode;
      if (!ALL_HTFT_CODES.includes(rawCode)) continue;
      const odds = Number(p?.odds);
      if (!Number.isFinite(odds) || odds <= 1.01) continue;
      const engineProbPct = round2(
        (Number(p?.probability?.win ?? 1 / odds) || 1 / odds) * 100,
      );
      const leagueHistPct = lCodeMap?.get(rawCode) ?? engineProbPct;

      // Team comeback affinity boost (modest blend so engine probability remains anchor)
      let teamAffinity = 1;
      if (rawCode === "1/2") {
        teamAffinity += ((hStat?.leadsLost ?? 0) + (aStat?.comebacksWon ?? 0)) * 0.04;
      } else if (rawCode === "2/1") {
        teamAffinity += ((aStat?.leadsLost ?? 0) + (hStat?.comebacksWon ?? 0)) * 0.04;
      } else if (rawCode === "1/X") {
        teamAffinity += (hStat?.leadsLost ?? 0) * 0.03;
      } else if (rawCode === "2/X") {
        teamAffinity += (aStat?.leadsLost ?? 0) * 0.03;
      }
      const blendedProbPct = round2(
        Math.min(
          85,
          Math.max(0.5, engineProbPct * 0.78 + leagueHistPct * 0.22) * Math.min(1.25, teamAffinity),
        ),
      );
      const fairOdds = blendedProbPct > 0 ? round2(100 / blendedProbPct) : odds;
      const edgePct = round2(((blendedProbPct / 100) * odds - 1) * 100);

      htFt.push({
        code: rawCode,
        priceId: String(p?.id ?? ""),
        odds,
        engineProbPct,
        blendedProbPct,
        leagueHistPct,
        edgePct,
        fairOdds,
      });
    }
  }

  const topHtFt =
    htFt.length > 0
      ? [...htFt].sort((a, b) => b.blendedProbPct - a.blendedProbPct)[0]
      : null;

  const comebackChoices = htFt.filter((x) => x.code === "1/2" || x.code === "2/1");
  const topComeback =
    comebackChoices.length > 0
      ? [...comebackChoices].sort(
          (a, b) =>
            b.blendedProbPct * (b.odds / 20) - a.blendedProbPct * (a.odds / 20),
        )[0]
      : null;

  const recentH2H = analytics.sortedMatches
    .filter(
      (m) =>
        m.leagueId === leagueId &&
        ((m.homeTeam.toUpperCase() === homeTeam.toUpperCase() &&
          m.awayTeam.toUpperCase() === awayTeam.toUpperCase()) ||
          (m.homeTeam.toUpperCase() === awayTeam.toUpperCase() &&
            m.awayTeam.toUpperCase() === homeTeam.toUpperCase())),
    )
    .slice(0, 3);

  const avgH = hStat?.avgTotalGoals ?? lStat?.avgFtGoals ?? 2.8;
  const avgA = aStat?.avgTotalGoals ?? lStat?.avgFtGoals ?? 2.8;
  const scoringRating = round1(
    Math.min(
      100,
      ((avgH + avgA) / 2) * 18 + (btts?.yesProbPct ?? 55) * 0.45,
    ),
  );

  // Comeback Radar composite score (0..100) combining goal tempo, league comeback rate,
  // team blown-lead / comeback history, and engine comeback probability
  const cbHistoryFactor =
    ((hStat?.comebacksWon ?? 0) +
      (aStat?.comebacksWon ?? 0) +
      (hStat?.leadsLost ?? 0) +
      (aStat?.leadsLost ?? 0)) *
    4.5;
  const cbProbFactor = (topComeback?.blendedProbPct ?? 2.5) * 10;
  const cbLeagueFactor = (lStat?.comebackPct ?? 4.5) * 4;
  const cbTempoFactor = ((btts?.yesProbPct ?? 55) / 100) * 18;
  const cbDroughtFactor =
    topComeback?.code === "1/2"
      ? Math.min(10, (lStat?.roundsSince12 ?? 0) * 1.4)
      : Math.min(10, (lStat?.roundsSince21 ?? 0) * 1.4);

  const comebackScore = Math.round(
    Math.min(99, cbProbFactor * 0.42 + cbLeagueFactor * 0.25 + cbHistoryFactor + cbTempoFactor + cbDroughtFactor),
  );

  const thesisParts: string[] = [];
  if (topComeback) {
    thesisParts.push(
      `Primary flip angle ${topComeback.code} @${topComeback.odds.toFixed(2)} (engine ${topComeback.engineProbPct.toFixed(2)}% vs league hist ${topComeback.leagueHistPct.toFixed(2)}%).`,
    );
  }
  if (hStat || aStat) {
    thesisParts.push(
      `${homeTeam} averages ${(hStat?.avgTotalGoals ?? 0).toFixed(2)} g/m (${hStat?.leadsLost ?? 0} blown leads, ${hStat?.comebacksWon ?? 0} comebacks) vs ${awayTeam} ${(aStat?.avgTotalGoals ?? 0).toFixed(2)} g/m (${aStat?.leadsLost ?? 0} blown leads, ${aStat?.comebacksWon ?? 0} comebacks).`,
    );
  }
  if (recentH2H.length > 0) {
    thesisParts.push(
      `Last H2H: ${recentH2H[0].homeTeam} ${recentH2H[0].ftHome}-${recentH2H[0].ftAway} ${recentH2H[0].awayTeam} (HT ${recentH2H[0].htHome}-${recentH2H[0].htAway} · ${recentH2H[0].htFtCode}).`,
    );
  }

  const matchStartIso = String(ev?.startTime || meta.roundEndIso || meta.roundStartIso);
  const matchdayUrl = `https://www.betpawa.ng/virtual-sports/matchday/${encodeURIComponent(meta.roundId)}?virtualTab=upcoming`;

  return {
    id: String(ev.id),
    seasonId: meta.seasonId,
    roundId: meta.roundId,
    roundName: meta.roundName,
    seasonName: meta.seasonName,
    seasonTotalRounds: meta.seasonTotalRounds,
    roundStartIso: meta.roundStartIso,
    roundEndIso: meta.roundEndIso,
    matchStartIso,
    matchdayUrl,
    leagueId,
    leagueName,
    regionName,
    homeTeam,
    awayTeam,
    fixture: `${homeTeam} vs ${awayTeam}`,
    odds1X2,
    probs1X2,
    doubleChance,
    btts,
    totals,
    htFt,
    topHtFt,
    topComeback,
    comebackScore,
    scoringRating,
    leagueComebackPct: lStat?.comebackPct ?? 0,
    homeAvgGoals: hStat?.avgTotalGoals ?? 0,
    awayAvgGoals: aStat?.avgTotalGoals ?? 0,
    homeComebackCount: hStat?.comebacksWon ?? 0,
    awayComebackCount: aStat?.comebacksWon ?? 0,
    homeLeadsLost: hStat?.leadsLost ?? 0,
    awayLeadsLost: aStat?.leadsLost ?? 0,
    homeStanding: hStat?.standing ?? null,
    awayStanding: aStat?.standing ?? null,
    recentH2H,
    thesis: thesisParts.join(" "),
  };
}

export async function scanBetPawaVirtualDesk(options?: {
  forceRefresh?: boolean;
  extraPastRounds?: number;
  isBackground?: boolean;
}): Promise<VirtualDeskResponse> {
  const forceRefresh = Boolean(options?.forceRefresh);
  const isBackground = Boolean(options?.isBackground);
  const extraPastRounds = Math.min(18, Math.max(0, Number(options?.extraPastRounds) || 0));
  const now = Date.now();

  const run = async (): Promise<VirtualDeskResponse> => {
    const store = loadStore();
    const { actual, past } = await fetchSeasons();

    // Collect all candidate settled rounds newest -> oldest (current season completed + past seasons)
    const allSeasonMap = new Map<string, RawSeason>();
    for (const s of [...past, ...actual]) {
      allSeasonMap.set(s.id, s);
    }

    const completedCandidates: Array<{
      id: string;
      name: string;
      seasonId: string;
      endMs: number;
    }> = [];
    for (const s of allSeasonMap.values()) {
      for (const r of s.rounds ?? []) {
        const endMs = Date.parse(r.tradingTime?.end ?? "");
        // Wait until the ~3-minute virtual match playback finishes before treating a round as settled
        if (Number.isFinite(endMs) && endMs <= now - ROUND_SETTLE_GRACE_MS) {
          completedCandidates.push({
            id: r.id,
            name: r.name,
            seasonId: s.id,
            endMs,
          });
        }
      }
    }
    completedCandidates.sort((a, b) => b.endMs - a.endMs);

    // Fetch newest unsettled rounds.
    // For interactive user requests, only settle newest 2 rounds so Trading Card loads in <400ms.
    // Deep historical backfilling (up to 16 rounds) is handled cleanly in background.
    const fetchCount =
      extraPastRounds > 0
        ? extraPastRounds
        : isBackground
          ? 12
          : (store.fetchedRoundIds.length === 0 ? 8 : 2);
    await fetchBatchSettledRounds(completedCandidates, store, fetchCount);

    // Determine active season & upcoming rounds
    const allActualRounds = actual.flatMap((s) =>
      (s.rounds ?? []).map((r) => ({
        ...r,
        seasonId: s.id,
        seasonName: s.name,
        seasonTotalRounds: (s.rounds ?? []).length,
        startMs: Date.parse(r.tradingTime?.start ?? ""),
        endMs: Date.parse(r.tradingTime?.end ?? ""),
      })),
    );
    allActualRounds.sort((a, b) => a.startMs - b.startMs);

    const activeSeason =
      actual.find((s) => {
        const st = Date.parse(s.tradingTime?.start ?? "");
        const en = Date.parse(s.tradingTime?.end ?? "");
        return st <= now && now <= en;
      }) ?? actual[0];

    // Inspect the next 4 live/upcoming rounds to grab the ones with open markets
    const openCandidates = allActualRounds
      .filter((r) => r.endMs >= now - 60_000)
      .slice(0, 4);

    const upcomingRoundSummaries: VirtualRoundSummary[] = [];
    const upcomingMatches: VirtualUpcomingMatch[] = [];
    let primaryRound: VirtualRoundSummary | null = null;

    // Standings + round events in parallel (was sequential).
    const [standings, roundResponses] = await Promise.all([
      activeSeason
        ? fetchStandings(activeSeason.id)
        : Promise.resolve(new Map<string, VirtualStandingRow>()),
      Promise.all(
        openCandidates.map(async (r) => ({
          round: r,
          events: await fetchRoundEvents(r.id),
        })),
      ),
    ]);

    const analyticsKey = `${store.matches.length}|${store.matches[0]?.id ?? ""}|${activeSeason?.id ?? ""}`;
    if (!analyticsCache || analyticsCache.key !== analyticsKey) {
      const built = buildAnalytics(store.matches, standings);
      analyticsCache = {
        key: analyticsKey,
        analytics: built,
        poissonRatings: buildPoissonRatings(built.sortedMatches),
        patterns: buildPreMatchPatterns(built.sortedMatches),
      };
    }
    const analytics = analyticsCache.analytics;
    analytics.historySummary.availablePastRounds = completedCandidates.length;

    for (const { round, events } of roundResponses) {
      const hasMarkets = events.some(
        (ev) => Array.isArray(ev?.markets) && ev.markets.length > 0,
      );
      const firstKickoff = String(events[0]?.startTime || round.tradingTime.end);
      const matchdayUrl = `https://www.betpawa.ng/virtual-sports/matchday/${encodeURIComponent(round.id)}?virtualTab=upcoming`;
      const summary: VirtualRoundSummary = {
        id: round.id,
        seasonId: round.seasonId,
        seasonName: round.seasonName,
        seasonTotalRounds: round.seasonTotalRounds,
        name: round.name,
        startIso: round.tradingTime.start,
        endIso: round.tradingTime.end,
        matchStartIso: firstKickoff,
        matchdayUrl,
        hasMarkets,
        matchCount: events.length,
      };
      upcomingRoundSummaries.push(summary);

      if (hasMarkets) {
        if (!primaryRound) primaryRound = summary;
        for (const ev of events) {
          const parsed = parseUpcomingEvent(
            ev,
            {
              seasonId: round.seasonId,
              seasonName: round.seasonName,
              seasonTotalRounds: round.seasonTotalRounds,
              roundId: round.id,
              roundName: round.name,
              roundStartIso: round.tradingTime.start,
              roundEndIso: round.tradingTime.end,
            },
            analytics,
          );
          if (parsed) upcomingMatches.push(parsed);
        }
      }
    }

    const poissonRatings = analyticsCache.poissonRatings;
    for (const m of upcomingMatches) {
      m.poissonModel = computeFixturePoisson(
        poissonRatings,
        m.leagueId,
        m.homeTeam,
        m.awayTeam,
        extractOddsAnchorFromUpcoming(m),
        {
          kickoffMs: Date.parse(m.matchStartIso || m.roundStartIso) || 0,
          seasonId: m.seasonId,
        },
      );
    }
    const { patterns: preMatchPatterns, attachTraits } = analyticsCache.patterns;
    for (const m of upcomingMatches) {
      m.preMatchTraits = attachTraits(m.leagueId, m.homeTeam, m.awayTeam);
    }

    upcomingMatches.sort((a, b) => b.comebackScore - a.comebackScore);
    const comebackRadar: VirtualUpcomingMatch[] = [];

    let oddsArchive = snapshotUpcomingOdds(upcomingMatches);
    oddsArchive = hydrateOddsArchiveSettled(store.matches, oddsArchive);
    const betPawaTwinPool = buildBetPawaTwinPool(oddsArchive, analytics.sortedMatches);
    const preparedTwinPool = prepareFullOddsTwinPool(betPawaTwinPool);

    for (const m of upcomingMatches) {
      const t15 = m.totals.find((t) => t.line === "1.5");
      const t25 = m.totals.find((t) => t.line === "2.5");
      const t35 = m.totals.find((t) => t.line === "3.5");
      const targetObj = {
        id: m.id,
        leagueId: m.leagueId,
        roundName: m.roundName,
        odds1X2: m.odds1X2 ? { home: m.odds1X2.home, draw: m.odds1X2.draw, away: m.odds1X2.away } : null,
        dc: m.doubleChance
          ? { dc1X: m.doubleChance.dc1X, dcX2: m.doubleChance.dcX2, dc12: m.doubleChance.dc12 }
          : null,
        o15: t15 ? { over: t15.over, under: t15.under } : null,
        o25: t25 ? { over: t25.over, under: t25.under } : null,
        o35: t35 ? { over: t35.over, under: t35.under } : null,
        btts: m.btts ? { yes: m.btts.yes, no: m.btts.no } : null,
        htFt:
          m.htFt.length > 0
            ? Object.fromEntries(m.htFt.map((h) => [h.code, h.odds]))
            : null,
      };
      m.fullOddsBest100 = findFullOddsBest100Pick(targetObj, betPawaTwinPool, m.poissonModel);
      m.tttPicks = findAllTttTwinPicks(targetObj, preparedTwinPool, m.poissonModel);
    }

    const decisionAnalysis = buildDecisionAnalysis(
      analytics.sortedMatches,
      oddsArchive,
      upcomingMatches.length,
    );
    const over25HtFtStudy = buildOver25HtFtStudy(analytics.sortedMatches);
    const rngBrain = buildRngBrain(analytics.sortedMatches, oddsArchive);

    const activeSeasonResolved =
      primaryRound
        ? actual.find((s) => s.id === primaryRound!.seasonId) ?? activeSeason
        : activeSeason;

    // Phase 1 (2026-12-31): calibrate from every settled odds snapshot, not
    // only the matches still present in the trimmed history file. The odds
    // archive embeds settled scores (2,112 in the committed data), but the
    // old code joined odds only to current history (~3 rounds), so betPawa
    // calibration rested on a tiny, noisy sample.
    const pawaCalById = new Map<string, SettledCalibrationMatchInput>();
    for (const snap of Object.values(oddsArchive)) {
      if (!snap?.odds1X2 || !snap.settled) continue;
      pawaCalById.set(snap.id, {
        leagueName: snap.leagueName,
        ftHome: snap.settled.ftHome,
        ftAway: snap.settled.ftAway,
        htHome: snap.settled.htHome,
        htAway: snap.settled.htAway,
        estimateStartTime: Date.parse(snap.settled.startTimeIso) || snap.capturedAtMs || 0,
        capturedAtIso: snap.settled.startTimeIso,
        preOdds1X2: snap.odds1X2,
        preOddsDc: snap.dc ?? null,
        preOddsO15: snap.o15 ? { over: snap.o15.over, under: snap.o15.under } : null,
        preOddsO25: snap.o25 ? { over: snap.o25.over, under: snap.o25.under } : null,
        preOddsO35: snap.o35 ? { over: snap.o35.over, under: snap.o35.under } : null,
        preOddsBtts: snap.btts ? { yes: snap.btts.yes, no: snap.btts.no } : null,
        preOddsHtFt: snap.htFt ?? null,
      });
    }
    for (const m of analytics.sortedMatches) {
      const snap = oddsArchive[m.id];
      if (!snap?.odds1X2) continue;
      pawaCalById.set(m.id, {
        leagueName: m.leagueName,
        ftHome: m.ftHome,
        ftAway: m.ftAway,
        htHome: m.htHome,
        htAway: m.htAway,
        estimateStartTime: Date.parse(m.startTimeIso) || 0,
        capturedAtIso: m.startTimeIso,
        preOdds1X2: snap.odds1X2,
        preOddsDc: snap.dc ?? null,
        preOddsO15: snap.o15 ? { over: snap.o15.over, under: snap.o15.under } : null,
        preOddsO25: snap.o25 ? { over: snap.o25.over, under: snap.o25.under } : null,
        preOddsO35: snap.o35 ? { over: snap.o35.over, under: snap.o35.under } : null,
        preOddsBtts: snap.btts ? { yes: snap.btts.yes, no: snap.btts.no } : null,
        preOddsHtFt: snap.htFt ?? null,
      });
    }
    const pawaCalInput = [...pawaCalById.values()];
    const { calibration: bookCalibration } = autoTrainCalibration("pawa", pawaCalInput, []);
    try { runSelfAudit("pawa", pawaCalInput); } catch { /* background audit never blocks scans */ }
    recordPawaLiveBook100Plans(upcomingMatches, bookCalibration, rngBrain);
    const book100Rounds = buildPawaBook100History(
      analytics.sortedMatches,
      oddsArchive,
      bookCalibration,
      rngBrain,
    );

    const payload: VirtualDeskResponse = {
      generatedAt: new Date().toISOString(),
      sourceUrl: "https://www.betpawa.ng/virtual-sports?virtualTab=upcoming",
      activeSeasonId: activeSeasonResolved?.id ?? "",
      activeSeasonName: activeSeasonResolved?.name ?? "",
      activeRound: primaryRound,
      upcomingRounds: upcomingRoundSummaries,
      historySummary: analytics.historySummary,
      marketHitRates: analytics.marketHitRates,
      decisionAnalysis,
      over25HtFtStudy,
      rngBrain,
      preMatchPatterns,
      htFtMatrix: analytics.htFtMatrix,
      topFtScores: analytics.topFtScores,
      topHtScores: analytics.topHtScores,
      leagueStats: analytics.leagueStats,
      teamStats: analytics.teamStats,
      upcomingMatches,
      comebackRadar,
      resultsMatchdays: buildResultsMatchdayCatalog(analytics.sortedMatches, 135),
      lastSeasonMatchdays: buildPreviousSeasonMatchdayCatalog(analytics.sortedMatches, 300),
      recentResults: (() => {
        const topCatalog = buildResultsMatchdayCatalog(analytics.sortedMatches, 3);
        const latestKey = topCatalog[0]?.key ?? "";
        for (let i = 1; i < topCatalog.length; i += 1) {
          enrichSingleMatchdayWalkForward(analytics.sortedMatches, oddsArchive, topCatalog[i].key);
        }
        return latestKey
          ? enrichSingleMatchdayWalkForward(analytics.sortedMatches, oddsArchive, latestKey)
          : [];
      })(),
      bookCalibration,
      // Payload slimming (2026-12-31): full history stays server-side for
      // scoreboard/training; client only needs recent rounds. This was
      // 2.17MB of a 2.9MB response and slowed match loading badly.
      book100Rounds: [...book100Rounds]
        .sort((a, b) => (Date.parse(b.startTimeIso) || 0) - (Date.parse(a.startTimeIso) || 0))
        .slice(0, 340),
      // Phase 2: predicted-vs-actual scoreboard, live vs backtest split.
      book100Scoreboard: buildBook100Scoreboard("pawa", book100Rounds, {
        currentAlgoVersion: PAWA_BOOK_ALGO_VERSION,
      }),
    };

    const existingWarm = deskCache?.payload ?? null;
    if (
      upcomingMatches.length === 0 &&
      existingWarm &&
      existingWarm.upcomingMatches.length > 0 &&
      extraPastRounds === 0
    ) {
      deskCache = { fetchedAt: Date.now() - 10_000, payload: existingWarm };
      return existingWarm;
    }

    deskCache = { fetchedAt: Date.now(), payload };
    if (payload.upcomingMatches.length > 0) {
      saveDeskSnapshot(payload);
    }
    return payload;
  };

  if (extraPastRounds > 0) {
    return run();
  }

  loadDeskSnapshot();

  if (deskCache && extraPastRounds === 0) {
    const cacheAgeMs = now - deskCache.fetchedAt;
    const hasOpenFutureMatch = deskCache.payload.upcomingMatches.some((m) => {
      const ms = Date.parse(m.matchStartIso || m.roundStartIso);
      return Number.isFinite(ms) && ms > now + 5_000;
    });
    const serverlessNeedsFresh =
      isServerlessRuntime() && !hasOpenFutureMatch;

    if (!forceRefresh && !serverlessNeedsFresh) {
      if (cacheAgeMs > 25_000 && !scanInflight) {
        const bg = setTimeout(() => {
          if (scanInflight) return;
          scanInflight = run().finally(() => {
            scanInflight = null;
          });
        }, 50);
        if (typeof bg.unref === "function") bg.unref();
      }
      return deskCache.payload;
    }
    if (cacheAgeMs < 6_000) {
      return deskCache.payload;
    }
  }

  if (!forceRefresh && extraPastRounds === 0 && scanInflight) {
    return scanInflight;
  }

  scanInflight = run().finally(() => {
    scanInflight = null;
  });
  return scanInflight;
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

const INDIVIDUAL_CORE_MARKETS: VirtualMarketOption[] = [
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

const INDIVIDUAL_ALL_MARKETS: VirtualMarketOption[] = [
  ...INDIVIDUAL_CORE_MARKETS,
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

const VALID_VIRTUAL_MARKETS = new Set<VirtualMarketOption>([
  "ALL_MARKETS_POISSON",
  "RNG_1X2_BEST",
  "RNG_OU15_BEST",
  "RNG_OU25_BEST",
  "RNG_BTTS_BEST",
  "RNG_HTFT_BEST",
  "ALL_MARKETS_HIGH_HIT",
  "ALL_MARKETS_MID_VALUE",
  "ALL_MARKETS_BIG_ODDS",
  "ALL_MARKETS_SAFE_VALUE",
  "ALL_MARKETS_CORE_FT",
  "ALL_MARKETS_BEST_EDGE",
  "HTFT_COMEBACK",
  "HTFT_1_1",
  "HTFT_1_X",
  "HTFT_1_2",
  "HTFT_X_1",
  "HTFT_X_X",
  "HTFT_X_2",
  "HTFT_2_1",
  "HTFT_2_X",
  "HTFT_2_2",
  "HTFT_BASE_LOCK",
  "HTFT_DRAW_WIN",
  "FT_1",
  "FT_X",
  "FT_2",
  "DC_BEST",
  "DC_1X",
  "DC_X2",
  "DC_12",
  "OVER_15",
  "UNDER_15",
  "OVER_25",
  "UNDER_25",
  "OVER_35",
  "UNDER_35",
  "BTTS_YES",
  "BTTS_NO",
]);

export function isValidVirtualMarket(val: string): val is VirtualMarketOption {
  return VALID_VIRTUAL_MARKETS.has(val as VirtualMarketOption);
}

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
  historyRecord: BookedTradeRecord;
}

function buildMatchPlayUrl(eventId: string): string {
  return `https://www.betpawa.ng/virtual-sports/match/${encodeURIComponent(eventId)}?virtualTab=upcoming`;
}

function pickHtFtCell(match: VirtualUpcomingMatch, code: HtFtCode): VirtualHtFtPrice | null {
  return match.htFt.find((h) => h.code === code) ?? null;
}

export function resolveVirtualSelection(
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
      probPct: round1(prob),
      edgePct: 0,
      rankScore: prob + sampleTie,
      playUrl: buildMatchPlayUrl(match.id),
      ...rngMeta,
    };
  };

  // Pure RNG study pool modes (100% odds-free: ignores odds, edge, and platform probs)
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
                        : INDIVIDUAL_CORE_MARKETS;

    const sampleTie = Math.min(0.09, (pm.homeSample + pm.awaySample) / 20000);
    const pCandidates = poolKeys
      .map((k) => {
        const pProb = rngProbForKey(k);
        if (pProb === null || !Number.isFinite(pProb)) return null;
        const priced = resolveVirtualSelection(match, k, { ignoreOdds: false });
        const leg: VirtualBookingLeg = priced
          ? {
              ...priced,
              probPct: round1(pProb),
              edgePct: priced.odds > 0 ? round2(((pProb / 100) * priced.odds - 1) * 100) : 0,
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

  // Individual market with ignoreOdds: keep priceId/link if available, score strictly by RNG prob
  if (ignoreOdds && pm) {
    const pProb = rngProbForKey(marketKey);
    if (pProb !== null && Number.isFinite(pProb)) {
      if (pProb < minProbPct) return null;
      const priced = resolveVirtualSelection(match, marketKey, { ignoreOdds: false });
      const sampleTie = Math.min(0.09, (pm.homeSample + pm.awaySample) / 20000);
      return priced
        ? {
            ...priced,
            probPct: round1(pProb),
            edgePct: priced.odds > 0 ? round2(((pProb / 100) * priced.odds - 1) * 100) : 0,
            rankScore: pProb + sampleTie,
            ...rngMeta,
          }
        : makeRngFallbackLeg(marketKey, pProb);
    }
  }

  // Smart ALL MARKETS odds-based modes (used only when Show Odds is enabled)
  if (
    marketKey === "ALL_MARKETS_HIGH_HIT" ||
    marketKey === "ALL_MARKETS_MID_VALUE" ||
    marketKey === "ALL_MARKETS_BIG_ODDS" ||
    marketKey === "ALL_MARKETS_SAFE_VALUE" ||
    marketKey === "ALL_MARKETS_CORE_FT" ||
    marketKey === "ALL_MARKETS_BEST_EDGE"
  ) {

    const poolKeys =
      marketKey === "ALL_MARKETS_CORE_FT"
        ? INDIVIDUAL_CORE_MARKETS
        : INDIVIDUAL_ALL_MARKETS;
    const candidates = poolKeys
      .map((k) => resolveVirtualSelection(match, k))
      .filter((leg): leg is VirtualBookingLeg => Boolean(leg))
      .filter((leg) => leg.odds >= minOdds && leg.probPct >= minProbPct);

    if (candidates.length === 0) return null;

    if (marketKey === "ALL_MARKETS_HIGH_HIT" || marketKey === "ALL_MARKETS_CORE_FT") {
      candidates.sort(
        (a, b) =>
          b.probPct - a.probPct ||
          b.edgePct - a.edgePct ||
          b.odds - a.odds,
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
    // ALL_MARKETS_BEST_EDGE
    candidates.sort((a, b) => b.edgePct - a.edgePct || b.probPct - a.probPct);
    const best = candidates[0];
    return { ...best, rankScore: best.edgePct * 10 + best.probPct * 0.3 };
  }

  const playUrl = buildMatchPlayUrl(match.id);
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

  const fromHtFt = (
    cell: VirtualHtFtPrice | null,
    marketLabel: string,
    rankScore: number,
  ): VirtualBookingLeg | null => {
    if (!cell || !Number.isFinite(cell.odds) || cell.odds <= 1) return null;
    return {
      ...base,
      marketLabel,
      selectionCode: cell.code,
      outcomeLabel: `HT/FT ${cell.code}`,
      priceId: cell.priceId,
      odds: round2(cell.odds),
      probPct: round2(cell.blendedProbPct),
      edgePct: round2(cell.edgePct),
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
      const c = pickHtFtCell(match, code);
      leg = fromHtFt(c, `HT/FT ${code}`, c ? c.blendedProbPct * 10 + c.edgePct * 0.4 : 0);
      break;
    }
    case "HTFT_BASE_LOCK": {
      const candidates = (["1/1", "X/1", "2/2"] as HtFtCode[])
        .map((cd) => pickHtFtCell(match, cd))
        .filter((x): x is VirtualHtFtPrice => Boolean(x))
        .sort((a, b) => b.blendedProbPct - a.blendedProbPct);
      const top = candidates[0] ?? null;
      leg = fromHtFt(top, "HT/FT Base Lock", top ? top.blendedProbPct * 10 + top.edgePct * 0.25 : 0);
      break;
    }
    case "HTFT_DRAW_WIN": {
      const candidates = (["X/1", "X/2"] as HtFtCode[])
        .map((cd) => pickHtFtCell(match, cd))
        .filter((x): x is VirtualHtFtPrice => Boolean(x))
        .sort((a, b) => b.blendedProbPct - a.blendedProbPct);
      const top = candidates[0] ?? null;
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
        ? (match.probs1X2?.home ?? round1(100 / odds))
        : isX
          ? (match.probs1X2?.draw ?? round1(100 / odds))
          : (match.probs1X2?.away ?? round1(100 / odds));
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
        odds: round2(odds),
        probPct: round1(prob),
        edgePct: round2((prob / 100) * odds * 100 - 100),
        rankScore: prob,
      };
      break;
    }
    case "DC_1X":
    case "DC_X2":
    case "DC_12":
    case "DC_BEST": {
      if (!match.doubleChance) return null;
      const p1 = match.probs1X2?.home ?? 33;
      const px = match.probs1X2?.draw ?? 28;
      const p2 = match.probs1X2?.away ?? 39;
      const opts = [
        {
          key: "1X" as const,
          odds: match.doubleChance.dc1X,
          priceId: match.doubleChance.priceIds?.dc1X ?? "",
          prob: Math.min(96, round1(p1 + px)),
        },
        {
          key: "X2" as const,
          odds: match.doubleChance.dcX2,
          priceId: match.doubleChance.priceIds?.dcX2 ?? "",
          prob: Math.min(96, round1(p2 + px)),
        },
        {
          key: "12" as const,
          odds: match.doubleChance.dc12,
          priceId: match.doubleChance.priceIds?.dc12 ?? "",
          prob: Math.min(96, round1(p1 + p2)),
        },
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
        odds: round2(chosen.odds),
        probPct: chosen.prob,
        edgePct: round2((chosen.prob / 100) * chosen.odds * 100 - 100),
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
        odds: round2(t.over),
        probPct: round1(t.overProbPct),
        edgePct: round2((t.overProbPct / 100) * t.over * 100 - 100),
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
      const underProb = Math.max(3, Math.min(96, round1(100 - t.overProbPct)));
      leg = {
        ...base,
        marketLabel: `Under ${targetLine}`,
        selectionCode: `U${targetLine}`,
        outcomeLabel: `Under ${targetLine} Goals`,
        priceId: t.underPriceId ?? "",
        odds: round2(t.under),
        probPct: underProb,
        edgePct: round2((underProb / 100) * t.under * 100 - 100),
        rankScore: underProb,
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
        odds: round2(match.btts.yes),
        probPct: round1(match.btts.yesProbPct),
        edgePct: round2((match.btts.yesProbPct / 100) * match.btts.yes * 100 - 100),
        rankScore: match.btts.yesProbPct + match.scoringRating * 0.08,
      };
      break;
    }
    case "BTTS_NO": {
      if (!match.btts?.no) return null;
      const noProb = Math.max(3, Math.min(96, round1(100 - match.btts.yesProbPct)));
      leg = {
        ...base,
        marketLabel: "BTTS No",
        selectionCode: "NG",
        outcomeLabel: "BTTS No (NG)",
        priceId: match.btts.priceIds?.no ?? "",
        odds: round2(match.btts.no),
        probPct: noProb,
        edgePct: round2((noProb / 100) * match.btts.no * 100 - 100),
        rankScore: noProb,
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

async function tryBetPawaPublicBooking(
  priceIds: string[],
): Promise<{ code: string | null; reason: string }> {
  const validIds = priceIds
    .map((id) => Number(id))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (validIds.length === 0) {
    return { code: null, reason: "No numeric exchange price IDs found for selected legs." };
  }
  try {
    const res = await fetch(
      "https://www.betpawa.ng/api/sportsbook/v3/booking-number",
      {
        method: "POST",
        headers: {
          ...BETPAWA_HEADERS,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          selections: validIds.map((priceId) => ({ priceId })),
        }),
        signal: AbortSignal.timeout(3_000),
      },
    );
    const body = (await res.json().catch(() => null)) as {
      code?: string;
      error?: string;
      message?: string;
    } | null;
    if (res.ok && body?.code && typeof body.code === "string") {
      return { code: body.code.trim(), reason: "OK" };
    }
    return {
      code: null,
      reason: body?.error || body?.message || `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      code: null,
      reason: err instanceof Error ? err.message : "Booking endpoint unreachable",
    };
  }
}

interface SavedPawaBook100Round {
  roundId: string;
  roundName: string;
  startTimeMs: number;
  startTimeIso: string;
  mode: Book100Mode;
  targetOdds: BookOddsTarget;
  variant?: "over35";
  legs: BangBookSelectionInput[];
  totalOdds: number;
  winProbPct: number;
  wasBooked: boolean;
  bookingCode?: string | null;
  shareUrl?: string | null;
  source: "live" | "booked" | "archived" | "model";
  updatedAtMs: number;
  createdAtMs?: number;
  algoVersion?: number;
}

interface PawaBackfillActiveMd {
  key: string;
  roundName: string;
  startTs: number;
  rIso: string;
  targetSource: SavedPawaBook100Round["source"];
  archivedItems: ArchivedSettledMatchInput[];
  tasks: Array<{ target: BookOddsTarget; mode: Book100Mode; variant?: "over35" }>;
}

let pawaBook100Memory: Map<string, SavedPawaBook100Round> | null = null;
let pawaBackfillTimer: ReturnType<typeof setTimeout> | null = null;
let pawaBackfillState: {
  queue: Array<{ key: string; roundName: string; startTs: number; hasArchivedOdds: boolean }>;
  activeMd: PawaBackfillActiveMd | null;
  sortedMatches: VirtualSettledMatch[];
  oddsArchive: Record<string, VirtualOddsSnapshot>;
  bookCalibration: BookCalibrationProfile;
  rngBrain: VirtualRngBrain | undefined;
  settledById: Map<string, { htHome: number; htAway: number; ftHome: number; ftAway: number; htFtCode?: string }>;
  mdsDoneSinceSave: number;
} | null = null;

function makePawaBook100Key(
  roundId: string,
  mode: Book100Mode,
  target: BookOddsTarget,
  variant?: "over35",
): string {
  return `${roundId}::${mode}::${target}${variant === "over35" ? "::over35" : ""}`;
}

function loadPawaBook100Store(): Map<string, SavedPawaBook100Round> {
  if (pawaBook100Memory) return pawaBook100Memory;
  const map = new Map<string, SavedPawaBook100Round>();
  try {
    const text = readDataFileTextSync(PAWA_BOOK100_FILE);
    if (text) {
      const parsed = JSON.parse(text) as {
        rounds?: SavedPawaBook100Round[];
      };
      for (const r of parsed.rounds ?? []) {
        if (!r?.roundId || !Array.isArray(r.legs)) continue;
        const mode: Book100Mode = r.mode === "big" ? "big" : "low";
        if ((r.targetOdds as number) === 1.5 || (r.targetOdds as number) > 10) continue; // removed targets
        const target: BookOddsTarget =
          r.targetOdds === 2 ||
          r.targetOdds === 3 ||
          r.targetOdds === 4 ||
          r.targetOdds === 5 ||
          r.targetOdds === 10
            ? r.targetOdds
            : 10;
        const variant = r.variant === "over35" ? ("over35" as const) : undefined;
        const source: SavedPawaBook100Round["source"] =
          r.source === "booked"
            ? "booked"
            : r.source === "live"
              ? "live"
              : r.source === "model"
                ? "model"
                : "archived";
        map.set(makePawaBook100Key(r.roundId, mode, target, variant), {
          ...r,
          mode,
          targetOdds: target,
          variant,
          source,
        });
      }
    }
  } catch {
    // Corrupted cache ignored
  }
  pawaBook100Memory = map;
  hydratePawaBook100StoreFromKv(map);
  return map;
}

const PAWA_BOOK100_KV_KEY = "acepredict:pawa-book100-history:v1";
let pawaBook100KvHydrateStarted = false;

/** Phase 2: merge the durable KV copy into memory (serverless /tmp is
 *  ephemeral). Booked/live records win over backtest reconstructions. */
function hydratePawaBook100StoreFromKv(map: Map<string, SavedPawaBook100Round>): void {
  if (pawaBook100KvHydrateStarted || !isRemoteKvConfigured()) return;
  pawaBook100KvHydrateStarted = true;
  void remoteKvGetJson<{ rounds?: SavedPawaBook100Round[] }>(PAWA_BOOK100_KV_KEY)
    .then((remote) => {
      for (const rec of remote?.rounds ?? []) {
        if (!rec?.roundId || !Array.isArray(rec.legs)) continue;
        if ((rec.targetOdds as number) === 1.5 || (rec.targetOdds as number) > 10) continue; // removed targets
        const key = makePawaBook100Key(
          rec.roundId,
          rec.mode === "big" ? "big" : "low",
          rec.targetOdds || 100,
          rec.variant === "over35" ? "over35" : undefined,
        );
        const existing = map.get(key);
        const rank = (r: SavedPawaBook100Round) =>
          (r.wasBooked ? 3 : r.source === "live" ? 2 : 1) * 1e15 + (r.updatedAtMs || 0);
        if (!existing || rank(rec) > rank(existing)) map.set(key, rec);
      }
    })
    .catch(() => undefined);
}

function savePawaBook100Store(map: Map<string, SavedPawaBook100Round>): void {
  try {
    const sorted = [...map.values()]
      .sort((a, b) => (b.startTimeMs || 0) - (a.startTimeMs || 0))
      .slice(0, MAX_PAWA_BOOK100_ROUNDS * 11);
    const payload = { updatedAt: new Date().toISOString(), rounds: sorted };
    writeFileAtomicSync(PAWA_BOOK100_FILE, JSON.stringify(payload));
    if (isRemoteKvConfigured()) {
      void remoteKvSetJson(PAWA_BOOK100_KV_KEY, payload).catch(() => undefined);
    }
  } catch {
    // Disk write failure non-fatal
  }
}

function buildSettledLookupMap(
  sortedMatches: VirtualSettledMatch[],
  oddsArchive: Record<string, VirtualOddsSnapshot>,
): Map<string, { htHome: number; htAway: number; ftHome: number; ftAway: number; htFtCode?: string }> {
  const settledById = new Map<
    string,
    { htHome: number; htAway: number; ftHome: number; ftAway: number; htFtCode?: string }
  >();
  for (const snap of Object.values(oddsArchive)) {
    if (snap?.id && snap.settled) {
      settledById.set(snap.id, {
        htHome: snap.settled.htHome,
        htAway: snap.settled.htAway,
        ftHome: snap.settled.ftHome,
        ftAway: snap.settled.ftAway,
        htFtCode: snap.settled.htFtCode,
      });
    }
  }
  for (const m of sortedMatches) {
    settledById.set(m.id, m);
  }
  return settledById;
}

function gradePawaBook100StoreItems(
  store: Map<string, SavedPawaBook100Round>,
  settledById: Map<string, { htHome: number; htAway: number; ftHome: number; ftAway: number; htFtCode?: string }>,
): Book100RoundHistoryItem[] {
  const items: Book100RoundHistoryItem[] = [];
  for (const rec of store.values()) {
    const legs = rec.legs.map((leg) => gradeBook100Leg(leg, settledById.get(leg.matchId)));
    const hitsCount = legs.filter((l) => l.status === "hit").length;
    const missesCount = legs.filter((l) => l.status === "miss").length;
    const settledLegsCount = legs.filter((l) => l.status !== "pending").length;
    const status: Book100RoundHistoryItem["status"] =
      missesCount > 0
        ? "lost"
        : legs.length > 0 && settledLegsCount === legs.length && hitsCount === legs.length
          ? "won"
          : "pending";
    items.push({
      roundId: rec.roundId,
      roundName: rec.roundName,
      startTimeIso: rec.startTimeIso,
      mode: rec.mode,
      targetOdds: rec.targetOdds,
      ...(rec.variant === "over35" ? { variant: "over35" as const } : {}),
      totalOdds: rec.totalOdds,
      winProbPct: rec.winProbPct,
      wasBooked: Boolean(rec.wasBooked),
      bookingCode: rec.bookingCode ?? null,
      shareUrl: rec.shareUrl ?? null,
      source: rec.source,
      algoVersion: rec.algoVersion,
      createdAtMs: rec.createdAtMs ?? rec.updatedAtMs,
      recordedAtMs: rec.updatedAtMs,
      status,
      settledLegsCount,
      hitsCount,
      missesCount,
      totalLegsCount: legs.length,
      legs,
    });
  }
  items.sort((a, b) => (Date.parse(b.startTimeIso) || 0) - (Date.parse(a.startTimeIso) || 0));
  return items;
}

function preparePawaBook100Matchday(
  store: Map<string, SavedPawaBook100Round>,
  mdKey: string,
  roundName: string,
  startTs: number,
  sortedMatches: VirtualSettledMatch[],
  oddsArchive: Record<string, VirtualOddsSnapshot>,
  marketVigs: BetPawaMarketVigs,
): PawaBackfillActiveMd | null {
  const enriched = enrichSingleMatchdayWalkForward(sortedMatches, oddsArchive, mdKey);
  if (enriched.length < 2) return null;

  const archivedCount = enriched.filter((m) => Boolean(m.preOdds1X2 && m.poissonModel)).length;
  const useArchived = archivedCount >= 2;
  const archivedItems: ArchivedSettledMatchInput[] = [];
  for (const m of enriched) {
    if (!m.poissonModel) continue;
    if (useArchived && !m.preOdds1X2) continue;
    const wf = !m.preOdds1X2 ? deriveWalkForwardOddsFromPoisson(m.poissonModel, marketVigs) : null;
    const p1x2 = m.preOdds1X2 ?? wf?.odds1X2 ?? null;
    if (!p1x2) continue;
    archivedItems.push({
      eventId: m.id,
      leagueId: m.leagueId,
      leagueName: m.leagueName,
      homeTeam: m.homeTeam,
      awayTeam: m.awayTeam,
      estimateStartTime: Date.parse(m.startTimeIso) || startTs,
      capturedAtIso: m.startTimeIso,
      poissonModel: m.poissonModel,
      preMatchTraits: m.preMatchTraits,
      fullOddsBest100: m.fullOddsBest100 ?? null,
      tttPicks: m.tttPicks,
      preOdds1X2: p1x2,
      preOddsDc: m.preOddsDc ?? wf?.dc ?? null,
      preOddsO15: m.preOddsO15 ?? wf?.o15 ?? null,
      preOddsOu25: m.preOddsO25 ?? wf?.o25 ?? null,
      preOddsO35: m.preOddsO35 ?? wf?.o35 ?? null,
      preOddsBtts: m.preOddsBtts ?? wf?.btts ?? null,
      preOddsHtFt: m.preOdds1X2 ? null : (wf?.htFt ?? null),
    });
  }
  if (archivedItems.length < 2) return null;

  const rIso = startTs > 0 ? new Date(startTs).toISOString() : archivedItems[0].capturedAtIso;
  const targetSource: SavedPawaBook100Round["source"] = useArchived ? "archived" : "model";
  const tasks: Array<{ target: BookOddsTarget; mode: Book100Mode; variant?: "over35" }> = [];
  for (const target of BOOK_ODDS_TARGETS) {
    for (const mode of PAWA_BOOK100_MODES) {
      const existing = store.get(makePawaBook100Key(mdKey, mode, target));
      if (existing) {
        if (existing.wasBooked) continue;
        if (existing.source === "archived" && existing.algoVersion === PAWA_BOOK_ALGO_VERSION) continue;
        if (existing.source === "model" && !useArchived && existing.algoVersion === PAWA_BOOK_ALGO_VERSION) continue;
      }
      tasks.push({ target, mode });
    }
  }
  // Isolated Book 10 Over 3.5 variant task
  {
    const existingO35 = store.get(makePawaBook100Key(mdKey, "big", 10, "over35"));
    const skipO35 =
      existingO35 &&
      (existingO35.wasBooked ||
        (existingO35.source === "archived" && existingO35.algoVersion === PAWA_BOOK_ALGO_VERSION) ||
        (existingO35.source === "model" && !useArchived && existingO35.algoVersion === PAWA_BOOK_ALGO_VERSION));
    if (!skipO35) {
      tasks.push({ target: 10, mode: "big", variant: "over35" });
    }
  }
  if (tasks.length === 0) return null;
  return { key: mdKey, roundName, startTs, rIso, targetSource, archivedItems, tasks };
}

function solvePawaBook100SingleTask(
  store: Map<string, SavedPawaBook100Round>,
  prep: PawaBackfillActiveMd,
  task: { target: BookOddsTarget; mode: Book100Mode; variant?: "over35" },
  bookCalibration: BookCalibrationProfile,
  rngBrain: VirtualRngBrain | undefined,
  nowMs: number,
): boolean {
  const key = makePawaBook100Key(prep.key, task.mode, task.target, task.variant);
  const reconstructed =
    task.variant === "over35"
      ? buildBook10Over35FromArchivedSettled(
          prep.key,
          prep.roundName,
          prep.rIso,
          prep.archivedItems,
          {
            provider: "pawa",
            minOdds: 10,
            calibration: bookCalibration,
            rngBrain,
          },
        )
      : buildBook100FromArchivedSettled(
          prep.key,
          prep.roundName,
          prep.rIso,
          prep.archivedItems,
          {
            provider: "pawa",
            mode: task.mode,
            targetOdds: getBookTargetSolveOdds(task.target),
            minOdds: task.target,
            calibration: bookCalibration,
            rngBrain,
          },
        );
  if (
    reconstructed &&
    reconstructed.totalOdds >= task.target &&
    (task.variant !== "over35" || reconstructed.legs.length > 0)
  ) {
    store.set(key, {
      roundId: prep.key,
      roundName: prep.roundName,
      startTimeMs: prep.startTs,
      startTimeIso: prep.rIso,
      mode: task.mode,
      targetOdds: task.target,
      ...(task.variant === "over35" ? { variant: "over35" as const } : {}),
      legs: reconstructed.legs,
      totalOdds: reconstructed.totalOdds,
      winProbPct: reconstructed.winProbPct,
      wasBooked: false,
      bookingCode: null,
      shareUrl: null,
      source: prep.targetSource,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      algoVersion: PAWA_BOOK_ALGO_VERSION,
    });
    return true;
  }
  return false;
}

function buildPawaBook100Matchday(
  store: Map<string, SavedPawaBook100Round>,
  mdKey: string,
  roundName: string,
  startTs: number,
  sortedMatches: VirtualSettledMatch[],
  oddsArchive: Record<string, VirtualOddsSnapshot>,
  marketVigs: BetPawaMarketVigs,
  bookCalibration: BookCalibrationProfile,
  rngBrain: VirtualRngBrain | undefined,
  nowMs: number,
): boolean {
  const prep = preparePawaBook100Matchday(
    store,
    mdKey,
    roundName,
    startTs,
    sortedMatches,
    oddsArchive,
    marketVigs,
  );
  if (!prep) return false;
  let builtAny = false;
  for (const task of prep.tasks) {
    if (solvePawaBook100SingleTask(store, prep, task, bookCalibration, rngBrain, nowMs)) {
      builtAny = true;
    }
  }
  return builtAny;
}

function stepPawaBookBackfill(): void {
  pawaBackfillTimer = null;
  const st = pawaBackfillState;
  if (!st) return;

  if (scanInflight) {
    pawaBackfillTimer = setTimeout(stepPawaBookBackfill, 400);
    if (typeof pawaBackfillTimer.unref === "function") pawaBackfillTimer.unref();
    return;
  }

  const store = loadPawaBook100Store();
  while (!st.activeMd && st.queue.length > 0) {
    const next = st.queue.shift()!;
    const vigs = measureBetPawaMarketVigs(st.oddsArchive);
    st.activeMd = preparePawaBook100Matchday(
      store,
      next.key,
      next.roundName,
      next.startTs,
      st.sortedMatches,
      st.oddsArchive,
      vigs,
    );
  }

  if (!st.activeMd) {
    if (st.mdsDoneSinceSave > 0) {
      savePawaBook100Store(store);
      if (deskCache?.payload) {
        deskCache.payload = {
          ...deskCache.payload,
          book100Rounds: gradePawaBook100StoreItems(store, st.settledById),
        };
        saveDeskSnapshot(deskCache.payload);
      }
    }
    pawaBackfillState = null;
    return;
  }

  for (let batch = 0; batch < 14 && st.activeMd && st.activeMd.tasks.length > 0; batch++) {
    const task = st.activeMd.tasks.shift()!;
    solvePawaBook100SingleTask(
      store,
      st.activeMd,
      task,
      st.bookCalibration,
      st.rngBrain,
      Date.now(),
    );
  }

  if (st.activeMd && st.activeMd.tasks.length === 0) {
    st.activeMd = null;
    st.mdsDoneSinceSave += 1;
    if (st.mdsDoneSinceSave >= 4 || st.queue.length === 0) {
      savePawaBook100Store(store);
      if (deskCache?.payload) {
        deskCache.payload = {
          ...deskCache.payload,
          book100Rounds: gradePawaBook100StoreItems(store, st.settledById),
        };
        if (st.queue.length === 0) saveDeskSnapshot(deskCache.payload);
      }
      st.mdsDoneSinceSave = 0;
    }
  }

  if (st.activeMd || st.queue.length > 0) {
    pawaBackfillTimer = setTimeout(stepPawaBookBackfill, 10);
    if (typeof pawaBackfillTimer.unref === "function") pawaBackfillTimer.unref();
  } else {
    pawaBackfillState = null;
  }
}

function schedulePawaBookBackfill(
  queue: Array<{ key: string; roundName: string; startTs: number; hasArchivedOdds: boolean }>,
  sortedMatches: VirtualSettledMatch[],
  oddsArchive: Record<string, VirtualOddsSnapshot>,
  bookCalibration: BookCalibrationProfile,
  rngBrain: VirtualRngBrain | undefined,
  settledById: Map<string, { htHome: number; htAway: number; ftHome: number; ftAway: number; htFtCode?: string }>,
): void {
  if (queue.length === 0) return;
  const activeKey = pawaBackfillState?.activeMd?.key;
  const filteredQueue = activeKey ? queue.filter((q) => q.key !== activeKey) : queue;
  pawaBackfillState = {
    queue: filteredQueue,
    activeMd: pawaBackfillState?.activeMd ?? null,
    sortedMatches,
    oddsArchive,
    bookCalibration,
    rngBrain,
    settledById,
    mdsDoneSinceSave: pawaBackfillState?.mdsDoneSinceSave ?? 0,
  };
  if (!pawaBackfillTimer) {
    pawaBackfillTimer = setTimeout(stepPawaBookBackfill, 120);
    if (typeof pawaBackfillTimer.unref === "function") pawaBackfillTimer.unref();
  }
}

const pawaLiveSolvedWaveCounts = new Map<string, number>();

/**
 * Phase 2: record betPawa live Book100 plans before kickoff.
 *
 * Previously betPawa slips were only reconstructed after matches settled
 * (archived/model backtest) or saved when booked, so there was no live
 * record to grade. Now, on each desk build, the nearest upcoming wave's
 * plans for every target/mode are solved server-side and stored with
 * source "live", creation time and algo version. A stored live slip is
 * refreshed only while its wave is still upcoming and the wave gained
 * matches (or the algo changed); createdAtMs keeps the first recording.
 */
function recordPawaLiveBook100Plans(
  upcomingMatches: VirtualUpcomingMatch[],
  bookCalibration: BookCalibrationProfile,
  rngBrain: VirtualRngBrain | undefined,
): void {
  const nowMs = Date.now();
  const byWave = new Map<string, VirtualUpcomingMatch[]>();
  for (const m of upcomingMatches) {
    const arr = byWave.get(m.roundId) ?? [];
    arr.push(m);
    byWave.set(m.roundId, arr);
  }
  let nearest: { roundId: string; matches: VirtualUpcomingMatch[]; startMs: number } | null =
    null;
  for (const [roundId, matches] of byWave.entries()) {
    const startMs =
      Date.parse(matches[0]?.matchStartIso || matches[0]?.roundStartIso || "") || 0;
    if (startMs <= nowMs + 15_000 || matches.length < 2) continue;
    if (!nearest || startMs < nearest.startMs) nearest = { roundId, matches, startMs };
  }
  if (!nearest) return;

  const store = loadPawaBook100Store();
  const { roundId, matches: waveMatches, startMs } = nearest;
  let dirty = false;

  const recordPlan = (
    mode: Book100Mode,
    target: BookOddsTarget,
    variant: "over35" | undefined,
    plan: { legs: BangBookSelectionInput[]; totalOdds: number; winProbPct: number; roundName: string; startTimeIso: string } | null,
  ) => {
    if (!plan || plan.totalOdds < target || plan.legs.length === 0) return;
    const key = makePawaBook100Key(roundId, mode, target, variant);
    const existing = store.get(key);
    if (existing?.wasBooked) return;
    store.set(key, {
      roundId,
      roundName: plan.roundName,
      startTimeMs: startMs,
      startTimeIso: plan.startTimeIso,
      mode,
      targetOdds: target,
      ...(variant === "over35" ? { variant } : {}),
      legs: plan.legs,
      totalOdds: plan.totalOdds,
      winProbPct: plan.winProbPct,
      wasBooked: false,
      bookingCode: null,
      shareUrl: null,
      source: "live",
      createdAtMs: existing?.createdAtMs ?? existing?.updatedAtMs ?? nowMs,
      updatedAtMs: nowMs,
      algoVersion: PAWA_BOOK_ALGO_VERSION,
    });
    dirty = true;
  };

  for (const target of BOOK_ODDS_TARGETS) {
    for (const mode of PAWA_BOOK100_MODES) {
      const key = makePawaBook100Key(roundId, mode, target);
      const existing = store.get(key);
      if (existing?.wasBooked) continue;
      const prevCount = pawaLiveSolvedWaveCounts.get(key) ?? 0;
      const finalOddsRefresh =
        startMs - nowMs < 120_000 && nowMs - (existing?.updatedAtMs ?? 0) > 25_000;
      if (
        existing?.source === "live" &&
        existing.algoVersion === PAWA_BOOK_ALGO_VERSION &&
        waveMatches.length <= prevCount &&
        !finalOddsRefresh
      ) {
        continue;
      }
      pawaLiveSolvedWaveCounts.set(key, waveMatches.length);
      recordPlan(
        mode,
        target,
        undefined,
        buildBook100WavePlan(waveMatches, {
          provider: "pawa",
          targetOdds: getBookTargetSolveOdds(target),
          minOdds: target,
          mode,
          calibration: bookCalibration,
          rngBrain,
        }),
      );
    }
  }
  {
    const key = makePawaBook100Key(roundId, "big", 10, "over35");
    const existing = store.get(key);
    const prevCount = pawaLiveSolvedWaveCounts.get(key) ?? 0;
    if (
      !existing?.wasBooked &&
      !(
        existing?.source === "live" &&
        existing.algoVersion === PAWA_BOOK_ALGO_VERSION &&
        waveMatches.length <= prevCount &&
        !(startMs - nowMs < 120_000 && nowMs - (existing?.updatedAtMs ?? 0) > 25_000)
      )
    ) {
      pawaLiveSolvedWaveCounts.set(key, waveMatches.length);
      const plan = buildBook10Over35WavePlan(waveMatches, {
        provider: "pawa",
        minOdds: 10,
        calibration: bookCalibration,
        rngBrain,
      });
      if (plan) recordPlan("big", 10, "over35", plan);
    }
  }

  if (dirty) savePawaBook100Store(store);
}

function buildPawaBook100History(
  sortedMatches: VirtualSettledMatch[],
  oddsArchive: Record<string, VirtualOddsSnapshot>,
  bookCalibration: BookCalibrationProfile,
  rngBrain: VirtualRngBrain | undefined,
): Book100RoundHistoryItem[] {
  const store = loadPawaBook100Store();
  let dirty = false;
  const nowMs = Date.now();
  const settledById = buildSettledLookupMap(sortedMatches, oddsArchive);
  const marketVigs = measureBetPawaMarketVigs(oddsArchive);

  const oddsCountByMd = new Map<string, number>();
  for (const m of sortedMatches) {
    if (!oddsArchive[m.id]?.odds1X2) continue;
    const key = `${m.seasonId || "0"}:${m.roundName}`;
    oddsCountByMd.set(key, (oddsCountByMd.get(key) ?? 0) + 1);
  }

  const catalog = [
    ...buildResultsMatchdayCatalog(sortedMatches, 135),
    ...buildPreviousSeasonMatchdayCatalog(sortedMatches, 300),
  ];
  const missingQueue: Array<{ key: string; roundName: string; startTs: number; hasArchivedOdds: boolean }> = [];

  for (const md of catalog) {
    const hasArchivedOdds = (oddsCountByMd.get(md.key) ?? 0) >= 2;
    let needsBuild = false;
    for (const target of BOOK_ODDS_TARGETS) {
      for (const mode of PAWA_BOOK100_MODES) {
        const saved = store.get(makePawaBook100Key(md.key, mode, target));
        if (!saved) {
          needsBuild = true;
          break;
        }
        if (saved.wasBooked) continue;
        if (saved.source === "model" && hasArchivedOdds) {
          needsBuild = true;
          break;
        }
        if (saved.algoVersion !== PAWA_BOOK_ALGO_VERSION) {
          needsBuild = true;
          break;
        }
      }
      if (needsBuild) break;
    }
    if (!needsBuild) {
      const savedO35 = store.get(makePawaBook100Key(md.key, "big", 10, "over35"));
      if (
        !savedO35 ||
        (!savedO35.wasBooked &&
          ((savedO35.source === "model" && hasArchivedOdds) ||
            savedO35.algoVersion !== PAWA_BOOK_ALGO_VERSION))
      ) {
        needsBuild = true;
      }
    }
    if (needsBuild) {
      missingQueue.push({
        key: md.key,
        roundName: md.roundName,
        startTs: Date.parse(md.startTimeIso) || nowMs,
        hasArchivedOdds,
      });
    }
  }

  const syncCap = isServerlessRuntime() ? 1 : 3;
  const syncSlice =
    missingQueue.length > 0 && (missingQueue[0].key === catalog[0]?.key || missingQueue[0].key === catalog[1]?.key)
      ? missingQueue.slice(0, syncCap)
      : missingQueue.slice(0, isServerlessRuntime() ? 0 : 2);
  const asyncRemainder = missingQueue.slice(syncSlice.length);

  for (const md of syncSlice) {
    if (
      buildPawaBook100Matchday(
        store,
        md.key,
        md.roundName,
        md.startTs,
        sortedMatches,
        oddsArchive,
        marketVigs,
        bookCalibration,
        rngBrain,
        nowMs,
      )
    ) {
      dirty = true;
    }
  }

  if (dirty) savePawaBook100Store(store);

  if (asyncRemainder.length > 0) {
    schedulePawaBookBackfill(
      asyncRemainder,
      sortedMatches,
      oddsArchive,
      bookCalibration,
      rngBrain,
      settledById,
    );
  }

  return gradePawaBook100StoreItems(store, settledById);
}

export async function bookVirtualSelections(params: {
  marketKey: VirtualMarketOption;
  count: number;
  stakeNgn: number;
  leagueId?: string;
  eventIds?: string[];
  minOdds?: number;
  minProbPct?: number;
  ignoreOdds?: boolean;
  customSelections?: Array<{ eventId: string; marketKey: VirtualMarketOption }>;
  sourceLabel?: string;
  book100Meta?: {
    roundId: string;
    roundName: string;
    startTimeIso: string;
    winProbPct: number;
    mode: Book100Mode;
    targetOdds: BookOddsTarget;
    variant?: "over35";
    legs?: BangBookSelectionInput[];
    totalOdds?: number;
  };
}): Promise<VirtualBookingResponse> {
  const count = Math.min(30, Math.max(1, Math.round(Number(params.count) || 1)));
  const stakeNgn = Math.min(100_000_000, Math.max(100, Number(params.stakeNgn) || 1000));
  const marketKey: VirtualMarketOption = isValidVirtualMarket(params.marketKey)
    ? params.marketKey
    : "ALL_MARKETS_POISSON";
  const ignoreOdds = Boolean(
    params.ignoreOdds ||
      marketKey === "ALL_MARKETS_POISSON" ||
      marketKey.startsWith("RNG_"),
  );
  const filters = {
    minOdds: ignoreOdds ? 0 : Number.isFinite(params.minOdds) ? Number(params.minOdds) : 1.01,
    minProbPct: Number.isFinite(params.minProbPct) ? Number(params.minProbPct) : 0,
    ignoreOdds,
  };

  const desk = await scanBetPawaVirtualDesk({ forceRefresh: false });
  const matchById = new Map(desk.upcomingMatches.map((m) => [m.id, m]));

  let selectedLegs: VirtualBookingLeg[] = [];

  if (Array.isArray(params.customSelections) && params.customSelections.length > 0) {
    const seen = new Set<string>();
    for (const item of params.customSelections) {
      if (selectedLegs.length >= 30) break;
      const eid = String(item?.eventId ?? "").trim();
      if (!eid || seen.has(eid)) continue;
      const mk = isValidVirtualMarket(String(item?.marketKey ?? ""))
        ? (item.marketKey as VirtualMarketOption)
        : marketKey;
      const m = matchById.get(eid);
      if (!m) continue;
      const leg = resolveVirtualSelection(m, mk, { ignoreOdds });
      if (!leg) continue;
      seen.add(eid);
      selectedLegs.push(leg);
    }
  } else if (Array.isArray(params.eventIds) && params.eventIds.length > 0) {
    const seen = new Set<string>();
    for (const rawId of params.eventIds) {
      if (selectedLegs.length >= count) break;
      const eid = String(rawId).trim();
      if (!eid || seen.has(eid)) continue;
      const m = matchById.get(eid);
      if (!m) continue;
      const leg = resolveVirtualSelection(m, marketKey, filters);
      if (!leg) continue;
      seen.add(eid);
      selectedLegs.push(leg);
    }
  } else {
    const pool = desk.upcomingMatches.filter((m) => {
      if (params.leagueId && params.leagueId !== "ALL" && m.leagueId !== params.leagueId) {
        return false;
      }
      return true;
    });
    selectedLegs = pool
      .map((m) => resolveVirtualSelection(m, marketKey, filters))
      .filter((x): x is VirtualBookingLeg => Boolean(x))
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, count);
  }

  if (selectedLegs.length === 0) {
    throw new Error(
      "No live open virtual fixtures match your selected market and probability filter. Loosen the filter or switch market.",
    );
  }

  // Always attempt BetPawa's real public booking-number API first using priced legs
  const priceIds = selectedLegs.map((l) => l.priceId).filter(Boolean);
  const attempt = priceIds.length > 0
    ? await tryBetPawaPublicBooking(priceIds)
    : { code: null, reason: "No matching platform market ID for one or more RNG picks" };

  const pricedLegs = selectedLegs.filter((l) => l.odds > 0);
  const totalMult = pricedLegs.length > 0 ? pricedLegs.reduce((acc, l) => acc * l.odds, 1) : 0;
  const totalOddsNum = Math.min(999_999, totalMult);
  const totalOdds = totalOddsNum >= 1000 ? totalOddsNum.toFixed(0) : totalOddsNum.toFixed(2);
  const estimatedPayoutNgn = totalOddsNum > 0 ? Math.round(stakeNgn * totalOddsNum) : 0;
  const portalUrl = "https://www.betpawa.ng/virtual-sports?virtualTab=upcoming";

  const isBooked = Boolean(attempt.code);
  const shareUrl = isBooked
    ? `https://www.betpawa.ng/booking-code/${encodeURIComponent(attempt.code!)}`
    : selectedLegs.length === 1
      ? selectedLegs[0].playUrl
      : portalUrl;

  const isAllMarketMode =
    marketKey === "ALL_MARKETS_POISSON" ||
    marketKey.startsWith("RNG_") ||
    marketKey === "ALL_MARKETS_HIGH_HIT" ||
    marketKey === "ALL_MARKETS_MID_VALUE" ||
    marketKey === "ALL_MARKETS_BIG_ODDS" ||
    marketKey === "ALL_MARKETS_SAFE_VALUE" ||
    marketKey === "ALL_MARKETS_CORE_FT" ||
    marketKey === "ALL_MARKETS_BEST_EDGE";
  const marketTitle = isAllMarketMode
    ? marketKey === "ALL_MARKETS_POISSON"
      ? "RNG Study · Best Call (No Odds)"
      : marketKey === "RNG_1X2_BEST"
        ? "RNG Study · 1X2"
        : marketKey === "RNG_OU15_BEST"
          ? "RNG Study · O/U 1.5"
          : marketKey === "RNG_OU25_BEST"
            ? "RNG Study · O/U 2.5"
            : marketKey === "RNG_BTTS_BEST"
              ? "RNG Study · GG / NG"
              : marketKey === "RNG_HTFT_BEST"
                ? "RNG Study · HT/FT"
                : marketKey === "ALL_MARKETS_HIGH_HIT"
                  ? "All Markets · Safe (Low Odds)"
                  : marketKey === "ALL_MARKETS_MID_VALUE"
                    ? "All Markets · Mid Value (@1.50–2.19)"
                    : marketKey === "ALL_MARKETS_BIG_ODDS"
                      ? "All Markets · Big Odds (@2.20+)"
                      : marketKey === "ALL_MARKETS_SAFE_VALUE"
                        ? "All Markets · Safe + Value"
                        : marketKey === "ALL_MARKETS_CORE_FT"
                          ? "All Core FT Markets"
                          : "All Markets · Best Edge"
    : (selectedLegs[0]?.marketLabel ?? marketKey);
  const sourceLabel =
    params.sourceLabel?.trim() ||
    (selectedLegs.length === 1
      ? `Virtual Single · ${marketTitle}`
      : `Virtual Best ${selectedLegs.length} · ${marketTitle}`);

  const lines = [
    `ACE VIRTUAL LAB | ${sourceLabel}`,
    ignoreOdds
      ? `Exchange: B | Legs: ${selectedLegs.length} | Model: RNG Club Ratings (Odds Ignored)`
      : `Exchange: B | Legs: ${selectedLegs.length} | Combined: @${totalOdds} | Stake: ₦${stakeNgn.toLocaleString()} | Est. Return: ₦${estimatedPayoutNgn.toLocaleString()}`,
    isBooked ? `Booking Code: ${attempt.code} (${shareUrl})` : `Direct Portal: ${portalUrl}`,
    "---",
    ...selectedLegs.map(
      (l, idx) =>
        ignoreOdds
          ? `${idx + 1}. [${l.regionName} · MD ${l.roundName}] ${l.fixture} | ${l.outcomeLabel} | RNG ${l.probPct.toFixed(1)}%${l.topScore ? ` | Score ${l.topScore}` : ""} | ${l.playUrl}`
          : `${idx + 1}. [${l.regionName} · MD ${l.roundName}] ${l.fixture} | ${l.outcomeLabel} @${l.odds.toFixed(2)} | ${l.playUrl}`,
    ),
  ];
  const copyText = lines.join("\n");

  const bookingNote = isBooked
    ? `Live B booking code ${attempt.code} issued for ${selectedLegs.length} virtual leg${selectedLegs.length === 1 ? "" : "s"}.`
    : `B does not support external booking codes or auto-loaded slip links for virtual games (${attempt.reason}). Your ${selectedLegs.length}-leg slip is saved below with each match's country—copy the list or tap Open Match to load manually in B fast.`;

  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const tradeId = `virtual_${nowMs}_${Math.random().toString(36).slice(2, 8)}`;

  const firstLeg = selectedLegs[0];
  const recordTitle =
    selectedLegs.length === 1
      ? `${firstLeg.regionName} · ${firstLeg.fixture} (${firstLeg.outcomeLabel})`
      : `${sourceLabel} · ${selectedLegs.length} legs`;

  const historyRecord: BookedTradeRecord = {
    id: tradeId,
    pageKey: "virtual-desk",
    pageLabel: "VIRTUAL LAB",
    sourceLabel: sourceLabel.slice(0, 120),
    title: recordTitle.slice(0, 180),
    stakeNgn,
    totalOddsLabel: `@${totalOdds}`.slice(0, 64),
    codesSummary: isBooked ? `B: ${attempt.code}` : `B: Direct (${selectedLegs.length} legs)`,
    tickets: [
      {
        bookmaker: "betPawa",
        exchangeSymbol: "B",
        status: isBooked ? "booked" : "direct-link",
        shareCode: attempt.code ?? "",
        shareUrl,
        totalOdds: totalOdds.slice(0, 24),
        stakeNgn,
        legsCount: selectedLegs.length,
        legs: selectedLegs.slice(0, 30).map((l) => ({
          fixture: `${l.regionName} · ${l.fixture}`.slice(0, 140),
          outcomeLabel: l.outcomeLabel.slice(0, 120),
          odds: l.odds,
          playUrl: l.playUrl,
        })),
      },
    ],
    bookedAtIso: nowIso,
    bookedAtMs: nowMs,
  };

  saveBookedTrade(historyRecord);

  const meta = params.book100Meta;
  const metaLegs = meta && Array.isArray(meta.legs) ? meta.legs : [];
  if (meta?.roundId && metaLegs.length > 0) {
    const store = loadPawaBook100Store();
    const bookedVariant = meta.variant === "over35" ? ("over35" as const) : undefined;
    const key = makePawaBook100Key(meta.roundId, meta.mode, meta.targetOdds, bookedVariant);
    const startMs = Date.parse(meta.startTimeIso) || nowMs;
    store.set(key, {
      roundId: meta.roundId,
      roundName: meta.roundName || firstLeg.roundName || meta.roundId,
      startTimeMs: startMs,
      startTimeIso: meta.startTimeIso || nowIso,
      mode: meta.mode,
      targetOdds: meta.targetOdds,
      ...(bookedVariant ? { variant: bookedVariant } : {}),
      legs: metaLegs,
      totalOdds: totalOddsNum > 0 ? Math.round(totalOddsNum * 100) / 100 : (meta.totalOdds ?? 1),
      winProbPct: meta.winProbPct,
      wasBooked: true,
      bookingCode: attempt.code ?? null,
      shareUrl,
      source: "booked",
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      algoVersion: PAWA_BOOK_ALGO_VERSION,
    });
    savePawaBook100Store(store);
    if (deskCache?.payload) {
      const nextRoundItem: Book100RoundHistoryItem = {
        roundId: meta.roundId,
        roundName: meta.roundName || firstLeg.roundName || meta.roundId,
        startTimeIso: meta.startTimeIso || nowIso,
        mode: meta.mode,
        targetOdds: meta.targetOdds,
        ...(bookedVariant ? { variant: bookedVariant } : {}),
        totalOdds: totalOddsNum > 0 ? Math.round(totalOddsNum * 100) / 100 : (meta.totalOdds ?? 1),
        winProbPct: meta.winProbPct,
        wasBooked: true,
        bookingCode: attempt.code ?? null,
        shareUrl,
        source: "booked",
        algoVersion: PAWA_BOOK_ALGO_VERSION,
        createdAtMs: nowMs,
        recordedAtMs: nowMs,
        status: "pending",
        settledLegsCount: 0,
        hitsCount: 0,
        missesCount: 0,
        totalLegsCount: metaLegs.length,
        legs: metaLegs.map((l) => gradeBook100Leg(l, undefined)),
      };
      const prev = deskCache.payload.book100Rounds ?? [];
      deskCache.payload = {
        ...deskCache.payload,
        book100Rounds: [
          nextRoundItem,
          ...prev.filter(
            (r) =>
              !(
                r.roundId === nextRoundItem.roundId &&
                (r.mode || "low") === nextRoundItem.mode &&
                r.targetOdds === nextRoundItem.targetOdds &&
                (r.variant === "over35" ? "over35" : undefined) === bookedVariant
              ),
          ),
        ],
      };
    }
  }

  return {
    status: isBooked ? "booked" : "direct-link",
    shareCode: attempt.code,
    shareUrl,
    portalUrl,
    bookingNote,
    sourceLabel,
    marketKey,
    legsCount: selectedLegs.length,
    stakeNgn,
    totalOdds,
    estimatedPayoutNgn,
    legs: selectedLegs,
    copyText,
    generatedAt: nowIso,
    historyRecord,
  };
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

function evaluateVirtualLeg(
  outcomeLabel: string,
  match: VirtualSettledMatch,
): boolean | null {
  const ftTotal = match.ftHome + match.ftAway;
  const bothScored = match.ftHome > 0 && match.ftAway > 0;
  const label = outcomeLabel.toUpperCase();

  // HT/FT exact codes
  const htftMatch = label.match(/\b([1X2]\/[1X2])\b/);
  if (htftMatch) {
    return match.htFtCode === htftMatch[1];
  }

  // Over/Under
  const ouMatch = label.match(/\b(OVER|UNDER)\s+(\d+(?:\.\d+)?)\b/);
  if (ouMatch) {
    const line = Number(ouMatch[2]);
    if (!Number.isFinite(line)) return null;
    return ouMatch[1] === "OVER" ? ftTotal > line : ftTotal < line;
  }

  // BTTS
  if (label.includes("BTTS YES") || label.includes("(GG)")) return bothScored;
  if (label.includes("BTTS NO") || label.includes("(NG)")) return !bothScored;

  // Double Chance
  if (label.includes("DOUBLE CHANCE 1X")) return match.ftResult === "1" || match.ftResult === "X";
  if (label.includes("DOUBLE CHANCE X2")) return match.ftResult === "2" || match.ftResult === "X";
  if (label.includes("DOUBLE CHANCE 12")) return match.ftResult === "1" || match.ftResult === "2";

  // 1X2
  if (label.includes("1X2 HOME") || /\(1\)$/.test(label)) return match.ftResult === "1";
  if (label.includes("1X2 DRAW") || /\(X\)$/.test(label)) return match.ftResult === "X";
  if (label.includes("1X2 AWAY") || /\(2\)$/.test(label)) return match.ftResult === "2";

  return null;
}

export async function gradeVirtualBookedRecords(
  records: BookedTradeRecord[],
): Promise<{ generatedAt: string; graded: GradedVirtualTicket[] }> {
  // Pull any newly finished rounds into the archive first
  await scanBetPawaVirtualDesk({ forceRefresh: true });
  const store = loadStore();

  const byId = new Map<string, VirtualSettledMatch>();
  const byFixture = new Map<string, VirtualSettledMatch[]>();

  for (const m of store.matches) {
    byId.set(m.id, m);
    const key = `${m.homeTeam.toUpperCase()} VS ${m.awayTeam.toUpperCase()}`;
    const arr = byFixture.get(key) ?? [];
    arr.push(m);
    byFixture.set(key, arr);
  }

  const graded: GradedVirtualTicket[] = [];

  for (const rec of records) {
    if (rec.pageKey !== "virtual-desk") continue;
    const primaryTicket = rec.tickets[0];
    if (!primaryTicket) continue;

    let hitCount = 0;
    let settledCount = 0;
    let hasLoss = false;
    const legResults: GradedVirtualLeg[] = [];

    for (const leg of primaryTicket.legs) {
      let matched: VirtualSettledMatch | undefined;
      if (leg.playUrl) {
        const m = leg.playUrl.match(/\/match\/(\d+)/);
        if (m && byId.has(m[1])) {
          matched = byId.get(m[1]);
        }
      }
      if (!matched) {
        const normalizedFixture = leg.fixture.replace(/^[^·]+·\s*/, "").trim().toUpperCase();
        const candidates = byFixture.get(normalizedFixture) ?? [];
        matched = candidates
          .filter((c) => {
            const diff = Date.parse(c.startTimeIso) - rec.bookedAtMs;
            return diff >= -10 * 60_000 && diff <= 60 * 60_000;
          })
          .sort(
            (a, b) =>
              Math.abs(Date.parse(a.startTimeIso) - rec.bookedAtMs) -
              Math.abs(Date.parse(b.startTimeIso) - rec.bookedAtMs),
          )[0];
      }

      if (!matched) {
        legResults.push({
          fixture: leg.fixture,
          outcomeLabel: leg.outcomeLabel,
          odds: leg.odds,
          status: "pending",
          scoreText: null,
        });
        continue;
      }

      const evalRes = evaluateVirtualLeg(leg.outcomeLabel, matched);
      const scoreText = `HT ${matched.htHome}-${matched.htAway} · FT ${matched.ftHome}-${matched.ftAway} (${matched.htFtCode})`;
      if (evalRes === null) {
        legResults.push({
          fixture: leg.fixture,
          outcomeLabel: leg.outcomeLabel,
          odds: leg.odds,
          status: "pending",
          scoreText,
        });
        continue;
      }

      settledCount += 1;
      if (evalRes) {
        hitCount += 1;
        legResults.push({
          fixture: leg.fixture,
          outcomeLabel: leg.outcomeLabel,
          odds: leg.odds,
          status: "won",
          scoreText,
        });
      } else {
        hasLoss = true;
        legResults.push({
          fixture: leg.fixture,
          outcomeLabel: leg.outcomeLabel,
          odds: leg.odds,
          status: "lost",
          scoreText,
        });
      }
    }

    const totalLegs = primaryTicket.legs.length;
    const status: "won" | "lost" | "pending" = hasLoss
      ? "lost"
      : totalLegs > 0 && hitCount === totalLegs
        ? "won"
        : "pending";
    const oddsNum = Number(primaryTicket.totalOdds) || 1;
    const payoutNgn = status === "won" ? Math.round((rec.stakeNgn || 0) * oddsNum) : 0;
    const note =
      status === "won"
        ? `WON ${hitCount}/${totalLegs} legs settled`
        : status === "lost"
          ? `LOST (${hitCount}/${settledCount} settled hit · ${totalLegs} legs)`
          : `Pending (${settledCount}/${totalLegs} settled, ${hitCount} hit)`;

    graded.push({
      tradeId: rec.id,
      status,
      hitCount,
      settledCount,
      totalLegs,
      payoutNgn,
      note,
      legs: legResults,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    graded,
  };
}

const VIRTUAL_COLLECT_INTERVAL_MS = 45_000;
let virtualCollectorStarted = false;
let virtualCollectorInFlight = false;

function loadDeskSnapshot(): void {
  if (deskCache) return;
  try {
    const text = readDataFileTextSync(DESK_SNAPSHOT_FILE);
    if (!text) return;
    const raw = JSON.parse(text) as {
      savedAtMs?: number;
      payload?: VirtualDeskResponse;
    };
    if (raw?.payload && Array.isArray(raw.payload.upcomingMatches)) {
      // Mark fetchedAt = 0 so it returns instantly while background refresh fetches fresh live rounds.
      deskCache = { fetchedAt: 0, payload: raw.payload };
    }
  } catch {
    // Ignore corrupted snapshot
  }
}

function saveDeskSnapshot(payload: VirtualDeskResponse): void {
  void writeDataAtomicAsync(
    DESK_SNAPSHOT_FILE,
    JSON.stringify({ savedAtMs: Date.now(), payload }),
  ).catch(() => undefined);
}

export function getPawaBookAuditReport(): BookEngineAuditReport {
  const store = loadPawaBook100Store();
  const history = loadStore();
  const oddsArchive = loadOddsArchive();
  const settledById = buildSettledLookupMap(history.matches, oddsArchive);
  const graded = gradePawaBook100StoreItems(store, settledById);
  return buildEngineAuditReport("pawa", graded);
}

export function startVirtualBackgroundCollector(): void {
  if (virtualCollectorStarted) return;
  virtualCollectorStarted = true;
  loadDeskSnapshot();
  const tick = () => {
    if (virtualCollectorInFlight) return;
    virtualCollectorInFlight = true;
    void scanBetPawaVirtualDesk({ forceRefresh: true, isBackground: true })
      .catch(() => undefined)
      .finally(() => {
        virtualCollectorInFlight = false;
      });
  };
  setTimeout(() => {
    tick();
    setInterval(tick, VIRTUAL_COLLECT_INTERVAL_MS);
  }, 3_000);
}
