export type BetgramDayFilter = "highlights" | "today" | "tomorrow";

export interface BetgramLeagueInfo {
  slug: string;
  name: string;
  country: string;
  matchCount: number;
}

export interface BetgramModelEdge {
  market: string;
  label: string;
  odds: number;
  modelProbPct: number;
  lossPct: number;
  fairOdds: number;
  marketProbPct: number | null;
  edgePct: number | null;
  evPct: number;
}

export interface BetgramMatchModel {
  trained: boolean;
  leagueCode: string | null;
  matchedHomeName: string | null;
  matchedAwayName: string | null;
  homeMatches: number;
  awayMatches: number;
  h2hMatches: number;
  lambdaHome: number;
  lambdaAway: number;
  pHome: number;
  pDraw: number;
  pAway: number;
  p1X: number;
  p12: number;
  pX2: number;
  pOver25: number;
  pUnder25: number;
  pOver35: number;
  pUnder15: number;
  pGG: number;
  pNG: number;
  pHt1: number;
  pHtX: number;
  pHt2: number;
  pHtO05: number;
  pHtFt11: number;
  pHtFt22: number;
  pComeback: number;
  topScore: string;
  bestEdge: BetgramModelEdge | null;
  topSafePick: BetgramModelEdge | null;
}

export interface BetgramPatternSummary {
  id: string;
  label: string;
  baseRatePct: number;
  topBucketPct: number;
  liftPct: number;
  strength: "strong" | "moderate" | "weak";
  topTrait: string;
}

export interface BetgramTrainingReport {
  totalMatches: number;
  trainMatches: number;
  testMatches: number;
  leaguesLoaded: number;
  seasons: string[];
  trainedAt: string;
  combinedLogLoss: number;
  ll1x2: number;
  llO25: number;
  llO15: number;
  llGG: number;
  llHtFt: number;
  o25BasePct: number;
  o25Top10Pct: number;
  o25Top10LiftPct: number;
  htFt11BasePct: number;
  htFt11Top10Pct: number;
  comebackRatePct: number;
  avgGoalsPerGame: number;
  homeBoost: number;
  htGoalSharePct: number;
  patterns: BetgramPatternSummary[];
}

export interface BetgramComboLeg {
  matchId: string;
  eventUrl: string;
  country: string;
  league: string;
  dayLabel: string;
  kickoffTime: string;
  kickoffIso: string | null;
  homeTeam: string;
  awayTeam: string;
  market: string;
  selection: string;
  odds: number;
  modelProbPct: number;
  lossPct: number;
  edgePct: number | null;
  evPct: number;
  homeMatches: number;
  awayMatches: number;
}

export interface BetgramComboTicket {
  targetOdds: number;
  totalOdds: number;
  fairOdds: number;
  combinedWinPct: number;
  combinedLossPct: number;
  expectedValuePct: number;
  legCount: number;
  legs: BetgramComboLeg[];
  note: string;
}

export interface BetgramBookedLeg {
  homeTeam: string;
  awayTeam: string;
  league: string;
  country: string;
  market: string;
  selection: string;
  betgramOdds: number;
  bookedOdds: number;
  modelProbPct: number;
  lossPct: number;
  eventId: string;
  sportyMarketDesc: string;
  sportyOutcomeDesc: string;
}

export interface BetgramBook5OddsResponse {
  ok: boolean;
  shareCode: string;
  shareUrl: string;
  bookedAt: string;
  targetOdds: number;
  totalOdds: number;
  betgramTotalOdds: number;
  fairOdds: number;
  combinedWinPct: number;
  combinedLossPct: number;
  expectedValuePct: number;
  bookedLegs: BetgramBookedLeg[];
  unmatchedLegs: Array<{ fixture: string; market: string; selection: string; reason: string }>;
  nativeBetgramNote: string;
}

