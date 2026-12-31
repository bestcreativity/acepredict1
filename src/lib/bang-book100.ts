import type { BangBookSelectionInput } from "./bang-api";
import type {
  FullOddsTwinPick,
  HtFtCode,
  PreMatchPatternId,
  VirtualPoissonModel,
  VirtualRngBrain,
  VirtualUpcomingMatch,
} from "./virtual-api";
import {
  evaluateRoundQuality,
  type RoundQualityAssessment,
} from "./book-engine-audit.ts";

export type BookCalMarketKey =
  | "home"
  | "draw"
  | "away"
  | "dc1X"
  | "dc12"
  | "dcX2"
  | "bttsYes"
  | "bttsNo"
  | "over15"
  | "under15"
  | "over25"
  | "under25"
  | "over35"
  | "under35"
  | "htFt"
  | "extra";

export type BookCalOddsBucket =
  | "<1.35"
  | "1.35-1.70"
  | "1.70-2.20"
  | "2.20-3.50"
  | "3.50+";

export interface BookCalibrationStat {
  n: number;
  actualPct: number;
  impliedPct: number;
  residual: number;
}

export interface BookCalibrationProfile {
  sampleMatches: number;
  byMarket: Partial<Record<BookCalMarketKey, BookCalibrationStat>>;
  byLeague: Record<string, BookCalibrationStat>;
  byLeagueMarket: Record<string, BookCalibrationStat>;
  byOddsBucket: Partial<Record<BookCalOddsBucket, BookCalibrationStat>>;
  byOddsBandMarket?: Record<string, BookCalibrationStat>;
  byExtraGroup: Record<string, BookCalibrationStat>;
  recentWindow?: {
    n: number;
    drawPct: number;
    o25Pct: number;
    ggPct: number;
    homePct: number;
  };
}

export interface BookPlanContext {
  provider?: "pawa" | "bang";
  calibration?: BookCalibrationProfile;
  rngBrain?: VirtualRngBrain;
  learnedPenaltyMap?: Record<string, number>;
}

export type BookStrategyId =
  | "sniper"
  | "edge_band"
  | "twin_regime"
  | "micro_anchor"
  | "value_combo";

export const BOOK_STRATEGY_IDS: BookStrategyId[] = [
  "sniper",
  "edge_band",
  "twin_regime",
  "micro_anchor",
  "value_combo",
];

export const BOOK_STRATEGY_LABELS: Record<BookStrategyId, string> = {
  sniper: "Sniper",
  edge_band: "Edge Band",
  twin_regime: "Twin Regime",
  micro_anchor: "Micro Anchor",
  value_combo: "Value Combo",
};

interface Book100Candidate {
  leg: BangBookSelectionInput;
  odds: number;
  prob: number;
  edge: number;
  obj: number;
  calResidual: number;
  twinBoost: number;
  marketKey: BookCalMarketKey;
  isTrap: boolean;
  isMicroAnchor?: boolean;
}

export type Book100Mode = "low" | "big";
export type BookOddsTarget = 1.5 | 2 | 5 | 10 | 20 | 50 | 100;
export const BOOK_ODDS_TARGETS: BookOddsTarget[] = [1.5, 2, 5, 10, 20, 50, 100];

export function formatBookTargetLabel(target: BookOddsTarget | number): string {
  return target === 1.5 ? "1.50" : String(target);
}

export function getBookTargetSolveOdds(target: BookOddsTarget): number {
  if (target === 1.5) return 1.51;
  if (target === 2) return 2.02;
  return Math.round(target * 1.02 * 100) / 100;
}

export interface Book100WavePlan {
  roundId: string;
  roundName: string;
  startTimeIso: string;
  mode: Book100Mode;
  legs: BangBookSelectionInput[];
  totalOdds: number;
  winProbPct: number;
  maxTierOdd: number;
  objectiveScore: number;
  strategy?: BookStrategyId;
  roundQuality?: RoundQualityAssessment;
}

export interface Book100RoundLegResult {
  matchId: string;
  marketId: string;
  outcomeId: string;
  specifiers?: string;
  label: string;
  fixture: string;
  leagueName: string;
  odds: number;
  status: "hit" | "miss" | "pending";
  htHome?: number;
  htAway?: number;
  ftHome?: number;
  ftAway?: number;
  actualDetail?: string;
}

export interface Book100RoundHistoryItem {
  roundId: string;
  roundName: string;
  startTimeIso: string;
  mode: Book100Mode;
  targetOdds?: BookOddsTarget;
  variant?: "over35";
  totalOdds: number;
  winProbPct: number;
  wasBooked: boolean;
  bookingCode?: string | null;
  shareUrl?: string | null;
  source: "live" | "booked" | "archived" | "model";
  status: "won" | "lost" | "pending";
  settledLegsCount: number;
  hitsCount: number;
  missesCount: number;
  totalLegsCount: number;
  legs: Book100RoundLegResult[];
}

export interface ArchivedSettledMatchInput {
  eventId: string;
  leagueId: string;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  estimateStartTime: number;
  capturedAtIso: string;
  poissonModel?: VirtualPoissonModel;
  preMatchTraits?: VirtualUpcomingMatch["preMatchTraits"];
  fullOddsBest100?: FullOddsTwinPick | null;
  tttPicks?: VirtualUpcomingMatch["tttPicks"];
  preOdds1X2?: { home: number; draw: number; away: number } | null;
  preOddsDc?: { dc1X: number; dcX2: number; dc12: number } | null;
  preOddsO15?: { over: number; under: number } | null;
  preOddsOu25?: { over: number; under: number } | null;
  preOddsO35?: { over: number; under: number } | null;
  preOddsBtts?: { yes: number; no: number } | null;
  preOddsHtFt?: Partial<Record<HtFtCode, number>> | null;
}

export interface SettledCalibrationMatchInput {
  leagueName: string;
  ftHome: number;
  ftAway: number;
  htHome?: number;
  htAway?: number;
  estimateStartTime?: number;
  capturedAtIso?: string;
  preOdds1X2?: { home: number; draw: number; away: number } | null;
  preOddsDc?: { dc1X: number; dcX2: number; dc12: number } | null;
  preOddsO15?: { over: number; under: number } | null;
  preOddsOu25?: { over: number; under: number } | null;
  preOddsO25?: { over: number; under: number } | null;
  preOddsO35?: { over: number; under: number } | null;
  preOddsBtts?: { yes: number; no: number } | null;
  preOddsHtFt?: Partial<Record<HtFtCode, number>> | null;
}

export interface SettledExtraCalibrationLegInput {
  marketId: string;
  outcomeId: string;
  odds: number;
  won: boolean;
}

const HTFT_OUTCOME_ID_BY_CODE: Record<HtFtCode, string> = {
  "1/1": "418",
  "1/X": "420",
  "1/2": "422",
  "X/1": "424",
  "X/X": "426",
  "X/2": "428",
  "2/1": "430",
  "2/X": "432",
  "2/2": "434",
};

