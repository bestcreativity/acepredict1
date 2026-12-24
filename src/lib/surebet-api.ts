import { getClientTodayWindow } from "./today-filter";

export type BookmakerName = "SportyBet" | "1xBet" | "Bet9ja" | "betPawa";

export interface SurebetLeg {
  bookmaker: BookmakerName;
  outcomeLabel: string;
  marketLabel: string;
  odds: number;
  impliedProbPct: number;
  stakePct: number;
  defaultStakeNgn: number;
  expectedPayoutNgn: number;
  betFirst?: boolean;
  sportyEventId?: string;
  sportyMarketId?: string;
  sportyOutcomeId?: string;
  sportySpecifier?: string;
  xbGameId?: number;
  xbChampId?: number;
  xbLeagueId?: number;
  xbTypeId?: number;
  xbParam?: number;
  xbUrl?: string;
  xbMobileUrl?: string;
  b9EventId?: number;
  b9SelectionKey?: string;
  b9Url?: string;
  b9MobileUrl?: string;
  bpEventId?: string;
  bpPriceId?: string;
  bpUrl?: string;
}

export interface SurebetOpportunity {
  id: string;
  fixture: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffIso: string;
  kickoffDisplay: string;
  isLive: boolean;
  marketType: string;
  splitKind: "2-Way (1v1)" | "3-Way (1X2)";
  bookmakers: BookmakerName[];
  pairLabel: string;
  isSurebet: boolean;
  roiPct: number;
  impliedSumPct: number;
  defaultTotalStakeNgn: number;
  defaultProfitNgn: number;
  defaultGuaranteedPayoutNgn: number;
  betFirstBookmaker: BookmakerName;
  betFirstReason: string;
  legs: SurebetLeg[];
  sportyEventName?: string;
  xbEventName?: string;
  b9EventName?: string;
  bpEventName?: string;
}

export interface SurebetScanResponse {
  generatedAt: string;
  cachedAt: string;
  scanMode: "full" | "live";
  summary: {
    sportyEventsCount: number;
    xbEventsCount: number;
    bet9jaEventsCount: number;
    betPawaEventsCount: number;
    matchedFixturesCount: number;
    surebetsFound: number;
    twoWaySurebets: number;
    liveSurebets: number;
    bestRoiPct: number;
    totalOpportunities: number;
  };
  opportunities: SurebetOpportunity[];
  xbCouponNote: string;
}

export interface BookSurebetSportyBetResponse {
  shareCode: string;
  shareUrl: string;
  fixture: string;
  legsCount: number;
  totalOdds: string;
  totalSportyStakeNgn: number;
  legs: Array<{
    outcomeLabel: string;
    marketLabel: string;
    odds: number;
    stakeNgn: number;
  }>;
}

export interface BookSurebetBet9jaResponse {
  shareCode: string;
  shareUrl: string;
  mobileUrl: string;
  fixture: string;
  legsCount: number;
  totalOdds: string;
  totalBet9jaStakeNgn: number;
  legs: Array<{
    outcomeLabel: string;
    marketLabel: string;
    odds: number;
    stakeNgn: number;
  }>;
}

export interface BookSurebetBetPawaResponse {
  shareCode: string;
  shareUrl: string;
  eventUrl: string;
  fixture: string;
  legsCount: number;
  totalOdds: string;
  totalBetPawaStakeNgn: number;
  legs: Array<{
    outcomeLabel: string;
    marketLabel: string;
    odds: number;
    stakeNgn: number;
  }>;
}

export interface OneXBetPlayTicket {
  fixture: string;
  league: string;
  isLive: boolean;
  marketLabel: string;
  outcomeLabel: string;
  odds: number;
  stakeNgn: number;
  expectedReturnNgn: number;
  xbGameId: number;
  xbChampId: number;
  playUrl: string;
  mobileUrl: string;
  note: string;
  generatedAt: string;
}

export interface BookSurebet1xBetResponse {
  fixture: string;
  tickets: OneXBetPlayTicket[];
  total1xBetStakeNgn: number;
  note: string;
}

export interface BookBothSurebetResponse {
  fixture: string;
  bookmakers: BookmakerName[];
  betFirstBookmaker: BookmakerName;
  betFirstReason: string;
  sportybet: BookSurebetSportyBetResponse | null;
  sportybetError: string | null;
  bet9ja: BookSurebetBet9jaResponse | null;
  bet9jaError: string | null;
  betpawa: BookSurebetBetPawaResponse | null;
  betpawaError: string | null;
  onexbet: BookSurebet1xBetResponse | null;
  onexbetError: string | null;
  generatedAt: string;
}

export interface ComputedSplitLeg extends SurebetLeg {
  computedStakeNgn: number;
  computedPayoutNgn: number;
  computedProfitNgn: number;
}

