import {
  isRemoteKvConfigured,
  isServerlessRuntime,
  readDataFileTextSync,
  remoteKvGetJson,
  remoteKvSetJson,
  writeDataAtomicSync,
} from "./runtime-storage.ts";
import {
  BOOK_ODDS_TARGETS,
  type Book100Mode,
  type BookCalibrationProfile,
  type BookOddsTarget,
  type BookStrategyId,
} from "../src/lib/bang-book100.ts";
import {
  computePaperStats,
  createDefaultPaperTraderState,
  reconcilePaperTrades,
  recordShadowWave,
  roundMoney,
  sanitizePaperTraderState,
  tryPlacePaperTrade,
  type PaperSettledScore,
  type PaperTradeRecord,
  type PaperTraderProvider,
  type PaperTraderState,
} from "../src/lib/paper-autotrader.ts";
import {
  computeCalibrationAudit,
  computeLabTuningProfile,
  computeRegimeDrift,
  computeStrategyLeaderboard,
} from "../src/lib/paper-intel.ts";
import type { VirtualRngBrain, VirtualUpcomingMatch } from "../src/lib/virtual-api.ts";
import { bookBangSelections, scanBangLab } from "./bang-service.ts";
import { scanBetPawaVirtualDesk } from "./virtual-service.ts";

export interface AutoBookLegSnapshot {
  matchId: string;
  fixture: string;
  label: string;
  odds: number;
  leagueName: string;
  playUrl?: string;
}

export interface AutoBookStatusSnapshot {
  provider: PaperTraderProvider;
  enabled: boolean;
  running: boolean;
  syncing: boolean;
  targetOdds: BookOddsTarget;
  mode: Book100Mode;
  bankroll: number;
  dayPnl: number;
  wonCount: number;
  lostCount: number;
  openCount: number;
  lossStreak: number;
  pauseReason: string | null;
  lastRoundName: string | null;
  lastOdds: number | null;
  lastBookingCode: string | null;
  lastShareUrl: string | null;
  lastBookedAtIso: string | null;
  lastWaveStartIso: string | null;
  lastLegs: AutoBookLegSnapshot[];
  lastTickIso: string | null;
  lastActionNote: string | null;
}

interface LabMeta {
  lastTickIso: string | null;
  lastBookedAtIso: string | null;
  lastBookingCode: string | null;
  lastShareUrl: string | null;
  lastRoundName: string | null;
  lastOdds: number | null;
  lastWaveStartIso: string | null;
  lastLegs: AutoBookLegSnapshot[];
}

interface PersistedAutoBookFile {
  version: 1;
  labs: Record<PaperTraderProvider, PaperTraderState>;
  meta: Record<PaperTraderProvider, LabMeta>;
}

const STATE_FILE_NAME = "autobook-state.json";
const KV_KEY = "acepredict:autobook:v1";
const ACTIVE_TICK_INTERVAL_MS = 6_000;
const IDLE_TICK_INTERVAL_MS = 30_000;
const MAX_PERSISTED_SHADOW_ENTRIES = 140;
const MAX_PERSISTED_TRADES = 120;

let loaded = false;
let remoteHydrated = false;
let remoteHydrateInFlight: Promise<void> | null = null;
let workerTimer: ReturnType<typeof setInterval> | null = null;
const inFlight: Record<PaperTraderProvider, boolean> = {
  pawa: false,
  bang: false,
};
const syncingFlag: Record<PaperTraderProvider, boolean> = {
  pawa: false,
  bang: false,
};
const lastIdleTickMs: Record<PaperTraderProvider, number> = {
  pawa: 0,
  bang: 0,
};
const lastForcedRefreshMs: Record<PaperTraderProvider, number> = {
  pawa: 0,
  bang: 0,
};

const defaultMeta = (): LabMeta => ({
  lastTickIso: null,
  lastBookedAtIso: null,
  lastBookingCode: null,
  lastShareUrl: null,
  lastRoundName: null,
  lastOdds: null,
  lastWaveStartIso: null,
  lastLegs: [],
});

