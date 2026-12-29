import type {
  FullOddsTwinPick,
  TttMethodId,
  VirtualPreMatchPattern,
  VirtualUpcomingMatch,
} from "@/lib/virtual-api";

export interface SpvSettledMatch {
  eventId: string;
  leagueId: string;
  leagueName: string;
  regionName: string;
  homeTeam: string;
  awayTeam: string;
  roundId?: string;
  roundName?: string;
  estimateStartTime: number;
  capturedAtIso: string;
  htHome: number;
  htAway: number;
  ftHome: number;
  ftAway: number;
  htResult: "1" | "X" | "2";
  ftResult: "1" | "X" | "2";
  htFtCode: string;
  isComeback: boolean;
  totalGoals: number;
  over25: boolean;
  btts: boolean;
  preOdds1X2?: { home: number; draw: number; away: number } | null;
  preOddsDc?: { dc1X: number; dcX2: number; dc12: number } | null;
  preOddsO15?: { over: number; under: number } | null;
  preOddsOu25?: { over: number; under: number } | null;
  preOddsO35?: { over: number; under: number } | null;
  preOddsBtts?: { yes: number; no: number } | null;
  poissonModel?: import("./virtual-api").VirtualPoissonModel;
  preMatchTraits?: import("./virtual-api").VirtualPreMatchTraits;
  fullOddsBest100?: FullOddsTwinPick | null;
  tttPicks?: Partial<Record<TttMethodId, FullOddsTwinPick>> | null;
}

export interface SpvLiveMatch {
  eventId: string;
  leagueId: string;
  leagueName: string;
  regionName: string;
  homeTeam: string;
  awayTeam: string;
  matchStatus: string;
  playedSeconds: string;
  score: string;
  htScore: string;
  ftHome: number;
  ftAway: number;
  htHome: number;
  htAway: number;
  estimateStartTime: number;
}

export interface SpvLeagueStat {
  leagueId: string;
  regionName: string;
  leagueName: string;
  upcomingCount: number;
  liveCount: number;
  settledCount: number;
  avgGoals: number;
  htSharePct: number;
  over25Pct: number;
  bttsPct: number;
  comebackPct: number;
}

export interface SpvKironGameLink {
  id: string;
  name: string;
  region: string;
  url: string;
  status: "launcher-auth-required";
}

export interface SpvTrainingSummary {
  settledMatches: number;
  liveTracking: number;
  upcomingCount: number;
  historyBlendPct: number;
  avgGoalsPerGame: number;
  homeBoost: number;
  htGoalSharePct: number;
  over25Pct: number;
  bttsPct: number;
  comebackPct: number;
  mode: "market-implied-bootstrap" | "blended" | "full-history";
  lastCollectedAt: string | null;
  note: string;
}

export interface SpvComboLeg {
  eventId: string;
  regionName: string;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  kickoffIso: string;
  market: string;
  selection: string;
  odds: number;
  winPct: number;
  lossPct: number;
  marketId: string;
  outcomeId: string;
  specifier: string;
}

export interface SpvComboTicket {
  targetOdds: number;
  totalOdds: number;
  fairOdds: number;
  combinedWinPct: number;
  combinedLossPct: number;
  legCount: number;
  legs: SpvComboLeg[];
  note: string;
}

export interface SpvDeskResponse {
  fetchedAt: string;
  cached: boolean;
  kironGames: SpvKironGameLink[];
  training: SpvTrainingSummary;
  leagues: SpvLeagueStat[];
  upcomingMatches: VirtualUpcomingMatch[];
  liveMatches: SpvLiveMatch[];
  settledMatches: SpvSettledMatch[];
  preMatchPatterns: VirtualPreMatchPattern[];
  combo5Odds: SpvComboTicket | null;
}

export interface SpvBookResponse {
  ok: boolean;
  shareCode: string;
  shareUrl: string;
  bookedAt: string;
  totalOdds: number;
  fairOdds: number;
  combinedWinPct: number;
  combinedLossPct: number;
  legs: Array<{
    eventId: string;
    fixture: string;
    regionName: string;
    market: string;
    selection: string;
    odds: number;
    winPct: number;
    lossPct: number;
  }>;
  unmatched: Array<{ eventId: string; reason: string }>;
}

export async function fetchSpvDeskClient(refresh = false): Promise<SpvDeskResponse> {
  const res = await fetch(`/api/spv-lab${refresh ? "?refresh=1" : ""}`);
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || `Failed to load SPV LAB (HTTP ${res.status})`);
  }
  return (await res.json()) as SpvDeskResponse;
}

export async function bookSpv5OddsClient(targetOdds = 5.0): Promise<SpvBookResponse> {
  const res = await fetch("/api/spv-lab/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ targetOdds }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || `Failed to create SPV share code (HTTP ${res.status})`);
  }
  return (await res.json()) as SpvBookResponse;
}
