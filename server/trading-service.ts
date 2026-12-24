import {
  extractAgeOrReserveTag,
  fetchFullEventMarkets,
  getSportyBetEventPool,
  postSportyBetShare,
  refreshSportyBetLiveEvents,
  teamSimilarity,
  type SportyBetEvent,
  type SportyBetMarket,
} from "./sportybet-service.ts";
import {
  fetchBet9jaEvents,
  fetchBet9jaFullMarkets,
  postBet9jaBookABet,
  type Bet9jaEvent,
} from "./bet9ja-service.ts";
import {
  fetchBetPawaEvents,
  fetchBetPawaFullMarkets,
  postBetPawaBookingCode,
  type BetPawaEvent,
  type BetPawaMarket,
} from "./betpawa-service.ts";
import {
  getDefaultTodayWindow,
  isKickoffTodayOrLive,
  type TodayWindow,
} from "./today-filter.ts";
import {
  clusterFixtures,
  fetch1xBetEvents,
  fetch1xBetFullOdds,
  formatXbUrl,
  parseBpOdd,
  parseSbOdd,
  parseXbOdd,
  type BookmakerName,
  type DraftLeg,
  type MatchedFixtureCluster,
  type OneXBetEvent,
  type OneXBetOddItem,
} from "./surebet-service.ts";

export interface BookmakerQuote {
  bookmaker: BookmakerName;
  odds: number;
  leg: DraftLeg;
}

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
  backLeg: DraftLeg;
  hedgeLeg: DraftLeg | null;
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

interface InternalB2LRecord {
  pair: BackToLayPair;
}

interface InternalLiveSignalRecord {
  signal: LiveTradingSignal;
  quotes: BookmakerQuote[];
}

const B2L_CACHE_TTL_MS = 60_000;
const LIVE_TRADE_CACHE_TTL_MS = 4_000;

let b2lCache: { fetchedAt: number; data: BackToLayScanResponse; byId: Map<string, InternalB2LRecord> } | null = null;
let b2lInflight: Promise<BackToLayScanResponse> | null = null;

let liveTradeCache: {
  fetchedAt: number;
  data: LiveTradingScanResponse;
  byId: Map<string, InternalLiveSignalRecord>;
} | null = null;
let liveTradeInflight: Promise<LiveTradingScanResponse> | null = null;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function makeLegExtractors(
  cluster: MatchedFixtureCluster,
  sbMarkets: SportyBetMarket[],
  xbOdds: OneXBetOddItem[],
  b9Odds: Record<string, number>,
  bpMarkets: BetPawaMarket[],
) {
  const { sb, xb, b9, bp } = cluster;
  const xbUrl = xb ? formatXbUrl(xb, "1xbet.ng") : undefined;
  const xbMobileUrl = xb ? formatXbUrl(xb, "1xbet.mobi") : undefined;
  const b9Url = b9 ? `https://sports.bet9ja.com/event/${b9.id}` : undefined;
  const b9MobileUrl = b9 ? `https://mobile.bet9ja.com/#/event/${b9.id}` : undefined;
  const bpUrl = bp ? `https://www.betpawa.ng/event/${bp.id}` : undefined;

  const sbLeg = (
    outcomeLabel: string,
    marketLabel: string,
    marketId: string,
    outcomeId: string,
    specifierMatch?: string,
  ): DraftLeg | null => {
    if (!sb) return null;
    const parsed = parseSbOdd(sbMarkets, marketId, outcomeId, specifierMatch);
    if (!parsed) return null;
    return {
      bookmaker: "SportyBet",
      outcomeLabel,
      marketLabel,
      odds: parsed.odds,
      sportyEventId: sb.eventId,
      sportyMarketId: marketId,
      sportyOutcomeId: outcomeId,
      sportySpecifier: parsed.specifier,
    };
  };

  const xbLeg = (
    outcomeLabel: string,
    marketLabel: string,
    groupId: number,
    typeId: number,
    paramMatch?: number,
  ): DraftLeg | null => {
    if (!xb) return null;
    const parsed = parseXbOdd(xbOdds, groupId, typeId, paramMatch);
    if (!parsed) return null;
    return {
      bookmaker: "1xBet",
      outcomeLabel,
      marketLabel,
      odds: parsed.odds,
      xbGameId: xb.I,
      xbChampId: xb.CI,
      xbLeagueId: xb.LI,
      xbTypeId: typeId,
      xbParam: parsed.param ?? 0,
      xbUrl,
      xbMobileUrl,
    };
  };

  const b9Leg = (
    outcomeLabel: string,
    marketLabel: string,
    keySuffix: string,
  ): DraftLeg | null => {
    if (!b9) return null;
    const prefix = b9.isLive ? "LIVES_" : "S_";
    const selectionKey = `${prefix}${keySuffix}`;
    const rawVal = b9Odds[selectionKey];
    if (!rawVal || !Number.isFinite(rawVal) || rawVal <= 1.01) return null;
    return {
      bookmaker: "Bet9ja",
      outcomeLabel,
      marketLabel,
      odds: round3(rawVal),
      b9EventId: b9.id,
      b9SelectionKey: selectionKey,
      b9Url,
      b9MobileUrl,
    };
  };

  const bpLeg = (
    outcomeLabel: string,
    marketLabel: string,
    marketTypeId: string,
    typeId: string,
    handicapNumMatch?: number,
  ): DraftLeg | null => {
    if (!bp) return null;
    const parsed = parseBpOdd(bpMarkets, marketTypeId, typeId, handicapNumMatch);
    if (!parsed) return null;
    return {
      bookmaker: "betPawa",
      outcomeLabel,
      marketLabel,
      odds: parsed.odds,
      bpEventId: bp.id,
      bpPriceId: parsed.priceId,
      bpUrl,
    };
  };

  return { sbLeg, xbLeg, b9Leg, bpLeg };
}

function collectQuotes(candidates: Array<DraftLeg | null>): BookmakerQuote[] {
  const out: BookmakerQuote[] = [];
  for (const leg of candidates) {
    if (leg && Number.isFinite(leg.odds) && leg.odds > 1.01) {
      out.push({ bookmaker: leg.bookmaker, odds: leg.odds, leg });
    }
  }
  out.sort((a, b) => b.odds - a.odds);
  return out;
}

