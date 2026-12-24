import fs from "node:fs";
import path from "node:path";
import type {
  HtFtCode,
  VirtualHtFtPrice,
  VirtualPreMatchPattern,
  VirtualUpcomingMatch,
} from "../src/lib/virtual-api.ts";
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

const BANG_API_BASE = "https://bet-api.bangbet.com/api/bet";
const BANG_HUB_URL = "https://www.bangbet.com/ng/virtual";
const BANG_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  Accept: "application/json",
  "Content-Type": "application/json",
};

const HISTORY_FILE = path.resolve(process.cwd(), "data", "bang-virtual-history.json");
const CACHE_TTL_MS = 35_000;
const COLLECT_INTERVAL_MS = 75_000;
const MAX_ODDS_FETCH = 36;
const ODDS_BATCH_SIZE = 6;
const MAX_SETTLED = 2_000;

interface BangHistoryStore {
  updatedAt: string;
  settled: SpvSettledMatch[];
}

interface RawBangMatch {
  id?: string;
  name?: string;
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
}

interface RawBangSubMarket {
  id?: string;
  specifiers?: string;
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
  allUpcomingCount: number;
  settledMatches: SpvSettledMatch[];
  preMatchPatterns: VirtualPreMatchPattern[];
}

interface PendingSnapshot {
  eventId: string;
  leagueId: string;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  estimateStartTime: number;
  preOdds1X2: { home: number; draw: number; away: number } | null;
  preOddsOu25: { over: number; under: number } | null;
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
  const m = raw.match(/(\d+)\s*:\s*(\d+)/);
  if (!m) return null;
  return [Number(m[1]) || 0, Number(m[2]) || 0];
}