const store: PersistedAutoBookFile = {
  version: 1,
  labs: {
    pawa: createDefaultPaperTraderState("pawa"),
    bang: createDefaultPaperTraderState("bang"),
  },
  meta: {
    pawa: defaultMeta(),
    bang: defaultMeta(),
  },
};

function sanitizeLegs(raw: unknown): AutoBookLegSnapshot[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .slice(0, 12)
    .map((x) => ({
      matchId: typeof x.matchId === "string" ? x.matchId.slice(0, 80) : "",
      fixture: typeof x.fixture === "string" ? x.fixture.slice(0, 120) : "",
      label: typeof x.label === "string" ? x.label.slice(0, 80) : "",
      odds: typeof x.odds === "number" && Number.isFinite(x.odds) ? roundMoney(x.odds) : 1,
      leagueName: typeof x.leagueName === "string" ? x.leagueName.slice(0, 80) : "V-Football",
      playUrl:
        typeof x.playUrl === "string" && /^https?:\/\//i.test(x.playUrl)
          ? x.playUrl.slice(0, 400)
          : undefined,
    }))
    .filter((x) => Boolean(x.fixture && x.label));
}

function applyParsedState(parsed: Partial<PersistedAutoBookFile> | null | undefined): void {
  if (!parsed || typeof parsed !== "object") return;
  if (parsed.labs?.pawa) {
    store.labs.pawa = sanitizePaperTraderState(parsed.labs.pawa, "pawa");
  }
  if (parsed.labs?.bang) {
    store.labs.bang = sanitizePaperTraderState(parsed.labs.bang, "bang");
  }
  for (const p of ["pawa", "bang"] as const) {
    const m = parsed.meta?.[p];
    if (m && typeof m === "object") {
      store.meta[p] = {
        lastTickIso: typeof m.lastTickIso === "string" ? m.lastTickIso : null,
        lastBookedAtIso: typeof m.lastBookedAtIso === "string" ? m.lastBookedAtIso : null,
        lastBookingCode:
          typeof m.lastBookingCode === "string" && m.lastBookingCode.trim()
            ? m.lastBookingCode.trim().slice(0, 40)
            : null,
        lastShareUrl:
          typeof m.lastShareUrl === "string" && /^https?:\/\//i.test(m.lastShareUrl)
            ? m.lastShareUrl.slice(0, 400)
            : null,
        lastRoundName:
          typeof m.lastRoundName === "string" ? m.lastRoundName.slice(0, 80) : null,
        lastOdds:
          typeof m.lastOdds === "number" && Number.isFinite(m.lastOdds) ? m.lastOdds : null,
        lastWaveStartIso:
          typeof m.lastWaveStartIso === "string" ? m.lastWaveStartIso.slice(0, 40) : null,
        lastLegs: sanitizeLegs(m.lastLegs),
      };
    }
  }
}

function ensureLoaded(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = readDataFileTextSync(STATE_FILE_NAME);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<PersistedAutoBookFile>;
    applyParsedState(parsed);
  } catch (err) {
    console.warn("[AutoBook] Failed to read autobook-state.json:", err);
  }
}

export async function hydrateAutoBookState(forceRemote = false): Promise<void> {
  ensureLoaded();
  if (!isRemoteKvConfigured()) return;
  if (remoteHydrated && !forceRemote) return;
  if (remoteHydrateInFlight && !forceRemote) {
    await remoteHydrateInFlight;
    return;
  }
  let task: Promise<void> | null = null;
  task = (async () => {
    try {
      const remote = await remoteKvGetJson<Partial<PersistedAutoBookFile>>(KV_KEY);
      if (remote) {
        applyParsedState(remote);
        writeDataAtomicSync(STATE_FILE_NAME, JSON.stringify(buildCompactPayload()));
      }
      remoteHydrated = true;
    } catch (err) {
      console.warn("[AutoBook] Failed remote KV hydration:", err);
    } finally {
      if (remoteHydrateInFlight === task) {
        remoteHydrateInFlight = null;
      }
    }
  })();
  remoteHydrateInFlight = task;
  await task;
}

