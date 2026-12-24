import type { UpstreamBookmaker } from "./exchange-labels";
import { getClientTodayWindow } from "./today-filter";

export interface VipCandidateInput {
  id: string;
  homeTeam: string;
  awayTeam: string;
  leagueName?: string;
  market: string;
  selection: string;
  confidencePct?: number;
  isLive?: boolean;
  kickoffIso?: string;
  kickoffDisplay?: string;
}

export interface VipBookedLeg {
  pickId: string;
  fixture: string;
  marketLabel: string;
  outcomeLabel: string;
  odds: number;
  confidencePct: number;
  playUrl?: string;
  mobileUrl?: string;
}

export interface VipExchangeTicket {
  bookmaker: UpstreamBookmaker;
  status: "booked" | "direct-link" | "unavailable";
  shareCode: string | null;
  shareUrl: string | null;
  mobileUrl: string | null;
  totalOdds: string;
  stakeNgn: number;
  legsCount: number;
  legs: VipBookedLeg[];
  skipped: Array<{ fixture: string; reason: string }>;
  error: string | null;
}

export interface VipAllExchangesResponse {
  sourcePage: string;
  requestedCount: number;
  stakeNgn: number;
  readyExchangesCount: number;
  codesCount: number;
  tickets: VipExchangeTicket[];
  generatedAt: string;
}

export async function bookVipAllExchangesApi(params: {
  picks: VipCandidateInput[];
  maxLegs: number;
  stakeNgn: number;
  sourcePage: string;
}): Promise<VipAllExchangesResponse> {
  const res = await fetch("/api/vip/book-all", {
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
      payload?.error || "Unable to generate VIP codes across exchanges.",
    );
  }
  return payload as VipAllExchangesResponse;
}
