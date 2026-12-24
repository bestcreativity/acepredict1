import fs from "node:fs";
import path from "node:path";
import type {
  ScrapedPaidTip,
  TipsterMarketType,
  TipsterRecentResult,
  TipsterSourceKey,
  TipsterTier,
} from "./tipstar-service.ts";

export type TrackingVerdict = "EXACT_HIT" | "DIRECTION_HIT" | "MISS" | "PENDING";

export interface TrackedTipsterPrediction {
  key: string; // `${source}:${tipId}`
  source: TipsterSourceKey;
  tipId: string;
  tipUrl: string;
  tipsterName: string;
  tipsterSlug: string;
  tipsterUrl: string;
  tipsterTier: TipsterTier;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffIso: string;
  kickoffDisplay: string;
  trackingDate: string; // YYYY-MM-DD match date
  marketType: TipsterMarketType;
  bettingTypeRaw: string;
  predictedPick: string;
  predictedSource: "Model" | "Gemini Deep Decode";
  predictedConfidence: number;
  estimatedOdds: string;
  capturedAt: string;
  status: "pending" | "opened";
  revealedPick: string | null;
  revealedOdds: string | null;
  matchScore: string | null;
  tipsterOutcome: "WIN" | "LOST" | "DRAW" | "OTHER" | null;
  openedAt: string | null;
  lastCheckedAt: string | null;
  matchVerdict: TrackingVerdict;
  verdictDetail: string;
}

export interface TrackerSummaryStats {
  totalTracked: number;
  pendingCount: number;
  openedCount: number;
  exactHits: number;
  directionHits: number;
  misses: number;
  accuracyPct: number | null;
  exactMatchPct: number | null;
  tipsterWinsWhenRight: number;
}

export interface TrackerDateSummary {
  date: string;
  total: number;
  opened: number;
  hits: number;
  misses: number;
  pending: number;
}

export interface TrackerResponsePayload {
  source: TipsterSourceKey;
  selectedDate: string | null;
  availableDates: TrackerDateSummary[];
  summary: TrackerSummaryStats;
  records: TrackedTipsterPrediction[];
  newlyOpenedCount?: number;
  checkedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), "data");
const TRACKER_FILE = path.join(DATA_DIR, "tipster-tracker.json");
const MAX_STORED_RECORDS = 700;

let storeLoaded = false;
const storeMap = new Map<string, TrackedTipsterPrediction>();

export function deriveTrackingDate(
  kickoffIso: string,
  kickoffDisplay: string,
  capturedAt: string,
): string {
  const isoMatch = kickoffIso?.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];

  const dispMatch = kickoffDisplay?.match(/\b(\d{2})-(\d{2})\b/);
  const fallbackYear = capturedAt?.match(/^(\d{4})/)?.[1] ?? new Date().toISOString().slice(0, 4);
  if (dispMatch) {
    return `${fallbackYear}-${dispMatch[1]}-${dispMatch[2]}`;
  }

  const capMatch = capturedAt?.match(/^(\d{4}-\d{2}-\d{2})/);
  return capMatch ? capMatch[1] : new Date().toISOString().slice(0, 10);
}

function ensureLoaded(): void {
  if (storeLoaded) return;
  storeLoaded = true;
  try {
    if (!fs.existsSync(TRACKER_FILE)) return;
    const raw = fs.readFileSync(TRACKER_FILE, "utf8");
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as { records?: TrackedTipsterPrediction[] };
    if (Array.isArray(parsed.records)) {
      for (const rec of parsed.records) {
        if (rec && typeof rec.key === "string" && rec.tipId) {
          if (!rec.trackingDate) {
            rec.trackingDate = deriveTrackingDate(
              rec.kickoffIso ?? "",
              rec.kickoffDisplay ?? "",
              rec.capturedAt ?? "",
            );
          }
          storeMap.set(rec.key, rec);
        }
      }
    }
  } catch {
    // Start fresh if store cannot be read
  }
}

