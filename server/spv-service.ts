import { readDataFileTextSync, writeDataAtomicSync } from "./runtime-storage.ts";
import type {
  FullOddsTwinPick,
  HtFtCode,
  PreMatchPatternId,
  TttMethodId,
  VirtualPreMatchPattern,
  VirtualPreMatchTraits,
  VirtualPoissonModel,
  VirtualUpcomingMatch,
} from "../src/lib/virtual-api.ts";

export const SPORTY_BASE = "https://www.sportybet.com/api/ng";
const VFOOTBALL_SPORT_ID = "sr:sport:202120001";
const HISTORY_FILE = "spv-virtual-history.json";

export const SPORTY_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  Clientid: "web",
  Operid: "2",
  Platform: "web",
  Accept: "application/json",
  "Content-Type": "application/json",
};

const DIXON_COLES_RHO = -0.04;
const PRIOR_STRENGTH = 24;
export const VENUE_BLEND = 0.4;
const LEAGUE_HA_BLEND = 0.55;
const LEAGUE_HT_BLEND = 0.55;
export const H2H_WEIGHT = 0.3;
export const H2H_PRIOR = 8;

const CACHE_TTL_MS = 60_000;
const COLLECT_INTERVAL_MS = 120_000;

export interface SpvSettledMatch {
  eventId: string;
  leagueId: string;
  leagueName: string;
  regionName: string;
  homeTeam: string;
  awayTeam: string;
  estimateStartTime: number;
  capturedAtIso: string;
  htHome: number;
  htAway: number;
  ftHome: number;
  ftAway: number;
  htResult: "1" | "X" | "2";
  ftResult: "1" | "X" | "2";
  htFtCode: HtFtCode;
  isComeback: boolean;
  totalGoals: number;
  over25: boolean;
  btts: boolean;
  preOdds1X2?: { home: number; draw: number; away: number } | null;
  preOddsDc?: { dc1X: number; dcX2: number; dc12: number } | null;
  preOddsO15?: { over: number; under: number } | null;
  preOddsOu25?: { over: number; under: number } | null;
  preOddsO35?: { over: number; under: number } | null;
  preOddsBtts?: { yes: number; no: number } | null;
  preOddsHtFt?: Partial<Record<HtFtCode, number>> | null;
  // Closing odds (last seen before kickoff) vs opening preOdds above:
  // odds-movement training data, captured in background (2026-12-31).
  closeOdds1X2?: { home: number; draw: number; away: number } | null;
  closeOddsOu25?: { over: number; under: number } | null;
  closeOddsO35?: { over: number; under: number } | null;
  closeOddsBtts?: { yes: number; no: number } | null;
  fullOddsBest100?: FullOddsTwinPick | null;
  tttPicks?: Partial<Record<TttMethodId, FullOddsTwinPick>> | null;
  finalConfirmed: boolean;
}

export interface SpvLiveMatch {
  eventId: string;
  leagueId: string;
  leagueName: string;
  regionName: string;
  homeTeam: string;
  awayTeam: string;
  matchStatus: string;
  playedSeconds: string;
  score: string;
  htScore: string;
  ftHome: number;
  ftAway: number;
  htHome: number;
  htAway: number;
  estimateStartTime: number;
}

export interface SpvLeagueStat {
  leagueId: string;
  regionName: string;
  leagueName: string;
  upcomingCount: number;
  liveCount: number;
  settledCount: number;
  avgGoals: number;
  htSharePct: number;
  over25Pct: number;
  bttsPct: number;
  comebackPct: number;
}

export interface SpvKironGameLink {
  id: string;
  name: string;
  region: string;
  url: string;
  status: "launcher-auth-required";
}

export interface SpvTrainingSummary {
  settledMatches: number;
  liveTracking: number;
  upcomingCount: number;
  historyBlendPct: number;
  avgGoalsPerGame: number;
  homeBoost: number;
  htGoalSharePct: number;
  over25Pct: number;
  bttsPct: number;
  comebackPct: number;
  mode: "market-implied-bootstrap" | "blended" | "full-history";
  lastCollectedAt: string | null;
  note: string;
}

export interface SpvComboLeg {
  eventId: string;
  regionName: string;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  kickoffIso: string;
  market: string;
  selection: string;
  odds: number;
  winPct: number;
  lossPct: number;
  marketId: string;
  outcomeId: string;
  specifier: string;
}

export interface SpvComboTicket {
  targetOdds: number;
  totalOdds: number;
  fairOdds: number;
  combinedWinPct: number;
  combinedLossPct: number;
  legCount: number;
  legs: SpvComboLeg[];
  note: string;
}

export interface SpvDeskResponse {
  fetchedAt: string;
  cached: boolean;
  kironGames: SpvKironGameLink[];
  training: SpvTrainingSummary;
  leagues: SpvLeagueStat[];
  upcomingMatches: VirtualUpcomingMatch[];
  liveMatches: SpvLiveMatch[];
  settledMatches: SpvSettledMatch[];
  preMatchPatterns: VirtualPreMatchPattern[];
  combo5Odds: SpvComboTicket | null;
}

export interface SpvBookRequestLeg {
  eventId: string;
  market: string;
  selection: string;
  marketId?: string;
  outcomeId?: string;
  specifier?: string;
}

export interface SpvBookResponse {
  ok: boolean;
  shareCode: string;
  shareUrl: string;
  bookedAt: string;
  totalOdds: number;
  fairOdds: number;
  combinedWinPct: number;
  combinedLossPct: number;
  legs: Array<{
    eventId: string;
    fixture: string;
    regionName: string;
    market: string;
    selection: string;
    odds: number;
    winPct: number;
    lossPct: number;
  }>;
  unmatched: Array<{ eventId: string; reason: string }>;
}

const KIRON_LINKS: SpvKironGameLink[] = [
  {
    id: "goal-english",
    name: "Goal Football League · English",
    region: "England",
    url: "https://www.sportybet.com/ng/games/kiron/goal-football-league-round-english?source=TopRibbon",
    status: "launcher-auth-required",
  },
  {
    id: "goal-spanish",
    name: "Goal Football League · Spanish",
    region: "Spain",
    url: "https://www.sportybet.com/ng/games/kiron/goal-football-league-round-spanish?source=TopRibbon",
    status: "launcher-auth-required",
  },
  {
    id: "goal-italian",
    name: "Goal Football League · Italian",
    region: "Italy",
    url: "https://www.sportybet.com/ng/games/kiron/goal-football-league-round-italian?source=TopRibbon",
    status: "launcher-auth-required",
  },
  {
    id: "soccerstars-english",
    name: "SoccerStars League · English",
    region: "England",
    url: "https://www.sportybet.com/ng/games/kiron/soccerstars-football-league-round-english?source=TopRibbon",
    status: "launcher-auth-required",
  },
];

const LEAGUE_REGION_MAP: Record<string, string> = {
  "sv:league:1": "England",
  "sv:league:2": "Spain",
  "sv:league:3": "Italy",
  "sv:league:4": "Germany",
  "sv:league:5": "France",
};

interface SpvStoreData {
  settled: Record<string, SpvSettledMatch>;
  snapshots: Record<string, {
    estimateStartTime: number;
    odds1X2: { home: number; draw: number; away: number } | null;
    oddsOu25: { over: number; under: number } | null;
  }>;
  lastCollectedAt: string | null;
}

let storeLoaded = false;
let store: SpvStoreData = { settled: {}, snapshots: {}, lastCollectedAt: null };
let liveBuffer = new Map<string, SpvLiveMatch>();
let deskCache: { expiresAt: number; data: SpvDeskResponse } | null = null;
let collectorStarted = false;

function ensureStoreLoaded() {
  if (storeLoaded) return;
  storeLoaded = true;
  try {
    const text = readDataFileTextSync(HISTORY_FILE);
    if (text) {
      const raw = JSON.parse(text) as Partial<SpvStoreData>;
      store = {
        settled: raw.settled && typeof raw.settled === "object" ? raw.settled : {},
        snapshots: raw.snapshots && typeof raw.snapshots === "object" ? raw.snapshots : {},
        lastCollectedAt: typeof raw.lastCollectedAt === "string" ? raw.lastCollectedAt : null,
      };
    }
  } catch {
    store = { settled: {}, snapshots: {}, lastCollectedAt: null };
  }
}

function persistStore() {
  try {
    // Keep snapshots trimmed to last 600 fixtures and settled capped at 12,000
    const settledArr = Object.values(store.settled)
      .sort((a, b) => b.estimateStartTime - a.estimateStartTime)
      .slice(0, 12000);
    const trimmedSettled: Record<string, SpvSettledMatch> = {};
    for (const m of settledArr) trimmedSettled[m.eventId] = m;
    store.settled = trimmedSettled;

    const snapKeys = Object.keys(store.snapshots);
    if (snapKeys.length > 800) {
      const sorted = snapKeys
        .sort((a, b) => (store.snapshots[b]?.estimateStartTime ?? 0) - (store.snapshots[a]?.estimateStartTime ?? 0))
        .slice(0, 600);
      const nextSnaps: SpvStoreData["snapshots"] = {};
      for (const k of sorted) nextSnaps[k] = store.snapshots[k];
      store.snapshots = nextSnaps;
    }

    writeDataAtomicSync(HISTORY_FILE, JSON.stringify(store));
  } catch {
    // Non-fatal if filesystem is read-only
  }
}

export function parseScorePair(raw: unknown): [number, number] | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^(\d{1,2})\s*[:\-]\s*(\d{1,2})$/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

