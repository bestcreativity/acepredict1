import fs from "node:fs";
import path from "node:path";
import {
  saveBookedTrade,
  type BookedTradeRecord,
} from "./booked-history-store.ts";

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
  Accept: "application/json",
};

const HISTORY_FILE = path.resolve(process.cwd(), "data", "virtual-history.json");
const ODDS_ARCHIVE_FILE = path.resolve(process.cwd(), "data", "virtual-odds-archive.json");
const MAX_STORED_ROUNDS = 120;
const MAX_ODDS_SNAPSHOTS = 3_500;
const INITIAL_FETCH_ROUNDS = 16;
const CACHE_TTL_MS = 20_000;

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

interface VirtualOddsSnapshot {
  id: string;
  capturedAtMs: number;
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
}

let memoryStore: VirtualHistoryStore | null = null;
let memoryOddsArchive: Record<string, VirtualOddsSnapshot> | null = null;
let deskCache: { fetchedAt: number; payload: VirtualDeskResponse } | null = null;
let scanInflight: Promise<VirtualDeskResponse> | null = null;

function loadOddsArchive(): Record<string, VirtualOddsSnapshot> {
  if (memoryOddsArchive) return memoryOddsArchive;
  try {
    if (fs.existsSync(ODDS_ARCHIVE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(ODDS_ARCHIVE_FILE, "utf8")) as Record<string, VirtualOddsSnapshot>;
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
  let added = 0;
  const nowMs = Date.now();
  for (const m of upcoming) {
    if (archive[m.id]) continue;
    const t15 = m.totals.find((t) => t.line === "1.5");
    const t25 = m.totals.find((t) => t.line === "2.5");
    const t35 = m.totals.find((t) => t.line === "3.5");
    archive[m.id] = {
      id: m.id,
      capturedAtMs: nowMs,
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
    };
    added += 1;
  }
  if (added > 0) {
    try {
      const entries = Object.entries(archive);
      if (entries.length > MAX_ODDS_SNAPSHOTS) {
        entries.sort((a, b) => b[1].capturedAtMs - a[1].capturedAtMs);
        memoryOddsArchive = Object.fromEntries(entries.slice(0, MAX_ODDS_SNAPSHOTS));
      }
      const dir = path.dirname(ODDS_ARCHIVE_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(ODDS_ARCHIVE_FILE, JSON.stringify(memoryOddsArchive));
    } catch {
      // Non-fatal in read-only env
    }
  }
  return memoryOddsArchive ?? archive;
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
    if (fs.existsSync(HISTORY_FILE)) {
      const raw = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8")) as Partial<VirtualHistoryStore>;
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
    const dir = path.dirname(HISTORY_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const maxMatches = 8_500;
    const trimmed: VirtualHistoryStore = {
      updatedAt: new Date().toISOString(),
      fetchedRoundIds: store.fetchedRoundIds.slice(-MAX_STORED_ROUNDS),
      matches: [...store.matches]
        .sort((a, b) => Date.parse(b.startTimeIso) - Date.parse(a.startTimeIso))
        .slice(0, maxMatches),
    };
    memoryStore = trimmed;
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(trimmed));
  } catch {
    // Non-fatal in read-only env
  }
}

async function fetchJson<T>(url: string, timeoutMs = 9_000): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: BETPAWA_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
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

  const findScore = (type: "HOME" | "AWAY", slug: string): number | null => {
    const entry = ppr.find((p: any) => String(p?.participant?.type ?? "").toUpperCase() === type);
    if (!entry) return null;
    const pr = (entry.periodResults ?? []).find(
      (r: any) => String(r?.period?.slug ?? "") === slug,
    );
    if (!pr || pr.result == null || pr.result === "") return null;
    const num = Number(pr.result);
    return Number.isFinite(num) && num >= 0 ? num : null;
  };

  const htHome = findScore("HOME", "FIRST_HALF");
  const htAway = findScore("AWAY", "FIRST_HALF");
  const ftHome = findScore("HOME", "FULL_TIME_EXCLUDING_OVERTIME");
  const ftAway = findScore("AWAY", "FULL_TIME_EXCLUDING_OVERTIME");

  if (htHome === null || htAway === null || ftHome === null || ftAway === null) {
    return null;
  }

  const shHome = findScore("HOME", "SECOND_HALF") ?? Math.max(0, ftHome - htHome);
  const shAway = findScore("AWAY", "SECOND_HALF") ?? Math.max(0, ftAway - htAway);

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
  const toFetch = rounds.filter((r) => !already.has(r.id)).slice(0, limitCount);
  if (toFetch.length === 0) return 0;

  const existingMatchIds = new Set(store.matches.map((m) => m.id));
  let addedMatches = 0;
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
      // Guard against saving incomplete in-play rounds (abnormally low goals or extreme U1.5)
      const roundGoals = roundMatches.reduce((s, m) => s + m.ftHome + m.ftAway, 0);
      const roundU15 = roundMatches.filter((m) => m.ftHome + m.ftAway <= 1).length;
      const isPartial =
        roundMatches.length >= 20 &&
        (roundGoals / roundMatches.length < 2.0 || roundU15 / roundMatches.length > 0.42);
      if (isPartial) {
        continue;
      }
      for (const parsed of roundMatches) {
        if (!existingMatchIds.has(parsed.id)) {
          existingMatchIds.add(parsed.id);
          store.matches.push(parsed);
          addedMatches += 1;
        }
      }
      if (roundMatches.length > 0 && !already.has(round.id)) {
        already.add(round.id);
        store.fetchedRoundIds.push(round.id);
      }
    }
  }

  persistStore(store);
  return addedMatches;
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

const POISSON_PRIOR_STRENGTH = 55;
const POISSON_VENUE_BLEND = 0.4;
const POISSON_LEAGUE_HA_BLEND = 0.55;
const POISSON_LEAGUE_HT_BLEND = 0.55;
const POISSON_H2H_WEIGHT = 0.35;
const POISSON_H2H_PRIOR = 10;
const DIXON_COLES_RHO = -0.04;

interface PoissonTeamRating {
  n: number;
  atk: number;
  def: number;
}

interface PoissonLeagueMeta {
  factor: number;
  homeBase: number;
  awayBase: number;
  htShare: number;
}

interface PoissonRatings {
  homeAvg: number;
  awayAvg: number;
  htShare: number;
  leagueFactor: Map<string, number>;
  leagueMeta: Map<string, PoissonLeagueMeta>;
  team: Map<string, PoissonTeamRating>;
  teamHome: Map<string, PoissonTeamRating>;
  teamAway: Map<string, PoissonTeamRating>;
  h2h: Map<string, { n: number; homeGoals: number; awayGoals: number }>;
}

function buildPoissonRatings(matches: VirtualSettledMatch[]): PoissonRatings {
  const n = Math.max(1, matches.length);
  const homeAvg = matches.reduce((s, m) => s + m.ftHome, 0) / n || 1.65;
  const awayAvg = matches.reduce((s, m) => s + m.ftAway, 0) / n || 1.35;
  const totalFt = matches.reduce((s, m) => s + m.ftHome + m.ftAway, 0);
  const totalHt = matches.reduce((s, m) => s + m.htHome + m.htAway, 0);
  const rawHtShare = totalFt > 0 ? totalHt / totalFt : 0.445;
  const htShare = Math.max(0.35, Math.min(0.55, rawHtShare));
  const totalAvg = (homeAvg + awayAvg) / 2 || 1.5;

  const lMap = new Map<string, { n: number; h: number; a: number; ht: number; ft: number }>();
  const tMap = new Map<string, { n: number; gf: number; ga: number }>();
  const thMap = new Map<string, { n: number; gf: number; ga: number }>();
  const taMap = new Map<string, { n: number; gf: number; ga: number }>();
  const h2h = new Map<string, { n: number; homeGoals: number; awayGoals: number }>();

  for (const m of matches) {
    const l = lMap.get(m.leagueId) ?? { n: 0, h: 0, a: 0, ht: 0, ft: 0 };
    l.n += 1;
    l.h += m.ftHome;
    l.a += m.ftAway;
    l.ht += m.htHome + m.htAway;
    l.ft += m.ftHome + m.ftAway;
    lMap.set(m.leagueId, l);

    const hk = `${m.leagueId}:${m.homeTeam.toUpperCase()}`;
    const ak = `${m.leagueId}:${m.awayTeam.toUpperCase()}`;
    const h = tMap.get(hk) ?? { n: 0, gf: 0, ga: 0 };
    h.n += 1; h.gf += m.ftHome; h.ga += m.ftAway; tMap.set(hk, h);
    const a = tMap.get(ak) ?? { n: 0, gf: 0, ga: 0 };
    a.n += 1; a.gf += m.ftAway; a.ga += m.ftHome; tMap.set(ak, a);

    const hh = thMap.get(hk) ?? { n: 0, gf: 0, ga: 0 };
    hh.n += 1; hh.gf += m.ftHome; hh.ga += m.ftAway; thMap.set(hk, hh);
    const aa = taMap.get(ak) ?? { n: 0, gf: 0, ga: 0 };
    aa.n += 1; aa.gf += m.ftAway; aa.ga += m.ftHome; taMap.set(ak, aa);

    const pk = `${hk}>${ak}`;
    const pv = h2h.get(pk) ?? { n: 0, homeGoals: 0, awayGoals: 0 };
    pv.n += 1;
    pv.homeGoals += m.ftHome;
    pv.awayGoals += m.ftAway;
    h2h.set(pk, pv);
  }

  const leagueFactor = new Map<string, number>();
  const leagueMeta = new Map<string, PoissonLeagueMeta>();
  for (const [lid, v] of lMap.entries()) {
    const vn = Math.max(1, v.n);
    const lgAvg = v.ft / vn / 2;
    const factor = Math.max(0.8, Math.min(1.25, lgAvg / totalAvg));
    leagueFactor.set(lid, factor);
    const lgHome = v.h / vn;
    const lgAway = v.a / vn;
    const lgHt = v.ft > 0 ? v.ht / v.ft : htShare;
    leagueMeta.set(lid, {
      factor,
      homeBase: lgHome * POISSON_LEAGUE_HA_BLEND + homeAvg * factor * (1 - POISSON_LEAGUE_HA_BLEND),
      awayBase: lgAway * POISSON_LEAGUE_HA_BLEND + awayAvg * factor * (1 - POISSON_LEAGUE_HA_BLEND),
      htShare: Math.max(0.35, Math.min(0.55, lgHt * POISSON_LEAGUE_HT_BLEND + htShare * (1 - POISSON_LEAGUE_HT_BLEND))),
    });
  }

  // Empirical Bayes shrinkage (prior = 55) over ALL historical matches equally (flat weights beat decay in walk-forward tests)
  const shrinkMap = (
    src: Map<string, { n: number; gf: number; ga: number }>,
    gfBaseline: number,
    gaBaseline: number,
    prior: number,
  ) => {
    const out = new Map<string, PoissonTeamRating>();
    for (const [k, v] of src.entries()) {
      const atkRaw = v.gf / Math.max(1, v.n) / Math.max(0.5, gfBaseline);
      const defRaw = v.ga / Math.max(1, v.n) / Math.max(0.5, gaBaseline);
      const w = v.n / (v.n + prior);
      out.set(k, {
        n: v.n,
        atk: Math.max(0.55, Math.min(1.75, atkRaw * w + (1 - w))),
        def: Math.max(0.55, Math.min(1.75, defRaw * w + (1 - w))),
      });
    }
    return out;
  };

  const team = shrinkMap(tMap, totalAvg, totalAvg, POISSON_PRIOR_STRENGTH);
  const teamHome = shrinkMap(thMap, homeAvg, awayAvg, POISSON_PRIOR_STRENGTH);
  const teamAway = shrinkMap(taMap, awayAvg, homeAvg, POISSON_PRIOR_STRENGTH);
  return { homeAvg, awayAvg, htShare, leagueFactor, leagueMeta, team, teamHome, teamAway, h2h };
}

function computeFixturePoisson(
  ratings: PoissonRatings,
  leagueId: string,
  homeTeam: string,
  awayTeam: string,
): VirtualPoissonModel {
  const lf = ratings.leagueFactor.get(leagueId) ?? 1;
  const lm = ratings.leagueMeta.get(leagueId);
  const baseHome = lm ? lm.homeBase : ratings.homeAvg * lf;
  const baseAway = lm ? lm.awayBase : ratings.awayAvg * lf;
  const htShare = lm ? lm.htShare : ratings.htShare || 0.445;

  const hk = `${leagueId}:${homeTeam.toUpperCase()}`;
  const ak = `${leagueId}:${awayTeam.toUpperCase()}`;
  const h = ratings.team.get(hk) ?? { n: 0, atk: 1, def: 1 };
  const a = ratings.team.get(ak) ?? { n: 0, atk: 1, def: 1 };
  const hH = ratings.teamHome.get(hk) ?? h;
  const aA = ratings.teamAway.get(ak) ?? a;

  const hAtk = h.atk * (1 - POISSON_VENUE_BLEND) + hH.atk * POISSON_VENUE_BLEND;
  const hDef = h.def * (1 - POISSON_VENUE_BLEND) + hH.def * POISSON_VENUE_BLEND;
  const aAtk = a.atk * (1 - POISSON_VENUE_BLEND) + aA.atk * POISSON_VENUE_BLEND;
  const aDef = a.def * (1 - POISSON_VENUE_BLEND) + aA.def * POISSON_VENUE_BLEND;

  let lambdaHome = baseHome * hAtk * aDef;
  let lambdaAway = baseAway * aAtk * hDef;

  // Head-to-head fixture-pair adjustment (improved ALL walk-forward metrics)
  const h2hRec = ratings.h2h.get(`${hk}>${ak}`);
  if (h2hRec && h2hRec.n > 0) {
    const hw = (h2hRec.n / (h2hRec.n + POISSON_H2H_PRIOR)) * POISSON_H2H_WEIGHT;
    lambdaHome = lambdaHome * (1 - hw) + (h2hRec.homeGoals / h2hRec.n) * hw;
    lambdaAway = lambdaAway * (1 - hw) + (h2hRec.awayGoals / h2hRec.n) * hw;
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

  // Dixon-Coles low-score correlation adjustment (rho = -0.04)
  let matSum = 0;
  const mat: number[][] = [];
  for (let i = 0; i < MAX_G; i++) {
    const row: number[] = [];
    for (let j = 0; j < MAX_G; j++) {
      let prob = ph[i] * pa[j];
      if (i === 0 && j === 0) prob *= 1 - lambdaHome * lambdaAway * DIXON_COLES_RHO;
      else if (i === 0 && j === 1) prob *= 1 + lambdaHome * DIXON_COLES_RHO;
      else if (i === 1 && j === 0) prob *= 1 + lambdaAway * DIXON_COLES_RHO;
      else if (i === 1 && j === 1) prob *= 1 - DIXON_COLES_RHO;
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

  // Independent 1H + 2H Poisson grid with league-specific tempo split
  const MAX_HALF = 6;
  const shShare = 1 - htShare;
  const ph1 = poisArr(lambdaHome * htShare, MAX_HALF);
  const pa1 = poisArr(lambdaAway * htShare, MAX_HALF);
  const ph2 = poisArr(lambdaHome * shShare, MAX_HALF);
  const pa2 = poisArr(lambdaAway * shShare, MAX_HALF);

  // Precompute 2H goal difference distribution d2 = h2 - a2
  const diff2 = new Array<number>(MAX_HALF * 2 - 1).fill(0);
  const offset = MAX_HALF - 1;
  for (let h2 = 0; h2 < MAX_HALF; h2++) {
    for (let a2 = 0; a2 < MAX_HALF; a2++) {
      diff2[h2 - a2 + offset] += ph2[h2] * pa2[a2];
    }
  }

  const htFtRaw: Record<HtFtCode, number> = {
    "1/1": 0, "1/X": 0, "1/2": 0,
    "X/1": 0, "X/X": 0, "X/2": 0,
    "2/1": 0, "2/X": 0, "2/2": 0,
  };
  for (let h1 = 0; h1 < MAX_HALF; h1++) {
    for (let a1 = 0; a1 < MAX_HALF; a1++) {
      const pHt = ph1[h1] * pa1[a1];
      const d1 = h1 - a1;
      const htRes: "1" | "X" | "2" = d1 > 0 ? "1" : d1 === 0 ? "X" : "2";
      for (let d2Idx = 0; d2Idx < diff2.length; d2Idx++) {
        const d2 = d2Idx - offset;
        const dFt = d1 + d2;
        const ftRes: "1" | "X" | "2" = dFt > 0 ? "1" : dFt === 0 ? "X" : "2";
        const code = `${htRes}/${ftRes}` as HtFtCode;
        htFtRaw[code] += pHt * diff2[d2Idx];
      }
    }
  }

  const htFtCodes: HtFtCode[] = ["1/1", "1/X", "1/2", "X/1", "X/X", "X/2", "2/1", "2/X", "2/2"];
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
    homeSample: h.n,
    awaySample: a.n,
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
      priorUsed: POISSON_PRIOR_STRENGTH,
      usesHomeAwaySplit: true,
    },
  };
}

function buildRngBrain(matches: VirtualSettledMatch[]): VirtualRngBrain {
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

  return {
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
    trainingReport: (() => {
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
            label: "League Home Boost",
            setting: `${Math.round(POISSON_LEAGUE_HA_BLEND * 100)}% league split`,
            status: "kept" as const,
            note: "Captures real league differences (1.12× to 1.51× home goal edge).",
          },
          {
            label: "League 1H / 2H Tempo",
            setting: `${Math.round(POISSON_LEAGUE_HT_BLEND * 100)}% league split`,
            status: "kept" as const,
            note: "Uses each league's real 1H goal share (39.8% to 46.4%) for HT/FT.",
          },
          {
            label: "Home / Away Venue Splits",
            setting: `prior ${POISSON_PRIOR_STRENGTH} · ${Math.round(POISSON_VENUE_BLEND * 100)}% venue`,
            status: "kept" as const,
            note: "Blends each club's overall strength with its home-only / away-only scoring.",
          },
          {
            label: "H2H Fixture Pairing",
            setting: `weight ${POISSON_H2H_WEIGHT} · prior ${POISSON_H2H_PRIOR}`,
            status: "kept" as const,
            note: "Improved every single unseen test metric (1X2, O2.5, O1.5, GG, HT/FT).",
          },
          {
            label: "Dixon-Coles Low Score",
            setting: `rho = ${DIXON_COLES_RHO}`,
            status: "kept" as const,
            note: "Calibrates 0-0, 1-0, 0-1, and 1-1 probabilities against pure Poisson.",
          },
          {
            label: "Recency Decay / Streaks",
            setting: "Tested & removed",
            status: "dropped" as const,
            note: "Hurts accuracy—clubs keep stable long-run rates with zero streak memory.",
          },
        ],
      };
    })(),
  };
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
    isO35: number;
    isO25: number;
    isDraw: number;
    isGG: number;
    isU15: number;
    is11: number;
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
      rows.push({
        isCb: m.htFtCode === "1/2" || m.htFtCode === "2/1" ? 1 : 0,
        isO35: m.ftHome + m.ftAway >= 4 ? 1 : 0,
        isO25: m.ftHome + m.ftAway >= 3 ? 1 : 0,
        isDraw: m.ftHome === m.ftAway ? 1 : 0,
        isGG: m.ftHome > 0 && m.ftAway > 0 ? 1 : 0,
        isU15: m.ftHome + m.ftAway <= 1 ? 1 : 0,
        is11: m.htFtCode === "1/1" ? 1 : 0,
        is22: m.htFtCode === "2/2" ? 1 : 0,
        f: {
          combTot,
          combDefLeak: (hGa + aGa) / 2,
          comb2H: (h.shG / h.n + a.shG / a.n) / 2,
          combO35: ((h.o35 / h.n + a.o35 / a.n) / 2) * 100,
          combO25: ((h.o25 / h.n + a.o25 / a.n) / 2) * 100,
          combGG: ((h.gg / h.n + a.gg / a.n) / 2) * 100,
          homeEdge: hGf - hGa - (aGf - aGa),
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
    key: "isCb" | "isO35" | "isO25" | "isDraw" | "isGG" | "isU15" | "is11" | "is22";
    buildSummary: (topLabel: string, base: number, top10: number, verdict: "strong" | "moderate" | "weak") => string;
  }> = [
    {
      id: "over25",
      label: "Over 2.5 (3+ Goals)",
      shortLabel: "Over 2.5",
      key: "isO25",
      buildSummary: (_t, b, t10) =>
        `Matches that hit Over 2.5 share weak defenses and higher 2nd-half scoring before kickoff (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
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
      id: "comeback",
      label: "Comeback (1/2 · 2/1)",
      shortLabel: "Comeback",
      key: "isCb",
      buildSummary: (_t, b, t10) =>
        `Comebacks happen most when both defenses leak goals, the away side stays dangerous, and 2nd halves stay open (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "draw",
      label: "Full-Time Draw (X)",
      shortLabel: "Draw (X)",
      key: "isDraw",
      buildSummary: (_t, b, t10) =>
        `Draws barely separate before kickoff—even top matches sit near the ${b.toFixed(1)}% baseline (${t10.toFixed(1)}% in Top 10%). Treat cautiously.`,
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
      id: "htft11",
      label: "HT/FT 1/1 (Home Lead/Win)",
      shortLabel: "HT/FT 1/1",
      key: "is11",
      buildSummary: (_t, b, t10) =>
        `Strong home goal superiority over a weaker visitor is the clearest trigger for 1/1 (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "htft22",
      label: "HT/FT 2/2 (Away Lead/Win)",
      shortLabel: "HT/FT 2/2",
      key: "is22",
      buildSummary: (_t, b, t10) =>
        `A clearly stronger away club visiting a weaker home defense drives 2/2 wins (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
    },
    {
      id: "under15",
      label: "Under 1.5 (0–1 Goals)",
      shortLabel: "Under 1.5",
      key: "isU15",
      buildSummary: (_t, b, t10) =>
        `Under 1.5 matches share tight defenses and low prior goal rates before kickoff (${b.toFixed(1)}% base → ${t10.toFixed(1)}% in Top 10%).`,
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
    };
  };

  return { patterns, attachTraits };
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
}): Promise<VirtualDeskResponse> {
  const forceRefresh = Boolean(options?.forceRefresh);
  const extraPastRounds = Math.min(18, Math.max(0, Number(options?.extraPastRounds) || 0));
  const now = Date.now();

  if (
    !forceRefresh &&
    extraPastRounds === 0 &&
    deskCache &&
    now - deskCache.fetchedAt < CACHE_TTL_MS
  ) {
    return deskCache.payload;
  }
  if (!forceRefresh && extraPastRounds === 0 && scanInflight) {
    return scanInflight;
  }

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
        if (Number.isFinite(endMs) && endMs <= now) {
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

    // Fetch newest unsettled rounds + initial/extra historical depth
    const fetchCount =
      extraPastRounds > 0
        ? extraPastRounds
        : store.fetchedRoundIds.length < INITIAL_FETCH_ROUNDS
          ? INITIAL_FETCH_ROUNDS
          : 4;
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

    const standings = activeSeason
      ? await fetchStandings(activeSeason.id)
      : new Map<string, VirtualStandingRow>();

    const analytics = buildAnalytics(store.matches, standings);
    analytics.historySummary.availablePastRounds = completedCandidates.length;

    // Inspect the next 4 live/upcoming rounds to grab the ones with open markets
    const openCandidates = allActualRounds
      .filter((r) => r.endMs >= now - 60_000)
      .slice(0, 4);

    const upcomingRoundSummaries: VirtualRoundSummary[] = [];
    const upcomingMatches: VirtualUpcomingMatch[] = [];
    let primaryRound: VirtualRoundSummary | null = null;

    const roundResponses = await Promise.all(
      openCandidates.map(async (r) => ({
        round: r,
        events: await fetchRoundEvents(r.id),
      })),
    );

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

    const poissonRatings = buildPoissonRatings(analytics.sortedMatches);
    for (const m of upcomingMatches) {
      m.poissonModel = computeFixturePoisson(poissonRatings, m.leagueId, m.homeTeam, m.awayTeam);
    }
    const { patterns: preMatchPatterns, attachTraits } = buildPreMatchPatterns(analytics.sortedMatches);
    for (const m of upcomingMatches) {
      m.preMatchTraits = attachTraits(m.leagueId, m.homeTeam, m.awayTeam);
    }

    upcomingMatches.sort((a, b) => b.comebackScore - a.comebackScore);
    const comebackRadar: VirtualUpcomingMatch[] = [];

    const oddsArchive = snapshotUpcomingOdds(upcomingMatches);
    const decisionAnalysis = buildDecisionAnalysis(
      analytics.sortedMatches,
      oddsArchive,
      upcomingMatches.length,
    );
    const over25HtFtStudy = buildOver25HtFtStudy(analytics.sortedMatches);
    const rngBrain = buildRngBrain(analytics.sortedMatches);

    const activeSeasonResolved =
      primaryRound
        ? actual.find((s) => s.id === primaryRound!.seasonId) ?? activeSeason
        : activeSeason;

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
      recentResults: analytics.sortedMatches.slice(0, 120),
    };

    deskCache = { fetchedAt: Date.now(), payload };
    return payload;
  };

  if (extraPastRounds > 0) {
    return run();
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
        signal: AbortSignal.timeout(7_000),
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