function persistStore(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const sorted = Array.from(storeMap.values()).sort(
      (a, b) => new Date(b.capturedAt).getTime() - new Date(a.capturedAt).getTime(),
    );
    const trimmed = sorted.slice(0, MAX_STORED_RECORDS);
    if (trimmed.length < sorted.length) {
      storeMap.clear();
      for (const r of trimmed) storeMap.set(r.key, r);
    }
    const tmpFile = `${TRACKER_FILE}.tmp`;
    fs.writeFileSync(
      tmpFile,
      JSON.stringify({ updatedAt: new Date().toISOString(), records: trimmed }, null, 2),
      "utf8",
    );
    fs.renameSync(tmpFile, TRACKER_FILE);
  } catch {
    // Non-fatal in read-only runtimes; in-memory store still stays active
  }
}

function normalizeTeamStr(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(fc|sc|ac|as|fk|sk|bk|ik|cd|ud|sd|ca|sv|tsv|vfl|vfb|ssc|us|rc|cf|afc|club|deportivo|sporting)\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function teamMatchScore(aRaw: string, bRaw: string): number {
  const a = normalizeTeamStr(aRaw);
  const b = normalizeTeamStr(bRaw);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return 0.9;
  const tokA = a.split(" ").filter((t) => t.length >= 2);
  const tokB = b.split(" ").filter((t) => t.length >= 2);
  if (tokA.length === 0 || tokB.length === 0) return 0;
  let hits = 0;
  for (const t of tokA) {
    if (tokB.includes(t)) hits++;
  }
  return hits / Math.max(tokA.length, tokB.length);
}

function splitFixtureTeams(fixture: string): [string, string] | null {
  const parts = fixture.split(/\s+vs\.?\s+|\s+-\s+|\s+@\s+/i);
  if (parts.length < 2) return null;
  const home = parts[0]?.trim();
  const away = parts.slice(1).join(" ").trim();
  if (!home || !away) return null;
  return [home, away];
}

function fixturesMatch(
  homeA: string,
  awayA: string,
  fixtureB: string,
): boolean {
  const splitB = splitFixtureTeams(fixtureB);
  if (!splitB) {
    const normFix = normalizeTeamStr(fixtureB);
    const h = normalizeTeamStr(homeA);
    const a = normalizeTeamStr(awayA);
    return Boolean(h && a && normFix.includes(h) && normFix.includes(a));
  }
  const [homeB, awayB] = splitB;
  const hSim = teamMatchScore(homeA, homeB);
  const aSim = teamMatchScore(awayA, awayB);
  return hSim >= 0.65 && aSim >= 0.65;
}

function tipstersMatch(
  aName: string,
  aSlug: string,
  bName: string,
): boolean {
  const sA = aSlug.trim().toLowerCase();
  const nA = aName.trim().toLowerCase().replace(/\s+/g, " ");
  const nB = bName.trim().toLowerCase().replace(/\s+/g, " ");
  if (nA && nB && (nA === nB || nA.includes(nB) || nB.includes(nA))) return true;
  if (sA && nB && sA.replace(/-/g, " ") === nB) return true;
  return false;
}

function isHalfTimeStr(s: string): boolean {
  const l = s.toLowerCase();
  return /\b(1h|ht|h\.t\.?|half\s*time|first\s*half|1st\s*half)\b/.test(l) || l.includes("h.t");
}

function marketsCompatible(
  trackedMarket: TipsterMarketType,
  trackedRaw: string,
  resultBettingType: string,
  revealedPick: string,
): boolean {
  const trackedHt = trackedMarket.includes("HT") || isHalfTimeStr(trackedRaw);
  const resHt = isHalfTimeStr(resultBettingType) || isHalfTimeStr(revealedPick);
  if (trackedHt !== resHt) return false;

  const r = resultBettingType.toLowerCase();
  const rp = revealedPick.toLowerCase();
  if (trackedMarket.startsWith("Total Goal")) {
    return (
      r.includes("total") ||
      r.includes("over") ||
      r.includes("under") ||
      r.includes("goal") ||
      rp.includes("over") ||
      rp.includes("under") ||
      r === "full time" // soccertipsters summary label sometimes omits sub-type
    );
  }
  if (trackedMarket.startsWith("Asian Handicap")) {
    return (
      r.includes("asian") ||
      r.includes("handicap") ||
      /[+-]\d+(?:\.\d+)?/.test(rp) ||
      rp.includes("ah") ||
      r === "full time"
    );
  }
  if (trackedMarket.startsWith("1X2")) {
    return (
      r.includes("fixed") ||
      r.includes("1x2") ||
      r.includes("odds") ||
      r === "full time" ||
      !rp.includes("over")
    );
  }
  return true;
}

interface ParsedAngle {
  kind: "total" | "handicap" | "1x2" | "unknown";
  direction: "over" | "under" | "home" | "away" | "draw" | "unknown";
  line: number | null;
}

function parsePickAngle(
  pickRaw: string,
  homeTeam: string,
  awayTeam: string,
  marketHint: TipsterMarketType,
): ParsedAngle {
  const text = pickRaw.trim();
  const lower = text.toLowerCase();

  // Over / Under detection
  const ouMatch = lower.match(/\b(over|under|o\/u|ov|un)\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (ouMatch || /\b(over|under)\b/.test(lower)) {
    const dir = /\b(under|un)\b/.test(lower) ? "under" : "over";
    const numMatch = lower.match(/([0-9]+(?:\.[0-9]+)?)/);
    const line = numMatch ? parseFloat(numMatch[1]) : null;
    return {
      kind: "total",
      direction: dir,
      line: line !== null && Number.isFinite(line) ? line : null,
    };
  }

  // Asian Handicap or spread notation (e.g. "Benfica -0.75 AH", "Arsenal -1", "+0.25", "DNB", "0:1/4")
  const spreadMatch = lower.match(/([+-]?\d+(?:\.\d+)?)\s*(?:ah|asian|hdp|hc)?\b/);
  const hasAhHint =
    marketHint.startsWith("Asian Handicap") ||
    lower.includes("ah") ||
    lower.includes("hdp") ||
    lower.includes("dnb") ||
    lower.includes("draw no bet") ||
    /[+-]\s*\d+(?:\.\d+)?/.test(lower) ||
    /\b0\.0\b/.test(lower);

  const cleanTeamText = lower
    .replace(/\b(1h|ht|ft|ah|win|lead|draw|dnb|home|away|pick|asian handicap|goals?)\b/gi, " ")
    .replace(/[+-]?\d+(?:\.\d+)?/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let side: ParsedAngle["direction"] = "unknown";
  const hSim = cleanTeamText ? teamMatchScore(cleanTeamText, homeTeam) : 0;
  const aSim = cleanTeamText ? teamMatchScore(cleanTeamText, awayTeam) : 0;

  if (/\bdraw\b|^x$/i.test(lower) && !lower.includes("draw no bet")) {
    side = "draw";
  } else if (/\bhome\b|^1$/i.test(lower) || lower.startsWith("1 ")) {
    side = "home";
  } else if (/\baway\b|^2$/i.test(lower) || lower.startsWith("2 ")) {
    side = "away";
  } else if (hSim >= 0.45 && hSim >= aSim) {
    side = "home";
  } else if (aSim >= 0.45 && aSim > hSim) {
    side = "away";
  }

  if (hasAhHint && side !== "draw") {
    let line: number | null = null;
    if (lower.includes("dnb") || lower.includes("draw no bet")) {
      line = 0;
    } else if (spreadMatch) {
      const n = parseFloat(spreadMatch[1]);
      if (Number.isFinite(n) && Math.abs(n) <= 6) line = n;
    }
    return {
      kind: "handicap",
      direction: side,
      line,
    };
  }

  if (side !== "unknown") {
    return {
      kind: "1x2",
      direction: side,
      line: null,
    };
  }

  return { kind: "unknown", direction: "unknown", line: null };
}

export function evaluatePickMatch(
  predictedPick: string,
  revealedPick: string,
  homeTeam: string,
  awayTeam: string,
  marketType: TipsterMarketType,
): { verdict: TrackingVerdict; detail: string } {
  if (!revealedPick.trim()) {
    return { verdict: "PENDING", detail: "Waiting for tipster to reveal pick." };
  }

  const pred = parsePickAngle(predictedPick, homeTeam, awayTeam, marketType);
  const rev = parsePickAngle(revealedPick, homeTeam, awayTeam, marketType);

  if (pred.direction === "unknown" || rev.direction === "unknown") {
    const pNorm = normalizeTeamStr(predictedPick);
    const rNorm = normalizeTeamStr(revealedPick);
    if (pNorm && rNorm && (pNorm === rNorm || pNorm.includes(rNorm) || rNorm.includes(pNorm))) {
      return {
        verdict: "EXACT_HIT",
        detail: `Predicted "${predictedPick}" matched revealed "${revealedPick}".`,
      };
    }
    return {
      verdict: "MISS",
      detail: `Predicted "${predictedPick}" vs tipster's "${revealedPick}".`,
    };
  }

  if (pred.direction !== rev.direction) {
    return {
      verdict: "MISS",
      detail: `Predicted ${pred.direction.toUpperCase()} ("${predictedPick}") vs tipster's ${rev.direction.toUpperCase()} ("${revealedPick}").`,
    };
  }

  // Same direction! Check line precision for totals and handicaps
  if (
    (pred.kind === "total" || pred.kind === "handicap") &&
    pred.line !== null &&
    rev.line !== null
  ) {
    const diff = Math.abs(pred.line - rev.line);
    if (diff <= 0.25) {
      return {
        verdict: "EXACT_HIT",
        detail:
          diff === 0
            ? `Exact pick & line match (${revealedPick}).`
            : `Matched side & within quarter-line (${predictedPick} vs ${revealedPick}).`,
      };
    }
    return {
      verdict: "DIRECTION_HIT",
      detail: `Same side (${pred.direction.toUpperCase()}) with different line (${predictedPick} vs ${revealedPick}).`,
    };
  }

  return {
    verdict: "EXACT_HIT",
    detail: `Matched tipster pick ("${predictedPick}" ≈ "${revealedPick}").`,
  };
}

export function recordPredictedTips(
  source: TipsterSourceKey,
  tips: ScrapedPaidTip[],
): void {
  if (tips.length === 0) return;
  ensureLoaded();
  let changed = false;
  const nowIso = new Date().toISOString();

  for (const tip of tips) {
    const key = `${source}:${tip.id}`;
    const existing = storeMap.get(key);
    if (!existing) {
      storeMap.set(key, {
        key,
        source,
        tipId: tip.id,
        tipUrl: tip.tipUrl,
        tipsterName: tip.tipsterName,
        tipsterSlug: tip.tipsterSlug,
        tipsterUrl: tip.tipsterUrl,
        tipsterTier: tip.tipsterTier,
        fixture: tip.fixture,
        homeTeam: tip.homeTeam,
        awayTeam: tip.awayTeam,
        league: tip.league,
        kickoffIso: tip.kickoffIso,
        kickoffDisplay: tip.kickoffDisplay,
        trackingDate: deriveTrackingDate(tip.kickoffIso, tip.kickoffDisplay, nowIso),
        marketType: tip.marketType,
        bettingTypeRaw: tip.bettingTypeRaw,
        predictedPick: tip.decodedPick,
        predictedSource: "Model",
        predictedConfidence: tip.decodedConfidence,
        estimatedOdds: tip.estimatedOdds,
        capturedAt: nowIso,
        status: "pending",
        revealedPick: null,
        revealedOdds: null,
        matchScore: null,
        tipsterOutcome: null,
        openedAt: null,
        lastCheckedAt: null,
        matchVerdict: "PENDING",
        verdictDetail: "Locked before kickoff · awaiting tipster reveal after match",
      });
      changed = true;
    } else if (existing.status === "pending") {
      // Keep original capturedAt and upgrade model prediction before reveal if not yet deep-decoded
      if (existing.predictedSource === "Model") {
        if (
          existing.predictedPick !== tip.decodedPick ||
          existing.predictedConfidence !== tip.decodedConfidence
        ) {
          existing.predictedPick = tip.decodedPick;
          existing.predictedConfidence = tip.decodedConfidence;
          existing.estimatedOdds = tip.estimatedOdds;
          changed = true;
        }
      }
      if (!existing.tipsterUrl && tip.tipsterUrl) {
        existing.tipsterUrl = tip.tipsterUrl;
        changed = true;
      }
      if (!existing.trackingDate) {
        existing.trackingDate = deriveTrackingDate(
          tip.kickoffIso,
          tip.kickoffDisplay,
          existing.capturedAt,
        );
        changed = true;
      }
    }
  }

  if (changed) persistStore();
}

export function recordDeepDecodePrediction(
  source: TipsterSourceKey,
  tipId: string,
  decodedPick: string,
  confidencePct: number,
  estimatedOdds: string,
): void {
  ensureLoaded();
  const key = `${source}:${tipId}`;
  const existing = storeMap.get(key);
  if (!existing || existing.status !== "pending") return;

  existing.predictedPick = decodedPick;
  existing.predictedConfidence = confidencePct;
  existing.estimatedOdds = estimatedOdds;
  existing.predictedSource = "Gemini Deep Decode";
  persistStore();
}

export function reconcileTrackedWithRecentResults(
  source: TipsterSourceKey,
  recentResults: TipsterRecentResult[],
): number {
  if (recentResults.length === 0) return 0;
  ensureLoaded();

  const nowIso = new Date().toISOString();
  let newlyOpened = 0;

  for (const rec of storeMap.values()) {
    if (rec.source !== source || rec.status === "opened") continue;

    // 1. Exact tipId match from tipster profile tperformance-result table
    let matchRow = recentResults.find(
      (r) =>
        Boolean(r.revealedPick?.trim()) &&
        Boolean(r.tipId) &&
        r.tipId === rec.tipId,
    );

    // 2. Fallback to tipster + fixture + market match from global results table
    if (!matchRow) {
      matchRow = recentResults.find(
        (r) =>
          Boolean(r.revealedPick?.trim()) &&
          tipstersMatch(rec.tipsterName, rec.tipsterSlug, r.tipsterName) &&
          fixturesMatch(rec.homeTeam, rec.awayTeam, r.fixture) &&
          marketsCompatible(rec.marketType, rec.bettingTypeRaw, r.bettingType, r.revealedPick),
      );
    }

    if (!matchRow) continue;

    const evaluated = evaluatePickMatch(
      rec.predictedPick,
      matchRow.revealedPick,
      rec.homeTeam,
      rec.awayTeam,
      rec.marketType,
    );

    rec.status = "opened";
    rec.revealedPick = matchRow.revealedPick;
    rec.revealedOdds = matchRow.odds || null;
    rec.matchScore = matchRow.score || null;
    rec.tipsterOutcome = matchRow.result;
    rec.openedAt = nowIso;
    rec.lastCheckedAt = nowIso;
    rec.matchVerdict = evaluated.verdict;
    rec.verdictDetail = evaluated.detail;
    newlyOpened++;
  }

  if (newlyOpened > 0) persistStore();
  return newlyOpened;
}

export function markOpenedFromTipPage(
  rec: TrackedTipsterPrediction,
  revealedPick: string,
  revealedOdds: string | null,
  matchScore: string | null,
  tipsterOutcome: TrackedTipsterPrediction["tipsterOutcome"],
): boolean {
  if (!revealedPick.trim()) return false;
  const nowIso = new Date().toISOString();
  const evaluated = evaluatePickMatch(
    rec.predictedPick,
    revealedPick,
    rec.homeTeam,
    rec.awayTeam,
    rec.marketType,
  );
  rec.status = "opened";
  rec.revealedPick = revealedPick.trim();
  rec.revealedOdds = revealedOdds;
  rec.matchScore = matchScore;
  rec.tipsterOutcome = tipsterOutcome;
  rec.openedAt = nowIso;
  rec.lastCheckedAt = nowIso;
  rec.matchVerdict = evaluated.verdict;
  rec.verdictDetail = evaluated.detail;
  persistStore();
  return true;
}

export function touchCheckedTimestamp(keys: string[]): void {
  ensureLoaded();
  const nowIso = new Date().toISOString();
  let changed = false;
  for (const k of keys) {
    const rec = storeMap.get(k);
    if (rec && rec.status === "pending") {
      rec.lastCheckedAt = nowIso;
      changed = true;
    }
  }
  if (changed) persistStore();
}

export function getTrackerSnapshot(
  source: TipsterSourceKey,
  newlyOpenedCount?: number,
  dateFilter?: string | null,
): TrackerResponsePayload {
  ensureLoaded();
  const normalizedDate =
    typeof dateFilter === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter.trim())
      ? dateFilter.trim()
      : null;

  const allSourceRecords = Array.from(storeMap.values())
    .filter((r) => r.source === source)
    .sort((a, b) => new Date(b.capturedAt).getTime() - new Date(a.capturedAt).getTime());

  const dateMap = new Map<string, TrackerDateSummary>();
  for (const r of allSourceRecords) {
    const d = r.trackingDate || deriveTrackingDate(r.kickoffIso, r.kickoffDisplay, r.capturedAt);
    let bucket = dateMap.get(d);
    if (!bucket) {
      bucket = { date: d, total: 0, opened: 0, hits: 0, misses: 0, pending: 0 };
      dateMap.set(d, bucket);
    }
    bucket.total++;
    if (r.status === "opened") {
      bucket.opened++;
      if (r.matchVerdict === "EXACT_HIT" || r.matchVerdict === "DIRECTION_HIT") {
        bucket.hits++;
      } else if (r.matchVerdict === "MISS") {
        bucket.misses++;
      }
    } else {
      bucket.pending++;
    }
  }

  const availableDates = Array.from(dateMap.values()).sort((a, b) =>
    b.date.localeCompare(a.date),
  );

  const records = normalizedDate
    ? allSourceRecords.filter((r) => r.trackingDate === normalizedDate)
    : allSourceRecords;

  let pendingCount = 0;
  let openedCount = 0;
  let exactHits = 0;
  let directionHits = 0;
  let misses = 0;
  let tipsterWinsWhenRight = 0;

  for (const r of records) {
    if (r.status === "opened") {
      openedCount++;
      if (r.matchVerdict === "EXACT_HIT") {
        exactHits++;
        if (r.tipsterOutcome === "WIN") tipsterWinsWhenRight++;
      } else if (r.matchVerdict === "DIRECTION_HIT") {
        directionHits++;
        if (r.tipsterOutcome === "WIN") tipsterWinsWhenRight++;
      } else if (r.matchVerdict === "MISS") {
        misses++;
      }
    } else {
      pendingCount++;
    }
  }

  const totalRight = exactHits + directionHits;
  const accuracyPct =
    openedCount > 0 ? Math.round((totalRight / openedCount) * 1000) / 10 : null;
  const exactMatchPct =
    openedCount > 0 ? Math.round((exactHits / openedCount) * 1000) / 10 : null;

  return {
    source,
    selectedDate: normalizedDate,
    availableDates,
    summary: {
      totalTracked: records.length,
      pendingCount,
      openedCount,
      exactHits,
      directionHits,
      misses,
      accuracyPct,
      exactMatchPct,
      tipsterWinsWhenRight,
    },
    records,
    newlyOpenedCount,
    checkedAt: new Date().toISOString(),
  };
}

export interface TrackerTipsterStat {
  hits: number;
  misses: number;
  tipsterWins: number;
  tipsterLosses: number;
  hitRatePct: number;
  overCount: number;
  underCount: number;
  ahHomeCount: number;
  ahAwayCount: number;
  home1x2Count: number;
  draw1x2Count: number;
  away1x2Count: number;
}

export interface TrackerCalibrationFeedback {
  openedTotal: number;
  marketHitRates: Record<string, { hits: number; total: number; hitRatePct: number }>;
  tipsterStats: Map<string, TrackerTipsterStat>;
  overBias: number; // positive if Over picks occurred/won more than Under picks
  ahHomeBias: number; // positive if tipsters picked Home AH more than Away AH
  draw1x2Rate: number;
  away1x2Rate: number;
}

export function getTrackerCalibrationFeedback(source: TipsterSourceKey): TrackerCalibrationFeedback {
  ensureLoaded();
  const marketAcc: Record<string, { hits: number; total: number }> = {};
  const tipsterStats = new Map<string, TrackerTipsterStat>();

  let openedTotal = 0;
  let overTotal = 0;
  let underTotal = 0;
  let ahHomeTotal = 0;
  let ahAwayTotal = 0;
  let home1x2Total = 0;
  let draw1x2Total = 0;
  let away1x2Total = 0;

  for (const r of storeMap.values()) {
    if (r.source !== source || r.status !== "opened") continue;
    openedTotal += 1;

    const isHit = r.matchVerdict === "EXACT_HIT" || r.matchVerdict === "DIRECTION_HIT";
    const mEntry = marketAcc[r.marketType] ?? { hits: 0, total: 0 };
    mEntry.total += 1;
    if (isHit) mEntry.hits += 1;
    marketAcc[r.marketType] = mEntry;

    const slugKey = r.tipsterSlug || r.tipsterName.toLowerCase();
    const tEntry: TrackerTipsterStat = tipsterStats.get(slugKey) ?? {
      hits: 0,
      misses: 0,
      tipsterWins: 0,
      tipsterLosses: 0,
      hitRatePct: 50,
      overCount: 0,
      underCount: 0,
      ahHomeCount: 0,
      ahAwayCount: 0,
      home1x2Count: 0,
      draw1x2Count: 0,
      away1x2Count: 0,
    };
    if (isHit) tEntry.hits += 1;
    else if (r.matchVerdict === "MISS") tEntry.misses += 1;
    if (r.tipsterOutcome === "WIN") tEntry.tipsterWins += 1;
    else if (r.tipsterOutcome === "LOST") tEntry.tipsterLosses += 1;
    const tTotal = tEntry.hits + tEntry.misses;
    tEntry.hitRatePct = tTotal > 0 ? Math.round((tEntry.hits / tTotal) * 1000) / 10 : 50;

    const revLower = (r.revealedPick ?? "").toLowerCase().trim();
    if (revLower.includes("over")) {
      overTotal += 1;
      tEntry.overCount += 1;
    } else if (revLower.includes("under")) {
      underTotal += 1;
      tEntry.underCount += 1;
    } else if (r.marketType === "1X2 Full Time") {
      if (revLower === "draw" || revLower === "x") {
        draw1x2Total += 1;
        tEntry.draw1x2Count += 1;
      } else if (revLower === "away" || teamMatchScore(revLower, r.awayTeam) > teamMatchScore(revLower, r.homeTeam)) {
        away1x2Total += 1;
        tEntry.away1x2Count += 1;
      } else {
        home1x2Total += 1;
        tEntry.home1x2Count += 1;
      }
    } else if (r.marketType === "Asian Handicap FT") {
      const cleanTeam = revLower.replace(/\s+[+-]?\d+(?:\.\d+)?\s*(ah)?$/i, "").trim();
      const hScore = teamMatchScore(cleanTeam, r.homeTeam);
      const aScore = teamMatchScore(cleanTeam, r.awayTeam);
      if (hScore > aScore) {
        ahHomeTotal += 1;
        tEntry.ahHomeCount += 1;
      } else if (aScore > hScore) {
        ahAwayTotal += 1;
        tEntry.ahAwayCount += 1;
      }
    }

    tipsterStats.set(slugKey, tEntry);
    if (r.tipsterName) {
      tipsterStats.set(r.tipsterName.toLowerCase(), tEntry);
    }
  }

  const marketHitRates: Record<string, { hits: number; total: number; hitRatePct: number }> = {};
  for (const [mkt, acc] of Object.entries(marketAcc)) {
    marketHitRates[mkt] = {
      hits: acc.hits,
      total: acc.total,
      hitRatePct: acc.total > 0 ? Math.round((acc.hits / acc.total) * 1000) / 10 : 50,
    };
  }

  const totalGoalOutcomes = overTotal + underTotal;
  const overBias =
    totalGoalOutcomes >= 4 ? (overTotal - underTotal) / totalGoalOutcomes : 0;

  const ahTotal = ahHomeTotal + ahAwayTotal;
  const ahHomeBias = ahTotal >= 4 ? (ahHomeTotal - ahAwayTotal) / ahTotal : 0;

  const total1x2 = home1x2Total + draw1x2Total + away1x2Total;
  const draw1x2Rate = total1x2 >= 4 ? draw1x2Total / total1x2 : 0.28;
  const away1x2Rate = total1x2 >= 4 ? away1x2Total / total1x2 : 0.32;

  return {
    openedTotal,
    marketHitRates,
    tipsterStats,
    overBias,
    ahHomeBias,
    draw1x2Rate,
    away1x2Rate,
  };
}