function loadHistory(): BangHistoryStore {
  try {
    if (!fs.existsSync(HISTORY_FILE)) {
      return { updatedAt: new Date().toISOString(), settled: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8")) as Partial<BangHistoryStore>;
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
  try {
    const dir = path.dirname(HISTORY_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(store, null, 2), "utf8");
  } catch {
    // Non-fatal
  }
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

function parseMarkets(
  marketList: RawBangMarketGroup[] | undefined,
): {
  odds1X2: { home: number; draw: number; away: number } | null;
  probs1X2: { home: number; draw: number; away: number } | null;
  doubleChance: { dc1X: number; dcX2: number; dc12: number } | null;
  btts: { yes: number; no: number; yesProbPct: number } | null;
  totals: VirtualUpcomingMatch["totals"];
  htFtOdds: Map<HtFtCode, number>;
  over25ProbPct: number | null;
} {
  let odds1X2: { home: number; draw: number; away: number } | null = null;
  let probs1X2: { home: number; draw: number; away: number } | null = null;
  let doubleChance: { dc1X: number; dcX2: number; dc12: number } | null = null;
  let btts: { yes: number; no: number; yesProbPct: number } | null = null;
  const totals: VirtualUpcomingMatch["totals"] = [];
  const htFtOdds = new Map<HtFtCode, number>();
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
        const specMatch = String(sub.specifiers ?? "").match(/total=([0-9.]+)/);
        if (!specMatch) continue;
        const line = specMatch[1];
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

  totals.sort((a, b) => Number(a.line) - Number(b.line));
  return { odds1X2, probs1X2, doubleChance, btts, totals, htFtOdds, over25ProbPct };
}

const historyStore = loadHistory();
const pendingMap = new Map<string, PendingSnapshot>();
let cachedResp: BangLabResponse | null = null;
let cachedAtMs = 0;
let inFlight: Promise<BangLabResponse> | null = null;
let collectorStarted = false;

async function pollPendingResults(nowMs: number): Promise<void> {
  const existing = new Set(historyStore.settled.map((m) => m.eventId));
  const due = [...pendingMap.values()]
    .filter((s) => !existing.has(s.eventId) && nowMs >= s.estimateStartTime + 150_000)
    .slice(0, 8);

  if (due.length === 0) return;

  let dirty = false;
  for (const snap of due) {
    try {
      const det = await postJson<RawBangOddsResponse>(`${BANG_API_BASE}/match/odds`, {
        country: "ng",
        matchId: snap.eventId,
        producer: 6,
        sportId: "sr:sport:1",
      }, 6_000);
      const dm = det.data;
      if (!dm) {
        if (nowMs - snap.estimateStartTime > 12 * 60_000) {
          pendingMap.delete(snap.eventId);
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
          preOddsOu25: snap.preOddsOu25,
          finalConfirmed: Boolean(htPair),
        });
        existing.add(snap.eventId);
        pendingMap.delete(snap.eventId);
        dirty = true;
      } else if (nowMs - snap.estimateStartTime > 12 * 60_000) {
        pendingMap.delete(snap.eventId);
      }
    } catch {
      if (nowMs - snap.estimateStartTime > 15 * 60_000) {
        pendingMap.delete(snap.eventId);
      }
    }
  }

  if (dirty) {
    if (historyStore.settled.length > MAX_SETTLED) {
      historyStore.settled = historyStore.settled.slice(0, MAX_SETTLED);
    }
    historyStore.updatedAt = new Date(nowMs).toISOString();
    saveHistory(historyStore);
  }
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

  const upcomingRaw = allMatches.filter((m) => m.scheduledTime >= nowMs - 15_000);
  const toFetch = upcomingRaw.slice(0, MAX_ODDS_FETCH);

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

  const ratings = buildHistoryRatings(historyStore.settled);
  const settledLeagueMap = new Map<string, SpvSettledMatch[]>();
  for (const s of historyStore.settled) {
    const arr = settledLeagueMap.get(s.leagueName) ?? [];
    arr.push(s);
    settledLeagueMap.set(s.leagueName, arr);
  }

  const upcomingMatches: VirtualUpcomingMatch[] = [];
  const leagueCounts = new Map<string, { leagueId: string; leagueName: string; count: number }>();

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

    const tot25 = parsed.totals.find((t) => t.line === "2.5") ?? null;
    if (!pendingMap.has(raw.id)) {
      pendingMap.set(raw.id, {
        eventId: raw.id,
        leagueId,
        leagueName,
        homeTeam,
        awayTeam,
        estimateStartTime: raw.scheduledTime,
        preOdds1X2: parsed.odds1X2,
        preOddsOu25: tot25 ? { over: tot25.over, under: tot25.under } : null,
        capturedAtMs: nowMs,
      });
    }

    const { lamH, lamA } = solveMarketLambdas(parsed.probs1X2, parsed.over25ProbPct);
    const lgHist = settledLeagueMap.get(leagueName) ?? [];
    const htShare = ratings.htShare || 0.44;
    const poissonModel = buildPoissonFromLambdas(
      lamH,
      lamA,
      htShare,
      lgHist.length,
      lgHist.length,
    );

    const htFt: VirtualHtFtPrice[] = [];
    for (const [code, price] of parsed.htFtOdds.entries()) {
      const modelProb = poissonModel.htFtProbs?.[code] ?? 0;
      const implied = (1 / price) * 100;
      htFt.push({
        code,
        priceId: `${raw.id}:${code}`,
        odds: price,
        engineProbPct: modelProb,
        blendedProbPct: modelProb,
        leagueHistPct: modelProb,
        edgePct: Math.round((modelProb - implied) * 10) / 10,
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

    upcomingMatches.push({
      id: raw.id,
      seasonId: leagueId,
      roundId: String(raw.shortCode ?? Math.floor(raw.scheduledTime / 60_000)),
      roundName: String(raw.shortCode ?? ""),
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
      homeComebackCount: 0,
      awayComebackCount: 0,
      homeLeadsLost: 0,
      awayLeadsLost: 0,
      homeStanding: null,
      awayStanding: null,
      recentH2H: [],
      thesis: `${leagueName} · xG ${poissonModel.lambdaTotal.toFixed(2)} (O2.5 ${poissonModel.pOver25.toFixed(1)}%)`,
      poissonModel,
    });
  }

  // Keep pending map bounded
  if (pendingMap.size > 400) {
    const oldest = [...pendingMap.entries()].sort((a, b) => a[1].capturedAtMs - b[1].capturedAtMs);
    for (const [k] of oldest.slice(0, pendingMap.size - 300)) {
      pendingMap.delete(k);
    }
  }

  // Check any recently finished matches for real history
  void pollPendingResults(nowMs).catch(() => undefined);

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

  const nAll = historyStore.settled.length;
  const sumGoals = historyStore.settled.reduce((acc, m) => acc + m.totalGoals, 0);
  const sumHt = historyStore.settled.reduce((acc, m) => acc + m.htHome + m.htAway, 0);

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
          ? Math.round((historyStore.settled.filter((m) => m.over25).length / nAll) * 1000) / 10
          : 0,
      bttsPct:
        nAll > 0
          ? Math.round((historyStore.settled.filter((m) => m.btts).length / nAll) * 1000) / 10
          : 0,
    },
    leagues,
    upcomingMatches,
    allUpcomingCount: upcomingRaw.length,
    settledMatches: historyStore.settled.slice(0, 40),
    preMatchPatterns: buildSpvPatterns(historyStore.settled),
  };
}

export async function scanBangLab(forceRefresh = false): Promise<BangLabResponse> {
  const now = Date.now();
  if (!forceRefresh && cachedResp && now - cachedAtMs < CACHE_TTL_MS) {
    return { ...cachedResp, cached: true };
  }
  if (!forceRefresh && inFlight) {
    return inFlight;
  }

  const task = fetchLiveBangLab()
    .then((result) => {
      cachedResp = result;
      cachedAtMs = Date.now();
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

export function startBangBackgroundCollector(): void {
  if (collectorStarted) return;
  collectorStarted = true;
  setTimeout(() => {
    void scanBangLab(true).catch(() => undefined);
    setInterval(() => {
      void scanBangLab(true).catch(() => undefined);
    }, COLLECT_INTERVAL_MS);
  }, 25_000);
}