const HTFT_CODE_BY_OUTCOME_ID: Record<string, HtFtCode> = {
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

const MIN_ODDS_FLOOR = 100.0;
const TARGET_ODDS_BUFFER = 104.0;
const MAX_LEGS_PER_SLIP = 20;

// Empirical fallback residuals calibrated across 2,690 settled Bangbet matches
const PRIOR_MARKET_RESIDUALS: Partial<Record<BookCalMarketKey, number>> = {
  home: -0.01,
  bttsYes: -0.04,
  over15: -0.045,
  away: -0.01,
  dc12: -0.012,
  dc1X: -0.075,
  dcX2: -0.085,
  draw: -0.05,
  over25: -0.03,
  over35: -0.035,
  bttsNo: -0.025,
  under15: -0.05,
  under25: -0.055,
  under35: -0.022,
};

const TRAP_MARKET_KEYS = new Set<BookCalMarketKey>([
  "under25",
]);

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getOddsBucket(odds: number): BookCalOddsBucket {
  if (odds < 1.35) return "<1.35";
  if (odds < 1.7) return "1.35-1.70";
  if (odds < 2.2) return "1.70-2.20";
  if (odds < 3.5) return "2.20-3.50";
  return "3.50+";
}

function getMarketOddsBandKey(mkt: BookCalMarketKey, odds: number): string {
  if (mkt === "over15") {
    if (odds < 1.16) return `${mkt}:<1.16`;
    if (odds < 1.26) return `${mkt}:1.16-1.26`;
    if (odds < 1.36) return `${mkt}:1.26-1.36`;
    return `${mkt}:1.36+`;
  }
  if (mkt === "under15") {
    if (odds < 4.5) return `${mkt}:<4.50`;
    return `${mkt}:4.50+`;
  }
  if (mkt === "home") {
    if (odds < 1.25) return `${mkt}:<1.25`;
    if (odds < 1.6) return `${mkt}:1.25-1.60`;
    if (odds < 1.8) return `${mkt}:1.60-1.80`;
    if (odds < 2.0) return `${mkt}:1.80-2.00`;
    if (odds <= 2.45) return `${mkt}:2.00-2.45`;
    if (odds < 3.0) return `${mkt}:2.45-3.00`;
    return `${mkt}:3.00+`;
  }
  if (mkt === "away") {
    if (odds < 1.5) return `${mkt}:<1.50`;
    if (odds < 2.2) return `${mkt}:1.50-2.20`;
    if (odds < 2.6) return `${mkt}:2.20-2.60`;
    if (odds < 3.0) return `${mkt}:2.60-3.00`;
    if (odds <= 3.8) return `${mkt}:3.00-3.80`;
    return `${mkt}:3.80+`;
  }
  if (mkt === "dc12") {
    if (odds < 1.18) return `${mkt}:<1.18`;
    if (odds < 1.24) return `${mkt}:1.18-1.24`;
    if (odds < 1.3) return `${mkt}:1.24-1.30`;
    return `${mkt}:1.30+`;
  }
  if (mkt === "dc1X" || mkt === "dcX2") {
    if (odds < 1.15) return `${mkt}:<1.15`;
    if (odds <= 1.55) return `${mkt}:1.15-1.55`;
    return `${mkt}:1.55+`;
  }
  if (mkt === "over25") {
    if (odds < 1.68) return `${mkt}:<1.68`;
    if (odds < 1.9) return `${mkt}:1.68-1.90`;
    if (odds < 2.15) return `${mkt}:1.90-2.15`;
    if (odds < 3.0) return `${mkt}:2.15-3.00`;
    return `${mkt}:3.00+`;
  }
  if (mkt === "over35") {
    if (odds < 2.0) return `${mkt}:<2.00`;
    if (odds <= 2.45) return `${mkt}:2.00-2.45`;
    if (odds < 4.5) return `${mkt}:2.45-4.50`;
    return `${mkt}:4.50+`;
  }
  if (mkt === "under35") {
    if (odds < 1.22) return `${mkt}:<1.22`;
    if (odds < 1.35) return `${mkt}:1.22-1.35`;
    if (odds < 1.5) return `${mkt}:1.35-1.50`;
    return `${mkt}:1.50+`;
  }
  if (mkt === "bttsYes") {
    if (odds < 1.6) return `${mkt}:<1.60`;
    if (odds < 2.05) return `${mkt}:1.60-2.05`;
    return `${mkt}:2.05+`;
  }
  if (mkt === "bttsNo") {
    if (odds < 1.65) return `${mkt}:<1.65`;
    if (odds < 2.1) return `${mkt}:1.65-2.10`;
    return `${mkt}:2.10+`;
  }
  return `${mkt}:${getOddsBucket(odds)}`;
}

export function buildBookCalibrationProfile(
  settledMatches: SettledCalibrationMatchInput[],
  extraLegs?: SettledExtraCalibrationLegInput[],
): BookCalibrationProfile {
  // Ensure newest-first order when timestamps exist so recency weights apply accurately
  const ordered = [...settledMatches].sort((a, b) => {
    const ta = a.estimateStartTime || (a.capturedAtIso ? Date.parse(a.capturedAtIso) : 0) || 0;
    const tb = b.estimateStartTime || (b.capturedAtIso ? Date.parse(b.capturedAtIso) : 0) || 0;
    return tb - ta;
  });
  const sample = ordered.slice(0, 2400);
  type Acc = { rawN: number; wN: number; wHits: number; wImpSum: number };
  const marketAcc = new Map<BookCalMarketKey, Acc>();
  const leagueAcc = new Map<string, Acc>();
  const leagueMarketAcc = new Map<string, Acc>();
  const bucketAcc = new Map<BookCalOddsBucket, Acc>();
  const bandMarketAcc = new Map<string, Acc>();
  const extraAcc = new Map<string, Acc>();

  const addAcc = (mp: Map<string, Acc>, key: string, w: number, hVal: number, fairImp: number) => {
    const a = mp.get(key) ?? { rawN: 0, wN: 0, wHits: 0, wImpSum: 0 };
    a.rawN += 1;
    a.wN += w;
    a.wHits += w * hVal;
    a.wImpSum += w * fairImp;
    mp.set(key, a);
  };

  const record = (
    mkt: BookCalMarketKey,
    leagueName: string,
    odds: number,
    fairImp: number,
    hit: boolean,
    w: number,
  ) => {
    if (!Number.isFinite(odds) || odds <= 1.02 || !Number.isFinite(fairImp) || fairImp <= 0) {
      return;
    }
    const hVal = hit ? 1 : 0;

    const ma = marketAcc.get(mkt) ?? { rawN: 0, wN: 0, wHits: 0, wImpSum: 0 };
    ma.rawN += 1;
    ma.wN += w;
    ma.wHits += w * hVal;
    ma.wImpSum += w * fairImp;
    marketAcc.set(mkt, ma);

    const lgKey = (leagueName || "V-Football").trim();
    addAcc(leagueAcc, lgKey, w, hVal, fairImp);
    addAcc(leagueMarketAcc, `${lgKey}|${mkt}`, w, hVal, fairImp);
    addAcc(bandMarketAcc, getMarketOddsBandKey(mkt, odds), w, hVal, fairImp);

    const bk = getOddsBucket(odds);
    const ba = bucketAcc.get(bk) ?? { rawN: 0, wN: 0, wHits: 0, wImpSum: 0 };
    ba.rawN += 1;
    ba.wN += w;
    ba.wHits += w * hVal;
    ba.wImpSum += w * fairImp;
    bucketAcc.set(bk, ba);
  };

  let win20N = 0;
  let win20Draw = 0;
  let win20O25 = 0;
  let win20Gg = 0;
  let win20Home = 0;

  for (let i = 0; i < sample.length; i += 1) {
    const m = sample[i];
    const ftH = m.ftHome;
    const ftA = m.ftAway;
    if (!Number.isFinite(ftH) || !Number.isFinite(ftA)) continue;
    // Recency weighting: newest 400 = 1.0, next 600 = 0.72, older = 0.45
    const w = i < 400 ? 1.0 : i < 1000 ? 0.72 : 0.45;
    const tot = ftH + ftA;
    const lg = m.leagueName;

    if (win20N < 20) {
      win20N += 1;
      if (ftH === ftA) win20Draw += 1;
      if (tot >= 3) win20O25 += 1;
      if (ftH > 0 && ftA > 0) win20Gg += 1;
      if (ftH > ftA) win20Home += 1;
    }

    if (m.preOdds1X2) {
      const { home, draw, away } = m.preOdds1X2;
      if (home > 1.02 && draw > 1.02 && away > 1.02) {
        const s = 1 / home + 1 / draw + 1 / away;
        record("home", lg, home, 1 / home / s, ftH > ftA, w);
        record("draw", lg, draw, 1 / draw / s, ftH === ftA, w);
        record("away", lg, away, 1 / away / s, ftA > ftH, w);
      }
    }

    if (m.preOddsDc) {
      const { dc1X, dc12, dcX2 } = m.preOddsDc;
      if (dc1X > 1.02 && dc12 > 1.02 && dcX2 > 1.02) {
        const dcOverround = (1 / dc1X + 1 / dc12 + 1 / dcX2) / 2;
        const scale = dcOverround > 0.9 ? dcOverround : 1.075;
        record("dc1X", lg, dc1X, clamp(1 / (dc1X * scale), 0.05, 0.95), ftH >= ftA, w);
        record("dc12", lg, dc12, clamp(1 / (dc12 * scale), 0.05, 0.95), ftH !== ftA, w);
        record("dcX2", lg, dcX2, clamp(1 / (dcX2 * scale), 0.05, 0.95), ftA >= ftH, w);
      }
    }

    if (m.preOddsBtts && m.preOddsBtts.yes > 1.02 && m.preOddsBtts.no > 1.02) {
      const s = 1 / m.preOddsBtts.yes + 1 / m.preOddsBtts.no;
      const gg = ftH > 0 && ftA > 0;
      record("bttsYes", lg, m.preOddsBtts.yes, 1 / m.preOddsBtts.yes / s, gg, w);
      record("bttsNo", lg, m.preOddsBtts.no, 1 / m.preOddsBtts.no / s, !gg, w);
    }

    if (m.preOddsO15 && m.preOddsO15.over > 1.02 && m.preOddsO15.under > 1.02) {
      const s = 1 / m.preOddsO15.over + 1 / m.preOddsO15.under;
      record("over15", lg, m.preOddsO15.over, 1 / m.preOddsO15.over / s, tot >= 2, w);
      record("under15", lg, m.preOddsO15.under, 1 / m.preOddsO15.under / s, tot <= 1, w);
    }

    const o25 = m.preOddsOu25 ?? m.preOddsO25;
    if (o25 && o25.over > 1.02 && o25.under > 1.02) {
      const s = 1 / o25.over + 1 / o25.under;
      record("over25", lg, o25.over, 1 / o25.over / s, tot >= 3, w);
      record("under25", lg, o25.under, 1 / o25.under / s, tot <= 2, w);
    }

    if (m.preOddsO35 && m.preOddsO35.over > 1.02 && m.preOddsO35.under > 1.02) {
      const s = 1 / m.preOddsO35.over + 1 / m.preOddsO35.under;
      record("over35", lg, m.preOddsO35.over, 1 / m.preOddsO35.over / s, tot >= 4, w);
      record("under35", lg, m.preOddsO35.under, 1 / m.preOddsO35.under / s, tot <= 3, w);
    }

    if (
      m.preOddsHtFt &&
      typeof m.htHome === "number" &&
      typeof m.htAway === "number"
    ) {
      const htRes = m.htHome > m.htAway ? "1" : m.htHome === m.htAway ? "X" : "2";
      const ftRes = ftH > ftA ? "1" : ftH === ftA ? "X" : "2";
      const actualCode = `${htRes}/${ftRes}` as HtFtCode;
      for (const [code, oid] of Object.entries(HTFT_OUTCOME_ID_BY_CODE) as Array<[HtFtCode, string]>) {
        const odd = m.preOddsHtFt[code];
        if (typeof odd === "number" && Number.isFinite(odd) && odd > 1.05 && odd <= 45) {
          addAcc(extraAcc, `47:${oid}`, w, actualCode === code ? 1 : 0, clamp(1 / (odd * 1.09), 0.015, 0.85));
        }
      }
    }
  }

  for (const leg of extraLegs ?? []) {
    if (!Number.isFinite(leg.odds) || leg.odds <= 1.02) continue;
    const key = `${leg.marketId}:${leg.outcomeId}`;
    // Compare directly against Bangbet extra-market de-vigged baseline (~7% vig)
    const fairImp = clamp(1 / (leg.odds * 1.07), 0.02, 0.92);
    addAcc(extraAcc, key, 1.0, leg.won ? 1 : 0, fairImp);
  }

  const toStat = (acc: Acc, priorK: number, priorVal = 0): BookCalibrationStat => {
    const den = acc.wN > 0 ? acc.wN : 1;
    const actual = acc.wN > 0 ? acc.wHits / den : 0;
    const imp = acc.wN > 0 ? acc.wImpSum / den : 0;
    const rawDiff = actual - imp;
    const weight = acc.wN / (acc.wN + priorK);
    const shrunk = rawDiff * weight + priorVal * (1 - weight);
    return {
      n: acc.rawN,
      actualPct: Math.round(actual * 1000) / 10,
      impliedPct: Math.round(imp * 1000) / 10,
      residual: Math.round(clamp(shrunk, -0.14, 0.12) * 10000) / 10000,
    };
  };

  const byMarket: Partial<Record<BookCalMarketKey, BookCalibrationStat>> = {};
  for (const [k, acc] of marketAcc.entries()) {
    byMarket[k] = toStat(acc, 30, PRIOR_MARKET_RESIDUALS[k] ?? 0);
  }

  const byLeague: Record<string, BookCalibrationStat> = {};
  for (const [k, acc] of leagueAcc.entries()) {
    byLeague[k] = toStat(acc, 65, 0);
  }

  const byLeagueMarket: Record<string, BookCalibrationStat> = {};
  for (const [k, acc] of leagueMarketAcc.entries()) {
    const mkt = k.split("|")[1] as BookCalMarketKey;
    const baseMarketRes = byMarket[mkt]?.residual ?? PRIOR_MARKET_RESIDUALS[mkt] ?? 0;
    byLeagueMarket[k] = toStat(acc, 42, baseMarketRes);
  }

  const byOddsBandMarket: Record<string, BookCalibrationStat> = {};
  for (const [k, acc] of bandMarketAcc.entries()) {
    const mkt = k.split(":")[0] as BookCalMarketKey;
    const baseMarketRes = byMarket[mkt]?.residual ?? PRIOR_MARKET_RESIDUALS[mkt] ?? 0;
    byOddsBandMarket[k] = toStat(acc, 45, baseMarketRes);
  }

  const byOddsBucket: Partial<Record<BookCalOddsBucket, BookCalibrationStat>> = {};
  for (const [k, acc] of bucketAcc.entries()) {
    byOddsBucket[k] = toStat(acc, 75, 0);
  }

  const byExtraGroup: Record<string, BookCalibrationStat> = {};
  for (const [k, acc] of extraAcc.entries()) {
    byExtraGroup[k] = toStat(acc, 40, -0.018);
  }

  return {
    sampleMatches: sample.length,
    byMarket,
    byLeague,
    byLeagueMarket,
    byOddsBucket,
    byOddsBandMarket,
    byExtraGroup,
    recentWindow:
      win20N >= 10
        ? {
            n: win20N,
            drawPct: Math.round((win20Draw / win20N) * 1000) / 10,
            o25Pct: Math.round((win20O25 / win20N) * 1000) / 10,
            ggPct: Math.round((win20Gg / win20N) * 1000) / 10,
            homePct: Math.round((win20Home / win20N) * 1000) / 10,
          }
        : undefined,
  };
}

function isHalfLine(line: string | undefined): boolean {
  if (!line) return true;
  const n = Number(line);
  if (!Number.isFinite(n)) return false;
  const twice = Math.round(Math.abs(n) * 2);
  return Math.abs(Math.abs(n) * 2 - twice) < 0.01 && twice % 2 === 1;
}

function parseStartMs(m: VirtualUpcomingMatch): number {
  const iso = m.matchStartIso || m.roundStartIso;
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

function collectTwinSignals(m: VirtualUpcomingMatch): FullOddsTwinPick[] {
  const picks: FullOddsTwinPick[] = [];
  if (m.fullOddsBest100) picks.push(m.fullOddsBest100);
  if (m.tttPicks) {
    for (const p of Object.values(m.tttPicks)) {
      if (p) picks.push(p);
    }
  }
  return picks;
}

function mapPatternToMarketKey(
  pid: PreMatchPatternId,
  pm: VirtualPoissonModel,
): BookCalMarketKey | null {
  switch (pid) {
    case "1x2":
      return pm.p1 >= pm.p2 ? "home" : "away";
    case "dc12":
      return "dc12";
    case "btts":
      return "bttsYes";
    case "ng":
      return "bttsNo";
    case "over15":
      return "over15";
    case "under15":
      return "under15";
    case "over25":
      return "over25";
    case "under25":
      return "under25";
    case "over35":
      return "over35";
    case "under35":
      return "under35";
    case "draw":
      return "draw";
    default:
      return null;
  }
}

const OPPOSITE_MARKET_MAP: Partial<Record<BookCalMarketKey, BookCalMarketKey[]>> = {
  home: ["away", "dcX2"],
  away: ["home", "dc1X"],
  draw: ["dc12"],
  dc12: ["draw"],
  dc1X: ["away"],
  dcX2: ["home"],
  bttsYes: ["bttsNo"],
  bttsNo: ["bttsYes"],
  over15: ["under15"],
  under15: ["over15"],
  over25: ["under25"],
  under25: ["over25"],
  over35: ["under35"],
  under35: ["over35"],
};

function computeTwinMatchScore(
  marketKey: BookCalMarketKey,
  htFtCode: HtFtCode | undefined,
  twins: FullOddsTwinPick[],
  pm: VirtualPoissonModel,
): { probBoost: number; objBoost: number; netSupport: number } {
  if (twins.length === 0) return { probBoost: 0, objBoost: 0, netSupport: 0 };

  let confirmScore = 0;
  let conflictScore = 0;
  const opps = OPPOSITE_MARKET_MAP[marketKey] ?? [];

  for (const t of twins) {
    if (!t || t.twinCount < 4) continue;
    const sampleScale = Math.min(1, t.twinCount / 16);
    const edge = typeof t.edgePct === "number" ? t.edgePct : 0;
    const edgeScale = clamp(0.6 + edge * 0.06, 0.25, 1.4);

    if (htFtCode) {
      const targetHtPid = `htft${htFtCode.replace("/", "").toLowerCase()}` as PreMatchPatternId;
      if (t.marketId === targetHtPid && edge >= -1) {
        confirmScore += sampleScale * edgeScale;
      }
      continue;
    }

    const mapped = mapPatternToMarketKey(t.marketId, pm);
    if (!mapped) continue;

    if (mapped === marketKey && edge >= -1.5) {
      confirmScore += sampleScale * edgeScale;
    } else if (opps.includes(mapped) && edge >= 1.5) {
      conflictScore += sampleScale * clamp(edge * 0.08, 0.4, 1.2);
    }
  }

  const net = confirmScore - conflictScore * 0.75;
  const probBoost = clamp(net * 0.011, -0.025, 0.042);
  const objBoost = clamp(net * 0.026, -0.055, 0.095);
  return { probBoost, objBoost, netSupport: net };
}

function computeRngBrainAdjust(
  marketKey: BookCalMarketKey,
  m: VirtualUpcomingMatch,
  rngBrain: VirtualRngBrain | undefined,
  cal: BookCalibrationProfile | undefined,
): { probAdj: number; objAdj: number } {
  let probAdj = 0;
  let objAdj = 0;

  if (rngBrain?.deepForensics) {
    const drawGap = rngBrain.deepForensics.liveCalibration?.drawGapPct ?? 0;
    if (Math.abs(drawGap) >= 0.8) {
      const dg = clamp(drawGap / 100, -0.05, 0.05);
      if (marketKey === "draw") {
        probAdj += dg * 0.45;
        objAdj += dg * 0.8;
      } else if (marketKey === "dc1X" || marketKey === "dcX2") {
        probAdj += dg * 0.25;
      } else if (marketKey === "dc12") {
        probAdj -= dg * 0.45;
        objAdj -= dg * 0.7;
      } else if (marketKey === "home" || marketKey === "away") {
        probAdj -= Math.max(0, dg) * 0.22;
      }
    }

    const lp = rngBrain.deepForensics.leagueProfiles?.find(
      (x) => x.leagueName.toLowerCase() === (m.leagueName || "").toLowerCase(),
    );
    if (lp && lp.matches >= 25) {
      const sampleW = Math.min(1, lp.matches / 120);
      const o25Dev = clamp((lp.o25Pct - 50) / 100, -0.08, 0.08) * sampleW;
      const ggDev = clamp((lp.ggPct - 49) / 100, -0.08, 0.08) * sampleW;
      const drDev = clamp((lp.drawPct - 26.5) / 100, -0.06, 0.06) * sampleW;

      if (marketKey === "over15" || marketKey === "over25" || marketKey === "over35") {
        probAdj += o25Dev * 0.35;
        objAdj += o25Dev * 0.6;
      } else if (marketKey === "under15" || marketKey === "under25" || marketKey === "under35") {
        probAdj -= o25Dev * 0.35;
      }

      if (marketKey === "bttsYes") {
        probAdj += ggDev * 0.4;
        objAdj += ggDev * 0.7;
      } else if (marketKey === "bttsNo") {
        probAdj -= ggDev * 0.35;
      }

      if (marketKey === "dc12") {
        probAdj -= drDev * 0.35;
        objAdj -= drDev * 0.6;
      } else if (marketKey === "dc1X" || marketKey === "dcX2" || marketKey === "draw") {
        probAdj += drDev * 0.28;
      }
    }
  }

  // Empirical cross-wave draw mean-reversion from newest 20 settled matches
  if (cal?.recentWindow && cal.recentWindow.n >= 15) {
    const rw = cal.recentWindow;
    if (rw.drawPct >= 30) {
      if (marketKey === "dc12") {
        probAdj += 0.018;
        objAdj += 0.032;
      } else if (marketKey === "draw") {
        probAdj -= 0.018;
        objAdj -= 0.035;
      }
    } else if (rw.drawPct <= 14) {
      if (marketKey === "dc12") {
        probAdj -= 0.01;
        objAdj -= 0.015;
      } else if (marketKey === "draw") {
        probAdj += 0.01;
      }
    }
  }

  // Use H2H and preMatchTraits already computed per match
  const tr = m.preMatchTraits;
  if (tr) {
    if (tr.h2hAvgGoals !== null && tr.h2hSample >= 2) {
      if (tr.h2hAvgGoals >= 3.15 && (marketKey === "over15" || marketKey === "over25" || marketKey === "bttsYes")) {
        probAdj += 0.014;
        objAdj += 0.025;
      } else if (tr.h2hAvgGoals <= 1.85 && (marketKey === "over25" || marketKey === "over35" || marketKey === "bttsYes")) {
        probAdj -= 0.014;
        objAdj -= 0.025;
      }
    }
    if (tr.combDefLeak >= 3.1 && (marketKey === "bttsYes" || marketKey === "over15" || marketKey === "over25")) {
      probAdj += 0.01;
      objAdj += 0.02;
    }
  }

  return {
    probAdj: clamp(probAdj, -0.045, 0.045),
    objAdj: clamp(objAdj, -0.075, 0.075),
  };
}

function inferExtraMarketKey(groupId: string, label: string, outcomeId: string): BookCalMarketKey {
  const lbl = label.toLowerCase();
  if (groupId === "win_u15" || lbl.includes("under 1.5") || lbl.includes("u1.5")) return "under15";
  if (groupId === "win_u25" || lbl.includes("under 2.5") || lbl.includes("u2.5")) return "under25";
  if (lbl.includes("under 3.5") || lbl.includes("u3.5")) return "under35";
  if (groupId === "ht_ou" && (outcomeId === "13" || lbl.includes("under"))) return "under15";
  if (groupId === "combo_1x2_ou" && lbl.includes("under")) return "under25";
  if (groupId === "win_o15" || lbl.includes("over 1.5")) return "over15";
  if (groupId === "win_o25" || lbl.includes("over 2.5")) return "over25";
  if (groupId === "team_to_score" && outcomeId === "792") return "bttsYes";
  if (groupId === "team_to_score" && outcomeId === "784") return "under15";
  if (groupId === "ht_dc") {
    if (outcomeId === "10") return "dc12";
    if (outcomeId === "9") return "dc1X";
    if (outcomeId === "11") return "dcX2";
  }
  return "extra";
}

function extractWaveMatchCandidates(
  m: VirtualUpcomingMatch,
  maxOdd: number,
  mode: Book100Mode = "low",
  ctx?: BookPlanContext,
  allowTrapFallback = false,
): Book100Candidate[] {
  const pm = m.poissonModel;
  if (!pm) return [];

  const lg = (m.leagueName || "").toLowerCase();
  const isWn = lg.includes("world") || lg.includes("nation");
  const isAsian = lg.includes("asian");
  const isChamps = lg.includes("champ");
  const isLgMode = lg.includes("league mode");
  const isEuro = lg.includes("euro");
  const isEpl = lg.includes("english");
  const isBundes = lg.includes("bundes");
  const isCup = isWn || isAsian || isEuro;
  const startTimeIso = m.matchStartIso || m.roundStartIso;

  const cal = ctx?.calibration;
  const leagueStat = cal?.byLeague[m.leagueName];
  const leagueRes = leagueStat?.residual ?? 0;
  const twins = collectTwinSignals(m);

  const list: Book100Candidate[] = [];
  const push = (
    marketId: string,
    outcomeId: string,
    specifiers: string,
    label: string,
    odds: number | undefined | null,
    probPct: number | undefined | null,
    marketKey: BookCalMarketKey,
    verifiedBonus = 0,
    htFtCode?: HtFtCode,
    spotProbAdj = 0,
    spotTrap = false,
    isMicroAnchor = false,
  ) => {
    if (
      typeof odds !== "number" ||
      !Number.isFinite(odds) ||
      odds <= 1.06 ||
      odds > maxOdd
    ) {
      return;
    }
    if (typeof probPct !== "number" || !Number.isFinite(probPct) || probPct <= 1.5) {
      return;
    }

    const calMarketStat = cal?.byMarket[marketKey];
    const baseMarketRes =
      calMarketStat && calMarketStat.n >= 10
        ? calMarketStat.residual
        : (PRIOR_MARKET_RESIDUALS[marketKey] ?? 0);

    // Combine exact Bangbet Odds-Band × Market + League × Market + ExtraGroup residuals
    const lmStat = cal?.byLeagueMarket?.[`${m.leagueName}|${marketKey}`];
    const bandStat = cal?.byOddsBandMarket?.[getMarketOddsBandKey(marketKey, odds)];
    const extraStat =
      marketKey === "extra" || marketKey === "htFt"
        ? cal?.byExtraGroup?.[`${marketId}:${outcomeId}`]
        : undefined;

    let marketRes = baseMarketRes;
    if (extraStat && extraStat.n >= 8) {
      marketRes = extraStat.residual;
    } else if (bandStat && bandStat.n >= 20 && lmStat && lmStat.n >= 12) {
      marketRes = bandStat.residual * 0.48 + lmStat.residual * 0.34 + baseMarketRes * 0.18;
    } else if (bandStat && bandStat.n >= 20) {
      marketRes = bandStat.residual * 0.68 + baseMarketRes * 0.32;
    } else if (lmStat && lmStat.n >= 12) {
      marketRes = lmStat.residual * 0.78 + baseMarketRes * 0.22;
    }

    const bucketRes = cal?.byOddsBucket[getOddsBucket(odds)]?.residual ?? 0;

    const isEmpiricallyBadTrap =
      TRAP_MARKET_KEYS.has(marketKey) || marketRes <= -0.068 || spotTrap;
    const isHardVetoExtraMarket =
      marketId === "30" ||
      marketId === "37" ||
      marketId === "20" ||
      marketId === "63" ||
      marketId === "66" ||
      marketId === "23" ||
      marketId === "24" ||
      marketId === "14" || // 3W Hcp (-13.0% edge)
      marketId === "52" || // High Half (-12.1% edge)
      (marketId === "19" && outcomeId === "13") || // Home U1.5 (-12.5% edge)
      (marketId === "19" && outcomeId === "12" && specifiers.includes("total=1.5")); // Home O1.5 (-12.8% edge)

    // Veto true bleeder extra markets in both Low & Big modes (and Exact Goals in Low) unless fallback pool is needed
    if (
      !allowTrapFallback &&
      (isHardVetoExtraMarket ||
        (mode === "low" && (isEmpiricallyBadTrap || marketId === "21")))
    ) {
      return;
    }

    const baseProb = Math.max(0.015, Math.min(0.95, probPct / 100));
    const twinSig = computeTwinMatchScore(marketKey, htFtCode, twins, pm);
    const rngSig = computeRngBrainAdjust(marketKey, m, ctx?.rngBrain, cal);

    const lineMove = m.marketMoves?.[marketKey] ?? 0;
    const steamProbAdj = Math.abs(lineMove) >= 0.015 ? clamp(lineMove * 0.18, -0.022, 0.018) : 0;
    const steamObjAdj = Math.abs(lineMove) >= 0.015 ? clamp(lineMove * 0.45, -0.04, 0.032) : 0;

    const imp = 1 / odds;
    const estFairImp = clamp(imp / 1.065, 0.015, 0.93);
    const anchoredProb = baseProb * 0.78 + estFairImp * 0.22;
    const effectiveLeagueRes = lmStat && lmStat.n >= 12 ? 0 : leagueRes * 0.35;
    let providerLeaguePrior = 0;
    if (!(lmStat && lmStat.n >= 12)) {
      const lgLower = (m.leagueName || "").toLowerCase();
      if (ctx?.provider === "pawa") {
        if (lgLower.includes("spanish") || lgLower.includes("spain")) {
          providerLeaguePrior = 0.028;
        } else if (lgLower.includes("portugu")) {
          providerLeaguePrior = 0.02;
        } else if (lgLower.includes("french") || lgLower.includes("france")) {
          providerLeaguePrior = 0.008;
        } else if (lgLower.includes("italian") || lgLower.includes("italy")) {
          providerLeaguePrior = -0.01;
        } else if (lgLower.includes("german")) {
          providerLeaguePrior = -0.08;
        } else if (lgLower.includes("dutch") || lgLower.includes("netherland")) {
          providerLeaguePrior = -0.032;
        }
      } else if (ctx?.provider === "bang") {
        if (lgLower.includes("english")) {
          providerLeaguePrior = 0.014;
        } else if (lgLower.includes("asian")) {
          providerLeaguePrior = 0.01;
        } else if (lgLower.includes("champions")) {
          providerLeaguePrior = -0.028;
        } else if (lgLower.includes("nations") || lgLower.includes("euro")) {
          providerLeaguePrior = -0.012;
        }
      }
    }
    const calShift = clamp(
      marketRes * 0.92 + effectiveLeagueRes + providerLeaguePrior + bucketRes * 0.45,
      -0.12,
      0.09,
    );
    const pCal = clamp(
      anchoredProb + calShift + spotProbAdj + twinSig.probBoost + rngSig.probAdj + steamProbAdj,
      0.015,
      0.93,
    );
    const boundedEdge = Math.max(-0.06, Math.min(0.06, pCal - imp));

    const trapPenalty = isEmpiricallyBadTrap ? -0.22 : 0;
    const calBonus = marketRes * 1.05 + effectiveLeagueRes * 0.4 + bucketRes * 0.55;
    const longshotDampen =
      mode === "low"
        ? Math.max(0, odds - 2.6) * 0.035
        : Math.max(0, odds - 6.5) * 0.025;
    const legVigCost = mode === "low" ? -0.038 : -0.028;

    // v11 real-data killer shields & swap preferences (grounded in Pawa + Bang live audits)
    let v11Adj = 0;
    const recentDrawPct = cal?.recentWindow?.drawPct ?? 0;
    const drawPrice = m.odds1X2?.draw ?? 0;
    const over15Price = m.totals?.find((t) => t.line === "1.5")?.over ?? 99;

    // Cross-site DC 12 -> Over 1.5 & Home (1) draw-regime guards
    if (marketKey === "dc12" && !isAsian && over15Price <= 1.32 && drawPrice >= 3.25) {
      v11Adj -= 0.015;
    } else if (marketKey === "over15" && odds >= 1.15 && odds <= 1.4) {
      v11Adj += ctx?.provider === "pawa" ? 0.034 : 0.022;
    }
    if (
      marketKey === "home" &&
      odds >= 1.55 &&
      odds <= 2.35 &&
      (recentDrawPct >= 29 || (drawPrice > 1.02 && drawPrice <= 3.15))
    ) {
      v11Adj -= 0.028;
    }

    if (ctx?.provider === "bang") {
      if (marketId === "20") v11Adj -= 0.14;
      if (mode === "big" && marketKey === "away" && odds >= 2.3) v11Adj -= 0.06;
      if (mode === "big" && marketId === "21") v11Adj -= 0.065;
    } else if (ctx?.provider === "pawa") {
      if (marketKey === "bttsYes" && odds >= 1.45) v11Adj -= 0.025;
      if (marketKey === "bttsNo") {
        v11Adj += odds >= 1.68 && odds <= 2.15 ? 0.015 : -0.025;
      }
      if (marketKey === "under25") v11Adj -= 0.045;
      if (marketKey === "under35") v11Adj -= 0.022;
      if (marketKey === "over35") v11Adj -= 0.085; // Over 3.5 bled -28.4% on Pawa
      if (marketKey === "away" && odds >= 1.65) v11Adj -= 0.025;
    }

    const obj =
      Math.log(pCal) +
      boundedEdge * 0.55 +
      verifiedBonus +
      calBonus +
      twinSig.objBoost +
      rngSig.objAdj +
      steamObjAdj +
      trapPenalty +
      v11Adj +
      legVigCost -
      longshotDampen;

    list.push({
      leg: {
        matchId: m.id,
        marketId,
        outcomeId,
        specifiers,
        label,
        fixture: m.fixture,
        leagueName: m.leagueName,
        odds: Math.round(odds * 100) / 100,
        roundId: m.roundId,
        startTimeIso,
      },
      odds,
      prob: pCal,
      edge: pCal - imp,
      obj,
      calResidual: marketRes + leagueRes * 0.35 + bucketRes * 0.35,
      twinBoost: twinSig.objBoost,
      marketKey,
      isTrap: isEmpiricallyBadTrap,
      isMicroAnchor,
    });
  };

  const over25Odd = m.totals?.find((t) => t.line === "2.5")?.over ?? 99;

  if (m.odds1X2) {
    const h = m.odds1X2.home;
    const d = m.odds1X2.draw;
    const a = m.odds1X2.away;

    // 2,690-match + 197-wave ablation truth for 1X2:
    // Winners: H<1.25 (82%), H[2.00-2.45] (51.1%, +9.2% ROI), A<1.50 (76%), A[3.00-3.85] (31.2%, +5.2% ROI), Asian Cup H/A
    // Traps: H[1.40-1.60], H[1.80-1.99], H[2.50-2.99], A[1.50-2.19], A[2.60-2.99]
    const isHomeMidTrap = !isAsian && h >= 1.35 && h < 2.0;
    const isHomeUpperMidTrap = !isAsian && h >= 2.5 && h < 3.0;
    const isHeavyHomeTrap = isHomeMidTrap || isHomeUpperMidTrap;
    const isAwayFavTrap = !isAsian && a >= 1.5 && a <= 2.15;

    let hBonus = 0;
    let hProbAdj = 0;
    let hMicro = false;
    if (h < 1.25) {
      hBonus = 0.036;
      hProbAdj = 0.015;
      hMicro = true;
    } else if (isAsian && h <= 3.6) {
      hBonus = 0.052;
      hProbAdj = 0.025;
    } else if (h >= 2.0 && h <= 2.45) {
      // Verified winner across BOTH sites (+2.9% Bang, +4.1% Pawa)
      hBonus = d >= 3.3 ? 0.095 : 0.075;
      hProbAdj = d >= 3.3 ? 0.04 : 0.03;
    } else if (isHomeMidTrap) {
      // Verified trap across BOTH sites: H[1.35-1.99] (-3.4% to -11.6% edge)
      hBonus = h >= 1.8 ? -0.13 : -0.11;
      hProbAdj = h >= 1.8 ? -0.055 : -0.045;
    } else if (isHomeUpperMidTrap) {
      hBonus = -0.11;
      hProbAdj = -0.045;
    } else if (!isAsian && h < 1.35) {
      hBonus = -0.04;
      hProbAdj = -0.018;
    }

    let aBonus = 0;
    let aProbAdj = 0;
    let aTrap = false;
    let aMicro = false;
    if (a < 1.5) {
      // Away < 1.50 hits 76.0% vs 74.4% implied (+1.6%)
      aBonus = 0.042;
      aProbAdj = 0.018;
      aMicro = true;
    } else if (isAsian && a <= 4.1) {
      aBonus = 0.058;
      aProbAdj = 0.028;
    } else if (isAwayFavTrap) {
      aBonus = -0.105;
      aProbAdj = -0.045;
      aTrap = a <= 2.05;
    } else if (!isAsian && a >= 2.6 && a < 3.0) {
      aBonus = -0.065;
      aProbAdj = -0.028;
    } else if (a >= 3.0 && a <= 4.1) {
      // Away 3.00-4.10 hits 31.2%-50.0% (+1.1%+ edge)
      aBonus = 0.062;
      aProbAdj = 0.024;
    }

    push("1", "1", "", `1 (${m.homeTeam})`, h, pm.p1, "home", hBonus, undefined, hProbAdj, isHeavyHomeTrap, hMicro);
    push("1", "3", "", `2 (${m.awayTeam})`, a, pm.p2, "away", aBonus, undefined, aProbAdj, aTrap, aMicro);
  }

  if (m.doubleChance) {
    const h = m.odds1X2?.home ?? 99;
    const d = m.odds1X2?.draw ?? 0;
    const a = m.odds1X2?.away ?? 99;

    // DC 1X & DC X2 lose across almost all leagues/bands (-6.5% to -14.0%) except tiny DC X2 < 1.15 (-0.4%)
    const isDc1XTrap = m.doubleChance.dc1X <= 2.6;
    const isDcX2Trap = m.doubleChance.dcX2 >= 1.15;

    // DC 12 empirical 3,000-match split: ONLY beats odds in Asian Cup or D<3.30 (+1.1% edge).
    // When D>=3.30 outside Asian Cup, DC 12 bleeds (-2.4% to -2.6% Bangbet, -4.6% to -10.3% betPawa).
    let dc12Bonus = 0;
    let dc12ProbAdj = 0;
    const isHighBandDc12 = m.doubleChance.dc12 >= 1.3;
    const isLowDrawDc12 = d > 1.02 && d < 3.3;
    const isMicroDc12 = isAsian || isLowDrawDc12;
    if (isAsian) {
      dc12Bonus = 0.095;
      dc12ProbAdj = 0.055;
    } else if (isHighBandDc12 && isLowDrawDc12) {
      dc12Bonus = 0.068 + (isCup ? 0.01 : 0);
      dc12ProbAdj = 0.028;
    } else if (isLowDrawDc12) {
      dc12Bonus = 0.042 + (isCup ? 0.008 : 0);
      dc12ProbAdj = 0.018;
    } else if (d >= 3.3) {
      dc12Bonus = d >= 3.6 ? -0.032 : -0.028;
      dc12ProbAdj = d >= 3.6 ? -0.014 : -0.012;
    }

    push(
      "10",
      "9",
      "",
      "DC 1X",
      m.doubleChance.dc1X,
      pm.p1X,
      "dc1X",
      isDc1XTrap ? -0.14 : -0.04,
      undefined,
      isDc1XTrap ? -0.06 : -0.02,
      isDc1XTrap,
    );
    push(
      "10",
      "10",
      "",
      "DC 12",
      m.doubleChance.dc12,
      pm.p12,
      "dc12",
      dc12Bonus,
      undefined,
      dc12ProbAdj,
      false,
      isMicroDc12,
    );
    push(
      "10",
      "11",
      "",
      "DC X2",
      m.doubleChance.dcX2,
      pm.pX2,
      "dcX2",
      isDcX2Trap ? -0.14 : 0.01,
      undefined,
      isDcX2Trap ? -0.06 : 0,
      isDcX2Trap,
      !isDcX2Trap,
    );
  }

  if (m.btts) {
    // BTTS_Y < 1.60 (-1.1%) is fair; 1.60-2.08 (-6.0% to -7.1%) is poison; BTTS_N 1.68-2.15 hits 59-67%
    const bttsYesTrap = m.btts.yes >= 1.6 && m.btts.yes <= 2.08;
    const bttsNoSweet = m.btts.no >= 1.68 && m.btts.no <= 2.15;
    const bttsNoTrap = m.btts.no < 1.65 || m.btts.no > 2.15;
    push(
      "29",
      "74",
      "",
      "GG (Yes)",
      m.btts.yes,
      pm.pBttsYes,
      "bttsYes",
      bttsYesTrap ? -0.11 : m.btts.yes < 1.6 ? 0.015 : isEuro ? 0.012 : -0.015,
      undefined,
      bttsYesTrap ? -0.045 : m.btts.yes < 1.6 ? 0.008 : 0,
      bttsYesTrap,
    );
    push(
      "29",
      "76",
      "",
      "NG (No)",
      m.btts.no,
      pm.pBttsNo,
      "bttsNo",
      bttsNoSweet ? 0.045 : bttsNoTrap ? -0.11 : -0.015,
      undefined,
      bttsNoSweet ? 0.022 : bttsNoTrap ? -0.045 : 0,
      bttsNoTrap,
    );
  }

  const drawOdd = m.odds1X2?.draw ?? 3.5;

  for (const t of m.totals || []) {
    if (t.line === "1.5") {
      // Empirical 2,690-match splits:
      // O1.5 < 1.16 (-11.6%!) & O1.5 1.26-1.35 (-6.6%!) & Bundesliga (-7.4%!) lose.
      // 1.16-1.25 non-Bundesliga stays available as micro-pair filler (hit ~79%) so Book 1.50 never overshoots to @2.10!
      let o15Bonus = 0;
      let o15ProbAdj = 0;
      let o15Trap = false;
      let o15Micro = false;
      if (t.over >= 1.36) {
        o15Bonus = 0.032;
        o15ProbAdj = 0.015;
      } else if (t.over < 1.16 || isBundes || (t.over >= 1.26 && t.over < 1.36 && (isLgMode || isEuro || isAsian))) {
        o15Bonus = -0.135;
        o15ProbAdj = -0.065;
        o15Trap = true;
      } else if (t.over >= 1.26 && t.over < 1.36) {
        o15Bonus = -0.085;
        o15ProbAdj = -0.045;
      } else {
        // 1.16-1.25 non-Bundesliga
        o15Bonus = ctx?.provider === "pawa" ? 0.006 : isChamps || isLgMode ? 0.005 : -0.028;
        o15ProbAdj = ctx?.provider === "pawa" ? 0.002 : isChamps || isLgMode ? 0 : -0.016;
        o15Micro = true;
      }
      const u15Gold = t.under >= 4.5;
      push("18", "12", "total=1.5&", "Over 1.5", t.over, pm.pOver15, "over15", o15Bonus, undefined, o15ProbAdj, o15Trap, o15Micro);
      push(
        "18",
        "13",
        "total=1.5&",
        "Under 1.5",
        t.under,
        pm.pUnder15,
        "under15",
        u15Gold ? 0.042 : -0.09,
        undefined,
        u15Gold ? 0.014 : -0.035,
        !u15Gold,
      );
    } else if (t.line === "2.5") {
      // Ablation proved O2.5 < 1.95 hit only 43% in Book 2 & 54% in Book 1.5; keep >= 2.95 (+1.3%) and [1.70-1.89] in World/EPL soft
      const o25Gold = t.over >= 2.95;
      const o25HardTrap = t.over < 1.65;
      const o25SoftWarn = t.over < 1.95;
      push(
        "18",
        "12",
        "total=2.5&",
        "Over 2.5",
        t.over,
        pm.pOver25,
        "over25",
        o25Gold ? 0.048 : o25HardTrap ? -0.13 : o25SoftWarn ? -0.075 : isWn || isEpl ? 0.012 : -0.012,
        undefined,
        o25Gold ? 0.018 : o25HardTrap ? -0.055 : o25SoftWarn ? -0.035 : 0,
        o25HardTrap,
      );
      push("18", "13", "total=2.5&", "Under 2.5", t.under, pm.pUnder25, "under25", -0.11, undefined, -0.05, true);
    } else if (t.line === "3.5") {
      // O3.5 [2.00-2.45] is near-even on Bangbet (-0.4%) and -28% on betPawa; disable Pawa o35Gold boost
      const o35Gold = ctx?.provider !== "pawa" && t.over >= 2.0 && t.over <= 2.45;
      const o35Trap = ctx?.provider === "pawa" || t.over < 1.95 || t.over >= 2.55;
      push(
        "18",
        "12",
        "total=3.5&",
        "Over 3.5",
        t.over,
        pm.pOver35,
        "over35",
        o35Gold ? 0.022 : o35Trap ? -0.13 : -0.04,
        undefined,
        o35Gold ? 0.009 : o35Trap ? -0.055 : -0.016,
        o35Trap,
      );
      // U3.5 [1.18-1.35] hit 80-85% on Bangbet, but bleeds -5.6% on betPawa; disable micro anchor on Pawa
      const u35Sweet = ctx?.provider !== "pawa" && t.under >= 1.18 && t.under <= 1.35;
      const u35Trap = t.under >= 1.48;
      push(
        "18",
        "13",
        "total=3.5&",
        "Under 3.5",
        t.under,
        pm.pUnder35,
        "under35",
        u35Sweet ? 0.032 : u35Trap ? -0.12 : -0.03,
        undefined,
        u35Sweet ? 0.015 : u35Trap ? -0.048 : -0.012,
        u35Trap,
        u35Sweet,
      );
    }
  }

  for (const g of m.extraMarkets || []) {
    // Skip DNB (push can drop odds below target), Odd/Even (heavy margin), and 1st Goal (cannot verify goal order from FT/HT)
    if (g.id === "dnb" || g.id === "odd_even" || g.id === "first_goal") continue;
    for (const o of g.outcomes) {
      if (!o.bangRef) continue;
      if (
        (g.id === "ah" ||
          g.id === "ht_hcp" ||
          g.id === "ou_extra" ||
          g.id === "home_total" ||
          g.id === "away_total" ||
          g.id === "ht_ou") &&
        !isHalfLine(o.line)
      ) {
        continue;
      }
      const mKey = inferExtraMarketKey(g.id, `${g.label} ${o.label}`, o.bangRef.outcomeId);
      // Blend 40% historical Bangbet league rate with 60% Poisson for extra markets
      const calibratedExtraProbPct =
        typeof o.histPct === "number" && Number.isFinite(o.histPct) && o.histPct > 0.5
          ? o.modelProbPct * 0.6 + o.histPct * 0.4
          : o.modelProbPct;

      let extraBonus = 0;
      let extraProbAdj = 0;
      let extraTrap = false;
      let extraMicro = false;
      const homeOdd = m.odds1X2?.home ?? 99;
      if (g.id === "ah") {
        // Verified #1 edge market on Bangbet slips (+11.0% edge, 66.7% hit vs 55.7% implied)
        extraBonus = 0.045;
        extraProbAdj = 0.018;
        extraMicro = o.odds <= 1.65;
      } else if (g.id === "team_to_score" || g.id === "ht_dc" || g.id === "ht_hcp") {
        // Verified heavy bleeding markets: Team Score (-27.6%), 1H Hcp (-19.9%), 1H DC (-10.9%)
        extraBonus = -0.14;
        extraProbAdj = -0.06;
        extraTrap = true;
      } else if (g.id === "win_o25") {
        // Verified heavy bleeding market: Win & O2.5 (-12.8% edge, 3.8% hit vs 16.6% implied)
        extraBonus = -0.13;
        extraProbAdj = -0.055;
        extraTrap = true;
      } else if (g.id === "ou_extra" && o.bangRef.outcomeId === "12" && o.line === "0.5") {
        // Over 0.5 FT hits 94.5% across 2,508 matches
        extraBonus = 0.032;
        extraProbAdj = 0.015;
        extraMicro = true;
      } else if (g.id === "home_total" && o.bangRef.outcomeId === "12" && o.line === "0.5" && homeOdd <= 1.65) {
        // Home O0.5 when Home <= 1.65 hits 85.8%–95.2%
        extraBonus = 0.038;
        extraProbAdj = 0.016;
        extraMicro = true;
      } else if (g.id === "away_total" && o.bangRef.outcomeId === "13" && o.line === "1.5" && homeOdd <= 1.55) {
        // Away U1.5 when Home <= 1.55 hits 86.7%
        extraBonus = 0.038;
        extraProbAdj = 0.016;
        extraMicro = true;
      } else if (g.id === "away_total") {
        // Other Away O/U lines bleed heavily (-19.6% edge)
        extraBonus = -0.12;
        extraProbAdj = -0.05;
        extraTrap = true;
      } else if (g.id === "ht_ou" && o.bangRef.outcomeId === "12" && o.line === "0.5" && over25Odd <= 1.75) {
        // 1H O0.5 when O2.5 <= 1.75 hits 79.4%–81.0%
        extraBonus = 0.034;
        extraProbAdj = 0.014;
        extraMicro = true;
      } else if (g.id === "win_o15" && o.bangRef.outcomeId === "796" && homeOdd >= 1.9 && homeOdd <= 2.5) {
        extraBonus = 0.025;
        extraProbAdj = 0.01;
      } else if (g.id === "win_o15") {
        extraBonus = -0.09;
        extraProbAdj = -0.038;
        extraTrap = true;
      }

      push(
        o.bangRef.marketId,
        o.bangRef.outcomeId,
        o.bangRef.specifiers ?? "",
        `${g.label} · ${o.label}`,
        o.odds,
        calibratedExtraProbPct,
        mKey,
        extraBonus,
        undefined,
        extraProbAdj,
        extraTrap,
        extraMicro,
      );
    }
  }

  const homePreOdd = m.odds1X2?.home ?? 99;
  const awayPreOdd = m.odds1X2?.away ?? 99;
  for (const h of m.htFt || []) {
    const outId = HTFT_OUTCOME_ID_BY_CODE[h.code];
    if (!outId) continue;
    const pHtFt = pm.htFtProbs?.[h.code] ?? h.blendedProbPct;
    // Ablation proved HT/FT X/1, X/2, 1/X, 2/X, X/X & H<=1.38 1/1 bleed badly; keep only proven 1/1 (H>1.45) & 2/2 (A>1.45) in Low
    const isGoodHtFt =
      (h.code === "1/1" && homePreOdd > 1.45) ||
      (h.code === "2/2" && awayPreOdd > 1.45);
    const htFtBonus = isGoodHtFt ? 0.04 : -0.13;
    const htFtProbAdj = isGoodHtFt ? 0.018 : -0.05;
    push("47", outId, "", `HT/FT ${h.code}`, h.odds, pHtFt, "htFt", htFtBonus, h.code, htFtProbAdj, !isGoodHtFt);
  }

  // Keep highest-probability + positive-edge + highest-objective candidates per match
  list.sort((a, b) => b.odds - a.odds || b.prob - a.prob || b.obj - a.obj);
  const pareto: Book100Candidate[] = [];
  let bestP = 0;
  let bestObj = -Infinity;
  for (const c of list) {
    if (c.prob > bestP + 0.003 || c.obj > bestObj + 0.04 || c.edge >= 0.025) {
      pareto.push(c);
      if (c.prob > bestP) bestP = c.prob;
      if (c.obj > bestObj) bestObj = c.obj;
    }
  }
  return pareto;
}

interface DpState {
  obj: number;
  logOdds: number;
  exactOdds: number;
  prob: number;
  legCount: number;
  lastLeg: BangBookSelectionInput | null;
  lastLeague: string;
  lastMarket: BookCalMarketKey | null;
  prev: DpState | null;
  calResidualSum: number;
  twinBoostSum: number;
}

function materializeDpLegs(state: DpState): BangBookSelectionInput[] {
  const legs = new Array<BangBookSelectionInput>(state.legCount);
  let cur: DpState | null = state;
  let i = state.legCount - 1;
  while (cur && cur.lastLeg && i >= 0) {
    legs[i--] = cur.lastLeg;
    cur = cur.prev;
  }
  return legs;
}

function dpHasLeague(state: DpState, leagueName: string): boolean {
  let cur: DpState | null = state;
  while (cur && cur.lastLeg) {
    if (cur.lastLeague === leagueName) return true;
    cur = cur.prev;
  }
  return false;
}

function dpCountMarket(state: DpState, marketKey: BookCalMarketKey): number {
  let count = 0;
  let cur: DpState | null = state;
  while (cur && cur.lastLeg) {
    if (cur.lastMarket === marketKey) count += 1;
    cur = cur.prev;
  }
  return count;
}

function getMaxPerMarketForTarget(marketKey: BookCalMarketKey, targetOdds: number): number {
  if (marketKey === "dc12") {
    if (targetOdds <= 3) return 2;
    if (targetOdds <= 7) return 3;
    if (targetOdds <= 15) return 4;
    if (targetOdds <= 30) return 6;
    return 8;
  }
  if (targetOdds <= 3) return 2;
  if (targetOdds <= 7) return 3;
  if (targetOdds <= 15) return 4;
  return 6;
}

function getStrategyMaxLegs(
  strategy: BookStrategyId,
  targetOdds: number,
  mode: Book100Mode = "low",
): number {
  // v10: On 10x Big (7..14), 5-6 leg chains went 0/12 (-100% ROI) while 3L hit +11.9% ROI
  if (mode === "big" && targetOdds >= 7 && targetOdds <= 14) {
    return 3;
  }
  if (strategy === "sniper") {
    if (targetOdds <= 1.65) return 2;
    if (targetOdds <= 2.3) return 2;
    if (targetOdds <= 6) return 4;
    if (targetOdds <= 12) return 6;
    if (targetOdds <= 25) return 7;
    return 9;
  }
  if (strategy === "micro_anchor") {
    if (targetOdds <= 1.65) return 4;
    if (targetOdds <= 2.5) return 4;
    return 9;
  }
  if (strategy === "value_combo") {
    if (targetOdds <= 2.3) return 2;
    if (targetOdds <= 6) return 4;
    if (targetOdds <= 12) return 6;
    if (targetOdds <= 25) return 7;
    return 9;
  }
  return MAX_LEGS_PER_SLIP;
}

function scoreCandidateForStrategy(
  c: Book100Candidate,
  strategy: BookStrategyId,
  targetOdds: number,
  mode: Book100Mode,
  drawPctRecent = 0,
): number {
  const hitProbWeight = targetOdds <= 2.2 ? 1.25 : 1.0;
  const logP = Math.log(c.prob) * hitProbWeight;
  if (strategy === "sniper") {
    // Minimal legs: for <= 1.65 prefer 2-leg micro pairs; for Book 2 accept +EV single unless extreme draw wave
    const highDrawHomeSingle =
      drawPctRecent >= 32 && (c.marketKey === "home" || c.marketKey === "away");
    const singleOk =
      !highDrawHomeSingle &&
      (targetOdds <= 1.65 ? c.prob >= 0.68 : targetOdds <= 2.3 ? c.edge > 0 || c.prob >= 0.49 : false);
    return (
      c.obj +
      (targetOdds <= 2.2 ? Math.log(c.prob) * 0.25 : 0) +
      (c.odds >= targetOdds && singleOk ? 0.14 : 0) +
      Math.max(0, c.edge) * 0.85
    );
  }
  if (strategy === "edge_band") {
    // Strictly favor empirically positive edge + verified league/band residuals
    return logP + c.calResidual * 1.45 + c.edge * 0.95 - (mode === "low" ? 0.032 : 0.025);
  }
  if (strategy === "twin_regime") {
    // Emphasize Full-Odds/TTT twin confirmation + calibration
    return c.obj + c.twinBoost * 1.15 + c.calResidual * 0.45 + (targetOdds <= 2.2 ? Math.log(c.prob) * 0.2 : 0);
  }
  if (strategy === "micro_anchor") {
    // Ultra-safe high-probability anchors (Home O0.5, Away U1.5, 1H O0.5, Asian/Balanced DC 12, O0.5, U3.5 1.22-1.35)
    const microLift = c.isMicroAnchor ? 0.095 : c.prob >= 0.78 ? 0.04 : -0.04;
    return logP + c.calResidual * 0.95 + microLift - 0.03;
  }
  // value_combo: compact +EV conviction legs (Home 2.0-2.45, O3.5 2.0-2.45, Away 3.0-3.8, Asian DC12, HT/FT 1/1 & 2/2)
  const sweetVal =
    c.odds >= 2.0 && c.odds <= 5.5
      ? 0.18 + Math.max(0, c.calResidual) * 0.9 + Math.max(0, c.edge) * 0.9
      : c.odds > 5.5 && c.odds <= 9.0
        ? 0.04
        : c.odds > 9.0
          ? -0.22 - (c.odds - 9.0) * 0.04
          : c.odds >= 1.3
            ? 0.05
            : -0.14;
  return logP + c.calResidual * 1.15 + c.twinBoost * 0.65 + sweetVal - 0.024;
}

function solveWaveWithTier(
  matches: VirtualUpcomingMatch[],
  maxOdd: number,
  targetOdds: number,
  minOdds: number,
  mode: Book100Mode = "low",
  strategy: BookStrategyId = "edge_band",
  ctx?: BookPlanContext,
  allowTrapFallback = false,
  allowConcentrationFallback = false,
  candsCache?: Map<number, Book100Candidate[][]>,
): { state: DpState; legs: BangBookSelectionInput[]; maxTierOdd: number } | null {
  const STEP = 0.01;
  const maxB = Math.ceil(Math.log(targetOdds) / STEP) + 2;
  const maxLegsCap = getStrategyMaxLegs(strategy, targetOdds, mode);
  let dp = new Map<number, DpState>([
    [
      0,
      {
        obj: 0,
        logOdds: 0,
        exactOdds: 1,
        prob: 1,
        legCount: 0,
        lastLeg: null,
        lastLeague: "",
        lastMarket: null,
        prev: null,
        calResidualSum: 0,
        twinBoostSum: 0,
      },
    ],
  ]);

  let bestBuffered: DpState | null = null;
  let bestBufferedObj = -Infinity;

  const minLegsFloor =
    mode !== "low"
      ? 1
      : targetOdds <= 1.65
        ? 2
        : targetOdds >= 8.5 && targetOdds <= 14
          ? 4
          : targetOdds >= 4.2
            ? 2
            : 1;

  const overshootThreshold =
    targetOdds <= 1.65
      ? 1.56
      : targetOdds <= 2.2
        ? targetOdds * 1.03
        : targetOdds * 1.07;
  const overshootBase =
    targetOdds <= 1.65 ? 1.53 : targetOdds <= 2.2 ? targetOdds * 1.01 : targetOdds * 1.04;
  const overshootSlope =
    targetOdds <= 1.65 ? 3.5 : targetOdds <= 2.2 ? 1.85 : targetOdds <= 14 ? 1.35 : 0.9;

  const completedObj = (st: DpState, prod: number): number => {
    const overshootPenalty =
      prod > overshootThreshold ? Math.log(prod / overshootBase) * overshootSlope : 0;
    const legFloorPenalty =
      st.legCount < minLegsFloor && !(targetOdds <= 1.65 && st.prob >= 0.68) ? -0.75 : 0;
    return st.obj - overshootPenalty + legFloorPenalty;
  };

  let perMatchCands = candsCache?.get(maxOdd);
  if (!perMatchCands) {
    perMatchCands = matches.map((m) =>
      extractWaveMatchCandidates(m, maxOdd, mode, ctx, allowTrapFallback),
    );
    candsCache?.set(maxOdd, perMatchCands);
  }

  const lp = ctx?.learnedPenaltyMap;
  const checkMarketCap = mode === "low" && !allowConcentrationFallback;
  const isBook10 = minOdds >= 9.5 && minOdds <= 10.5;
  const recentDrawPct = ctx?.calibration?.recentWindow?.drawPct ?? 0;
  const recentO25Pct = ctx?.calibration?.recentWindow?.o25Pct ?? 0;

  for (let mi = 0; mi < matches.length; mi++) {
    const cands = perMatchCands[mi];
    if (!cands || cands.length === 0) continue;
    const leagueName = matches[mi].leagueName;

    // Precompute per-candidate scoring values once per match instead of inside the DP inner loop
    const pre: Array<{
      c: Book100Candidate;
      logC: number;
      baseDeltaObj: number;
      mktCap: number;
    }> = [];

    for (let ci = 0; ci < cands.length; ci++) {
      const c = cands[ci];

      // Strictly isolated Book 10-only safeguard (never touches 1.5x, 2x, 5x, 20x, 50x, 100x)
      let book10Adj = 0;
      if (isBook10) {
        const mid = c.leg.marketId;
        const oid = c.leg.outcomeId;
        if (ctx?.provider === "bang") {
          if (!allowTrapFallback) {
            if (mid === "21") continue; // Exact Goals: 12 single-leg kills (12.9%)
            if (mid === "20" && oid === "13") continue; // Away U1.5: 0/8
            if (c.marketKey === "away" && c.odds >= 1.9) continue; // Away (2): 20% (-20.4% edge)
          }
          if (c.marketKey === "bttsNo") book10Adj += 0.045;
          else if (c.marketKey === "home") book10Adj += 0.025;
          // Smart goal-wave gate for Over 3.5 on Bangbet Book 10
          if (c.marketKey === "over35") {
            if (c.odds < 2.6 && recentO25Pct >= 52) {
              book10Adj += 0.04;
            } else {
              book10Adj -= 0.12;
            }
          }
        } else if (ctx?.provider === "pawa") {
          if (!allowTrapFallback) {
            if (mid === "47" && oid === "418") continue; // HT/FT 1/1: 6 single-leg kills (-9.0%)
            if (c.marketKey === "under25") continue; // Under 2.5: -15.3% edge
            if (c.marketKey === "under15") continue; // Under 1.5: 0/4
          }
          if (c.marketKey === "over15" && c.odds < 1.32) book10Adj -= 0.085;
          if (c.marketKey === "home") book10Adj += 0.032;
          else if (c.marketKey === "bttsNo") book10Adj += 0.028;
          else if (c.marketKey === "dc12") book10Adj += 0.015;
          // Smart goal-wave gate for Over 3.5 on betPawa Book 10
          if (c.marketKey === "over35") {
            if (c.odds <= 2.35 && recentO25Pct >= 62) {
              book10Adj += 0.055; // offset pawa trap penalty gently only during hot goal waves
            } else {
              book10Adj -= 0.06;
            }
          }
        }
      }

      const modeCandidateBonus =
        mode === "big"
          ? targetOdds <= 2.3 && c.odds >= 1.48 && c.odds <= 2.25
            ? 0.18
            : c.odds >= 2.0 && c.odds <= 6.5
              ? 0.22
              : c.odds > 6.5 && c.odds <= 8.5
                ? 0.08
                : c.odds > 8.5
                  ? -0.24 - (c.odds - 8.5) * 0.04
                  : c.odds >= 1.65
                    ? 0.04
                    : -0.22
          : 0;
      const learnedPenalty = lp
        ? (lp[`mkt::${c.marketKey}`] ?? 0) +
          (lp[`lg::${leagueName}`] ?? 0) +
          (lp[`band::${getOddsBucket(c.odds)}`] ?? 0)
        : 0;
      const drawRegimeShield =
        recentDrawPct >= 32
          ? c.marketKey === "dc12"
            ? -0.075
            : c.marketKey === "home" || c.marketKey === "away"
              ? -0.055
              : c.marketKey === "over15" || c.marketKey === "dc1X" || c.marketKey === "dcX2"
                ? 0.022
                : 0
          : recentDrawPct >= 28
            ? c.marketKey === "dc12"
              ? -0.05
              : c.marketKey === "home" || c.marketKey === "away"
                ? -0.036
                : c.marketKey === "over15" || c.marketKey === "dc1X" || c.marketKey === "dcX2"
                  ? 0.014
                  : 0
            : 0;
      const lgLow = leagueName.toLowerCase();
      let leagueRegimeAdj = 0;
      if (targetOdds <= 14) {
        if (ctx?.provider === "pawa") {
          if (lgLow.includes("german")) leagueRegimeAdj = -0.045;
          else if (lgLow.includes("dutch") || lgLow.includes("netherland")) leagueRegimeAdj = -0.024;
          else if (lgLow.includes("spanish")) leagueRegimeAdj = 0.022;
          else if (lgLow.includes("portugu")) leagueRegimeAdj = 0.016;
        } else if (ctx?.provider === "bang") {
          if (lgLow.includes("champions")) leagueRegimeAdj = -0.072;
          else if (lgLow.includes("nations") || lgLow.includes("euro")) leagueRegimeAdj = -0.024;
          else if (lgLow.includes("english") || lgLow.includes("asian")) leagueRegimeAdj = 0.022;
        }
      }
      pre.push({
        c,
        logC: Math.log(c.odds),
        baseDeltaObj:
          scoreCandidateForStrategy(c, strategy, targetOdds, mode, recentDrawPct) +
          modeCandidateBonus +
          learnedPenalty +
          drawRegimeShield +
          leagueRegimeAdj +
          book10Adj,
        mktCap: checkMarketCap ? getMaxPerMarketForTarget(c.marketKey, targetOdds) : 999,
      });
    }
    if (pre.length === 0) continue;

    const next = new Map<number, DpState>();
    const relax = (b: number, st: DpState) => {
      const prev = next.get(b);
      if (!prev || st.obj > prev.obj) next.set(b, st);
    };

    for (const st of dp.values()) {
      relax(Math.min(maxB, Math.floor(st.logOdds / STEP)), st);
      if (st.legCount >= maxLegsCap || st.exactOdds >= targetOdds) continue;
      const sameLeaguePenalty = dpHasLeague(st, leagueName) ? -0.015 : 0.008;

      for (let ci = 0; ci < pre.length; ci++) {
        const p = pre[ci];
        const c = p.c;
        const prevMktCount = dpCountMarket(st, c.marketKey);
        if (checkMarketCap && prevMktCount >= p.mktCap) continue;
        const repeatMktPenalty = -0.022 * Math.max(0, prevMktCount - 1);

        const exactOdds = st.exactOdds * c.odds;
        const logOdds = st.logOdds + p.logC;

        const candObj = st.obj + p.baseDeltaObj + sameLeaguePenalty + repeatMktPenalty;
        const prod = Math.round(exactOdds * 100) / 100;

        if (prod >= targetOdds) {
          const candState: DpState = {
            obj: candObj,
            logOdds,
            exactOdds,
            prob: st.prob * c.prob,
            legCount: st.legCount + 1,
            lastLeg: c.leg,
            lastLeague: leagueName,
            lastMarket: c.marketKey,
            prev: st,
            calResidualSum: st.calResidualSum + c.calResidual,
            twinBoostSum: st.twinBoostSum + c.twinBoost,
          };
          const scoredObj = completedObj(candState, prod);
          if (!bestBuffered || scoredObj > bestBufferedObj) {
            candState.obj = scoredObj;
            bestBuffered = candState;
            bestBufferedObj = scoredObj;
          }
        } else {
          const bucket = Math.min(maxB, Math.floor(logOdds / STEP));
          const existing = next.get(bucket);
          if (!existing || candObj > existing.obj) {
            next.set(bucket, {
              obj: candObj,
              logOdds,
              exactOdds,
              prob: st.prob * c.prob,
              legCount: st.legCount + 1,
              lastLeg: c.leg,
              lastLeague: leagueName,
              lastMarket: c.marketKey,
              prev: st,
              calResidualSum: st.calResidualSum + c.calResidual,
              twinBoostSum: st.twinBoostSum + c.twinBoost,
            });
          }
        }
      }
    }
    dp = next;
  }

  let bestFloor: DpState | null = null;
  for (const st of dp.values()) {
    const prod = Math.round(st.exactOdds * 100) / 100;
    if (st.legCount === 0) continue;
    if (prod >= targetOdds) {
      const scoredObj = completedObj(st, prod);
      if (!bestBuffered || scoredObj > bestBufferedObj) {
        bestBuffered = { ...st, obj: scoredObj };
        bestBufferedObj = scoredObj;
      }
    } else if (prod >= minOdds) {
      if (!bestFloor || st.obj > bestFloor.obj) bestFloor = st;
    }
  }

  const chosen = bestBuffered ?? bestFloor;
  if (!chosen) return null;
  return { state: chosen, legs: materializeDpLegs(chosen), maxTierOdd: maxOdd };
}

function scorePortfolioPlan(
  state: DpState,
  legs: BangBookSelectionInput[],
  totalOdds: number,
  targetOdds: number,
  mode: Book100Mode,
): number {
  const legN = Math.max(1, legs.length);
  const avgCal = state.calResidualSum / legN;
  const avgTwin = state.twinBoostSum / legN;
  const trueProb = clamp(state.prob, 0.0001, 0.99);

  // Strict unbiased evaluation with tight odds discipline (Book 10 strictly capped against >11.8x overshoot)
  const isBook10Score = targetOdds >= 8.5 && targetOdds <= 14;
  const overshootBase =
    targetOdds <= 1.65 ? 1.55 : targetOdds <= 2.2 ? targetOdds * 1.015 : targetOdds * 1.055;
  const overshootSlope =
    targetOdds <= 1.65 ? 3.8 : targetOdds <= 2.2 ? 2.1 : isBook10Score ? 1.85 : 1.0;
  const overshootCost =
    (totalOdds > overshootBase ? Math.log(totalOdds / overshootBase) * overshootSlope : 0) +
    (isBook10Score && totalOdds > 11.8 ? Math.log(totalOdds / 11.8) * 3.4 : 0);
  const legVigDrag = legN * (mode === "low" ? 0.022 : 0.03);
  const calLift = avgCal * 0.55;
  const twinLift = avgTwin * 0.45;

  // Enforce empirically proven min leg structures in Low mode:
  // Book 1.50: 2L+ micro pairs (69%) over fragile 1L@2.05 (50%); Book 5: >=2L; Book 10: >=4L (4-6L tight=12-17% vs 2-3L=6-8%)
  let lowStructPenalty = 0;
  if (mode === "low") {
    if (targetOdds <= 1.65 && legN === 1 && trueProb < 0.68) lowStructPenalty = -0.85;
    else if (targetOdds >= 4.2 && targetOdds < 8.5 && legN === 1) lowStructPenalty = -0.65;
    else if (targetOdds >= 8.5 && targetOdds <= 14 && legN < 4) lowStructPenalty = -0.42;
  }

  if (mode === "big") {
    const bigLegsCount = legs.filter((l) => (l.odds ?? 1) >= 2.0).length;
    const bigBoost = targetOdds > 2.3 ? bigLegsCount * 0.06 : 0;
    return Math.log(trueProb) + calLift + twinLift + bigBoost - legVigDrag - overshootCost;
  }

  return Math.log(trueProb) + calLift + twinLift - legVigDrag - overshootCost + lowStructPenalty;
}

function solveSingleWave(
  waveMatches: VirtualUpcomingMatch[],
  targetOdds: number,
  minOdds: number,
  mode: Book100Mode = "low",
  ctx?: BookPlanContext,
  preferredStrategy?: BookStrategyId,
): Book100WavePlan | null {
  if (waveMatches.length === 0) return null;

  const trySolve = (
    allowTrapFallback: boolean,
    allowConcentrationFallback: boolean,
  ): Book100WavePlan | null => {
    const strategyMatrix: Array<{ strategy: BookStrategyId; tiers: number[] }> =
      mode === "low"
        ? minOdds <= 1.75
          ? [
              { strategy: "micro_anchor", tiers: [1.34, 1.46, 1.6] },
              { strategy: "sniper", tiers: [1.38, 1.5] },
              { strategy: "edge_band", tiers: [1.36, 1.48, 1.65] },
              { strategy: "twin_regime", tiers: [1.48, 1.7] },
            ]
          : minOdds <= 2.3
            ? [
                { strategy: "sniper", tiers: [1.55, 2.15, 2.42] },
                { strategy: "edge_band", tiers: [1.55, 1.85, 2.42] },
                { strategy: "twin_regime", tiers: [1.85, 2.42] },
                { strategy: "micro_anchor", tiers: [1.42, 1.68] },
              ]
            : minOdds <= 10
              ? [
                  { strategy: "sniper", tiers: [2.45, 3.6, 4.5] },
                  { strategy: "edge_band", tiers: [1.65, 2.2, 2.48, 3.85] },
                  { strategy: "twin_regime", tiers: [2.2, 3.5, 4.5] },
                  { strategy: "value_combo", tiers: [2.45, 3.85, 4.8] },
                ]
              : [
                  { strategy: "sniper", tiers: [2.48, 3.85, 5.5] },
                  { strategy: "edge_band", tiers: [1.95, 2.48, 3.85, 5.5, 9.0] },
                  { strategy: "twin_regime", tiers: [2.48, 4.2, 7.5] },
                  { strategy: "value_combo", tiers: [2.48, 3.85, 5.5, 8.5] },
                ]
        : [
            { strategy: "value_combo", tiers: [2.48, 4.3, 6.5, 12.0, 22.0] },
            { strategy: "edge_band", tiers: [2.48, 4.3, 8.5, 16.0] },
            { strategy: "twin_regime", tiers: [6.5, 12.0] },
            { strategy: "sniper", tiers: [2.48, 4.3, 6.5] },
          ];

    const filteredMatrix = preferredStrategy
      ? strategyMatrix.filter((entry) => entry.strategy === preferredStrategy)
      : strategyMatrix;
    const activeMatrix =
      filteredMatrix.length > 0
        ? filteredMatrix
        : preferredStrategy
          ? [{ strategy: preferredStrategy, tiers: [1.5, 2.2, 3.85, 6.5, 12.0] }]
          : strategyMatrix;

    const results: Array<{ plan: Book100WavePlan; isTarget: boolean }> = [];
    const candsCache = new Map<number, Book100Candidate[][]>();

    for (const entry of activeMatrix) {
      for (const maxOdd of entry.tiers) {
        const res = solveWaveWithTier(
          waveMatches,
          maxOdd,
          targetOdds,
          minOdds,
          mode,
          entry.strategy,
          ctx,
          allowTrapFallback,
          allowConcentrationFallback,
          candsCache,
        );
        if (!res) continue;
        const totalOdds = Math.round(res.state.exactOdds * 100) / 100;
        if (totalOdds < minOdds) continue;

        const objectiveScore = scorePortfolioPlan(
          res.state,
          res.legs,
          totalOdds,
          targetOdds,
          mode,
        );
        const winProbPct = Math.round(res.state.prob * 10000) / 100;
        const marketKeys: string[] = [];
        let curState: DpState | null = res.state;
        while (curState && curState.prev) {
          if (curState.lastMarket) marketKeys.push(curState.lastMarket);
          curState = curState.prev;
        }
        const roundQuality = evaluateRoundQuality({
          legsCount: res.legs.length,
          totalOdds,
          winProbPct,
          targetOdds,
          marketKeys,
          leagueNames: res.legs.map((l) => l.leagueName || ""),
          provider: ctx?.provider,
          calibration: ctx?.calibration,
        });
        const plan: Book100WavePlan = {
          roundId: waveMatches[0].roundId,
          roundName: waveMatches[0].roundName,
          startTimeIso: waveMatches[0].matchStartIso || waveMatches[0].roundStartIso,
          mode,
          legs: res.legs,
          totalOdds,
          winProbPct,
          maxTierOdd: maxOdd,
          objectiveScore,
          strategy: entry.strategy,
          roundQuality,
        };

        results.push({ plan, isTarget: totalOdds >= targetOdds });
      }
    }

    if (results.length > 0) {
      results.sort((a, b) => {
        if (a.isTarget !== b.isTarget) return a.isTarget ? -1 : 1;
        return b.plan.objectiveScore - a.plan.objectiveScore;
      });
      return results[0].plan;
    }

    if (mode === "big") {
      return solveSingleWave(waveMatches, targetOdds, minOdds, "low", ctx, preferredStrategy);
    }
    return null;
  };

  return trySolve(false, false) ?? trySolve(false, true) ?? trySolve(true, true);
}

export function buildBook100Plan(
  upcomingMatches: VirtualUpcomingMatch[],
  opts?: {
    nowMs?: number;
    preferredRoundId?: string;
    excludedRoundIds?: Set<string>;
    excludedMatchIds?: Set<string>;
    targetOdds?: number;
    minOdds?: number;
    mode?: Book100Mode;
    calibration?: BookCalibrationProfile;
    rngBrain?: VirtualRngBrain;
    preferredStrategy?: BookStrategyId;
    learnedPenaltyMap?: Record<string, number>;
    provider?: "pawa" | "bang";
    skipWeakRounds?: boolean;
  },
): Book100WavePlan | null {
  const nowMs = opts?.nowMs ?? Date.now();
  const targetOdds = opts?.targetOdds ?? TARGET_ODDS_BUFFER;
  const minOdds = opts?.minOdds ?? MIN_ODDS_FLOOR;
  const mode = opts?.mode ?? "low";
  const ctx: BookPlanContext = {
    provider: opts?.provider,
    calibration: opts?.calibration,
    rngBrain: opts?.rngBrain,
    learnedPenaltyMap: opts?.learnedPenaltyMap,
  };

  const byWave = new Map<string, VirtualUpcomingMatch[]>();
  for (const m of upcomingMatches) {
    if (opts?.excludedRoundIds?.has(m.roundId)) continue;
    if (opts?.excludedMatchIds?.has(m.id)) continue;
    const arr = byWave.get(m.roundId) ?? [];
    arr.push(m);
    byWave.set(m.roundId, arr);
  }

  const waveEntries = [...byWave.entries()]
    .map(([roundId, matches]) => ({
      roundId,
      matches,
      startMs: Math.min(...matches.map(parseStartMs).filter((t) => t > 0)),
    }))
    .filter((w) => Number.isFinite(w.startMs) && w.startMs > nowMs + 15_000)
    .sort((a, b) => a.startMs - b.startMs);

  const comfortableWaves = waveEntries.filter((w) => w.startMs >= nowMs + 25_000);
  const poolWaves = comfortableWaves.length > 0 ? comfortableWaves : waveEntries;

  const plans: Book100WavePlan[] = [];
  for (const w of poolWaves) {
    const plan = solveSingleWave(w.matches, targetOdds, minOdds, mode, ctx, opts?.preferredStrategy);
    if (!plan) continue;
    if (opts?.skipWeakRounds && plan.roundQuality?.action === "SKIP") continue;
    plans.push(plan);
  }

  if (plans.length === 0) return null;

  plans.sort((a, b) => {
    const gDiff = (b.roundQuality?.score ?? 50) - (a.roundQuality?.score ?? 50);
    if (opts?.skipWeakRounds && Math.abs(gDiff) >= 10) return gDiff;
    return b.objectiveScore - a.objectiveScore;
  });
  return plans[0];
}

interface O35Cand {
  leg: BangBookSelectionInput;
  odds: number;
  prob: number;
  edge: number;
  score: number;
  calRes: number;
  twinBoost: number;
}

function solveBook10Over35Wave(
  matches: VirtualUpcomingMatch[],
  opts?: {
    minOdds?: number;
    maxLegs?: number;
    calibration?: BookCalibrationProfile;
    rngBrain?: VirtualRngBrain;
    provider?: "pawa" | "bang";
  },
): Book100WavePlan | null {
  if (matches.length < 2) return null;
  const minOdds = opts?.minOdds ?? 10.0;
  const maxLegs = Math.min(3, Math.max(2, opts?.maxLegs ?? 3));
  const cal = opts?.calibration;
  const provider = opts?.provider;

  const cands: O35Cand[] = [];
  for (const m of matches) {
    const pm = m.poissonModel;
    const t35 = m.totals?.find((t) => t.line === "3.5");
    if (!pm || !t35 || !Number.isFinite(t35.over) || t35.over < 1.75 || t35.over > 6.0) continue;

    const odds = Math.round(t35.over * 100) / 100;
    const imp = 1 / odds;
    const estFairImp = clamp(imp / 1.065, 0.03, 0.85);
    const rawProb = clamp((pm.pOver35 ?? imp * 100) / 100, 0.05, 0.88);
    const anchoredProb = rawProb * 0.72 + estFairImp * 0.28;

    const lg = (m.leagueName || "").toLowerCase();
    const baseRes = cal?.byMarket.over35?.residual ?? PRIOR_MARKET_RESIDUALS.over35 ?? -0.035;
    const bandStat = cal?.byOddsBandMarket?.[`over35|${getOddsBucket(odds)}`];
    const lmStat = cal?.byLeagueMarket[`${m.leagueName}|over35`];
    const leagueRes = cal?.byLeague[m.leagueName]?.residual ?? 0;
    let marketRes = baseRes;
    if (bandStat && bandStat.n >= 10) marketRes = bandStat.residual * 0.6 + baseRes * 0.4;
    else if (lmStat && lmStat.n >= 10) marketRes = lmStat.residual * 0.7 + baseRes * 0.3;

    // Full multi-signal analysis: Twins + RNG Brain + Pre-kickoff steam + League goal tendencies
    const twins = collectTwinSignals(m);
    const twinSig = computeTwinMatchScore("over35", undefined, twins, pm);
    const rngSig = computeRngBrainAdjust("over35", m, opts?.rngBrain, cal);
    const lineMove = m.marketMoves?.over35 ?? 0;
    const steamAdj = Math.abs(lineMove) >= 0.015 ? clamp(lineMove * 0.45, -0.04, 0.035) : 0;

    // Expected goals lift from Poisson attack/defense totals (lambdaHome + lambdaAway)
    const expGoals = (pm.lambdaHome ?? 0) + (pm.lambdaAway ?? 0);
    const xgBonus = expGoals >= 3.3 ? 0.085 : expGoals >= 2.95 ? 0.045 : expGoals < 2.4 ? -0.065 : 0;

    let leagueGoalBonus = 0;
    if (provider === "bang") {
      if (lg.includes("world")) leagueGoalBonus = 0.05;
      else if (lg.includes("asian") || lg.includes("english")) leagueGoalBonus = 0.025;
      else if (lg.includes("bundes") || lg.includes("champions")) leagueGoalBonus = -0.045;
    } else if (provider === "pawa") {
      if (lg.includes("dutch") || lg.includes("netherland")) leagueGoalBonus = 0.06;
      else if (lg.includes("german")) leagueGoalBonus = 0.035;
      else if (lg.includes("portugu") || lg.includes("french")) leagueGoalBonus = 0.02;
      else if (lg.includes("italian")) leagueGoalBonus = -0.025;
    }

    // Sweet band preference (short Over 3.5 wins most consistently inside <=3 legs)
    const bandBonus =
      odds >= 1.95 && odds <= 2.65
        ? 0.075
        : odds > 2.65 && odds <= 3.3
          ? 0.02
          : odds > 3.85
            ? -0.08
            : 0;

    const pCal = clamp(
      anchoredProb + clamp(marketRes * 0.4 + leagueRes * 0.2, -0.06, 0.06) + twinSig.probBoost + rngSig.probAdj,
      0.06,
      0.85,
    );
    const edge = pCal - imp;
    const score =
      Math.log(pCal) +
      clamp(edge, -0.1, 0.14) * 1.15 +
      xgBonus +
      leagueGoalBonus +
      bandBonus +
      twinSig.objBoost +
      rngSig.objAdj +
      steamAdj;

    const startTimeIso = m.matchStartIso || m.roundStartIso;
    cands.push({
      leg: {
        matchId: m.id,
        marketId: "18",
        outcomeId: "12",
        specifiers: "total=3.5&",
        label: "Over 3.5",
        fixture: m.fixture,
        leagueName: m.leagueName,
        odds,
        roundId: m.roundId,
        startTimeIso,
      },
      odds,
      prob: pCal,
      edge,
      score,
      calRes: marketRes,
      twinBoost: twinSig.objBoost,
    });
  }

  if (cands.length < 2) return null;
  // Keep the top 14 highest-scoring analyzed Over 3.5 candidates for exact combinatorial search
  cands.sort((a, b) => b.score - a.score);
  const pool = cands.slice(0, 14);

  let best: { legs: O35Cand[]; totalOdds: number; prob: number; obj: number } | null = null;
  const consider = (combo: O35Cand[]) => {
    if (combo.length < 2 || combo.length > maxLegs) return;
    const rawOdds = combo.reduce((p, x) => p * x.odds, 1);
    const totalOdds = Math.round(rawOdds * 100) / 100;
    if (totalOdds < minOdds) return;
    const prob = combo.reduce((p, x) => p * x.prob, 1);
    const avgScore = combo.reduce((s, x) => s + x.score, 0) / combo.length;
    const overshootPen = totalOdds > 13.5 ? Math.log(totalOdds / 13.5) * 1.65 : 0;
    // Slight diversity bonus for distinct leagues inside the 2–3 leg slip
    const uniqueLgs = new Set(combo.map((x) => x.leg.leagueName)).size;
    const divBonus = uniqueLgs === combo.length ? 0.04 : 0;
    const obj = Math.log(clamp(prob, 0.0005, 0.99)) + avgScore * 0.6 + divBonus - overshootPen;
    if (!best || obj > best.obj) {
      best = { legs: combo, totalOdds, prob, obj };
    }
  };

  // Exhaustive exact search for 2-leg and 3-leg combos (at most 14 choose 2 + 14 choose 3 = 455 checks!)
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      consider([pool[i], pool[j]]);
      if (maxLegs >= 3) {
        for (let k = j + 1; k < pool.length; k++) {
          consider([pool[i], pool[j], pool[k]]);
        }
      }
    }
  }

  if (!best) return null;
  const chosen = best as { legs: O35Cand[]; totalOdds: number; prob: number; obj: number };
  const winProbPct = Math.round(chosen.prob * 10000) / 100;
  const marketKeys = chosen.legs.map(() => "over35");
  const roundQuality = evaluateRoundQuality({
    legsCount: chosen.legs.length,
    totalOdds: chosen.totalOdds,
    winProbPct,
    targetOdds: minOdds,
    marketKeys,
    leagueNames: chosen.legs.map((l) => l.leg.leagueName || ""),
    provider,
    calibration: cal,
  });

  return {
    roundId: matches[0].roundId,
    roundName: matches[0].roundName,
    startTimeIso: matches[0].matchStartIso || matches[0].roundStartIso,
    mode: "big",
    legs: chosen.legs.map((x) => x.leg),
    totalOdds: chosen.totalOdds,
    winProbPct,
    maxTierOdd: Math.max(...chosen.legs.map((x) => x.odds)),
    objectiveScore: chosen.obj,
    strategy: "edge_band",
    roundQuality,
  };
}

