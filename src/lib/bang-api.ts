import type {
  VirtualPreMatchPattern,
  VirtualRngBrain,
  VirtualRoundSummary,
  VirtualUpcomingMatch,
} from "./virtual-api";
import type { SpvLeagueStat, SpvSettledMatch } from "./spv-api";
import type {
  Book100Mode,
  Book100RoundHistoryItem,
  BookCalibrationProfile,
  BookOddsTarget,
} from "./bang-book100";
import type { Book100Scoreboard } from "./book100-scoreboard";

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
  upcomingRounds?: VirtualRoundSummary[];
  allUpcomingCount: number;
  settledMatches: SpvSettledMatch[];
  preMatchPatterns: VirtualPreMatchPattern[];
  rngBrain?: VirtualRngBrain;
  bookCalibration?: BookCalibrationProfile;
  book100Rounds?: Book100RoundHistoryItem[];
  book100Scoreboard?: Book100Scoreboard;
}

export interface BangBookSelectionInput {
  matchId: string;
  marketId: string;
  outcomeId: string;
  specifiers?: string;
  label?: string;
  fixture?: string;
  leagueName?: string;
  odds?: number;
  roundId?: string;
  startTimeIso?: string;
}

export interface BangBookedLegSummary {
  matchId: string;
  fixture: string;
  leagueName: string;
  marketName: string;
  outcomeName: string;
  odds: number;
}

export interface BangBookResponse {
  bookingCode: string;
  shareUrl: string;
  bookedCount: number;
  skippedCount: number;
  skippedReasons: string[];
  totalOdds: number;
  bookedLegs: BangBookedLegSummary[];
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

export interface Book100BookingMeta {
  roundId: string;
  roundName: string;
  startTimeIso: string;
  winProbPct: number;
  mode?: Book100Mode;
  targetOdds?: BookOddsTarget;
  variant?: "over35";
}

export async function bookBangLabClient(
  legs: BangBookSelectionInput[],
  opts?: { minTotalOdds?: number; book100Meta?: Book100BookingMeta },
): Promise<BangBookResponse> {
  const minTotalOdds = opts?.minTotalOdds;
  const book100Meta = opts?.book100Meta;
  const res = await fetch("/api/bang-lab/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      legs,
      ...(typeof minTotalOdds === "number" && minTotalOdds > 1 ? { minTotalOdds } : {}),
      ...(book100Meta ? { book100Meta } : {}),
    }),
  });
  const body = (await res.json().catch(() => null)) as
    | (BangBookResponse & { error?: string })
    | { error?: string }
    | null;
  if (!res.ok || !body || !("bookingCode" in body)) {
    throw new Error(body?.error || "Could not create Bangbet booking code.");
  }
  if (
    typeof minTotalOdds === "number" &&
    minTotalOdds > 1 &&
    body.totalOdds < minTotalOdds
  ) {
    const minLabel =
      minTotalOdds % 1 === 0 ? `${minTotalOdds.toFixed(0)}.00` : minTotalOdds.toFixed(2);
    throw new Error(
      `Booked odds (${body.totalOdds.toFixed(2)}) landed below ${minLabel} minimum.`,
    );
  }
  return body;
}