function buildCompactPayload(): PersistedAutoBookFile {
  const compactLab = (lab: PaperTraderState): PaperTraderState => ({
    ...lab,
    trades: lab.trades.slice(0, MAX_PERSISTED_TRADES),
    shadowEntries: lab.shadowEntries.slice(0, MAX_PERSISTED_SHADOW_ENTRIES),
  });
  return {
    version: 1,
    labs: {
      pawa: compactLab(store.labs.pawa),
      bang: compactLab(store.labs.bang),
    },
    meta: store.meta,
  };
}

async function flushState(awaitRemote = false): Promise<void> {
  const serialized = JSON.stringify(buildCompactPayload());
  writeDataAtomicSync(STATE_FILE_NAME, serialized);
  if (isRemoteKvConfigured()) {
    const p = remoteKvSetJson(KV_KEY, serialized);
    if (awaitRemote) {
      await p;
    } else {
      void p;
    }
  }
}

function flushToDisk(): void {
  const serialized = JSON.stringify(buildCompactPayload());
  writeDataAtomicSync(STATE_FILE_NAME, serialized);
  if (isRemoteKvConfigured()) {
    void remoteKvSetJson(KV_KEY, serialized);
  }
}

function resolveSilentStrategy(
  provider: PaperTraderProvider,
  state: PaperTraderState,
  calibration: BookCalibrationProfile | undefined,
): { preferredStrategy: BookStrategyId | undefined; penaltyMap: Record<string, number> } {
  const leaderboard = computeStrategyLeaderboard(state.shadowEntries, provider);
  const calibAudit = computeCalibrationAudit(state.trades, state.shadowEntries, provider);
  const labTuning = computeLabTuningProfile(provider, calibration, state.shadowEntries);
  const regimeDrift = computeRegimeDrift(provider, calibration, state.trades);

  const isOverconfident = calibAudit.totalDecided >= 8 && calibAudit.overallGapPct < -7;
  let preferredStrategy: BookStrategyId | undefined;
  if (regimeDrift.status === "shift" || isOverconfident) {
    preferredStrategy = labTuning.topStrategy ?? "micro_anchor";
  } else {
    const provenTop = leaderboard.find((r) => r.decided >= 8 && r.id === labTuning.topStrategy);
    if (provenTop) {
      preferredStrategy = provenTop.id;
    }
  }

  return { preferredStrategy, penaltyMap: labTuning.penaltyMap };
}

async function fetchLabFeed(
  provider: PaperTraderProvider,
  forceRefresh: boolean,
): Promise<{
  upcomingMatches: VirtualUpcomingMatch[];
  settledScores: PaperSettledScore[];
  calibration?: BookCalibrationProfile;
  rngBrain?: VirtualRngBrain;
}> {
  if (provider === "bang") {
    const data = await scanBangLab(forceRefresh);
    return {
      upcomingMatches: data.upcomingMatches ?? [],
      settledScores: (data.settledMatches ?? []).map((m) => ({
        id: m.eventId,
        htHome: m.htHome,
        htAway: m.htAway,
        ftHome: m.ftHome,
        ftAway: m.ftAway,
        htFtCode: m.htFtCode,
      })),
      calibration: data.bookCalibration,
      rngBrain: data.rngBrain,
    };
  }

  const data = await scanBetPawaVirtualDesk({
    forceRefresh,
    isBackground: true,
  });
  return {
    upcomingMatches: data.upcomingMatches ?? [],
    settledScores: (data.recentResults ?? []).map((m) => ({
      id: m.id,
      htHome: m.htHome,
      htAway: m.htAway,
      ftHome: m.ftHome,
      ftAway: m.ftAway,
      htFtCode: m.htFtCode,
    })),
    calibration: data.bookCalibration,
    rngBrain: data.rngBrain,
  };
}