export function toResultCode(h: number, a: number): "1" | "X" | "2" {
  return h > a ? "1" : h === a ? "X" : "2";
}

export function toHtFtCode(htR: "1" | "X" | "2", ftR: "1" | "X" | "2"): HtFtCode {
  return `${htR}/${ftR}` as HtFtCode;
}

function poissonPmf(lam: number, size = 10): number[] {
  const arr = new Array<number>(size);
  arr[0] = Math.exp(-lam);
  for (let k = 1; k < size; k++) arr[k] = (arr[k - 1] * lam) / k;
  const sum = arr.reduce((s, v) => s + v, 0) || 1;
  return arr.map((v) => v / sum);
}

export function buildPoissonFromLambdas(
  lamH: number,
  lamA: number,
  htShare: number,
  homeSample: number,
  awaySample: number,
  opts?: { dixonRho?: number; drawScale?: number },
): VirtualPoissonModel {
  const lH = Math.max(0.28, Math.min(4.4, lamH));
  const lA = Math.max(0.22, Math.min(4.0, lamA));
  const hs = Math.max(0.35, Math.min(0.55, htShare));
  const dcRho =
    typeof opts?.dixonRho === "number" && Number.isFinite(opts.dixonRho)
      ? Math.max(-0.2, Math.min(0.2, opts.dixonRho))
      : DIXON_COLES_RHO;
  const drawScale =
    typeof opts?.drawScale === "number" && Number.isFinite(opts.drawScale)
      ? Math.max(0.45, Math.min(1.15, opts.drawScale))
      : 1.0;

  const MAX_G = 10;
  const ph = poissonPmf(lH, MAX_G);
  const pa = poissonPmf(lA, MAX_G);
  const mat: number[][] = [];
  let sum = 0;
  for (let i = 0; i < MAX_G; i++) {
    const row: number[] = [];
    for (let j = 0; j < MAX_G; j++) {
      let p = ph[i] * pa[j];
      if (i === 0 && j === 0) p *= 1 - lH * lA * dcRho;
      else if (i === 0 && j === 1) p *= 1 + lH * dcRho;
      else if (i === 1 && j === 0) p *= 1 + lA * dcRho;
      else if (i === 1 && j === 1) p *= 1 - dcRho;
      if (i === j && drawScale !== 1) p *= drawScale;
      p = Math.max(0, p);
      sum += p;
      row.push(p);
    }
    mat.push(row);
  }
  const inv = sum > 0 ? 1 / sum : 1;

  let p1 = 0, pX = 0, p2 = 0, pO05 = 0, pO15 = 0, pO25 = 0, pO35 = 0, pU55 = 0, pGG = 0;
  let topScore = "1-1";
  let topScoreP = 0;
  for (let i = 0; i < MAX_G; i++) {
    for (let j = 0; j < MAX_G; j++) {
      const p = mat[i][j] * inv;
      if (p > topScoreP) { topScoreP = p; topScore = `${i}-${j}`; }
      if (i > j) p1 += p;
      else if (i === j) pX += p;
      else p2 += p;
      const tot = i + j;
      if (tot >= 1) pO05 += p;
      if (tot >= 2) pO15 += p;
      if (tot >= 3) pO25 += p;
      if (tot >= 4) pO35 += p;
      if (tot <= 5) pU55 += p;
      if (i >= 1 && j >= 1) pGG += p;
    }
  }

  // Exact 1H/2H convolution for HT/FT
  const ph1 = poissonPmf(lH * hs, 6);
  const pa1 = poissonPmf(lA * hs, 6);
  const ph2 = poissonPmf(lH * (1 - hs), 7);
  const pa2 = poissonPmf(lA * (1 - hs), 7);
  const keys: HtFtCode[] = ["1/1", "1/X", "1/2", "X/1", "X/X", "X/2", "2/1", "2/X", "2/2"];
  const htFtRaw: Record<HtFtCode, number> = {
    "1/1": 0, "1/X": 0, "1/2": 0,
    "X/1": 0, "X/X": 0, "X/2": 0,
    "2/1": 0, "2/X": 0, "2/2": 0,
  };
  let hfSum = 0;
  for (let h1 = 0; h1 < 6; h1++) {
    for (let a1 = 0; a1 < 6; a1++) {
      const pf = ph1[h1] * pa1[a1];
      const htR = toResultCode(h1, a1);
      for (let h2 = 0; h2 < 7; h2++) {
        for (let a2 = 0; a2 < 7; a2++) {
          const joint = pf * ph2[h2] * pa2[a2];
          const ftR = toResultCode(h1 + h2, a1 + a2);
          const code = toHtFtCode(htR, ftR);
          htFtRaw[code] += joint;
          hfSum += joint;
        }
      }
    }
  }
  if (drawScale !== 1 && hfSum > 0) {
    for (const k of keys) htFtRaw[k] /= hfSum;
    const s1 = htFtRaw["1/1"] + htFtRaw["X/1"] + htFtRaw["2/1"];
    if (s1 > 0) { const c1 = p1 / s1; htFtRaw["1/1"] *= c1; htFtRaw["X/1"] *= c1; htFtRaw["2/1"] *= c1; }
    const sX = htFtRaw["1/X"] + htFtRaw["X/X"] + htFtRaw["2/X"];
    if (sX > 0) { const cX = pX / sX; htFtRaw["1/X"] *= cX; htFtRaw["X/X"] *= cX; htFtRaw["2/X"] *= cX; }
    const s2 = htFtRaw["1/2"] + htFtRaw["X/2"] + htFtRaw["2/2"];
    if (s2 > 0) { const c2 = p2 / s2; htFtRaw["1/2"] *= c2; htFtRaw["X/2"] *= c2; htFtRaw["2/2"] *= c2; }
    hfSum = 1;
  }
  const htFtProbs = {} as Record<HtFtCode, number>;
  let bestHtFtCode: HtFtCode = "1/1";
  let bestHtFtPct = 0;
  for (const k of keys) {
    const pct = Number(((htFtRaw[k] / Math.max(1e-9, hfSum)) * 100).toFixed(1));
    htFtProbs[k] = pct;
    if (pct > bestHtFtPct) { bestHtFtPct = pct; bestHtFtCode = k; }
  }

  const r = (v: number) => Number((v * 100).toFixed(1));
  return {
    lambdaHome: Number(lH.toFixed(2)),
    lambdaAway: Number(lA.toFixed(2)),
    lambdaTotal: Number((lH + lA).toFixed(2)),
    p1: r(p1),
    pX: r(pX),
    p2: r(p2),
    p1X: r(p1 + pX),
    pX2: r(pX + p2),
    p12: r(p1 + p2),
    pOver05: r(pO05),
    pUnder55: r(pU55),
    pOver15: r(pO15),
    pUnder15: r(1 - pO15),
    pOver25: r(pO25),
    pUnder25: r(1 - pO25),
    pOver35: r(pO35),
    pUnder35: r(1 - pO35),
    pBttsYes: r(pGG),
    pBttsNo: r(1 - pGG),
    homeSample,
    awaySample,
    topScore,
    topScorePct: r(topScoreP),
    htFtProbs,
    bestHtFtCode,
    bestHtFtPct,
  };
}

// Fast grid solver: infer (lamH, lamA) directly from SportyBet's own vig-removed 1X2 + O/U 2.5 odds
export function solveMarketLambdas(
  probs1X2: { home: number; draw: number; away: number } | null,
  over25ProbPct: number | null,
): { lamH: number; lamA: number } {
  const pH = (probs1X2?.home ?? 42) / 100;
  const pD = (probs1X2?.draw ?? 26) / 100;
  const pA = (probs1X2?.away ?? 32) / 100;
  const pO25 = (over25ProbPct ?? 55) / 100;

  // Estimate expected total goals from O2.5 probability (smooth monotone inversion)
  let estTotal = 2.85;
  if (over25ProbPct !== null) {
    let bestErr = Infinity;
    for (let t = 1.2; t <= 4.8; t += 0.08) {
      const p0 = Math.exp(-t);
      const p1 = p0 * t;
      const p2 = p1 * t * 0.5;
      const ov = 1 - (p0 + p1 + p2);
      const err = Math.abs(ov - pO25);
      if (err < bestErr) { bestErr = err; estTotal = t; }
    }
  }

  // Refine split (lamH, lamA) around estTotal to match 1X2 probabilities
  const targetShare = Math.max(0.22, Math.min(0.8, pH + 0.5 * pD));
  let bestH = estTotal * targetShare;
  let bestA = estTotal * (1 - targetShare);
  let bestLoss = Infinity;

  for (let tot = Math.max(1.1, estTotal - 0.5); tot <= Math.min(5.0, estTotal + 0.5); tot += 0.12) {
    for (let s = Math.max(0.2, targetShare - 0.14); s <= Math.min(0.82, targetShare + 0.14); s += 0.025) {
      const lh = tot * s;
      const la = tot * (1 - s);
      const ph = poissonPmf(lh, 8);
      const pa = poissonPmf(la, 8);
      let mh = 0, md = 0, ma = 0, mo = 0;
      for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
          const p = ph[i] * pa[j];
          if (i > j) mh += p;
          else if (i === j) md += p;
          else ma += p;
          if (i + j >= 3) mo += p;
        }
      }
      const loss =
        (mh - pH) ** 2 * 1.4 +
        (md - pD) ** 2 * 0.9 +
        (ma - pA) ** 2 * 1.4 +
        (mo - pO25) ** 2 * 1.2;
      if (loss < bestLoss) { bestLoss = loss; bestH = lh; bestA = la; }
    }
  }

  return { lamH: bestH, lamA: bestA };
}