/**
 * Dedicated Book 10 (Over 3.5) builder: strictly isolated from the primary Book 10 button
 * and all other book targets. Picks ONLY Over 3.5 legs using full Poisson, calibration,
 * RNG-brain, twin-pattern, league-goal, and line-move analysis — maximum 3 legs, >= 10x odds.
 */
export function buildBook10Over35Plan(
  upcomingMatches: VirtualUpcomingMatch[],
  opts?: {
    nowMs?: number;
    preferredRoundId?: string;
    excludedRoundIds?: Set<string>;
    excludedMatchIds?: Set<string>;
    minOdds?: number;
    maxLegs?: number;
    calibration?: BookCalibrationProfile;
    rngBrain?: VirtualRngBrain;
    provider?: "pawa" | "bang";
  },
): Book100WavePlan | null {
  const nowMs = opts?.nowMs ?? Date.now();

  const byWave = new Map<string, VirtualUpcomingMatch[]>();
  for (const m of upcomingMatches) {
    if (opts?.excludedRoundIds?.has(m.roundId)) continue;
    if (opts?.excludedMatchIds?.has(m.id)) continue;
    const arr = byWave.get(m.roundId) ?? [];
    arr.push(m);
    byWave.set(m.roundId, arr);
  }

  const waveEntries = [...byWave.entries()]
    .map(([roundId, matches]) => ({
      roundId,
      matches,
      startMs: Math.min(...matches.map(parseStartMs).filter((t) => t > 0)),
    }))
    .filter((w) => Number.isFinite(w.startMs) && w.startMs > nowMs + 15_000)
    .sort((a, b) => a.startMs - b.startMs);

  const comfortableWaves = waveEntries.filter((w) => w.startMs >= nowMs + 25_000);
  const poolWaves = comfortableWaves.length > 0 ? comfortableWaves : waveEntries;

  const plans: Book100WavePlan[] = [];
  for (const w of poolWaves) {
    const plan = solveBook10Over35Wave(w.matches, opts);
    if (plan) plans.push(plan);
  }
  if (plans.length === 0) return null;

  // Prefer the requested round if valid, otherwise best objective across open simultaneous waves
  plans.sort((a, b) => {
    if (opts?.preferredRoundId) {
      const ap = a.roundId === opts.preferredRoundId ? 1 : 0;
      const bp = b.roundId === opts.preferredRoundId ? 1 : 0;
      if (ap !== bp) return bp - ap;
    }
    return b.objectiveScore - a.objectiveScore;
  });
  return plans[0];
}

