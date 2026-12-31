import {
  BOOK_ODDS_TARGETS,
  type Book100RoundHistoryItem,
} from "./bang-book100";

/**
 * Phase 2 live scoreboard (2026-12-31).
 *
 * Honest predicted-vs-actual accounting for Book100 slips:
 * - "Live" means the slip was recorded before kickoff (source live/booked
 *   and recordedAtMs earlier than the round start when timestamps exist).
 *   Archived/model reconstructions are reported separately as backtest and
 *   never mixed into the live record.
 * - Metrics use fully graded slips only (every leg settled). Counting a
 *   slip as lost from one known miss while requiring every leg to prove a
 *   win would understate the win rate whenever settled data is trimmed.
 * - ROI is flat-stake: win returns totalOdds-1, loss returns -1.
 */

export interface Book100ScoreboardRow {
  key: string;
  label: string;
  slips: number;
  fullyGraded: number;
  pending: number;
  wins: number;
  /** Wins / fully graded, percent. Null when nothing is fully graded. */
  actualWinPct: number | null;
  /** Mean displayed win probability over fully graded slips, percent. */
  predictedWinPct: number | null;
  /** Mean break-even probability (100 / totalOdds), percent. */
  breakEvenPct: number | null;
  /** Flat-stake ROI over fully graded slips, percent. */
  roiPct: number | null;
  /** Mean Brier score over fully graded slips (lower is better). */
  brier: number | null;
  /** Mean log loss over fully graded slips (lower is better). */
  logLoss: number | null;
  avgLegs: number | null;
}

export interface Book100ScoreboardSection {
  overall: Book100ScoreboardRow;
  byTarget: Book100ScoreboardRow[];
  byMode: Book100ScoreboardRow[];
  byAlgo: Book100ScoreboardRow[];
}

export interface Book100Scoreboard {
  provider: "pawa" | "bang";
  generatedAt: string;
  currentAlgoVersion: number | null;
  coverage: {
    totalSlips: number;
    liveSlips: number;
    backtestSlips: number;
    fullyGraded: number;
    pending: number;
    fullyGradedPct: number;
  };
  live: Book100ScoreboardSection;
  backtest: Book100ScoreboardSection;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function isFullyGraded(r: Book100RoundHistoryItem): boolean {
  return (
    r.totalLegsCount > 0 &&
    r.settledLegsCount >= r.totalLegsCount &&
    (r.status === "won" || r.status === "lost")
  );
}

export function isLiveBook100Slip(r: Book100RoundHistoryItem): boolean {
  if (r.source !== "live" && r.source !== "booked") return false;
  const startMs = Date.parse(r.startTimeIso) || 0;
  const recordedMs = r.recordedAtMs ?? r.createdAtMs ?? 0;
  // When both timestamps are known, a slip recorded at/after kickoff is not
  // a live prediction, whatever its source label says.
  if (startMs > 0 && recordedMs > 0 && recordedMs >= startMs) return false;
  return true;
}

function summarize(
  key: string,
  label: string,
  slips: Book100RoundHistoryItem[],
): Book100ScoreboardRow {
  const graded = slips.filter(isFullyGraded);
  const wins = graded.filter((r) => r.status === "won").length;
  const n = graded.length;
  if (n === 0) {
    return {
      key,
      label,
      slips: slips.length,
      fullyGraded: 0,
      pending: slips.length,
      wins: 0,
      actualWinPct: null,
      predictedWinPct: null,
      breakEvenPct: null,
      roiPct: null,
      brier: null,
      logLoss: null,
      avgLegs: null,
    };
  }
  let predictedSum = 0;
  let breakEvenSum = 0;
  let roiSum = 0;
  let brierSum = 0;
  let logLossSum = 0;
  let legsSum = 0;
  for (const r of graded) {
    const p = Math.min(0.999, Math.max(0.001, (r.winProbPct || 0) / 100));
    const y = r.status === "won" ? 1 : 0;
    predictedSum += p * 100;
    breakEvenSum += r.totalOdds > 1 ? 100 / r.totalOdds : 0;
    roiSum += y === 1 ? r.totalOdds - 1 : -1;
    brierSum += (p - y) ** 2;
    logLossSum += -(y === 1 ? Math.log(p) : Math.log(1 - p));
    legsSum += r.totalLegsCount;
  }
  return {
    key,
    label,
    slips: slips.length,
    fullyGraded: n,
    pending: slips.length - n,
    wins,
    actualWinPct: round2((wins / n) * 100),
    predictedWinPct: round2(predictedSum / n),
    breakEvenPct: round2(breakEvenSum / n),
    roiPct: round2((roiSum / n) * 100),
    brier: Math.round((brierSum / n) * 10000) / 10000,
    logLoss: Math.round((logLossSum / n) * 10000) / 10000,
    avgLegs: round2(legsSum / n),
  };
}

function section(slips: Book100RoundHistoryItem[]): Book100ScoreboardSection {
  const byTarget = BOOK_ODDS_TARGETS.map((target) =>
    summarize(
      `target-${target}`,
      `Odds ${target}`,
      slips.filter((r) => (r.targetOdds ?? 100) === target && r.variant !== "over35"),
    ),
  );
  const over35 = slips.filter((r) => r.variant === "over35");
  if (over35.length > 0) {
    byTarget.push(summarize("target-10-over35", "Odds 10 (Over 3.5)", over35));
  }
  const byMode = (["low", "big"] as const).map((mode) =>
    summarize(`mode-${mode}`, mode === "low" ? "Low mode" : "Big mode", slips.filter((r) => r.mode === mode)),
  );
  const algoKeys = [...new Set(slips.map((r) => r.algoVersion ?? 0))].sort((a, b) => b - a);
  const byAlgo = algoKeys.map((v) =>
    summarize(
      `algo-${v}`,
      v > 0 ? `Algo v${v}` : "Algo unknown",
      slips.filter((r) => (r.algoVersion ?? 0) === v),
    ),
  );
  return {
    overall: summarize("overall", "All targets", slips),
    byTarget,
    byMode,
    byAlgo,
  };
}

export function buildBook100Scoreboard(
  provider: "pawa" | "bang",
  rounds: Book100RoundHistoryItem[],
  opts?: { currentAlgoVersion?: number },
): Book100Scoreboard {
  // Book 1.5 was removed 2026-12-31; legacy slips are excluded entirely.
  const active = rounds.filter((r) => (r.targetOdds as number) !== 1.5);
  const live = active.filter(isLiveBook100Slip);
  const backtest = active.filter((r) => !isLiveBook100Slip(r));
  const fullyGraded = active.filter(isFullyGraded).length;
  return {
    provider,
    generatedAt: new Date().toISOString(),
    currentAlgoVersion: opts?.currentAlgoVersion ?? null,
    coverage: {
      totalSlips: active.length,
      liveSlips: live.length,
      backtestSlips: backtest.length,
      fullyGraded,
      pending: active.length - fullyGraded,
      fullyGradedPct: active.length > 0 ? round2((fullyGraded / active.length) * 100) : 0,
    },
    live: section(live),
    backtest: section(backtest),
  };
}
