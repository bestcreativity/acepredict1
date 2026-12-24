import type { BookedTradeRecord } from "./booked-history";
import type { ExchangeQuoteItem } from "./confluence-compounder-api";
import type { VipAllExchangesResponse } from "./vip-api";

export interface CorrectScoreCell {
  score: string;
  homeGoals: number;
  awayGoals: number;
  probPct: number;
  fairOdds: number;
  sbOdds: number | null;
  b9Odds: number | null;
  bestOdds: number;
  bestExchange: "SportyBet" | "betPawa" | "1xBet" | "Bet9ja" | null;
  edgePct: number;
}

export interface CorrectScoreFixtureItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  topScore: string;
  topSelection: string;
  topOdds: number;
  topFairOdds: number;
  topProbPct: number;
  topEdgePct: number;
  bestExchange: "SportyBet" | "betPawa" | "1xBet" | "Bet9ja" | null;
  xgLabel: string;
  dutchCluster: Array<{
    score: string;
    odds: number;
    probPct: number;
    bestExchange: "SportyBet" | "betPawa" | "1xBet" | "Bet9ja" | null;
  }>;
  dutchHitPct: number;
  dutchCombinedOdds: number;
  dutchRoiPct: number;
  scores12: CorrectScoreCell[];
  quotes: ExchangeQuoteItem[];
  thesis: string;
}

export interface CorrectScoreDeskResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalFixtures: number;
    positiveEvFixtures: number;
    profitableDutchCount: number;
    maxSingleOdds: number;
    avgDutchRoiPct: number;
  };
  items: CorrectScoreFixtureItem[];
}

export type ComboCategory = "WIN_OVER" | "WIN_GG" | "DC_OVER" | "DC_GG";

export interface ComboEdgeItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: ComboCategory;
  categoryLabel: string;
  market: string;
  selection: string;
  tier: "SWEET-SPOT LOCK" | "VALUE COMBO" | "HIGH PAYOUT";
  probPct: number;
  fairOdds: number;
  bestOdds: number;
  valueEdgePct: number;
  fitScore: number;
  bestExchange: "SportyBet" | "betPawa" | "1xBet" | "Bet9ja" | null;
  xgLabel: string;
  quotes: ExchangeQuoteItem[];
  signals: string[];
  thesis: string;
}

export interface ComboEdgeDeskResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalSetups: number;
    winOverCount: number;
    winGgCount: number;
    dcOverCount: number;
    dcGgCount: number;
    positiveEvCount: number;
    avgOdds: number;
  };
  items: ComboEdgeItem[];
}

export type CornersCardsCategory = "CORNERS_OU" | "CORNERS_1X2" | "CARDS_OU";

export interface CornersCardsItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: CornersCardsCategory;
  categoryLabel: string;
  market: string;
  selection: string;
  tier: "SOFT-LINE EDGE" | "TEMPO PLAY" | "HIGH-CONVICTION";
  projectedStat: string;
  probPct: number;
  fairOdds: number;
  bestOdds: number;
  valueEdgePct: number;
  fitScore: number;
  bestExchange: "SportyBet" | "betPawa" | "1xBet" | "Bet9ja" | null;
  quotes: ExchangeQuoteItem[];
  signals: string[];
  thesis: string;
}

export interface CornersCardsDeskResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalSetups: number;
    cornersOuCount: number;
    corners1x2Count: number;
    cardsOuCount: number;
    positiveEvCount: number;
    avgOdds: number;
  };
  items: CornersCardsItem[];
}

export type VipBookingWithHistory = VipAllExchangesResponse & {
  historyRecord?: BookedTradeRecord | null;
};

async function readJsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      (data && typeof data.error === "string" && data.error) ||
        `Request failed (${res.status})`,
    );
  }
  return data as T;
}

export async function fetchCorrectScoreDesk(
  forceRefresh = false,
): Promise<CorrectScoreDeskResponse> {
  const res = await fetch(
    `/api/correct-score${forceRefresh ? "?refresh=1" : ""}`,
  );
  return readJsonOrThrow<CorrectScoreDeskResponse>(res);
}

export async function bookCorrectScorePicks(params: {
  selections: Array<{ itemId: string; score?: string }>;
  stakeNgn?: number;
  sourceLabel?: string;
}): Promise<VipBookingWithHistory> {
  const res = await fetch("/api/correct-score/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return readJsonOrThrow<VipBookingWithHistory>(res);
}

export async function fetchComboEdgeDesk(
  forceRefresh = false,
): Promise<ComboEdgeDeskResponse> {
  const res = await fetch(`/api/combo-edge${forceRefresh ? "?refresh=1" : ""}`);
  return readJsonOrThrow<ComboEdgeDeskResponse>(res);
}

export async function bookComboEdgePicks(params: {
  itemIds: string[];
  stakeNgn?: number;
  sourceLabel?: string;
}): Promise<VipBookingWithHistory> {
  const res = await fetch("/api/combo-edge/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return readJsonOrThrow<VipBookingWithHistory>(res);
}

export async function fetchCornersCardsDesk(
  forceRefresh = false,
): Promise<CornersCardsDeskResponse> {
  const res = await fetch(
    `/api/corners-cards${forceRefresh ? "?refresh=1" : ""}`,
  );
  return readJsonOrThrow<CornersCardsDeskResponse>(res);
}

export async function bookCornersCardsPicks(params: {
  itemIds: string[];
  stakeNgn?: number;
  sourceLabel?: string;
}): Promise<VipBookingWithHistory> {
  const res = await fetch("/api/corners-cards/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return readJsonOrThrow<VipBookingWithHistory>(res);
}