export function buildBook10Over35WavePlan(
  waveMatches: VirtualUpcomingMatch[],
  opts?: {
    minOdds?: number;
    maxLegs?: number;
    calibration?: BookCalibrationProfile;
    rngBrain?: VirtualRngBrain;
    provider?: "pawa" | "bang";
  },
): Book100WavePlan | null {
  return solveBook10Over35Wave(waveMatches, opts);
}

export interface SaferStepDownResult {
  legs: BangBookSelectionInput[];
  totalOdds: number;
  summary: string;
  changedMatchId: string;
  roundQuality: RoundQualityAssessment;
}

/**
 * Upgrades the single riskiest leg in a slip to a safer real priced market on the same match
 * (e.g. Home (1) -> DC 1X, Away (2) -> DC X2, DC 12 -> Over 1.5, Over 3.5 -> Over 2.5,
 * Under 1.5 -> Under 2.5, NG -> Under 3.5, HT/FT 1/1 -> Home (1)), or drops it if no upgrade exists.
 */
export function buildSaferStepDownPlan(
  legs: BangBookSelectionInput[],
  upcomingMatches: VirtualUpcomingMatch[],
  calibration?: BookCalibrationProfile,
): SaferStepDownResult | null {
  if (!legs || legs.length === 0) return null;
  const matchById = new Map(upcomingMatches.map((m) => [m.id, m]));

  const riskScore = (leg: BangBookSelectionInput): number => {
    const mid = String(leg.marketId || "");
    const oid = String(leg.outcomeId || "");
    const spec = String(leg.specifiers || "");
    let w = leg.odds || 1;
    if (mid === "21") w *= 1.35; // Exact Goals
    else if (mid === "37") w *= 1.3; // Win & O/U
    else if (mid === "47") w *= 1.28; // HT/FT
    else if (mid === "18" && oid === "13" && spec.includes("1.5")) w *= 1.25; // Under 1.5
    else if (mid === "29" && oid === "76") w *= 1.2; // NG
    else if (mid === "1" && (oid === "1" || oid === "3")) w *= 1.15; // Straight 1/2
    else if (mid === "10" && oid === "10") w *= 1.08; // DC 12
    return w;
  };

  let riskIdx = 0;
  let maxRisk = -1;
  for (let i = 0; i < legs.length; i += 1) {
    const r = riskScore(legs[i]);
    if (r > maxRisk) {
      maxRisk = r;
      riskIdx = i;
    }
  }

  const target = legs[riskIdx];
  const m = matchById.get(target.matchId);
  const mid = String(target.marketId || "");
  const oid = String(target.outcomeId || "");
  const spec = String(target.specifiers || "");
  const origOdds = legs.reduce((acc, l) => acc * (l.odds || 1), 1);

  const findTotal = (line: string) => m?.totals?.find((t) => t.line === line);
  let upgraded: BangBookSelectionInput | null = null;

  if (m) {
    const makeLeg = (
      marketId: string,
      outcomeId: string,
      specifiers: string,
      label: string,
      odds: number,
    ): BangBookSelectionInput => ({
      ...target,
      marketId,
      outcomeId,
      specifiers,
      label,
      odds: Math.round(odds * 100) / 100,
    });

    if (mid === "1" && oid === "1" && m.doubleChance?.dc1X && m.doubleChance.dc1X > 1.02) {
      upgraded = makeLeg("10", "9", "", "DC 1X", m.doubleChance.dc1X);
    } else if (mid === "1" && oid === "3" && m.doubleChance?.dcX2 && m.doubleChance.dcX2 > 1.02) {
      upgraded = makeLeg("10", "11", "", "DC X2", m.doubleChance.dcX2);
    } else if (mid === "10" && oid === "10") {
      const o15 = findTotal("1.5")?.over;
      if (o15 && o15 > 1.02) upgraded = makeLeg("18", "12", "total=1.5&", "Over 1.5", o15);
    } else if (mid === "18" && oid === "12" && spec.includes("3.5")) {
      const o25 = findTotal("2.5")?.over;
      if (o25 && o25 > 1.02) upgraded = makeLeg("18", "12", "total=2.5&", "Over 2.5", o25);
    } else if (mid === "18" && oid === "12" && spec.includes("2.5")) {
      const o15 = findTotal("1.5")?.over;
      if (o15 && o15 > 1.02) upgraded = makeLeg("18", "12", "total=1.5&", "Over 1.5", o15);
    } else if (mid === "18" && oid === "13" && spec.includes("1.5")) {
      const u25 = findTotal("2.5")?.under;
      if (u25 && u25 > 1.02) upgraded = makeLeg("18", "13", "total=2.5&", "Under 2.5", u25);
    } else if (mid === "18" && oid === "13" && spec.includes("2.5")) {
      const u35 = findTotal("3.5")?.under;
      if (u35 && u35 > 1.02) upgraded = makeLeg("18", "13", "total=3.5&", "Under 3.5", u35);
    } else if (mid === "29" && oid === "74") {
      const o15 = findTotal("1.5")?.over;
      if (o15 && o15 > 1.02) upgraded = makeLeg("18", "12", "total=1.5&", "Over 1.5", o15);
    } else if (mid === "29" && oid === "76") {
      const u35 = findTotal("3.5")?.under;
      if (u35 && u35 > 1.02) upgraded = makeLeg("18", "13", "total=3.5&", "Under 3.5", u35);
    } else if (mid === "47" && oid === "418" && m.odds1X2?.home) {
      upgraded = makeLeg("1", "1", "", "Home (1)", m.odds1X2.home);
    } else if (mid === "47" && oid === "434" && m.odds1X2?.away) {
      upgraded = makeLeg("1", "3", "", "Away (2)", m.odds1X2.away);
    }
  }

  let nextLegs: BangBookSelectionInput[];
  let summary: string;

  if (upgraded && (upgraded.odds ?? 99) < (target.odds ?? 99)) {
    nextLegs = legs.map((l, i) => (i === riskIdx ? upgraded! : l));
    const newOdds = Math.round(nextLegs.reduce((acc, l) => acc * (l.odds ?? 1), 1) * 100) / 100;
    summary = `Swapped ${target.label} → ${upgraded.label} (${origOdds.toFixed(2)}x → ${newOdds.toFixed(2)}x)`;
  } else if (legs.length >= 2) {
    nextLegs = legs.filter((_, i) => i !== riskIdx);
    const newOdds = Math.round(nextLegs.reduce((acc, l) => acc * (l.odds ?? 1), 1) * 100) / 100;
    summary = `Dropped ${target.label} (${origOdds.toFixed(2)}x → ${newOdds.toFixed(2)}x)`;
  } else {
    return null;
  }

  const totalOdds = Math.round(nextLegs.reduce((acc, l) => acc * (l.odds ?? 1), 1) * 100) / 100;
  const estWinProbPct = Math.round(
    nextLegs.reduce((p, l) => {
      const lo = l.odds ?? 1;
      return p * (lo > 1.01 ? clamp(1 / (lo * 1.06), 0.05, 0.92) : 0.5);
    }, 1) * 1000,
  ) / 10;
  const marketKeys = nextLegs.map((l) => {
    const lm = String(l.marketId || "");
    const lo = String(l.outcomeId || "");
    if (lm === "10" && lo === "10") return "dc12";
    if (lm === "1" && lo === "1") return "home";
    if (lm === "1" && lo === "3") return "away";
    return lm;
  });

  const roundQuality = evaluateRoundQuality({
    legsCount: nextLegs.length,
    totalOdds,
    winProbPct: estWinProbPct,
    targetOdds: Math.max(1.5, totalOdds),
    marketKeys,
    leagueNames: nextLegs.map((l) => l.leagueName || ""),
    calibration,
  });

  return {
    legs: nextLegs,
    totalOdds,
    summary,
    changedMatchId: target.matchId,
    roundQuality,
  };
}