async function attachRealBookingCode(
  provider: PaperTraderProvider,
  trade: PaperTradeRecord,
): Promise<{
  bookingCode: string | null;
  shareUrl: string | null;
  liveTotalOdds: number | null;
  legs: AutoBookLegSnapshot[];
}> {
  if (provider === "pawa") {
    const legs: AutoBookLegSnapshot[] = trade.legs.slice(0, 12).map((l) => ({
      matchId: l.matchId,
      fixture: l.fixture,
      label: l.label,
      odds: l.odds,
      leagueName: l.leagueName,
      playUrl: `https://www.betpawa.ng/virtual-sports/match/${encodeURIComponent(l.matchId)}?virtualTab=upcoming`,
    }));
    const shareUrl =
      legs.length === 1 && legs[0].playUrl
        ? legs[0].playUrl
        : "https://www.betpawa.ng/virtual-sports?virtualTab=upcoming";
    return { bookingCode: null, shareUrl, liveTotalOdds: trade.totalOdds, legs };
  }

  try {
    const booked = await bookBangSelections(
      trade.legs.map((l) => ({
        matchId: l.matchId,
        marketId: l.marketId,
        outcomeId: l.outcomeId,
        specifiers: l.specifiers ?? "",
        label: l.label,
        fixture: l.fixture,
        leagueName: l.leagueName,
        odds: l.odds,
      })),
      trade.targetOdds,
      {
        roundId: trade.roundId,
        roundName: trade.roundName,
        startTimeIso: trade.startTimeIso,
        winProbPct: trade.winProbPct,
        mode: trade.mode,
        targetOdds: trade.targetOdds,
      },
    );
    return {
      bookingCode: booked.bookingCode || null,
      shareUrl: booked.shareUrl || null,
      liveTotalOdds: typeof booked.totalOdds === "number" ? roundMoney(booked.totalOdds) : null,
      legs: (booked.bookedLegs ?? []).slice(0, 12).map((l) => ({
        matchId: l.matchId,
        fixture: l.fixture,
        label: `${l.marketName} · ${l.outcomeName}`,
        odds: l.odds,
        leagueName: l.leagueName,
      })),
    };
  } catch (err) {
    console.warn(`[AutoBook:${provider}] Booking code skipped:`, err instanceof Error ? err.message : err);
    return {
      bookingCode: null,
      shareUrl: null,
      liveTotalOdds: null,
      legs: trade.legs.slice(0, 12).map((l) => ({
        matchId: l.matchId,
        fixture: l.fixture,
        label: l.label,
        odds: l.odds,
        leagueName: l.leagueName,
      })),
    };
  }
}

