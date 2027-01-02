import {
  isRemoteKvConfigured,
  isServerlessRuntime,
  readDataFileTextSync,
  remoteKvGetJson,
  remoteKvSetJson,
  writeDataAtomicAsync,
  writeDataAtomicSync,
} from "./runtime-storage.ts";
import { autoTrainCalibration } from "./auto-train.ts";
import { runSelfAudit } from "./self-audit.ts";
import type {
  BangMarketRef,
  ExtraMarketGroup,
  ExtraMarketGroupId,
  ExtraMarketOutcome,
  HtFtCode,
  VirtualHtFtPrice,
  VirtualPreMatchPattern,
  VirtualPreMatchTraits,
  VirtualRngBrain,
  VirtualRoundSummary,
  VirtualSettledMatch,
  VirtualUpcomingMatch,
} from "../src/lib/virtual-api.ts";
import { buildRngBrain, type VirtualOddsSnapshot } from "./virtual-service.ts";
import {
  buildHistoryRatings,
  buildPoissonFromLambdas,
  buildSpvPatterns,
  solveMarketLambdas,
  toHtFtCode,
  toResultCode,
  type SpvLeagueStat,
  type SpvSettledMatch,
} from "./spv-service.ts";
import {
  findAllTttTwinPicks,
  findFullOddsBest100Pick,
  prepareFullOddsTwinPool,
  type FullOddsSettledTwin,
} from "./full-odds-twins.ts";
import {
  buildBook100FromArchivedSettled,
  buildBook100WavePlan,
  buildBook10Over35FromArchivedSettled,
  buildBook10Over35WavePlan,
  buildBookCalibrationProfile,
  getBookTargetSolveOdds,
  gradeBook100Leg,
  resolveBookOddsTarget,
  type Book100Mode,
  type Book100RoundHistoryItem,
  type BookCalibrationProfile,
  type BookOddsTarget,
  type SettledExtraCalibrationLegInput,
  BOOK_ODDS_TARGETS,
} from "../src/lib/bang-book100.ts";
import {
  buildEngineAuditReport,
  type BookEngineAuditReport,
} from "../src/lib/book-engine-audit.ts";
import {
  buildBook100Scoreboard,
  type Book100Scoreboard,
} from "../src/lib/book100-scoreboard.ts";

const BANG_API_BASE = "https://bet-api.bangbet.com/api/bet";
const BANG_HUB_URL = "https://www.bangbet.com/ng/virtual";
const BANG_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-NG,en-US;q=0.9,en;q=0.8",
  "Content-Type": "application/json",
  Origin: "https://www.bangbet.com",
  Referer: "https://www.bangbet.com/ng/virtual",
};

const HISTORY_FILE = "bang-virtual-history.json";
const PENDING_FILE = "bang-pending-odds.json";
const BANG_RNG_BRAIN_STATE_FILE = "bang-rng-brain-state.json";
const BOOK100_HISTORY_FILE = "bang-book100-history.json";
const SNAPSHOT_FILE = "bang-lab-snapshot.json";
const CACHE_TTL_MS = 35_000;
const COLLECT_INTERVAL_MS = 45_000;
const MAX_ODDS_FETCH = 72;
const ODDS_BATCH_SIZE = 12;
const MAX_SETTLED = 12_000; // training data retention (2026-12-31)
const MAX_PENDING_SNAPSHOTS = 1_200;
const MAX_BOOK100_ROUNDS = 400; // Phase 2: longer live record for the scoreboard
const BOOK_ALGO_VERSION = 25; // Book 2/3/4/5/10 focus (2027-01-01)
const PENDING_EXPIRE_MS = 60 * 60_000;
const POLL_MAX_PER_TICK = 36;
const POLL_BATCH_SIZE = 8;
const solvedWaveMatchCounts = new Map<string, number>();

interface BangHistoryStore {
  updatedAt: string;
  settled: SpvSettledMatch[];
}

interface RawBangMatch {
  id?: string;
  name?: string;
  sportId?: string;
  categoryId?: string;
  producer?: number;
  scheduledTime?: number;
  scheduledDate?: string;
  homeTeamName?: string;
  awayTeamName?: string;
  tournamentId?: string;
  tournamentName?: string;
  matchStatus?: string;
  homeScore?: number | null;
  awayScore?: number | null;
  periodScores?: string;
  shortCode?: number;
}

interface RawBangOutcome {
  id?: string;
  desc?: string;
  odds?: number | string;
  active?: boolean;
  outcomeActive?: boolean;
  marketActive?: boolean;
  matchActive?: boolean;
}

interface RawBangSubMarket {
  id?: string;
  specifiers?: string;
  specifiersKeys?: string;
  outcomes?: RawBangOutcome[];
}

interface RawBangMarketGroup {
  id?: string;
  name?: string;
  markets?: RawBangSubMarket[];
}

interface RawBangOddsResponse {
  result?: number;
  data?: RawBangMatch & {
    marketList?: RawBangMarketGroup[];
  };
}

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
  upcomingRounds: VirtualRoundSummary[];
  allUpcomingCount: number;
  settledMatches: SpvSettledMatch[];
  preMatchPatterns: VirtualPreMatchPattern[];
  rngBrain: VirtualRngBrain;
  bookCalibration: BookCalibrationProfile;
  book100Rounds: Book100RoundHistoryItem[];
  book100Scoreboard?: Book100Scoreboard;
}

interface PendingSnapshot {
  eventId: string;
  leagueId: string;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  estimateStartTime: number;
  preOdds1X2: { home: number; draw: number; away: number } | null;
  preOddsDc: { dc1X: number; dcX2: number; dc12: number } | null;
  preOddsO15: { over: number; under: number } | null;
  preOddsOu25: { over: number; under: number } | null;
  preOddsO35: { over: number; under: number } | null;
  preOddsBtts: { yes: number; no: number } | null;
  preOddsHtFt: Partial<Record<HtFtCode, number>> | null;
  closeOdds1X2?: { home: number; draw: number; away: number } | null;
  closeOddsOu25?: { over: number; under: number } | null;
  closeOddsO35?: { over: number; under: number } | null;
  closeOddsBtts?: { yes: number; no: number } | null;
  capturedAtMs: number;
}

const HTFT_ID_MAP: Record<string, HtFtCode> = {
  "418": "1/1",
  "420": "1/X",
  "422": "1/2",
  "424": "X/1",
  "426": "X/X",
  "428": "X/2",
  "430": "2/1",
  "432": "2/X",
  "434": "2/2",
};

function parseOdd(v: number | string | undefined): number | null {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 1.01 || n > 100) return null;
  return Math.round(n * 100) / 100;
}

function normThree(o1: number, ox: number, o2: number): { home: number; draw: number; away: number } {
  const s = 1 / o1 + 1 / ox + 1 / o2;
  return {
    home: Math.round(((1 / o1) / s) * 1000) / 10,
    draw: Math.round(((1 / ox) / s) * 1000) / 10,
    away: Math.round(((1 / o2) / s) * 1000) / 10,
  };
}

function normTwo(o1: number, o2: number): [number, number] {
  const s = 1 / o1 + 1 / o2;
  return [
    Math.round(((1 / o1) / s) * 1000) / 10,
    Math.round(((1 / o2) / s) * 1000) / 10,
  ];
}

function parseHtFromPeriodScores(raw: string | undefined): [number, number] | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("[")) {
    try {
      const periods = JSON.parse(trimmed) as Array<{
        period?: string;
        periodNumber?: number;
        homeScore?: number | string | null;
        awayScore?: number | string | null;
      }>;
      if (Array.isArray(periods)) {
        const h1 =
          periods.find(
            (p) =>
              String(p?.period ?? "").toUpperCase() === "H1" ||
              Number(p?.periodNumber) === 1,
          ) ?? periods[0];
        if (h1 && h1.homeScore !== null && h1.homeScore !== undefined && h1.awayScore !== null && h1.awayScore !== undefined) {
          const hs = Number(h1.homeScore);
          const as = Number(h1.awayScore);
          if (Number.isFinite(hs) && Number.isFinite(as)) {
            return [hs, as];
          }
        }
      }
    } catch {
      // Fall through to legacy regex
    }
  }
  const m = trimmed.match(/(\d+)\s*:\s*(\d+)/);
  if (!m) return null;
  return [Number(m[1]) || 0, Number(m[2]) || 0];
}

function loadHistory(): BangHistoryStore {
  try {
    const raw = readDataFileTextSync(HISTORY_FILE);
    if (!raw) {
      return { updatedAt: new Date().toISOString(), settled: [] };
    }
    const parsed = JSON.parse(raw) as Partial<BangHistoryStore>;
    return {
      updatedAt:
        typeof parsed.updatedAt === "string"
          ? parsed.updatedAt
          : new Date().toISOString(),
      settled: Array.isArray(parsed.settled) ? parsed.settled : [],
    };
  } catch {
    return { updatedAt: new Date().toISOString(), settled: [] };
  }
}

function saveHistory(store: BangHistoryStore): void {
  writeDataAtomicSync(HISTORY_FILE, JSON.stringify(store));
}

function loadPendingMap(): Map<string, PendingSnapshot> {
  const map = new Map<string, PendingSnapshot>();
  try {
    const text = readDataFileTextSync(PENDING_FILE);
    if (!text) return map;
    const raw = JSON.parse(text) as unknown;
    const entries = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object"
        ? Object.values(raw as Record<string, PendingSnapshot>)
        : [];
    const nowMs = Date.now();
    for (const item of entries) {
      if (
        item &&
        typeof item === "object" &&
        typeof (item as PendingSnapshot).eventId === "string" &&
        typeof (item as PendingSnapshot).estimateStartTime === "number" &&
        nowMs - (item as PendingSnapshot).estimateStartTime <= PENDING_EXPIRE_MS * 2
      ) {
        map.set((item as PendingSnapshot).eventId, item as PendingSnapshot);
      }
    }
  } catch {
    // Start fresh if corrupted
  }
  return map;
}

function savePendingMap(map: Map<string, PendingSnapshot>): void {
  writeDataAtomicSync(PENDING_FILE, JSON.stringify([...map.values()]));
}

interface SavedBook100Round {
  roundId: string;
  roundName: string;
  startTimeMs: number;
  startTimeIso: string;
  mode: Book100Mode;
  targetOdds: BookOddsTarget;
  variant?: "over35";
  legs: BangBookSelectionInput[];
  totalOdds: number;
  winProbPct: number;
  wasBooked: boolean;
  bookingCode?: string | null;
  shareUrl?: string | null;
  source: "live" | "booked" | "archived";
  updatedAtMs: number;
  createdAtMs?: number;
  algoVersion?: number;
}

function makeBook100StoreKey(
  roundId: string,
  mode: Book100Mode = "low",
  targetOdds: BookOddsTarget = 10,
  variant?: "over35",
): string {
  return `${roundId}:${mode}:${targetOdds}${variant === "over35" ? ":over35" : ""}`;
}

function loadBook100Store(): Map<string, SavedBook100Round> {
  const map = new Map<string, SavedBook100Round>();
  try {
    const text = readDataFileTextSync(BOOK100_HISTORY_FILE);
    if (!text) return map;
    const raw = JSON.parse(text) as unknown;
    const entries = Array.isArray(raw) ? raw : [];
    for (const item of entries) {
      if (
        item &&
        typeof item === "object" &&
        typeof (item as SavedBook100Round).roundId === "string" &&
        Array.isArray((item as SavedBook100Round).legs)
      ) {
        const rec = item as SavedBook100Round;
        if ((rec.targetOdds as number) === 1.5 || (rec.targetOdds as number) > 10) continue; // removed targets
        if (!rec.mode) {
          rec.mode = "low";
        }
        if (!rec.targetOdds) {
          rec.targetOdds = resolveBookOddsTarget(rec.totalOdds);
        }
        const variant = rec.variant === "over35" ? ("over35" as const) : undefined;
        rec.variant = variant;
        map.set(makeBook100StoreKey(rec.roundId, rec.mode, rec.targetOdds, variant), rec);
      }
    }
  } catch {
    // Non-fatal
  }
  hydrateBook100StoreFromKv(map);
  return map;
}

const BOOK100_KV_KEY = "acepredict:bang-book100-history:v1";
let book100KvHydrateStarted = false;

/** Phase 2: merge the durable KV copy into memory (serverless /tmp is
 *  ephemeral). Booked/live records win over archived reconstructions. */
function hydrateBook100StoreFromKv(map: Map<string, SavedBook100Round>): void {
  if (book100KvHydrateStarted || !isRemoteKvConfigured()) return;
  book100KvHydrateStarted = true;
  void remoteKvGetJson<SavedBook100Round[]>(BOOK100_KV_KEY)
    .then((remote) => {
      if (!Array.isArray(remote)) return;
      for (const rec of remote) {
        if (!rec?.roundId || !Array.isArray(rec.legs)) continue;
        if ((rec.targetOdds as number) === 1.5 || (rec.targetOdds as number) > 10) continue; // removed targets
        const key = makeBook100StoreKey(
          rec.roundId,
          rec.mode || "low",
          rec.targetOdds || 100,
          rec.variant === "over35" ? "over35" : undefined,
        );
        const existing = map.get(key);
        const rank = (r: SavedBook100Round) =>
          (r.wasBooked ? 3 : r.source === "live" ? 2 : 1) * 1e15 + (r.updatedAtMs || 0);
        if (!existing || rank(rec) > rank(existing)) map.set(key, rec);
      }
    })
    .catch(() => undefined);
}

function saveBook100Store(map: Map<string, SavedBook100Round>): void {
  try {
    const trimmed = [...map.values()]
      .sort((a, b) => (b.startTimeMs || 0) - (a.startTimeMs || 0))
      .slice(0, MAX_BOOK100_ROUNDS * 11);
    map.clear();
    for (const r of trimmed) {
      if (!r.mode) r.mode = "low";
      if (!r.targetOdds) {
        r.targetOdds = resolveBookOddsTarget(r.totalOdds);
      }
      const variant = r.variant === "over35" ? ("over35" as const) : undefined;
      r.variant = variant;
      map.set(makeBook100StoreKey(r.roundId, r.mode, r.targetOdds, variant), r);
    }
    writeDataAtomicSync(BOOK100_HISTORY_FILE, JSON.stringify(trimmed));
    if (isRemoteKvConfigured()) {
      void remoteKvSetJson(BOOK100_KV_KEY, trimmed).catch(() => undefined);
    }
  } catch {
    // Non-fatal
  }
}

function findSavedBook100Round(
  store: Map<string, SavedBook100Round>,
  roundId: string,
  matchIds: string[],
  roundStartMs: number,
  mode: Book100Mode = "low",
  targetOdds: BookOddsTarget = 10,
  variant?: "over35",
): SavedBook100Round | null {
  const normVariant = variant === "over35" ? "over35" : undefined;
  const direct = store.get(makeBook100StoreKey(roundId, mode, targetOdds, normVariant));
  if (direct) return direct;
  if (targetOdds === 10 && !normVariant) {
    const legacyDirect = store.get(`${roundId}:${mode}`) || store.get(roundId);
    if (
      legacyDirect &&
      legacyDirect.variant !== "over35" &&
      (legacyDirect.mode === mode || (!legacyDirect.mode && mode === "low"))
    ) {
      return legacyDirect;
    }
  }
  const idSet = new Set(matchIds);
  for (const rec of store.values()) {
    if ((rec.mode || "low") !== mode) continue;
    if ((rec.targetOdds ?? 100) !== targetOdds) continue;
    if ((rec.variant === "over35" ? "over35" : undefined) !== normVariant) continue;
    let overlap = 0;
    for (const leg of rec.legs) {
      if (idSet.has(leg.matchId)) overlap += 1;
    }
    if (overlap >= 2) return rec;
    if (overlap >= 1 && Math.abs((rec.startTimeMs || 0) - roundStartMs) <= 15_000) {
      return rec;
    }
  }
  return null;
}

function gradeSavedBook100Round(
  rec: SavedBook100Round,
  settledById: Map<string, SpvSettledMatch>,
  canonicalRoundId: string,
  canonicalRoundName: string,
  canonicalStartIso: string,
): Book100RoundHistoryItem {
  const legs = rec.legs.map((leg) => gradeBook100Leg(leg, settledById.get(leg.matchId)));
  const hitsCount = legs.filter((l) => l.status === "hit").length;
  const missesCount = legs.filter((l) => l.status === "miss").length;
  const settledLegsCount = legs.filter((l) => l.status !== "pending").length;
  const status: Book100RoundHistoryItem["status"] =
    missesCount > 0
      ? "lost"
      : legs.length > 0 && settledLegsCount === legs.length && hitsCount === legs.length
        ? "won"
        : "pending";
  return {
    roundId: canonicalRoundId,
    roundName: canonicalRoundName || rec.roundName,
    startTimeIso: canonicalStartIso || rec.startTimeIso,
    mode: rec.mode || "low",
    targetOdds:
      rec.targetOdds ||
      (rec.totalOdds >= 10
              ? 10
              : rec.totalOdds >= 5
                ? 5
                : 2),
    ...(rec.variant === "over35" ? { variant: "over35" as const } : {}),
    totalOdds: rec.totalOdds,
    winProbPct: rec.winProbPct,
    wasBooked: Boolean(rec.wasBooked),
    bookingCode: rec.bookingCode ?? null,
    shareUrl: rec.shareUrl ?? null,
    source: rec.source,
    algoVersion: rec.algoVersion,
    createdAtMs: rec.createdAtMs ?? rec.updatedAtMs,
    recordedAtMs: rec.updatedAtMs,
    status,
    settledLegsCount,
    hitsCount,
    missesCount,
    totalLegsCount: legs.length,
    legs,
  };
}

