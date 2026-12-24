import type { SportyBetBookingResponse } from "./tipstar-api";
import { getClientTodayWindow } from "./today-filter";

export type DroppingSourceStatus = "live" | "partial" | "blocked" | "geo-blocked";

export type DroppingMarketType = "1X2" | "Total" | "Asian Handicap" | "Pinnacle Steam";

export type HtFtSpecialCode = "1/2" | "2/1" | "1/X" | "2/X" | "X/X";

export interface HtFtSteamAngle {
  code: HtFtSpecialCode;
  label: string;
  sportySelection: string;
  probPct: number;
  fairOdds: number;
  fitScore: number;
  steamFit: "Strong Fit" | "Value Watch" | "Longshot";
  reason: string;
}

export interface SourceHealthInfo {
  id: string;
  name: string;
  url: string;
  status: DroppingSourceStatus;
  itemCount: number;
  note: string;
}

export interface DroppingOddsPick {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  status: "upcoming" | "live";
  signalType: "priced-drop" | "steam-alert";
  marketType: DroppingMarketType;
  steamedSide: string;
  predictedPick: string;
  alternativePick: string;
  predictionCategory:
    | "Sharp Favorite"
    | "Value Steam"
    | "Total / Line Move"
    | "Longshot Alert"
    | "Pinnacle Steam";
  openOdds: number | null;
  currentOdds: number | null;
  dropPct: number;
  impliedOpenPct: number | null;
  impliedCurrentPct: number | null;
  impliedShiftPct: number | null;
  odds1: number | null;
  oddsX: number | null;
  odds2: number | null;
  bookmakerPct: number | null;
  bookmakerRatio: string | null;
  bestBookmaker: string | null;
  bestOdd: number | null;
  confidencePct: number;
  steamScore: number;
  pinnacleConfirmed: boolean;
  lateSteam: boolean;
  flaggedNote: string | null;
  sources: string[];
  sourceUrl: string | null;
  espnMatched: boolean;
  espnModelProb: number | null;
  espnXgSummary: string | null;
  reasoning: string;
  riskWarning: string | null;
  topHtFtCode: HtFtSpecialCode | null;
  topHtFtProb: number | null;
  topHtFtFairOdds: number | null;
  topHtFtReason: string | null;
  htFtAngles: HtFtSteamAngle[];
}

export interface PinnacleGradedResult {
  id: string;
  kickoffIso: string;
  dateStr: string;
  league: string;
  fixture: string;
  expectedOutcome: string;
  priceShown: number | null;
  priceKickoff: number | null;
  last30mChangePct: number | null;
  lateDrop: boolean;
  result: "won" | "lost" | "push";
  score: string;
  profitShownUnits: number;
}

export interface PinnaclePriceBracketStat {
  label: string;
  wins: number;
  losses: number;
  pushes: number;
  winRatePct: number;
  roiPct: number;
}

export interface PinnacleHistoryStats {
  totalGraded: number;
  wins: number;
  losses: number;
  pushes: number;
  winRatePct: number;
  roiShownPct: number;
  roiKickoffPct: number;
  lateDropCount: number;
  lateDropWinRatePct: number;
  earlyDropWinRatePct: number;
  continuingSteamWinRatePct: number;
  reboundingSteamWinRatePct: number;
  priceBrackets: PinnaclePriceBracketStat[];
  recentResults: PinnacleGradedResult[];
}

export interface DroppingOddsResponse {
  generatedAt: string;
  cachedAt: string;
  summary: {
    totalSignals: number;
    pricedDrops: number;
    highSteamCount: number;
    pinnacleAlertsCount: number;
    multiSourceCount: number;
    avgDropPct: number;
    verifiedWinRatePct: number;
    verifiedTotalGraded: number;
  };
  picks: DroppingOddsPick[];
  pinnacleHistory: PinnacleHistoryStats;
  sourcesStatus: SourceHealthInfo[];
}

export async function fetchDroppingOdds(
  forceRefresh = false,
): Promise<DroppingOddsResponse> {
  const qs = forceRefresh ? "?refresh=1" : "";
  const res = await fetch(`/api/dropping-odds${qs}`);
  const payload = await res.json();
  if (!res.ok) {
    throw new Error(payload?.error || "Failed to load dropping-odds feed.");
  }
  return payload as DroppingOddsResponse;
}

export async function createDroppingOddsSportyBetCode(params: {
  pickIds?: string[];
  maxLegs?: number;
  htFtCode?: HtFtSpecialCode | "auto";
}): Promise<SportyBetBookingResponse> {
  const res = await fetch("/api/dropping-odds/sportybet-book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...params,
      todayWindow: getClientTodayWindow(),
    }),
  });
  const payload = await res.json();
  if (!res.ok) {
    throw new Error(payload?.error || "Failed to create SportyBet booking code.");
  }
  return payload as SportyBetBookingResponse;
}
