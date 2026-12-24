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

export interface CategoryMarketStats {
  category: "Win & GG" | "Win & Over" | "HT/FT" | "Correct Score";
  settled: number;
  wins: number;
  hitRatePct: number;
  expectedRatePct: number;
  simulatedRoiPct: number;
  weightMultiplier: number;
}

export interface YesterdayMatchProof {
  id: string;
  fixture: string;
  leagueName: string;
  leagueTier: "elite" | "continental" | "domestic" | "global";
  predictedPick: string;
  predictedCategory: "Win & GG" | "Win & Over" | "HT/FT" | "Correct Score";
  predictedScore: string;
  actualScore: string;
  htScore: string | null;
  hit: boolean;
  projectedTotal: number;
  actualTotal: number;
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

export interface YesterdayCalibrationSummary {
  yesterdayDate: string;
  twoDaysAgoDate: string;
  settledMatches: number;
  yesterdayOnlyMatches: number;
  bestPickEvaluated: number;
  bestPickHits: number;
  bestPickHitRatePct: number;
  simulatedYesterdayRoiPct: number;
  avgProjectedGoals: number;
  avgActualGoals: number;
  goalDriftPct: number;
  homeMarginDrift: number;
  htGoalSharePct: number;
  bttsActualPct: number;
  bttsExpectedPct: number;
  categoryStats: Record<"Win & GG" | "Win & Over" | "HT/FT" | "Correct Score", CategoryMarketStats>;
  lossLessons?: YesterdayLossLessons | null;
  recentProof: YesterdayMatchProof[];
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
  focusedMarkets?: FocusedMarkets;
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
  result: string;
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

export interface PropAngle {
  market: string;
  call: string;
  probabilityPct: number;
  reasoning: string;
}

export interface GroundingCitation {
  title: string;
  uri: string;
}

export interface TacticalDossier {
  eventId: string;
  generatedAt: string;
  primaryMarket: string;
  primarySelection: string;
  exactScorePrimary: string;
  exactScoreSecondary: string;
  halfTimeFullTime: string;
  confidenceScore: number;
  convictionTier: "High Conviction" | "Value Edge" | "Tactical Lean" | "High Variance";
  tacticalEdge: string;
  keyDrivers: string[];
  marketMispricing: string;
  invalidationTrigger: string;
  propAngles: PropAngle[];
  citations: GroundingCitation[];
}

export interface DailyMatchesResponse {
  date: string;
  fetchedAt: string;
  count: number;
  matches: DailyMatch[];
  yesterdayCalibration?: YesterdayCalibrationSummary | null;
}

export interface SlipEntry {
  matchId: string;
  homeName: string;
  awayName: string;
  leagueName: string;
  kickoffIso: string;
  market: string;
  selection: string;
  exactScore: string;
  odds: string;
  confidence: number;
  units: string;
  note: string;
}

async function parseJsonResponse(res: Response, fallbackMsg: string): Promise<any> {
  const raw = await res.text();
  let body: any = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    throw new Error(
      res.ok
        ? "Match service is still starting up. Please retry in a moment."
        : `${fallbackMsg} (HTTP ${res.status})`,
    );
  }

  if (!res.ok) {
    throw new Error(body?.error || `${fallbackMsg} (${res.status})`);
  }
  if (!body || typeof body !== "object") {
    throw new Error(fallbackMsg);
  }
  return body;
}

export async function fetchDailyMatchesApi(
  dateStr: string,
  forceRefresh = false,
): Promise<DailyMatchesResponse> {
  const params = new URLSearchParams({ date: dateStr });
  if (forceRefresh) params.set("refresh", "1");

  const res = await fetch(`/api/matches?${params.toString()}`);
  const body = await parseJsonResponse(res, "Failed to load matches");
  if (!Array.isArray(body.matches)) {
    throw new Error("Invalid daily matches payload received from server.");
  }
  return body as DailyMatchesResponse;
}

export async function fetchMatchSummaryApi(
  eventId: string,
  homeId: string,
  awayId: string,
): Promise<MatchSummaryDetails> {
  const params = new URLSearchParams();
  if (homeId) params.set("homeId", homeId);
  if (awayId) params.set("awayId", awayId);

  const res = await fetch(
    `/api/matches/${encodeURIComponent(eventId)}/summary?${params.toString()}`,
  );
  const body = await parseJsonResponse(res, "Failed to load match summary");
  return {
    eventId: String(body.eventId ?? eventId),
    homeLastFive: Array.isArray(body.homeLastFive) ? body.homeLastFive : [],
    awayLastFive: Array.isArray(body.awayLastFive) ? body.awayLastFive : [],
    standings: Array.isArray(body.standings) ? body.standings : [],
    leaders: Array.isArray(body.leaders) ? body.leaders : [],
    news: Array.isArray(body.news) ? body.news : [],
    oddsMovement: body.oddsMovement ?? null,
    calibratedModel: body.calibratedModel ?? undefined,
  };
}

export async function analyzeMatchApi(
  eventId: string,
  dateStr: string,
  forceRefresh = false,
): Promise<{ summary: MatchSummaryDetails; dossier: TacticalDossier }> {
  const res = await fetch(`/api/matches/${encodeURIComponent(eventId)}/analyze`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date: dateStr, forceRefresh }),
  });
  const body = await parseJsonResponse(res, "Analysis failed");
  const rawSummary = body.summary ?? {};
  const rawDossier = body.dossier ?? {};
  return {
    summary: {
      eventId: String(rawSummary.eventId ?? eventId),
      homeLastFive: Array.isArray(rawSummary.homeLastFive) ? rawSummary.homeLastFive : [],
      awayLastFive: Array.isArray(rawSummary.awayLastFive) ? rawSummary.awayLastFive : [],
      standings: Array.isArray(rawSummary.standings) ? rawSummary.standings : [],
      leaders: Array.isArray(rawSummary.leaders) ? rawSummary.leaders : [],
      news: Array.isArray(rawSummary.news) ? rawSummary.news : [],
      oddsMovement: rawSummary.oddsMovement ?? null,
      calibratedModel: rawSummary.calibratedModel ?? undefined,
    },
    dossier: {
      ...rawDossier,
      keyDrivers: Array.isArray(rawDossier.keyDrivers) ? rawDossier.keyDrivers : [],
      propAngles: Array.isArray(rawDossier.propAngles) ? rawDossier.propAngles : [],
      citations: Array.isArray(rawDossier.citations) ? rawDossier.citations : [],
    } as TacticalDossier,
  };
}

const SLIP_STORAGE_KEY = "ace:precision-slip-v1";

export function loadStoredSlip(): SlipEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SLIP_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as SlipEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveStoredSlip(entries: SlipEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SLIP_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    /* ignore storage quota errors */
  }
}