interface HistoryRatings {
  homeAvg: number;
  awayAvg: number;
  htShare: number;
  leagueBase: Map<string, { homeBase: number; awayBase: number; htShare: number; o35Pct: number; comebackPct: number; n: number }>;
  teamOverall: Map<string, { n: number; atk: number; def: number }>;
  teamHome: Map<string, { n: number; atk: number; def: number }>;
  teamAway: Map<string, { n: number; atk: number; def: number }>;
  teamStatsRaw: Map<string, { n: number; gf: number; ga: number; sh: number; cb: number; ll: number }>;
  h2h: Map<string, { n: number; homeGoals: number; awayGoals: number; totalGoals: number }>;
}

export function buildHistoryRatings(settled: SpvSettledMatch[]): HistoryRatings {
  const n = settled.length;
  const homeAvg = n > 0 ? settled.reduce((s, m) => s + m.ftHome, 0) / n : 1.58;
  const awayAvg = n > 0 ? settled.reduce((s, m) => s + m.ftAway, 0) / n : 1.32;
  const totalFt = settled.reduce((s, m) => s + m.totalGoals, 0);
  const totalHt = settled.reduce((s, m) => s + m.htHome + m.htAway, 0);
  const htShare = totalFt > 0 ? Math.max(0.35, Math.min(0.55, totalHt / totalFt)) : 0.445;

  const lMap = new Map<string, { n: number; h: number; a: number; ht: number; ft: number; o35: number; cb: number }>();
  const tMap = new Map<string, { n: number; gf: number; ga: number; sh: number; cb: number; ll: number }>();
  const thMap = new Map<string, { n: number; gf: number; ga: number }>();
  const taMap = new Map<string, { n: number; gf: number; ga: number }>();
  const h2h = new Map<string, { n: number; homeGoals: number; awayGoals: number; totalGoals: number }>();

  for (const m of settled) {
    const l = lMap.get(m.leagueId) ?? { n: 0, h: 0, a: 0, ht: 0, ft: 0, o35: 0, cb: 0 };
    l.n += 1; l.h += m.ftHome; l.a += m.ftAway; l.ht += m.htHome + m.htAway; l.ft += m.totalGoals;
    if (m.totalGoals >= 4) l.o35 += 1;
    if (m.isComeback) l.cb += 1;
    lMap.set(m.leagueId, l);

    const hk = `${m.leagueId}:${m.homeTeam.toUpperCase()}`;
    const ak = `${m.leagueId}:${m.awayTeam.toUpperCase()}`;
    const shGoals = Math.max(0, m.totalGoals - (m.htHome + m.htAway));

    const h = tMap.get(hk) ?? { n: 0, gf: 0, ga: 0, sh: 0, cb: 0, ll: 0 };
    h.n += 1; h.gf += m.ftHome; h.ga += m.ftAway; h.sh += shGoals;
    if (m.htResult === "2" && m.ftResult === "1") h.cb += 1;
    if (m.htResult === "1" && m.ftResult !== "1") h.ll += 1;
    tMap.set(hk, h);

    const a = tMap.get(ak) ?? { n: 0, gf: 0, ga: 0, sh: 0, cb: 0, ll: 0 };
    a.n += 1; a.gf += m.ftAway; a.ga += m.ftHome; a.sh += shGoals;
    if (m.htResult === "1" && m.ftResult === "2") a.cb += 1;
    if (m.htResult === "2" && m.ftResult !== "2") a.ll += 1;
    tMap.set(ak, a);

    const hh = thMap.get(hk) ?? { n: 0, gf: 0, ga: 0 };
    hh.n += 1; hh.gf += m.ftHome; hh.ga += m.ftAway; thMap.set(hk, hh);
    const aa = taMap.get(ak) ?? { n: 0, gf: 0, ga: 0 };
    aa.n += 1; aa.gf += m.ftAway; aa.ga += m.ftHome; taMap.set(ak, aa);

    const pk = `${hk}>${ak}`;
    const pv = h2h.get(pk) ?? { n: 0, homeGoals: 0, awayGoals: 0, totalGoals: 0 };
    pv.n += 1; pv.homeGoals += m.ftHome; pv.awayGoals += m.ftAway; pv.totalGoals += m.totalGoals;
    h2h.set(pk, pv);
  }

  const totalAvg = (homeAvg + awayAvg) / 2 || 1.45;
  const leagueBase = new Map<string, { homeBase: number; awayBase: number; htShare: number; o35Pct: number; comebackPct: number; n: number }>();
  for (const [lid, v] of lMap.entries()) {
    const vn = Math.max(1, v.n);
    const lgH = v.h / vn;
    const lgA = v.a / vn;
    const lgHt = v.ft > 0 ? v.ht / v.ft : htShare;
    leagueBase.set(lid, {
      homeBase: lgH * LEAGUE_HA_BLEND + homeAvg * (1 - LEAGUE_HA_BLEND),
      awayBase: lgA * LEAGUE_HA_BLEND + awayAvg * (1 - LEAGUE_HA_BLEND),
      htShare: Math.max(0.35, Math.min(0.55, lgHt * LEAGUE_HT_BLEND + htShare * (1 - LEAGUE_HT_BLEND))),
      o35Pct: Number(((v.o35 / vn) * 100).toFixed(1)),
      comebackPct: Number(((v.cb / vn) * 100).toFixed(1)),
      n: v.n,
    });
  }

  const shrink = (src: Map<string, { n: number; gf: number; ga: number }>, isHomeSplit?: boolean, isAwaySplit?: boolean) => {
    const out = new Map<string, { n: number; atk: number; def: number }>();
    for (const [k, v] of src.entries()) {
      const lid = k.split(":")[0];
      const lb = leagueBase.get(lid);
      const gfB = isHomeSplit ? (lb?.homeBase ?? homeAvg) : isAwaySplit ? (lb?.awayBase ?? awayAvg) : totalAvg;
      const gaB = isHomeSplit ? (lb?.awayBase ?? awayAvg) : isAwaySplit ? (lb?.homeBase ?? homeAvg) : totalAvg;
      const w = v.n / (v.n + PRIOR_STRENGTH);
      out.set(k, {
        n: v.n,
        atk: Math.max(0.55, Math.min(1.75, (v.gf / Math.max(1, v.n) / Math.max(0.45, gfB)) * w + (1 - w))),
        def: Math.max(0.55, Math.min(1.75, (v.ga / Math.max(1, v.n) / Math.max(0.45, gaB)) * w + (1 - w))),
      });
    }
    return out;
  };

  return {
    homeAvg,
    awayAvg,
    htShare,
    leagueBase,
    teamOverall: shrink(tMap),
    teamHome: shrink(thMap, true, false),
    teamAway: shrink(taMap, false, true),
    teamStatsRaw: tMap,
    h2h,
  };
}