export interface InsuranceSplitPlan {
  backupLegs: BangBookSelectionInput[];
  backupOdds: number;
  summary: string;
  roundQuality: RoundQualityAssessment;
}

/**
 * Generates a hedged 4x-6x backup slip from a high-odds slip (e.g. 10x Big) by upgrading or
 * dropping up to 2 highest-risk legs so a 1-leg miss still finishes in profit.
 */
export function buildInsuranceSplitPlan(
  legs: BangBookSelectionInput[],
  upcomingMatches: VirtualUpcomingMatch[],
  calibration?: BookCalibrationProfile,
): InsuranceSplitPlan | null {
  if (!legs || legs.length < 2) return null;
  let curLegs = [...legs];
  const notes: string[] = [];
  let lastQuality: RoundQualityAssessment | null = null;

  for (let step = 0; step < 2; step += 1) {
    const curOdds = curLegs.reduce((acc, l) => acc * (l.odds ?? 1), 1);
    if (step >= 1 && curOdds <= 6.2) break;
    const next = buildSaferStepDownPlan(curLegs, upcomingMatches, calibration);
    if (!next || next.legs.length === 0) break;
    curLegs = next.legs;
    lastQuality = next.roundQuality;
    notes.push(next.summary.replace(/\s*\([^)]*\)\s*$/, ""));
    if (next.totalOdds <= 6.2) break;
  }

  if (notes.length === 0 || !lastQuality) return null;
  const backupOdds = Math.round(curLegs.reduce((acc, l) => acc * (l.odds ?? 1), 1) * 100) / 100;
  return {
    backupLegs: curLegs,
    backupOdds,
    summary: notes.join(" + "),
    roundQuality: lastQuality,
  };
}

