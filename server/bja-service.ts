import fs from "node:fs";
import path from "node:path";

const BJA_BASE = "https://sports.bet9ja.com/desktop/feapi/PalimpsestLiveAjax";
const BJA_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  Accept: "application/json",
};

const ESOCCER_SID = 3000186;
const EBASKET_SID = 3000352;
const HISTORY_FILE = path.resolve(process.cwd(), "data", "bja-history.json");

const CACHE_TTL_MS = 20_000;
const COLLECT_INTERVAL_MS = 60_000;
const MAX_SETTLED = 1_500;
const MAX_DETAIL_FETCH = 16;

export type BjaSport = "esoccer" | "ebasketball";

export interface BjaOddsSnapshot {
  oneXTwo?: { home: number; draw: number; away: number } | null;
  doubleChance?: { dc1X: number; dcX2: number; dc12: number } | null;
  btts?: { yes: number; no: number } | null;
  dnb?: { home: number; away: number } | null;
  moneyline?: { home: number; away: number } | null;
  totals?: { line: number; over: number; under: number } | null;
  handicap?: { line: number; home: number; away: number } | null;
}

export interface BjaLiveMatch {
  id: string;
  sport: BjaSport;
  sportLabel: string;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  homeTag: string;
  awayTag: string;
  startTimeIso: string;
  period: string;
  elapsedMinute: number;
  score: string;
  homeScore: number;
  awayScore: number;
  htHomeScore: number | null;
  htAwayScore: number | null;
  odds: BjaOddsSnapshot;
  openMarketsCount: number;
  matchUrl: string;
  topSignal: {
    market: string;
    pick: string;
    odds: number;
    winProbPct: number;
    lossProbPct: number;
    basis: string;
  } | null;
}

export interface BjaSettledMatch {
  id: string;
  sport: BjaSport;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  homeTag: string;
  awayTag: string;
  startTimeIso: string;
  capturedAtIso: string;
  homeScore: number;
  awayScore: number;
  htHomeScore: number | null;
  htAwayScore: number | null;
  totalPoints: number;
  result: "1" | "X" | "2";
  btts: boolean;
  isComeback: boolean;
  finalConfirmed: boolean;
}

export interface BjaPlayerStat {
  tag: string;
  sport: BjaSport;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  winPct: number;
  avgFor: number;
  avgAgainst: number;
  avgTotal: number;
  bttsPct: number | null;
  over25Pct: number | null;
}

export interface BjaLabResponse {
  fetchedAtIso: string;
  cached: boolean;
  stale: boolean;
  hubUrl: string;
  cadenceMinutes: {
    esoccer: number;
    ebasketball: number;
  };
  nextRoundIso: {
    esoccer: string | null;
    ebasketball: string | null;
    overall: string | null;
  };
  counts: {
    totalLive: number;
    esoccerLive: number;
    ebasketballLive: number;
    withOpenOdds: number;
    settledTotal: number;
    trackedSnapshots: number;
  };
  liveMatches: BjaLiveMatch[];
  topSignals: BjaLiveMatch[];
  playerStats: BjaPlayerStat[];
  recentSettled: BjaSettledMatch[];
}

interface ActiveTrackerEntry {
  id: string;
  sport: BjaSport;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  homeTag: string;
  awayTag: string;
  startTimeIso: string;
  lastSeenMs: number;
  lastPeriod: string;
  elapsedMinute: number;
  homeScore: number;
  awayScore: number;
  htHomeScore: number | null;
  htAwayScore: number | null;
}

interface HistoryStore {
  updatedAtIso: string;
  settled: BjaSettledMatch[];
}

interface RawLiveEvent {
  A?: {
    ID?: number | string;
    SID?: number | string;
    GN?: string;
    DS?: string;
    STARTDATEUTC?: string;
    STARTDATE?: string;
    COMP?: { DS?: string };
  };
}

interface RawEventDetailResponse {
  R?: string;
  D?: {
    A?: {
      ES?: string;
      BS?: string;
      T?: number | string;
      MKNUM?: number;
      R?: { S?: string; SS?: string[] };
    };
    O?: Record<string, { v?: number | string }>;
  };
}

function parseTeams(ds: string): { homeTeam: string; awayTeam: string } {
  const parts = ds.split(/\s+-\s+/);
  if (parts.length >= 2) {
    return {
      homeTeam: parts[0].trim(),
      awayTeam: parts.slice(1).join(" - ").trim(),
    };
  }
  return { homeTeam: ds.trim(), awayTeam: "Opponent" };
}