async function bookSingleDraftLeg(
  leg: DraftLeg,
  stakeNgn: number,
  isLive: boolean,
): Promise<BookedTicketCode> {
  const safeStake = round2(Math.max(10, stakeNgn));

  if (leg.bookmaker === "SportyBet") {
    try {
      const shareRes = await postSportyBetShare([
        {
          eventId: leg.sportyEventId ?? "",
          marketId: leg.sportyMarketId ?? "1",
          outcomeId: leg.sportyOutcomeId ?? "1",
          specifier: leg.sportySpecifier ?? "",
        },
      ]);
      if (shareRes?.bizCode === 10000 && shareRes?.data?.shareCode) {
        const shareCode = String(shareRes.data.shareCode);
        return {
          bookmaker: "SportyBet",
          status: "booked",
          shareCode,
          shareUrl: `https://www.sportybet.com/ng/?shareCode=${encodeURIComponent(shareCode)}`,
          mobileUrl: null,
          odds: leg.odds,
          stakeNgn: safeStake,
          outcomeLabel: leg.outcomeLabel,
          marketLabel: leg.marketLabel,
          error: null,
        };
      }
      return {
        bookmaker: "SportyBet",
        status: "unavailable",
        shareCode: null,
        shareUrl: null,
        mobileUrl: null,
        odds: leg.odds,
        stakeNgn: safeStake,
        outcomeLabel: leg.outcomeLabel,
        marketLabel: leg.marketLabel,
        error: shareRes?.message || "SportyBet paused this live selection.",
      };
    } catch (e) {
      return {
        bookmaker: "SportyBet",
        status: "unavailable",
        shareCode: null,
        shareUrl: null,
        mobileUrl: null,
        odds: leg.odds,
        stakeNgn: safeStake,
        outcomeLabel: leg.outcomeLabel,
        marketLabel: leg.marketLabel,
        error: e instanceof Error ? e.message : "SportyBet booking failed.",
      };
    }
  }

  if (leg.bookmaker === "Bet9ja") {
    try {
      const booked = await postBet9jaBookABet(
        [
          {
            eventId: leg.b9EventId ?? 0,
            selectionKey: leg.b9SelectionKey ?? "S_1X2_1",
            odds: leg.odds,
            stakeNgn: safeStake,
          },
        ],
        isLive,
      );
      return {
        bookmaker: "Bet9ja",
        status: "booked",
        shareCode: booked.shareCode,
        shareUrl: booked.shareUrl,
        mobileUrl: booked.mobileUrl,
        odds: leg.odds,
        stakeNgn: safeStake,
        outcomeLabel: leg.outcomeLabel,
        marketLabel: leg.marketLabel,
        error: null,
      };
    } catch (e) {
      return {
        bookmaker: "Bet9ja",
        status: "unavailable",
        shareCode: null,
        shareUrl: leg.b9Url ?? null,
        mobileUrl: leg.b9MobileUrl ?? null,
        odds: leg.odds,
        stakeNgn: safeStake,
        outcomeLabel: leg.outcomeLabel,
        marketLabel: leg.marketLabel,
        error: e instanceof Error ? e.message : "Bet9ja booking failed.",
      };
    }
  }

  if (leg.bookmaker === "betPawa") {
    try {
      const booked = await postBetPawaBookingCode(
        leg.bpPriceId ? [leg.bpPriceId] : [],
        leg.bpEventId,
      );
      return {
        bookmaker: "betPawa",
        status: "booked",
        shareCode: booked.shareCode,
        shareUrl: booked.shareUrl,
        mobileUrl: booked.eventUrl,
        odds: leg.odds,
        stakeNgn: safeStake,
        outcomeLabel: leg.outcomeLabel,
        marketLabel: leg.marketLabel,
        error: null,
      };
    } catch (e) {
      return {
        bookmaker: "betPawa",
        status: "unavailable",
        shareCode: null,
        shareUrl: leg.bpUrl ?? null,
        mobileUrl: null,
        odds: leg.odds,
        stakeNgn: safeStake,
        outcomeLabel: leg.outcomeLabel,
        marketLabel: leg.marketLabel,
        error: e instanceof Error ? e.message : "betPawa booking failed.",
      };
    }
  }

  // 1xBet direct match play URL
  return {
    bookmaker: "1xBet",
    status: "direct-link",
    shareCode: null,
    shareUrl:
      leg.xbUrl ||
      `https://1xbet.ng/en/${isLive ? "live" : "line"}/football/${leg.xbLeagueId || leg.xbChampId || 0}/${leg.xbChampId || leg.xbGameId || 0}`,
    mobileUrl:
      leg.xbMobileUrl ||
      `https://1xbet.mobi/en/${isLive ? "live" : "line"}/football/${leg.xbLeagueId || leg.xbChampId || 0}/${leg.xbChampId || leg.xbGameId || 0}`,
    odds: leg.odds,
    stakeNgn: safeStake,
    outcomeLabel: leg.outcomeLabel,
    marketLabel: leg.marketLabel,
    error: null,
  };
}

