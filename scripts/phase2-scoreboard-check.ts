/**
 * Phase 2 scoreboard checks (2026-12-31).
 *
 * Run with: bun scripts/phase2-scoreboard-check.ts
 *
 * Guards the honesty rules of the live scoreboard: live vs backtest split
 * (including slips recorded after kickoff), fully-graded-only metrics, and
 * ROI / Brier / log-loss arithmetic.
 */
import type { Book100RoundHistoryItem } from "../src/lib/bang-book100.ts";
import {
  buildBook100Scoreboard,
  isLiveBook100Slip,
} from "../src/lib/book100-scoreboard.ts";

function assert(cond: boolean, label: string): void {
  if (!cond) throw new Error(`FAIL: ${label}`);
  console.log(`ok - ${label}`);
}

const startMs = Date.parse("2026-12-31T12:00:00.000Z");

function slip(
  partial: Partial<Book100RoundHistoryItem>,
): Book100RoundHistoryItem {
  return {
    roundId: "r1",
    roundName: "01",
    startTimeIso: new Date(startMs).toISOString(),
    mode: "low",
    targetOdds: 2,
    totalOdds: 2.0,
    winProbPct: 50,
    wasBooked: false,
    source: "live",
    algoVersion: 19,
    createdAtMs: startMs - 60_000,
    recordedAtMs: startMs - 60_000,
    status: "won",
    settledLegsCount: 2,
    hitsCount: 2,
    missesCount: 0,
    totalLegsCount: 2,
    legs: [],
    ...partial,
  };
}

const rounds: Book100RoundHistoryItem[] = [
  // Live, fully graded win at odds 2, predicted 50%.
  slip({}),
  // Live, fully graded loss at odds 2, predicted 50%.
  slip({ status: "lost", hitsCount: 1, missesCount: 1 }),
  // Live but not fully graded (one leg pending): must not count in metrics.
  slip({ status: "lost", settledLegsCount: 1, hitsCount: 0, missesCount: 1 }),
  // Recorded after kickoff: backtest, even though source says live.
  slip({ recordedAtMs: startMs + 60_000, createdAtMs: startMs + 60_000 }),
  // Model reconstruction: backtest.
  slip({ source: "model", recordedAtMs: startMs + 3_600_000 }),
  // Live odds-10 win, predicted 10%.
  slip({
    targetOdds: 10,
    totalOdds: 10,
    winProbPct: 10,
    mode: "big",
    algoVersion: 19,
  }),
];

assert(isLiveBook100Slip(rounds[0]), "pre-kickoff live slip counts as live");
assert(!isLiveBook100Slip(rounds[3]), "recorded after kickoff is not live");
assert(!isLiveBook100Slip(rounds[4]), "model reconstruction is not live");

const sb = buildBook100Scoreboard("bang", rounds, { currentAlgoVersion: 19 });
assert(sb.coverage.liveSlips === 4, `live count (${sb.coverage.liveSlips})`);
assert(sb.coverage.backtestSlips === 2, `backtest count (${sb.coverage.backtestSlips})`);
assert(
  sb.live.overall.fullyGraded === 3,
  `fully graded only (${sb.live.overall.fullyGraded})`,
);
assert(sb.live.overall.wins === 2, "live wins counted");
// ROI: +1 (odds2 win) -1 (loss) +9 (odds10 win) = +9 over 3 slips = +300%.
assert(sb.live.overall.roiPct === 300, `flat-stake ROI (${sb.live.overall.roiPct}%)`);
// Predicted mean: (50 + 50 + 10) / 3 = 36.67%.
assert(
  sb.live.overall.predictedWinPct === 36.67,
  `predicted mean (${sb.live.overall.predictedWinPct}%)`,
);
assert(
  sb.live.overall.actualWinPct === 66.67,
  `actual win rate (${sb.live.overall.actualWinPct}%)`,
);
const target2 = sb.live.byTarget.find((r) => r.key === "target-2");
assert(
  target2?.fullyGraded === 2 && target2.actualWinPct === 50 && target2.roiPct === 0,
  "by-target row math",
);
const algo19 = sb.live.byAlgo.find((r) => r.key === "algo-19");
assert(algo19?.fullyGraded === 3, "by-algo row math");
assert(
  sb.live.overall.brier !== null && sb.live.overall.logLoss !== null,
  "brier and log loss present",
);

console.log("Phase 2 scoreboard checks passed.");