export async function runAutoBookTick(
  provider: PaperTraderProvider,
  opts?: { forceRefresh?: boolean },
): Promise<void> {
  await hydrateAutoBookState();
  if (inFlight[provider]) return;

  const nowMs = Date.now();
  const isEnabled = store.labs[provider].config.enabled;
  const meta = store.meta[provider];

  // Throttle idle labs so upstream sites aren't spammed while still collecting shadow & past history
  if (!opts?.forceRefresh && !isEnabled) {
    if (nowMs - lastIdleTickMs[provider] < IDLE_TICK_INTERVAL_MS) return;
    lastIdleTickMs[provider] = nowMs;
  }

  // Trigger an immediate fresh fetch right when the previously booked round kicks off so the next round books immediately
  const lastWaveMs = meta.lastWaveStartIso ? Date.parse(meta.lastWaveStartIso) : NaN;
  const roundJustStarted =
    isEnabled &&
    Number.isFinite(lastWaveMs) &&
    nowMs >= lastWaveMs - 1_000 &&
    nowMs - lastForcedRefreshMs[provider] >= 12_000;

  const shouldForceRefresh = Boolean(opts?.forceRefresh || roundJustStarted);
  if (shouldForceRefresh) {
    lastForcedRefreshMs[provider] = nowMs;
  }

  inFlight[provider] = true;
  if (opts?.forceRefresh) {
    syncingFlag[provider] = true;
  }

  try {
    // 1. Always fetch latest past settled results, calibration, RNG brain, and upcoming open markets first
    const feed = await fetchLabFeed(provider, shouldForceRefresh);
    let state = store.labs[provider];
    let dirty = false;

    const settledById = new Map<string, PaperSettledScore>();
    for (const s of feed.settledScores) {
      if (s.id) settledById.set(s.id, s);
    }

    // 2. Grade all open booked rounds & shadow strategy picks against newly fetched past results
    if (
      settledById.size > 0 &&
      (state.trades.some((t) => t.provider === provider && t.status === "open") ||
        state.shadowEntries.some((e) => e.provider === provider && e.status === "open"))
    ) {
      const graded = reconcilePaperTrades(state, provider, settledById, nowMs);
      if (graded.nextState !== state) {
        state = graded.nextState;
        dirty = true;
      }
    }

    // 3. Recompute silent intelligence: Leaderboard (#1), Lab Trap List (#3), Calibration Audit (#4), Regime Drift (#5)
    const { preferredStrategy, penaltyMap } = resolveSilentStrategy(
      provider,
      state,
      feed.calibration,
    );

    // 4. Book every new open round immediately while AutoBook is playing
    let placedTrade: PaperTradeRecord | null = null;
    if (state.config.enabled && feed.upcomingMatches.length > 0) {
      const res = tryPlacePaperTrade(state, {
        provider,
        upcomingMatches: feed.upcomingMatches,
        calibration: feed.calibration,
        rngBrain: feed.rngBrain,
        nowMs,
        preferredStrategy,
        learnedPenaltyMap: penaltyMap,
        autoBookContinuous: true,
      });
      if (res.placed) {
        state = res.nextState;
        placedTrade = res.placed;
        dirty = true;
      }
    }

    // 5. Log all 5 shadow strategies silently for head-to-head learning
    if (feed.upcomingMatches.length > 0) {
      const withShadow = recordShadowWave(state, {
        provider,
        upcomingMatches: feed.upcomingMatches,
        calibration: feed.calibration,
        rngBrain: feed.rngBrain,
        learnedPenaltyMap: penaltyMap,
        roundId: placedTrade?.roundId,
        nowMs,
      });
      if (withShadow.shadowEntries.length !== state.shadowEntries.length) {
        state = withShadow;
        dirty = true;
      }
    }

    meta.lastTickIso = new Date(nowMs).toISOString();

    if (placedTrade) {
      const booking = await attachRealBookingCode(provider, placedTrade);
      meta.lastRoundName = placedTrade.roundName;
      meta.lastOdds = booking.liveTotalOdds ?? placedTrade.totalOdds;
      meta.lastBookingCode = booking.bookingCode;
      meta.lastShareUrl = booking.shareUrl;
      meta.lastBookedAtIso = new Date(nowMs).toISOString();
      meta.lastWaveStartIso = placedTrade.startTimeIso || null;
      meta.lastLegs = booking.legs;
      dirty = true;

      if (booking.bookingCode || booking.shareUrl) {
        const idx = state.trades.findIndex((t) => t.id === placedTrade!.id);
        if (idx !== -1) {
          const nextTrades = [...state.trades];
          nextTrades[idx] = {
            ...nextTrades[idx],
            coPilot: {
              status: "ready",
              bookingCode: booking.bookingCode,
              shareUrl: booking.shareUrl ?? "",
              liveTotalOdds: booking.liveTotalOdds ?? placedTrade.totalOdds,
              recommendedStake: placedTrade.stake,
              legs: booking.legs.map((l) => ({
                fixture: l.fixture,
                label: l.label,
                odds: l.odds,
                leagueName: l.leagueName,
                playUrl: l.playUrl,
              })),
              preparedAtIso: new Date(nowMs).toISOString(),
            },
          };
          state = { ...state, trades: nextTrades };
        }
      }
    }

    store.labs[provider] = state;
    if (dirty) {
      await flushState(true);
    }
  } catch (err) {
    console.warn(`[AutoBook:${provider}] Background tick error:`, err instanceof Error ? err.message : err);
  } finally {
    inFlight[provider] = false;
    syncingFlag[provider] = false;
  }
}

