export type BjaSport = "esoccer" | "ebasketball";

export interface BjaOddsSnapshot {
  oneXTwo?: { home: number; draw: number; away: number } | null;
  doubleChance?: { dc1X: number; dcX2: number; dc12: number } | null;
  btts?: { yes: number; no: number } | null;
  dnb?: { home: number; away: number } | null;
  moneyline?: { home: number; away: number } | null;
  totals?: { line: number; over: number; under: number } | null;
  handicap?: { line: number; home: number; away: number } | null;
}

export interface BjaLiveMatch {
  id: string;
  sport: BjaSport;
  sportLabel: string;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  homeTag: string;
  awayTag: string;
  startTimeIso: string;
  period: string;
  elapsedMinute: number;
  score: string;
  homeScore: number;
  awayScore: number;
  htHomeScore: number | null;
  htAwayScore: number | null;
  odds: BjaOddsSnapshot;
  openMarketsCount: number;
  matchUrl: string;
  topSignal: {
    market: string;
    pick: string;
    odds: number;
    winProbPct: number;
    lossProbPct: number;
    basis: string;
  } | null;
}

export interface BjaSettledMatch {
  id: string;
  sport: BjaSport;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  homeTag: string;
  awayTag: string;
  startTimeIso: string;
  capturedAtIso: string;
  homeScore: number;
  awayScore: number;
  htHomeScore: number | null;
  htAwayScore: number | null;
  totalPoints: number;
  result: "1" | "X" | "2";
  btts: boolean;
  isComeback: boolean;
  finalConfirmed: boolean;
}

export interface BjaPlayerStat {
  tag: string;
  sport: BjaSport;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  winPct: number;
  avgFor: number;
  avgAgainst: number;
  avgTotal: number;
  bttsPct: number | null;
  over25Pct: number | null;
}

export interface BjaLabResponse {
  fetchedAtIso: string;
  cached: boolean;
  stale: boolean;
  hubUrl: string;
  cadenceMinutes: {
    esoccer: number;
    ebasketball: number;
  };
  nextRoundIso: {
    esoccer: string | null;
    ebasketball: string | null;
    overall: string | null;
  };
  counts: {
    totalLive: number;
    esoccerLive: number;
    ebasketballLive: number;
    withOpenOdds: number;
    settledTotal: number;
    trackedSnapshots: number;
  };
  liveMatches: BjaLiveMatch[];
  topSignals: BjaLiveMatch[];
  playerStats: BjaPlayerStat[];
  recentSettled: BjaSettledMatch[];
}

export async function fetchBjaLabClient(
  forceRefresh = false,
): Promise<BjaLabResponse> {
  const qs = forceRefresh ? "?refresh=1" : "";
  const res = await fetch(`/api/bja-lab${qs}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || "Could not load BJA LAB.");
  }
  return (await res.json()) as BjaLabResponse;
}