function buildBackToLayFromCluster(
  cluster: MatchedFixtureCluster,
  sbMarkets: SportyBetMarket[],
  xbOdds: OneXBetOddItem[],
  b9Odds: Record<string, number>,
  bpMarkets: BetPawaMarket[],
  byIdOut: Map<string, InternalB2LRecord>,
): BackToLayPair[] {
  const pairs: BackToLayPair[] = [];
  const { sbLeg, xbLeg, b9Leg, bpLeg } = makeLegExtractors(
    cluster,
    sbMarkets,
    xbOdds,
    b9Odds,
    bpMarkets,
  );

  const kickoffMs =
    cluster.sb?.estimateStartTime ??
    (cluster.xb?.S
      ? cluster.xb.S * 1000
      : cluster.b9?.startUtcIso
        ? Date.parse(cluster.b9.startUtcIso)
        : cluster.bp?.startUtcIso
          ? Date.parse(cluster.bp.startUtcIso)
          : Date.now());
  const kickoffIso = new Date(kickoffMs).toISOString();
  const kickoffDisplay = `${kickoffIso.slice(11, 16)} UTC`;
  const fixture = `${cluster.homeTeam} vs ${cluster.awayTeam}`;

  const addPair = (
    slug: string,
    marketCategory: string,
    selectionLabel: string,
    backQuotes: BookmakerQuote[],
    hedgeLabel: string,
    hedgeQuotes: BookmakerQuote[],
  ) => {
    if (backQuotes.length === 0) return;
    const bestBack = backQuotes[0];
    const bestHedge =
      hedgeQuotes.find((h) => h.bookmaker !== bestBack.bookmaker) ?? hedgeQuotes[0] ?? null;

    const syntheticLayOdds =
      bestHedge && bestHedge.odds > 1.01
        ? round3(bestHedge.odds / (bestHedge.odds - 1))
        : null;
    const syntheticRoiPct =
      bestHedge && bestHedge.odds > 1.01
        ? round2((1 / (1 / bestBack.odds + 1 / bestHedge.odds) - 1) * 100)
        : null;

    // Max Exchange Lay odds still profitable at 2% commission: L_max = B*(1-0.02)+0.02
    const breakEvenLay2Pct = round3(bestBack.odds * 0.98 + 0.02);
    const suggestedLayOdds =
      syntheticLayOdds && syntheticLayOdds < breakEvenLay2Pct
        ? syntheticLayOdds
        : round3(Math.max(1.02, bestBack.odds * 0.94));

    const defaultBackStake = 10_000;
    const comm = syntheticLayOdds && bestHedge ? 0 : 0.02;
    const denom = Math.max(0.01, suggestedLayOdds - comm);
    const defaultLayStake = round2((defaultBackStake * bestBack.odds) / denom);
    const defaultLayLiability = round2(defaultLayStake * (suggestedLayOdds - 1));
    const defaultNetProfit = round2(defaultLayStake * (1 - comm) - defaultBackStake);
    const isInstantArb = Boolean(syntheticRoiPct !== null && syntheticRoiPct > 0);

    const id = `b2l-${cluster.clusterId}-${slug}`;
    const pair: BackToLayPair = {
      id,
      fixture,
      homeTeam: cluster.homeTeam,
      awayTeam: cluster.awayTeam,
      league: cluster.league,
      kickoffIso,
      kickoffDisplay,
      isLive: cluster.isLive,
      marketCategory,
      selectionLabel,
      backBookmaker: bestBack.bookmaker,
      backOdds: bestBack.odds,
      allBackQuotes: backQuotes.map((q) => ({ bookmaker: q.bookmaker, odds: q.odds })),
      hedgeBookmaker: bestHedge ? bestHedge.bookmaker : null,
      hedgeSelectionLabel: bestHedge ? hedgeLabel : null,
      hedgeOdds: bestHedge ? bestHedge.odds : null,
      syntheticLayOdds,
      syntheticRoiPct,
      breakEvenLay2Pct,
      suggestedLayOdds,
      defaultBackStakeNgn: defaultBackStake,
      defaultLayStakeNgn: defaultLayStake,
      defaultLayLiabilityNgn: defaultLayLiability,
      defaultNetProfitNgn: defaultNetProfit,
      isInstantArb,
      backLeg: bestBack.leg,
      hedgeLeg: bestHedge ? bestHedge.leg : null,
    };

    pairs.push(pair);
    byIdOut.set(id, { pair });
  };

  // 1X2 vs Double Chance complements
  const home1 = collectQuotes([
    sbLeg(`Home Win (${cluster.homeTeam})`, "1X2", "1", "1"),
    xbLeg(`Home Win (${cluster.homeTeam})`, "1X2", 1, 1),
    b9Leg(`Home Win (${cluster.homeTeam})`, "1X2", "1X2_1"),
    bpLeg(`Home Win (${cluster.homeTeam})`, "1X2", "3743", "3744"),
  ]);
  const dcX2 = collectQuotes([
    sbLeg(`Draw or ${cluster.awayTeam} (X2)`, "Double Chance", "10", "11"),
    xbLeg(`Draw or ${cluster.awayTeam} (X2)`, "Double Chance", 8, 6),
    b9Leg(`Draw or ${cluster.awayTeam} (X2)`, "Double Chance", "DC_X2"),
    bpLeg(`Draw or ${cluster.awayTeam} (X2)`, "Double Chance", "4693", "4695"),
  ]);
  addPair("home-1", "1X2", `Back ${cluster.homeTeam} (1)`, home1, "Lay Home via X2", dcX2);

  const away2 = collectQuotes([
    sbLeg(`Away Win (${cluster.awayTeam})`, "1X2", "1", "3"),
    xbLeg(`Away Win (${cluster.awayTeam})`, "1X2", 1, 3),
    b9Leg(`Away Win (${cluster.awayTeam})`, "1X2", "1X2_2"),
    bpLeg(`Away Win (${cluster.awayTeam})`, "1X2", "3743", "3746"),
  ]);
  const dc1X = collectQuotes([
    sbLeg(`${cluster.homeTeam} or Draw (1X)`, "Double Chance", "10", "9"),
    xbLeg(`${cluster.homeTeam} or Draw (1X)`, "Double Chance", 8, 4),
    b9Leg(`${cluster.homeTeam} or Draw (1X)`, "Double Chance", "DC_1X"),
    bpLeg(`${cluster.homeTeam} or Draw (1X)`, "Double Chance", "4693", "4694"),
  ]);
  addPair("away-2", "1X2", `Back ${cluster.awayTeam} (2)`, away2, "Lay Away via 1X", dc1X);

  const drawX = collectQuotes([
    sbLeg("Draw (X)", "1X2", "1", "2"),
    xbLeg("Draw (X)", "1X2", 1, 2),
    b9Leg("Draw (X)", "1X2", "1X2_X"),
    bpLeg("Draw (X)", "1X2", "3743", "3745"),
  ]);
  const dc12 = collectQuotes([
    sbLeg("Home or Away (12)", "Double Chance", "10", "10"),
    xbLeg("Home or Away (12)", "Double Chance", 8, 5),
    b9Leg("Home or Away (12)", "Double Chance", "DC_12"),
    bpLeg("Home or Away (12)", "Double Chance", "4693", "4696"),
  ]);
  addPair("draw-x", "1X2", "Back Draw (X)", drawX, "Lay Draw via 12", dc12);

  // Over / Under 2.5 & 1.5
  for (const line of [1.5, 2.5, 3.5]) {
    const spec = `total=${line}`;
    const overs = collectQuotes([
      sbLeg(`Over ${line} Goals`, `Over/Under ${line}`, "18", "12", spec),
      xbLeg(`Over ${line} Goals`, `Total ${line}`, 17, 9, line),
      b9Leg(`Over ${line} Goals`, `Over/Under ${line}`, `OU@${line}_O`),
      bpLeg(`Over ${line} Goals`, `Over/Under ${line}`, "5000", "5001", line),
    ]);
    const unders = collectQuotes([
      sbLeg(`Under ${line} Goals`, `Over/Under ${line}`, "18", "13", spec),
      xbLeg(`Under ${line} Goals`, `Total ${line}`, 17, 10, line),
      b9Leg(`Under ${line} Goals`, `Over/Under ${line}`, `OU@${line}_U`),
      bpLeg(`Under ${line} Goals`, `Over/Under ${line}`, "5000", "5002", line),
    ]);
    addPair(`over-${line}`, `O/U ${line}`, `Back Over ${line}`, overs, `Lay Over via Under ${line}`, unders);
    addPair(`under-${line}`, `O/U ${line}`, `Back Under ${line}`, unders, `Lay Under via Over ${line}`, overs);
  }

  // BTTS
  const ggYes = collectQuotes([
    sbLeg("Both Teams Score (Yes)", "GG/NG", "29", "74"),
    xbLeg("Both Teams Score (Yes)", "BTTS", 19, 180),
    b9Leg("Both Teams Score (Yes)", "GG/NG", "GGNG_Y"),
    bpLeg("Both Teams Score (Yes)", "GG/NG", "3795", "3796"),
  ]);
  const ggNo = collectQuotes([
    sbLeg("Both Teams Score (No)", "GG/NG", "29", "76"),
    xbLeg("Both Teams Score (No)", "BTTS", 19, 181),
    b9Leg("Both Teams Score (No)", "GG/NG", "GGNG_N"),
    bpLeg("Both Teams Score (No)", "GG/NG", "3795", "3797"),
  ]);
  addPair("gg-yes", "BTTS", "Back BTTS Yes", ggYes, "Lay BTTS Yes via No", ggNo);

  return pairs;
}

