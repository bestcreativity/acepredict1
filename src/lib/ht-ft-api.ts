import { getClientTodayWindow } from "./today-filter";
import type { ExchangeQuoteItem, MultiExchangeBookResult } from "./confluence-compounder-api";
import type { BookmakerName } from "./trading-api";

export type HtFtCode = "1/1" | "X/1" | "2/1" | "1/X" | "X/X" | "2/X" | "1/2" | "X/2" | "2/2";

export type HtFtCategory =
  | "DOMINANT_START"
  | "DRAW_TO_WIN"
  | "COMEBACK_FLIP"
  | "STALEMATE_HOLD";

export interface HtFtMatrixCell {
  code: HtFtCode;
  label: string;
  selection: string;
  probPct: number;
  fairOdds: number;
  sbOdds: number | null;
  b9Odds: number | null;
  bestOdds: number;
  bestExchange: BookmakerName | null;
  edgePct: number;
}

export interface HtFtPickItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: HtFtCategory;
  categoryLabel: string;
  code: HtFtCode;
  market: "HT/FT";
  selection: string;
  tier: "HT/FT LOCK" | "VALUE SURGE" | "COMEBACK SNIPER";
  fitScore: number;
  probPct: number;
  fairOdds: number;
  bestOdds: number;
  valueEdgePct: number;
  htXgSummary: string;
  ftXgSummary: string;
  bestExchange: BookmakerName | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  signals: string[];
  thesis: string;
  matrix9: HtFtMatrixCell[];
}

export interface HtFtDeskResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalSetups: number;
    dominantStartCount: number;
    drawToWinCount: number;
    comebackFlipCount: number;
    stalemateCount: number;
    positiveEvCount: number;
    maxSingleOdds: number;
    avgOdds: number;
  };
  items: HtFtPickItem[];
}

export async function fetchHtFtDeskApi(forceRefresh = false): Promise<HtFtDeskResponse> {
  const res = await fetch(`/api/ht-ft${forceRefresh ? "?refresh=1" : ""}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || "Failed to load HT/FT Desk scan.");
  return data;
}

export async function bookHtFtDeskApi(params: {
  selections: Array<{ itemId: string; code?: HtFtCode }>;
  stakeNgn: number;
  sourceLabel?: string;
}): Promise<MultiExchangeBookResult> {
  const res = await fetch("/api/ht-ft/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...params, todayWindow: getClientTodayWindow() }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || "Failed to generate HT/FT codes.");
  return data;
}