export function getAutoBookStatus(provider: PaperTraderProvider): AutoBookStatusSnapshot {
  ensureLoaded();
  const state = store.labs[provider];
  const meta = store.meta[provider];
  const stats = computePaperStats(state);
  const latestTrade = state.trades[0];

  return {
    provider,
    enabled: state.config.enabled,
    running: state.config.enabled && !state.pauseReason,
    syncing: syncingFlag[provider],
    targetOdds: state.config.targetOdds,
    mode: state.config.mode,
    bankroll: state.bankroll,
    dayPnl: state.dayPnl,
    wonCount: stats.wonCount,
    lostCount: stats.lostCount,
    openCount: stats.openCount,
    lossStreak: state.lossStreak,
    pauseReason: state.pauseReason,
    lastRoundName: meta.lastRoundName ?? latestTrade?.roundName ?? null,
    lastOdds: meta.lastOdds ?? latestTrade?.totalOdds ?? null,
    lastBookingCode: meta.lastBookingCode ?? latestTrade?.coPilot?.bookingCode ?? null,
    lastShareUrl: meta.lastShareUrl ?? latestTrade?.coPilot?.shareUrl ?? null,
    lastBookedAtIso: meta.lastBookedAtIso ?? latestTrade?.createdAtIso ?? null,
    lastWaveStartIso: meta.lastWaveStartIso ?? latestTrade?.startTimeIso ?? null,
    lastLegs: meta.lastLegs,
    lastTickIso: meta.lastTickIso,
    lastActionNote: state.lastActionNote,
  };
}

export async function getAutoBookStatusAsync(
  provider: PaperTraderProvider,
): Promise<AutoBookStatusSnapshot> {
  await hydrateAutoBookState();
  const state = store.labs[provider];
  const meta = store.meta[provider];
  if (isServerlessRuntime() && state.config.enabled && !state.pauseReason && !inFlight[provider]) {
    const nowMs = Date.now();
    const lastTickMs = meta.lastTickIso ? Date.parse(meta.lastTickIso) : 0;
    const lastWaveMs = meta.lastWaveStartIso ? Date.parse(meta.lastWaveStartIso) : NaN;
    const stale = !lastTickMs || nowMs - lastTickMs >= 18_000;
    const waveStarted = Number.isFinite(lastWaveMs) && nowMs >= lastWaveMs - 1_000;
    if (stale || waveStarted) {
      await runAutoBookTick(provider, { forceRefresh: waveStarted || !lastTickMs });
    }
  }
  return getAutoBookStatus(provider);
}

export function setAutoBookEnabled(
  provider: PaperTraderProvider,
  enabled: boolean,
  patch?: {
    targetOdds?: unknown;
    mode?: unknown;
    stakeAmount?: unknown;
    refreshFirst?: boolean;
  },
): AutoBookStatusSnapshot {
  ensureLoaded();
  const prev = store.labs[provider];
  const nextCfg = {
    ...prev.config,
    enabled,
    lab: provider,
    labAutoTuning: true,
    regimeProtection: true,
    strategyMode: "best_live" as const,
  };

  if (patch) {
    const rawTarget = Number(patch.targetOdds);
    if (BOOK_ODDS_TARGETS.includes(rawTarget as BookOddsTarget)) {
      nextCfg.targetOdds = rawTarget as BookOddsTarget;
    }
    if (patch.mode === "low" || patch.mode === "big") {
      nextCfg.mode = patch.mode;
    }
    const rawStake = Number(patch.stakeAmount);
    if (Number.isFinite(rawStake) && rawStake >= 10 && rawStake <= 10_000_000) {
      nextCfg.stakeAmount = roundMoney(rawStake);
    }
  }

  store.labs[provider] = {
    ...prev,
    config: nextCfg,
    pauseReason: enabled ? null : prev.pauseReason,
    lossStreak: enabled && prev.pauseReason ? 0 : prev.lossStreak,
    lastActionNote: enabled
      ? `AutoBook running on ${provider === "bang" ? "Bang Lab" : "Pawa Lab"}.`
      : "AutoBook stopped.",
  };
  flushToDisk();

  if (enabled) {
    // Immediately pull fresh past settled scores, calibration & newly open round before booking
    syncingFlag[provider] = true;
    void runAutoBookTick(provider, { forceRefresh: patch?.refreshFirst !== false });
  }

  return getAutoBookStatus(provider);
}