export async function scanBackToLayMarkets(
  forceRefresh = false,
  liveOnly = false,
): Promise<BackToLayScanResponse> {
  const now = Date.now();
  if (!forceRefresh && !liveOnly && b2lCache && now - b2lCache.fetchedAt < B2L_CACHE_TTL_MS) {
    return b2lCache.data;
  }
  if (!forceRefresh && !liveOnly && b2lInflight) {
    return b2lInflight;
  }

  const run = async (): Promise<BackToLayScanResponse> => {
    const [sbEvents, xbEvents, b9Events, bpEvents] = liveOnly
      ? await Promise.all([
          refreshSportyBetLiveEvents(),
          fetch1xBetEvents(true),
          fetchBet9jaEvents(true),
          fetchBetPawaEvents(true),
        ])
      : await Promise.all([
          getSportyBetEventPool().then((m) => Array.from(m.values())),
          fetch1xBetEvents(false),
          fetchBet9jaEvents(false),
          fetchBetPawaEvents(false),
        ]);

    const clusters = clusterFixtures(sbEvents, xbEvents, b9Events, bpEvents);
    clusters.sort((a, b) => {
      if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
      const countA = (a.sb ? 1 : 0) + (a.xb ? 1 : 0) + (a.b9 ? 1 : 0) + (a.bp ? 1 : 0);
      const countB = (b.sb ? 1 : 0) + (b.xb ? 1 : 0) + (b.b9 ? 1 : 0) + (b.bp ? 1 : 0);
      return countB - countA;
    });

    const deepTargets = clusters.slice(0, 14);
    const enrichedByCluster = new Map<
      string,
      {
        sb: SportyBetMarket[];
        xb: OneXBetOddItem[];
        b9: Record<string, number>;
        bp: BetPawaMarket[];
      }
    >();

    for (let i = 0; i < deepTargets.length; i += 4) {
      const batch = deepTargets.slice(i, i + 4);
      await Promise.all(
        batch.map(async (c) => {
          const [fullSb, fullXb, fullB9, fullBp] = await Promise.all([
            c.sb ? fetchFullEventMarkets(c.sb.eventId) : Promise.resolve([]),
            c.xb ? fetch1xBetFullOdds(c.xb.I, c.xb.isLive) : Promise.resolve([]),
            c.b9 ? fetchBet9jaFullMarkets(c.b9.id, c.b9.isLive) : Promise.resolve({}),
            c.bp ? fetchBetPawaFullMarkets(c.bp.id) : Promise.resolve([]),
          ]);
          enrichedByCluster.set(c.clusterId, {
            sb: fullSb.length > 0 ? fullSb : (c.sb?.markets ?? []),
            xb: fullXb.length > 0 ? fullXb : (c.xb?.E ?? []),
            b9: Object.keys(fullB9).length > 0 ? fullB9 : (c.b9?.oddsMap ?? {}),
            bp: fullBp.length > 0 ? fullBp : (c.bp?.markets ?? []),
          });
        }),
      );
    }

    const byId = new Map<string, InternalB2LRecord>();
    const allPairs: BackToLayPair[] = [];

    for (const c of clusters.slice(0, 60)) {
      const m = enrichedByCluster.get(c.clusterId);
      const created = buildBackToLayFromCluster(
        c,
        m?.sb ?? c.sb?.markets ?? [],
        m?.xb ?? c.xb?.E ?? [],
        m?.b9 ?? c.b9?.oddsMap ?? {},
        m?.bp ?? c.bp?.markets ?? [],
        byId,
      );
      allPairs.push(...created);
    }

    allPairs.sort((a, b) => {
      if (a.isInstantArb !== b.isInstantArb) return a.isInstantArb ? -1 : 1;
      if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
      const spreadA = a.syntheticRoiPct ?? -99;
      const spreadB = b.syntheticRoiPct ?? -99;
      if (spreadA !== spreadB) return spreadB - spreadA;
      return b.allBackQuotes.length - a.allBackQuotes.length;
    });

    const trimmed = allPairs.slice(0, 160);
    const instantArbCount = trimmed.filter((p) => p.isInstantArb).length;
    const liveCount = trimmed.filter((p) => p.isLive).length;
    const spreads = trimmed
      .map((p) => p.syntheticRoiPct)
      .filter((x): x is number => x !== null);
    const bestSpreadPct = spreads.length > 0 ? Math.max(...spreads) : 0;

    const payload: BackToLayScanResponse = {
      generatedAt: new Date().toISOString(),
      cachedAt: new Date().toISOString(),
      summary: {
        sportyEventsCount: sbEvents.length,
        bet9jaEventsCount: b9Events.length,
        betPawaEventsCount: bpEvents.length,
        xbEventsCount: xbEvents.length,
        matchedFixturesCount: clusters.length,
        instantArbCount,
        liveCount,
        bestSpreadPct,
        totalPairs: trimmed.length,
      },
      pairs: trimmed,
    };

    if (!liveOnly) {
      b2lCache = { fetchedAt: Date.now(), data: payload, byId };
    }
    return payload;
  };

  if (liveOnly) {
    return run();
  }

  b2lInflight = run().finally(() => {
    b2lInflight = null;
  });
  return b2lInflight;
}