export function buildShadowStrategyPlans(
  upcomingMatches: VirtualUpcomingMatch[],
  opts: {
    nowMs?: number;
    targetOdds: number;
    minOdds: number;
    mode: Book100Mode;
    calibration?: BookCalibrationProfile;
    rngBrain?: VirtualRngBrain;
    learnedPenaltyMap?: Record<string, number>;
    roundId?: string;
    provider?: "pawa" | "bang";
  },
): {
  roundId: string;
  roundName: string;
  startTimeIso: string;
  plans: Partial<Record<BookStrategyId, Book100WavePlan>>;
} | null {
  const nowMs = opts.nowMs ?? Date.now();
  const byWave = new Map<string, VirtualUpcomingMatch[]>();
  for (const m of upcomingMatches) {
    if (opts.roundId && m.roundId !== opts.roundId) continue;
    const arr = byWave.get(m.roundId) ?? [];
    arr.push(m);
    byWave.set(m.roundId, arr);
  }
  const waveEntries = [...byWave.entries()]
    .map(([roundId, matches]) => ({
      roundId,
      matches,
      startMs: Math.min(...matches.map(parseStartMs).filter((t) => t > 0)),
    }))
    .filter((w) => Number.isFinite(w.startMs) && w.startMs > nowMs + 15_000)
    .sort((a, b) => a.startMs - b.startMs);

  const chosenWave = waveEntries.find((w) => w.startMs >= nowMs + 25_000) ?? waveEntries[0];
  if (!chosenWave) return null;

  const ctx: BookPlanContext = {
    provider: opts.provider,
    calibration: opts.calibration,
    rngBrain: opts.rngBrain,
    learnedPenaltyMap: opts.learnedPenaltyMap,
  };
  const plans: Partial<Record<BookStrategyId, Book100WavePlan>> = {};
  for (const sid of BOOK_STRATEGY_IDS) {
    const p = solveSingleWave(
      chosenWave.matches,
      opts.targetOdds,
      opts.minOdds,
      opts.mode,
      ctx,
      sid,
    );
    if (p) plans[sid] = p;
  }
  if (Object.keys(plans).length === 0) return null;
  const first = chosenWave.matches[0];
  return {
    roundId: first.roundId,
    roundName: first.roundName,
    startTimeIso: first.matchStartIso || first.roundStartIso,
    plans,
  };
}

