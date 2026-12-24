import { getClientTodayWindow } from "./today-filter";

export type TipsterSourceKey = "tipstar" | "soccertipsters";
export type TipsterTier = "Exclusive" | "Premium" | "Senior" | "Subscription";
export type TipsterMarketType =
  | "Total Goal FT"
  | "Total Goal HT"
  | "Asian Handicap FT"
  | "Asian Handicap HT"
  | "1X2 Full Time"
  | "1X2 Half Time"
  | "Other";

export interface TipsterRecentResult {
  dateText: string;
  fixture: string;
  league: string;
  bettingType: string;
  revealedPick: string;
  odds: string;
  units: string;
  tipsterName: string;
  tipsterTier: string;
  result: "WIN" | "LOST" | "DRAW" | "OTHER";
  score: string;
}

export interface TipsterTrackRecord {
  tipsterName: string;
  tipsterSlug: string;
  wins: number;
  losses: number;
  unitsNet: number;
  winRatePct: number;
  preferredStyle: string;
  recentCalls: TipsterRecentResult[];
}

export interface ScrapedPaidTip {
  id: string;
  homeTeam: string;
  awayTeam: string;
  fixture: string;
  league: string;
  kickoffIso: string;
  kickoffDisplay: string;
  bettingTypeRaw: string;
  marketType: TipsterMarketType;
  tipsterName: string;
  tipsterSlug: string;
  tipsterUrl: string;
  tipsterTier: TipsterTier;
  priceLabel: string;
  priceUsd: number | null;
  tipUrl: string;
  consensusCount: number;
  matchedEspnId: string | null;
  espnMatched: boolean;
  decodedPick: string;
  decodedConfidence: number;
  estimatedOdds: string;
  decodeSource: "ESPN + Yesterday Calibrated" | "League & Tipster Model";
  decodeBasis: string;
  tipsterRecord: TipsterTrackRecord | null;
  matchedOddsSummary: string | null;
  matchedXgSummary: string | null;
}

export interface TipstarDeepDecode {
  tipId: string;
  generatedAt: string;
  decodedPick: string;
  alternativePick: string;
  confidencePct: number;
  estimatedOdds: string;
  marketLineClue: string;
  tacticalReasoning: string;
  keySignals: string[];
  riskWarning: string;
  citations: Array<{ title: string; uri: string }>;
}

export interface TipstarSlateResponse {
  fetchedAt: string;
  source: string;
  totalTips: number;
  espnMatchedCount: number;
  clusterCount: number;
  tips: ScrapedPaidTip[];
  recentResults: TipsterRecentResult[];
}

async function parseJson(res: Response, fallbackMsg: string): Promise<any> {
  const raw = await res.text();
  let body: any = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    throw new Error(res.ok ? "Tipstar service is starting up." : `${fallbackMsg} (HTTP ${res.status})`);
  }
  if (!res.ok) throw new Error(body?.error || `${fallbackMsg} (${res.status})`);
  return body;
}

export async function fetchTipstarSlateApi(
  forceRefresh = false,
  source: TipsterSourceKey = "tipstar",
): Promise<TipstarSlateResponse> {
  const qs = forceRefresh ? "?refresh=1" : "";
  const basePath = source === "soccertipsters" ? "/api/soccertipsters" : "/api/tipstar";
  const res = await fetch(`${basePath}${qs}`);
  return (await parseJson(res, "Failed to load tipster feed")) as TipstarSlateResponse;
}

export async function deepDecodeTipApi(
  tipId: string,
  forceRefresh = false,
  source: TipsterSourceKey = "tipstar",
): Promise<TipstarDeepDecode> {
  const basePath = source === "soccertipsters" ? "/api/soccertipsters" : "/api/tipstar";
  const res = await fetch(`${basePath}/${encodeURIComponent(tipId)}/decode`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ forceRefresh }),
  });
  return (await parseJson(res, "Failed to deep decode tipster pick")) as TipstarDeepDecode;
}

export interface SportyBetBookedLeg {
  tipId: string;
  fixture: string;
  sportyEventName: string;
  eventId: string;
  league: string;
  tipsterName: string;
  tipsterTier: TipsterTier;
  marketType: TipsterMarketType;
  decodedPick: string;
  confidencePct: number;
  winScore: number;
  sportyMarketDesc: string;
  sportyOutcomeDesc: string;
  sportyOdds: string;
}

export interface SportyBetUnmatchedTip {
  tipId: string;
  fixture: string;
  reason: string;
}

export interface SportyBetBookingResponse {
  shareCode: string;
  shareUrl: string;
  totalOdds: string;
  bookedCount: number;
  totalMatchedAvailable: number;
  totalCandidateMatches: number;
  selectionLabel: string;
  bookedLegs: SportyBetBookedLeg[];
  skippedMatches: SportyBetUnmatchedTip[];
  generatedAt: string;
}

export async function bookTipstarOnSportyBetApi(
  tipIds: string[],
  deepDecodedPicks: Record<string, string>,
  source: TipsterSourceKey = "tipstar",
  deepDecodedConfidences: Record<string, number> = {},
  maxLegs: number | null = null,
): Promise<SportyBetBookingResponse> {
  const basePath = source === "soccertipsters" ? "/api/soccertipsters" : "/api/tipstar";
  const res = await fetch(`${basePath}/sportybet-book`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tipIds,
      deepDecodedPicks,
      deepDecodedConfidences,
      maxLegs,
      todayWindow: getClientTodayWindow(),
    }),
  });
  return (await parseJson(
    res,
    "Failed to generate SportyBet booking code",
  )) as SportyBetBookingResponse;
}

export interface VipMatchBookPayload {
  id: string;
  homeTeam: string;
  awayTeam: string;
  leagueName: string;
  market: string;
  selection: string;
  modelProb: number;
  edgePct: number | null;
  kickoffIso?: string;
  kickoffDisplay?: string;
  isLive?: boolean;
}

export async function bookVipMatchesOnSportyBetApi(
  picks: VipMatchBookPayload[],
): Promise<SportyBetBookingResponse> {
  const res = await fetch("/api/vip/sportybet-book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      picks,
      todayWindow: getClientTodayWindow(),
    }),
  });
  return (await parseJson(
    res,
    "Failed to generate SportyBet booking code",
  )) as SportyBetBookingResponse;
}

export type TrackingVerdict = "EXACT_HIT" | "DIRECTION_HIT" | "MISS" | "PENDING";

export interface TrackedTipsterPrediction {
  key: string;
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
  trackingDate: string;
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

export async function fetchTipsterTrackerApi(
  source: TipsterSourceKey = "tipstar",
  date?: string | null,
): Promise<TrackerResponsePayload> {
  const basePath = source === "soccertipsters" ? "/api/soccertipsters" : "/api/tipstar";
  const qs = date ? `?date=${encodeURIComponent(date)}` : "";
  const res = await fetch(`${basePath}/tracker${qs}`);
  return (await parseJson(res, "Failed to load tipster tracking history")) as TrackerResponsePayload;
}

export async function checkOpenedTipsterMatchesApi(
  source: TipsterSourceKey = "tipstar",
  tipIds?: string[],
  date?: string | null,
): Promise<TrackerResponsePayload> {
  const basePath = source === "soccertipsters" ? "/api/soccertipsters" : "/api/tipstar";
  const res = await fetch(`${basePath}/tracker/check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(tipIds && tipIds.length > 0 ? { tipIds } : {}),
      ...(date ? { date } : {}),
    }),
  });
  return (await parseJson(res, "Failed to check opened tipster matches")) as TrackerResponsePayload;
}