function extractTag(teamName: string): string {
  const m = teamName.match(/\(([^)]+)\)/);
  return m ? m[1].trim().toUpperCase() : teamName.trim().toUpperCase();
}

function parseScore(raw: string | undefined): { home: number; away: number } {
  if (!raw) return { home: 0, away: 0 };
  const m = raw.match(/(\d+)\s*[-:]\s*(\d+)/);
  if (!m) return { home: 0, away: 0 };
  return { home: Number(m[1]) || 0, away: Number(m[2]) || 0 };
}

function parseOdd(entry: { v?: number | string } | undefined): number | null {
  const n = Number(entry?.v);
  if (!Number.isFinite(n) || n <= 1.01 || n > 100) return null;
  return Math.round(n * 100) / 100;
}

function parseIso(rawUtc: string | undefined, rawLocal: string | undefined): string {
  if (rawUtc && !Number.isNaN(Date.parse(rawUtc))) {
    return new Date(rawUtc).toISOString();
  }
  if (rawLocal) {
    const normalized = `${rawLocal.replace(" ", "T")}Z`;
    if (!Number.isNaN(Date.parse(normalized))) {
      return new Date(normalized).toISOString();
    }
  }
  return new Date().toISOString();
}

function extractOdds(
  sport: BjaSport,
  rawOdds: Record<string, { v?: number | string }> | undefined,
): { odds: BjaOddsSnapshot; openMarketsCount: number } {
  if (!rawOdds || typeof rawOdds !== "object") {
    return { odds: {}, openMarketsCount: 0 };
  }

  const prefix = sport === "esoccer" ? "LIVEESS_" : "LIVEESB_";
  const odds: BjaOddsSnapshot = {};
  let openMarketsCount = 0;

  const h1 = parseOdd(rawOdds[`${prefix}1X2_1`]);
  const hx = parseOdd(rawOdds[`${prefix}1X2_X`]);
  const h2 = parseOdd(rawOdds[`${prefix}1X2_2`]);
  if (h1 && hx && h2) {
    odds.oneXTwo = { home: h1, draw: hx, away: h2 };
    openMarketsCount += 1;
  }

  const d1x = parseOdd(rawOdds[`${prefix}DC_1X`]);
  const dx2 = parseOdd(rawOdds[`${prefix}DC_X2`]);
  const d12 = parseOdd(rawOdds[`${prefix}DC_12`]);
  if (d1x && dx2 && d12) {
    odds.doubleChance = { dc1X: d1x, dcX2: dx2, dc12: d12 };
    openMarketsCount += 1;
  }

  const bYes = parseOdd(rawOdds[`${prefix}BTTS_GG`]);
  const bNo = parseOdd(rawOdds[`${prefix}BTTS_NG`]);
  if (bYes && bNo) {
    odds.btts = { yes: bYes, no: bNo };
    openMarketsCount += 1;
  }

  const dnb1 = parseOdd(rawOdds[`${prefix}DNB_1`]);
  const dnb2 = parseOdd(rawOdds[`${prefix}DNB_2`]);
  if (dnb1 && dnb2) {
    odds.dnb = { home: dnb1, away: dnb2 };
    openMarketsCount += 1;
  }

  const ml1 = parseOdd(rawOdds[`${prefix}12_1`]);
  const ml2 = parseOdd(rawOdds[`${prefix}12_2`]);
  if (ml1 && ml2) {
    odds.moneyline = { home: ml1, away: ml2 };
    openMarketsCount += 1;
  }

  // Pick the most balanced open O/U line
  const ouLines = new Map<number, { over?: number; under?: number }>();
  const ahLines = new Map<number, { home?: number; away?: number }>();

  for (const [k, val] of Object.entries(rawOdds)) {
    if (!k.startsWith(prefix)) continue;
    const price = parseOdd(val);
    if (!price) continue;

    const ouMatch = k.match(/_OU@([0-9.]+)_(O|U)$/);
    if (ouMatch) {
      const line = Number(ouMatch[1]);
      if (Number.isFinite(line)) {
        const cur = ouLines.get(line) ?? {};
        if (ouMatch[2] === "O") cur.over = price;
        else cur.under = price;
        ouLines.set(line, cur);
      }
      continue;
    }

    const ahMatch = k.match(/_AH@(-?[0-9.]+)_(1H|2H)$/);
    if (ahMatch) {
      const line = Number(ahMatch[1]);
      if (Number.isFinite(line)) {
        const cur = ahLines.get(line) ?? {};
        if (ahMatch[2] === "1H") cur.home = price;
        else cur.away = price;
        ahLines.set(line, cur);
      }
    }
  }

  let bestOu: { line: number; over: number; under: number; diff: number } | null = null;
  for (const [line, pair] of ouLines.entries()) {
    if (!pair.over || !pair.under) continue;
    const diff = Math.abs(pair.over - pair.under);
    if (!bestOu || diff < bestOu.diff) {
      bestOu = { line, over: pair.over, under: pair.under, diff };
    }
  }
  if (bestOu) {
    odds.totals = { line: bestOu.line, over: bestOu.over, under: bestOu.under };
    openMarketsCount += 1;
  }

  let bestAh: { line: number; home: number; away: number; diff: number } | null = null;
  for (const [line, pair] of ahLines.entries()) {
    if (!pair.home || !pair.away) continue;
    const diff = Math.abs(pair.home - pair.away);
    if (!bestAh || diff < bestAh.diff) {
      bestAh = { line, home: pair.home, away: pair.away, diff };
    }
  }
  if (bestAh) {
    odds.handicap = { line: bestAh.line, home: bestAh.home, away: bestAh.away };
    openMarketsCount += 1;
  }

  return { odds, openMarketsCount };
}

