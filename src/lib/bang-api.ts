import type {
  VirtualPreMatchPattern,
  VirtualUpcomingMatch,
} from "./virtual-api";
import type { SpvLeagueStat, SpvSettledMatch } from "./spv-api";

export interface BangTrainingSummary {
  settledMatchesCount: number;
  trackedSnapshotsCount: number;
  leaguesCount: number;
  avgGoals: number;
  htSharePct: number;
  over25Pct: number;
  bttsPct: number;
}

export interface BangLabResponse {
  fetchedAt: string;
  cached: boolean;
  hubUrl: string;
  training: BangTrainingSummary;
  leagues: SpvLeagueStat[];
  upcomingMatches: VirtualUpcomingMatch[];
  allUpcomingCount: number;
  settledMatches: SpvSettledMatch[];
  preMatchPatterns: VirtualPreMatchPattern[];
}

export async function fetchBangLabClient(
  forceRefresh = false,
): Promise<BangLabResponse> {
  const qs = forceRefresh ? "?refresh=1" : "";
  const res = await fetch(`/api/bang-lab${qs}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || "Could not load BANG LAB.");
  }
  return (await res.json()) as BangLabResponse;
}
