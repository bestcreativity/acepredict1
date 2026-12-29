import {
  BOOK_STRATEGY_IDS,
  BOOK_STRATEGY_LABELS,
  formatBookTargetLabel,
  type Book100Mode,
  type Book100RoundLegResult,
  type BookCalibrationProfile,
  type BookOddsTarget,
  type BookStrategyId,
} from "./bang-book100.ts";
import type { PaperTradeRecord, PaperTraderProvider } from "./paper-autotrader";

export interface ShadowStrategyEntry {
  id: string;
  dedupeKey: string;
  provider: PaperTraderProvider;
  roundId: string;
  roundName: string;
  startTimeIso: string;
  strategy: BookStrategyId;
  targetOdds: BookOddsTarget;
  mode: Book100Mode;
  totalOdds: number;
  winProbPct: number;
  status: "open" | "won" | "lost";
  legs: Book100RoundLegResult[];
  settledAtIso?: string;
}

export interface StrategyLeaderboardRow {
  id: BookStrategyId;
  label: string;
  won: number;
  lost: number;
  open: number;
  decided: number;
  winRatePct: number;
  avgPredPct: number;
  calibGapPct: number;
  roiPct: number;
  last20HitPct: number | null;
  last20N: number;
}

export interface CalibrationAuditRow {
  key: string;
  label: string;
  targetOdds: BookOddsTarget;
  mode: Book100Mode;
  n: number;
  won: number;
  lost: number;
  avgPredPct: number;
  actualPct: number;
  gapPct: number;
  brier: number;
  verdict: "Calibrated" | "Overconfident" | "Underconfident" | "Low Sample";
}

export interface CalibrationAuditSummary {
  totalDecided: number;
  overallAvgPredPct: number;
  overallActualPct: number;
  overallGapPct: number;
  overallBrier: number;
  rows: CalibrationAuditRow[];
}

export interface LabTrapItem {
  kind: "market" | "league" | "odds_band";
  key: string;
  label: string;
  n: number;
  actualPct: number;
  impliedPct: number;
  residualPct: number;
  penalty: number;
}

export interface LabTuningProfile {
  provider: PaperTraderProvider;
  sampleMatches: number;
  traps: LabTrapItem[];
  penaltyMap: Record<string, number>;
  topStrategy: BookStrategyId | null;
  topStrategyHitPct: number | null;
}

export interface RegimeMetricItem {
  label: string;
  baselinePct: number;
  recentPct: number;
  deltaPct: number;
}

