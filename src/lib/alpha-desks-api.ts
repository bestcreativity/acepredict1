import { getClientTodayWindow } from "./today-filter";
import type { ExchangeQuoteItem, MultiExchangeBookResult } from "./confluence-compounder-api";
import type { BookmakerName } from "./trading-api";

export type HighOddsCategory =
  | "WIN_GG"
  | "WIN_OVER"
  | "HT_FT"
  | "SHARP_UNDERDOG";

export interface HighOddsAlphaItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: HighOddsCategory;
  categoryLabel: string;
  market: string;
  selection: string;
  tier: "ALPHA LOCK" | "STEAM LONGSHOT" | "COMBO EDGE";
  alphaScore: number;
  winProbPct: number;
  fairOdds: number;
  bestOdds: number;
  valueEdgePct: number;
  bestExchange: BookmakerName | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  signals: string[];
  thesis: string;
}

export interface HighOddsAlphaResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalAlphaPicks: number;
    alphaLocksCount: number;
    winComboCount: number;
    htFtLongshotCount: number;
    underdogSteamCount: number;
    maxSingleOdds: number;
    avgOdds: number;
  };
  items: HighOddsAlphaItem[];
}

export type ValueEdgeCategory = "1X2" | "OVER_UNDER" | "BTTS" | "DOUBLE_CHANCE";

export interface ValueEdgeItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  category: ValueEdgeCategory;
  market: string;
  selection: string;
  tier: "MAX +EV" | "SHARP +EV" | "VALUE +EV";
  fairProbPct: number;
  fairOdds: number;
  bestOdds: number;
  medianOdds: number;
  edgePct: number;
  kellyStakePct: number;
  bestExchange: BookmakerName | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  backingSources: string[];
  thesis: string;
}

export interface ValueEdgeResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalValueEdges: number;
    maxEvCount: number;
    sharpEvCount: number;
    avgEdgePct: number;
    topEdgePct: number;
    avgOdds: number;
  };
  items: ValueEdgeItem[];
}

export type FastSettleCategory =
  | "IN_PLAY_NOW"
  | "HT_OVER_05"
  | "HT_OVER_15"
  | "IMMINENT_KICKOFF";

export interface FastSettleItem {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  liveScore: string | null;
  matchClock: string | null;
  category: FastSettleCategory;
  settleWindow: "IN-PLAY (< 35m)" | "45M HALF-TIME" | "FAST KICKOFF";
  market: string;
  selection: string;
  confidencePct: number;
  fairOdds: number;
  bestOdds: number;
  edgePct: number | null;
  bestExchange: BookmakerName | null;
  exchangesVerifiedCount: number;
  quotes: ExchangeQuoteItem[];
  pressureSummary: string;
  thesis: string;
}

export interface FastSettleResponse {
  generatedAt: string;
  todayDateKey: string;
  summary: {
    totalFastPicks: number;
    inPlayNowCount: number;
    halfTimeOverCount: number;
    imminentKickoffCount: number;
    avgConfidencePct: number;
    avgOdds: number;
  };
  items: FastSettleItem[];
}

export async function fetchHighOddsAlphaApi(
  forceRefresh = false,
): Promise<HighOddsAlphaResponse> {
  const res = await fetch(`/api/high-odds-alpha${forceRefresh ? "?refresh=1" : ""}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || "Failed to load High-Odds Alpha scan.");
  return data;
}

export async function bookHighOddsAlphaApi(params: {
  itemIds: string[];
  stakeNgn: number;
  sourceLabel?: string;
}): Promise<MultiExchangeBookResult> {
  const res = await fetch("/api/high-odds-alpha/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...params, todayWindow: getClientTodayWindow() }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || "Failed to generate High-Odds Alpha codes.");
  return data;
}

export async function fetchValueEdgeApi(
  forceRefresh = false,
): Promise<ValueEdgeResponse> {
  const res = await fetch(`/api/value-edge${forceRefresh ? "?refresh=1" : ""}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || "Failed to load Value-Edge scan.");
  return data;
}

export async function bookValueEdgeApi(params: {
  itemIds: string[];
  stakeNgn: number;
  sourceLabel?: string;
}): Promise<MultiExchangeBookResult> {
  const res = await fetch("/api/value-edge/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...params, todayWindow: getClientTodayWindow() }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || "Failed to generate Value-Edge codes.");
  return data;
}

export async function fetchFastSettleApi(
  forceRefresh = false,
): Promise<FastSettleResponse> {
  const res = await fetch(`/api/fast-settle${forceRefresh ? "?refresh=1" : ""}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || "Failed to load Fast-Settle scan.");
  return data;
}

export async function bookFastSettleApi(params: {
  itemIds: string[];
  stakeNgn: number;
  sourceLabel?: string;
}): Promise<MultiExchangeBookResult> {
  const res = await fetch("/api/fast-settle/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...params, todayWindow: getClientTodayWindow() }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || "Failed to generate Fast-Settle codes.");
  return data;
}