export function buildSpvPatterns(settled: SpvSettledMatch[]): VirtualPreMatchPattern[] {
  const mkEmpty = (id: PreMatchPatternId, label: string, shortLabel: string): VirtualPreMatchPattern => ({
    id,
    label,
    shortLabel,
    basePct: 0,
    top15Pct: 0,
    top10Pct: 0,
    lift10Pct: 0,
    sampleCount: 0,
    totalAnalyzed: settled.length,
    verdict: "weak",
    plainSummary:
      settled.length < 40
        ? `Collecting live SportyBet vFootball rounds (${settled.length}/40 needed for pattern study). Odds-implied Poisson engine is active now.`
        : "Not enough team repeat rounds yet to separate signal from variance.",
    commonTraits: [],
  });

  if (settled.length < 40) {
    return [
      mkEmpty("1x2", "1X2 (Full-Time Result)", "1X2"),
      mkEmpty("dc12", "12 (Home or Away Win)", "12"),
      mkEmpty("btts", "Both Teams Score", "GG"),
      mkEmpty("ng", "No Both Teams Score", "NG"),
      mkEmpty("over15", "Over 1.5 Goals", "Over 1.5"),
      mkEmpty("under15", "Under 1.5 Goals", "Under 1.5"),
      mkEmpty("over25", "Over 2.5 Goals", "Over 2.5"),
      mkEmpty("under25", "Under 2.5 Goals", "Under 2.5"),
      mkEmpty("over35", "Over 3.5 Goals", "Over 3.5"),
      mkEmpty("under35", "Under 3.5 Goals", "Under 3.5"),
      mkEmpty("draw", "Full-Time Draw", "Draw"),
      mkEmpty("htft11", "HT/FT 1/1", "1/1"),
      mkEmpty("htft22", "HT/FT 2/2", "2/2"),
      mkEmpty("htftx1", "HT/FT X/1", "X/1"),
      mkEmpty("htftx2", "HT/FT X/2", "X/2"),
      mkEmpty("htftxx", "HT/FT X/X", "X/X"),
      mkEmpty("htft1x", "HT/FT 1/X", "1/X"),
      mkEmpty("htft2x", "HT/FT 2/X", "2/X"),
      mkEmpty("htft12", "HT/FT 1/2", "1/2"),
      mkEmpty("htft21", "HT/FT 2/1", "2/1"),
      mkEmpty("comeback", "CB (1/2 & 2/1 Comeback)", "CB"),
      mkEmpty("cap", "CAP (Non-Comeback)", "CAP"),
    ];
  }

  const ordered = [...settled].sort((a, b) => a.estimateStartTime - b.estimateStartTime);
  const tAcc = new Map<string, { n: number; gf: number; ga: number; sh: number }>();
  const obs: Array<{
    combTot: number;
    combDef: number;
    comb2H: number;
    homeEdge: number;
    over25: boolean;
    over35: boolean;
    under15: boolean;
    btts: boolean;
    draw: boolean;
    htft11: boolean;
    htft1x: boolean;
    htft12: boolean;
    htftx1: boolean;
    htftxx: boolean;
    htftx2: boolean;
    htft21: boolean;
    htft2x: boolean;
    htft22: boolean;
    comeback: boolean;
    cap: boolean;
    fav1x2: boolean;
  }> = [];

  for (const m of ordered) {
    const hk = `${m.leagueId}:${m.homeTeam.toUpperCase()}`;
    const ak = `${m.leagueId}:${m.awayTeam.toUpperCase()}`;
    const hs = tAcc.get(hk);
    const as = tAcc.get(ak);
    if (hs && as && hs.n >= 2 && as.n >= 2) {
      const hGf = hs.gf / hs.n, hGa = hs.ga / hs.n, hSh = hs.sh / hs.n;
      const aGf = as.gf / as.n, aGa = as.ga / as.n, aSh = as.sh / as.n;
      const homeEdge = (hGf - hGa) - (aGf - aGa);
      const isCb = m.isComeback || m.htFtCode === "1/2" || m.htFtCode === "2/1";
      const favPick = homeEdge >= -0.15 ? "1" : "2";
      obs.push({
        combTot: hGf + hGa + aGf + aGa,
        combDef: hGa + aGa,
        comb2H: hSh + aSh,
        homeEdge,
        over25: m.over25,
        over35: m.totalGoals >= 4,
        under15: m.totalGoals <= 1,
        btts: m.btts,
        draw: m.ftResult === "X",
        htft11: m.htFtCode === "1/1",
        htft1x: m.htFtCode === "1/X",
        htft12: m.htFtCode === "1/2",
        htftx1: m.htFtCode === "X/1",
        htftxx: m.htFtCode === "X/X",
        htftx2: m.htFtCode === "X/2",
        htft21: m.htFtCode === "2/1",
        htft2x: m.htFtCode === "2/X",
        htft22: m.htFtCode === "2/2",
        comeback: isCb,
        cap: !isCb,
        fav1x2: m.ftResult === favPick,
      });
    }
    const sh = Math.max(0, m.totalGoals - (m.htHome + m.htAway));
    const hN = hs ?? { n: 0, gf: 0, ga: 0, sh: 0 };
    hN.n += 1; hN.gf += m.ftHome; hN.ga += m.ftAway; hN.sh += sh; tAcc.set(hk, hN);
    const aN = as ?? { n: 0, gf: 0, ga: 0, sh: 0 };
    aN.n += 1; aN.gf += m.ftAway; aN.ga += m.ftHome; aN.sh += sh; tAcc.set(ak, aN);
  }

  if (obs.length < 25) {
    return [
      mkEmpty("1x2", "1X2 (Full-Time Result)", "1X2"),
      mkEmpty("dc12", "12 (Home or Away Win)", "12"),
      mkEmpty("btts", "Both Teams Score", "GG"),
      mkEmpty("ng", "No Both Teams Score", "NG"),
      mkEmpty("over15", "Over 1.5 Goals", "Over 1.5"),
      mkEmpty("under15", "Under 1.5 Goals", "Under 1.5"),
      mkEmpty("over25", "Over 2.5 Goals", "Over 2.5"),
      mkEmpty("under25", "Under 2.5 Goals", "Under 2.5"),
      mkEmpty("over35", "Over 3.5 Goals", "Over 3.5"),
      mkEmpty("under35", "Under 3.5 Goals", "Under 3.5"),
      mkEmpty("draw", "Full-Time Draw", "Draw"),
      mkEmpty("htft11", "HT/FT 1/1", "1/1"),
      mkEmpty("htft22", "HT/FT 2/2", "2/2"),
      mkEmpty("htftx1", "HT/FT X/1", "X/1"),
      mkEmpty("htftx2", "HT/FT X/2", "X/2"),
      mkEmpty("htftxx", "HT/FT X/X", "X/X"),
      mkEmpty("htft1x", "HT/FT 1/X", "1/X"),
      mkEmpty("htft2x", "HT/FT 2/X", "2/X"),
      mkEmpty("htft12", "HT/FT 1/2", "1/2"),
      mkEmpty("htft21", "HT/FT 2/1", "2/1"),
      mkEmpty("comeback", "CB (1/2 & 2/1 Comeback)", "CB"),
      mkEmpty("cap", "CAP (Non-Comeback)", "CAP"),
    ];
  }

  const evalPat = (
    id: PreMatchPatternId,
    label: string,
    shortLabel: string,
    hitFn: (o: (typeof obs)[number]) => boolean,
    scoreFn: (o: (typeof obs)[number]) => number,
    traitLabel: string,
    traitFn: (o: (typeof obs)[number]) => number,
  ): VirtualPreMatchPattern => {
    const yes = obs.filter(hitFn);
    const no = obs.filter((o) => !hitFn(o));
    const basePct = (yes.length / obs.length) * 100;
    const sorted = [...obs].sort((a, b) => scoreFn(b) - scoreFn(a));
    const t15 = Math.max(5, Math.floor(sorted.length * 0.15));
    const t10 = Math.max(5, Math.floor(sorted.length * 0.1));
    const top15Pct = (sorted.slice(0, t15).filter(hitFn).length / t15) * 100;
    const top10Pct = (sorted.slice(0, t10).filter(hitFn).length / t10) * 100;
    const lift = top10Pct - basePct;
    const yesAvg = yes.length > 0 ? yes.reduce((s, o) => s + traitFn(o), 0) / yes.length : 0;
    const noAvg = no.length > 0 ? no.reduce((s, o) => s + traitFn(o), 0) / no.length : 0;
    return {
      id,
      label,
      shortLabel,
      basePct: Number(basePct.toFixed(1)),
      top15Pct: Number(top15Pct.toFixed(1)),
      top10Pct: Number(top10Pct.toFixed(1)),
      lift10Pct: Number(lift.toFixed(1)),
      sampleCount: yes.length,
      totalAnalyzed: obs.length,
      verdict: lift >= 7 ? "strong" : lift >= 3 ? "moderate" : "weak",
      plainSummary: `From ${obs.length.toLocaleString()} live-captured matches. Keeps improving automatically as rounds settle.`,
      commonTraits: [
        {
          key: id,
          label: traitLabel,
          yesAvg: Number(yesAvg.toFixed(2)),
          noAvg: Number(noAvg.toFixed(2)),
          effectSize: Number((yesAvg - noAvg).toFixed(2)),
          direction: yesAvg >= noAvg ? "higher" : "lower",
        },
        {
          key: "def",
          label: "Combined GA / match",
          yesAvg: Number((yes.length ? yes.reduce((s, o) => s + o.combDef, 0) / yes.length : 0).toFixed(2)),
          noAvg: Number((no.length ? no.reduce((s, o) => s + o.combDef, 0) / no.length : 0).toFixed(2)),
          effectSize: 0,
          direction: "higher",
        },
        {
          key: "sh",
          label: "Combined 2H goals",
          yesAvg: Number((yes.length ? yes.reduce((s, o) => s + o.comb2H, 0) / yes.length : 0).toFixed(2)),
          noAvg: Number((no.length ? no.reduce((s, o) => s + o.comb2H, 0) / no.length : 0).toFixed(2)),
          effectSize: 0,
          direction: "higher",
        },
      ],
    };
  };

  return [
    evalPat("1x2", "1X2 (Full-Time Result)", "1X2", (o) => o.fav1x2, (o) => Math.abs(o.homeEdge), "Goal edge gap", (o) => Math.abs(o.homeEdge)),
    evalPat("dc12", "12 (Home or Away Win)", "12", (o) => !o.draw, (o) => Math.abs(o.homeEdge), "Goal edge gap", (o) => Math.abs(o.homeEdge)),
    evalPat("btts", "Both Teams Score", "GG", (o) => o.btts, (o) => o.combDef, "Defense leak (GA)", (o) => o.combDef),
    evalPat("ng", "No Both Teams Score", "NG", (o) => !o.btts, (o) => -o.combDef, "Defense leak (GA)", (o) => o.combDef),
    evalPat("over15", "Over 1.5 Goals", "Over 1.5", (o) => !o.under15, (o) => o.combTot, "Combined total goals", (o) => o.combTot),
    evalPat("under15", "Under 1.5 Goals", "Under 1.5", (o) => o.under15, (o) => -o.combTot, "Combined total goals", (o) => o.combTot),
    evalPat("over25", "Over 2.5 Goals", "Over 2.5", (o) => o.over25, (o) => o.combTot, "Combined total goals", (o) => o.combTot),
    evalPat("under25", "Under 2.5 Goals", "Under 2.5", (o) => !o.over25, (o) => -o.combTot, "Combined total goals", (o) => o.combTot),
    evalPat("over35", "Over 3.5 Goals", "Over 3.5", (o) => o.over35, (o) => o.combTot, "Combined total goals", (o) => o.combTot),
    evalPat("under35", "Under 3.5 Goals", "Under 3.5", (o) => !o.over35, (o) => -o.combTot, "Combined total goals", (o) => o.combTot),
    evalPat("draw", "Full-Time Draw", "Draw", (o) => o.draw, (o) => -Math.abs(o.homeEdge), "Goal edge gap", (o) => Math.abs(o.homeEdge)),
    evalPat("htft11", "HT/FT 1/1", "1/1", (o) => o.htft11, (o) => o.homeEdge, "Home goal edge", (o) => o.homeEdge),
    evalPat("htft22", "HT/FT 2/2", "2/2", (o) => o.htft22, (o) => -o.homeEdge, "Away goal edge", (o) => -o.homeEdge),
    evalPat("htftx1", "HT/FT X/1", "X/1", (o) => o.htftx1, (o) => o.homeEdge, "Home goal edge", (o) => o.homeEdge),
    evalPat("htftx2", "HT/FT X/2", "X/2", (o) => o.htftx2, (o) => -o.homeEdge, "Away goal edge", (o) => -o.homeEdge),
    evalPat("htftxx", "HT/FT X/X", "X/X", (o) => o.htftxx, (o) => -Math.abs(o.homeEdge), "Goal edge gap", (o) => Math.abs(o.homeEdge)),
    evalPat("htft1x", "HT/FT 1/X", "1/X", (o) => o.htft1x, (o) => -Math.abs(o.homeEdge), "Goal edge gap", (o) => Math.abs(o.homeEdge)),
    evalPat("htft2x", "HT/FT 2/X", "2/X", (o) => o.htft2x, (o) => -Math.abs(o.homeEdge), "Goal edge gap", (o) => Math.abs(o.homeEdge)),
    evalPat("htft12", "HT/FT 1/2", "1/2", (o) => o.htft12, (o) => o.combDef, "Defense leak (GA)", (o) => o.combDef),
    evalPat("htft21", "HT/FT 2/1", "2/1", (o) => o.htft21, (o) => o.combDef, "Defense leak (GA)", (o) => o.combDef),
    evalPat("comeback", "CB (1/2 & 2/1 Comeback)", "CB", (o) => o.comeback, (o) => o.combDef, "Defense leak (GA)", (o) => o.combDef),
    evalPat("cap", "CAP (Non-Comeback)", "CAP", (o) => o.cap, (o) => -o.combDef, "Defense leak (GA)", (o) => o.combDef),
  ];
}

