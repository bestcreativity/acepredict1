import type {
  VirtualPreMatchPattern,
  VirtualUpcomingMatch,
} from "./virtual-api";
import type {
  SpvLeagueStat,
  SpvLiveMatch,
  SpvSettledMatch,
  SpvTrainingSummary,
} from "./spv-api";

export interface Spv1MatchLinkMeta {
  categoryName: string;
  tournamentName: string;
  matchUrl: string;
}

export interface Spv1DeskResponse {
  fetchedAt: string;
  cached: boolean;
  hubUrl: string;
  rateLimited: boolean;
  training: SpvTrainingSummary;
  leagues: SpvLeagueStat[];
  upcomingMatches: VirtualUpcomingMatch[];
  liveMatches: SpvLiveMatch[];
  settledMatches: SpvSettledMatch[];
  preMatchPatterns: VirtualPreMatchPattern[];
  matchLinks: Record<string, Spv1MatchLinkMeta>;
}

export async function fetchSpv1DeskClient(forceRefresh = false): Promise<Spv1DeskResponse> {
  const qs = forceRefresh ? "?refresh=1" : "";
  const res = await fetch(`/api/spv-lab-1${qs}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `SPV LAB-1 request failed (${res.status})`);
  }
  return (await res.json()) as Spv1DeskResponse;
}