async function postJson<T>(url: string, body: unknown, timeoutMs = 8_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: BANG_HEADERS,
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

interface TeamTotalLine {
  line: number;
  overProbPct: number;
}

interface ParsedBangMarkets {
  odds1X2: { home: number; draw: number; away: number } | null;
  probs1X2: { home: number; draw: number; away: number } | null;
  doubleChance: { dc1X: number; dcX2: number; dc12: number } | null;
  btts: { yes: number; no: number; yesProbPct: number } | null;
  totals: VirtualUpcomingMatch["totals"];
  homeTotals: TeamTotalLine[];
  awayTotals: TeamTotalLine[];
  htTotals: TeamTotalLine[];
  htProbs1X2: { home: number; draw: number; away: number } | null;
  highHalfProbs: { first: number; second: number; equal: number } | null;
  htFtOdds: Map<HtFtCode, number>;
  htFtMarketProbs: Map<HtFtCode, number>;
  over25ProbPct: number | null;
}

function parseLineNumber(spec: string | undefined): number | null {
  const m = String(spec ?? "").match(/total=([0-9.]+)/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  // Keep only standard half-integer lines (0.5, 1.5, 2.5, 3.5, 4.5) for clean Poisson math
  const frac = Math.abs(n - Math.floor(n) - 0.5);
  return frac < 0.01 ? n : null;
}

function parseMarkets(
  marketList: RawBangMarketGroup[] | undefined,
): ParsedBangMarkets {
  let odds1X2: { home: number; draw: number; away: number } | null = null;
  let probs1X2: { home: number; draw: number; away: number } | null = null;
  let doubleChance: { dc1X: number; dcX2: number; dc12: number } | null = null;
  let btts: { yes: number; no: number; yesProbPct: number } | null = null;
  const totals: VirtualUpcomingMatch["totals"] = [];
  const homeTotals: TeamTotalLine[] = [];
  const awayTotals: TeamTotalLine[] = [];
  const htTotals: TeamTotalLine[] = [];
  let htProbs1X2: { home: number; draw: number; away: number } | null = null;
  let highHalfProbs: { first: number; second: number; equal: number } | null = null;
  const htFtOdds = new Map<HtFtCode, number>();
  const htFtMarketProbs = new Map<HtFtCode, number>();
  let over25ProbPct: number | null = null;

  for (const grp of marketList ?? []) {
    const gid = String(grp.id ?? "");
    const subs = grp.markets ?? [];

    if (gid === "1") {
      const outs = subs[0]?.outcomes ?? [];
      const h = parseOdd(outs.find((o) => String(o.id) === "1")?.odds);
      const d = parseOdd(outs.find((o) => String(o.id) === "2")?.odds);
      const a = parseOdd(outs.find((o) => String(o.id) === "3")?.odds);
      if (h && d && a) {
        odds1X2 = { home: h, draw: d, away: a };
        probs1X2 = normThree(h, d, a);
      }
      continue;
    }

    if (gid === "10") {
      const outs = subs[0]?.outcomes ?? [];
      const d1x = parseOdd(outs.find((o) => String(o.id) === "9")?.odds);
      const d12 = parseOdd(outs.find((o) => String(o.id) === "10")?.odds);
      const dx2 = parseOdd(outs.find((o) => String(o.id) === "11")?.odds);
      if (d1x && dx2 && d12) {
        doubleChance = { dc1X: d1x, dcX2: dx2, dc12: d12 };
      }
      continue;
    }

    if (gid === "29") {
      const outs = subs[0]?.outcomes ?? [];
      const yes = parseOdd(outs.find((o) => String(o.id) === "74")?.odds);
      const no = parseOdd(outs.find((o) => String(o.id) === "76")?.odds);
      if (yes && no) {
        const [pYes] = normTwo(yes, no);
        btts = { yes, no, yesProbPct: pYes };
      }
      continue;
    }

    if (gid === "18") {
      for (const sub of subs) {
        const lineNum = parseLineNumber(sub.specifiers);
        if (lineNum === null) continue;
        const line = String(lineNum);
        if (!["1.5", "2.5", "3.5", "4.5"].includes(line)) continue;
        const outs = sub.outcomes ?? [];
        const over = parseOdd(outs.find((o) => String(o.id) === "12")?.odds);
        const under = parseOdd(outs.find((o) => String(o.id) === "13")?.odds);
        if (over && under) {
          const [pOver] = normTwo(over, under);
          if (line === "2.5") over25ProbPct = pOver;
          totals.push({
            line,
            over,
            under,
            overProbPct: pOver,
          });
        }
      }
      continue;
    }

    if (gid === "19" || gid === "20" || gid === "68") {
      const target = gid === "19" ? homeTotals : gid === "20" ? awayTotals : htTotals;
      for (const sub of subs) {
        const lineNum = parseLineNumber(sub.specifiers);
        if (lineNum === null) continue;
        const outs = sub.outcomes ?? [];
        const over = parseOdd(outs.find((o) => String(o.id) === "12")?.odds);
        const under = parseOdd(outs.find((o) => String(o.id) === "13")?.odds);
        if (over && under) {
          const [pOver] = normTwo(over, under);
          target.push({ line: lineNum, overProbPct: pOver });
        }
      }
      continue;
    }

    if (gid === "60") {
      const outs = subs[0]?.outcomes ?? [];
      const h = parseOdd(outs.find((o) => String(o.id) === "1")?.odds);
      const d = parseOdd(outs.find((o) => String(o.id) === "2")?.odds);
      const a = parseOdd(outs.find((o) => String(o.id) === "3")?.odds);
      if (h && d && a) {
        htProbs1X2 = normThree(h, d, a);
      }
      continue;
    }

    if (gid === "52") {
      const outs = subs[0]?.outcomes ?? [];
      const f = parseOdd(outs.find((o) => String(o.id) === "436")?.odds);
      const s = parseOdd(outs.find((o) => String(o.id) === "438")?.odds);
      const eq = parseOdd(outs.find((o) => String(o.id) === "440")?.odds);
      if (f && s && eq) {
        const p = normThree(f, s, eq);
        highHalfProbs = { first: p.home, second: p.draw, equal: p.away };
      }
      continue;
    }

    if (gid === "47") {
      for (const o of subs[0]?.outcomes ?? []) {
        const code = HTFT_ID_MAP[String(o.id ?? "")];
        const price = parseOdd(o.odds);
        if (code && price) {
          htFtOdds.set(code, price);
        }
      }
    }
  }

  // Vig-free probabilities from Bangbet HT/FT market odds (group 47)
  if (htFtOdds.size >= 6) {
    let invSum = 0;
    for (const odd of htFtOdds.values()) invSum += 1 / odd;
    if (invSum > 0) {
      for (const [code, odd] of htFtOdds.entries()) {
        htFtMarketProbs.set(code, Math.round(((1 / odd) / invSum) * 1000) / 10);
      }
    }
  }

  totals.sort((a, b) => Number(a.line) - Number(b.line));
  return {
    odds1X2,
    probs1X2,
    doubleChance,
    btts,
    totals,
    homeTotals,
    awayTotals,
    htTotals,
    htProbs1X2,
    highHalfProbs,
    htFtOdds,
    htFtMarketProbs,
    over25ProbPct,
  };
}

// ---------------------------------------------------------------------------
// Full 23-Market Bangbet Extra Scanner (exact Poisson + Bangbet Hist %)
// ---------------------------------------------------------------------------

const BANG_EXTRA_MAX_FT = 8;
const BANG_EXTRA_MAX_HALF = 6;
const BANG_DC_RHO = 0.115;

function poisPmf(k: number, lam: number): number {
  const safe = Math.max(0.01, lam);
  let f = 1;
  for (let i = 2; i <= k; i += 1) f *= i;
  return (Math.pow(safe, k) * Math.exp(-safe)) / f;
}

function buildMatrix(
  lamH: number,
  lamA: number,
  maxG: number,
  useDc: boolean,
  dixonRho = BANG_DC_RHO,
  drawScale = 1.0,
): number[][] {
  const hP = Array.from({ length: maxG + 1 }, (_, i) => poisPmf(i, lamH));
  const aP = Array.from({ length: maxG + 1 }, (_, i) => poisPmf(i, lamA));
  const mat: number[][] = [];
  let sum = 0;
  for (let h = 0; h <= maxG; h += 1) {
    const row: number[] = [];
    for (let a = 0; a <= maxG; a += 1) {
      let p = hP[h] * aP[a];
      if (useDc) {
        if (h === 0 && a === 0) p *= Math.max(0.05, 1 - lamH * lamA * dixonRho);
        else if (h === 0 && a === 1) p *= Math.max(0.05, 1 + lamH * dixonRho);
        else if (h === 1 && a === 0) p *= Math.max(0.05, 1 + lamA * dixonRho);
        else if (h === 1 && a === 1) p *= Math.max(0.05, 1 - dixonRho);
        if (h === a && drawScale !== 1.0) p *= drawScale;
      }
      row.push(p);
      sum += p;
    }
    mat.push(row);
  }
  if (sum > 0) {
    for (let h = 0; h <= maxG; h += 1) {
      for (let a = 0; a <= maxG; a += 1) {
        mat[h][a] /= sum;
      }
    }
  }
  return mat;
}

function ouFairProb(dist: number[], line: number, isOver: boolean): number {
  const evalSingle = (ln: number): number => {
    let win = 0;
    let loss = 0;
    for (let g = 0; g < dist.length; g += 1) {
      if (isOver) {
        if (g > ln) win += dist[g];
        else if (g < ln) loss += dist[g];
      } else {
        if (g < ln) win += dist[g];
        else if (g > ln) loss += dist[g];
      }
    }
    return win + loss > 0 ? win / (win + loss) : 0.5;
  };
  const frac = Math.abs(line - Math.floor(line));
  if (Math.abs(frac - 0.25) < 0.01) {
    return (evalSingle(line - 0.25) + evalSingle(line + 0.25)) / 2;
  }
  if (Math.abs(frac - 0.75) < 0.01) {
    return (evalSingle(line - 0.25) + evalSingle(line + 0.25)) / 2;
  }
  return evalSingle(line);
}

function ahFairProb(mat: number[][], hcp: number, isHome: boolean): number {
  const evalSingle = (line: number): number => {
    let win = 0;
    let loss = 0;
    for (let h = 0; h < mat.length; h += 1) {
      for (let a = 0; a < mat[h].length; a += 1) {
        const diff = isHome ? h - a + line : a - h - line;
        if (diff > 1e-6) win += mat[h][a];
        else if (diff < -1e-6) loss += mat[h][a];
      }
    }
    return win + loss > 0 ? win / (win + loss) : 0.5;
  };
  const absFrac = Math.abs(hcp - Math.trunc(hcp));
  if (Math.abs(absFrac - 0.25) < 0.01 || Math.abs(absFrac - 0.75) < 0.01) {
    return (evalSingle(hcp - 0.25) + evalSingle(hcp + 0.25)) / 2;
  }
  return evalSingle(hcp);
}

function parseNumericSpec(spec: string | undefined, key: string): number | null {
  const re = new RegExp(`${key}=(-?[0-9.]+)`, "i");
  const m = String(spec ?? "").match(re);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function parseEuHcpSpec(spec: string | undefined): [number, number] | null {
  const m = String(spec ?? "").match(/hcp=(-?\d+):(-?\d+)/i);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

function r1(v: number): number {
  return Math.round(v * 10) / 10;
}

function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

function makeExtraOutcome(
  key: string,
  label: string,
  odds: number,
  prob01: number,
  histPct?: number | null,
  line?: string,
  bangRef?: BangMarketRef,
): ExtraMarketOutcome | null {
  if (!(odds > 1.01 && odds <= 100)) return null;
  const clamped = Math.max(0.002, Math.min(0.995, prob01));
  const modelProbPct = r1(clamped * 100);
  const impliedPct = r1((1 / odds) * 100);
  const fairOdds = clamped > 0.005 ? r2(1 / clamped) : 99;
  return {
    key,
    label,
    odds: r2(odds),
    impliedPct,
    modelProbPct,
    fairOdds,
    edgePct: r1(modelProbPct - impliedPct),
    ...(histPct !== undefined ? { histPct } : {}),
    ...(line ? { line } : {}),
    ...(bangRef ? { bangRef } : {}),
  };
}

interface BangExtraHistRates {
  n: number;
  oddPct: number;
  evenPct: number;
  ht1Pct: number;
  htXPct: number;
  ht2Pct: number;
  ht1XPct: number;
  ht12Pct: number;
  htX2Pct: number;
  high1Pct: number;
  high2Pct: number;
  highEqPct: number;
  noneScorePct: number;
  homeOnlyPct: number;
  awayOnlyPct: number;
  bothScorePct: number;
  dnbHomePct: number;
  dnbAwayPct: number;
  exactTotal: Record<string, number>;
  exactHome: Record<string, number>;
  exactAway: Record<string, number>;
  correctScore: Record<string, number>;
  otherScorePct: number;
  htOver: Record<string, number>;
  homeOver: Record<string, number>;
  awayOver: Record<string, number>;
  ftOver: Record<string, number>;
  combo1x2Ou: Record<string, number>;
}

function buildBangExtraHistRates(settled: SpvSettledMatch[]): BangExtraHistRates | null {
  const n = settled.length;
  if (n < 20) return null;
  let odd = 0, ht1 = 0, htX = 0, ht2 = 0, high1 = 0, high2 = 0, highEq = 0;
  let noneS = 0, hOnly = 0, aOnly = 0, bothS = 0;
  let ftH = 0, ftA = 0, otherCs = 0;
  const exT = new Map<string, number>();
  const exH = new Map<string, number>();
  const exA = new Map<string, number>();
  const cs = new Map<string, number>();
  const htO = new Map<string, number>();
  const hO = new Map<string, number>();
  const aO = new Map<string, number>();
  const ftO = new Map<string, number>();
  const c1x2 = new Map<string, number>();
  const inc = (mp: Map<string, number>, k: string) => mp.set(k, (mp.get(k) ?? 0) + 1);

  for (const m of settled) {
    const tot = m.ftHome + m.ftAway;
    const h1 = m.htHome + m.htAway;
    const h2 = tot - h1;
    if (tot % 2 === 1) odd += 1;
    if (m.htHome > m.htAway) ht1 += 1;
    else if (m.htHome === m.htAway) htX += 1;
    else ht2 += 1;
    if (h1 > h2) high1 += 1;
    else if (h2 > h1) high2 += 1;
    else highEq += 1;
    if (m.ftHome === 0 && m.ftAway === 0) noneS += 1;
    else if (m.ftHome > 0 && m.ftAway === 0) hOnly += 1;
    else if (m.ftHome === 0 && m.ftAway > 0) aOnly += 1;
    else bothS += 1;
    if (m.ftHome > m.ftAway) ftH += 1;
    else if (m.ftAway > m.ftHome) ftA += 1;

    inc(exT, tot >= 6 ? "6+" : String(tot));
    inc(exH, m.ftHome >= 4 ? "4+" : String(m.ftHome));
    inc(exA, m.ftAway >= 4 ? "4+" : String(m.ftAway));
    if (m.ftHome <= 3 && m.ftAway <= 3) inc(cs, `${m.ftHome}:${m.ftAway}`);
    else otherCs += 1;
    for (const ln of [0.5, 1.5, 2.5]) {
      if (h1 > ln) inc(htO, String(ln));
      if (m.ftHome > ln) inc(hO, String(ln));
      if (m.ftAway > ln) inc(aO, String(ln));
    }
    for (const ln of [0.5, 1.5, 2.5, 3.5, 4.5]) {
      if (tot > ln) inc(ftO, String(ln));
    }
    const res = m.ftHome > m.ftAway ? "1" : m.ftAway > m.ftHome ? "2" : "X";
    for (const ln of [1.5, 2.5, 3.5]) {
      inc(c1x2, `${res}_${tot > ln ? "O" : "U"}${ln}`);
    }
  }
  const toPctMap = (mp: Map<string, number>) => {
    const out: Record<string, number> = {};
    for (const [k, v] of mp.entries()) out[k] = r1((v / n) * 100);
    return out;
  };
  const dnbDen = Math.max(1, ftH + ftA);
  return {
    n,
    oddPct: r1((odd / n) * 100),
    evenPct: r1(((n - odd) / n) * 100),
    ht1Pct: r1((ht1 / n) * 100),
    htXPct: r1((htX / n) * 100),
    ht2Pct: r1((ht2 / n) * 100),
    ht1XPct: r1(((ht1 + htX) / n) * 100),
    ht12Pct: r1(((ht1 + ht2) / n) * 100),
    htX2Pct: r1(((htX + ht2) / n) * 100),
    high1Pct: r1((high1 / n) * 100),
    high2Pct: r1((high2 / n) * 100),
    highEqPct: r1((highEq / n) * 100),
    noneScorePct: r1((noneS / n) * 100),
    homeOnlyPct: r1((hOnly / n) * 100),
    awayOnlyPct: r1((aOnly / n) * 100),
    bothScorePct: r1((bothS / n) * 100),
    dnbHomePct: r1((ftH / dnbDen) * 100),
    dnbAwayPct: r1((ftA / dnbDen) * 100),
    exactTotal: toPctMap(exT),
    exactHome: toPctMap(exH),
    exactAway: toPctMap(exA),
    correctScore: toPctMap(cs),
    otherScorePct: r1((otherCs / n) * 100),
    htOver: toPctMap(htO),
    homeOver: toPctMap(hO),
    awayOver: toPctMap(aO),
    ftOver: toPctMap(ftO),
    combo1x2Ou: toPctMap(c1x2),
  };
}

interface BangCalibration {
  dixonRho: number;
  globalDrawScale: number;
  globalHtShare: number;
  byLeague: Map<string, { drawScale: number; htShare: number }>;
}

function buildBangCalibration(settled: SpvSettledMatch[]): BangCalibration {
  const priorRho = BANG_DC_RHO;
  const priorDrawScale = 0.78;
  const priorHtShare = 0.486;
  const n = settled.length;
  if (n < 40) {
    return {
      dixonRho: priorRho,
      globalDrawScale: priorDrawScale,
      globalHtShare: priorHtShare,
      byLeague: new Map(),
    };
  }

  let hSum = 0;
  let aSum = 0;
  let htGoalsSum = 0;
  let ftGoalsSum = 0;
  let draws = 0;
  let obs00 = 0;
  let obs10 = 0;
  let obs01 = 0;
  let obs11 = 0;

  const lgMap = new Map<
    string,
    { n: number; h: number; a: number; draws: number; htG: number; ftG: number }
  >();

  for (const m of settled) {
    hSum += m.ftHome;
    aSum += m.ftAway;
    const ft = m.ftHome + m.ftAway;
    const ht = m.htHome + m.htAway;
    htGoalsSum += ht;
    ftGoalsSum += ft;
    if (m.ftHome === m.ftAway) draws += 1;
    if (m.ftHome === 0 && m.ftAway === 0) obs00 += 1;
    else if (m.ftHome === 1 && m.ftAway === 0) obs10 += 1;
    else if (m.ftHome === 0 && m.ftAway === 1) obs01 += 1;
    else if (m.ftHome === 1 && m.ftAway === 1) obs11 += 1;

    const lg = lgMap.get(m.leagueName) ?? { n: 0, h: 0, a: 0, draws: 0, htG: 0, ftG: 0 };
    lg.n += 1;
    lg.h += m.ftHome;
    lg.a += m.ftAway;
    if (m.ftHome === m.ftAway) lg.draws += 1;
    lg.htG += ht;
    lg.ftG += ft;
    lgMap.set(m.leagueName, lg);
  }

  const hAvg = Math.max(0.4, hSum / n);
  const aAvg = Math.max(0.4, aSum / n);

  // Fit Dixon-Coles rho on (0-0, 1-0, 0-1, 1-1) counts, shrunk toward Bangbet prior
  let rawRho = priorRho;
  let bestLl = Number.POSITIVE_INFINITY;
  for (let cand = -0.04; cand <= 0.1801; cand += 0.005) {
    const t00 = Math.max(0.1, 1 - hAvg * aAvg * cand);
    const t10 = Math.max(0.1, 1 + aAvg * cand);
    const t01 = Math.max(0.1, 1 + hAvg * cand);
    const t11 = Math.max(0.1, 1 - cand);
    const ll = -(
      obs00 * Math.log(t00) +
      obs10 * Math.log(t10) +
      obs01 * Math.log(t01) +
      obs11 * Math.log(t11)
    );
    if (ll < bestLl) {
      bestLl = ll;
      rawRho = cand;
    }
  }
  const wRho = n / (n + 300);
  const dixonRho = Math.max(
    0.04,
    Math.min(0.16, Math.round((wRho * rawRho + (1 - wRho) * priorRho) * 1000) / 1000),
  );

  const poisDrawRate = (lh: number, la: number): number => {
    let p = 0;
    for (let k = 0; k <= 7; k += 1) p += poisPmf(k, lh) * poisPmf(k, la);
    return Math.max(0.12, p);
  };

  const expGlobalDraw = poisDrawRate(hAvg, aAvg);
  const rawGlobalScale = (draws / n) / expGlobalDraw;
  const wDrawG = n / (n + 200);
  const globalDrawScale = Math.max(
    0.65,
    Math.min(0.96, Math.round((wDrawG * rawGlobalScale + (1 - wDrawG) * priorDrawScale) * 1000) / 1000),
  );

  const rawGlobalHt = ftGoalsSum > 0 ? htGoalsSum / ftGoalsSum : priorHtShare;
  const globalHtShare = Math.max(
    0.4,
    Math.min(0.55, Math.round((wDrawG * rawGlobalHt + (1 - wDrawG) * priorHtShare) * 1000) / 1000),
  );

  const byLeague = new Map<string, { drawScale: number; htShare: number }>();
  for (const [leagueName, lg] of lgMap.entries()) {
    const expLgDraw = poisDrawRate(Math.max(0.4, lg.h / lg.n), Math.max(0.4, lg.a / lg.n));
    const rawLgScale = (lg.draws / lg.n) / expLgDraw;
    const wLg = lg.n / (lg.n + 160);
    const drawScale = Math.max(
      0.52,
      Math.min(0.98, Math.round((wLg * rawLgScale + (1 - wLg) * globalDrawScale) * 1000) / 1000),
    );
    const rawLgHt = lg.ftG > 0 ? lg.htG / lg.ftG : globalHtShare;
    const htShare = Math.max(
      0.38,
      Math.min(0.56, Math.round((wLg * rawLgHt + (1 - wLg) * globalHtShare) * 1000) / 1000),
    );
    byLeague.set(leagueName, { drawScale, htShare });
  }

  return { dixonRho, globalDrawScale, globalHtShare, byLeague };
}

function parseAllExtraMarkets(
  marketList: RawBangMarketGroup[] | undefined,
  lamH: number,
  lamA: number,
  htShare: number,
  homeTeam: string,
  awayTeam: string,
  hist: BangExtraHistRates | null,
  dixonRho = BANG_DC_RHO,
  drawScale = 1.0,
): ExtraMarketGroup[] {
  const ftMat = buildMatrix(lamH, lamA, BANG_EXTRA_MAX_FT, true, dixonRho, drawScale);
  const htLamH = Math.max(0.05, lamH * htShare);
  const htLamA = Math.max(0.05, lamA * htShare);
  const shLamH = Math.max(0.05, lamH * (1 - htShare));
  const shLamA = Math.max(0.05, lamA * (1 - htShare));
  const htMat = buildMatrix(htLamH, htLamA, BANG_EXTRA_MAX_HALF, false);
  const shMat = buildMatrix(shLamH, shLamA, BANG_EXTRA_MAX_HALF, false);

  const ftTotDist = new Array(BANG_EXTRA_MAX_FT * 2 + 1).fill(0);
  const ftHDist = new Array(BANG_EXTRA_MAX_FT + 1).fill(0);
  const ftADist = new Array(BANG_EXTRA_MAX_FT + 1).fill(0);
  let pFtH = 0, pFtD = 0, pFtA = 0, pOdd = 0, pNone = 0, pHOnly = 0, pAOnly = 0, pBoth = 0;
  for (let h = 0; h <= BANG_EXTRA_MAX_FT; h += 1) {
    for (let a = 0; a <= BANG_EXTRA_MAX_FT; a += 1) {
      const p = ftMat[h][a];
      ftTotDist[h + a] += p;
      ftHDist[h] += p;
      ftADist[a] += p;
      if (h > a) pFtH += p;
      else if (h === a) pFtD += p;
      else pFtA += p;
      if ((h + a) % 2 === 1) pOdd += p;
      if (h === 0 && a === 0) pNone += p;
      else if (h > 0 && a === 0) pHOnly += p;
      else if (h === 0 && a > 0) pAOnly += p;
      else pBoth += p;
    }
  }

  const htTotDist = new Array(BANG_EXTRA_MAX_HALF * 2 + 1).fill(0);
  const shTotDist = new Array(BANG_EXTRA_MAX_HALF * 2 + 1).fill(0);
  let pHtH = 0, pHtD = 0, pHtA = 0;
  for (let h = 0; h <= BANG_EXTRA_MAX_HALF; h += 1) {
    for (let a = 0; a <= BANG_EXTRA_MAX_HALF; a += 1) {
      const ph = htMat[h][a];
      htTotDist[h + a] += ph;
      shTotDist[h + a] += shMat[h][a];
      if (h > a) pHtH += ph;
      else if (h === a) pHtD += ph;
      else pHtA += ph;
    }
  }

  let pHigh1 = 0, pHigh2 = 0, pHighEq = 0;
  for (let t1 = 0; t1 < htTotDist.length; t1 += 1) {
    for (let t2 = 0; t2 < shTotDist.length; t2 += 1) {
      const p = htTotDist[t1] * shTotDist[t2];
      if (t1 > t2) pHigh1 += p;
      else if (t2 > t1) pHigh2 += p;
      else pHighEq += p;
    }
  }

  const buckets = new Map<ExtraMarketGroupId, { label: string; outcomes: ExtraMarketOutcome[] }>();
  const add = (id: ExtraMarketGroupId, label: string, item: ExtraMarketOutcome | null) => {
    if (!item) return;
    const g = buckets.get(id) ?? { label, outcomes: [] };
    g.outcomes.push(item);
    buckets.set(id, g);
  };

  for (const grp of marketList ?? []) {
    const gid = String(grp.id ?? "");
    const subs = grp.markets ?? [];

    // 11: Draw No Bet
    if (gid === "11") {
      const subSpec = subs[0]?.specifiers ?? "";
      const outs = subs[0]?.outcomes ?? [];
      const h = parseOdd(outs.find((o) => String(o.id) === "4")?.odds);
      const a = parseOdd(outs.find((o) => String(o.id) === "5")?.odds);
      const den = Math.max(0.001, pFtH + pFtA);
      if (h) add("dnb", "DNB", makeExtraOutcome("dnb_1", `DNB ${homeTeam}`, h, pFtH / den, hist?.dnbHomePct, undefined, { marketId: "11", outcomeId: "4", specifiers: subSpec }));
      if (a) add("dnb", "DNB", makeExtraOutcome("dnb_2", `DNB ${awayTeam}`, a, pFtA / den, hist?.dnbAwayPct, undefined, { marketId: "11", outcomeId: "5", specifiers: subSpec }));
      continue;
    }

    // 14: 3-Way European Handicap (hcp=a:b)
    if (gid === "14") {
      for (const sub of subs) {
        const pair = parseEuHcpSpec(sub.specifiers);
        if (!pair) continue;
        const [ha, hb] = pair;
        const diffShift = ha - hb;
        let pH = 0, pD = 0, pA = 0;
        for (let h = 0; h <= BANG_EXTRA_MAX_FT; h += 1) {
          for (let a = 0; a <= BANG_EXTRA_MAX_FT; a += 1) {
            const adj = h + diffShift - a;
            if (adj > 0) pH += ftMat[h][a];
            else if (adj === 0) pD += ftMat[h][a];
            else pA += ftMat[h][a];
          }
        }
        const tag = `${ha}:${hb}`;
        const subSpec = sub.specifiers ?? "";
        const outs = sub.outcomes ?? [];
        const o1 = parseOdd(outs.find((o) => String(o.id) === "1711")?.odds);
        const oX = parseOdd(outs.find((o) => String(o.id) === "1712")?.odds);
        const o2 = parseOdd(outs.find((o) => String(o.id) === "1713")?.odds);
        if (o1) add("eu_hcp", "3W Hcp", makeExtraOutcome(`eh_${tag}_1`, `1 (${tag})`, o1, pH, null, tag, { marketId: "14", outcomeId: "1711", specifiers: subSpec }));
        if (oX) add("eu_hcp", "3W Hcp", makeExtraOutcome(`eh_${tag}_X`, `X (${tag})`, oX, pD, null, tag, { marketId: "14", outcomeId: "1712", specifiers: subSpec }));
        if (o2) add("eu_hcp", "3W Hcp", makeExtraOutcome(`eh_${tag}_2`, `2 (${tag})`, o2, pA, null, tag, { marketId: "14", outcomeId: "1713", specifiers: subSpec }));
      }
      continue;
    }

    // 16: Asian Handicap
    if (gid === "16") {
      for (const sub of subs) {
        const hcp = parseNumericSpec(sub.specifiers, "hcp");
        if (hcp === null) continue;
        const subSpec = sub.specifiers ?? "";
        const outs = sub.outcomes ?? [];
        const o1 = parseOdd(outs.find((o) => String(o.id) === "1714")?.odds);
        const o2 = parseOdd(outs.find((o) => String(o.id) === "1715")?.odds);
        const hLbl = hcp > 0 ? `+${hcp}` : String(hcp);
        const aLbl = -hcp > 0 ? `+${-hcp}` : String(-hcp);
        if (o1) add("ah", "Asian Hcp", makeExtraOutcome(`ah_${hcp}_1`, `Home (${hLbl})`, o1, ahFairProb(ftMat, hcp, true), null, hLbl, { marketId: "16", outcomeId: "1714", specifiers: subSpec }));
        if (o2) add("ah", "Asian Hcp", makeExtraOutcome(`ah_${hcp}_2`, `Away (${aLbl})`, o2, ahFairProb(ftMat, hcp, false), null, aLbl, { marketId: "16", outcomeId: "1715", specifiers: subSpec }));
      }
      continue;
    }

    // 18: Extra Over/Under lines (anything outside 1.5/2.5/3.5)
    if (gid === "18") {
      for (const sub of subs) {
        const ln = parseNumericSpec(sub.specifiers, "total");
        if (ln === null) continue;
        const lnStr = String(ln);
        if (lnStr === "1.5" || lnStr === "2.5" || lnStr === "3.5") continue;
        const subSpec = sub.specifiers ?? "";
        const outs = sub.outcomes ?? [];
        const ov = parseOdd(outs.find((o) => String(o.id) === "12")?.odds);
        const un = parseOdd(outs.find((o) => String(o.id) === "13")?.odds);
        const hOv = hist?.ftOver[lnStr] ?? null;
        if (ov) add("ou_extra", "O/U Extra", makeExtraOutcome(`oue_o_${lnStr}`, `Over ${lnStr}`, ov, ouFairProb(ftTotDist, ln, true), hOv, lnStr, { marketId: "18", outcomeId: "12", specifiers: subSpec }));
        if (un) add("ou_extra", "O/U Extra", makeExtraOutcome(`oue_u_${lnStr}`, `Under ${lnStr}`, un, ouFairProb(ftTotDist, ln, false), hOv !== null ? r1(100 - hOv) : null, lnStr, { marketId: "18", outcomeId: "13", specifiers: subSpec }));
      }
      continue;
    }

    // 8: 1st Goal
    if (gid === "8") {
      const subSpec = subs[0]?.specifiers ?? "";
      const outs = subs[0]?.outcomes ?? [];
      const o1 = parseOdd(outs.find((o) => String(o.id) === "6")?.odds);
      const oN = parseOdd(outs.find((o) => String(o.id) === "7")?.odds);
      const o2 = parseOdd(outs.find((o) => String(o.id) === "8")?.odds);
      const totLam = Math.max(0.02, lamH + lamA);
      const p00 = ftMat[0][0];
      const pFirstH = (1 - p00) * (lamH / totLam);
      const pFirstA = (1 - p00) * (lamA / totLam);
      if (o1) add("first_goal", "1st Goal", makeExtraOutcome("fg_1", `1st Goal ${homeTeam}`, o1, pFirstH, null, undefined, { marketId: "8", outcomeId: "6", specifiers: subSpec }));
      if (oN) add("first_goal", "1st Goal", makeExtraOutcome("fg_n", "No Goal", oN, p00, hist?.noneScorePct, undefined, { marketId: "8", outcomeId: "7", specifiers: subSpec }));
      if (o2) add("first_goal", "1st Goal", makeExtraOutcome("fg_2", `1st Goal ${awayTeam}`, o2, pFirstA, null, undefined, { marketId: "8", outcomeId: "8", specifiers: subSpec }));
      continue;
    }

    // 199: Correct Score (including "other" = any score with 4+ goals by either team)
    if (gid === "199") {
      let csWithin3Sum = 0;
      for (let hh = 0; hh <= 3; hh += 1) {
        for (let aa = 0; aa <= 3; aa += 1) csWithin3Sum += ftMat[hh][aa];
      }
      const pOther = Math.max(0.002, 1 - csWithin3Sum);
      const subSpec = subs[0]?.specifiers ?? "";
      for (const o of subs[0]?.outcomes ?? []) {
        const oid = String(o.id ?? "");
        const desc = String(o.desc ?? "").trim().toLowerCase();
        const price = parseOdd(o.odds);
        if (!price || !oid) continue;
        if (desc === "other") {
          add("correct_score", "Correct Score", makeExtraOutcome("cs_other", "CS Other (4+)", price, pOther, hist?.otherScorePct ?? null, "other", { marketId: "199", outcomeId: oid, specifiers: subSpec }));
          continue;
        }
        const m = desc.match(/^(\d+):(\d+)$/);
        if (!m) continue;
        const h = Number(m[1]);
        const a = Number(m[2]);
        if (h > BANG_EXTRA_MAX_FT || a > BANG_EXTRA_MAX_FT) continue;
        const sc = `${h}:${a}`;
        add("correct_score", "Correct Score", makeExtraOutcome(`cs_${sc}`, `CS ${sc}`, price, ftMat[h][a], hist?.correctScore[sc] ?? null, sc, { marketId: "199", outcomeId: oid, specifiers: subSpec }));
      }
      continue;
    }

    // 19: Home Total, 20: Away Total, 68: 1st Half Total
    if (gid === "19" || gid === "20" || gid === "68") {
      const mId: ExtraMarketGroupId = gid === "19" ? "home_total" : gid === "20" ? "away_total" : "ht_ou";
      const mLbl = gid === "19" ? "Home O/U" : gid === "20" ? "Away O/U" : "1H O/U";
      const dist = gid === "19" ? ftHDist : gid === "20" ? ftADist : htTotDist;
      const histMap = gid === "19" ? hist?.homeOver : gid === "20" ? hist?.awayOver : hist?.htOver;
      const prefix = gid === "19" ? "Home" : gid === "20" ? "Away" : "1H";
      for (const sub of subs) {
        const ln = parseNumericSpec(sub.specifiers, "total");
        if (ln === null) continue;
        const lnStr = String(ln);
        const subSpec = sub.specifiers ?? "";
        const outs = sub.outcomes ?? [];
        const ov = parseOdd(outs.find((o) => String(o.id) === "12")?.odds);
        const un = parseOdd(outs.find((o) => String(o.id) === "13")?.odds);
        const hOv = histMap?.[lnStr] ?? null;
        if (ov) add(mId, mLbl, makeExtraOutcome(`${mId}_o_${lnStr}`, `${prefix} O${lnStr}`, ov, ouFairProb(dist, ln, true), hOv, lnStr, { marketId: gid, outcomeId: "12", specifiers: subSpec }));
        if (un) add(mId, mLbl, makeExtraOutcome(`${mId}_u_${lnStr}`, `${prefix} U${lnStr}`, un, ouFairProb(dist, ln, false), hOv !== null ? r1(100 - hOv) : null, lnStr, { marketId: gid, outcomeId: "13", specifiers: subSpec }));
      }
      continue;
    }

    // 26: Odd / Even
    if (gid === "26") {
      const subSpec = subs[0]?.specifiers ?? "";
      const outs = subs[0]?.outcomes ?? [];
      const oOdd = parseOdd(outs.find((o) => String(o.id) === "70")?.odds);
      const oEven = parseOdd(outs.find((o) => String(o.id) === "72")?.odds);
      if (oOdd) add("odd_even", "Odd/Even", makeExtraOutcome("oe_odd", "Odd Goals", oOdd, pOdd, hist?.oddPct, undefined, { marketId: "26", outcomeId: "70", specifiers: subSpec }));
      if (oEven) add("odd_even", "Odd/Even", makeExtraOutcome("oe_even", "Even Goals", oEven, 1 - pOdd, hist?.evenPct, undefined, { marketId: "26", outcomeId: "72", specifiers: subSpec }));
      continue;
    }

    // 60: 1H 1X2
    if (gid === "60") {
      const subSpec = subs[0]?.specifiers ?? "";
      const outs = subs[0]?.outcomes ?? [];
      const h = parseOdd(outs.find((o) => String(o.id) === "1")?.odds);
      const d = parseOdd(outs.find((o) => String(o.id) === "2")?.odds);
      const a = parseOdd(outs.find((o) => String(o.id) === "3")?.odds);
      if (h) add("ht_1x2", "1H 1X2", makeExtraOutcome("ht1x2_1", "1H Home", h, pHtH, hist?.ht1Pct, undefined, { marketId: "60", outcomeId: "1", specifiers: subSpec }));
      if (d) add("ht_1x2", "1H 1X2", makeExtraOutcome("ht1x2_X", "1H Draw", d, pHtD, hist?.htXPct, undefined, { marketId: "60", outcomeId: "2", specifiers: subSpec }));
      if (a) add("ht_1x2", "1H 1X2", makeExtraOutcome("ht1x2_2", "1H Away", a, pHtA, hist?.ht2Pct, undefined, { marketId: "60", outcomeId: "3", specifiers: subSpec }));
      continue;
    }

    // 63: 1H Double Chance
    if (gid === "63") {
      const subSpec = subs[0]?.specifiers ?? "";
      const outs = subs[0]?.outcomes ?? [];
      const o1x = parseOdd(outs.find((o) => String(o.id) === "9")?.odds);
      const o12 = parseOdd(outs.find((o) => String(o.id) === "10")?.odds);
      const ox2 = parseOdd(outs.find((o) => String(o.id) === "11")?.odds);
      if (o1x) add("ht_dc", "1H DC", makeExtraOutcome("htdc_1x", "1H 1X", o1x, pHtH + pHtD, hist?.ht1XPct, undefined, { marketId: "63", outcomeId: "9", specifiers: subSpec }));
      if (o12) add("ht_dc", "1H DC", makeExtraOutcome("htdc_12", "1H 12", o12, pHtH + pHtA, hist?.ht12Pct, undefined, { marketId: "63", outcomeId: "10", specifiers: subSpec }));
      if (ox2) add("ht_dc", "1H DC", makeExtraOutcome("htdc_x2", "1H X2", ox2, pHtD + pHtA, hist?.htX2Pct, undefined, { marketId: "63", outcomeId: "11", specifiers: subSpec }));
      continue;
    }

    // 66: 1H Handicap
    if (gid === "66") {
      for (const sub of subs) {
        const hcp = parseNumericSpec(sub.specifiers, "hcp");
        if (hcp === null) continue;
        const subSpec = sub.specifiers ?? "";
        const outs = sub.outcomes ?? [];
        const o1 = parseOdd(outs.find((o) => String(o.id) === "1714")?.odds);
        const o2 = parseOdd(outs.find((o) => String(o.id) === "1715")?.odds);
        const hLbl = hcp > 0 ? `+${hcp}` : String(hcp);
        const aLbl = -hcp > 0 ? `+${-hcp}` : String(-hcp);
        if (o1) add("ht_hcp", "1H Hcp", makeExtraOutcome(`hth_${hcp}_1`, `1H Home (${hLbl})`, o1, ahFairProb(htMat, hcp, true), null, hLbl, { marketId: "66", outcomeId: "1714", specifiers: subSpec }));
        if (o2) add("ht_hcp", "1H Hcp", makeExtraOutcome(`hth_${hcp}_2`, `1H Away (${aLbl})`, o2, ahFairProb(htMat, hcp, false), null, aLbl, { marketId: "66", outcomeId: "1715", specifiers: subSpec }));
      }
      continue;
    }

    // 21: Total Exact Goals, 23: Home Exact, 24: Away Exact
    if (gid === "21" || gid === "23" || gid === "24") {
      const mId: ExtraMarketGroupId = gid === "21" ? "exact_goals" : gid === "23" ? "home_exact" : "away_exact";
      const mLbl = gid === "21" ? "Exact Goals" : gid === "23" ? "Home Exact" : "Away Exact";
      const dist = gid === "21" ? ftTotDist : gid === "23" ? ftHDist : ftADist;
      const histMap = gid === "21" ? hist?.exactTotal : gid === "23" ? hist?.exactHome : hist?.exactAway;
      const prefix = gid === "21" ? "Goals" : gid === "23" ? "Home" : "Away";
      const subSpec = subs[0]?.specifiers ?? "";
      for (const o of subs[0]?.outcomes ?? []) {
        const oid = String(o.id ?? "");
        const desc = String(o.desc ?? "").trim();
        const price = parseOdd(o.odds);
        if (!price || !desc || !oid) continue;
        let prob = 0;
        if (desc.endsWith("+")) {
          const minG = Number(desc.replace("+", ""));
          if (!Number.isFinite(minG)) continue;
          for (let g = minG; g < dist.length; g += 1) prob += dist[g];
        } else {
          const exactG = Number(desc);
          if (!Number.isFinite(exactG) || exactG < 0 || exactG >= dist.length) continue;
          prob = dist[exactG];
        }
        add(mId, mLbl, makeExtraOutcome(`${mId}_${desc}`, `${prefix} ${desc}`, price, prob, histMap?.[desc] ?? null, desc, { marketId: gid, outcomeId: oid, specifiers: subSpec }));
      }
      continue;
    }

    // 52: Highest Scoring Half
    if (gid === "52") {
      const subSpec = subs[0]?.specifiers ?? "";
      const outs = subs[0]?.outcomes ?? [];
      const o1 = parseOdd(outs.find((o) => String(o.id) === "436")?.odds);
      const o2 = parseOdd(outs.find((o) => String(o.id) === "438")?.odds);
      const oE = parseOdd(outs.find((o) => String(o.id) === "440")?.odds);
      if (o1) add("high_half", "High Half", makeExtraOutcome("hh_1", "1st Half Highest", o1, pHigh1, hist?.high1Pct, undefined, { marketId: "52", outcomeId: "436", specifiers: subSpec }));
      if (o2) add("high_half", "High Half", makeExtraOutcome("hh_2", "2nd Half Highest", o2, pHigh2, hist?.high2Pct, undefined, { marketId: "52", outcomeId: "438", specifiers: subSpec }));
      if (oE) add("high_half", "High Half", makeExtraOutcome("hh_e", "Equal Halves", oE, pHighEq, hist?.highEqPct, undefined, { marketId: "52", outcomeId: "440", specifiers: subSpec }));
      continue;
    }

    // 30: Which Team to Score
    if (gid === "30") {
      const subSpec = subs[0]?.specifiers ?? "";
      const outs = subs[0]?.outcomes ?? [];
      const oN = parseOdd(outs.find((o) => String(o.id) === "784")?.odds);
      const oH = parseOdd(outs.find((o) => String(o.id) === "788")?.odds);
      const oA = parseOdd(outs.find((o) => String(o.id) === "790")?.odds);
      const oB = parseOdd(outs.find((o) => String(o.id) === "792")?.odds);
      if (oN) add("team_to_score", "Team Score", makeExtraOutcome("tts_n", "No Team Scores", oN, pNone, hist?.noneScorePct, undefined, { marketId: "30", outcomeId: "784", specifiers: subSpec }));
      if (oH) add("team_to_score", "Team Score", makeExtraOutcome("tts_h", "Only Home Scores", oH, pHOnly, hist?.homeOnlyPct, undefined, { marketId: "30", outcomeId: "788", specifiers: subSpec }));
      if (oA) add("team_to_score", "Team Score", makeExtraOutcome("tts_a", "Only Away Scores", oA, pAOnly, hist?.awayOnlyPct, undefined, { marketId: "30", outcomeId: "790", specifiers: subSpec }));
      if (oB) add("team_to_score", "Team Score", makeExtraOutcome("tts_b", "Both Teams Score", oB, pBoth, hist?.bothScorePct, undefined, { marketId: "30", outcomeId: "792", specifiers: subSpec }));
      continue;
    }

    // 37: 1X2 & Total Combo
    if (gid === "37") {
      for (const sub of subs) {
        const ln = parseNumericSpec(sub.specifiers, "total");
        if (ln === null) continue;
        const lnStr = String(ln);
        const subSpec = sub.specifiers ?? "";
        const sumPart = (res: "1" | "X" | "2", isOver: boolean) => {
          let p = 0;
          for (let h = 0; h <= BANG_EXTRA_MAX_FT; h += 1) {
            for (let a = 0; a <= BANG_EXTRA_MAX_FT; a += 1) {
              const okRes = res === "1" ? h > a : res === "2" ? a > h : h === a;
              const okTot = isOver ? h + a > ln : h + a < ln;
              if (okRes && okTot) p += ftMat[h][a];
            }
          }
          return p;
        };
        const mapDef: Array<{ id: string; res: "1" | "X" | "2"; ov: boolean; lbl: string }> = [
          { id: "794", res: "1", ov: false, lbl: `1 & U${lnStr}` },
          { id: "796", res: "1", ov: true, lbl: `1 & O${lnStr}` },
          { id: "798", res: "X", ov: false, lbl: `X & U${lnStr}` },
          { id: "800", res: "X", ov: true, lbl: `X & O${lnStr}` },
          { id: "802", res: "2", ov: false, lbl: `2 & U${lnStr}` },
          { id: "804", res: "2", ov: true, lbl: `2 & O${lnStr}` },
        ];
        const outs = sub.outcomes ?? [];
        for (const d of mapDef) {
          const price = parseOdd(outs.find((o) => String(o.id) === d.id)?.odds);
          if (!price) continue;
          const hk = `${d.res}_${d.ov ? "O" : "U"}${lnStr}`;
          const ref: BangMarketRef = { marketId: "37", outcomeId: d.id, specifiers: subSpec };
          const item = makeExtraOutcome(`c_${hk}`, d.lbl, price, sumPart(d.res, d.ov), hist?.combo1x2Ou[hk] ?? null, lnStr, ref);
          add("combo_1x2_ou", "1X2 & O/U", item);
          if (d.res !== "X") {
            const winLbl = `${d.res === "1" ? homeTeam : awayTeam} & ${d.ov ? "O" : "U"}${lnStr}`;
            const winItem = makeExtraOutcome(`w_${hk}`, winLbl, price, sumPart(d.res, d.ov), hist?.combo1x2Ou[hk] ?? null, lnStr, ref);
            if (lnStr === "2.5" && d.ov) add("win_o25", "Win & O2.5", winItem);
            if (lnStr === "2.5" && !d.ov) add("win_u25", "Win & U2.5", winItem);
            if (lnStr === "1.5" && d.ov) add("win_o15", "Win & O1.5", winItem);
            if (lnStr === "1.5" && !d.ov) add("win_u15", "Win & U1.5", winItem);
          }
        }
      }
    }
  }

  return [...buckets.entries()].map(([id, g]) => ({
    id,
    label: g.label,
    outcomes: g.outcomes.sort((a, b) => b.edgePct - a.edgePct || b.modelProbPct - a.modelProbPct),
  }));
}

function poissonPmfLocal(lam: number, size = 9): number[] {
  const out = new Array<number>(size);
  out[0] = Math.exp(-lam);
  for (let i = 1; i < size; i += 1) {
    out[i] = (out[i - 1] * lam) / i;
  }
  const s = out.reduce((a, b) => a + b, 0) || 1;
  return out.map((v) => v / s);
}

function probOverFromPmf(pmf: number[], line: number): number {
  const minGoals = Math.floor(line) + 1;
  let p = 0;
  for (let k = minGoals; k < pmf.length; k += 1) p += pmf[k];
  return p;
}

function solveBangMultiMarketLambdas(parsed: ParsedBangMarkets): {
  lamH: number;
  lamA: number;
  htShare: number | null;
  marketsUsed: number;
} {
  const base = solveMarketLambdas(parsed.probs1X2, parsed.over25ProbPct);
  let marketsUsed = (parsed.probs1X2 ? 1 : 0) + (parsed.over25ProbPct !== null ? 1 : 0);

  const hasExtra =
    parsed.homeTotals.length > 0 ||
    parsed.awayTotals.length > 0 ||
    parsed.totals.length > 1 ||
    parsed.btts !== null;

  let bestH = base.lamH;
  let bestA = base.lamA;

  if (hasExtra) {
    const p1 = parsed.probs1X2 ? parsed.probs1X2.home / 100 : null;
    const pX = parsed.probs1X2 ? parsed.probs1X2.draw / 100 : null;
    const p2 = parsed.probs1X2 ? parsed.probs1X2.away / 100 : null;
    const pGG = parsed.btts ? parsed.btts.yesProbPct / 100 : null;
    const totLines = parsed.totals.map((t) => ({
      line: Number(t.line),
      over: t.overProbPct / 100,
      w: t.line === "2.5" ? 1.35 : 1.0,
    }));
    const hLines = parsed.homeTotals.map((t) => ({ line: t.line, over: t.overProbPct / 100 }));
    const aLines = parsed.awayTotals.map((t) => ({ line: t.line, over: t.overProbPct / 100 }));
    marketsUsed =
      (parsed.probs1X2 ? 1 : 0) +
      totLines.length +
      hLines.length +
      aLines.length +
      (pGG !== null ? 1 : 0);

    const evalPair = (lh: number, la: number): number => {
      const ph = poissonPmfLocal(lh, 9);
      const pa = poissonPmfLocal(la, 9);
      let loss = 0;

      if (hLines.length > 0) {
        for (const t of hLines) {
          loss += (probOverFromPmf(ph, t.line) - t.over) ** 2 * 1.3;
        }
      }
      if (aLines.length > 0) {
        for (const t of aLines) {
          loss += (probOverFromPmf(pa, t.line) - t.over) ** 2 * 1.3;
        }
      }

      if (p1 !== null || pGG !== null || totLines.length > 0) {
        let mh = 0;
        let md = 0;
        let ma = 0;
        let mgg = 0;
        const totOver = totLines.map(() => 0);
        for (let i = 0; i < 9; i += 1) {
          for (let j = 0; j < 9; j += 1) {
            const p = ph[i] * pa[j];
            if (i > j) mh += p;
            else if (i === j) md += p;
            else ma += p;
            if (i >= 1 && j >= 1) mgg += p;
            const sumG = i + j;
            for (let ti = 0; ti < totLines.length; ti += 1) {
              if (sumG > totLines[ti].line) totOver[ti] += p;
            }
          }
        }
        if (p1 !== null && pX !== null && p2 !== null) {
          loss += (mh - p1) ** 2 * 1.5 + (md - pX) ** 2 * 1.1 + (ma - p2) ** 2 * 1.5;
        }
        if (pGG !== null) {
          loss += (mgg - pGG) ** 2 * 1.3;
        }
        for (let ti = 0; ti < totLines.length; ti += 1) {
          loss += (totOver[ti] - totLines[ti].over) ** 2 * totLines[ti].w;
        }
      }
      return loss;
    };

    let bestLoss = evalPair(bestH, bestA);
    // Stage 1: coarse search around base estimate
    for (let lh = Math.max(0.3, base.lamH - 0.65); lh <= Math.min(3.8, base.lamH + 0.65); lh += 0.08) {
      for (let la = Math.max(0.25, base.lamA - 0.65); la <= Math.min(3.5, base.lamA + 0.65); la += 0.08) {
        const l = evalPair(lh, la);
        if (l < bestLoss) {
          bestLoss = l;
          bestH = lh;
          bestA = la;
        }
      }
    }
    // Stage 2: fine local search
    const ch = bestH;
    const ca = bestA;
    for (let lh = Math.max(0.28, ch - 0.1); lh <= Math.min(3.9, ch + 0.1); lh += 0.02) {
      for (let la = Math.max(0.22, ca - 0.1); la <= Math.min(3.6, ca + 0.1); la += 0.02) {
        const l = evalPair(lh, la);
        if (l < bestLoss) {
          bestLoss = l;
          bestH = lh;
          bestA = la;
        }
      }
    }
  }

  // Estimate match-specific 1H goal share from 1st-half totals (group 68) + highest-scoring-half (group 52)
  let htShare: number | null = null;
  if (parsed.htTotals.length > 0) {
    let bestHtLam = (bestH + bestA) * 0.495;
    let bestErr = Infinity;
    for (let l1 = 0.4; l1 <= 3.0; l1 += 0.04) {
      const p1m = poissonPmfLocal(l1, 7);
      let err = 0;
      for (const t of parsed.htTotals) {
        err += (probOverFromPmf(p1m, t.line) - t.overProbPct / 100) ** 2;
      }
      if (err < bestErr) {
        bestErr = err;
        bestHtLam = l1;
      }
    }
    htShare = bestHtLam / Math.max(0.8, bestH + bestA);
  }
  if (parsed.highHalfProbs) {
    const f = parsed.highHalfProbs.first;
    const s = parsed.highHalfProbs.second;
    const hsShare = (f + 0.001) / (f + s + 0.002);
    // Keep gentle tilt since Highest Scoring Half odds carry extra margin
    const tilted = 0.495 + (hsShare - 0.5) * 0.45;
    htShare = htShare !== null ? htShare * 0.72 + tilted * 0.28 : tilted;
  }
  if (htShare !== null) {
    htShare = Math.max(0.36, Math.min(0.58, htShare));
  }

  return { lamH: bestH, lamA: bestA, htShare, marketsUsed };
}

const historyStore = loadHistory();
const pendingMap = loadPendingMap();
const book100Store = loadBook100Store();
let cachedResp: BangLabResponse | null = null;
let cachedAtMs = 0;
let inFlight: Promise<BangLabResponse> | null = null;
let pollInFlight: Promise<void> | null = null;
let collectorStarted = false;

async function pollPendingResults(nowMs: number): Promise<void> {
  if (pollInFlight) return pollInFlight;
  const run = async (): Promise<void> => {
    const existing = new Set(historyStore.settled.map((m) => m.eventId));
    let pendingDirty = false;
    for (const [id, snap] of pendingMap.entries()) {
      if (existing.has(id) || nowMs - snap.estimateStartTime > PENDING_EXPIRE_MS) {
        pendingMap.delete(id);
        pendingDirty = true;
      }
    }

    const due = [...pendingMap.values()]
      .filter((s) => !existing.has(s.eventId) && nowMs >= s.estimateStartTime + 150_000)
      .sort((a, b) => a.estimateStartTime - b.estimateStartTime)
      .slice(0, POLL_MAX_PER_TICK);

    let histDirty = false;
    for (let i = 0; i < due.length; i += POLL_BATCH_SIZE) {
      const batch = due.slice(i, i + POLL_BATCH_SIZE);
      const responses = await Promise.all(
        batch.map((snap) =>
          postJson<RawBangOddsResponse>(
            `${BANG_API_BASE}/match/odds`,
            {
              country: "ng",
              matchId: snap.eventId,
              producer: 6,
              sportId: "sr:sport:1",
            },
            6_000,
          )
            .then((res) => ({ snap, res, failed: false }))
            .catch(() => ({ snap, res: null, failed: true })),
        ),
      );

      for (const { snap, res, failed } of responses) {
        if (failed) {
          if (nowMs - snap.estimateStartTime > PENDING_EXPIRE_MS) {
            pendingMap.delete(snap.eventId);
            pendingDirty = true;
          }
          continue;
        }
        const dm = res?.data;
        if (!dm) {
          if (nowMs - snap.estimateStartTime > PENDING_EXPIRE_MS) {
            pendingMap.delete(snap.eventId);
            pendingDirty = true;
          }
          continue;
        }
        const status = String(dm.matchStatus ?? "").toLowerCase();
        const hasScore =
          typeof dm.homeScore === "number" && typeof dm.awayScore === "number";
        if (hasScore && /ended|closed|finish|complete/i.test(status)) {
          const ftHome = dm.homeScore as number;
          const ftAway = dm.awayScore as number;
          const htPair = parseHtFromPeriodScores(dm.periodScores);
          const htHome = htPair ? htPair[0] : Math.min(ftHome, Math.round(ftHome * 0.44));
          const htAway = htPair ? htPair[1] : Math.min(ftAway, Math.round(ftAway * 0.44));
          const htRes = toResultCode(htHome, htAway);
          const ftRes = toResultCode(ftHome, ftAway);
          const isComeback =
            Boolean(htPair) &&
            ((htHome > htAway && ftHome < ftAway) || (htHome < htAway && ftHome > ftAway));

          if (!existing.has(snap.eventId)) {
            historyStore.settled.unshift({
              eventId: snap.eventId,
              leagueId: snap.leagueId,
              leagueName: snap.leagueName,
              regionName: snap.leagueName,
              homeTeam: snap.homeTeam,
              awayTeam: snap.awayTeam,
              estimateStartTime: snap.estimateStartTime,
              capturedAtIso: new Date(nowMs).toISOString(),
              htHome,
              htAway,
              ftHome,
              ftAway,
              htResult: htRes,
              ftResult: ftRes,
              htFtCode: toHtFtCode(htRes, ftRes),
              isComeback,
              totalGoals: ftHome + ftAway,
              over25: ftHome + ftAway >= 3,
              btts: ftHome > 0 && ftAway > 0,
              preOdds1X2: snap.preOdds1X2,
              preOddsDc: snap.preOddsDc,
              preOddsO15: snap.preOddsO15,
              preOddsOu25: snap.preOddsOu25,
              preOddsO35: snap.preOddsO35,
              preOddsBtts: snap.preOddsBtts,
              preOddsHtFt: snap.preOddsHtFt,
              closeOdds1X2: snap.closeOdds1X2 ?? null,
              closeOddsOu25: snap.closeOddsOu25 ?? null,
              closeOddsO35: snap.closeOddsO35 ?? null,
              closeOddsBtts: snap.closeOddsBtts ?? null,
              finalConfirmed: Boolean(htPair),
            });
            existing.add(snap.eventId);
            histDirty = true;
          }
          pendingMap.delete(snap.eventId);
          pendingDirty = true;
        } else if (nowMs - snap.estimateStartTime > PENDING_EXPIRE_MS) {
          pendingMap.delete(snap.eventId);
          pendingDirty = true;
        }
      }
    }

    if (histDirty) {
      historyStore.settled.sort(
        (a, b) =>
          (b.estimateStartTime || Date.parse(b.capturedAtIso) || 0) -
          (a.estimateStartTime || Date.parse(a.capturedAtIso) || 0),
      );
      if (historyStore.settled.length > MAX_SETTLED) {
        historyStore.settled = historyStore.settled.slice(0, MAX_SETTLED);
      }
      historyStore.updatedAt = new Date(nowMs).toISOString();
      saveHistory(historyStore);
    }
    if (pendingDirty) {
      savePendingMap(pendingMap);
    }
  };
  pollInFlight = run().finally(() => {
    pollInFlight = null;
  });
  return pollInFlight;
}

async function fetchLiveBangLab(): Promise<BangLabResponse> {
  const nowMs = Date.now();
  const listRes = await postJson<{
    result?: number;
    data?: {
      data?: Array<{ matchVoList?: RawBangMatch[] }>;
    };
  }>(`${BANG_API_BASE}/match/list`, {
    country: "ng",
    producer: 6,
    sportId: "sr:sport:1",
    pageNum: 1,
    pageSize: 160,
  });

  const allMatches = (listRes.data?.data ?? [])
    .flatMap((g) => g.matchVoList ?? [])
    .filter((m): m is RawBangMatch & { id: string; scheduledTime: number } =>
      Boolean(m.id && typeof m.scheduledTime === "number"),
    )
    .sort((a, b) => a.scheduledTime - b.scheduledTime);

  const upcomingRaw = allMatches.filter((m) => m.scheduledTime > nowMs + 10_000);
  const toFetch = upcomingRaw.slice(0, MAX_ODDS_FETCH);

  // Cluster matches strictly by simultaneous kickoff time (<= 3s apart)
  // so matches starting even 9–10s apart (e.g. World Champ vs Bundesliga/English League)
  // are NEVER mixed or split across wrong waves.
  const KO_CLUSTER_MS = 3_000;
  const makeKoWaveMap = <T,>(
    items: T[],
    getId: (item: T) => string,
    getMs: (item: T) => number,
  ): Map<string, { id: string; name: string; startMs: number; startIso: string }> => {
    const out = new Map<string, { id: string; name: string; startMs: number; startIso: string }>();
    const sorted = [...items]
      .map((item) => ({ item, ms: getMs(item) }))
      .filter((x) => Number.isFinite(x.ms) && x.ms > 0)
      .sort((a, b) => a.ms - b.ms);
    let clusterStartMs = -1;
    let clusterSlot: { id: string; name: string; startMs: number; startIso: string } | null = null;
    for (const { item, ms } of sorted) {
      if (clusterStartMs < 0 || ms - clusterStartMs > KO_CLUSTER_MS || !clusterSlot) {
        clusterStartMs = ms;
        const dt = new Date(clusterStartMs);
        const hh = String(dt.getUTCHours()).padStart(2, "0");
        const mm = String(dt.getUTCMinutes()).padStart(2, "0");
        const ss = String(dt.getUTCSeconds()).padStart(2, "0");
        clusterSlot = {
          id: `ko_${clusterStartMs}`,
          name: `${hh}:${mm}:${ss}`,
          startMs: clusterStartMs,
          startIso: dt.toISOString(),
        };
      }
      out.set(getId(item), clusterSlot);
    }
    return out;
  };
  const roundSlotByMatchId = makeKoWaveMap(
    toFetch,
    (m) => m.id,
    (m) => m.scheduledTime,
  );

  const oddsById = new Map<string, RawBangMarketGroup[]>();
  for (let i = 0; i < toFetch.length; i += ODDS_BATCH_SIZE) {
    const batch = toFetch.slice(i, i + ODDS_BATCH_SIZE);
    const results = await Promise.all(
      batch.map((m) =>
        postJson<RawBangOddsResponse>(`${BANG_API_BASE}/match/odds`, {
          country: "ng",
          matchId: m.id,
          producer: 6,
          sportId: "sr:sport:1",
        }, 6_500).catch(() => null),
      ),
    );
    batch.forEach((m, idx) => {
      const mList = results[idx]?.data?.marketList;
      if (Array.isArray(mList) && mList.length > 0) {
        oddsById.set(m.id, mList);
      }
    });
  }

  // Deduplicate settled history strictly by eventId AND normalized league/minute/fixture key
  const uniqueSettled: SpvSettledMatch[] = [];
  const seenSettledIds = new Set<string>();
  const seenSettledFixtures = new Set<string>();
  for (const s of historyStore.settled) {
    if (s.eventId && seenSettledIds.has(s.eventId)) continue;
    const ts = s.estimateStartTime || Date.parse(s.capturedAtIso) || 0;
    const bMs = Number.isFinite(ts) && ts > 0 ? Math.floor(ts / 60_000) * 60_000 : 0;
    const fixKey = `${(s.leagueName || "").trim().toLowerCase()}|${bMs}|${(s.homeTeam || "").trim().toLowerCase()}|${(s.awayTeam || "").trim().toLowerCase()}`;
    if (seenSettledFixtures.has(fixKey)) continue;
    if (s.eventId) seenSettledIds.add(s.eventId);
    seenSettledFixtures.add(fixKey);
    uniqueSettled.push(s);
  }

  const bangCal = buildBangCalibration(uniqueSettled);
  const ratings = buildHistoryRatings(uniqueSettled);
  const bangExtraHistRates = buildBangExtraHistRates(uniqueSettled);
  const settledLeagueMap = new Map<string, SpvSettledMatch[]>();
  for (const s of uniqueSettled) {
    const arr = settledLeagueMap.get(s.leagueName) ?? [];
    arr.push(s);
    settledLeagueMap.set(s.leagueName, arr);
  }

  const upcomingMatches: VirtualUpcomingMatch[] = [];
  const leagueCounts = new Map<string, { leagueId: string; leagueName: string; count: number }>();
  let pendingAdded = 0;

  for (const raw of allMatches) {
    const lgName = String(raw.tournamentName ?? "V-Football").trim();
    const lgId = String(raw.tournamentId ?? lgName);
    const cur = leagueCounts.get(lgName) ?? { leagueId: lgId, leagueName: lgName, count: 0 };
    cur.count += 1;
    leagueCounts.set(lgName, cur);
  }

  for (const raw of toFetch) {
    const marketList = oddsById.get(raw.id);
    if (!marketList) continue;

    const leagueName = String(raw.tournamentName ?? "V-Football").trim();
    const leagueId = String(raw.tournamentId ?? leagueName);
    const homeTeam = String(raw.homeTeamName ?? "Home").trim();
    const awayTeam = String(raw.awayTeamName ?? "Away").trim();
    const startIso = new Date(raw.scheduledTime).toISOString();
    const endIso = new Date(raw.scheduledTime + 120_000).toISOString();

    const parsed = parseMarkets(marketList);
    if (!parsed.odds1X2 && parsed.totals.length === 0) continue;

    const tot15 = parsed.totals.find((t) => t.line === "1.5") ?? null;
    const tot25 = parsed.totals.find((t) => t.line === "2.5") ?? null;
    const tot35 = parsed.totals.find((t) => t.line === "3.5") ?? null;
    const nextPendingHtFt =
      parsed.htFtOdds.size > 0
        ? Object.fromEntries(parsed.htFtOdds.entries())
        : null;
    const prevPending = pendingMap.get(raw.id);
    if (!prevPending) {
      pendingMap.set(raw.id, {
        eventId: raw.id,
        leagueId,
        leagueName,
        homeTeam,
        awayTeam,
        estimateStartTime: raw.scheduledTime,
        preOdds1X2: parsed.odds1X2,
        preOddsDc: parsed.doubleChance,
        preOddsO15: tot15 ? { over: tot15.over, under: tot15.under } : null,
        preOddsOu25: tot25 ? { over: tot25.over, under: tot25.under } : null,
        preOddsO35: tot35 ? { over: tot35.over, under: tot35.under } : null,
        preOddsBtts: parsed.btts ? { yes: parsed.btts.yes, no: parsed.btts.no } : null,
        preOddsHtFt: nextPendingHtFt,
        capturedAtMs: nowMs,
      });
      pendingAdded += 1;
    } else {
      let updated = false;
      if (!prevPending.preOddsDc && parsed.doubleChance) { prevPending.preOddsDc = parsed.doubleChance; updated = true; }
      if (!prevPending.preOddsO15 && tot15) { prevPending.preOddsO15 = { over: tot15.over, under: tot15.under }; updated = true; }
      if (!prevPending.preOddsOu25 && tot25) { prevPending.preOddsOu25 = { over: tot25.over, under: tot25.under }; updated = true; }
      if (!prevPending.preOddsO35 && tot35) { prevPending.preOddsO35 = { over: tot35.over, under: tot35.under }; updated = true; }
      if (!prevPending.preOddsBtts && parsed.btts) { prevPending.preOddsBtts = { yes: parsed.btts.yes, no: parsed.btts.no }; updated = true; }
      if (!prevPending.preOddsHtFt && nextPendingHtFt) { prevPending.preOddsHtFt = nextPendingHtFt; updated = true; }
      // Closing odds: always refresh last-seen prices for movement training.
      if (parsed.odds1X2) prevPending.closeOdds1X2 = parsed.odds1X2;
      if (tot25) prevPending.closeOddsOu25 = { over: tot25.over, under: tot25.under };
      if (tot35) prevPending.closeOddsO35 = { over: tot35.over, under: tot35.under };
      if (parsed.btts) prevPending.closeOddsBtts = { yes: parsed.btts.yes, no: parsed.btts.no };
      pendingAdded += 1;
    }

    const lb = ratings.leagueBase.get(leagueId);
    const lgCal = bangCal.byLeague.get(leagueName);
    const { lamH, lamA, htShare: mktHtShare, marketsUsed } = solveBangMultiMarketLambdas(parsed);
    const lgHist = settledLeagueMap.get(leagueName) ?? [];
    const lgHtShare = lgCal?.htShare ?? lb?.htShare ?? bangCal.globalHtShare;
    const lgDrawScale = lgCal?.drawScale ?? bangCal.globalDrawScale;
    const effectiveHtShare =
      mktHtShare !== null
        ? mktHtShare * 0.65 + lgHtShare * 0.35
        : lgHtShare;
    const poissonModel = buildPoissonFromLambdas(
      lamH,
      lamA,
      effectiveHtShare,
      lgHist.length,
      lgHist.length,
      { dixonRho: bangCal.dixonRho, drawScale: lgDrawScale },
    );

    // Blend vig-free Bangbet HT/FT market odds (60%) with calibrated Poisson HT/FT (40%)
    const htFtCodes: HtFtCode[] = ["1/1", "1/X", "1/2", "X/1", "X/X", "X/2", "2/1", "2/X", "2/2"];
    if (parsed.htFtMarketProbs.size >= 6) {
      let blendedSum = 0;
      const blendedRaw = {} as Record<HtFtCode, number>;
      for (const code of htFtCodes) {
        const mktP = parsed.htFtMarketProbs.get(code);
        const poiP = poissonModel.htFtProbs?.[code] ?? 0;
        const val = mktP !== undefined ? mktP * 0.6 + poiP * 0.4 : poiP;
        blendedRaw[code] = val;
        blendedSum += val;
      }
      if (blendedSum > 0) {
        let bestCode: HtFtCode = "1/1";
        let bestPct = -1;
        for (const code of htFtCodes) {
          const norm = Math.round((blendedRaw[code] / blendedSum) * 1000) / 10;
          poissonModel.htFtProbs[code] = norm;
          if (norm > bestPct) {
            bestPct = norm;
            bestCode = code;
          }
        }
        poissonModel.bestHtFtCode = bestCode;
        poissonModel.bestHtFtPct = bestPct;
      }
    }

    const htFt: VirtualHtFtPrice[] = [];
    for (const [code, price] of parsed.htFtOdds.entries()) {
      const modelProb = poissonModel.htFtProbs?.[code] ?? 0;
      const mktProb = parsed.htFtMarketProbs.get(code) ?? (1 / price) * 100;
      htFt.push({
        code,
        priceId: `${raw.id}:${code}`,
        odds: price,
        engineProbPct: modelProb,
        blendedProbPct: modelProb,
        leagueHistPct: mktProb,
        edgePct: Math.round((modelProb - (1 / price) * 100) * 10) / 10,
        fairOdds: modelProb > 0.2 ? Math.round((100 / modelProb) * 100) / 100 : 99,
      });
    }

    const sortedHtFt = [...htFt].sort((a, b) => b.blendedProbPct - a.blendedProbPct);
    const comebacks = htFt
      .filter((h) => h.code === "1/2" || h.code === "2/1")
      .sort((a, b) => b.blendedProbPct - a.blendedProbPct);
    const lgCbPct =
      lgHist.length > 0
        ? Math.round((lgHist.filter((x) => x.isComeback).length / lgHist.length) * 1000) / 10
        : 0;
    const cbProbSum =
      (poissonModel.htFtProbs?.["1/2"] ?? 0) + (poissonModel.htFtProbs?.["2/1"] ?? 0);

    const slot = roundSlotByMatchId.get(raw.id);
    const roundDt = new Date(slot?.startMs ?? raw.scheduledTime);
    const fallbackName = `${String(roundDt.getUTCHours()).padStart(2, "0")}:${String(roundDt.getUTCMinutes()).padStart(2, "0")}:${String(roundDt.getUTCSeconds()).padStart(2, "0")}`;
    const roundId = slot?.id ?? `ko_${raw.scheduledTime}`;
    const roundName = slot?.name ?? fallbackName;

    const hk = `${leagueId}:${homeTeam.toUpperCase()}`;
    const ak = `${leagueId}:${awayTeam.toUpperCase()}`;
    const hRaw = ratings.teamStatsRaw.get(hk);
    const aRaw = ratings.teamStatsRaw.get(ak);
    const pairRec = ratings.h2h.get(`${hk}>${ak}`);
    const hGf = hRaw && hRaw.n > 0 ? hRaw.gf / hRaw.n : lamH;
    const hGa = hRaw && hRaw.n > 0 ? hRaw.ga / hRaw.n : lamA;
    const aGf = aRaw && aRaw.n > 0 ? aRaw.gf / aRaw.n : lamA;
    const aGa = aRaw && aRaw.n > 0 ? aRaw.ga / aRaw.n : lamH;
    const preMatchTraits: VirtualPreMatchTraits = {
      combTot: Number((hGf + hGa + aGf + aGa).toFixed(2)),
      combDefLeak: Number((hGa + aGa).toFixed(2)),
      comb2H: Number((poissonModel.lambdaTotal * (1 - effectiveHtShare)).toFixed(2)),
      homeEdge: Number(((lamH - lamA)).toFixed(2)),
      h2hAvgGoals: pairRec && pairRec.n > 0 ? Number((pairRec.totalGoals / pairRec.n).toFixed(2)) : null,
      h2hSample: pairRec?.n ?? 0,
      leagueO35Pct: lb?.o35Pct ?? 27,
      leagueComebackPct: lb?.comebackPct ?? lgCbPct,
      homeMatches: hRaw?.n ?? 0,
      awayMatches: aRaw?.n ?? 0,
    };

    const openSnap = prevPending ?? pendingMap.get(raw.id);
    const marketMoves: Record<string, number> = {};
    const addMove = (key: string, openOdd: number | undefined, liveOdd: number | undefined) => {
      if (
        typeof openOdd === "number" &&
        typeof liveOdd === "number" &&
        openOdd > 1.02 &&
        liveOdd > 1.02
      ) {
        const mv = Math.round((openOdd / liveOdd - 1) * 1000) / 1000;
        if (Math.abs(mv) >= 0.005) marketMoves[key] = mv;
      }
    };
    if (openSnap) {
      addMove("home", openSnap.preOdds1X2?.home, parsed.odds1X2?.home);
      addMove("draw", openSnap.preOdds1X2?.draw, parsed.odds1X2?.draw);
      addMove("away", openSnap.preOdds1X2?.away, parsed.odds1X2?.away);
      addMove("dc1X", openSnap.preOddsDc?.dc1X, parsed.doubleChance?.dc1X);
      addMove("dc12", openSnap.preOddsDc?.dc12, parsed.doubleChance?.dc12);
      addMove("dcX2", openSnap.preOddsDc?.dcX2, parsed.doubleChance?.dcX2);
      addMove("over15", openSnap.preOddsO15?.over, tot15?.over);
      addMove("under15", openSnap.preOddsO15?.under, tot15?.under);
      addMove("over25", openSnap.preOddsOu25?.over, tot25?.over);
      addMove("under25", openSnap.preOddsOu25?.under, tot25?.under);
      addMove("over35", openSnap.preOddsO35?.over, tot35?.over);
      addMove("under35", openSnap.preOddsO35?.under, tot35?.under);
      addMove("bttsYes", openSnap.preOddsBtts?.yes, parsed.btts?.yes);
      addMove("bttsNo", openSnap.preOddsBtts?.no, parsed.btts?.no);
    }

    upcomingMatches.push({
      id: raw.id,
      seasonId: leagueId,
      roundId,
      roundName,
      roundStartIso: startIso,
      roundEndIso: endIso,
      matchStartIso: startIso,
      matchdayUrl: BANG_HUB_URL,
      leagueId,
      leagueName,
      regionName: leagueName,
      homeTeam,
      awayTeam,
      fixture: `${homeTeam} vs ${awayTeam}`,
      odds1X2: parsed.odds1X2,
      probs1X2: parsed.probs1X2,
      doubleChance: parsed.doubleChance,
      btts: parsed.btts,
      totals: parsed.totals,
      htFt,
      topHtFt: sortedHtFt[0] ?? null,
      topComeback: comebacks[0] ?? null,
      comebackScore: Math.round(cbProbSum * 10) / 10,
      scoringRating: Math.round(poissonModel.lambdaTotal * 100) / 100,
      leagueComebackPct: lgCbPct,
      homeAvgGoals: Math.round(lamH * 100) / 100,
      awayAvgGoals: Math.round(lamA * 100) / 100,
      homeComebackCount: hRaw?.cb ?? 0,
      awayComebackCount: aRaw?.cb ?? 0,
      homeLeadsLost: hRaw?.ll ?? 0,
      awayLeadsLost: aRaw?.ll ?? 0,
      homeStanding: null,
      awayStanding: null,
      recentH2H: [],
      thesis: `${marketsUsed}-mkt Poisson · xG ${poissonModel.lambdaHome.toFixed(2)}-${poissonModel.lambdaAway.toFixed(2)} · HT ${(effectiveHtShare * 100).toFixed(0)}%`,
      poissonModel,
      preMatchTraits,
      marketMoves,
      extraMarkets: parseAllExtraMarkets(
        marketList,
        lamH,
        lamA,
        effectiveHtShare,
        homeTeam,
        awayTeam,
        bangExtraHistRates,
        bangCal.dixonRho,
        lgDrawScale,
      ),
    });
  }

  // Cluster settled history strictly by simultaneous kickoff wave (<= 3s apart)
  const settledWaveById = makeKoWaveMap(
    uniqueSettled,
    (s) => s.eventId,
    (s) => s.estimateStartTime || Date.parse(s.capturedAtIso) || 0,
  );

  // Pure Bangbet full-odds twin matching with empirical Bangbet profile
  const bangTwinPool: FullOddsSettledTwin[] = uniqueSettled
    .filter((s) => Boolean(s.preOdds1X2))
    .map((s) => ({
      id: s.eventId,
      fixture: `${s.homeTeam} vs ${s.awayTeam}`,
      startTimeMs: s.estimateStartTime || Date.parse(s.capturedAtIso) || 0,
      leagueId: s.leagueId,
      leagueName: s.leagueName,
      htHome: s.htHome,
      htAway: s.htAway,
      ftHome: s.ftHome,
      ftAway: s.ftAway,
      ftResult: s.ftResult,
      htFtCode: s.htFtCode,
      odds1X2: s.preOdds1X2 ?? null,
      dc: s.preOddsDc ?? null,
      o15: s.preOddsO15 ?? null,
      o25: s.preOddsOu25 ?? null,
      o35: s.preOddsO35 ?? null,
      btts: s.preOddsBtts ?? null,
      htFt: s.preOddsHtFt ?? null,
    }));
  const preparedBangPool = prepareFullOddsTwinPool(bangTwinPool);

  for (const m of upcomingMatches) {
    const t15 = m.totals.find((t) => t.line === "1.5");
    const t25 = m.totals.find((t) => t.line === "2.5");
    const t35 = m.totals.find((t) => t.line === "3.5");
    const targetObj = {
      id: m.id,
      leagueId: m.leagueId,
      leagueName: m.leagueName,
      roundName: m.roundName,
      odds1X2: m.odds1X2 ? { home: m.odds1X2.home, draw: m.odds1X2.draw, away: m.odds1X2.away } : null,
      dc: m.doubleChance
        ? { dc1X: m.doubleChance.dc1X, dcX2: m.doubleChance.dcX2, dc12: m.doubleChance.dc12 }
        : null,
      o15: t15 ? { over: t15.over, under: t15.under } : null,
      o25: t25 ? { over: t25.over, under: t25.under } : null,
      o35: t35 ? { over: t35.over, under: t35.under } : null,
      btts: m.btts ? { yes: m.btts.yes, no: m.btts.no } : null,
      htFt: m.htFt.length > 0 ? Object.fromEntries(m.htFt.map((h) => [h.code, h.odds])) : null,
    };
    m.fullOddsBest100 = findFullOddsBest100Pick(targetObj, bangTwinPool, m.poissonModel, { profile: "bangbet" });
    m.tttPicks = findAllTttTwinPicks(targetObj, preparedBangPool, m.poissonModel, { profile: "bangbet" });
  }

  // Group upcoming rounds strictly by simultaneous kickoff wave
  const roundMap = new Map<
    string,
    { id: string; name: string; startIso: string; endIso: string; count: number; leagues: Set<string> }
  >();
  for (const m of upcomingMatches) {
    const existing = roundMap.get(m.roundId);
    if (existing) {
      existing.count += 1;
      existing.leagues.add(m.leagueName);
      if (m.roundStartIso < existing.startIso) existing.startIso = m.roundStartIso;
      if (m.roundEndIso > existing.endIso) existing.endIso = m.roundEndIso;
    } else {
      roundMap.set(m.roundId, {
        id: m.roundId,
        name: m.roundName,
        startIso: m.roundStartIso,
        endIso: m.roundEndIso,
        count: 1,
        leagues: new Set([m.leagueName]),
      });
    }
  }

  const upcomingRounds: VirtualRoundSummary[] = [...roundMap.values()]
    .sort((a, b) => a.startIso.localeCompare(b.startIso))
    .map((r) => ({
      id: r.id,
      seasonId: "bang-vfootball",
      seasonName: [...r.leagues].join(" · "),
      name: r.name,
      startIso: r.startIso,
      endIso: r.endIso,
      matchStartIso: r.startIso,
      matchdayUrl: BANG_HUB_URL,
      hasMarkets: true,
      matchCount: r.count,
    }));

  const settledById = new Map<string, SpvSettledMatch>();
  for (const s of uniqueSettled) {
    settledById.set(s.eventId, s);
  }
  const extraCalLegs: SettledExtraCalibrationLegInput[] = [];
  const seenExtraLegKeys = new Set<string>();
  const stdMkts = new Set(["1", "10", "18", "29", "47"]);
  for (const rec of book100Store.values()) {
    for (const leg of rec.legs) {
      if (stdMkts.has(leg.marketId)) continue;
      const settledMatch = settledById.get(leg.matchId);
      if (!settledMatch) continue;
      const dedupKey = `${leg.matchId}|${leg.marketId}|${leg.outcomeId}|${leg.specifiers ?? ""}`;
      if (seenExtraLegKeys.has(dedupKey)) continue;
      const graded = gradeBook100Leg(leg, settledMatch);
      if (graded.status === "hit" || graded.status === "miss") {
        seenExtraLegKeys.add(dedupKey);
        extraCalLegs.push({
          marketId: leg.marketId,
          outcomeId: leg.outcomeId,
          odds: graded.odds,
          won: graded.status === "hit",
        });
      }
    }
  }

  const { calibration: bookCalibration } = autoTrainCalibration("bang", uniqueSettled, extraCalLegs);
    try { runSelfAudit("bang", uniqueSettled); } catch { /* background audit never blocks scans */ }

  // Build isolated Bangbet RNG Brain early so live wave auto-booking can leverage it
  const bangVirtualMatches: VirtualSettledMatch[] = [];
  const bangOddsArchive: Record<string, VirtualOddsSnapshot> = {};
  for (const m of uniqueSettled) {
    const ts = m.estimateStartTime || Date.parse(m.capturedAtIso) || 0;
    const koSlot = settledWaveById.get(m.eventId);
    const dt = Number.isFinite(ts) && ts > 0 ? new Date(ts) : null;
    const roundTag =
      koSlot?.name ??
      (dt
        ? `${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}:${String(dt.getUTCSeconds()).padStart(2, "0")}`
        : "00:00:00");
    const roundId = koSlot?.id ?? (ts > 0 ? `ko_${ts}` : roundTag);
    const startTimeIso = dt ? dt.toISOString() : m.capturedAtIso;
    const isLeadLost =
      (m.htResult === "1" && m.ftResult !== "1") ||
      (m.htResult === "2" && m.ftResult !== "2");

    bangVirtualMatches.push({
      id: m.eventId,
      seasonId: "bang-vfootball",
      roundId,
      roundName: roundTag,
      leagueId: m.leagueId,
      leagueName: m.leagueName,
      regionName: m.leagueName,
      homeTeam: m.homeTeam,
      awayTeam: m.awayTeam,
      startTimeIso,
      htHome: m.htHome,
      htAway: m.htAway,
      shHome: Math.max(0, m.ftHome - m.htHome),
      shAway: Math.max(0, m.ftAway - m.htAway),
      ftHome: m.ftHome,
      ftAway: m.ftAway,
      htResult: m.htResult,
      ftResult: m.ftResult,
      htFtCode: m.htFtCode,
      isComeback: m.isComeback,
      isLeadLost,
      preOdds1X2: m.preOdds1X2 ?? null,
      preOddsDc: m.preOddsDc ?? null,
      preOddsO15: m.preOddsO15 ?? null,
      preOddsO25: m.preOddsOu25 ?? null,
      preOddsO35: m.preOddsO35 ?? null,
      preOddsBtts: m.preOddsBtts ?? null,
    });

    if (m.preOdds1X2) {
      const invH = 1 / m.preOdds1X2.home;
      const invD = 1 / m.preOdds1X2.draw;
      const invA = 1 / m.preOdds1X2.away;
      const sumInv = invH + invD + invA;
      bangOddsArchive[m.eventId] = {
        id: m.eventId,
        capturedAtMs: Date.parse(m.capturedAtIso) || ts || nowMs,
        seasonId: "bang-vfootball",
        roundId,
        matchStartIso: startTimeIso,
        regionName: m.leagueName,
        leagueName: m.leagueName,
        roundName: roundTag,
        fixture: `${m.homeTeam} vs ${m.awayTeam}`,
        odds1X2: m.preOdds1X2,
        probs1X2:
          sumInv > 0
            ? {
                home: (invH / sumInv) * 100,
                draw: (invD / sumInv) * 100,
                away: (invA / sumInv) * 100,
              }
            : null,
        dc: m.preOddsDc ?? null,
        o15: m.preOddsO15
          ? {
              over: m.preOddsO15.over,
              under: m.preOddsO15.under,
              overProbPct:
                ((1 / m.preOddsO15.over) / (1 / m.preOddsO15.over + 1 / m.preOddsO15.under)) * 100,
            }
          : null,
        o25: m.preOddsOu25
          ? {
              over: m.preOddsOu25.over,
              under: m.preOddsOu25.under,
              overProbPct:
                ((1 / m.preOddsOu25.over) / (1 / m.preOddsOu25.over + 1 / m.preOddsOu25.under)) * 100,
            }
          : null,
        o35: m.preOddsO35
          ? {
              over: m.preOddsO35.over,
              under: m.preOddsO35.under,
              overProbPct:
                ((1 / m.preOddsO35.over) / (1 / m.preOddsO35.over + 1 / m.preOddsO35.under)) * 100,
            }
          : null,
        btts: m.preOddsBtts
          ? {
              yes: m.preOddsBtts.yes,
              no: m.preOddsBtts.no,
              yesProbPct:
                ((1 / m.preOddsBtts.yes) / (1 / m.preOddsBtts.yes + 1 / m.preOddsBtts.no)) * 100,
            }
          : null,
        htFt: m.preOddsHtFt ?? null,
      };
    }
  }

  const rngBrain = buildRngBrain(bangVirtualMatches, bangOddsArchive, {
    stateFilePath: BANG_RNG_BRAIN_STATE_FILE,
    cacheTag: "bang",
    defaultRho: bangCal.dixonRho,
  });

  // Auto-plan & persist a Book accumulator for every open simultaneous wave (booked or not)
  let book100Dirty = false;
  const BOOK100_MODES: Book100Mode[] = ["low"]; // single focused mode (2027-01-01)
  const upcomingByWave = new Map<string, VirtualUpcomingMatch[]>();
  for (const m of upcomingMatches) {
    const arr = upcomingByWave.get(m.roundId) ?? [];
    arr.push(m);
    upcomingByWave.set(m.roundId, arr);
  }
  for (const [wRoundId, waveMatches] of upcomingByWave.entries()) {
    const waveStartMs =
      Date.parse(waveMatches[0]?.matchStartIso || waveMatches[0]?.roundStartIso || "") || 0;
    for (const target of BOOK_ODDS_TARGETS) {
      for (const mode of BOOK100_MODES) {
        const existing = findSavedBook100Round(
          book100Store,
          wRoundId,
          waveMatches.map((m) => m.id),
          waveStartMs,
          mode,
          target,
        );
        if (existing?.wasBooked) continue;
        const storeKey = makeBook100StoreKey(existing?.roundId ?? wRoundId, mode, target);
        const prevMatchCount = solvedWaveMatchCounts.get(storeKey) ?? 0;
        if (
          !existing ||
          (waveStartMs > nowMs + 15_000 &&
            (existing.algoVersion !== BOOK_ALGO_VERSION ||
              waveMatches.length > prevMatchCount ||
              // Final-odds re-solve: inside 2 min to kickoff, refresh at
              // most every 25s so slips use closing prices.
              (waveStartMs - nowMs < 120_000 &&
                nowMs - (existing.updatedAtMs ?? 0) > 25_000)))
        ) {
          const plan = buildBook100WavePlan(waveMatches, {
            provider: "bang",
            targetOdds: getBookTargetSolveOdds(target),
            minOdds: target,
            mode,
            calibration: bookCalibration,
            rngBrain,
          });
          solvedWaveMatchCounts.set(storeKey, waveMatches.length);
          if (plan && plan.totalOdds >= target) {
            const targetKey = existing?.roundId ?? plan.roundId;
            const resolvedKey = makeBook100StoreKey(targetKey, mode, target);
            solvedWaveMatchCounts.set(resolvedKey, waveMatches.length);
            book100Store.set(resolvedKey, {
              roundId: targetKey,
              roundName: plan.roundName,
              startTimeMs: waveStartMs || Date.parse(plan.startTimeIso) || nowMs,
              startTimeIso: plan.startTimeIso,
              mode,
              targetOdds: target,
              legs: plan.legs,
              totalOdds: plan.totalOdds,
              winProbPct: plan.winProbPct,
              wasBooked: false,
              bookingCode: null,
              shareUrl: null,
              source: "live",
              createdAtMs: existing?.createdAtMs ?? existing?.updatedAtMs ?? nowMs,
              updatedAtMs: nowMs,
              algoVersion: BOOK_ALGO_VERSION,
            });
            book100Dirty = true;
          }
        }
      }
    }
    // Isolated Book 10 Over 3.5 wave tracking (solver chooses leg count)
    {
      const existingO35 = findSavedBook100Round(
        book100Store,
        wRoundId,
        waveMatches.map((m) => m.id),
        waveStartMs,
        "big",
        10,
        "over35",
      );
      if (!existingO35?.wasBooked) {
        const o35Key = makeBook100StoreKey(existingO35?.roundId ?? wRoundId, "big", 10, "over35");
        const prevMatchCountO35 = solvedWaveMatchCounts.get(o35Key) ?? 0;
        if (
          !existingO35 ||
          (waveStartMs > nowMs + 15_000 &&
            (existingO35.algoVersion !== BOOK_ALGO_VERSION ||
              waveMatches.length > prevMatchCountO35 ||
              (waveStartMs - nowMs < 120_000 &&
                nowMs - (existingO35.updatedAtMs ?? 0) > 25_000)))
        ) {
          const planO35 = buildBook10Over35WavePlan(waveMatches, {
            provider: "bang",
            minOdds: 10,
            calibration: bookCalibration,
            rngBrain,
          });
          solvedWaveMatchCounts.set(o35Key, waveMatches.length);
          if (planO35 && planO35.legs.length > 0 && planO35.totalOdds >= 10) {
            const targetKeyO35 = existingO35?.roundId ?? planO35.roundId;
            const resolvedO35Key = makeBook100StoreKey(targetKeyO35, "big", 10, "over35");
            solvedWaveMatchCounts.set(resolvedO35Key, waveMatches.length);
            book100Store.set(resolvedO35Key, {
              roundId: targetKeyO35,
              roundName: planO35.roundName,
              startTimeMs: waveStartMs || Date.parse(planO35.startTimeIso) || nowMs,
              startTimeIso: planO35.startTimeIso,
              mode: "big",
              targetOdds: 10,
              variant: "over35",
              legs: planO35.legs,
              totalOdds: planO35.totalOdds,
              winProbPct: planO35.winProbPct,
              wasBooked: false,
              bookingCode: null,
              shareUrl: null,
              source: "live",
              createdAtMs: existingO35?.createdAtMs ?? existingO35?.updatedAtMs ?? nowMs,
              updatedAtMs: nowMs,
              algoVersion: BOOK_ALGO_VERSION,
            });
            book100Dirty = true;
          }
        }
      }
    }
  }

  // Keep pending map bounded and persisted across restarts
  if (pendingMap.size > MAX_PENDING_SNAPSHOTS) {
    const oldest = [...pendingMap.entries()].sort((a, b) => a[1].estimateStartTime - b[1].estimateStartTime);
    for (const [k] of oldest.slice(0, pendingMap.size - MAX_PENDING_SNAPSHOTS + 100)) {
      pendingMap.delete(k);
    }
    pendingAdded += 1;
  }
  if (pendingAdded > 0) {
    savePendingMap(pendingMap);
  }

  // Poll recently finished matches before building history payload
  await pollPendingResults(nowMs).catch(() => undefined);

  const leagues: SpvLeagueStat[] = [...leagueCounts.values()]
    .map((lg) => {
      const s = settledLeagueMap.get(lg.leagueName) ?? [];
      const n = s.length;
      const totGoals = s.reduce((acc, m) => acc + m.totalGoals, 0);
      const htGoals = s.reduce((acc, m) => acc + m.htHome + m.htAway, 0);
      const o25 = s.filter((m) => m.over25).length;
      const btts = s.filter((m) => m.btts).length;
      const draws = s.filter((m) => m.ftResult === "X").length;
      const comebacks = s.filter((m) => m.isComeback).length;
      return {
        leagueId: lg.leagueId,
        regionName: lg.leagueName,
        leagueName: lg.leagueName,
        upcomingCount: upcomingMatches.filter((u) => u.leagueName === lg.leagueName).length,
        liveCount: 0,
        settledCount: n,
        avgGoals: n > 0 ? Math.round((totGoals / n) * 100) / 100 : 0,
        htSharePct: totGoals > 0 ? Math.round((htGoals / totGoals) * 1000) / 10 : 44,
        over25Pct: n > 0 ? Math.round((o25 / n) * 1000) / 10 : 0,
        bttsPct: n > 0 ? Math.round((btts / n) * 1000) / 10 : 0,
        drawPct: n > 0 ? Math.round((draws / n) * 1000) / 10 : 0,
        comebackPct: n > 0 ? Math.round((comebacks / n) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.upcomingCount - a.upcomingCount || a.leagueName.localeCompare(b.leagueName));

  const nAll = uniqueSettled.length;
  const sumGoals = uniqueSettled.reduce((acc, m) => acc + m.totalGoals, 0);
  const sumHt = uniqueSettled.reduce((acc, m) => acc + m.htHome + m.htAway, 0);

  const settledWithModels = uniqueSettled.slice(0, 600).map((m) => {
    const lgHist = settledLeagueMap.get(m.leagueName) ?? [];
    const hk = `${m.leagueId}:${m.homeTeam.toUpperCase()}`;
    const ak = `${m.leagueId}:${m.awayTeam.toUpperCase()}`;
    const hRaw = ratings.teamStatsRaw.get(hk);
    const aRaw = ratings.teamStatsRaw.get(ak);
    const pairRec = ratings.h2h.get(`${hk}>${ak}`);
    const lb = ratings.leagueBase.get(m.leagueId);
    const lgCal = bangCal.byLeague.get(m.leagueName);
    const htShare = lgCal?.htShare ?? lb?.htShare ?? bangCal.globalHtShare;
    const drawScale = lgCal?.drawScale ?? bangCal.globalDrawScale;
    const rawH = m.preOdds1X2 ? 1 / m.preOdds1X2.home : m.ftHome > m.ftAway ? 1 / 1.85 : m.ftHome < m.ftAway ? 1 / 3.4 : 1 / 2.65;
    const rawD = m.preOdds1X2 ? 1 / m.preOdds1X2.draw : 1 / 3.4;
    const rawA = m.preOdds1X2 ? 1 / m.preOdds1X2.away : m.ftAway > m.ftHome ? 1 / 1.85 : m.ftAway < m.ftHome ? 1 / 3.4 : 1 / 2.65;
    const sum = rawH + rawD + rawA;
    const probs1X2 = {
      home: (rawH / sum) * 100,
      draw: (rawD / sum) * 100,
      away: (rawA / sum) * 100,
    };
    const o25Prob = m.preOddsOu25
      ? ((1 / m.preOddsOu25.over) / ((1 / m.preOddsOu25.over) + (1 / m.preOddsOu25.under))) * 100
      : 49.9;
    const { lamH, lamA } = solveMarketLambdas(probs1X2, o25Prob);
    const pm = buildPoissonFromLambdas(lamH, lamA, htShare, lgHist.length, lgHist.length, {
      dixonRho: bangCal.dixonRho,
      drawScale,
    });
    const hGf = hRaw && hRaw.n > 0 ? hRaw.gf / hRaw.n : lamH;
    const hGa = hRaw && hRaw.n > 0 ? hRaw.ga / hRaw.n : lamA;
    const aGf = aRaw && aRaw.n > 0 ? aRaw.gf / aRaw.n : lamA;
    const aGa = aRaw && aRaw.n > 0 ? aRaw.ga / aRaw.n : lamH;
    const preMatchTraits: VirtualPreMatchTraits = {
      combTot: Number((hGf + hGa + aGf + aGa).toFixed(2)),
      combDefLeak: Number((hGa + aGa).toFixed(2)),
      comb2H: Number((pm.lambdaTotal * (1 - htShare)).toFixed(2)),
      homeEdge: Number((lamH - lamA).toFixed(2)),
      h2hAvgGoals: pairRec && pairRec.n > 0 ? Number((pairRec.totalGoals / pairRec.n).toFixed(2)) : null,
      h2hSample: pairRec?.n ?? 0,
      leagueO35Pct: lb?.o35Pct ?? 27,
      leagueComebackPct: lb?.comebackPct ?? 4.1,
      homeMatches: hRaw?.n ?? 0,
      awayMatches: aRaw?.n ?? 0,
    };
    const targetObj = m.preOdds1X2
      ? {
          id: m.eventId,
          startTimeMs: m.estimateStartTime || Date.parse(m.capturedAtIso) || 0,
          leagueId: m.leagueId,
          leagueName: m.leagueName,
          odds1X2: m.preOdds1X2,
          dc: m.preOddsDc ?? null,
          o15: m.preOddsO15 ?? null,
          o25: m.preOddsOu25 ?? null,
          o35: m.preOddsO35 ?? null,
          btts: m.preOddsBtts ?? null,
          htFt: m.preOddsHtFt ?? null,
        }
      : {
          id: m.eventId,
          startTimeMs: m.estimateStartTime || Date.parse(m.capturedAtIso) || 0,
          leagueId: m.leagueId,
          leagueName: m.leagueName,
          odds1X2: {
            home: m.ftHome > m.ftAway ? 1.85 : m.ftHome < m.ftAway ? 3.4 : 2.65,
            draw: 3.4,
            away: m.ftAway > m.ftHome ? 1.85 : m.ftAway < m.ftHome ? 3.4 : 2.65,
          },
          dc: { dc1X: 1.25, dcX2: 1.25, dc12: 1.35 },
          o15: { over: 1.35, under: 3.1 },
          o25: { over: 2.1, under: 1.72 },
          o35: { over: 3.75, under: 1.28 },
          btts: { yes: 1.82, no: 1.95 },
          htFt: null,
        };
    const fullOddsBest100 = findFullOddsBest100Pick(targetObj, bangTwinPool, pm, { profile: "bangbet" });
    const tttPicks = findAllTttTwinPicks(targetObj, preparedBangPool, pm, { profile: "bangbet" });
    const koSlot = settledWaveById.get(m.eventId);
    const fallbackMs = m.estimateStartTime || Date.parse(m.capturedAtIso) || 0;
    const fallbackDt = Number.isFinite(fallbackMs) && fallbackMs > 0 ? new Date(fallbackMs) : null;
    const fallbackName = fallbackDt
      ? `${String(fallbackDt.getUTCHours()).padStart(2, "0")}:${String(fallbackDt.getUTCMinutes()).padStart(2, "0")}:${String(fallbackDt.getUTCSeconds()).padStart(2, "0")}`
      : "00:00:00";
    return {
      ...m,
      roundId: koSlot?.id ?? `ko_${fallbackMs}`,
      roundName: koSlot?.name ?? fallbackName,
      poissonModel: pm,
      preMatchTraits,
      fullOddsBest100,
      tttPicks,
    };
  });

  // Grade Book 100 results for every settled KO round (both auto-tracked and manually booked)
  const settledRoundsMap = new Map<string, typeof settledWithModels>();
  for (const sm of settledWithModels) {
    const rId = sm.roundId || "unknown";
    const arr = settledRoundsMap.get(rId) ?? [];
    arr.push(sm);
    settledRoundsMap.set(rId, arr);
  }
  const book100Rounds: Book100RoundHistoryItem[] = [];
  for (const [sRoundId, sItems] of settledRoundsMap.entries()) {
    const first = sItems[0];
    const rStartMs = sRoundId.startsWith("ko_")
      ? Number(sRoundId.slice(3)) || first.estimateStartTime || Date.parse(first.capturedAtIso) || 0
      : first.estimateStartTime || Date.parse(first.capturedAtIso) || 0;
    const rName = first.roundName || sRoundId;
    const rIso =
      Number.isFinite(rStartMs) && rStartMs > 0
        ? new Date(rStartMs).toISOString()
        : first.capturedAtIso;
    for (const target of BOOK_ODDS_TARGETS) {
      for (const mode of BOOK100_MODES) {
        let saved = findSavedBook100Round(
          book100Store,
          sRoundId,
          sItems.map((x) => x.eventId),
          rStartMs,
          mode,
          target,
        );
        if (
          (!saved ||
            (!saved.wasBooked &&
              saved.source === "archived" &&
              saved.algoVersion !== BOOK_ALGO_VERSION)) &&
          sItems.length >= 2
        ) {
          const minOdds = target;
          const targetOdds = getBookTargetSolveOdds(target);
          const reconstructed = buildBook100FromArchivedSettled(
            sRoundId,
            rName,
            rIso,
            sItems,
            { provider: "bang", mode, targetOdds, minOdds, calibration: bookCalibration, rngBrain },
          );
          if (reconstructed && reconstructed.totalOdds >= minOdds) {
            saved = {
              roundId: sRoundId,
              roundName: rName,
              startTimeMs: rStartMs,
              startTimeIso: rIso,
              mode,
              targetOdds: target,
              legs: reconstructed.legs,
              totalOdds: reconstructed.totalOdds,
              winProbPct: reconstructed.winProbPct,
              wasBooked: false,
              bookingCode: null,
              shareUrl: null,
              source: "archived",
              createdAtMs: nowMs,
              updatedAtMs: nowMs,
              algoVersion: BOOK_ALGO_VERSION,
            };
            book100Store.set(makeBook100StoreKey(sRoundId, mode, target), saved);
            book100Dirty = true;
          }
        }
        if (saved) {
          book100Rounds.push(
            gradeSavedBook100Round(saved, settledById, sRoundId, rName, rIso),
          );
        }
      }
    }
    // Isolated Book 10 Over 3.5 settled reconstruction & grading
    {
      let savedO35 = findSavedBook100Round(
        book100Store,
        sRoundId,
        sItems.map((x) => x.eventId),
        rStartMs,
        "big",
        10,
        "over35",
      );
      if (
        (!savedO35 ||
          (!savedO35.wasBooked &&
            savedO35.source === "archived" &&
            savedO35.algoVersion !== BOOK_ALGO_VERSION)) &&
        sItems.length >= 2
      ) {
        const reconstructedO35 = buildBook10Over35FromArchivedSettled(
          sRoundId,
          rName,
          rIso,
          sItems,
          { provider: "bang", minOdds: 10, calibration: bookCalibration, rngBrain },
        );
        if (
          reconstructedO35 &&
          reconstructedO35.legs.length > 0 &&
          reconstructedO35.totalOdds >= 10
        ) {
          savedO35 = {
            roundId: sRoundId,
            roundName: rName,
            startTimeMs: rStartMs,
            startTimeIso: rIso,
            mode: "big",
            targetOdds: 10,
            variant: "over35",
            legs: reconstructedO35.legs,
            totalOdds: reconstructedO35.totalOdds,
            winProbPct: reconstructedO35.winProbPct,
            wasBooked: false,
            bookingCode: null,
            shareUrl: null,
            source: "archived",
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
            algoVersion: BOOK_ALGO_VERSION,
          };
          book100Store.set(makeBook100StoreKey(sRoundId, "big", 10, "over35"), savedO35);
          book100Dirty = true;
        }
      }
      if (savedO35) {
        book100Rounds.push(
          gradeSavedBook100Round(savedO35, settledById, sRoundId, rName, rIso),
        );
      }
    }
  }
  book100Rounds.sort(
    (a, b) => (Date.parse(b.startTimeIso) || 0) - (Date.parse(a.startTimeIso) || 0),
  );
  if (book100Dirty || book100Store.size > MAX_BOOK100_ROUNDS * 11) {
    saveBook100Store(book100Store);
  }

  return {
    fetchedAt: new Date(nowMs).toISOString(),
    cached: false,
    hubUrl: BANG_HUB_URL,
    training: {
      settledMatchesCount: nAll,
      trackedSnapshotsCount: pendingMap.size,
      leaguesCount: leagues.length,
      avgGoals: nAll > 0 ? Math.round((sumGoals / nAll) * 100) / 100 : 0,
      htSharePct: sumGoals > 0 ? Math.round((sumHt / sumGoals) * 1000) / 10 : 44,
      over25Pct:
        nAll > 0
          ? Math.round((uniqueSettled.filter((m) => m.over25).length / nAll) * 1000) / 10
          : 0,
      bttsPct:
        nAll > 0
          ? Math.round((uniqueSettled.filter((m) => m.btts).length / nAll) * 1000) / 10
          : 0,
    },
    leagues,
    upcomingMatches,
    upcomingRounds,
    allUpcomingCount: upcomingRaw.length,
    settledMatches: settledWithModels.slice(0, 250),
    preMatchPatterns: buildSpvPatterns(uniqueSettled),
    rngBrain,
    bookCalibration,
    // Payload slimming: recent rounds only (full record stays server-side).
    book100Rounds: book100Rounds.slice(0, 720),
    // Phase 2: scoreboard over the full stored record (not just the
    // settled rounds shown in the history list), live vs backtest split.
    book100Scoreboard: buildBook100Scoreboard(
      "bang",
      [...book100Store.values()].map((rec) =>
        gradeSavedBook100Round(rec, settledById, rec.roundId, rec.roundName, rec.startTimeIso),
      ),
      { currentAlgoVersion: BOOK_ALGO_VERSION },
    ),
  };
}

function loadBangSnapshot(): void {
  if (cachedResp) return;
  try {
    const text = readDataFileTextSync(SNAPSHOT_FILE);
    if (!text) return;
    const raw = JSON.parse(text) as {
      savedAtMs?: number;
      payload?: BangLabResponse;
    };
    if (raw?.payload && Array.isArray(raw.payload.upcomingMatches)) {
      cachedResp = { ...raw.payload, cached: true };
      // Mark as stale so background refresh immediately pulls fresh live odds.
      cachedAtMs = 0;
    }
  } catch {
    // Ignore corrupted snapshot
  }
}

function saveBangSnapshot(payload: BangLabResponse): void {
  void writeDataAtomicAsync(
    SNAPSHOT_FILE,
    JSON.stringify({ savedAtMs: Date.now(), payload }),
  ).catch(() => undefined);
}

function triggerBangRefresh(): Promise<BangLabResponse> {
  if (inFlight) return inFlight;
  const task = fetchLiveBangLab()
    .then((result) => {
      if (
        result.upcomingMatches.length === 0 &&
        cachedResp &&
        cachedResp.upcomingMatches.length > 0
      ) {
        cachedAtMs = Date.now() - 15_000;
        return { ...cachedResp, cached: true };
      }
      cachedResp = result;
      cachedAtMs = Date.now();
      if (result.upcomingMatches.length > 0) {
        saveBangSnapshot(result);
      }
      return result;
    })
    .catch((err) => {
      if (cachedResp) {
        return { ...cachedResp, cached: true };
      }
      throw err;
    })
    .finally(() => {
      if (inFlight === task) inFlight = null;
    });
  inFlight = task;
  return task;
}

export async function scanBangLab(forceRefresh = false): Promise<BangLabResponse> {
  loadBangSnapshot();
  const now = Date.now();
  if (!forceRefresh && cachedResp) {
    const cacheAgeMs = now - cachedAtMs;
    const hasOpenFutureMatch = cachedResp.upcomingMatches.some((m) => {
      const ms = Date.parse(m.matchStartIso || m.roundStartIso);
      return Number.isFinite(ms) && ms > now + 5_000;
    });
    const serverlessNeedsFresh =
      isServerlessRuntime() && (!hasOpenFutureMatch || cacheAgeMs > 45_000);

    if (!serverlessNeedsFresh) {
      if (cacheAgeMs >= CACHE_TTL_MS && !inFlight) {
        const bg = setTimeout(() => {
          if (!inFlight) void triggerBangRefresh().catch(() => undefined);
        }, 50);
        if (typeof bg.unref === "function") bg.unref();
      }
      return { ...cachedResp, cached: true };
    }
  }
  return triggerBangRefresh();
}

export function startBangBackgroundCollector(): void {
  if (collectorStarted) return;
  collectorStarted = true;
  loadBangSnapshot();
  setTimeout(() => {
    void scanBangLab(true).catch(() => undefined);
    setInterval(() => {
      void scanBangLab(true).catch(() => undefined);
    }, COLLECT_INTERVAL_MS);
  }, 6_500);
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
}

export interface BangBookResult {
  bookingCode: string;
  shareUrl: string;
  bookedCount: number;
  skippedCount: number;
  skippedReasons: string[];
  totalOdds: number;
  bookedLegs: Array<{
    matchId: string;
    fixture: string;
    leagueName: string;
    marketName: string;
    outcomeName: string;
    odds: number;
  }>;
}

function normSpecStr(s: string | undefined): string {
  return String(s ?? "").trim().replace(/&+$/, "");
}

export async function bookBangSelections(
  rawLegs: BangBookSelectionInput[],
  minTotalOdds?: number,
  book100Meta?: {
    roundId?: string;
    roundName?: string;
    startTimeIso?: string;
    winProbPct?: number;
    mode?: Book100Mode;
    targetOdds?: BookOddsTarget;
    variant?: "over35";
  },
): Promise<BangBookResult> {
  if (!Array.isArray(rawLegs) || rawLegs.length === 0) {
    throw new Error("Select at least one match to book.");
  }

  // Deduplicate by matchId (Bangbet accumulator permits at most 1 market selection per match)
  const uniqueByMatch = new Map<string, BangBookSelectionInput>();
  for (const leg of rawLegs.slice(0, 40)) {
    const matchId = String(leg.matchId ?? "").trim();
    const marketId = String(leg.marketId ?? "").trim();
    const outcomeId = String(leg.outcomeId ?? "").trim();
    if (!matchId || !marketId || !outcomeId) continue;
    uniqueByMatch.set(matchId, {
      matchId,
      marketId,
      outcomeId,
      specifiers: typeof leg.specifiers === "string" ? leg.specifiers : "",
      label: typeof leg.label === "string" ? leg.label : "",
      fixture: typeof leg.fixture === "string" ? leg.fixture : "",
      leagueName: typeof leg.leagueName === "string" ? leg.leagueName : "",
      odds: typeof leg.odds === "number" ? leg.odds : undefined,
    });
  }

  const legs = [...uniqueByMatch.values()];
  if (legs.length === 0) {
    throw new Error("No valid Bangbet market selections found.");
  }

  const nowMs = Date.now();
  const oddsDataById = new Map<string, RawBangOddsResponse["data"]>();
  for (let i = 0; i < legs.length; i += ODDS_BATCH_SIZE) {
    const batch = legs.slice(i, i + ODDS_BATCH_SIZE);
    const resList = await Promise.all(
      batch.map((leg) =>
        postJson<RawBangOddsResponse>(
          `${BANG_API_BASE}/match/odds`,
          {
            country: "ng",
            matchId: leg.matchId,
            producer: 6,
            sportId: "sr:sport:1",
          },
          7_000,
        ).catch(() => null),
      ),
    );
    batch.forEach((leg, idx) => {
      if (resList[idx]?.data) {
        oddsDataById.set(leg.matchId, resList[idx]?.data);
      }
    });
  }

  interface BangShareItem {
    sportId: string;
    eventId: string;
    producer: number;
    marketId: string;
    specifiers: string;
    outcomeId: string;
    amount: number;
    odds: number;
    specifierKeys: string;
    eventName: string;
    scheduledTime: number;
    marketName: string;
    outcomeName: string;
    categoryId: string;
    tournamentId: string;
  }

  const items: BangShareItem[] = [];
  const bookedLegs: BangBookResult["bookedLegs"] = [];
  const skippedReasons: string[] = [];

  for (const leg of legs) {
    const dm = oddsDataById.get(leg.matchId);
    const fixtureLabel =
      String(dm?.name || leg.fixture || `${dm?.homeTeamName ?? ""} vs ${dm?.awayTeamName ?? ""}`).trim() ||
      leg.matchId;
    if (!dm) {
      skippedReasons.push(`${fixtureLabel}: market data unavailable`);
      continue;
    }
    const sched = Number(dm.scheduledTime ?? 0);
    const status = String(dm.matchStatus ?? "");
    if (!Number.isFinite(sched) || sched <= nowMs + 2_000 || /ended|closed|finish|complete/i.test(status)) {
      skippedReasons.push(`${fixtureLabel}: round already started`);
      continue;
    }

    const grp = (dm.marketList ?? []).find((g) => String(g.id ?? "") === leg.marketId);
    if (!grp) {
      skippedReasons.push(`${fixtureLabel}: market ${leg.marketId} closed`);
      continue;
    }

    const wantedSpec = normSpecStr(leg.specifiers);
    const subs = grp.markets ?? [];
    const sub =
      (wantedSpec
        ? subs.find((s) => normSpecStr(s.specifiers) === wantedSpec)
        : undefined) ??
      subs.find((s) => (s.outcomes ?? []).some((o) => String(o.id ?? "") === leg.outcomeId)) ??
      subs[0];

    const out = (sub?.outcomes ?? []).find((o) => String(o.id ?? "") === leg.outcomeId);
    const liveOdds = Number(out?.odds ?? 0);
    if (
      !sub ||
      !out ||
      out.active === false ||
      out.outcomeActive === false ||
      !Number.isFinite(liveOdds) ||
      liveOdds <= 1.0
    ) {
      skippedReasons.push(`${fixtureLabel}: outcome ${leg.label || leg.outcomeId} suspended`);
      continue;
    }

    const marketName = String(grp.name || "Market");
    const outcomeName = String(out.desc || leg.label || leg.outcomeId);
    items.push({
      sportId: String(dm.sportId || "sr:sport:1"),
      eventId: String(dm.id || leg.matchId),
      producer: Number(dm.producer ?? 6),
      marketId: String(grp.id ?? leg.marketId),
      specifiers: String(sub.specifiers ?? leg.specifiers ?? ""),
      outcomeId: String(out.id ?? leg.outcomeId),
      amount: 0,
      odds: liveOdds,
      specifierKeys: String(sub.specifiersKeys ?? ""),
      eventName: fixtureLabel,
      scheduledTime: sched,
      marketName,
      outcomeName,
      categoryId: String(dm.categoryId || "sr:category:1111"),
      tournamentId: String(dm.tournamentId || ""),
    });
    bookedLegs.push({
      matchId: String(dm.id || leg.matchId),
      fixture: fixtureLabel,
      leagueName: String(dm.tournamentName || leg.leagueName || "V-Football"),
      marketName,
      outcomeName,
      odds: Math.round(liveOdds * 100) / 100,
    });
  }

  if (items.length === 0) {
    throw new Error(
      skippedReasons[0]
        ? `No open selections to book (${skippedReasons.slice(0, 2).join("; ")}). Refresh for the next round.`
        : "No open Bangbet selections available to book.",
    );
  }

  const totalOdds =
    Math.round(items.reduce((acc, it) => acc * it.odds, 1) * 100) / 100;

  if (
    typeof minTotalOdds === "number" &&
    Number.isFinite(minTotalOdds) &&
    minTotalOdds > 1 &&
    totalOdds < minTotalOdds
  ) {
    const minLabel =
      minTotalOdds % 1 === 0 ? `${minTotalOdds.toFixed(0)}.00` : minTotalOdds.toFixed(2);
    throw new Error(
      `Live Bangbet odds settled at ${totalOdds.toFixed(2)} (below ${minLabel} minimum).${
        skippedReasons.length > 0 ? ` Skipped: ${skippedReasons.slice(0, 2).join("; ")}` : ""
      }`,
    );
  }

  const shareRes = await postJson<{
    result?: number;
    info?: string;
    data?: string;
  }>(
    `${BANG_API_BASE}/share`,
    {
      country: "ng",
      betType: items.length === 1 ? 0 : 1,
      device: "acelab-web",
      items,
    },
    10_000,
  );

  const code = typeof shareRes?.data === "string" ? shareRes.data.trim() : "";
  if (shareRes?.result !== 1 || !code) {
    throw new Error(shareRes?.info || "Bangbet rejected booking slip request.");
  }

  const shareUrl = `https://www.bangbet.com/ng/?bookingCode=${encodeURIComponent(code)}`;

  if (
    (typeof minTotalOdds === "number" && minTotalOdds >= 1.5) ||
    Boolean(book100Meta)
  ) {
    const firstMs = items[0]?.scheduledTime || Date.now();
    const dt = new Date(firstMs);
    const derivedRoundId = book100Meta?.roundId || `ko_${firstMs}`;
    const derivedRoundName =
      book100Meta?.roundName ||
      `${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}:${String(dt.getUTCSeconds()).padStart(2, "0")}`;
    const derivedIso = book100Meta?.startTimeIso || dt.toISOString();
    const bookedMode: Book100Mode = book100Meta?.mode || "low";
    const bookedTarget: BookOddsTarget =
      book100Meta?.targetOdds ||
      (totalOdds >= 10
              ? 10
              : totalOdds >= 5
                ? 5
                : totalOdds >= 4
                  ? 4
                  : totalOdds >= 3
                    ? 3
                    : 2);
    const bookedVariant = book100Meta?.variant === "over35" ? ("over35" as const) : undefined;
    const legByMatch = new Map(legs.map((l) => [l.matchId, l]));
    const existingBook100 = findSavedBook100Round(
      book100Store,
      derivedRoundId,
      items.map((it) => it.eventId),
      firstMs,
      bookedMode,
      bookedTarget,
      bookedVariant,
    );
    const targetKey = existingBook100?.roundId || derivedRoundId;
    book100Store.set(makeBook100StoreKey(targetKey, bookedMode, bookedTarget, bookedVariant), {
      roundId: targetKey,
      roundName: existingBook100?.roundName || derivedRoundName,
      startTimeMs: existingBook100?.startTimeMs || firstMs,
      startTimeIso: existingBook100?.startTimeIso || derivedIso,
      mode: bookedMode,
      targetOdds: bookedTarget,
      ...(bookedVariant ? { variant: bookedVariant } : {}),
      legs: items.map((it, idx) => {
        const orig = legByMatch.get(it.eventId);
        return {
          matchId: it.eventId,
          marketId: it.marketId,
          outcomeId: it.outcomeId,
          specifiers: it.specifiers,
          label: orig?.label || `${it.marketName} · ${it.outcomeName}`,
          fixture: it.eventName,
          leagueName: bookedLegs[idx]?.leagueName || orig?.leagueName || "V-Football",
          odds: Math.round(it.odds * 100) / 100,
          roundId: targetKey,
          startTimeIso: derivedIso,
        };
      }),
      totalOdds,
      winProbPct:
        typeof book100Meta?.winProbPct === "number" && Number.isFinite(book100Meta.winProbPct)
          ? book100Meta.winProbPct
          : existingBook100?.winProbPct ?? 1.0,
      wasBooked: true,
      bookingCode: code,
      shareUrl,
      source: "booked",
      createdAtMs: existingBook100?.createdAtMs ?? existingBook100?.updatedAtMs ?? Date.now(),
      updatedAtMs: Date.now(),
      algoVersion: BOOK_ALGO_VERSION,
    });
    saveBook100Store(book100Store);
  }

  return {
    bookingCode: code,
    shareUrl,
    bookedCount: items.length,
    skippedCount: skippedReasons.length,
    skippedReasons,
    totalOdds,
    bookedLegs,
  };
}

export function getBangBookAuditReport(): BookEngineAuditReport {
  const store = loadBook100Store();
  const history = loadHistory();
  const settledById = new Map<string, SpvSettledMatch>();
  for (const m of history.settled) {
    if (m?.eventId) settledById.set(m.eventId, m);
  }
  const graded: Book100RoundHistoryItem[] = [];
  for (const rec of store.values()) {
    graded.push(
      gradeSavedBook100Round(
        rec,
        settledById,
        rec.roundId,
        rec.roundName,
        rec.startTimeIso,
      ),
    );
  }
  return buildEngineAuditReport("bang", graded);
}