function finalizeLiveMatchesIntoStore(currentLiveIds: Set<string>) {
  let added = 0;
  for (const [eid, prev] of liveBuffer.entries()) {
    if (currentLiveIds.has(eid)) continue;
    // Match just completed! Save its last known HT + FT score into settled store
    if (!store.settled[eid] && (prev.matchStatus === "H2" || prev.matchStatus === "Ended")) {
      const snap = store.snapshots[eid];
      const htR = toResultCode(prev.htHome, prev.htAway);
      const ftR = toResultCode(prev.ftHome, prev.ftAway);
      store.settled[eid] = {
        eventId: eid,
        leagueId: prev.leagueId,
        leagueName: prev.leagueName,
        regionName: prev.regionName,
        homeTeam: prev.homeTeam,
        awayTeam: prev.awayTeam,
        estimateStartTime: prev.estimateStartTime,
        capturedAtIso: new Date().toISOString(),
        htHome: prev.htHome,
        htAway: prev.htAway,
        ftHome: prev.ftHome,
        ftAway: prev.ftAway,
        htResult: htR,
        ftResult: ftR,
        htFtCode: toHtFtCode(htR, ftR),
        isComeback: (htR === "1" && ftR === "2") || (htR === "2" && ftR === "1"),
        totalGoals: prev.ftHome + prev.ftAway,
        over25: prev.ftHome + prev.ftAway >= 3,
        btts: prev.ftHome >= 1 && prev.ftAway >= 1,
        preOdds1X2: snap?.odds1X2 ?? null,
        preOddsOu25: snap?.oddsOu25 ?? null,
        finalConfirmed: prev.matchStatus === "Ended",
      };
      added += 1;
    }
    liveBuffer.delete(eid);
  }
  return added;
}

function buildSmart5OddsTicket(
  upcoming: VirtualUpcomingMatch[],
  targetOdds = 5.0,
): SpvComboTicket | null {
  const safeTarget = Math.max(2.0, Math.min(20.0, targetOdds));
  const minOdds = safeTarget * 0.92;
  const maxOdds = safeTarget * 1.2;

  const pool: SpvComboLeg[] = [];
  for (const m of upcoming) {
    const pm = m.poissonModel;
    if (!pm) continue;
    const tot25 = m.totals.find((t) => t.line === "2.5");
    const cands: Array<{ market: string; selection: string; odds: number | null; probPct: number; marketId: string; outcomeId: string; specifier: string }> = [
      { market: "1X2", selection: "1", odds: m.odds1X2?.home ?? null, probPct: pm.p1, marketId: "1", outcomeId: "1", specifier: "" },
      { market: "1X2", selection: "2", odds: m.odds1X2?.away ?? null, probPct: pm.p2, marketId: "1", outcomeId: "3", specifier: "" },
      { market: "Double Chance", selection: "1X", odds: m.doubleChance?.dc1X ?? null, probPct: pm.p1X, marketId: "10", outcomeId: "9", specifier: "" },
      { market: "Double Chance", selection: "X2", odds: m.doubleChance?.dcX2 ?? null, probPct: pm.pX2, marketId: "10", outcomeId: "11", specifier: "" },
      { market: "Double Chance", selection: "12", odds: m.doubleChance?.dc12 ?? null, probPct: pm.p12, marketId: "10", outcomeId: "10", specifier: "" },
      { market: "O/U 2.5", selection: "Over 2.5", odds: tot25?.over ?? null, probPct: pm.pOver25, marketId: "18", outcomeId: "12", specifier: "total=2.5" },
      { market: "O/U 2.5", selection: "Under 2.5", odds: tot25?.under ?? null, probPct: pm.pUnder25, marketId: "18", outcomeId: "13", specifier: "total=2.5" },
      { market: "GG/NG", selection: "GG", odds: m.btts?.yes ?? null, probPct: pm.pBttsYes, marketId: "29", outcomeId: "74", specifier: "" },
      { market: "GG/NG", selection: "NG", odds: m.btts?.no ?? null, probPct: pm.pBttsNo, marketId: "29", outcomeId: "76", specifier: "" },
    ];
    const valid = cands.filter(
      (c): c is typeof c & { odds: number } =>
        typeof c.odds === "number" && c.odds >= 1.2 && c.odds <= 2.2 && c.probPct >= 48,
    );
    if (valid.length === 0) continue;
    // Prefer best risk-adjusted pick (high probability relative to implied odds) so tickets reach ~5.00x cleanly
    const ranked = valid.sort(
      (a, b) =>
        (b.probPct / 100) * Math.pow(b.odds, 0.35) -
        (a.probPct / 100) * Math.pow(a.odds, 0.35),
    );
    for (const pick of ranked.slice(0, 2)) {
      pool.push({
        eventId: m.id,
        regionName: m.regionName,
        leagueName: m.leagueName,
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        kickoffIso: m.matchStartIso || m.roundStartIso,
        market: pick.market,
        selection: pick.selection,
        odds: pick.odds,
        winPct: pick.probPct,
        lossPct: Number((100 - pick.probPct).toFixed(1)),
        marketId: pick.marketId,
        outcomeId: pick.outcomeId,
        specifier: pick.specifier,
      });
    }
  }
  if (pool.length < 2) return null;

  // Deduplicate by eventId using the highest win% pick first, while keeping higher-odds alternatives available
  const bestPerEvent = new Map<string, SpvComboLeg>();
  const altPerEvent = new Map<string, SpvComboLeg>();
  for (const leg of pool) {
    if (!bestPerEvent.has(leg.eventId)) bestPerEvent.set(leg.eventId, leg);
    else if (!altPerEvent.has(leg.eventId)) altPerEvent.set(leg.eventId, leg);
  }
  const topHighProb = [...bestPerEvent.values()]
    .sort((a, b) => b.winPct - a.winPct)
    .slice(0, 16);
  const topBalanced = [...pool]
    .sort((a, b) => b.winPct * b.odds - a.winPct * a.odds)
    .filter((l) => l.odds >= 1.38)
    .slice(0, 18);

  let bestLegs: SpvComboLeg[] = [];
  let bestScore = -Infinity;

  const evalSet = (legs: SpvComboLeg[]) => {
    const unique = new Set(legs.map((l) => l.eventId));
    if (unique.size !== legs.length) return;
    const od = legs.reduce((a, l) => a * l.odds, 1);
    if (od < minOdds || od > maxOdds) return;
    const jp = legs.reduce((a, l) => a * (l.winPct / 100), 1);
    const sc = jp - Math.abs(od - safeTarget) * 0.012;
    if (sc > bestScore) {
      bestScore = sc;
      bestLegs = legs;
    }
  };

  // Search 2–4 leg combos from balanced picks (1.38x–2.20x) + high-prob anchors
  const searchPool = [...new Map([...topBalanced.slice(0, 10), ...topHighProb.slice(0, 10)].map((l) => [`${l.eventId}:${l.marketId}:${l.outcomeId}:${l.specifier}`, l])).values()];
  for (let i = 0; i < searchPool.length; i++) {
    for (let j = i + 1; j < searchPool.length; j++) {
      if (searchPool[i].eventId === searchPool[j].eventId) continue;
      const p2 = searchPool[i].odds * searchPool[j].odds;
      if (p2 >= minOdds && p2 <= maxOdds) evalSet([searchPool[i], searchPool[j]]);
      if (p2 > maxOdds) continue;
      for (let k = j + 1; k < searchPool.length; k++) {
        if (searchPool[k].eventId === searchPool[i].eventId || searchPool[k].eventId === searchPool[j].eventId) continue;
        const p3 = p2 * searchPool[k].odds;
        if (p3 >= minOdds && p3 <= maxOdds) evalSet([searchPool[i], searchPool[j], searchPool[k]]);
        else if (p3 < minOdds) {
          for (let l = k + 1; l < Math.min(searchPool.length, 16); l++) {
            const leg4 = searchPool[l];
            if (leg4.eventId === searchPool[i].eventId || leg4.eventId === searchPool[j].eventId || leg4.eventId === searchPool[k].eventId) continue;
            const p4 = p3 * leg4.odds;
            if (p4 >= minOdds && p4 <= maxOdds) evalSet([searchPool[i], searchPool[j], searchPool[k], leg4]);
          }
        }
      }
    }
  }

  if (bestLegs.length === 0) {
    const picked: SpvComboLeg[] = [];
    const used = new Set<string>();
    let running = 1;
    const greedyPool = [...topHighProb, ...topBalanced];
    for (const l of greedyPool) {
      if (running >= minOdds || picked.length >= 8) break;
      if (used.has(l.eventId)) continue;
      used.add(l.eventId);
      picked.push(l);
      running *= l.odds;
    }
    bestLegs = picked;
  }

  const totalOdds = Number(bestLegs.reduce((a, l) => a * l.odds, 1).toFixed(2));
  const jp = bestLegs.reduce((a, l) => a * (l.winPct / 100), 1);
  const winPct = Number((jp * 100).toFixed(1));
  return {
    targetOdds: safeTarget,
    totalOdds,
    fairOdds: Number((1 / Math.max(0.001, jp)).toFixed(2)),
    combinedWinPct: winPct,
    combinedLossPct: Number((100 - winPct).toFixed(1)),
    legCount: bestLegs.length,
    legs: bestLegs,
    note: `No 5.00x virtual combo is guaranteed. True joint estimate: ${winPct}% win / ${(100 - winPct).toFixed(1)}% loss.`,
  };
}