export interface BetgramMatchSummary {
  id: string;
  eventUrl: string;
  league: string;
  country: string;
  dayLabel: string;
  kickoffTime: string;
  kickoffIso: string | null;
  startsUnix: number | null;
  homeTeam: string;
  awayTeam: string;
  homeCrest: string | null;
  awayCrest: string | null;
  marketsCount: number;
  odds1x2: { home: number | null; draw: number | null; away: number | null };
  oddsOu25: { over: number | null; under: number | null };
  oddsDc: { dc1x: number | null; dc12: number | null; dcX2: number | null };
  oddsGg: { gg: number | null; ng: number | null };
  oddsHt1x2: { home: number | null; draw: number | null; away: number | null };
  oddsHtOu05: { over: number | null; under: number | null };
  odds1up: { home: number | null; away: number | null };
  odds2up: { home: number | null; away: number | null };
  fairProbs: {
    homePct: number | null;
    drawPct: number | null;
    awayPct: number | null;
    over25Pct: number | null;
    under25Pct: number | null;
    ggPct: number | null;
    ngPct: number | null;
    margin1x2Pct: number | null;
    marginOu25Pct: number | null;
  };
  topPick: {
    market: string;
    label: string;
    odds: number;
    winPct: number;
    lossPct: number;
  } | null;
  model?: BetgramMatchModel;
}

export interface BetgramServiceStatus {
  siteReachable: boolean;
  httpStatus: number;
  checkedAt: string;
  virtualStatus: "live" | "coming-soon" | "unreachable";
  virtualNote: string;
  liveGames: string[];
  comingSoonGames: string[];
  totalLeaguesListed: number;
  totalListedFixtures: number;
}

export interface BetgramFeedResponse {
  sourceUrl: string;
  filter: {
    day: BetgramDayFilter;
    league: string | null;
  };
  fetchedAt: string;
  cached: boolean;
  status: BetgramServiceStatus;
  leagues: BetgramLeagueInfo[];
  matches: BetgramMatchSummary[];
  availableDays: Array<{ key: string; label: string }>;
  training: BetgramTrainingReport | null;
  combo5Odds: BetgramComboTicket | null;
}

export interface BetgramMarketOutcome {
  id: string;
  key: string;
  label: string;
  price: number;
  impliedPct: number;
  fairPct: number;
}

export interface BetgramMarketGroup {
  name: string;
  marginPct: number | null;
  outcomes: BetgramMarketOutcome[];
}

export interface BetgramEventDetail {
  id: string;
  eventUrl: string;
  title: string;
  league: string;
  country: string;
  fetchedAt: string;
  marketCount: number;
  markets: BetgramMarketGroup[];
}

export async function fetchBetgramFeedClient(params: {
  day?: BetgramDayFilter;
  league?: string | null;
  refresh?: boolean;
  targetOdds?: number;
}): Promise<BetgramFeedResponse> {
  const qs = new URLSearchParams();
  if (params.league) {
    qs.set("league", params.league);
  } else if (params.day && params.day !== "highlights") {
    qs.set("day", params.day);
  }
  if (params.refresh) qs.set("refresh", "1");
  if (params.targetOdds) qs.set("targetOdds", String(params.targetOdds));

  const query = qs.toString();
  const res = await fetch(`/api/betgram${query ? `?${query}` : ""}`);
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || `Failed to load feed (HTTP ${res.status})`);
  }
  return (await res.json()) as BetgramFeedResponse;
}

export async function fetchBetgramEventClient(
  eventId: string,
  refresh = false,
): Promise<BetgramEventDetail> {
  const res = await fetch(
    `/api/betgram/event/${encodeURIComponent(eventId)}${refresh ? "?refresh=1" : ""}`,
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || `Failed to load match markets (HTTP ${res.status})`);
  }
  return (await res.json()) as BetgramEventDetail;
}

export async function bookBetgram5OddsClient(params: {
  day?: BetgramDayFilter;
  league?: string | null;
  targetOdds?: number;
}): Promise<BetgramBook5OddsResponse> {
  const res = await fetch("/api/betgram/book-5odds", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      day: params.day ?? "highlights",
      league: params.league || "",
      targetOdds: params.targetOdds ?? 5.0,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || `Failed to book ~5.00x code (HTTP ${res.status})`);
  }
  return (await res.json()) as BetgramBook5OddsResponse;
}
