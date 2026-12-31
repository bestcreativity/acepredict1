import {
  BOOK_STRATEGY_IDS,
  buildBook100Plan,
  buildShadowStrategyPlans,
  formatBookTargetLabel,
  getBookTargetSolveOdds,
  gradeBook100Leg,
  type Book100Mode,
  type Book100RoundLegResult,
  type BookCalibrationProfile,
  type BookOddsTarget,
  type BookStrategyId,
  BOOK_ODDS_TARGETS,
} from "./bang-book100.ts";
import type { ShadowStrategyEntry } from "./paper-intel";
import type { VirtualMarketOption, VirtualRngBrain, VirtualUpcomingMatch } from "./virtual-api";

export type PaperTraderProvider = "pawa" | "bang";

export interface PaperSettledScore {
  id: string;
  htHome: number;
  htAway: number;
  ftHome: number;
  ftAway: number;
  htFtCode?: string;
}

export interface PaperTraderConfig {
  enabled: boolean;
  lab: PaperTraderProvider;
  targetOdds: BookOddsTarget;
  mode: Book100Mode;
  startingBankroll: number;
  stakeAmount: number;
  dailyProfitTarget: number;
  dailyStopLoss: number;
  maxLossStreak: number;
  maxOpenTrades: number;
  coPilotEnabled: boolean;
  coPilotSound: boolean;
  strategyMode: "baseline" | "best_live" | BookStrategyId;
  labAutoTuning: boolean;
  regimeProtection: boolean;
}

export interface CoPilotSlipLeg {
  fixture: string;
  label: string;
  odds: number;
  leagueName?: string;
  playUrl?: string;
}

export interface CoPilotSlipData {
  status: "booking" | "ready" | "error";
  bookingCode: string | null;
  shareUrl: string;
  copyText?: string;
  liveTotalOdds: number;
  recommendedStake: number;
  error?: string;
  legs: CoPilotSlipLeg[];
  preparedAtIso: string;
  markedPlaced?: boolean;
}

export interface PaperTradeRecord {
  id: string;
  dedupeKey: string;
  provider: PaperTraderProvider;
  roundId: string;
  roundName: string;
  startTimeIso: string;
  createdAtIso: string;
  settledAtIso?: string;
  targetOdds: BookOddsTarget;
  mode: Book100Mode;
  stake: number;
  totalOdds: number;
  winProbPct: number;
  potentialPayout: number;
  status: "open" | "won" | "lost";
  pnl: number;
  legs: Book100RoundLegResult[];
  hitsCount: number;
  missesCount: number;
  settledLegsCount: number;
  strategyUsed?: BookStrategyId;
  coPilot?: CoPilotSlipData;
}

export interface PaperTraderState {
  version: 1;
  config: PaperTraderConfig;
  bankroll: number;
  dayKey: string;
  dayPnl: number;
  lossStreak: number;
  pauseReason: string | null;
  lastActionNote: string | null;
  trades: PaperTradeRecord[];
  shadowEntries: ShadowStrategyEntry[];
}

export interface PaperTraderStats {
  totalTrades: number;
  openCount: number;
  wonCount: number;
  lostCount: number;
  winRatePct: number;
  totalPnl: number;
  roiPct: number;
  totalStaked: number;
  maxDrawdown: number;
  bestWin: number;
  worstLoss: number;
  equityCurve: number[];
}

export const PAPER_TRADER_STORAGE_KEY = "ace_paper_autotrader_v1";
const MAX_STORED_TRADES = 150;
const MAX_SHADOW_ENTRIES = 250;