export async function scanSpvVirtualDesk(forceRefresh = false): Promise<SpvDeskResponse> {
  ensureStoreLoaded();
  if (!forceRefresh && deskCache && deskCache.expiresAt > Date.now()) {
    return { ...deskCache.data, cached: true };
  }

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const allTournaments: any[] = [];
  let rateLimited = false;
  for (const pageNum of [1, 2, 3, 4, 5]) {
    if (pageNum > 1) await sleep(220);
    const pj = (await fetch(
      `${SPORTY_BASE}/factsCenter/pcUpcomingEvents?sportId=${encodeURIComponent(VFOOTBALL_SPORT_ID)}&marketId=1,10,18,29,60,68&pageSize=100&pageNum=${pageNum}`,
      { headers: SPORTY_HEADERS, signal: AbortSignal.timeout(12_000) },
    )
      .then((r) => r.json().catch(() => null))
      .catch(() => null)) as any;
    if (pj?.bizCode === 19411) {
      rateLimited = true;
      break;
    }
    const list = pj?.data?.tournaments;
    if (Array.isArray(list) && list.length > 0) {
      allTournaments.push(...list);
    } else if (pageNum > 1) {
      break;
    }
  }
  await sleep(180);
  const liveJson = (await fetch(
    `${SPORTY_BASE}/factsCenter/liveOrPrematchEvents?sportId=${encodeURIComponent(VFOOTBALL_SPORT_ID)}`,
    { headers: SPORTY_HEADERS, signal: AbortSignal.timeout(12_000) },
  )
    .then((r) => r.json().catch(() => null))
    .catch(() => null)) as any;
  if (liveJson?.bizCode === 19411) rateLimited = true;

  // Never overwrite a healthy cached slate with an empty or rate-limited response
  if (allTournaments.length === 0 && deskCache && deskCache.data.upcomingMatches.length > 0) {
    deskCache = { expiresAt: Date.now() + (rateLimited ? 35_000 : 15_000), data: deskCache.data };
    return { ...deskCache.data, cached: true };
  }

  // 1. Parse live matches and detect newly finished rounds for our persistent collector
  const currentLiveIds = new Set<string>();
  const liveMatches: SpvLiveMatch[] = [];
  for (const lg of liveJson?.data ?? []) {
    const leagueId = String(lg?.id ?? "");
    for (const ev of lg?.events ?? []) {
      const eventId = String(ev?.eventId ?? "");
      if (!eventId) continue;
      const status = Number(ev?.status ?? 0);
      if (status !== 1 && ev?.matchStatus !== "H1" && ev?.matchStatus !== "HT" && ev?.matchStatus !== "H2" && ev?.matchStatus !== "Ended") {
        continue;
      }
      const regionName =
        String(ev?.sport?.category?.name ?? "") || LEAGUE_REGION_MAP[leagueId] || "Virtual";
      const ftPair = parseScorePair(ev?.setScore) ?? [0, 0];
      const htPair =
        Array.isArray(ev?.gameScore) && ev.gameScore.length >= 1
          ? parseScorePair(ev.gameScore[0]) ?? [0, 0]
          : [0, 0];
      const item: SpvLiveMatch = {
        eventId,
        leagueId,
        leagueName: `${regionName} Virtual`,
        regionName,
        homeTeam: String(ev?.homeTeamName ?? "HOME"),
        awayTeam: String(ev?.awayTeamName ?? "AWAY"),
        matchStatus: String(ev?.matchStatus ?? "LIVE"),
        playedSeconds: String(ev?.playedSeconds ?? "00:00"),
        score: `${ftPair[0]}:${ftPair[1]}`,
        htScore: `${htPair[0]}:${htPair[1]}`,
        ftHome: ftPair[0],
        ftAway: ftPair[1],
        htHome: htPair[0],
        htAway: htPair[1],
        estimateStartTime: Number(ev?.estimateStartTime ?? Date.now()),
      };
      liveMatches.push(item);
      currentLiveIds.add(eventId);
      liveBuffer.set(eventId, item);
    }
  }

  const newlySettled =
    !rateLimited && currentLiveIds.size > 0 ? finalizeLiveMatchesIntoStore(currentLiveIds) : 0;
  store.lastCollectedAt = new Date().toISOString();

  const settledList = Object.values(store.settled).sort(
    (a, b) => b.estimateStartTime - a.estimateStartTime,
  );
  const ratings = buildHistoryRatings(settledList);

  // 2. Parse upcoming SportyBet vFootball fixtures & build VirtualUpcomingMatch shape
  const upcomingMatches: VirtualUpcomingMatch[] = [];
  const seenUpcomingIds = new Set<string>();
  let newSnaps = 0;
  for (const lg of allTournaments) {
    const leagueId = String(lg?.id ?? "");
    for (const ev of lg?.events ?? []) {
      const eventId = String(ev?.eventId ?? "");
      if (!eventId || seenUpcomingIds.has(eventId)) continue;
      seenUpcomingIds.add(eventId);
      const startMs = Number(ev?.estimateStartTime ?? Date.now());
      const startIso = new Date(startMs).toISOString();
      const regionName =
        String(ev?.sport?.category?.name ?? "") || LEAGUE_REGION_MAP[leagueId] || "Virtual";
      const leagueName = `${regionName} Virtual`;
      const homeTeam = String(ev?.homeTeamName ?? "HOME");
      const awayTeam = String(ev?.awayTeamName ?? "AWAY");
      const mkts: any[] = Array.isArray(ev?.markets) ? ev.markets : [];

      const m1 = mkts.find((m) => String(m?.id) === "1");
      const m10 = mkts.find((m) => String(m?.id) === "10");
      const m29 = mkts.find((m) => String(m?.id) === "29");

      const findO = (m: any, id: string): number | null => {
        const o = (m?.outcomes ?? []).find((x: any) => String(x?.id) === id);
        const n = Number(o?.odds);
        return Number.isFinite(n) && n > 1.01 ? Number(n.toFixed(2)) : null;
      };

      const hOdd = findO(m1, "1");
      const dOdd = findO(m1, "2");
      const aOdd = findO(m1, "3");
      const odds1X2 = hOdd && dOdd && aOdd ? { home: hOdd, draw: dOdd, away: aOdd } : null;

      let probs1X2: { home: number; draw: number; away: number } | null = null;
      if (odds1X2) {
        const ih = 1 / odds1X2.home, idr = 1 / odds1X2.draw, ia = 1 / odds1X2.away;
        const sm = ih + idr + ia;
        probs1X2 = {
          home: Number(((ih / sm) * 100).toFixed(1)),
          draw: Number(((idr / sm) * 100).toFixed(1)),
          away: Number(((ia / sm) * 100).toFixed(1)),
        };
      }

      const d1x = findO(m10, "9");
      const d12 = findO(m10, "10");
      const dx2 = findO(m10, "11");
      const doubleChance = d1x && d12 && dx2 ? { dc1X: d1x, dc12: d12, dcX2: dx2 } : null;

      const ggY = findO(m29, "74");
      const ggN = findO(m29, "76");
      let btts: VirtualUpcomingMatch["btts"] = null;
      if (ggY && ggN) {
        const iy = 1 / ggY, ino = 1 / ggN;
        btts = { yes: ggY, no: ggN, yesProbPct: Number(((iy / (iy + ino)) * 100).toFixed(1)) };
      }

      const totals: VirtualUpcomingMatch["totals"] = [];
      for (const m of mkts) {
        if (String(m?.id) !== "18") continue;
        const lineMatch = String(m?.specifier ?? "").match(/total=([0-9.]+)/i);
        if (!lineMatch) continue;
        const line = lineMatch[1];
        if (!["1.5", "2.5", "3.5", "4.5"].includes(line)) continue;
        const ovO = (m?.outcomes ?? []).find((x: any) => String(x?.desc ?? "").toLowerCase().includes("over"));
        const unO = (m?.outcomes ?? []).find((x: any) => String(x?.desc ?? "").toLowerCase().includes("under"));
        const ov = Number(ovO?.odds);
        const un = Number(unO?.odds);
        if (!Number.isFinite(ov) || !Number.isFinite(un) || ov <= 1.01 || un <= 1.01) continue;
        const io = 1 / ov, iu = 1 / un;
        totals.push({
          line,
          over: Number(ov.toFixed(2)),
          under: Number(un.toFixed(2)),
          overProbPct: Number(((io / (io + iu)) * 100).toFixed(1)),
        });
      }
      totals.sort((a, b) => Number(a.line) - Number(b.line));

      const o25Entry = totals.find((t) => t.line === "2.5");
      if (!store.snapshots[eventId]) {
        store.snapshots[eventId] = {
          estimateStartTime: startMs,
          odds1X2: odds1X2 ? { home: odds1X2.home, draw: odds1X2.draw, away: odds1X2.away } : null,
          oddsOu25: o25Entry ? { over: o25Entry.over, under: o25Entry.under } : null,
        };
        newSnaps += 1;
      }

      // Compute market-implied lambdas + blend with captured SPV team history (ramps honestly with sample size!)
      const mktLam = solveMarketLambdas(probs1X2, o25Entry?.overProbPct ?? null);
      const hk = `${leagueId}:${homeTeam.toUpperCase()}`;
      const ak = `${leagueId}:${awayTeam.toUpperCase()}`;
      const hR = ratings.teamOverall.get(hk);
      const aR = ratings.teamOverall.get(ak);
      const hH = ratings.teamHome.get(hk) ?? hR;
      const aA = ratings.teamAway.get(ak) ?? aR;
      const lb = ratings.leagueBase.get(leagueId);
      const minTeamN = Math.min(hR?.n ?? 0, aR?.n ?? 0);
      // Walk-forward backtest (2026-12-31): team-form blend above ~0.3 hurt
      // accuracy — bookmaker odds already contain team strength.
      const histBlend = minTeamN > 0 ? Math.min(0.3, minTeamN / (minTeamN + 25)) : 0;

      let lamH = mktLam.lamH;
      let lamA = mktLam.lamA;
      if (histBlend > 0 && hR && aR && hH && aA) {
        const baseH = lb?.homeBase ?? ratings.homeAvg;
        const baseA = lb?.awayBase ?? ratings.awayAvg;
        const hAtk = hR.atk * (1 - VENUE_BLEND) + hH.atk * VENUE_BLEND;
        const hDef = hR.def * (1 - VENUE_BLEND) + hH.def * VENUE_BLEND;
        const aAtk = aR.atk * (1 - VENUE_BLEND) + aA.atk * VENUE_BLEND;
        const aDef = aR.def * (1 - VENUE_BLEND) + aA.def * VENUE_BLEND;
        let hLamH = baseH * hAtk * aDef;
        let hLamA = baseA * aAtk * hDef;
        const pair = ratings.h2h.get(`${hk}>${ak}`);
        if (pair && pair.n > 0) {
          const hw = (pair.n / (pair.n + H2H_PRIOR)) * H2H_WEIGHT;
          hLamH = hLamH * (1 - hw) + (pair.homeGoals / pair.n) * hw;
          hLamA = hLamA * (1 - hw) + (pair.awayGoals / pair.n) * hw;
        }
        lamH = mktLam.lamH * (1 - histBlend) + hLamH * histBlend;
        lamA = mktLam.lamA * (1 - histBlend) + hLamA * histBlend;
      }

      const poissonModel = buildPoissonFromLambdas(
        lamH,
        lamA,
        lb?.htShare ?? ratings.htShare,
        hR?.n ?? 0,
        aR?.n ?? 0,
      );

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
        comb2H: Number(((hGf + hGa + aGf + aGa) * (1 - (lb?.htShare ?? ratings.htShare))).toFixed(2)),
        homeEdge: Number(((hGf - hGa) - (aGf - aGa)).toFixed(2)),
        h2hAvgGoals: pairRec && pairRec.n > 0 ? Number((pairRec.totalGoals / pairRec.n).toFixed(2)) : null,
        h2hSample: pairRec?.n ?? 0,
        leagueO35Pct: lb?.o35Pct ?? 32,
        leagueComebackPct: lb?.comebackPct ?? 5.5,
        homeMatches: hRaw?.n ?? 0,
        awayMatches: aRaw?.n ?? 0,
      };

      const htFtCodes: HtFtCode[] = ["1/1", "X/1", "2/1", "1/X", "X/X", "2/X", "1/2", "X/2", "2/2"];
      const htFt = htFtCodes.map((code) => {
        const p = poissonModel.htFtProbs[code] ?? 5;
        return {
          code,
          priceId: `${eventId}-htft-${code}`,
          odds: Number((100 / Math.max(2, p * 1.08)).toFixed(2)),
          engineProbPct: p,
          blendedProbPct: p,
          leagueHistPct: p,
          edgePct: 0,
          fairOdds: Number((100 / Math.max(1, p)).toFixed(2)),
        };
      });

      upcomingMatches.push({
        id: eventId,
        seasonId: "spv-live",
        roundId: String(Math.floor(startMs / 180000)),
        roundName: new Date(startMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }),
        roundStartIso: startIso,
        roundEndIso: new Date(startMs + 180_000).toISOString(),
        matchStartIso: startIso,
        leagueId,
        leagueName,
        regionName,
        homeTeam,
        awayTeam,
        fixture: `${homeTeam} vs ${awayTeam}`,
        odds1X2,
        probs1X2,
        doubleChance,
        btts,
        totals,
        htFt,
        topHtFt: htFt.find((h) => h.code === poissonModel.bestHtFtCode) ?? null,
        topComeback: htFt.find((h) => h.code === (poissonModel.htFtProbs["2/1"] >= poissonModel.htFtProbs["1/2"] ? "2/1" : "1/2")) ?? null,
        comebackScore: Number((poissonModel.htFtProbs["1/2"] + poissonModel.htFtProbs["2/1"]).toFixed(1)),
        scoringRating: poissonModel.lambdaTotal,
        leagueComebackPct: lb?.comebackPct ?? 5.5,
        homeAvgGoals: Number(hGf.toFixed(2)),
        awayAvgGoals: Number(aGf.toFixed(2)),
        homeComebackCount: hRaw?.cb ?? 0,
        awayComebackCount: aRaw?.cb ?? 0,
        homeLeadsLost: hRaw?.ll ?? 0,
        awayLeadsLost: aRaw?.ll ?? 0,
        homeStanding: null,
        awayStanding: null,
        recentH2H: [],
        thesis:
          minTeamN > 0
            ? `Blended odds + ${minTeamN} captured SPV rounds (xG ${poissonModel.lambdaHome}–${poissonModel.lambdaAway}).`
            : `Solved directly from live SportyBet odds (xG ${poissonModel.lambdaHome}–${poissonModel.lambdaAway}).`,
        poissonModel,
        preMatchTraits,
      });
    }
  }

  if (newlySettled > 0 || newSnaps > 0) persistStore();

  // Build league stats
  const lgIds = new Set<string>([
    ...Object.keys(LEAGUE_REGION_MAP),
    ...upcomingMatches.map((m) => m.leagueId),
    ...liveMatches.map((m) => m.leagueId),
  ]);
  const leagues: SpvLeagueStat[] = [...lgIds].map((lid) => {
    const region = LEAGUE_REGION_MAP[lid] || upcomingMatches.find((m) => m.leagueId === lid)?.regionName || "Virtual";
    const s = settledList.filter((m) => m.leagueId === lid);
    const sn = Math.max(1, s.length);
    return {
      leagueId: lid,
      regionName: region,
      leagueName: `${region} Virtual`,
      upcomingCount: upcomingMatches.filter((m) => m.leagueId === lid).length,
      liveCount: liveMatches.filter((m) => m.leagueId === lid).length,
      settledCount: s.length,
      avgGoals: s.length ? Number((s.reduce((a, m) => a + m.totalGoals, 0) / sn).toFixed(2)) : 0,
      htSharePct:
        s.length && s.reduce((a, m) => a + m.totalGoals, 0) > 0
          ? Number(((s.reduce((a, m) => a + m.htHome + m.htAway, 0) / s.reduce((a, m) => a + m.totalGoals, 0)) * 100).toFixed(1))
          : 44.5,
      over25Pct: s.length ? Number(((s.filter((m) => m.over25).length / sn) * 100).toFixed(1)) : 0,
      bttsPct: s.length ? Number(((s.filter((m) => m.btts).length / sn) * 100).toFixed(1)) : 0,
      comebackPct: s.length ? Number(((s.filter((m) => m.isComeback).length / sn) * 100).toFixed(1)) : 0,
    };
  }).sort((a, b) => b.upcomingCount - a.upcomingCount);

  const sn = settledList.length;
  const avgGoals = sn > 0 ? Number((settledList.reduce((a, m) => a + m.totalGoals, 0) / sn).toFixed(2)) : 0;
  const sumH = settledList.reduce((a, m) => a + m.ftHome, 0);
  const sumA = settledList.reduce((a, m) => a + m.ftAway, 0);
  const sumHt = settledList.reduce((a, m) => a + m.htHome + m.htAway, 0);
  const sumFt = sumH + sumA;

  const avgBlend = upcomingMatches.length > 0
    ? Number(
        (
          (upcomingMatches.reduce((acc, m) => {
            const n = Math.min(m.poissonModel?.homeSample ?? 0, m.poissonModel?.awaySample ?? 0);
            return acc + (n > 0 ? Math.min(0.65, n / (n + 25)) : 0);
          }, 0) /
            upcomingMatches.length) *
          100
        ).toFixed(0),
      )
    : 0;

  const training: SpvTrainingSummary = {
    settledMatches: sn,
    liveTracking: liveMatches.length,
    upcomingCount: upcomingMatches.length,
    historyBlendPct: avgBlend,
    avgGoalsPerGame: avgGoals,
    homeBoost: sumA > 0 ? Number((sumH / sumA).toFixed(2)) : 1.2,
    htGoalSharePct: sumFt > 0 ? Number(((sumHt / sumFt) * 100).toFixed(1)) : 44.5,
    over25Pct: sn > 0 ? Number(((settledList.filter((m) => m.over25).length / sn) * 100).toFixed(1)) : 0,
    bttsPct: sn > 0 ? Number(((settledList.filter((m) => m.btts).length / sn) * 100).toFixed(1)) : 0,
    comebackPct: sn > 0 ? Number(((settledList.filter((m) => m.isComeback).length / sn) * 100).toFixed(1)) : 0,
    mode: sn >= 300 ? "full-history" : sn >= 30 ? "blended" : "market-implied-bootstrap",
    lastCollectedAt: store.lastCollectedAt,
    note:
      sn < 40
        ? `Live collector is recording SportyBet vFootball rounds automatically (${sn} settled so far). Until 40+ rounds settle, xG is solved directly from live SportyBet odds with zero fake history.`
        : `Blends live SportyBet odds with ${sn.toLocaleString()} captured vFootball rounds using Empirical Bayes + Dixon-Coles.`,
  };

  const preMatchPatterns = buildSpvPatterns(settledList);
  const combo5Odds = buildSmart5OddsTicket(upcomingMatches, 5.0);

  const response: SpvDeskResponse = {
    fetchedAt: new Date().toISOString(),
    cached: false,
    kironGames: KIRON_LINKS,
    training,
    leagues,
    upcomingMatches,
    liveMatches,
    settledMatches: settledList.slice(0, 120),
    preMatchPatterns,
    combo5Odds,
  };

  if (upcomingMatches.length > 0 || !deskCache || deskCache.data.upcomingMatches.length === 0) {
    deskCache = { expiresAt: Date.now() + CACHE_TTL_MS, data: response };
  }
  return response;
}