function normalizeTwoWay(o1: number, o2: number): [number, number] {
  const i1 = 1 / o1;
  const i2 = 1 / o2;
  const sum = i1 + i2;
  return [(i1 / sum) * 100, (i2 / sum) * 100];
}

function normalizeThreeWay(o1: number, ox: number, o2: number): [number, number, number] {
  const i1 = 1 / o1;
  const ix = 1 / ox;
  const i2 = 1 / o2;
  const sum = i1 + ix + i2;
  return [(i1 / sum) * 100, (ix / sum) * 100, (i2 / sum) * 100];
}

function buildTopSignal(
  sport: BjaSport,
  odds: BjaOddsSnapshot,
  homeStat: BjaPlayerStat | undefined,
  awayStat: BjaPlayerStat | undefined,
): BjaLiveMatch["topSignal"] {
  const candidates: Array<{
    market: string;
    pick: string;
    odds: number;
    prob: number;
    basis: string;
  }> = [];

  if (odds.totals) {
    const [pOver, pUnder] = normalizeTwoWay(odds.totals.over, odds.totals.under);
    candidates.push({
      market: "Total",
      pick: `Over ${odds.totals.line}`,
      odds: odds.totals.over,
      prob: pOver,
      basis: "Live market fair odds",
    });
    candidates.push({
      market: "Total",
      pick: `Under ${odds.totals.line}`,
      odds: odds.totals.under,
      prob: pUnder,
      basis: "Live market fair odds",
    });
  }

  if (odds.btts) {
    const [pYes, pNo] = normalizeTwoWay(odds.btts.yes, odds.btts.no);
    candidates.push({
      market: "BTTS",
      pick: "Both Score (Yes)",
      odds: odds.btts.yes,
      prob: pYes,
      basis: "Live market fair odds",
    });
    candidates.push({
      market: "BTTS",
      pick: "Both Score (No)",
      odds: odds.btts.no,
      prob: pNo,
      basis: "Live market fair odds",
    });
  }

  if (odds.dnb) {
    const [p1, p2] = normalizeTwoWay(odds.dnb.home, odds.dnb.away);
    candidates.push({
      market: "DNB",
      pick: "Home (DNB)",
      odds: odds.dnb.home,
      prob: p1,
      basis: "Live market fair odds",
    });
    candidates.push({
      market: "DNB",
      pick: "Away (DNB)",
      odds: odds.dnb.away,
      prob: p2,
      basis: "Live market fair odds",
    });
  }

  if (odds.moneyline) {
    const [p1, p2] = normalizeTwoWay(odds.moneyline.home, odds.moneyline.away);
    candidates.push({
      market: "Winner",
      pick: "Home Win",
      odds: odds.moneyline.home,
      prob: p1,
      basis: "Live market fair odds",
    });
    candidates.push({
      market: "Winner",
      pick: "Away Win",
      odds: odds.moneyline.away,
      prob: p2,
      basis: "Live market fair odds",
    });
  }

  if (odds.oneXTwo) {
    const [p1, px, p2] = normalizeThreeWay(
      odds.oneXTwo.home,
      odds.oneXTwo.draw,
      odds.oneXTwo.away,
    );
    const sampleBlend =
      homeStat && awayStat && homeStat.played >= 3 && awayStat.played >= 3;
    const hBonus = sampleBlend ? (homeStat.winPct - awayStat.winPct) * 0.08 : 0;
    candidates.push({
      market: "1X2",
      pick: "Home (1)",
      odds: odds.oneXTwo.home,
      prob: Math.max(5, Math.min(92, p1 + hBonus)),
      basis: sampleBlend ? "Live odds + player history" : "Live market fair odds",
    });
    candidates.push({
      market: "1X2",
      pick: "Draw (X)",
      odds: odds.oneXTwo.draw,
      prob: px,
      basis: "Live market fair odds",
    });
    candidates.push({
      market: "1X2",
      pick: "Away (2)",
      odds: odds.oneXTwo.away,
      prob: Math.max(5, Math.min(92, p2 - hBonus)),
      basis: sampleBlend ? "Live odds + player history" : "Live market fair odds",
    });
  }

  if (odds.doubleChance) {
    const [p1x, px2, p12] = normalizeThreeWay(
      odds.doubleChance.dc1X,
      odds.doubleChance.dcX2,
      odds.doubleChance.dc12,
    );
    // For DC, normalize individually from implied vs 1X2 if available
    if (odds.oneXTwo) {
      const [h, d, a] = normalizeThreeWay(
        odds.oneXTwo.home,
        odds.oneXTwo.draw,
        odds.oneXTwo.away,
      );
      candidates.push({
        market: "Double Chance",
        pick: "1X (Home/Draw)",
        odds: odds.doubleChance.dc1X,
        prob: h + d,
        basis: "Live market fair odds",
      });
      candidates.push({
        market: "Double Chance",
        pick: "X2 (Draw/Away)",
        odds: odds.doubleChance.dcX2,
        prob: d + a,
        basis: "Live market fair odds",
      });
      candidates.push({
        market: "Double Chance",
        pick: "12 (Either Win)",
        odds: odds.doubleChance.dc12,
        prob: h + a,
        basis: "Live market fair odds",
      });
    } else if (sport === "esoccer") {
      candidates.push({
        market: "Double Chance",
        pick: "1X (Home/Draw)",
        odds: odds.doubleChance.dc1X,
        prob: Math.min(88, Math.max(20, p1x * 2)),
        basis: "Live market fair odds",
      });
      candidates.push({
        market: "Double Chance",
        pick: "X2 (Draw/Away)",
        odds: odds.doubleChance.dcX2,
        prob: Math.min(88, Math.max(20, px2 * 2)),
        basis: "Live market fair odds",
      });
      candidates.push({
        market: "Double Chance",
        pick: "12 (Either Win)",
        odds: odds.doubleChance.dc12,
        prob: Math.min(88, Math.max(20, p12 * 2)),
        basis: "Live market fair odds",
      });
    }
  }

  if (candidates.length === 0) return null;

  // Prefer actionable prices (1.18 – 3.50) with strongest fair probability
  const scored = candidates
    .map((c) => {
      const clampedProb = Math.max(5, Math.min(94, c.prob));
      const penalty = c.odds < 1.15 ? 12 : c.odds > 4 ? 10 : 0;
      return { ...c, prob: clampedProb, rank: clampedProb - penalty };
    })
    .sort((a, b) => b.rank - a.rank);

  const best = scored[0];
  const winProbPct = Math.round(best.prob * 10) / 10;
  return {
    market: best.market,
    pick: best.pick,
    odds: best.odds,
    winProbPct,
    lossProbPct: Math.round((100 - winProbPct) * 10) / 10,
    basis: best.basis,
  };
}