export interface RegimeDriftReport {
  status: "stable" | "elevated" | "shift";
  scorePct: number;
  recentSampleN: number;
  metrics: RegimeMetricItem[];
  tradeDriftPct: number | null;
  recentTradesN: number;
  summary: string;
  recommendedAction: string;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const MARKET_LABELS: Record<string, string> = {
  home: "1X2 Home",
  draw: "1X2 Draw",
  away: "1X2 Away",
  dc1X: "Double Chance 1X",
  dc12: "Double Chance 12",
  dcX2: "Double Chance X2",
  bttsYes: "BTTS Yes (GG)",
  bttsNo: "BTTS No (NG)",
  over15: "Over 1.5",
  under15: "Under 1.5",
  over25: "Over 2.5",
  under25: "Under 2.5",
  over35: "Over 3.5",
  under35: "Under 3.5",
  htFt: "HT/FT",
  extra: "Extra Market",
};

export function computeStrategyLeaderboard(
  entries: ShadowStrategyEntry[],
  provider: PaperTraderProvider,
): StrategyLeaderboardRow[] {
  const rows: StrategyLeaderboardRow[] = BOOK_STRATEGY_IDS.map((sid) => {
    const mine = entries.filter((e) => e.provider === provider && e.strategy === sid);
    const decidedList = mine.filter((e) => e.status === "won" || e.status === "lost");
    const won = decidedList.filter((e) => e.status === "won").length;
    const lost = decidedList.filter((e) => e.status === "lost").length;
    const open = mine.length - decidedList.length;
    const decided = decidedList.length;
    const winRatePct = decided > 0 ? round1((won / decided) * 100) : 0;
    const avgPredPct =
      decided > 0
        ? round1(decidedList.reduce((acc, e) => acc + (e.winProbPct || 0), 0) / decided)
        : 0;
    const profitUnits = decidedList.reduce(
      (acc, e) => acc + (e.status === "won" ? Math.max(0, e.totalOdds - 1) : -1),
      0,
    );
    const roiPct = decided > 0 ? round1((profitUnits / decided) * 100) : 0;
    const last20 = decidedList.slice(0, 20);
    const last20HitPct =
      last20.length > 0
        ? round1((last20.filter((e) => e.status === "won").length / last20.length) * 100)
        : null;

    return {
      id: sid,
      label: BOOK_STRATEGY_LABELS[sid],
      won,
      lost,
      open,
      decided,
      winRatePct,
      avgPredPct,
      calibGapPct: round1(winRatePct - avgPredPct),
      roiPct,
      last20HitPct,
      last20N: last20.length,
    };
  });

  return rows.sort((a, b) => {
    if (a.decided === 0 && b.decided === 0) return 0;
    if (a.decided === 0) return 1;
    if (b.decided === 0) return -1;
    if (Math.abs(b.roiPct - a.roiPct) > 0.5) return b.roiPct - a.roiPct;
    return b.winRatePct - a.winRatePct;
  });
}

export function computeCalibrationAudit(
  trades: PaperTradeRecord[],
  shadowEntries: ShadowStrategyEntry[],
  provider: PaperTraderProvider,
): CalibrationAuditSummary {
  // Use settled paper trades first; supplement with shadow entries only when user has fewer settled trades.
  const settledTrades = trades.filter(
    (t) => t.provider === provider && (t.status === "won" || t.status === "lost"),
  );
  const sourceItems =
    settledTrades.length >= 5
      ? settledTrades.map((t) => ({
          targetOdds: t.targetOdds,
          mode: t.mode,
          winProbPct: t.winProbPct,
          won: t.status === "won",
        }))
      : shadowEntries
          .filter((e) => e.provider === provider && (e.status === "won" || e.status === "lost"))
          .map((e) => ({
            targetOdds: e.targetOdds,
            mode: e.mode,
            winProbPct: e.winProbPct,
            won: e.status === "won",
          }));

  if (sourceItems.length === 0) {
    return {
      totalDecided: 0,
      overallAvgPredPct: 0,
      overallActualPct: 0,
      overallGapPct: 0,
      overallBrier: 0,
      rows: [],
    };
  }

  let totalPred = 0;
  let totalWon = 0;
  let totalBrier = 0;
  const groups = new Map<
    string,
    {
      targetOdds: BookOddsTarget;
      mode: Book100Mode;
      n: number;
      won: number;
      predSum: number;
      brierSum: number;
    }
  >();

  for (const item of sourceItems) {
    const p = Math.min(0.99, Math.max(0.005, (item.winProbPct || 0) / 100));
    const y = item.won ? 1 : 0;
    const brier = (p - y) * (p - y);
    totalPred += p * 100;
    totalWon += y;
    totalBrier += brier;

    const key = `${item.targetOdds}::${item.mode}`;
    const g = groups.get(key) ?? {
      targetOdds: item.targetOdds,
      mode: item.mode,
      n: 0,
      won: 0,
      predSum: 0,
      brierSum: 0,
    };
    g.n += 1;
    g.won += y;
    g.predSum += p * 100;
    g.brierSum += brier;
    groups.set(key, g);
  }

  const rows: CalibrationAuditRow[] = [...groups.entries()]
    .map(([key, g]) => {
      const avgPredPct = round1(g.predSum / g.n);
      const actualPct = round1((g.won / g.n) * 100);
      const gapPct = round1(actualPct - avgPredPct);
      const verdict: CalibrationAuditRow["verdict"] =
        g.n < 5
          ? "Low Sample"
          : gapPct < -7
            ? "Overconfident"
            : gapPct > 7
              ? "Underconfident"
              : "Calibrated";
      return {
        key,
        label: `Book ${formatBookTargetLabel(g.targetOdds)} · ${g.mode === "big" ? "Big Odd" : "Low Odd"}`,
        targetOdds: g.targetOdds,
        mode: g.mode,
        n: g.n,
        won: g.won,
        lost: g.n - g.won,
        avgPredPct,
        actualPct,
        gapPct,
        brier: round3(g.brierSum / g.n),
        verdict,
      };
    })
    .sort((a, b) => a.targetOdds - b.targetOdds || a.mode.localeCompare(b.mode));

  const n = sourceItems.length;
  const overallAvgPredPct = round1(totalPred / n);
  const overallActualPct = round1((totalWon / n) * 100);
  return {
    totalDecided: n,
    overallAvgPredPct,
    overallActualPct,
    overallGapPct: round1(overallActualPct - overallAvgPredPct),
    overallBrier: round3(totalBrier / n),
    rows,
  };
}

export function computeLabTuningProfile(
  provider: PaperTraderProvider,
  calibration: BookCalibrationProfile | undefined,
  shadowEntries: ShadowStrategyEntry[],
): LabTuningProfile {
  const traps: LabTrapItem[] = [];
  const penaltyMap: Record<string, number> = {};

  if (calibration) {
    for (const [mkt, stat] of Object.entries(calibration.byMarket ?? {})) {
      if (!stat || stat.n < 25) continue;
      if (stat.residual <= -0.04) {
        const penalty = -Math.min(0.28, Math.abs(stat.residual) * 1.9);
        const key = `mkt::${mkt}`;
        penaltyMap[key] = round3(penalty);
        traps.push({
          kind: "market",
          key,
          label: MARKET_LABELS[mkt] || mkt,
          n: stat.n,
          actualPct: round1(stat.actualPct),
          impliedPct: round1(stat.impliedPct),
          residualPct: round1(stat.residual * 100),
          penalty: round3(penalty),
        });
      }
    }

    for (const [league, stat] of Object.entries(calibration.byLeague ?? {})) {
      if (!stat || stat.n < 20) continue;
      if (stat.residual <= -0.045) {
        const penalty = -Math.min(0.2, Math.abs(stat.residual) * 1.5);
        const key = `lg::${league}`;
        penaltyMap[key] = round3(penalty);
        traps.push({
          kind: "league",
          key,
          label: league,
          n: stat.n,
          actualPct: round1(stat.actualPct),
          impliedPct: round1(stat.impliedPct),
          residualPct: round1(stat.residual * 100),
          penalty: round3(penalty),
        });
      }
    }

    for (const [band, stat] of Object.entries(calibration.byOddsBucket ?? {})) {
      if (!stat || stat.n < 25) continue;
      if (stat.residual <= -0.04) {
        const penalty = -Math.min(0.22, Math.abs(stat.residual) * 1.6);
        const key = `band::${band}`;
        penaltyMap[key] = round3(penalty);
        traps.push({
          kind: "odds_band",
          key,
          label: `Odds ${band}`,
          n: stat.n,
          actualPct: round1(stat.actualPct),
          impliedPct: round1(stat.impliedPct),
          residualPct: round1(stat.residual * 100),
          penalty: round3(penalty),
        });
      }
    }
  }

  traps.sort((a, b) => a.residualPct - b.residualPct);

  const board = computeStrategyLeaderboard(shadowEntries, provider).filter((r) => r.decided >= 5);
  const top = board[0] ?? null;

  return {
    provider,
    sampleMatches: calibration?.sampleMatches ?? 0,
    traps: traps.slice(0, 12),
    penaltyMap,
    topStrategy: top ? top.id : null,
    topStrategyHitPct: top ? top.winRatePct : null,
  };
}

export function computeRegimeDrift(
  provider: PaperTraderProvider,
  calibration: BookCalibrationProfile | undefined,
  trades: PaperTradeRecord[],
): RegimeDriftReport {
  const metrics: RegimeMetricItem[] = [];
  const recent = calibration?.recentWindow;
  if (recent && recent.n >= 15 && calibration?.byMarket) {
    const pairs: Array<{ label: string; base?: number; rec: number }> = [
      { label: "Home Win %", base: calibration.byMarket.home?.actualPct, rec: recent.homePct },
      { label: "Draw %", base: calibration.byMarket.draw?.actualPct, rec: recent.drawPct },
      { label: "Over 2.5 %", base: calibration.byMarket.over25?.actualPct, rec: recent.o25Pct },
      { label: "BTTS (GG) %", base: calibration.byMarket.bttsYes?.actualPct, rec: recent.ggPct },
    ];
    for (const p of pairs) {
      if (typeof p.base !== "number" || !Number.isFinite(p.base)) continue;
      metrics.push({
        label: p.label,
        baselinePct: round1(p.base),
        recentPct: round1(p.rec),
        deltaPct: round1(p.rec - p.base),
      });
    }
  }

  const maxAbsDelta =
    metrics.length > 0 ? Math.max(...metrics.map((m) => Math.abs(m.deltaPct))) : 0;
  const avgAbsDelta =
    metrics.length > 0
      ? metrics.reduce((acc, m) => acc + Math.abs(m.deltaPct), 0) / metrics.length
      : 0;

  const recentSettled = trades
    .filter((t) => t.provider === provider && (t.status === "won" || t.status === "lost"))
    .slice(0, 10);
  let tradeDriftPct: number | null = null;
  if (recentSettled.length >= 5) {
    const actualPct =
      (recentSettled.filter((t) => t.status === "won").length / recentSettled.length) * 100;
    const expectedPct =
      recentSettled.reduce((acc, t) => acc + (t.winProbPct || 0), 0) / recentSettled.length;
    tradeDriftPct = round1(actualPct - expectedPct);
  }

  const combinedScore = round1(
    avgAbsDelta +
      (maxAbsDelta > 10 ? 3.5 : 0) +
      (tradeDriftPct !== null && tradeDriftPct < -12 ? Math.abs(tradeDriftPct) * 0.45 : 0),
  );

  let status: RegimeDriftReport["status"] = "stable";
  if (combinedScore >= 9 || maxAbsDelta >= 12 || (tradeDriftPct !== null && tradeDriftPct <= -18)) {
    status = "shift";
  } else if (
    combinedScore >= 5.5 ||
    maxAbsDelta >= 7.5 ||
    (tradeDriftPct !== null && tradeDriftPct <= -10)
  ) {
    status = "elevated";
  }

  const summary =
    metrics.length === 0
      ? "Waiting for enough recent settled matches to measure regime drift."
      : status === "shift"
        ? `Recent results diverged sharply from ${provider === "pawa" ? "Pawa Lab" : "Bang Lab"} baseline (max swing ${round1(maxAbsDelta)}%).`
        : status === "elevated"
          ? `Noticeable short-term variance detected (max swing ${round1(maxAbsDelta)}%).`
          : `Recent scoring and result rates match baseline closely.`;

  const recommendedAction =
    status === "shift"
      ? "Regime Guard biases picks toward safer Micro Anchor / top live strategy."
      : status === "elevated"
        ? "Monitor Strategy Leaderboard and Calibration gap closely."
        : "Normal operation — baseline assumptions holding steady.";

  return {
    status,
    scorePct: combinedScore,
    recentSampleN: recent?.n ?? 0,
    metrics,
    tradeDriftPct,
    recentTradesN: recentSettled.length,
    summary,
    recommendedAction,
  };
}