export async function bookBackToLayPair(params: {
  pairId: string;
  backStakeNgn: number;
  layStakeNgn?: number;
  includeHedge?: boolean;
  todayWindow?: TodayWindow;
}): Promise<BookBackToLayResponse> {
  let rec = b2lCache?.byId.get(params.pairId);
  if (!rec) {
    await scanBackToLayMarkets(false, false);
    rec = b2lCache?.byId.get(params.pairId);
  }
  if (!rec) {
    const err = new Error("Selected Back-to-Lay market expired. Scan Markets again.") as Error & {
      statusCode?: number;
    };
    err.statusCode = 404;
    throw err;
  }

  const { pair } = rec;
  const activeWindow = params.todayWindow ?? getDefaultTodayWindow();
  if (
    !isKickoffTodayOrLive(
      {
        kickoffIso: pair.kickoffIso,
        kickoffDisplay: pair.kickoffDisplay,
        isLive: pair.isLive,
      },
      activeWindow,
    )
  ) {
    const err = new Error(
      "Only today's games can be booked. Tomorrow fixtures are excluded.",
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  const hedgeStake =
    params.layStakeNgn && params.layStakeNgn > 0 && pair.hedgeOdds
      ? round2(params.layStakeNgn * ((pair.syntheticLayOdds ?? 2) - 1))
      : pair.hedgeOdds
        ? round2((params.backStakeNgn * pair.backOdds) / pair.hedgeOdds)
        : 0;

  const [backTicket, hedgeTicket] = await Promise.all([
    bookSingleDraftLeg(pair.backLeg, params.backStakeNgn, pair.isLive),
    params.includeHedge && pair.hedgeLeg
      ? bookSingleDraftLeg(pair.hedgeLeg, hedgeStake, pair.isLive)
      : Promise.resolve(null),
  ]);

  return {
    pairId: pair.id,
    fixture: pair.fixture,
    selectionLabel: pair.selectionLabel,
    backTicket,
    hedgeTicket,
    generatedAt: new Date().toISOString(),
  };
}

// =============================================================================
// LIVE-TRADING ENGINE (10s live odds + best prediction + multi-book Trade codes)
// =============================================================================

function extractLiveScoreAndClock(sb?: SportyBetEvent, xb?: OneXBetEvent): {
  liveScore: string;
  matchClock: string;
  matchPeriod: string;
  stats: LiveMatchStats | null;
} {
  let liveScore = "0:0";
  let matchClock = "LIVE";
  let matchPeriod = "In-Play";
  let stats: LiveMatchStats | null = null;

  const rawSb = sb as any;
  if (rawSb?.setScore) {
    liveScore = String(rawSb.setScore);
  } else if (xb?.SC?.FS) {
    const s1 = xb.SC.FS.S1 ?? 0;
    const s2 = xb.SC.FS.S2 ?? 0;
    liveScore = `${s1}:${s2}`;
  }

  if (rawSb?.playedSeconds) {
    const ps = String(rawSb.playedSeconds);
    const mins = ps.includes(":") ? ps.split(":")[0] : ps;
    matchClock = `${mins}'`;
  } else if (xb?.SC?.TS) {
    const mins = Math.max(1, Math.floor(Number(xb.SC.TS) / 60));
    matchClock = `${mins}'`;
  } else if (xb?.SC?.SLS) {
    matchClock = String(xb.SC.SLS).replace(" minutes", "'");
  }

  if (rawSb?.matchStatus) {
    matchPeriod = String(rawSb.matchStatus);
  } else if (xb?.SC?.CPS) {
    matchPeriod = String(xb.SC.CPS);
  }

  const statList: any[] = Array.isArray(xb?.SC?.ST?.[0]?.Value) ? xb.SC.ST[0].Value : [];
  if (statList.length > 0) {
    const byId = new Map<number, { s1: number; s2: number }>();
    for (const item of statList) {
      if (item && typeof item.ID === "number") {
        const n1 = parseFloat(String(item.S1));
        const n2 = parseFloat(String(item.S2));
        if (Number.isFinite(n1) && Number.isFinite(n2)) {
          byId.set(item.ID, { s1: n1, s2: n2 });
        }
      }
    }
    stats = {
      attacksHome: byId.get(45)?.s1 ?? null,
      attacksAway: byId.get(45)?.s2 ?? null,
      dangerousHome: byId.get(58)?.s1 ?? null,
      dangerousAway: byId.get(58)?.s2 ?? null,
      possessionHome: byId.get(29)?.s1 ?? null,
      possessionAway: byId.get(29)?.s2 ?? null,
      shotsOnHome: byId.get(59)?.s1 ?? null,
      shotsOnAway: byId.get(59)?.s2 ?? null,
      cornersHome: byId.get(70)?.s1 ?? null,
      cornersAway: byId.get(70)?.s2 ?? null,
    };
  }

  return { liveScore, matchClock, matchPeriod, stats };
}

function buildLiveSignalForCluster(
  cluster: MatchedFixtureCluster,
  sbMarkets: SportyBetMarket[],
  xbOdds: OneXBetOddItem[],
  b9Odds: Record<string, number>,
  bpMarkets: BetPawaMarket[],
  byIdOut: Map<string, InternalLiveSignalRecord>,
): LiveTradingSignal | null {
  const { sb, xb } = cluster;
  const { sbLeg, xbLeg, b9Leg, bpLeg } = makeLegExtractors(
    cluster,
    sbMarkets,
    xbOdds,
    b9Odds,
    bpMarkets,
  );
  const { liveScore, matchClock, matchPeriod, stats } = extractLiveScoreAndClock(sb, xb);

  interface MarketOutcomeEval {
    key: string;
    marketLabel: string;
    outcomeLabel: string;
    quotes: BookmakerQuote[];
    fairProbPct: number;
    bestBookmaker: BookmakerName;
    bestOdds: number;
    consensusFairOdds: number;
    edgePct: number;
    tradeScore: number;
    reason: string;
  }

  const evalList: MarketOutcomeEval[] = [];

  const evaluateGroup = (
    outcomes: Array<{
      key: string;
      marketLabel: string;
      outcomeLabel: string;
      quotes: BookmakerQuote[];
      momentumBoost?: number;
      reasonHint: string;
    }>,
  ) => {
    // Compute average odds per outcome across books, then de-vig to true consensus probability
    const withAvg = outcomes.map((o) => {
      const avgOdds =
        o.quotes.length > 0
          ? o.quotes.reduce((s, q) => s + q.odds, 0) / o.quotes.length
          : 0;
      const rawImplied = avgOdds > 1.01 ? 1 / avgOdds : 0;
      return { ...o, avgOdds, rawImplied };
    });

    const validImpliedSum = withAvg.reduce((s, o) => s + o.rawImplied, 0);
    const hasCompleteMarket = withAvg.every((o) => o.rawImplied > 0) && validImpliedSum > 0.9;

    for (const item of withAvg) {
      if (item.quotes.length === 0) continue;
      const fairProb = hasCompleteMarket
        ? item.rawImplied / validImpliedSum
        : Math.min(0.88, item.rawImplied * 0.93);
      const fairProbPct = round2(fairProb * 100);
      const consensusFairOdds = fairProb > 0.02 ? round2(1 / fairProb) : item.quotes[0].odds;
      const best = item.quotes[0];
      const edgePct = round2((best.odds * fairProb - 1) * 100);

      // Prefer actionable live predictions: probability 52%-85%, multi-book liquidity, positive edge & stats boost
      if (best.odds < 1.15 || best.odds > 4.2) continue;
      const probSweetSpot = fairProbPct >= 52 && fairProbPct <= 86 ? 12 : 0;
      const boost = item.momentumBoost ?? 0;
      const bookWeight = item.quotes.length * 14;
      const edgeWeight = Math.max(-5, Math.min(18, edgePct * 2.5));
      const tradeScore = round2(fairProbPct * 0.65 + bookWeight + edgeWeight + probSweetSpot + boost);

      evalList.push({
        key: item.key,
        marketLabel: item.marketLabel,
        outcomeLabel: item.outcomeLabel,
        quotes: item.quotes,
        fairProbPct,
        bestBookmaker: best.bookmaker,
        bestOdds: best.odds,
        consensusFairOdds,
        edgePct,
        tradeScore,
        reason: item.reasonHint,
      });
    }
  };

  const homeMom =
    stats && (stats.shotsOnHome ?? 0) > (stats.shotsOnAway ?? 0) + 1 ? 6 : 0;
  const awayMom =
    stats && (stats.shotsOnAway ?? 0) > (stats.shotsOnHome ?? 0) + 1 ? 6 : 0;
  const totalShotsOn =
    stats && stats.shotsOnHome !== null && stats.shotsOnAway !== null
      ? stats.shotsOnHome + stats.shotsOnAway
      : null;

  // 1X2
  evaluateGroup([
    {
      key: "1x2-1",
      marketLabel: "1X2 Live",
      outcomeLabel: `Home Win (${cluster.homeTeam})`,
      quotes: collectQuotes([
        sbLeg(`Home Win (${cluster.homeTeam})`, "1X2", "1", "1"),
        xbLeg(`Home Win (${cluster.homeTeam})`, "1X2", 1, 1),
        b9Leg(`Home Win (${cluster.homeTeam})`, "1X2", "1X2_1"),
        bpLeg(`Home Win (${cluster.homeTeam})`, "1X2", "3743", "3744"),
      ]),
      momentumBoost: homeMom,
      reasonHint: homeMom > 0 ? "Home leading on live shots on target & pressure" : "Multi-book live consensus favorite",
    },
    {
      key: "1x2-x",
      marketLabel: "1X2 Live",
      outcomeLabel: "Draw (X)",
      quotes: collectQuotes([
        sbLeg("Draw (X)", "1X2", "1", "2"),
        xbLeg("Draw (X)", "1X2", 1, 2),
        b9Leg("Draw (X)", "1X2", "1X2_X"),
        bpLeg("Draw (X)", "1X2", "3743", "3745"),
      ]),
      reasonHint: "Live stalemate pricing across books",
    },
    {
      key: "1x2-2",
      marketLabel: "1X2 Live",
      outcomeLabel: `Away Win (${cluster.awayTeam})`,
      quotes: collectQuotes([
        sbLeg(`Away Win (${cluster.awayTeam})`, "1X2", "1", "3"),
        xbLeg(`Away Win (${cluster.awayTeam})`, "1X2", 1, 3),
        b9Leg(`Away Win (${cluster.awayTeam})`, "1X2", "1X2_2"),
        bpLeg(`Away Win (${cluster.awayTeam})`, "1X2", "3743", "3746"),
      ]),
      momentumBoost: awayMom,
      reasonHint: awayMom > 0 ? "Away leading on live shots on target & momentum" : "Multi-book live away consensus",
    },
  ]);

  // Double Chance
  evaluateGroup([
    {
      key: "dc-1x",
      marketLabel: "Double Chance",
      outcomeLabel: `${cluster.homeTeam} or Draw (1X)`,
      quotes: collectQuotes([
        sbLeg(`${cluster.homeTeam} or Draw (1X)`, "Double Chance", "10", "9"),
        xbLeg(`${cluster.homeTeam} or Draw (1X)`, "Double Chance", 8, 4),
        b9Leg(`${cluster.homeTeam} or Draw (1X)`, "Double Chance", "DC_1X"),
        bpLeg(`${cluster.homeTeam} or Draw (1X)`, "Double Chance", "4693", "4694"),
      ]),
      momentumBoost: homeMom,
      reasonHint: "High-probability live home/draw coverage",
    },
    {
      key: "dc-x2",
      marketLabel: "Double Chance",
      outcomeLabel: `Draw or ${cluster.awayTeam} (X2)`,
      quotes: collectQuotes([
        sbLeg(`Draw or ${cluster.awayTeam} (X2)`, "Double Chance", "10", "11"),
        xbLeg(`Draw or ${cluster.awayTeam} (X2)`, "Double Chance", 8, 6),
        b9Leg(`Draw or ${cluster.awayTeam} (X2)`, "Double Chance", "DC_X2"),
        bpLeg(`Draw or ${cluster.awayTeam} (X2)`, "Double Chance", "4693", "4695"),
      ]),
      momentumBoost: awayMom,
      reasonHint: "High-probability live away/draw coverage",
    },
  ]);

  // Over/Under live goals
  for (const line of [1.5, 2.5, 3.5]) {
    const spec = `total=${line}`;
    evaluateGroup([
      {
        key: `ou-${line}-over`,
        marketLabel: `Over/Under ${line}`,
        outcomeLabel: `Over ${line} Goals`,
        quotes: collectQuotes([
          sbLeg(`Over ${line} Goals`, `Over/Under ${line}`, "18", "12", spec),
          xbLeg(`Over ${line} Goals`, `Total ${line}`, 17, 9, line),
          b9Leg(`Over ${line} Goals`, `Over/Under ${line}`, `OU@${line}_O`),
          bpLeg(`Over ${line} Goals`, `Over/Under ${line}`, "5000", "5001", line),
        ]),
        momentumBoost: totalShotsOn !== null && totalShotsOn >= 5 ? 5 : 0,
        reasonHint: totalShotsOn !== null && totalShotsOn >= 5 ? `Active shot volume (${totalShotsOn} shots on target)` : `Live Over ${line} market edge`,
      },
      {
        key: `ou-${line}-under`,
        marketLabel: `Over/Under ${line}`,
        outcomeLabel: `Under ${line} Goals`,
        quotes: collectQuotes([
          sbLeg(`Under ${line} Goals`, `Over/Under ${line}`, "18", "13", spec),
          xbLeg(`Under ${line} Goals`, `Total ${line}`, 17, 10, line),
          b9Leg(`Under ${line} Goals`, `Over/Under ${line}`, `OU@${line}_U`),
          bpLeg(`Under ${line} Goals`, `Over/Under ${line}`, "5000", "5002", line),
        ]),
        reasonHint: `Live Under ${line} consensus ceiling`,
      },
    ]);
  }

  // BTTS
  evaluateGroup([
    {
      key: "btts-yes",
      marketLabel: "Both Teams To Score",
      outcomeLabel: "GG (Yes)",
      quotes: collectQuotes([
        sbLeg("Both Teams Score (Yes)", "GG/NG", "29", "74"),
        xbLeg("Both Teams Score (Yes)", "BTTS", 19, 180),
        b9Leg("Both Teams Score (Yes)", "GG/NG", "GGNG_Y"),
        bpLeg("Both Teams Score (Yes)", "GG/NG", "3795", "3796"),
      ]),
      reasonHint: "Open attacking exchanges across both halves",
    },
    {
      key: "btts-no",
      marketLabel: "Both Teams To Score",
      outcomeLabel: "NG (No)",
      quotes: collectQuotes([
        sbLeg("Both Teams Score (No)", "GG/NG", "29", "76"),
        xbLeg("Both Teams Score (No)", "BTTS", 19, 181),
        b9Leg("Both Teams Score (No)", "GG/NG", "GGNG_N"),
        bpLeg("Both Teams Score (No)", "GG/NG", "3795", "3797"),
      ]),
      reasonHint: "Strong defensive hold priced across books",
    },
  ]);

  if (evalList.length === 0) return null;
  evalList.sort((a, b) => b.tradeScore - a.tradeScore);

  const top = evalList[0];
  const id = `live-${cluster.clusterId}-${top.key}`;
  const fixture = `${cluster.homeTeam} vs ${cluster.awayTeam}`;

  const signalStrength: LiveTradingSignal["signalStrength"] =
    top.fairProbPct >= 66 && top.edgePct >= 1
      ? "STRONG BUY"
      : top.edgePct >= 2
        ? "VALUE EDGE"
        : "BUY";

  const signal: LiveTradingSignal = {
    id,
    fixture,
    homeTeam: cluster.homeTeam,
    awayTeam: cluster.awayTeam,
    league: cluster.league,
    liveScore,
    matchClock,
    matchPeriod,
    stats,
    marketLabel: top.marketLabel,
    outcomeLabel: top.outcomeLabel,
    confidencePct: top.fairProbPct,
    consensusFairOdds: top.consensusFairOdds,
    edgePct: top.edgePct,
    bestBookmaker: top.bestBookmaker,
    bestOdds: top.bestOdds,
    signalStrength,
    signalReason: `${top.reason} · Fair ${top.fairProbPct.toFixed(1)}% vs Best @${top.bestOdds.toFixed(2)}`,
    bookmakers: top.quotes.map((q) => q.bookmaker),
    quotes: top.quotes.map((q) => ({ bookmaker: q.bookmaker, odds: q.odds })),
    runnerUps: evalList.slice(1, 3).map((r) => ({
      marketLabel: r.marketLabel,
      outcomeLabel: r.outcomeLabel,
      confidencePct: r.fairProbPct,
      bestBookmaker: r.bestBookmaker,
      bestOdds: r.bestOdds,
      bookmakersCount: r.quotes.length,
    })),
    updatedAt: new Date().toISOString(),
  };

  byIdOut.set(id, { signal, quotes: top.quotes });
  return signal;
}

export async function scanLiveTradingSignals(
  forceRefresh = false,
): Promise<LiveTradingScanResponse> {
  const now = Date.now();
  if (!forceRefresh && liveTradeCache && now - liveTradeCache.fetchedAt < LIVE_TRADE_CACHE_TTL_MS) {
    return liveTradeCache.data;
  }
  if (!forceRefresh && liveTradeInflight) {
    return liveTradeInflight;
  }

  const run = async (): Promise<LiveTradingScanResponse> => {
    const [sbLive, xbLive, b9Live, bpLive] = await Promise.all([
      refreshSportyBetLiveEvents(),
      fetch1xBetEvents(true),
      fetchBet9jaEvents(true),
      fetchBetPawaEvents(true),
    ]);

    const clusters = clusterFixtures(sbLive, xbLive, b9Live, bpLive);

    // Also include standalone SportyBet live matches if multi-book live matches are sparse
    const usedSbIds = new Set(clusters.map((c) => c.sb?.eventId).filter(Boolean));
    if (clusters.length < 10) {
      for (const sb of sbLive) {
        if (usedSbIds.has(sb.eventId)) continue;
        const sbCat = sb.sport?.category?.name ?? "";
        const sbTour = sb.sport?.category?.tournament?.name ?? "";
        clusters.push({
          clusterId: `sb-${sb.eventId}`,
          homeTeam: sb.homeTeamName,
          awayTeam: sb.awayTeamName,
          league: sbCat && sbTour ? `${sbCat} · ${sbTour}` : sbTour || sbCat || "Live Football",
          tag: extractAgeOrReserveTag(`${sb.homeTeamName} ${sb.awayTeamName}`),
          startSec: sb.estimateStartTime ? Math.floor(sb.estimateStartTime / 1000) : 0,
          isLive: true,
          sb,
        });
        if (clusters.length >= 16) break;
      }
    }

    clusters.sort((a, b) => {
      const cA = (a.sb ? 1 : 0) + (a.xb ? 1 : 0) + (a.b9 ? 1 : 0) + (a.bp ? 1 : 0);
      const cB = (b.sb ? 1 : 0) + (b.xb ? 1 : 0) + (b.b9 ? 1 : 0) + (b.bp ? 1 : 0);
      return cB - cA;
    });

    const topClusters = clusters.slice(0, 12);
    const enriched = new Map<
      string,
      {
        sb: SportyBetMarket[];
        xb: OneXBetOddItem[];
        b9: Record<string, number>;
        bp: BetPawaMarket[];
      }
    >();

    for (let i = 0; i < topClusters.length; i += 4) {
      const batch = topClusters.slice(i, i + 4);
      await Promise.all(
        batch.map(async (c) => {
          const [fullSb, fullXb, fullB9, fullBp] = await Promise.all([
            c.sb ? fetchFullEventMarkets(c.sb.eventId) : Promise.resolve([]),
            c.xb ? fetch1xBetFullOdds(c.xb.I, true) : Promise.resolve([]),
            c.b9 ? fetchBet9jaFullMarkets(c.b9.id, true) : Promise.resolve({}),
            c.bp ? fetchBetPawaFullMarkets(c.bp.id) : Promise.resolve([]),
          ]);
          enriched.set(c.clusterId, {
            sb: fullSb.length > 0 ? fullSb : (c.sb?.markets ?? []),
            xb: fullXb.length > 0 ? fullXb : (c.xb?.E ?? []),
            b9: Object.keys(fullB9).length > 0 ? fullB9 : (c.b9?.oddsMap ?? {}),
            bp: fullBp.length > 0 ? fullBp : (c.bp?.markets ?? []),
          });
        }),
      );
    }

    const byId = new Map<string, InternalLiveSignalRecord>();
    const signals: LiveTradingSignal[] = [];

    for (const c of clusters) {
      const m = enriched.get(c.clusterId);
      const sig = buildLiveSignalForCluster(
        c,
        m?.sb ?? c.sb?.markets ?? [],
        m?.xb ?? c.xb?.E ?? [],
        m?.b9 ?? c.b9?.oddsMap ?? {},
        m?.bp ?? c.bp?.markets ?? [],
        byId,
      );
      if (sig) signals.push(sig);
    }

    signals.sort((a, b) => {
      if (a.bookmakers.length !== b.bookmakers.length) {
        return b.bookmakers.length - a.bookmakers.length;
      }
      return b.confidencePct + b.edgePct - (a.confidencePct + a.edgePct);
    });

    const payload: LiveTradingScanResponse = {
      generatedAt: new Date().toISOString(),
      refreshIntervalSec: 10,
      summary: {
        sportyLiveCount: sbLive.length,
        bet9jaLiveCount: b9Live.length,
        betPawaLiveCount: bpLive.length,
        xbLiveCount: xbLive.length,
        activeLiveFixtures: signals.length,
        strongSignalsCount: signals.filter((s) => s.signalStrength === "STRONG BUY").length,
        multiBookFixtures: signals.filter((s) => s.bookmakers.length >= 2).length,
      },
      signals,
    };

    liveTradeCache = { fetchedAt: Date.now(), data: payload, byId };
    return payload;
  };

  liveTradeInflight = run().finally(() => {
    liveTradeInflight = null;
  });
  return liveTradeInflight;
}

export async function executeLiveTradeBookAll(params: {
  predictionId: string;
  stakeNgn: number;
}): Promise<LiveTradeExecutionResponse> {
  let rec = liveTradeCache?.byId.get(params.predictionId);
  if (!rec) {
    await scanLiveTradingSignals(false);
    rec = liveTradeCache?.byId.get(params.predictionId);
  }
  if (!rec) {
    // Try matching by fixture cluster prefix in case prediction id shifted between 10s polls
    const parts = params.predictionId.split("-");
    const clusterPrefix = parts.slice(0, 3).join("-");
    for (const [k, v] of liveTradeCache?.byId.entries() ?? []) {
      if (k.startsWith(clusterPrefix)) {
        rec = v;
        break;
      }
    }
  }
  if (!rec) {
    const err = new Error(
      "This live fixture paused or settled. Pick an active live match and click Trade again.",
    ) as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }

  const { signal, quotes } = rec;
  const tickets = await Promise.all(
    quotes.map((q) => bookSingleDraftLeg(q.leg, params.stakeNgn, true)),
  );

  // Order consistently: SportyBet, Bet9ja, betPawa, 1xBet
  const rank: Record<BookmakerName, number> = {
    SportyBet: 1,
    Bet9ja: 2,
    betPawa: 3,
    "1xBet": 4,
  };
  tickets.sort((a, b) => rank[a.bookmaker] - rank[b.bookmaker]);

  const bookedCount = tickets.filter((t) => t.status !== "unavailable").length;
  const codesReadyCount = tickets.filter((t) => Boolean(t.shareCode)).length;

  return {
    predictionId: signal.id,
    fixture: signal.fixture,
    liveScore: signal.liveScore,
    matchClock: signal.matchClock,
    marketLabel: signal.marketLabel,
    outcomeLabel: signal.outcomeLabel,
    confidencePct: signal.confidencePct,
    stakeNgn: round2(params.stakeNgn),
    bookedCount,
    codesReadyCount,
    tickets,
    generatedAt: new Date().toISOString(),
  };
}