export function startSpvBackgroundCollector() {
  if (collectorStarted) return;
  collectorStarted = true;
  // Quietly collect live SportyBet vFootball rounds every 90 seconds
  setInterval(() => {
    void scanSpvVirtualDesk(true).catch(() => {});
  }, COLLECT_INTERVAL_MS);
}

export async function bookSpvSelections(params: {
  legs?: SpvBookRequestLeg[];
  targetOdds?: number;
}): Promise<SpvBookResponse> {
  const desk = await scanSpvVirtualDesk(false);
  let selections: Array<{ eventId: string; marketId: string; outcomeId: string; specifier: string }> = [];
  let legMeta: Array<{ eventId: string; fixture: string; regionName: string; market: string; selection: string; odds: number; winPct: number; lossPct: number }> = [];
  const unmatched: Array<{ eventId: string; reason: string }> = [];

  if (Array.isArray(params.legs) && params.legs.length > 0) {
    const byId = new Map(desk.upcomingMatches.map((m) => [m.id, m]));
    for (const reqLeg of params.legs.slice(0, 15)) {
      const m = byId.get(reqLeg.eventId);
      if (!m) { unmatched.push({ eventId: reqLeg.eventId, reason: "Match started or expired." }); continue; }
      const pm = m.poissonModel;
      let marketId = reqLeg.marketId || "";
      let outcomeId = reqLeg.outcomeId || "";
      let specifier = reqLeg.specifier || "";
      let odds = 1.9;
      let winPct = 50;

      if (!marketId || !outcomeId) {
        const mkt = reqLeg.market.toLowerCase();
        const sel = reqLeg.selection.toLowerCase();
        if (mkt.includes("1x2")) {
          marketId = "1";
          outcomeId = sel.includes("away") || sel === "2" ? "3" : sel.includes("draw") || sel === "x" ? "2" : "1";
        } else if (mkt.includes("double")) {
          marketId = "10";
          outcomeId = sel === "12" ? "10" : sel === "x2" ? "11" : "9";
        } else if (mkt.includes("gg") || mkt.includes("btts")) {
          marketId = "29";
          outcomeId = sel.includes("ng") || sel.includes("no") ? "76" : "74";
        } else {
          const line = reqLeg.selection.match(/([0-9]+\.[0-9]+)/)?.[1] ?? "2.5";
          marketId = "18";
          specifier = `total=${line}`;
          outcomeId = sel.includes("under") ? "13" : "12";
        }
      }

      // Always resolve live odds and calibrated Win % from the matched fixture
      if (marketId === "1") {
        odds = outcomeId === "1" ? m.odds1X2?.home ?? 2 : outcomeId === "2" ? m.odds1X2?.draw ?? 3.2 : m.odds1X2?.away ?? 2.8;
        winPct = outcomeId === "1" ? pm?.p1 ?? 45 : outcomeId === "2" ? pm?.pX ?? 28 : pm?.p2 ?? 27;
      } else if (marketId === "10") {
        odds = outcomeId === "9" ? m.doubleChance?.dc1X ?? 1.4 : outcomeId === "10" ? m.doubleChance?.dc12 ?? 1.3 : m.doubleChance?.dcX2 ?? 1.6;
        winPct = outcomeId === "9" ? pm?.p1X ?? 68 : outcomeId === "10" ? pm?.p12 ?? 72 : pm?.pX2 ?? 60;
      } else if (marketId === "29") {
        odds = outcomeId === "74" ? m.btts?.yes ?? 1.8 : m.btts?.no ?? 1.95;
        winPct = outcomeId === "74" ? pm?.pBttsYes ?? 52 : pm?.pBttsNo ?? 48;
      } else if (marketId === "18") {
        const line = specifier.match(/total=([0-9.]+)/)?.[1] ?? reqLeg.selection.match(/([0-9]+\.[0-9]+)/)?.[1] ?? "2.5";
        const tot = m.totals.find((t) => t.line === line);
        const isUnder = outcomeId === "13";
        odds = isUnder ? tot?.under ?? 1.9 : tot?.over ?? 1.9;
        winPct = line === "2.5"
          ? (isUnder ? pm?.pUnder25 ?? 50 : pm?.pOver25 ?? 50)
          : (isUnder
              ? (tot ? Number((100 - tot.overProbPct).toFixed(1)) : 50)
              : (tot?.overProbPct ?? 50));
      }

      selections.push({ eventId: m.id, marketId, outcomeId, specifier });
      legMeta.push({
        eventId: m.id,
        fixture: m.fixture,
        regionName: m.regionName,
        market: reqLeg.market,
        selection: reqLeg.selection,
        odds,
        winPct,
        lossPct: Number((100 - winPct).toFixed(1)),
      });
    }
  } else {
    const combo = buildSmart5OddsTicket(desk.upcomingMatches, params.targetOdds ?? 5.0);
    if (!combo) throw new Error("Not enough upcoming vFootball matches to build a ~5.00x ticket.");
    selections = combo.legs.map((l) => ({
      eventId: l.eventId,
      marketId: l.marketId,
      outcomeId: l.outcomeId,
      specifier: l.specifier,
    }));
    legMeta = combo.legs.map((l) => ({
      eventId: l.eventId,
      fixture: `${l.homeTeam} vs ${l.awayTeam}`,
      regionName: l.regionName,
      market: l.market,
      selection: l.selection,
      odds: l.odds,
      winPct: l.winPct,
      lossPct: l.lossPct,
    }));
  }

  if (selections.length === 0) {
    throw new Error("No valid upcoming vFootball selections available to book.");
  }

  const res = await fetch(`${SPORTY_BASE}/orders/share`, {
    method: "POST",
    headers: SPORTY_HEADERS,
    body: JSON.stringify({ selections }),
    signal: AbortSignal.timeout(12_000),
  });
  const json = (await res.json().catch(() => null)) as any;
  const shareCode = json?.data?.shareCode || "";
  if (!shareCode) {
    throw new Error(json?.message || "SportyBet share service did not return a code.");
  }
  const shareUrl = String(
    json?.data?.shareURL || `https://www.sportybet.com/ng/?shareCode=${shareCode}`,
  ).replace(/^http:\/\//i, "https://");

  const totalOdds = Number(legMeta.reduce((a, l) => a * l.odds, 1).toFixed(2));
  const jp = legMeta.reduce((a, l) => a * (l.winPct / 100), 1);
  const winPct = Number((jp * 100).toFixed(1));

  return {
    ok: true,
    shareCode,
    shareUrl,
    bookedAt: new Date().toISOString(),
    totalOdds,
    fairOdds: Number((1 / Math.max(0.001, jp)).toFixed(2)),
    combinedWinPct: winPct,
    combinedLossPct: Number((100 - winPct).toFixed(1)),
    legs: legMeta,
    unmatched,
  };
}