export function buildBook100WavePlan(
  waveMatches: VirtualUpcomingMatch[],
  opts?: {
    targetOdds?: number;
    minOdds?: number;
    mode?: Book100Mode;
    calibration?: BookCalibrationProfile;
    rngBrain?: VirtualRngBrain;
    provider?: "pawa" | "bang";
  },
): Book100WavePlan | null {
  return solveSingleWave(
    waveMatches,
    opts?.targetOdds ?? TARGET_ODDS_BUFFER,
    opts?.minOdds ?? MIN_ODDS_FLOOR,
    opts?.mode ?? "low",
    { provider: opts?.provider, calibration: opts?.calibration, rngBrain: opts?.rngBrain },
  );
}

function convertArchivedSettledToVirtualWave(
  roundId: string,
  roundName: string,
  startTimeIso: string,
  settledMatches: ArchivedSettledMatchInput[],
): VirtualUpcomingMatch[] {
  const virtualWave: VirtualUpcomingMatch[] = [];
  for (const m of settledMatches) {
    if (!m.poissonModel || !m.preOdds1X2) continue;
    const totals: VirtualUpcomingMatch["totals"] = [];
    const pushTot = (line: string, p: { over: number; under: number } | null | undefined) => {
      if (!p) return;
      const invO = 1 / p.over;
      const invU = 1 / p.under;
      const sum = invO + invU;
      totals.push({
        line,
        over: p.over,
        under: p.under,
        overProbPct: sum > 0 ? Math.round((invO / sum) * 1000) / 10 : 50,
      });
    };
    pushTot("1.5", m.preOddsO15);
    pushTot("2.5", m.preOddsOu25);
    pushTot("3.5", m.preOddsO35);

    const htFt: VirtualUpcomingMatch["htFt"] = [];
    if (m.preOddsHtFt) {
      for (const [codeStr, odd] of Object.entries(m.preOddsHtFt)) {
        const code = codeStr as HtFtCode;
        if (typeof odd !== "number" || !Number.isFinite(odd) || odd <= 1.01) continue;
        const p = m.poissonModel.htFtProbs?.[code] ?? 0;
        htFt.push({
          code,
          priceId: `${m.eventId}:${code}`,
          odds: odd,
          engineProbPct: p,
          blendedProbPct: p,
          leagueHistPct: p,
          edgePct: Math.round((p - (1 / odd) * 100) * 10) / 10,
          fairOdds: p > 0.2 ? Math.round((100 / p) * 100) / 100 : 99,
        });
      }
    }

    const invH = 1 / m.preOdds1X2.home;
    const invD = 1 / m.preOdds1X2.draw;
    const invA = 1 / m.preOdds1X2.away;
    const invSum = invH + invD + invA;

    virtualWave.push({
      id: m.eventId,
      seasonId: m.leagueId,
      roundId,
      roundName,
      roundStartIso: startTimeIso,
      roundEndIso: startTimeIso,
      matchStartIso: startTimeIso,
      matchdayUrl: "https://www.bangbet.com/ng/virtual",
      leagueId: m.leagueId,
      leagueName: m.leagueName,
      regionName: m.leagueName,
      homeTeam: m.homeTeam,
      awayTeam: m.awayTeam,
      fixture: `${m.homeTeam} vs ${m.awayTeam}`,
      odds1X2: m.preOdds1X2,
      probs1X2:
        invSum > 0
          ? {
              home: Math.round((invH / invSum) * 1000) / 10,
              draw: Math.round((invD / invSum) * 1000) / 10,
              away: Math.round((invA / invSum) * 1000) / 10,
            }
          : null,
      doubleChance: m.preOddsDc ?? null,
      btts: m.preOddsBtts
        ? {
            yes: m.preOddsBtts.yes,
            no: m.preOddsBtts.no,
            yesProbPct:
              ((1 / m.preOddsBtts.yes) / (1 / m.preOddsBtts.yes + 1 / m.preOddsBtts.no)) * 100,
          }
        : null,
      totals,
      htFt,
      topHtFt: null,
      topComeback: null,
      comebackScore: 0,
      scoringRating: m.poissonModel.lambdaTotal,
      leagueComebackPct: 4.5,
      homeAvgGoals: m.poissonModel.lambdaHome,
      awayAvgGoals: m.poissonModel.lambdaAway,
      homeComebackCount: 0,
      awayComebackCount: 0,
      homeLeadsLost: 0,
      awayLeadsLost: 0,
      homeStanding: null,
      awayStanding: null,
      recentH2H: [],
      thesis: "",
      poissonModel: m.poissonModel,
      preMatchTraits: m.preMatchTraits,
      fullOddsBest100: m.fullOddsBest100 ?? null,
      tttPicks: m.tttPicks ?? null,
    });
  }
  return virtualWave;
}

