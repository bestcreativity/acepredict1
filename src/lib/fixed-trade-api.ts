import type { UpstreamBookmaker } from "./exchange-labels";
import { getClientTodayWindow } from "./today-filter";
import type { VipAllExchangesResponse } from "./vip-api";

export interface FixedFactorDetail {
  id: string;
  label: string;
  score: number;
  maxScore: number;
  triggered: boolean;
  evidence: string;
}

export interface FixedExchangeQuote {
  bookmaker: UpstreamBookmaker;
  odds: number | null;
  available: boolean;
  isLive: boolean;
}

export interface FixedTradeSuspect {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  isLive: boolean;
  suspicionScore: number;
  riskTier: "CRITICAL" | "HIGH" | "WATCH";
  confidencePct: number;
  suspectedPattern: string;
  suspectedMarket: string;
  suspectedSelection: string;
  alternativeAngle: string;
  dropPct: number;
  openOdds: number | null;
  currentOdds: number | null;
  bookmakerPct: number | null;
  bookmakerRatio: string | null;
  pinnacleConfirmed: boolean;
  lateSteam: boolean;
  crossExchangeSpreadPct: number;
  drawOdds: number | null;
  topHtFtCode: string | null;
  forensicSummary: string;
  factors: FixedFactorDetail[];
  quotes: FixedExchangeQuote[];
  bestExchange: UpstreamBookmaker | null;
  bestOdds: number | null;
}

export interface FixedTradeResponse {
  generatedAt: string;
  summary: {
    totalScanned: number;
    flaggedCount: number;
    criticalCount: number;
    highRiskCount: number;
    multiExchangeVerifiedCount: number;
    avgSuspicionScore: number;
    maxDropPct: number;
  };
  suspects: FixedTradeSuspect[];
}

export async function fetchFixedTradesApi(
  forceRefresh = false,
): Promise<FixedTradeResponse> {
  const res = await fetch(
    `/api/fixed-trade${forceRefresh ? "?refresh=1" : ""}`,
  );
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      payload?.error || "Failed to scan fixed-trade anomaly signals.",
    );
  }
  return payload as FixedTradeResponse;
}

export async function bookFixedTradeApi(params: {
  suspectId: string;
  stakeNgn: number;
}): Promise<VipAllExchangesResponse> {
  const res = await fetch("/api/fixed-trade/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...params,
      todayWindow: getClientTodayWindow(),
    }),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      payload?.error || "Failed to book flagged trade across exchanges.",
    );
  }
  return payload as VipAllExchangesResponse;
}