function loadHistory(): HistoryStore {
  try {
    if (!fs.existsSync(HISTORY_FILE)) {
      return { updatedAtIso: new Date().toISOString(), settled: [] };
    }
    const raw = fs.readFileSync(HISTORY_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<HistoryStore>;
    return {
      updatedAtIso:
        typeof parsed.updatedAtIso === "string"
          ? parsed.updatedAtIso
          : new Date().toISOString(),
      settled: Array.isArray(parsed.settled) ? parsed.settled : [],
    };
  } catch {
    return { updatedAtIso: new Date().toISOString(), settled: [] };
  }
}

function saveHistory(store: HistoryStore): void {
  try {
    const dir = path.dirname(HISTORY_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(store, null, 2), "utf8");
  } catch {
    // Non-fatal persistence failure
  }
}

function computePlayerStats(settled: BjaSettledMatch[]): BjaPlayerStat[] {
  const agg = new Map<
    string,
    {
      tag: string;
      sport: BjaSport;
      played: number;
      wins: number;
      draws: number;
      losses: number;
      gf: number;
      ga: number;
      btts: number;
      over25: number;
    }
  >();

  for (const m of settled) {
    const entries: Array<{ tag: string; gf: number; ga: number }> = [
      { tag: m.homeTag, gf: m.homeScore, ga: m.awayScore },
      { tag: m.awayTag, gf: m.awayScore, ga: m.homeScore },
    ];
    for (const e of entries) {
      if (!e.tag) continue;
      const key = `${m.sport}:${e.tag}`;
      const cur = agg.get(key) ?? {
        tag: e.tag,
        sport: m.sport,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        gf: 0,
        ga: 0,
        btts: 0,
        over25: 0,
      };
      cur.played += 1;
      cur.gf += e.gf;
      cur.ga += e.ga;
      if (e.gf > e.ga) cur.wins += 1;
      else if (e.gf === e.ga) cur.draws += 1;
      else cur.losses += 1;
      if (m.btts) cur.btts += 1;
      if (m.totalPoints >= 3) cur.over25 += 1;
      agg.set(key, cur);
    }
  }

  return [...agg.values()]
    .map((s) => ({
      tag: s.tag,
      sport: s.sport,
      played: s.played,
      wins: s.wins,
      draws: s.draws,
      losses: s.losses,
      winPct: Math.round((s.wins / s.played) * 1000) / 10,
      avgFor: Math.round((s.gf / s.played) * 100) / 100,
      avgAgainst: Math.round((s.ga / s.played) * 100) / 100,
      avgTotal: Math.round(((s.gf + s.ga) / s.played) * 100) / 100,
      bttsPct: s.sport === "esoccer" ? Math.round((s.btts / s.played) * 1000) / 10 : null,
      over25Pct: s.sport === "esoccer" ? Math.round((s.over25 / s.played) * 1000) / 10 : null,
    }))
    .sort((a, b) => b.played - a.played || b.winPct - a.winPct);
}

function estimateNextRoundIso(matches: BjaLiveMatch[], cadenceMin: number): string | null {
  const now = Date.now();
  const validStarts = matches
    .map((m) => Date.parse(m.startTimeIso))
    .filter((ms) => Number.isFinite(ms) && Math.abs(now - ms) < 30 * 60 * 1000)
    .sort((a, b) => b - a);
  if (validStarts.length === 0) return null;
  const stepMs = cadenceMin * 60_000;
  let nextMs = validStarts[0] + stepMs;
  while (nextMs <= now + 5_000) {
    nextMs += stepMs;
  }
  return new Date(nextMs).toISOString();
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: BJA_HEADERS, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

const historyStore: HistoryStore = loadHistory();
const activeTracker = new Map<string, ActiveTrackerEntry>();
let cachedResponse: BjaLabResponse | null = null;
let cachedAtMs = 0;
let inFlight: Promise<BjaLabResponse> | null = null;
let collectorStarted = false;

function finalizeFinishedMatches(currentIds: Set<string>, nowMs: number): void {
  const existingIds = new Set(historyStore.settled.map((m) => m.id));
  let dirty = false;

  for (const [id, entry] of activeTracker.entries()) {
    if (currentIds.has(id)) continue;
    // Only mark settled once gone from live feed & actually progressed past opening
    const staleEnough = nowMs - entry.lastSeenMs >= 10_000;
    const progressed =
      entry.sport === "esoccer"
        ? /second|2nd|ended|full|ft|finish/i.test(entry.lastPeriod) || entry.elapsedMinute >= 7
        : /4th|four|ot|ended|full|ft|finish/i.test(entry.lastPeriod) || entry.homeScore + entry.awayScore >= 40;

    if (staleEnough && progressed && !existingIds.has(id)) {
      const result: "1" | "X" | "2" =
        entry.homeScore > entry.awayScore
          ? "1"
          : entry.homeScore < entry.awayScore
            ? "2"
            : "X";
      const htKnown = entry.htHomeScore !== null && entry.htAwayScore !== null;
      const isComeback =
        htKnown &&
        ((entry.htHomeScore! > entry.htAwayScore! && entry.homeScore < entry.awayScore) ||
          (entry.htHomeScore! < entry.htAwayScore! && entry.homeScore > entry.awayScore));

      historyStore.settled.unshift({
        id: entry.id,
        sport: entry.sport,
        leagueName: entry.leagueName,
        homeTeam: entry.homeTeam,
        awayTeam: entry.awayTeam,
        homeTag: entry.homeTag,
        awayTag: entry.awayTag,
        startTimeIso: entry.startTimeIso,
        capturedAtIso: new Date(nowMs).toISOString(),
        homeScore: entry.homeScore,
        awayScore: entry.awayScore,
        htHomeScore: entry.htHomeScore,
        htAwayScore: entry.htAwayScore,
        totalPoints: entry.homeScore + entry.awayScore,
        result,
        btts: entry.homeScore > 0 && entry.awayScore > 0,
        isComeback,
        finalConfirmed: true,
      });
      existingIds.add(id);
      dirty = true;
    }

    if (nowMs - entry.lastSeenMs >= 20_000) {
      activeTracker.delete(id);
    }
  }

  if (dirty) {
    if (historyStore.settled.length > MAX_SETTLED) {
      historyStore.settled = historyStore.settled.slice(0, MAX_SETTLED);
    }
    historyStore.updatedAtIso = new Date(nowMs).toISOString();
    saveHistory(historyStore);
  }
}

async function fetchLiveBjaLab(): Promise<BjaLabResponse> {
  const nowMs = Date.now();
  const livePayload = await fetchJsonWithTimeout<{
    R?: string;
    D?: { E?: Record<string, RawLiveEvent> };
  }>(`${BJA_BASE}/GetLiveEvents?v_cache_version=1`);

  const allRaw = Object.values(livePayload.D?.E ?? {}).filter((e) => {
    const sid = Number(e.A?.SID);
    return sid === ESOCCER_SID || sid === EBASKET_SID;
  });

  // Sort most recent kickoff first, cap detail fetches cleanly
  allRaw.sort((a, b) => {
    const ta = Date.parse(parseIso(a.A?.STARTDATEUTC, a.A?.STARTDATE));
    const tb = Date.parse(parseIso(b.A?.STARTDATEUTC, b.A?.STARTDATE));
    return tb - ta;
  });

  const targetSlice = allRaw.slice(0, MAX_DETAIL_FETCH);
  const currentIds = new Set<string>();

  const playerStats = computePlayerStats(historyStore.settled);
  const statMap = new Map<string, BjaPlayerStat>(
    playerStats.map((s) => [`${s.sport}:${s.tag}`, s]),
  );

  const liveMatches: BjaLiveMatch[] = [];

  for (const raw of targetSlice) {
    const id = String(raw.A?.ID ?? "").trim();
    if (!id) continue;
    currentIds.add(id);

    const sid = Number(raw.A?.SID);
    const sport: BjaSport = sid === EBASKET_SID ? "ebasketball" : "esoccer";
    const leagueName = String(
      raw.A?.GN || raw.A?.COMP?.DS || (sport === "esoccer" ? "eSoccer H2H GG League" : "eBasketball H2H GG League"),
    ).trim();
    const { homeTeam, awayTeam } = parseTeams(String(raw.A?.DS ?? ""));
    const homeTag = extractTag(homeTeam);
    const awayTag = extractTag(awayTeam);
    const startTimeIso = parseIso(raw.A?.STARTDATEUTC, raw.A?.STARTDATE);

    let detail: RawEventDetailResponse | null = null;
    try {
      detail = await fetchJsonWithTimeout<RawEventDetailResponse>(
        `${BJA_BASE}/GetLiveEventV2?EVENTID=${encodeURIComponent(id)}`,
        6_000,
      );
    } catch {
      detail = null;
    }

    const period = String(detail?.D?.A?.ES || detail?.D?.A?.BS || "Live").trim();
    const elapsedMinute = Number(detail?.D?.A?.T) || 0;
    const rawScore = String(detail?.D?.A?.R?.S ?? "0-0");
    const { home: homeScore, away: awayScore } = parseScore(rawScore);

    const prev = activeTracker.get(id);
    let htHomeScore: number | null = prev?.htHomeScore ?? null;
    let htAwayScore: number | null = prev?.htAwayScore ?? null;
    if (/half\s*time/i.test(period)) {
      htHomeScore = homeScore;
      htAwayScore = awayScore;
    }

    activeTracker.set(id, {
      id,
      sport,
      leagueName,
      homeTeam,
      awayTeam,
      homeTag,
      awayTag,
      startTimeIso,
      lastSeenMs: nowMs,
      lastPeriod: period,
      elapsedMinute,
      homeScore,
      awayScore,
      htHomeScore,
      htAwayScore,
    });

    const { odds, openMarketsCount } = extractOdds(sport, detail?.D?.O);
    const topSignal = buildTopSignal(
      sport,
      odds,
      statMap.get(`${sport}:${homeTag}`),
      statMap.get(`${sport}:${awayTag}`),
    );

    liveMatches.push({
      id,
      sport,
      sportLabel: sport === "esoccer" ? "eSoccer" : "eBasketball",
      leagueName,
      homeTeam,
      awayTeam,
      homeTag,
      awayTag,
      startTimeIso,
      period,
      elapsedMinute,
      score: `${homeScore}-${awayScore}`,
      homeScore,
      awayScore,
      htHomeScore,
      htAwayScore,
      odds,
      openMarketsCount,
      matchUrl: "https://sports.bet9ja.com/mobile/live",
      topSignal,
    });
  }

  if (allRaw.length > 0 || activeTracker.size > 0) {
    finalizeFinishedMatches(currentIds, nowMs);
  }

  const esoccerMatches = liveMatches.filter((m) => m.sport === "esoccer");
  const ebasketMatches = liveMatches.filter((m) => m.sport === "ebasketball");
  const nextEsoccerIso = estimateNextRoundIso(esoccerMatches, 4);
  const nextEbasketIso = estimateNextRoundIso(ebasketMatches, 4);

  const candidates = [nextEsoccerIso, nextEbasketIso].filter(
    (x): x is string => Boolean(x),
  );
  candidates.sort((a, b) => Date.parse(a) - Date.parse(b));

  const topSignals = liveMatches
    .filter((m) => m.topSignal !== null)
    .sort((a, b) => (b.topSignal?.winProbPct ?? 0) - (a.topSignal?.winProbPct ?? 0));

  const refreshedPlayerStats = computePlayerStats(historyStore.settled);

  return {
    fetchedAtIso: new Date(nowMs).toISOString(),
    cached: false,
    stale: false,
    hubUrl: "https://sports.bet9ja.com/mobile/live",
    cadenceMinutes: {
      esoccer: 4,
      ebasketball: 4,
    },
    nextRoundIso: {
      esoccer: nextEsoccerIso,
      ebasketball: nextEbasketIso,
      overall: candidates[0] ?? null,
    },
    counts: {
      totalLive: liveMatches.length,
      esoccerLive: esoccerMatches.length,
      ebasketballLive: ebasketMatches.length,
      withOpenOdds: topSignals.length,
      settledTotal: historyStore.settled.length,
      trackedSnapshots: activeTracker.size,
    },
    liveMatches,
    topSignals,
    playerStats: refreshedPlayerStats.slice(0, 24),
    recentSettled: historyStore.settled.slice(0, 30),
  };
}

export async function scanBjaLab(forceRefresh = false): Promise<BjaLabResponse> {
  const now = Date.now();
  if (!forceRefresh && cachedResponse && now - cachedAtMs < CACHE_TTL_MS) {
    return { ...cachedResponse, cached: true };
  }
  if (!forceRefresh && inFlight) {
    return inFlight;
  }

  const task = fetchLiveBjaLab()
    .then((result) => {
      cachedResponse = result;
      cachedAtMs = Date.now();
      return result;
    })
    .catch((err) => {
      if (cachedResponse) {
        return { ...cachedResponse, cached: true, stale: true };
      }
      throw err;
    })
    .finally(() => {
      if (inFlight === task) inFlight = null;
    });

  inFlight = task;
  return task;
}

export function startBjaBackgroundCollector(): void {
  if (collectorStarted) return;
  collectorStarted = true;
  setTimeout(() => {
    void scanBjaLab(true).catch(() => undefined);
    setInterval(() => {
      void scanBjaLab(true).catch(() => undefined);
    }, COLLECT_INTERVAL_MS);
  }, 15_000);
}