export interface ComputedSplitResult {
  totalStakeNgn: number;
  actualStakedNgn: number;
  minPayoutNgn: number;
  maxPayoutNgn: number;
  guaranteedProfitNgn: number;
  effectiveRoiPct: number;
  sportyTotalStakeNgn: number;
  b9TotalStakeNgn: number;
  bpTotalStakeNgn: number;
  xbTotalStakeNgn: number;
  legs: ComputedSplitLeg[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function computeLiveSplit(
  opp: SurebetOpportunity,
  totalStakeNgn: number,
  roundTo10 = true,
): ComputedSplitResult {
  const safeTotal = Number.isFinite(totalStakeNgn) && totalStakeNgn > 0 ? totalStakeNgn : 0;
  const invSum = opp.legs.reduce((acc, l) => acc + 1 / l.odds, 0);

  const rawLegs = opp.legs.map((leg) => {
    const share = invSum > 0 ? (1 / leg.odds) / invSum : leg.stakePct / 100;
    const rawStake = safeTotal * share;
    const stake =
      roundTo10 && safeTotal >= 100
        ? Math.max(10, Math.round(rawStake / 10) * 10)
        : round2(rawStake);
    const payout = round2(stake * leg.odds);
    return {
      ...leg,
      computedStakeNgn: stake,
      computedPayoutNgn: payout,
      computedProfitNgn: 0,
    };
  });

  const actualStakedNgn = round2(rawLegs.reduce((acc, l) => acc + l.computedStakeNgn, 0));
  const legs = rawLegs.map((l) => ({
    ...l,
    computedProfitNgn: round2(l.computedPayoutNgn - actualStakedNgn),
  }));

  const payouts = legs.map((l) => l.computedPayoutNgn);
  const minPayoutNgn = payouts.length > 0 ? Math.min(...payouts) : 0;
  const maxPayoutNgn = payouts.length > 0 ? Math.max(...payouts) : 0;
  const guaranteedProfitNgn = round2(minPayoutNgn - actualStakedNgn);
  const effectiveRoiPct =
    actualStakedNgn > 0 ? round2((guaranteedProfitNgn / actualStakedNgn) * 100) : opp.roiPct;

  const sportyTotalStakeNgn = round2(
    legs
      .filter((l) => l.bookmaker === "SportyBet")
      .reduce((acc, l) => acc + l.computedStakeNgn, 0),
  );
  const b9TotalStakeNgn = round2(
    legs
      .filter((l) => l.bookmaker === "Bet9ja")
      .reduce((acc, l) => acc + l.computedStakeNgn, 0),
  );
  const bpTotalStakeNgn = round2(
    legs
      .filter((l) => l.bookmaker === "betPawa")
      .reduce((acc, l) => acc + l.computedStakeNgn, 0),
  );
  const xbTotalStakeNgn = round2(
    legs
      .filter((l) => l.bookmaker === "1xBet")
      .reduce((acc, l) => acc + l.computedStakeNgn, 0),
  );

  return {
    totalStakeNgn: safeTotal,
    actualStakedNgn,
    minPayoutNgn,
    maxPayoutNgn,
    guaranteedProfitNgn,
    effectiveRoiPct,
    sportyTotalStakeNgn,
    b9TotalStakeNgn,
    bpTotalStakeNgn,
    xbTotalStakeNgn,
    legs,
  };
}

export async function fetchSurebets(
  forceRefresh = false,
  liveOnly = false,
): Promise<SurebetScanResponse> {
  const qs = new URLSearchParams();
  if (forceRefresh) qs.set("refresh", "1");
  if (liveOnly) qs.set("live", "1");
  const query = qs.toString();
  const res = await fetch(`/api/surebet${query ? `?${query}` : ""}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error || `Failed to load surebets (${res.status}).`);
  }
  return res.json();
}

export async function bookBothSurebets(
  opportunityId: string,
  totalStakeNgn: number,
): Promise<BookBothSurebetResponse> {
  const res = await fetch("/api/surebet/book-both", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      opportunityId,
      totalStakeNgn,
      todayWindow: getClientTodayWindow(),
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error || `Failed to book arbitrage legs (${res.status}).`);
  }
  return res.json();
}

export async function bookSportyBetSurebet(
  opportunityId: string,
  totalStakeNgn: number,
): Promise<BookSurebetSportyBetResponse> {
  const res = await fetch("/api/surebet/book-sportybet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      opportunityId,
      totalStakeNgn,
      todayWindow: getClientTodayWindow(),
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error || `Failed to book SportyBet leg (${res.status}).`);
  }
  return res.json();
}

export async function bookBet9jaSurebet(
  opportunityId: string,
  totalStakeNgn: number,
): Promise<BookSurebetBet9jaResponse> {
  const res = await fetch("/api/surebet/book-bet9ja", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      opportunityId,
      totalStakeNgn,
      todayWindow: getClientTodayWindow(),
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error || `Failed to book Bet9ja leg (${res.status}).`);
  }
  return res.json();
}

export async function book1xBetSurebet(
  opportunityId: string,
  totalStakeNgn: number,
): Promise<BookSurebet1xBetResponse> {
  const res = await fetch("/api/surebet/book-1xbet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      opportunityId,
      totalStakeNgn,
      todayWindow: getClientTodayWindow(),
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error || `Failed to build 1xBet play ticket (${res.status}).`);
  }
  return res.json();
}