export function getLocalDayKey(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export function formatMoney(n: number): string {
  const abs = Math.abs(n);
  const formatted = abs.toLocaleString("en-NG", {
    minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return n < 0 ? `-${formatted}` : formatted;
}

export function createDefaultPaperTraderState(
  defaultLab: PaperTraderProvider = "pawa",
): PaperTraderState {
  return {
    version: 1,
    config: {
      enabled: false,
      lab: defaultLab,
      targetOdds: 2,
      mode: "low",
      startingBankroll: 10000,
      stakeAmount: 500,
      dailyProfitTarget: 3000,
      dailyStopLoss: 2000,
      maxLossStreak: 3,
      maxOpenTrades: 2,
      coPilotEnabled: false,
      coPilotSound: true,
      strategyMode: "best_live",
      labAutoTuning: true,
      regimeProtection: true,
    },
    bankroll: 10000,
    dayKey: getLocalDayKey(),
    dayPnl: 0,
    lossStreak: 0,
    pauseReason: null,
    lastActionNote: null,
    trades: [],
    shadowEntries: [],
  };
}

function clampNum(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function sanitizePaperTraderState(
  raw: unknown,
  defaultLab: PaperTraderProvider = "pawa",
): PaperTraderState {
  const def = createDefaultPaperTraderState(defaultLab);
  if (!raw || typeof raw !== "object") return def;
  const obj = raw as Record<string, unknown>;
  const rawCfg = (obj.config && typeof obj.config === "object"
    ? obj.config
    : {}) as Record<string, unknown>;
  const rawTarget = Number(rawCfg.targetOdds);
  const targetOdds: BookOddsTarget = BOOK_ODDS_TARGETS.includes(rawTarget as BookOddsTarget)
    ? (rawTarget as BookOddsTarget)
    : def.config.targetOdds;
  const mode: Book100Mode = rawCfg.mode === "big" ? "big" : "low";
  const lab: PaperTraderProvider =
    rawCfg.lab === "bang" ? "bang" : rawCfg.lab === "pawa" ? "pawa" : defaultLab;
  const startingBankroll = roundMoney(
    clampNum(rawCfg.startingBankroll, def.config.startingBankroll, 100, 100_000_000),
  );
  const config: PaperTraderConfig = {
    enabled: Boolean(rawCfg.enabled),
    lab,
    targetOdds,
    mode,
    startingBankroll,
    stakeAmount: roundMoney(clampNum(rawCfg.stakeAmount, def.config.stakeAmount, 10, 10_000_000)),
    dailyProfitTarget: roundMoney(
      clampNum(rawCfg.dailyProfitTarget, def.config.dailyProfitTarget, 0, 100_000_000),
    ),
    dailyStopLoss: roundMoney(
      clampNum(rawCfg.dailyStopLoss, def.config.dailyStopLoss, 0, 100_000_000),
    ),
    maxLossStreak: Math.round(clampNum(rawCfg.maxLossStreak, def.config.maxLossStreak, 0, 50)),
    maxOpenTrades: Math.round(clampNum(rawCfg.maxOpenTrades, def.config.maxOpenTrades, 1, 10)),
    coPilotEnabled: Boolean(rawCfg.coPilotEnabled),
    coPilotSound: rawCfg.coPilotSound === undefined ? true : Boolean(rawCfg.coPilotSound),
    strategyMode:
      rawCfg.strategyMode === "baseline" ||
      rawCfg.strategyMode === "best_live" ||
      BOOK_STRATEGY_IDS.includes(rawCfg.strategyMode as BookStrategyId)
        ? (rawCfg.strategyMode as PaperTraderConfig["strategyMode"])
        : "best_live",
    labAutoTuning: rawCfg.labAutoTuning === undefined ? true : Boolean(rawCfg.labAutoTuning),
    regimeProtection: rawCfg.regimeProtection === undefined ? true : Boolean(rawCfg.regimeProtection),
  };

  const trades: PaperTradeRecord[] = Array.isArray(obj.trades)
    ? obj.trades
        .filter((t): t is PaperTradeRecord => {
          if (!t || typeof t !== "object") return false;
          const r = t as Record<string, unknown>;
          return (
            typeof r.id === "string" &&
            typeof r.dedupeKey === "string" &&
            (r.provider === "pawa" || r.provider === "bang") &&
            (r.status === "open" || r.status === "won" || r.status === "lost") &&
            Array.isArray(r.legs)
          );
        })
        .slice(0, MAX_STORED_TRADES)
    : [];

  const shadowEntries: ShadowStrategyEntry[] = Array.isArray(obj.shadowEntries)
    ? obj.shadowEntries
        .filter((e): e is ShadowStrategyEntry => {
          if (!e || typeof e !== "object") return false;
          const r = e as Record<string, unknown>;
          return (
            typeof r.id === "string" &&
            typeof r.dedupeKey === "string" &&
            (r.provider === "pawa" || r.provider === "bang") &&
            BOOK_STRATEGY_IDS.includes(r.strategy as BookStrategyId) &&
            (r.status === "open" || r.status === "won" || r.status === "lost") &&
            Array.isArray(r.legs)
          );
        })
        .slice(0, MAX_SHADOW_ENTRIES)
    : [];

  return {
    version: 1,
    config,
    bankroll: roundMoney(clampNum(obj.bankroll, startingBankroll, 0, 1_000_000_000)),
    dayKey: typeof obj.dayKey === "string" && obj.dayKey.length === 10 ? obj.dayKey : getLocalDayKey(),
    dayPnl: roundMoney(clampNum(obj.dayPnl, 0, -1_000_000_000, 1_000_000_000)),
    lossStreak: Math.round(clampNum(obj.lossStreak, 0, 0, 500)),
    pauseReason: typeof obj.pauseReason === "string" && obj.pauseReason.trim() ? obj.pauseReason : null,
    lastActionNote:
      typeof obj.lastActionNote === "string" && obj.lastActionNote.trim() ? obj.lastActionNote : null,
    trades,
    shadowEntries,
  };
}

export function loadPaperTraderState(
  defaultLab: PaperTraderProvider = "pawa",
): PaperTraderState {
  if (typeof window === "undefined") return createDefaultPaperTraderState(defaultLab);
  try {
    const raw = window.localStorage.getItem(PAPER_TRADER_STORAGE_KEY);
    if (!raw) return createDefaultPaperTraderState(defaultLab);
    return sanitizePaperTraderState(JSON.parse(raw), defaultLab);
  } catch {
    return createDefaultPaperTraderState(defaultLab);
  }
}

export function savePaperTraderState(state: PaperTraderState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PAPER_TRADER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function syncDayRollover(state: PaperTraderState, nowMs = Date.now()): PaperTraderState {
  const today = getLocalDayKey(nowMs);
  if (state.dayKey === today) return state;
  return {
    ...state,
    dayKey: today,
    dayPnl: 0,
    pauseReason:
      state.pauseReason &&
      (state.pauseReason.includes("Daily profit") || state.pauseReason.includes("Daily stop-loss"))
        ? null
        : state.pauseReason,
  };
}

export function evaluateRiskGuards(state: PaperTraderState): string | null {
  const { config } = state;
  if (config.dailyProfitTarget > 0 && state.dayPnl >= config.dailyProfitTarget) {
    return `Daily profit target hit (+${formatMoney(state.dayPnl)} >= +${formatMoney(config.dailyProfitTarget)}).`;
  }
  if (config.dailyStopLoss > 0 && state.dayPnl <= -config.dailyStopLoss) {
    return `Daily stop-loss hit (${formatMoney(state.dayPnl)} <= -${formatMoney(config.dailyStopLoss)}).`;
  }
  if (config.maxLossStreak > 0 && state.lossStreak >= config.maxLossStreak) {
    return `Paused after ${state.lossStreak} consecutive losses (limit: ${config.maxLossStreak}).`;
  }
  if (state.bankroll < config.stakeAmount) {
    return `Paper bankroll (${formatMoney(state.bankroll)}) is below stake (${formatMoney(config.stakeAmount)}).`;
  }
  return null;
}

export function reconcilePaperTrades(
  inputState: PaperTraderState,
  provider: PaperTraderProvider,
  settledById: Map<string, PaperSettledScore>,
  nowMs = Date.now(),
): { nextState: PaperTraderState; newlySettled: PaperTradeRecord[] } {
  const state = syncDayRollover(inputState, nowMs);
  if (settledById.size === 0 || (state.trades.length === 0 && state.shadowEntries.length === 0)) {
    return { nextState: state, newlySettled: [] };
  }

  let changed = false;
  let bankroll = state.bankroll;
  let dayPnl = state.dayPnl;
  let lossStreak = state.lossStreak;
  const newlySettled: PaperTradeRecord[] = [];
  const settledAtIso = new Date(nowMs).toISOString();

  // Grade oldest-first so lossStreak reflects chronological settlement order.
  const nextTrades = [...state.trades];
  for (let i = nextTrades.length - 1; i >= 0; i -= 1) {
    const trade = nextTrades[i];
    if (trade.provider !== provider || trade.status !== "open") continue;

    let tradeChanged = false;
    const nextLegs: Book100RoundLegResult[] = trade.legs.map((leg) => {
      if (leg.status !== "pending") return leg;
      const score = settledById.get(leg.matchId);
      if (!score) return leg;
      const graded = gradeBook100Leg(
        {
          matchId: leg.matchId,
          marketId: leg.marketId,
          outcomeId: leg.outcomeId,
          specifiers: leg.specifiers,
          label: leg.label,
          fixture: leg.fixture,
          leagueName: leg.leagueName,
          odds: leg.odds,
        },
        score,
      );
      if (graded.status !== "pending") {
        tradeChanged = true;
        return graded;
      }
      return leg;
    });

    if (!tradeChanged) continue;
    changed = true;

    const hitsCount = nextLegs.filter((l) => l.status === "hit").length;
    const missesCount = nextLegs.filter((l) => l.status === "miss").length;
    const settledLegsCount = hitsCount + missesCount;

    let status: PaperTradeRecord["status"] = "open";
    let pnl = 0;
    let settledIso: string | undefined;

    if (missesCount > 0) {
      status = "lost";
      pnl = roundMoney(-trade.stake);
      settledIso = settledAtIso;
      dayPnl = roundMoney(dayPnl + pnl);
      lossStreak += 1;
    } else if (settledLegsCount === nextLegs.length && nextLegs.length > 0) {
      status = "won";
      pnl = roundMoney(trade.potentialPayout - trade.stake);
      settledIso = settledAtIso;
      bankroll = roundMoney(bankroll + trade.potentialPayout);
      dayPnl = roundMoney(dayPnl + pnl);
      lossStreak = 0;
    }

    const updated: PaperTradeRecord = {
      ...trade,
      legs: nextLegs,
      hitsCount,
      missesCount,
      settledLegsCount,
      status,
      pnl,
      settledAtIso: settledIso,
    };
    nextTrades[i] = updated;
    if (status !== "open") {
      newlySettled.push(updated);
    }
  }

  let shadowChanged = false;
  const nextShadow = state.shadowEntries.map((entry) => {
    if (entry.provider !== provider || entry.status !== "open") return entry;
    let entryChanged = false;
    const nextLegs: Book100RoundLegResult[] = entry.legs.map((leg) => {
      if (leg.status !== "pending") return leg;
      const score = settledById.get(leg.matchId);
      if (!score) return leg;
      const graded = gradeBook100Leg(
        {
          matchId: leg.matchId,
          marketId: leg.marketId,
          outcomeId: leg.outcomeId,
          specifiers: leg.specifiers,
          label: leg.label,
          fixture: leg.fixture,
          leagueName: leg.leagueName,
          odds: leg.odds,
        },
        score,
      );
      if (graded.status !== "pending") {
        entryChanged = true;
        return graded;
      }
      return leg;
    });
    if (!entryChanged) return entry;
    shadowChanged = true;
    const misses = nextLegs.filter((l) => l.status === "miss").length;
    const hits = nextLegs.filter((l) => l.status === "hit").length;
    let status: ShadowStrategyEntry["status"] = "open";
    let settledIso: string | undefined;
    if (misses > 0) {
      status = "lost";
      settledIso = settledAtIso;
    } else if (hits === nextLegs.length && nextLegs.length > 0) {
      status = "won";
      settledIso = settledAtIso;
    }
    return { ...entry, legs: nextLegs, status, settledAtIso: settledIso };
  });

  if (!changed && !shadowChanged) {
    return { nextState: state, newlySettled: [] };
  }

  const intermediate: PaperTraderState = {
    ...state,
    bankroll,
    dayPnl,
    lossStreak,
    trades: nextTrades,
    shadowEntries: shadowChanged ? nextShadow : state.shadowEntries,
  };

  let pauseReason = state.pauseReason;
  let enabled = state.config.enabled;
  let lastActionNote = state.lastActionNote;

  if (newlySettled.length > 0) {
    const last = newlySettled[newlySettled.length - 1];
    lastActionNote =
      last.status === "won"
        ? `Won ${last.roundName} (+${formatMoney(last.pnl)})`
        : `Lost ${last.roundName} (${formatMoney(last.pnl)})`;

    if (enabled) {
      const guard = evaluateRiskGuards(intermediate);
      if (guard) {
        pauseReason = guard;
        enabled = false;
        lastActionNote = guard;
      }
    }
  }

  return {
    nextState: {
      ...intermediate,
      config: { ...intermediate.config, enabled },
      pauseReason,
      lastActionNote,
    },
    newlySettled,
  };
}

export function recordShadowWave(
  state: PaperTraderState,
  opts: {
    provider: PaperTraderProvider;
    upcomingMatches: VirtualUpcomingMatch[];
    calibration?: BookCalibrationProfile;
    rngBrain?: VirtualRngBrain;
    learnedPenaltyMap?: Record<string, number>;
    roundId?: string;
    nowMs?: number;
  },
): PaperTraderState {
  const nowMs = opts.nowMs ?? Date.now();
  const minOdds = state.config.targetOdds;
  const targetSolve = getBookTargetSolveOdds(state.config.targetOdds);
  const bundle = buildShadowStrategyPlans(opts.upcomingMatches, {
    nowMs: nowMs + 10_000,
    targetOdds: targetSolve,
    minOdds,
    mode: state.config.mode,
    calibration: opts.calibration,
    rngBrain: opts.rngBrain,
    learnedPenaltyMap: opts.learnedPenaltyMap,
    roundId: opts.roundId,
  });
  if (!bundle) return state;

  let canonicalRoundId = bundle.roundId;
  let canonicalRoundName = bundle.roundName;
  if (opts.provider === "pawa") {
    const firstPlan = Object.values(bundle.plans).find(Boolean);
    const firstMatch = firstPlan
      ? opts.upcomingMatches.find((m) => m.id === firstPlan.legs[0]?.matchId)
      : undefined;
    if (firstMatch) {
      canonicalRoundId = `${firstMatch.seasonId || "0"}:${firstMatch.roundName}`;
      canonicalRoundName = firstMatch.roundName || bundle.roundName;
    }
  }

  const existingKeys = new Set(state.shadowEntries.map((e) => e.dedupeKey));
  const added: ShadowStrategyEntry[] = [];
  for (const sid of BOOK_STRATEGY_IDS) {
    const plan = bundle.plans[sid];
    if (!plan || plan.legs.length === 0) continue;
    const dedupeKey = `sh::${opts.provider}::${canonicalRoundId}::${state.config.mode}::${state.config.targetOdds}::${sid}`;
    if (existingKeys.has(dedupeKey)) continue;
    added.push({
      id: `sh_${nowMs}_${sid}_${Math.random().toString(36).slice(2, 5)}`,
      dedupeKey,
      provider: opts.provider,
      roundId: canonicalRoundId,
      roundName: canonicalRoundName,
      startTimeIso: plan.startTimeIso,
      strategy: sid,
      targetOdds: state.config.targetOdds,
      mode: state.config.mode,
      totalOdds: roundMoney(plan.totalOdds),
      winProbPct: plan.winProbPct,
      status: "open",
      legs: plan.legs.map((l) => ({
        matchId: l.matchId,
        marketId: l.marketId,
        outcomeId: l.outcomeId,
        specifiers: l.specifiers ?? "",
        label: l.label || l.outcomeId,
        fixture: l.fixture || l.matchId,
        leagueName: l.leagueName || "V-Football",
        odds: typeof l.odds === "number" && Number.isFinite(l.odds) ? roundMoney(l.odds) : 1,
        status: "pending",
      })),
    });
  }
  if (added.length === 0) return state;
  return {
    ...state,
    shadowEntries: [...added, ...state.shadowEntries].slice(0, MAX_SHADOW_ENTRIES),
  };
}

export function tryPlacePaperTrade(
  inputState: PaperTraderState,
  opts: {
    provider: PaperTraderProvider;
    upcomingMatches: VirtualUpcomingMatch[];
    calibration?: BookCalibrationProfile;
    rngBrain?: VirtualRngBrain;
    nowMs?: number;
    forceIgnoreEnabled?: boolean;
    preferredStrategy?: BookStrategyId;
    learnedPenaltyMap?: Record<string, number>;
    autoBookContinuous?: boolean;
  },
): { nextState: PaperTraderState; placed: PaperTradeRecord | null; skippedReason?: string } {
  const nowMs = opts.nowMs ?? Date.now();
  const state = syncDayRollover(inputState, nowMs);

  if (!opts.forceIgnoreEnabled && !state.config.enabled) {
    return { nextState: state, placed: null, skippedReason: "Auto-trader is off." };
  }
  if (!opts.forceIgnoreEnabled && state.config.lab !== opts.provider) {
    return {
      nextState: state,
      placed: null,
      skippedReason: `Active lab is set to ${state.config.lab === "pawa" ? "Pawa Lab" : "Bang Lab"}.`,
    };
  }

  if (!opts.autoBookContinuous) {
    const guard = evaluateRiskGuards(state);
    if (guard) {
      return {
        nextState: {
          ...state,
          config: { ...state.config, enabled: false },
          pauseReason: guard,
          lastActionNote: guard,
        },
        placed: null,
        skippedReason: guard,
      };
    }

    const openCount = state.trades.filter((t) => t.status === "open").length;
    if (!opts.forceIgnoreEnabled && openCount >= state.config.maxOpenTrades) {
      return {
        nextState: state,
        placed: null,
        skippedReason: `Waiting for open trades (${openCount}/${state.config.maxOpenTrades}).`,
      };
    }
  }

  const minOdds = state.config.targetOdds;
  const targetSolve = getBookTargetSolveOdds(state.config.targetOdds);
  const plan = buildBook100Plan(opts.upcomingMatches, {
    provider: opts.provider,
    nowMs: nowMs + 10_000,
    targetOdds: targetSolve,
    minOdds,
    mode: state.config.mode,
    calibration: opts.calibration,
    rngBrain: opts.rngBrain,
    preferredStrategy: opts.preferredStrategy,
    learnedPenaltyMap: opts.learnedPenaltyMap,
    skipWeakRounds: !opts.forceIgnoreEnabled && state.config.regimeProtection !== false,
  });

  if (!plan || plan.legs.length === 0 || plan.totalOdds < minOdds) {
    return {
      nextState: state,
      placed: null,
      skippedReason: `No open wave >= ${formatBookTargetLabel(minOdds)} right now.`,
    };
  }

  // Background selectivity: weak slips (predicted win chance far below
  // break-even) lost about 22% ROI in walk-forward backtest vs about 2%
  // for strong/fair. Autobook waits for a better wave instead.
  if (!opts.forceIgnoreEnabled && plan.playRating === "weak") {
    return {
      nextState: state,
      placed: null,
      skippedReason: "Waiting for a stronger wave.",
    };
  }

  let canonicalRoundId = plan.roundId;
  let canonicalRoundName = plan.roundName;
  if (opts.provider === "pawa") {
    const firstMatch = opts.upcomingMatches.find((m) => m.id === plan.legs[0]?.matchId);
    if (firstMatch) {
      canonicalRoundId = `${firstMatch.seasonId || "0"}:${firstMatch.roundName}`;
      canonicalRoundName = firstMatch.roundName || plan.roundName;
    }
  }

  const dedupeKey = `${opts.provider}::${canonicalRoundId}::${state.config.mode}::${state.config.targetOdds}`;
  if (state.trades.some((t) => t.dedupeKey === dedupeKey)) {
    return {
      nextState: state,
      placed: null,
      skippedReason: `Already paper-booked ${canonicalRoundName} (${formatBookTargetLabel(state.config.targetOdds)}).`,
    };
  }

  const stake = roundMoney(state.config.stakeAmount);
  const totalOdds = roundMoney(plan.totalOdds);
  const potentialPayout = roundMoney(stake * totalOdds);
  const trade: PaperTradeRecord = {
    id: `pt_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    dedupeKey,
    provider: opts.provider,
    roundId: canonicalRoundId,
    roundName: canonicalRoundName,
    startTimeIso: plan.startTimeIso,
    createdAtIso: new Date(nowMs).toISOString(),
    targetOdds: state.config.targetOdds,
    mode: state.config.mode,
    stake,
    totalOdds,
    winProbPct: plan.winProbPct,
    potentialPayout,
    status: "open",
    pnl: 0,
    hitsCount: 0,
    missesCount: 0,
    settledLegsCount: 0,
    strategyUsed: plan.strategy,
    legs: plan.legs.map((l) => ({
      matchId: l.matchId,
      marketId: l.marketId,
      outcomeId: l.outcomeId,
      specifiers: l.specifiers ?? "",
      label: l.label || l.outcomeId,
      fixture: l.fixture || l.matchId,
      leagueName: l.leagueName || "V-Football",
      odds: typeof l.odds === "number" && Number.isFinite(l.odds) ? roundMoney(l.odds) : 1,
      status: "pending",
    })),
  };

  const nextTrades = [trade, ...state.trades].slice(0, MAX_STORED_TRADES);
  return {
    nextState: {
      ...state,
      bankroll: roundMoney(Math.max(0, state.bankroll - stake)),
      pauseReason: null,
      lastActionNote: `Paper booked ${canonicalRoundName} @${totalOdds.toFixed(2)} (stake ${formatMoney(stake)})`,
      trades: nextTrades,
    },
    placed: trade,
  };
}

export function computePaperStats(state: PaperTraderState): PaperTraderStats {
  const openCount = state.trades.filter((t) => t.status === "open").length;
  const settled = state.trades
    .filter((t) => t.status === "won" || t.status === "lost")
    .slice()
    .reverse();

  let wonCount = 0;
  let lostCount = 0;
  let totalPnl = 0;
  let totalStaked = 0;
  let bestWin = 0;
  let worstLoss = 0;

  let running = state.config.startingBankroll;
  let peak = running;
  let maxDrawdown = 0;
  const equityCurve: number[] = [running];

  for (const t of settled) {
    totalStaked += t.stake;
    totalPnl += t.pnl;
    if (t.status === "won") {
      wonCount += 1;
      if (t.pnl > bestWin) bestWin = t.pnl;
    } else {
      lostCount += 1;
      if (t.pnl < worstLoss) worstLoss = t.pnl;
    }
    running = roundMoney(running + t.pnl);
    equityCurve.push(running);
    if (running > peak) peak = running;
    const dd = roundMoney(peak - running);
    if (dd > maxDrawdown) maxDrawdown = dd;
  }

  const decided = wonCount + lostCount;
  const winRatePct = decided > 0 ? Math.round((wonCount / decided) * 1000) / 10 : 0;
  const roiPct = totalStaked > 0 ? Math.round((totalPnl / totalStaked) * 1000) / 10 : 0;

  return {
    totalTrades: state.trades.length,
    openCount,
    wonCount,
    lostCount,
    winRatePct,
    totalPnl: roundMoney(totalPnl),
    roiPct,
    totalStaked: roundMoney(totalStaked),
    maxDrawdown,
    bestWin: roundMoney(bestWin),
    worstLoss: roundMoney(worstLoss),
    equityCurve,
  };
}

export function computeRecommendedStake(state: PaperTraderState): number {
  const { config } = state;
  if (config.dailyProfitTarget > 0 && state.dayPnl >= config.dailyProfitTarget) return 0;
  if (config.maxLossStreak > 0 && state.lossStreak >= config.maxLossStreak) return 0;
  let cap = Math.min(config.stakeAmount, state.bankroll);
  if (config.dailyStopLoss > 0) {
    const remaining = Math.max(0, config.dailyStopLoss + state.dayPnl);
    cap = Math.min(cap, remaining);
  }
  return roundMoney(Math.max(0, cap));
}

const PAWA_HTFT_BY_OID: Record<string, VirtualMarketOption> = {
  "418": "HTFT_1_1",
  "420": "HTFT_1_X",
  "422": "HTFT_1_2",
  "424": "HTFT_X_1",
  "426": "HTFT_X_X",
  "428": "HTFT_X_2",
  "430": "HTFT_2_1",
  "432": "HTFT_2_X",
  "434": "HTFT_2_2",
};

export function mapLegToPawaMarketOption(leg: {
  marketId: string;
  outcomeId: string;
  specifiers?: string;
}): VirtualMarketOption | null {
  const mid = String(leg.marketId ?? "").trim();
  const oid = String(leg.outcomeId ?? "").trim();
  const spec = String(leg.specifiers ?? "");
  if (mid === "1") {
    if (oid === "1") return "FT_1";
    if (oid === "2") return "FT_X";
    if (oid === "3") return "FT_2";
  }
  if (mid === "10") {
    if (oid === "9") return "DC_1X";
    if (oid === "10") return "DC_12";
    if (oid === "11") return "DC_X2";
  }
  if (mid === "18") {
    if (spec.includes("1.5")) return oid === "12" ? "OVER_15" : oid === "13" ? "UNDER_15" : null;
    if (spec.includes("2.5")) return oid === "12" ? "OVER_25" : oid === "13" ? "UNDER_25" : null;
    if (spec.includes("3.5")) return oid === "12" ? "OVER_35" : oid === "13" ? "UNDER_35" : null;
  }
  if (mid === "29") {
    if (oid === "74") return "BTTS_YES";
    if (oid === "76") return "BTTS_NO";
  }
  if (mid === "47") {
    return PAWA_HTFT_BY_OID[oid] ?? null;
  }
  return null;
}

export function playCoPilotChime(): void {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [659.25, 880]; // E5 -> A5 crisp alert chime
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.14);
      gain.gain.setValueAtTime(0.0001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.12, now + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.25);
    });
    setTimeout(() => void ctx.close().catch(() => undefined), 600);
  } catch {
    // Audio playback blocked by browser policy
  }
}
