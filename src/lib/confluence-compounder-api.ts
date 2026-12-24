import { getClientTodayWindow } from "./today-filter";
import type { VipAllExchangesResponse } from "./vip-api";
import type { BookedTradeRecord } from "./booked-history";
import type { BookmakerName } from "./trading-api";

export type CanonicalDirection =
  | "HOME"
  | "AWAY"
  | "DRAW"
  | "DC_1X"
  | "DC_X2"
  | "OVER_15"
  | "OVER_25"
  | "UNDER_25"
  | "BTTS_YES"
  | "OTHER";

export type EngineSourceId =
  | "TIPSTAR ONE"
  | "TIPSTAR TWO"
  | "REAL ODDS"
  | "ESPN MODEL"
  | "FIXED-TRADE";

export interface ExchangeQuoteItem {
  bookmaker: BookmakerName;
  odds: number | null;
  available: boolean;
  isLive: boolean;
}

export interface ConfluenceEngineSignal {
  engine: EngineSourceId;
  pick: string;
  direction: CanonicalDirection;
  confidencePct: number;
  status: "AGREE" | "SUPPORT" | "CONFLICT" | "NEUTRAL";
  detail: string;
}

export interface ConfluenceMatchItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  market: string;
  selection: string;
  direction: CanonicalDirection;
  tier: "4+ LOCK" | "3+ CONSENSUS" | "2+ ALIGNED" | "CONFLICT WATCH";
  alignedEnginesCount: number;
  totalActiveEngines: number;
  conflictDetected: boolean;
  conflictSummary: string | null;
  confluenceScore: number;
  confidencePct: number;
  bestExchange: BookmakerName | null;
  bestOdds: number | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  signals: ConfluenceEngineSignal[];
  thesis: string;
}

export interface ConfluenceDeskResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalScanned: number;
    fourPlusLocks: number;
    threePlusConsensus: number;
    conflictWarnings: number;
    multiExchangeVerified: number;
    topConfluenceScore: number;
  };
  items: ConfluenceMatchItem[];
}

export type SafeMarketCategory =
  | "OVER_15"
  | "DOUBLE_CHANCE"
  | "DNB"
  | "ASIAN_HANDICAP";

export interface SafeCompounderPick {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: SafeMarketCategory;
  categoryLabel: string;
  market: string;
  selection: string;
  safetyScore: number;
  hitProbabilityPct: number;
  confidencePct: number;
  riskGrade: "FORTRESS" | "SHIELD" | "STEADY";
  bestExchange: BookmakerName | null;
  bestOdds: number;
  fairOdds: number;
  edgePct: number | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  backingEngines: string[];
  expectedGoalsTotal: number | null;
  safetyThesis: string;
  riskNote: string;
}

export interface SafeCompounderResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalSafePicks: number;
    fortressCount: number;
    over15Count: number;
    doubleChanceCount: number;
    dnbCount: number;
    asianHandicapCount: number;
    avgHitProbabilityPct: number;
  };
  picks: SafeCompounderPick[];
}

export type MultiExchangeBookResult = VipAllExchangesResponse & {
  historyRecord?: BookedTradeRecord | null;
};

export async function fetchConfluenceDeskApi(
  forceRefresh = false,
): Promise<ConfluenceDeskResponse> {
  const qs = forceRefresh ? "?refresh=1" : "";
  const res = await fetch(`/api/confluence${qs}`);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "Failed to load Confluence Desk scan.");
  }
  return data;
}

export async function bookConfluencePicksApi(params: {
  itemIds: string[];
  stakeNgn: number;
  sourceLabel?: string;
}): Promise<MultiExchangeBookResult> {
  const res = await fetch("/api/confluence/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...params,
      todayWindow: getClientTodayWindow(),
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "Failed to generate Confluence exchange codes.");
  }
  return data;
}

export async function fetchSafeCompounderDeskApi(
  forceRefresh = false,
): Promise<SafeCompounderResponse> {
  const qs = forceRefresh ? "?refresh=1" : "";
  const res = await fetch(`/api/safe-compounder${qs}`);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "Failed to load Safe Compounder scan.");
  }
  return data;
}

export async function bookSafeCompounderPicksApi(params: {
  pickIds: string[];
  stakeNgn: number;
  sourceLabel?: string;
}): Promise<MultiExchangeBookResult> {
  const res = await fetch("/api/safe-compounder/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...params,
      todayWindow: getClientTodayWindow(),
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "Failed to generate Safe Compounder exchange codes.");
  }
  return data;
}