export function buildBook100FromArchivedSettled(
  roundId: string,
  roundName: string,
  startTimeIso: string,
  settledMatches: ArchivedSettledMatchInput[],
  opts?: {
    targetOdds?: number;
    minOdds?: number;
    mode?: Book100Mode;
    calibration?: BookCalibrationProfile;
    rngBrain?: VirtualRngBrain;
    provider?: "pawa" | "bang";
  },
): Book100WavePlan | null {
  const virtualWave = convertArchivedSettledToVirtualWave(
    roundId,
    roundName,
    startTimeIso,
    settledMatches,
  );
  return solveSingleWave(
    virtualWave,
    opts?.targetOdds ?? TARGET_ODDS_BUFFER,
    opts?.minOdds ?? MIN_ODDS_FLOOR,
    opts?.mode ?? "low",
    { provider: opts?.provider, calibration: opts?.calibration, rngBrain: opts?.rngBrain },
  );
}

export function buildBook10Over35FromArchivedSettled(
  roundId: string,
  roundName: string,
  startTimeIso: string,
  settledMatches: ArchivedSettledMatchInput[],
  opts?: {
    minOdds?: number;
    maxLegs?: number;
    calibration?: BookCalibrationProfile;
    rngBrain?: VirtualRngBrain;
    provider?: "pawa" | "bang";
  },
): Book100WavePlan | null {
  const virtualWave = convertArchivedSettledToVirtualWave(
    roundId,
    roundName,
    startTimeIso,
    settledMatches,
  );
  return solveBook10Over35Wave(virtualWave, {
    minOdds: opts?.minOdds ?? 10,
    maxLegs: opts?.maxLegs ?? 3,
    calibration: opts?.calibration,
    rngBrain: opts?.rngBrain,
    provider: opts?.provider,
  });
}

function parseSpecNum(spec: string | undefined, key: string): number | null {
  const m = String(spec ?? "").match(new RegExp(`${key}=([-0-9.]+)`, "i"));
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function evaluateLegOutcome(
  leg: BangBookSelectionInput,
  htHome: number,
  htAway: number,
  ftHome: number,
  ftAway: number,
  htFtCodeRaw?: string,
): boolean | null {
  const tot = ftHome + ftAway;
  const htTot = htHome + htAway;
  const shTot = tot - htTot;
  const mid = String(leg.marketId ?? "").trim();
  const oid = String(leg.outcomeId ?? "").trim();
  const spec = leg.specifiers ?? "";
  const lbl = String(leg.label ?? "").toLowerCase();

  const ftRes = ftHome > ftAway ? "1" : ftHome === ftAway ? "X" : "2";
  const htRes = htHome > htAway ? "1" : htHome === htAway ? "X" : "2";
  const htFtCode = htFtCodeRaw || `${htRes}/${ftRes}`;

  switch (mid) {
    case "1":
      if (oid === "1") return ftHome > ftAway;
      if (oid === "2") return ftHome === ftAway;
      if (oid === "3") return ftAway > ftHome;
      return null;
    case "10":
      if (oid === "9") return ftHome >= ftAway;
      if (oid === "10") return ftHome !== ftAway;
      if (oid === "11") return ftAway >= ftHome;
      return null;
    case "29":
      if (oid === "74") return ftHome > 0 && ftAway > 0;
      if (oid === "76") return ftHome === 0 || ftAway === 0;
      return null;
    case "18": {
      const ln = parseSpecNum(spec, "total");
      if (ln === null) return null;
      if (oid === "12") return tot > ln;
      if (oid === "13") return tot < ln;
      return null;
    }
    case "19": {
      const ln = parseSpecNum(spec, "total");
      if (ln === null) return null;
      if (oid === "12") return ftHome > ln;
      if (oid === "13") return ftHome < ln;
      return null;
    }
    case "20": {
      const ln = parseSpecNum(spec, "total");
      if (ln === null) return null;
      if (oid === "12") return ftAway > ln;
      if (oid === "13") return ftAway < ln;
      return null;
    }
    case "68": {
      const ln = parseSpecNum(spec, "total");
      if (ln === null) return null;
      if (oid === "12") return htTot > ln;
      if (oid === "13") return htTot < ln;
      return null;
    }
    case "14": {
      const m = String(spec).match(/hcp=(\d+):(\d+)/i);
      if (!m) return null;
      const diff = ftHome + Number(m[1]) - Number(m[2]) - ftAway;
      if (oid === "1711") return diff > 0;
      if (oid === "1712") return diff === 0;
      if (oid === "1713") return diff < 0;
      return null;
    }
    case "16": {
      const hcp = parseSpecNum(spec, "hcp");
      if (hcp === null) return null;
      if (oid === "1714") return ftHome + hcp > ftAway;
      if (oid === "1715") return ftAway - hcp > ftHome;
      return null;
    }
    case "66": {
      const hcp = parseSpecNum(spec, "hcp");
      if (hcp === null) return null;
      if (oid === "1714") return htHome + hcp > htAway;
      if (oid === "1715") return htAway - hcp > htHome;
      return null;
    }
    case "199": {
      if (lbl.includes("other")) {
        return ftHome > 3 || ftAway > 3;
      }
      const m = lbl.match(/(\d+):(\d+)/);
      if (!m) return null;
      return ftHome === Number(m[1]) && ftAway === Number(m[2]);
    }
    case "21":
    case "23":
    case "24": {
      const val = mid === "21" ? tot : mid === "23" ? ftHome : ftAway;
      const plus = lbl.match(/(\d+)\+/);
      if (plus) return val >= Number(plus[1]);
      const exact = lbl.match(/(\d+)\s*$/);
      if (exact) return val === Number(exact[1]);
      return null;
    }
    case "60":
      if (oid === "1") return htHome > htAway;
      if (oid === "2") return htHome === htAway;
      if (oid === "3") return htAway > htHome;
      return null;
    case "63":
      if (oid === "9") return htHome >= htAway;
      if (oid === "10") return htHome !== htAway;
      if (oid === "11") return htAway >= htHome;
      return null;
    case "52":
      if (oid === "436") return htTot > shTot;
      if (oid === "438") return shTot > htTot;
      if (oid === "440") return htTot === shTot;
      return null;
    case "30":
      if (oid === "784") return ftHome === 0 && ftAway === 0;
      if (oid === "788") return ftHome > 0 && ftAway === 0;
      if (oid === "790") return ftHome === 0 && ftAway > 0;
      if (oid === "792") return ftHome > 0 && ftAway > 0;
      return null;
    case "37": {
      const ln = parseSpecNum(spec, "total");
      if (ln === null) return null;
      if (oid === "794") return ftHome > ftAway && tot < ln;
      if (oid === "796") return ftHome > ftAway && tot > ln;
      if (oid === "798") return ftHome === ftAway && tot < ln;
      if (oid === "800") return ftHome === ftAway && tot > ln;
      if (oid === "802") return ftAway > ftHome && tot < ln;
      if (oid === "804") return ftAway > ftHome && tot > ln;
      return null;
    }
    case "47": {
      const code = HTFT_CODE_BY_OUTCOME_ID[oid];
      if (!code) return null;
      return htFtCode === code;
    }
    default:
      return null;
  }
}

export function gradeBook100Leg(
  leg: BangBookSelectionInput,
  settled:
    | { htHome: number; htAway: number; ftHome: number; ftAway: number; htFtCode?: string }
    | undefined,
): Book100RoundLegResult {
  const base: Book100RoundLegResult = {
    matchId: leg.matchId,
    marketId: leg.marketId,
    outcomeId: leg.outcomeId,
    specifiers: leg.specifiers ?? "",
    label: leg.label || leg.outcomeId,
    fixture: leg.fixture || leg.matchId,
    leagueName: leg.leagueName || "V-Football",
    odds: typeof leg.odds === "number" && Number.isFinite(leg.odds) ? Math.round(leg.odds * 100) / 100 : 1,
    status: "pending",
  };
  if (!settled) return base;

  const won = evaluateLegOutcome(
    leg,
    settled.htHome,
    settled.htAway,
    settled.ftHome,
    settled.ftAway,
    settled.htFtCode,
  );
  const actualDetail = `FT ${settled.ftHome}-${settled.ftAway} (HT ${settled.htHome}-${settled.htAway})`;
  return {
    ...base,
    status: won === true ? "hit" : won === false ? "miss" : "pending",
    htHome: settled.htHome,
    htAway: settled.htAway,
    ftHome: settled.ftHome,
    ftAway: settled.ftAway,
    actualDetail,
  };
}