export async function setAutoBookEnabledAsync(
  provider: PaperTraderProvider,
  enabled: boolean,
  patch?: {
    targetOdds?: unknown;
    mode?: unknown;
    stakeAmount?: unknown;
    refreshFirst?: boolean;
  },
): Promise<AutoBookStatusSnapshot> {
  await hydrateAutoBookState();
  const prev = store.labs[provider];
  const nextCfg = {
    ...prev.config,
    enabled,
    lab: provider,
    labAutoTuning: true,
    regimeProtection: true,
    strategyMode: "best_live" as const,
  };

  if (patch) {
    const rawTarget = Number(patch.targetOdds);
    if (BOOK_ODDS_TARGETS.includes(rawTarget as BookOddsTarget)) {
      nextCfg.targetOdds = rawTarget as BookOddsTarget;
    }
    if (patch.mode === "low" || patch.mode === "big") {
      nextCfg.mode = patch.mode;
    }
    const rawStake = Number(patch.stakeAmount);
    if (Number.isFinite(rawStake) && rawStake >= 10 && rawStake <= 10_000_000) {
      nextCfg.stakeAmount = roundMoney(rawStake);
    }
  }

  store.labs[provider] = {
    ...prev,
    config: nextCfg,
    pauseReason: enabled ? null : prev.pauseReason,
    lossStreak: enabled && prev.pauseReason ? 0 : prev.lossStreak,
    lastActionNote: enabled
      ? `AutoBook running on ${provider === "bang" ? "Bang Lab" : "Pawa Lab"}.`
      : "AutoBook stopped.",
  };
  await flushState(true);

  if (enabled) {
    syncingFlag[provider] = true;
    if (isServerlessRuntime()) {
      await runAutoBookTick(provider, { forceRefresh: patch?.refreshFirst !== false });
    } else {
      void runAutoBookTick(provider, { forceRefresh: patch?.refreshFirst !== false });
    }
  }

  return getAutoBookStatus(provider);
}

export async function runAutoBookCronTick(opts?: {
  provider?: PaperTraderProvider | "all";
  force?: boolean;
}): Promise<{
  ok: true;
  skipped: boolean;
  reason?: string;
  ran: PaperTraderProvider[];
  statuses: Partial<Record<PaperTraderProvider, AutoBookStatusSnapshot>>;
}> {
  await hydrateAutoBookState(true);
  const candidates: PaperTraderProvider[] =
    opts?.provider === "pawa" || opts?.provider === "bang"
      ? [opts.provider]
      : ["pawa", "bang"];

  const dueProviders = candidates.filter(
    (p) => opts?.force === true || (store.labs[p].config.enabled && !store.labs[p].pauseReason),
  );

  if (dueProviders.length === 0) {
    return {
      ok: true,
      skipped: true,
      reason: "AutoBook is off on requested labs.",
      ran: [],
      statuses: {},
    };
  }

  const ran: PaperTraderProvider[] = [];
  const statuses: Partial<Record<PaperTraderProvider, AutoBookStatusSnapshot>> = {};
  for (const p of dueProviders) {
    await runAutoBookTick(p, { forceRefresh: true });
    ran.push(p);
    statuses[p] = getAutoBookStatus(p);
  }

  return {
    ok: true,
    skipped: false,
    ran,
    statuses,
  };
}

export function startAutoBookBackgroundWorker(): void {
  ensureLoaded();
  if (workerTimer) return;

  const bootTimer = setTimeout(() => {
    void (async () => {
      await hydrateAutoBookState();
      await runAutoBookTick("pawa", { forceRefresh: store.labs.pawa.config.enabled });
      await runAutoBookTick("bang", { forceRefresh: store.labs.bang.config.enabled });
    })();
  }, 12_000);
  if (typeof bootTimer.unref === "function") {
    bootTimer.unref();
  }

  workerTimer = setInterval(() => {
    void runAutoBookTick("pawa");
    void runAutoBookTick("bang");
  }, ACTIVE_TICK_INTERVAL_MS);

  if (typeof workerTimer.unref === "function") {
    workerTimer.unref();
  }
}
