import { getClientTodayWindow } from "./today-filter";

export type BookmakerName = "SportyBet" | "Bet9ja" | "betPawa" | "1xBet";

export interface BackToLayPair {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffIso: string;
  kickoffDisplay: string;
  isLive: boolean;
  marketCategory: string;
  selectionLabel: string;
  backBookmaker: BookmakerName;
  backOdds: number;
  allBackQuotes: Array<{ bookmaker: BookmakerName; odds: number }>;
  hedgeBookmaker: BookmakerName | null;
  hedgeSelectionLabel: string | null;
  hedgeOdds: number | null;
  syntheticLayOdds: number | null;
  syntheticRoiPct: number | null;
  breakEvenLay2Pct: number;
  suggestedLayOdds: number;
  defaultBackStakeNgn: number;
  defaultLayStakeNgn: number;
  defaultLayLiabilityNgn: number;
  defaultNetProfitNgn: number;
  isInstantArb: boolean;
}

export interface BackToLayScanResponse {
  generatedAt: string;
  cachedAt: string;
  summary: {
    sportyEventsCount: number;
    bet9jaEventsCount: number;
    betPawaEventsCount: number;
    xbEventsCount: number;
    matchedFixturesCount: number;
    instantArbCount: number;
    liveCount: number;
    bestSpreadPct: number;
    totalPairs: number;
  };
  pairs: BackToLayPair[];
}

export interface BookedTicketCode {
  bookmaker: BookmakerName;
  status: "booked" | "direct-link" | "unavailable";
  shareCode: string | null;
  shareUrl: string | null;
  mobileUrl: string | null;
  odds: number | null;
  stakeNgn: number;
  outcomeLabel: string;
  marketLabel: string;
  error: string | null;
}

export interface BookBackToLayResponse {
  pairId: string;
  fixture: string;
  selectionLabel: string;
  backTicket: BookedTicketCode;
  hedgeTicket: BookedTicketCode | null;
  generatedAt: string;
}

export interface LiveMatchStats {
  attacksHome: number | null;
  attacksAway: number | null;
  dangerousHome: number | null;
  dangerousAway: number | null;
  possessionHome: number | null;
  possessionAway: number | null;
  shotsOnHome: number | null;
  shotsOnAway: number | null;
  cornersHome: number | null;
  cornersAway: number | null;
}

export interface LiveTradingAlternativePick {
  marketLabel: string;
  outcomeLabel: string;
  confidencePct: number;
  bestBookmaker: BookmakerName;
  bestOdds: number;
  bookmakersCount: number;
}

export interface LiveTradingSignal {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  liveScore: string;
  matchClock: string;
  matchPeriod: string;
  stats: LiveMatchStats | null;
  marketLabel: string;
  outcomeLabel: string;
  confidencePct: number;
  consensusFairOdds: number;
  edgePct: number;
  bestBookmaker: BookmakerName;
  bestOdds: number;
  signalStrength: "STRONG BUY" | "BUY" | "VALUE EDGE";
  signalReason: string;
  bookmakers: BookmakerName[];
  quotes: Array<{ bookmaker: BookmakerName; odds: number }>;
  runnerUps: LiveTradingAlternativePick[];
  updatedAt: string;
}

export interface LiveTradingScanResponse {
  generatedAt: string;
  refreshIntervalSec: number;
  summary: {
    sportyLiveCount: number;
    bet9jaLiveCount: number;
    betPawaLiveCount: number;
    xbLiveCount: number;
    activeLiveFixtures: number;
    strongSignalsCount: number;
    multiBookFixtures: number;
  };
  signals: LiveTradingSignal[];
}

export interface LiveTradeExecutionResponse {
  predictionId: string;
  fixture: string;
  liveScore: string;
  matchClock: string;
  marketLabel: string;
  outcomeLabel: string;
  confidencePct: number;
  stakeNgn: number;
  bookedCount: number;
  codesReadyCount: number;
  tickets: BookedTicketCode[];
  generatedAt: string;
}

export interface BackToLayMetrics {
  layStake: number;
  layLiability: number;
  profitIfWins: number;
  profitIfLoses: number;
  guaranteedRoiPct: number;
  breakEvenLayOdds: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function computeBackToLayMetrics(params: {
  backOdds: number;
  backStakeNgn: number;
  layOdds: number;
  commissionPct: number;
}): BackToLayMetrics {
  const bOdds = Math.max(1.01, params.backOdds);
  const bStake = Math.max(0, params.backStakeNgn);
  const lOdds = Math.max(1.01, params.layOdds);
  const c = Math.max(0, Math.min(0.25, params.commissionPct / 100));

  const denom = Math.max(0.01, lOdds - c);
  const layStake = round2((bStake * bOdds) / denom);
  const layLiability = round2(layStake * (lOdds - 1));
  const profitIfWins = round2(bStake * (bOdds - 1) - layLiability);
  const profitIfLoses = round2(layStake * (1 - c) - bStake);
  const totalCapital = bStake + layLiability;
  const minProfit = Math.min(profitIfWins, profitIfLoses);
  const guaranteedRoiPct =
    totalCapital > 0 ? round2((minProfit / totalCapital) * 100) : 0;
  const breakEvenLayOdds = round3(bOdds * (1 - c) + c);

  return {
    layStake,
    layLiability,
    profitIfWins,
    profitIfLoses,
    guaranteedRoiPct,
    breakEvenLayOdds,
  };
}

export async function fetchBackToLayMarkets(
  forceRefresh = false,
  liveOnly = false,
): Promise<BackToLayScanResponse> {
  const qs = new URLSearchParams();
  if (forceRefresh) qs.set("refresh", "1");
  if (liveOnly) qs.set("live", "1");
  const url = `/api/back-to-lay${qs.toString() ? `?${qs.toString()}` : ""}`;
  const res = await fetch(url);
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || "Failed to load Back-to-Lay markets.");
  }
  return payload as BackToLayScanResponse;
}

export async function bookBackToLayApi(params: {
  pairId: string;
  backStakeNgn: number;
  layStakeNgn?: number;
  includeHedge?: boolean;
}): Promise<BookBackToLayResponse> {
  const res = await fetch("/api/back-to-lay/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...params,
      todayWindow: getClientTodayWindow(),
    }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || "Failed to execute Back-to-Lay ticket.");
  }
  return payload as BookBackToLayResponse;
}

export async function fetchLiveTradingSignals(
  forceRefresh = false,
): Promise<LiveTradingScanResponse> {
  const url = `/api/live-trading${forceRefresh ? "?refresh=1" : ""}`;
  const res = await fetch(url);
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || "Failed to load live in-play signals.");
  }
  return payload as LiveTradingScanResponse;
}

export async function executeLiveTradeApi(params: {
  predictionId: string;
  stakeNgn: number;
}): Promise<LiveTradeExecutionResponse> {
  const res = await fetch("/api/live-trading/trade", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || "Failed to book all live bookmaker codes.");
  }
  return payload as LiveTradeExecutionResponse;
}
