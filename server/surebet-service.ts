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
  // SportyBet share payload fields
  sportyEventId?: string;
  sportyMarketId?: string;
  sportyOutcomeId?: string;
  sportySpecifier?: string;
  // 1xBet direct play payload fields
  xbGameId?: number;
  xbChampId?: number;
  xbLeagueId?: number;
  xbTypeId?: number;
  xbParam?: number;
  xbUrl?: string;
  xbMobileUrl?: string;
  // Bet9ja BookABetV2 payload fields
  b9EventId?: number;
  b9SelectionKey?: string;
  b9Url?: string;
  b9MobileUrl?: string;
  // betPawa booking-number payload fields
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

export interface OneXBetOddItem {
  T: number;
  G: number;
  C: number;
  P?: number;
}

export interface OneXBetEvent {
  I: number;
  CI: number;
  LI: number;
  L: string;
  LE: string;
  O1: string;
  O1E: string;
  O2: string;
  O2E: string;
  S: number; // Unix seconds
  E?: OneXBetOddItem[];
  SC?: any;
  isLive: boolean;
}

export interface MatchedFixtureCluster {
  clusterId: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  tag: string;
  startSec: number;
  isLive: boolean;
  sb?: SportyBetEvent;
  xb?: OneXBetEvent;
  b9?: Bet9jaEvent;
  bp?: BetPawaEvent;
}

export type DraftLeg = Omit<
  SurebetLeg,
  "impliedProbPct" | "stakePct" | "defaultStakeNgn" | "expectedPayoutNgn" | "betFirst"
>;

const XB_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  Accept: "application/json, text/plain, */*",
  Referer: "https://1xbet.mobi/en",
};

const CACHE_TTL_MS = 90_000;
const LIVE_CACHE_TTL_MS = 5_000;
let surebetCache: { fetchedAt: number; data: SurebetScanResponse } | null = null;
let liveSurebetCache: { fetchedAt: number; data: SurebetScanResponse } | null = null;
let scanInflight: Promise<SurebetScanResponse> | null = null;
let liveScanInflight: Promise<SurebetScanResponse> | null = null;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function slugify1xBet(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function formatXbUrl(ev: OneXBetEvent, domain: "1xbet.ng" | "1xbet.mobi"): string {
  const mode = ev.isLive ? "live" : "line";
  const leagueId = ev.LI || ev.CI || 0;
  const leagueSlug = slugify1xBet(ev.LE || ev.L);
  const matchId = ev.CI || ev.I;
  const matchSlug = slugify1xBet(`${ev.O1E || ev.O1} ${ev.O2E || ev.O2}`);
  const leagueSeg = leagueSlug ? `${leagueId}-${leagueSlug}` : String(leagueId);
  const matchSeg = matchSlug ? `${matchId}-${matchSlug}` : String(matchId);
  return `https://${domain}/en/${mode}/football/${leagueSeg}/${matchSeg}`;
}

async function fetch1xBetFeed(path: string, isLive: boolean): Promise<OneXBetEvent[]> {
  try {
    const res = await fetch(`https://1xbet.mobi/service-api/${path}`, {
      headers: XB_HEADERS,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    const rows = Array.isArray(json?.Value) ? json.Value : [];
    return rows
      .filter((r: any) => r?.I && r?.O1 && r?.O2)
      .map((r: any) => ({
        I: Number(r.I),
        CI: Number(r.CI || 0),
        LI: Number(r.LI || 0),
        L: String(r.L ?? "Football"),
        LE: String(r.LE ?? r.L ?? "Football"),
        O1: String(r.O1),
        O1E: String(r.O1E ?? r.O1),
        O2: String(r.O2),
        O2E: String(r.O2E ?? r.O2),
        S: Number(r.S || 0),
        E: Array.isArray(r.E) ? r.E : [],
        SC: r.SC ?? undefined,
        isLive,
      }));
  } catch {
    return [];
  }
}

export async function fetch1xBetEvents(liveOnly = false): Promise<OneXBetEvent[]> {
  if (liveOnly) {
    return fetch1xBetFeed("LiveFeed/Get1x2_VZip?sports=1&count=150&lng=en&mode=4&country=132", true);
  }

  const [prematch, live] = await Promise.all([
    fetch1xBetFeed("LineFeed/Get1x2_VZip?sports=1&count=250&lng=en&mode=4&country=132", false),
    fetch1xBetFeed("LiveFeed/Get1x2_VZip?sports=1&count=150&lng=en&mode=4&country=132", true),
  ]);

  const byId = new Map<number, OneXBetEvent>();
  for (const ev of [...live, ...prematch]) {
    if (!byId.has(ev.I)) byId.set(ev.I, ev);
  }
  return Array.from(byId.values());
}

export async function fetch1xBetFullOdds(gameId: number, isLive: boolean): Promise<OneXBetOddItem[]> {
  const feed = isLive ? "LiveFeed" : "LineFeed";
  try {
    const res = await fetch(
      `https://1xbet.mobi/service-api/${feed}/GetGameZip?id=${gameId}&lng=en&cfview=0&isSubGames=true&GroupEvents=true&allEventsGroupSubGames=true&countevents=250&country=132`,
      { headers: XB_HEADERS, signal: AbortSignal.timeout(8_000) },
    );
    if (!res.ok) return [];
    const json = await res.json();
    const ge = Array.isArray(json?.Value?.GE) ? json.Value.GE : [];
    const out: OneXBetOddItem[] = [];
    for (const grp of ge) {
      const lists = Array.isArray(grp?.E) ? grp.E : [];
      for (const sub of lists) {
        if (Array.isArray(sub)) {
          for (const item of sub) {
            if (item && typeof item.T === "number" && typeof item.C === "number") {
              out.push({
                T: item.T,
                G: typeof item.G === "number" ? item.G : grp.G,
                C: item.C,
                P: typeof item.P === "number" ? item.P : undefined,
              });
            }
          }
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

function getLeagueTag(text: string): string {
  return extractAgeOrReserveTag(text);
}

export function clusterFixtures(
  sbEvents: SportyBetEvent[],
  xbEvents: OneXBetEvent[],
  b9Events: Bet9jaEvent[],
  bpEvents: BetPawaEvent[],
): MatchedFixtureCluster[] {
  const clusters: MatchedFixtureCluster[] = [];

  for (const sb of sbEvents) {
    const sbCat = sb.sport?.category?.name ?? "";
    const sbTour = sb.sport?.category?.tournament?.name ?? "";
    const league = sbCat && sbTour ? `${sbCat} · ${sbTour}` : sbTour || sbCat || "Football";
    const startSec = sb.estimateStartTime ? Math.floor(sb.estimateStartTime / 1000) : 0;
    const isLive = sb.status === 1 || String(sb.matchStatus ?? "").toLowerCase() === "live";

    clusters.push({
      clusterId: `sb-${sb.eventId}`,
      homeTeam: sb.homeTeamName,
      awayTeam: sb.awayTeamName,
      league,
      tag: getLeagueTag(`${sb.homeTeamName} ${sb.awayTeamName} ${sbCat} ${sbTour}`),
      startSec,
      isLive,
      sb,
    });
  }

  for (const xb of xbEvents) {
    const xbTag = getLeagueTag(`${xb.O1} ${xb.O2} ${xb.L}`);
    let bestCluster: MatchedFixtureCluster | null = null;
    let bestScore = 0;

    for (const c of clusters) {
      if (c.xb) continue;
      if (c.tag !== xbTag) continue;
      if (c.startSec > 0 && xb.S > 0 && Math.abs(c.startSec - xb.S) > 4 * 3600) continue;

      const hSim = teamSimilarity(c.homeTeam, xb.O1);
      const aSim = teamSimilarity(c.awayTeam, xb.O2);
      if (hSim >= 0.65 && aSim >= 0.65 && hSim + aSim > bestScore) {
        bestScore = hSim + aSim;
        bestCluster = c;
      }
    }

    if (bestCluster) {
      bestCluster.xb = xb;
      if (xb.isLive) bestCluster.isLive = true;
      if (!bestCluster.startSec && xb.S) bestCluster.startSec = xb.S;
    } else {
      clusters.push({
        clusterId: `xb-${xb.I}`,
        homeTeam: xb.O1,
        awayTeam: xb.O2,
        league: xb.L,
        tag: xbTag,
        startSec: xb.S || 0,
        isLive: xb.isLive,
        xb,
      });
    }
  }

  for (const bp of bpEvents) {
    const bpTag = getLeagueTag(`${bp.homeTeam} ${bp.awayTeam} ${bp.league}`);
    const bpStartSec = bp.startUtcIso ? Math.floor(Date.parse(bp.startUtcIso) / 1000) : 0;
    let bestCluster: MatchedFixtureCluster | null = null;

    if (bp.sportradarId) {
      const srMatchId = `sr:match:${bp.sportradarId}`;
      bestCluster = clusters.find((c) => !c.bp && c.sb?.eventId === srMatchId) ?? null;
    }

    if (!bestCluster) {
      let bestScore = 0;
      for (const c of clusters) {
        if (c.bp) continue;
        if (c.tag !== bpTag) continue;
        if (c.startSec > 0 && bpStartSec > 0 && Math.abs(c.startSec - bpStartSec) > 4 * 3600) {
          continue;
        }
        const hSim = teamSimilarity(c.homeTeam, bp.homeTeam);
        const aSim = teamSimilarity(c.awayTeam, bp.awayTeam);
        if (hSim >= 0.65 && aSim >= 0.65 && hSim + aSim > bestScore) {
          bestScore = hSim + aSim;
          bestCluster = c;
        }
      }
    }

    if (bestCluster) {
      bestCluster.bp = bp;
      if (bp.isLive) bestCluster.isLive = true;
      if (!bestCluster.startSec && bpStartSec) bestCluster.startSec = bpStartSec;
    } else {
      clusters.push({
        clusterId: `bp-${bp.id}`,
        homeTeam: bp.homeTeam,
        awayTeam: bp.awayTeam,
        league: bp.league,
        tag: bpTag,
        startSec: bpStartSec || 0,
        isLive: bp.isLive,
        bp,
      });
    }
  }

  for (const b9 of b9Events) {
    const b9Tag = getLeagueTag(`${b9.homeTeam} ${b9.awayTeam} ${b9.country} ${b9.league}`);
    const b9StartSec = b9.startUtcIso ? Math.floor(Date.parse(b9.startUtcIso) / 1000) : 0;
    let bestCluster: MatchedFixtureCluster | null = null;
    let bestScore = 0;

    for (const c of clusters) {
      if (c.b9) continue;
      if (c.tag !== b9Tag) continue;
      if (c.startSec > 0 && b9StartSec > 0 && Math.abs(c.startSec - b9StartSec) > 4 * 3600) {
        continue;
      }

      const hSim = teamSimilarity(c.homeTeam, b9.homeTeam);
      const aSim = teamSimilarity(c.awayTeam, b9.awayTeam);
      if (hSim >= 0.65 && aSim >= 0.65 && hSim + aSim > bestScore) {
        bestScore = hSim + aSim;
        bestCluster = c;
      }
    }

    if (bestCluster) {
      bestCluster.b9 = b9;
      if (b9.isLive) bestCluster.isLive = true;
      if (!bestCluster.startSec && b9StartSec) bestCluster.startSec = b9StartSec;
    }
  }

  return clusters.filter((c) => {
    const count = (c.sb ? 1 : 0) + (c.xb ? 1 : 0) + (c.b9 ? 1 : 0) + (c.bp ? 1 : 0);
    return count >= 2;
  });
}

export function parseSbOdd(
  markets: SportyBetMarket[],
  marketId: string,
  outcomeId: string,
  specifierMatch?: string,
): { odds: number; marketDesc: string; outcomeDesc: string; specifier: string } | null {
  const m = markets.find(
    (mk) =>
      String(mk.id) === marketId &&
      (mk.status == null || mk.status === 0) &&
      (!specifierMatch || (mk.specifier ?? "").toLowerCase() === specifierMatch.toLowerCase()),
  );
  if (!m) return null;
  const out = (m.outcomes ?? []).find(
    (o) => String(o.id) === outcomeId && (o.isActive == null || o.isActive === 1),
  );
  if (!out) return null;
  const val = parseFloat(String(out.odds));
  if (!Number.isFinite(val) || val <= 1.01) return null;
  return {
    odds: round4(val),
    marketDesc: m.desc,
    outcomeDesc: out.desc,
    specifier: m.specifier ?? "",
  };
}

export function parseXbOdd(
  items: OneXBetOddItem[],
  groupId: number,
  typeId: number,
  paramMatch?: number,
): { odds: number; param?: number } | null {
  const item = items.find(
    (e) =>
      e.G === groupId &&
      e.T === typeId &&
      (paramMatch === undefined ||
        (e.P !== undefined && Math.abs(e.P - paramMatch) < 0.001)),
  );
  if (!item || !Number.isFinite(item.C) || item.C <= 1.01) return null;
  return { odds: round4(item.C), param: item.P };
}

export function parseBpOdd(
  markets: BetPawaMarket[],
  marketTypeId: string,
  typeId: string,
  handicapNumMatch?: number,
): { odds: number; priceId: string } | null {
  const m = markets.find((mk) => mk.marketTypeId === marketTypeId);
  if (!m) return null;
  const price = m.prices.find((p) => {
    if (p.typeId !== typeId) return false;
    if (handicapNumMatch === undefined) return true;
    const rawHcp = p.handicap ?? p.specifier?.total ?? p.specifier?.hcp;
    if (rawHcp === undefined) return false;
    const num = Number(rawHcp);
    return Number.isFinite(num) && Math.abs(num - handicapNumMatch) < 0.001;
  });
  if (!price || !Number.isFinite(price.odds) || price.odds <= 1.01) return null;
  return { odds: round4(price.odds), priceId: price.priceId };
}

function buildSplitLegs(
  rawLegs: DraftLeg[],
  totalStakeNgn: number,
): {
  roiPct: number;
  impliedSumPct: number;
  profitNgn: number;
  payoutNgn: number;
  betFirstBookmaker: BookmakerName;
  betFirstReason: string;
  bookmakers: BookmakerName[];
  pairLabel: string;
  legs: SurebetLeg[];
} | null {
  if (rawLegs.length < 2) return null;
  const invSum = rawLegs.reduce((acc, l) => acc + 1 / l.odds, 0);
  if (!Number.isFinite(invSum) || invSum <= 0) return null;

  const roiPct = round2((1 / invSum - 1) * 100);
  const impliedSumPct = round2(invSum * 100);
  const payoutNgn = round2(totalStakeNgn / invSum);
  const profitNgn = round2(payoutNgn - totalStakeNgn);

  // Highest-odds leg moves fastest and carries smaller initial stake — lock it first
  let maxOddsIdx = 0;
  for (let i = 1; i < rawLegs.length; i++) {
    if (rawLegs[i].odds > rawLegs[maxOddsIdx].odds) {
      maxOddsIdx = i;
    }
  }
  const firstLeg = rawLegs[maxOddsIdx];
  const betFirstBookmaker = firstLeg.bookmaker;
  const distinctBooks = Array.from(new Set(rawLegs.map((l) => l.bookmaker)));
  const otherBooks = distinctBooks.filter((b) => b !== betFirstBookmaker);
  const otherLabel = otherBooks.join(" & ") || "other side";
  const betFirstReason = `Place ${betFirstBookmaker} (${firstLeg.outcomeLabel} @ ${firstLeg.odds.toFixed(2)}) first — higher/faster-moving odd; hedge on ${otherLabel} immediately after.`;

  const orderRank: Record<BookmakerName, number> = {
    SportyBet: 1,
    Bet9ja: 2,
    betPawa: 3,
    "1xBet": 4,
  };
  const sortedBooks = [...distinctBooks].sort((a, b) => orderRank[a] - orderRank[b]);
  const pairLabel = sortedBooks.length === 2 ? sortedBooks.join(" × ") : "3-Book Mix";

  const legs: SurebetLeg[] = rawLegs.map((l, idx) => {
    const inv = 1 / l.odds;
    const share = inv / invSum;
    const stake = round2(totalStakeNgn * share);
    return {
      ...l,
      impliedProbPct: round2(inv * 100),
      stakePct: round2(share * 100),
      defaultStakeNgn: stake,
      expectedPayoutNgn: round2(stake * l.odds),
      betFirst: idx === maxOddsIdx || l.bookmaker === betFirstBookmaker,
    };
  });

  return {
    roiPct,
    impliedSumPct,
    profitNgn,
    payoutNgn,
    betFirstBookmaker,
    betFirstReason,
    bookmakers: sortedBooks,
    pairLabel,
    legs,
  };
}

function evaluateClusterMarkets(
  cluster: MatchedFixtureCluster,
  sbMarkets: SportyBetMarket[],
  xbOdds: OneXBetOddItem[],
  b9Odds: Record<string, number>,
  bpMarkets: BetPawaMarket[],
  defaultStake = 10_000,
): SurebetOpportunity[] {
  const opps: SurebetOpportunity[] = [];
  const { sb, xb, b9, bp } = cluster;

  const kickoffMs =
    sb?.estimateStartTime ??
    (xb?.S
      ? xb.S * 1000
      : b9?.startUtcIso
        ? Date.parse(b9.startUtcIso)
        : bp?.startUtcIso
          ? Date.parse(bp.startUtcIso)
          : Date.now());
  const kickoffIso = new Date(kickoffMs).toISOString();
  const kickoffDisplay = `${kickoffIso.slice(11, 16)} UTC`;
  const fixture = `${cluster.homeTeam} vs ${cluster.awayTeam}`;
  const isLive = cluster.isLive;

  const xbUrl = xb ? formatXbUrl(xb, "1xbet.ng") : undefined;
  const xbMobileUrl = xb ? formatXbUrl(xb, "1xbet.mobi") : undefined;
  const b9Url = b9 ? `https://sports.bet9ja.com/event/${b9.id}` : undefined;
  const b9MobileUrl = b9 ? `https://mobile.bet9ja.com/#/event/${b9.id}` : undefined;
  const bpUrl = bp ? `https://www.betpawa.ng/event/${bp.id}` : undefined;

  const sbLegExact = (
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

  const xbLegExact = (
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

  const b9LegExact = (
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
      odds: round4(rawVal),
      b9EventId: b9.id,
      b9SelectionKey: selectionKey,
      b9Url,
      b9MobileUrl,
    };
  };

  const bpLegExact = (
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

  const evaluate2WayComplement = (
    slug: string,
    marketType: string,
    sideALegs: Array<DraftLeg | null>,
    sideBLegs: Array<DraftLeg | null>,
  ) => {
    const validA = sideALegs.filter((x): x is DraftLeg => Boolean(x));
    const validB = sideBLegs.filter((x): x is DraftLeg => Boolean(x));
    if (validA.length === 0 || validB.length === 0) return;

    const candidates: SurebetOpportunity[] = [];
    for (const legA of validA) {
      for (const legB of validB) {
        if (legA.bookmaker === legB.bookmaker) continue;
        const calc = buildSplitLegs([legA, legB], defaultStake);
        if (!calc || calc.roiPct < -3.5) continue;

        const bookSlug = `${legA.bookmaker}-${legB.bookmaker}`.toLowerCase().replace(/[^a-z0-9]+/g, "");
        candidates.push({
          id: `arb-${cluster.clusterId}-${bookSlug}-${slug}`,
          fixture,
          homeTeam: cluster.homeTeam,
          awayTeam: cluster.awayTeam,
          league: cluster.league,
          kickoffIso,
          kickoffDisplay,
          isLive,
          marketType,
          splitKind: "2-Way (1v1)",
          bookmakers: calc.bookmakers,
          pairLabel: calc.pairLabel,
          isSurebet: calc.roiPct > 0,
          roiPct: calc.roiPct,
          impliedSumPct: calc.impliedSumPct,
          defaultTotalStakeNgn: defaultStake,
          defaultProfitNgn: calc.profitNgn,
          defaultGuaranteedPayoutNgn: calc.payoutNgn,
          betFirstBookmaker: calc.betFirstBookmaker,
          betFirstReason: calc.betFirstReason,
          legs: calc.legs,
          sportyEventName: sb ? `${sb.homeTeamName} vs ${sb.awayTeamName}` : undefined,
          xbEventName: xb ? `${xb.O1} vs ${xb.O2}` : undefined,
          b9EventName: b9 ? `${b9.homeTeam} vs ${b9.awayTeam}` : undefined,
          bpEventName: bp ? `${bp.homeTeam} vs ${bp.awayTeam}` : undefined,
        });
      }
    }

    if (candidates.length === 0) return;
    const positive = candidates.filter((c) => c.isSurebet);
    if (positive.length > 0) {
      opps.push(...positive);
    } else {
      // Keep the tightest spread pair AND the tightest Bet9ja / betPawa pairs so coverage stays visible
      candidates.sort((a, b) => b.roiPct - a.roiPct);
      const picked = [candidates[0]];
      const bestBet9ja = candidates.find(
        (c) => !picked.some((p) => p.id === c.id) && c.bookmakers.includes("Bet9ja") && c.roiPct >= -3.0,
      );
      if (bestBet9ja) picked.push(bestBet9ja);
      const bestBetPawa = candidates.find(
        (c) => !picked.some((p) => p.id === c.id) && c.bookmakers.includes("betPawa") && c.roiPct >= -3.0,
      );
      if (bestBetPawa) picked.push(bestBetPawa);
      opps.push(...picked);
    }
  };

  // 1. Over / Under 1.5, 2.5, 3.5
  for (const line of [1.5, 2.5, 3.5]) {
    const spec = `total=${line}`;
    const overs = [
      sbLegExact(`Over ${line} Goals`, `Over/Under ${line}`, "18", "12", spec),
      xbLegExact(`Over ${line} Goals`, `Total ${line}`, 17, 9, line),
      b9LegExact(`Over ${line} Goals`, `Over/Under ${line}`, `OU@${line}_O`),
      bpLegExact(`Over ${line} Goals`, `Over/Under ${line}`, "5000", "5001", line),
    ];
    const unders = [
      sbLegExact(`Under ${line} Goals`, `Over/Under ${line}`, "18", "13", spec),
      xbLegExact(`Under ${line} Goals`, `Total ${line}`, 17, 10, line),
      b9LegExact(`Under ${line} Goals`, `Over/Under ${line}`, `OU@${line}_U`),
      bpLegExact(`Under ${line} Goals`, `Over/Under ${line}`, "5000", "5002", line),
    ];
    evaluate2WayComplement(`ou-${line}`, `Over/Under ${line}`, overs, unders);
  }

  // 2. 1X2 vs Double Chance complements (1X vs 2, X2 vs 1, 12 vs X)
  const h1List = [
    sbLegExact(`Home Win (${cluster.homeTeam})`, "1X2", "1", "1"),
    xbLegExact(`Home Win (${xb?.O1 ?? cluster.homeTeam})`, "1X2", 1, 1),
    b9LegExact(`Home Win (${b9?.homeTeam ?? cluster.homeTeam})`, "1X2", "1X2_1"),
    bpLegExact(`Home Win (${bp?.homeTeam ?? cluster.homeTeam})`, "1X2", "3743", "3744"),
  ];
  const dList = [
    sbLegExact("Draw (X)", "1X2", "1", "2"),
    xbLegExact("Draw (X)", "1X2", 1, 2),
    b9LegExact("Draw (X)", "1X2", "1X2_X"),
    bpLegExact("Draw (X)", "1X2", "3743", "3745"),
  ];
  const a2List = [
    sbLegExact(`Away Win (${cluster.awayTeam})`, "1X2", "1", "3"),
    xbLegExact(`Away Win (${xb?.O2 ?? cluster.awayTeam})`, "1X2", 1, 3),
    b9LegExact(`Away Win (${b9?.awayTeam ?? cluster.awayTeam})`, "1X2", "1X2_2"),
    bpLegExact(`Away Win (${bp?.awayTeam ?? cluster.awayTeam})`, "1X2", "3743", "3746"),
  ];
  const dc1XList = [
    sbLegExact("Home or Draw (1X)", "Double Chance", "10", "9"),
    xbLegExact("Home or Draw (1X)", "Double Chance", 8, 4),
    b9LegExact("Home or Draw (1X)", "Double Chance", "DC_1X"),
    bpLegExact("Home or Draw (1X)", "Double Chance", "4693", "4694"),
  ];
  const dc12List = [
    sbLegExact("Home or Away (12)", "Double Chance", "10", "10"),
    xbLegExact("Home or Away (12)", "Double Chance", 8, 5),
    b9LegExact("Home or Away (12)", "Double Chance", "DC_12"),
    bpLegExact("Home or Away (12)", "Double Chance", "4693", "4696"),
  ];
  const dcX2List = [
    sbLegExact("Draw or Away (X2)", "Double Chance", "10", "11"),
    xbLegExact("Draw or Away (X2)", "Double Chance", 8, 6),
    b9LegExact("Draw or Away (X2)", "Double Chance", "DC_X2"),
    bpLegExact("Draw or Away (X2)", "Double Chance", "4693", "4695"),
  ];

  evaluate2WayComplement("dc-1x-2", "1X vs Away (2)", dc1XList, a2List);
  evaluate2WayComplement("dc-x2-1", "X2 vs Home (1)", dcX2List, h1List);
  evaluate2WayComplement("dc-12-x", "12 vs Draw (X)", dc12List, dList);

  // 3. BTTS (GG/NG)
  const bttsYes = [
    sbLegExact("BTTS Yes (GG)", "GG/NG", "29", "74"),
    xbLegExact("BTTS Yes", "Both Teams to Score", 19, 180),
    b9LegExact("BTTS Yes (GG)", "GG/NG", "GGNG_Y"),
    bpLegExact("BTTS Yes (GG)", "BTTS", "3795", "3796"),
  ];
  const bttsNo = [
    sbLegExact("BTTS No (NG)", "GG/NG", "29", "76"),
    xbLegExact("BTTS No", "Both Teams to Score", 19, 181),
    b9LegExact("BTTS No (NG)", "GG/NG", "GGNG_N"),
    bpLegExact("BTTS No (NG)", "BTTS", "3795", "3797"),
  ];
  evaluate2WayComplement("btts", "BTTS (GG/NG)", bttsYes, bttsNo);

  // 4. Draw No Bet
  const dnbH = [
    sbLegExact(`${cluster.homeTeam} (DNB)`, "Draw No Bet", "11", "4"),
    xbLegExact(`${xb?.O1 ?? cluster.homeTeam} (0 / DNB)`, "Handicap 0", 2, 7, 0),
    b9LegExact(`${b9?.homeTeam ?? cluster.homeTeam} (DNB)`, "Draw No Bet", "DNB_1"),
    bpLegExact(`${bp?.homeTeam ?? cluster.homeTeam} (DNB)`, "Draw No Bet", "4703", "4704"),
  ];
  const dnbA = [
    sbLegExact(`${cluster.awayTeam} (DNB)`, "Draw No Bet", "11", "5"),
    xbLegExact(`${xb?.O2 ?? cluster.awayTeam} (0 / DNB)`, "Handicap 0", 2, 8, 0),
    b9LegExact(`${b9?.awayTeam ?? cluster.awayTeam} (DNB)`, "Draw No Bet", "DNB_2"),
    bpLegExact(`${bp?.awayTeam ?? cluster.awayTeam} (DNB)`, "Draw No Bet", "4703", "4705"),
  ];
  evaluate2WayComplement("dnb", "Draw No Bet", dnbH, dnbA);

  // 5. Asian Handicap -1.5, -0.5, 0.5, 1.5
  for (const hcp of [-1.5, -0.5, 0.5, 1.5]) {
    const opp = -hcp;
    const hLabel = hcp > 0 ? `+${hcp}` : `${hcp}`;
    const aLabel = opp > 0 ? `+${opp}` : `${opp}`;
    const ahHome = [
      sbLegExact(`${cluster.homeTeam} (${hLabel} AH)`, `Asian Handicap ${hcp}`, "16", "1714", `hcp=${hcp}`),
      xbLegExact(`${xb?.O1 ?? cluster.homeTeam} (${hLabel})`, `Handicap ${hcp}`, 2, 7, hcp),
      b9LegExact(`${b9?.homeTeam ?? cluster.homeTeam} (${hLabel} AH)`, `Asian Handicap ${hcp}`, `AH@${hcp}_1`),
      bpLegExact(`${bp?.homeTeam ?? cluster.homeTeam} (${hLabel} AH)`, `Asian Handicap ${hLabel}`, "3774", "3775", hcp),
    ];
    const ahAway = [
      sbLegExact(`${cluster.awayTeam} (${aLabel} AH)`, `Asian Handicap ${hcp}`, "16", "1715", `hcp=${hcp}`),
      xbLegExact(`${xb?.O2 ?? cluster.awayTeam} (${aLabel})`, `Handicap ${opp}`, 2, 8, opp),
      b9LegExact(`${b9?.awayTeam ?? cluster.awayTeam} (${aLabel} AH)`, `Asian Handicap ${opp}`, `AH@${hcp}_2`),
      bpLegExact(`${bp?.awayTeam ?? cluster.awayTeam} (${aLabel} AH)`, `Asian Handicap ${aLabel}`, "3774", "3776", opp),
    ];
    evaluate2WayComplement(`ah-${hcp}`, `Asian Handicap (${hLabel})`, ahHome, ahAway);
  }

  // 6. 3-Way 1X2 Cross-Book (best 1, best X, best 2 across available bookmakers, must use >=2 books)
  const valid1 = h1List.filter((x): x is DraftLeg => Boolean(x));
  const validX = dList.filter((x): x is DraftLeg => Boolean(x));
  const valid2 = a2List.filter((x): x is DraftLeg => Boolean(x));
  if (valid1.length > 0 && validX.length > 0 && valid2.length > 0) {
    valid1.sort((a, b) => b.odds - a.odds);
    validX.sort((a, b) => b.odds - a.odds);
    valid2.sort((a, b) => b.odds - a.odds);
    const pick1 = valid1[0];
    const pickX = validX[0];
    const pick2 = valid2[0];
    const booksUsed = new Set([pick1.bookmaker, pickX.bookmaker, pick2.bookmaker]);

    if (booksUsed.size >= 2) {
      const calc3 = buildSplitLegs([pick1, pickX, pick2], defaultStake);
      if (calc3 && calc3.roiPct >= -2.5) {
        opps.push({
          id: `arb-${cluster.clusterId}-1x2`,
          fixture,
          homeTeam: cluster.homeTeam,
          awayTeam: cluster.awayTeam,
          league: cluster.league,
          kickoffIso,
          kickoffDisplay,
          isLive,
          marketType: "1X2 (3-Way)",
          splitKind: "3-Way (1X2)",
          bookmakers: calc3.bookmakers,
          pairLabel: calc3.pairLabel,
          isSurebet: calc3.roiPct > 0,
          roiPct: calc3.roiPct,
          impliedSumPct: calc3.impliedSumPct,
          defaultTotalStakeNgn: defaultStake,
          defaultProfitNgn: calc3.profitNgn,
          defaultGuaranteedPayoutNgn: calc3.payoutNgn,
          betFirstBookmaker: calc3.betFirstBookmaker,
          betFirstReason: calc3.betFirstReason,
          legs: calc3.legs,
          sportyEventName: sb ? `${sb.homeTeamName} vs ${sb.awayTeamName}` : undefined,
          xbEventName: xb ? `${xb.O1} vs ${xb.O2}` : undefined,
          b9EventName: b9 ? `${b9.homeTeam} vs ${b9.awayTeam}` : undefined,
          bpEventName: bp ? `${bp.homeTeam} vs ${bp.awayTeam}` : undefined,
        });
      }
    }
  }

  return opps;
}

function findCachedOpportunity(opportunityId: string): SurebetOpportunity | undefined {
  const candidates = [liveSurebetCache, surebetCache]
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
    .sort((a, b) => b.fetchedAt - a.fetchedAt);
  for (const c of candidates) {
    const found = c.data.opportunities.find((o) => o.id === opportunityId);
    if (found) return found;
  }
  return undefined;
}

export async function scanSportyBetVs1xBetSurebets(
  forceRefresh = false,
  liveOnly = false,
): Promise<SurebetScanResponse> {
  const now = Date.now();

  if (liveOnly) {
    if (!forceRefresh && liveSurebetCache && now - liveSurebetCache.fetchedAt < LIVE_CACHE_TTL_MS) {
      return liveSurebetCache.data;
    }
    if (liveScanInflight) {
      return liveScanInflight;
    }

    const runLive = async (): Promise<SurebetScanResponse> => {
      const [sbLiveEvents, xbLiveEvents, b9LiveEvents, bpLiveEvents] = await Promise.all([
        refreshSportyBetLiveEvents(),
        fetch1xBetEvents(true),
        fetchBet9jaEvents(true),
        fetchBetPawaEvents(true),
      ]);

      const clusters = clusterFixtures(sbLiveEvents, xbLiveEvents, b9LiveEvents, bpLiveEvents);
      const preliminary: Array<{ cluster: MatchedFixtureCluster; maxRoi: number }> = [];

      for (const cluster of clusters) {
        const baseOpps = evaluateClusterMarkets(
          cluster,
          cluster.sb?.markets ?? [],
          cluster.xb?.E ?? [],
          cluster.b9?.oddsMap ?? {},
          cluster.bp?.markets ?? [],
        );
        const maxRoi = baseOpps.length > 0 ? Math.max(...baseOpps.map((o) => o.roiPct)) : -99;
        preliminary.push({ cluster, maxRoi });
      }

      preliminary.sort((a, b) => b.maxRoi - a.maxRoi);
      const deepTargets = preliminary.slice(0, 8);
      const enrichedMap = new Map<string, SurebetOpportunity[]>();

      await Promise.all(
        deepTargets.map(async ({ cluster }) => {
          const [fullSb, fullXb, fullB9, fullBp] = await Promise.all([
            cluster.sb ? fetchFullEventMarkets(cluster.sb.eventId) : Promise.resolve([]),
            cluster.xb ? fetch1xBetFullOdds(cluster.xb.I, true) : Promise.resolve([]),
            cluster.b9 ? fetchBet9jaFullMarkets(cluster.b9.id, true) : Promise.resolve({}),
            cluster.bp ? fetchBetPawaFullMarkets(cluster.bp.id) : Promise.resolve([]),
          ]);
          const sbMkts = fullSb.length > 0 ? fullSb : (cluster.sb?.markets ?? []);
          const xbMkts = fullXb.length > 0 ? fullXb : (cluster.xb?.E ?? []);
          const b9Mkts =
            Object.keys(fullB9).length > 0 ? fullB9 : (cluster.b9?.oddsMap ?? {});
          const bpMkts = fullBp.length > 0 ? fullBp : (cluster.bp?.markets ?? []);
          enrichedMap.set(
            cluster.clusterId,
            evaluateClusterMarkets(cluster, sbMkts, xbMkts, b9Mkts, bpMkts),
          );
        }),
      );

      const liveOpps: SurebetOpportunity[] = [];
      for (const { cluster } of preliminary) {
        const opps =
          enrichedMap.get(cluster.clusterId) ??
          evaluateClusterMarkets(
            cluster,
            cluster.sb?.markets ?? [],
            cluster.xb?.E ?? [],
            cluster.b9?.oddsMap ?? {},
            cluster.bp?.markets ?? [],
          );
        liveOpps.push(...opps);
      }

      const prematchFromFull = (surebetCache?.data.opportunities ?? []).filter((o) => !o.isLive);
      const allOpps = [...liveOpps, ...prematchFromFull];

      allOpps.sort((a, b) => {
        if (a.isSurebet !== b.isSurebet) return a.isSurebet ? -1 : 1;
        if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
        if (a.isSurebet && b.isSurebet && a.splitKind !== b.splitKind) {
          return a.splitKind === "2-Way (1v1)" ? -1 : 1;
        }
        return b.roiPct - a.roiPct;
      });

      const surebetsFound = allOpps.filter((o) => o.isSurebet).length;
      const twoWaySurebets = allOpps.filter(
        (o) => o.isSurebet && o.splitKind === "2-Way (1v1)",
      ).length;
      const liveSurebets = liveOpps.filter((o) => o.isSurebet).length;
      const bestRoiPct = allOpps.length > 0 ? allOpps[0].roiPct : 0;

      const payload: SurebetScanResponse = {
        generatedAt: new Date().toISOString(),
        cachedAt: new Date().toISOString(),
        scanMode: "live",
        summary: {
          sportyEventsCount: sbLiveEvents.length,
          xbEventsCount: xbLiveEvents.length,
          bet9jaEventsCount: b9LiveEvents.length,
          betPawaEventsCount: bpLiveEvents.length,
          matchedFixturesCount: clusters.length,
          surebetsFound,
          twoWaySurebets,
          liveSurebets,
          bestRoiPct,
          totalOpportunities: allOpps.length,
        },
        opportunities: allOpps,
        xbCouponNote:
          "Live Fast-Scan active across SportyBet, Bet9ja, betPawa, and 1xBet. SportyBet, Bet9ja & betPawa generate instant booking codes.",
      };

      liveSurebetCache = { fetchedAt: Date.now(), data: payload };
      return payload;
    };

    liveScanInflight = runLive().finally(() => {
      liveScanInflight = null;
    });
    return liveScanInflight;
  }

  if (!forceRefresh && surebetCache && now - surebetCache.fetchedAt < CACHE_TTL_MS) {
    return surebetCache.data;
  }

  if (!forceRefresh && scanInflight) {
    return scanInflight;
  }

  const run = async (): Promise<SurebetScanResponse> => {
    const [sbPoolMap, xbEvents, b9Events, bpEvents] = await Promise.all([
      getSportyBetEventPool(),
      fetch1xBetEvents(false),
      fetchBet9jaEvents(false),
      fetchBetPawaEvents(false),
    ]);

    const sbEvents = Array.from(sbPoolMap.values());
    const clusters = clusterFixtures(sbEvents, xbEvents, b9Events, bpEvents);

    const preliminary: Array<{ cluster: MatchedFixtureCluster; maxRoi: number }> = [];
    for (const cluster of clusters) {
      const baseOpps = evaluateClusterMarkets(
        cluster,
        cluster.sb?.markets ?? [],
        cluster.xb?.E ?? [],
        cluster.b9?.oddsMap ?? {},
        cluster.bp?.markets ?? [],
      );
      const maxRoi = baseOpps.length > 0 ? Math.max(...baseOpps.map((o) => o.roiPct)) : -99;
      preliminary.push({ cluster, maxRoi });
    }

    preliminary.sort((a, b) => {
      if (a.cluster.isLive !== b.cluster.isLive) return a.cluster.isLive ? -1 : 1;
      return b.maxRoi - a.maxRoi;
    });

    const deepTargets = preliminary.slice(0, 16);
    const enrichedMap = new Map<string, SurebetOpportunity[]>();

    for (let i = 0; i < deepTargets.length; i += 4) {
      const batch = deepTargets.slice(i, i + 4);
      await Promise.all(
        batch.map(async ({ cluster }) => {
          const [fullSb, fullXb, fullB9, fullBp] = await Promise.all([
            cluster.sb ? fetchFullEventMarkets(cluster.sb.eventId) : Promise.resolve([]),
            cluster.xb
              ? fetch1xBetFullOdds(cluster.xb.I, cluster.xb.isLive)
              : Promise.resolve([]),
            cluster.b9
              ? fetchBet9jaFullMarkets(cluster.b9.id, cluster.b9.isLive)
              : Promise.resolve({}),
            cluster.bp ? fetchBetPawaFullMarkets(cluster.bp.id) : Promise.resolve([]),
          ]);
          const sbMkts = fullSb.length > 0 ? fullSb : (cluster.sb?.markets ?? []);
          const xbMkts = fullXb.length > 0 ? fullXb : (cluster.xb?.E ?? []);
          const b9Mkts =
            Object.keys(fullB9).length > 0 ? fullB9 : (cluster.b9?.oddsMap ?? {});
          const bpMkts = fullBp.length > 0 ? fullBp : (cluster.bp?.markets ?? []);
          enrichedMap.set(
            cluster.clusterId,
            evaluateClusterMarkets(cluster, sbMkts, xbMkts, b9Mkts, bpMkts),
          );
        }),
      );
    }

    const allOpps: SurebetOpportunity[] = [];
    for (const { cluster } of preliminary) {
      const opps =
        enrichedMap.get(cluster.clusterId) ??
        evaluateClusterMarkets(
          cluster,
          cluster.sb?.markets ?? [],
          cluster.xb?.E ?? [],
          cluster.b9?.oddsMap ?? {},
          cluster.bp?.markets ?? [],
        );
      allOpps.push(...opps);
    }

    allOpps.sort((a, b) => {
      if (a.isSurebet !== b.isSurebet) return a.isSurebet ? -1 : 1;
      if (a.isSurebet && b.isSurebet && a.splitKind !== b.splitKind) {
        return a.splitKind === "2-Way (1v1)" ? -1 : 1;
      }
      return b.roiPct - a.roiPct;
    });

    const surebetsFound = allOpps.filter((o) => o.isSurebet).length;
    const twoWaySurebets = allOpps.filter(
      (o) => o.isSurebet && o.splitKind === "2-Way (1v1)",
    ).length;
    const liveSurebets = allOpps.filter((o) => o.isSurebet && o.isLive).length;
    const bestRoiPct = allOpps.length > 0 ? allOpps[0].roiPct : 0;

    const payload: SurebetScanResponse = {
      generatedAt: new Date().toISOString(),
      cachedAt: new Date().toISOString(),
      scanMode: "full",
      summary: {
        sportyEventsCount: sbEvents.length,
        xbEventsCount: xbEvents.length,
        bet9jaEventsCount: b9Events.length,
        betPawaEventsCount: bpEvents.length,
        matchedFixturesCount: clusters.length,
        surebetsFound,
        twoWaySurebets,
        liveSurebets,
        bestRoiPct,
        totalOpportunities: allOpps.length,
      },
      opportunities: allOpps,
      xbCouponNote:
        "SportyBet, Bet9ja & betPawa generate live shareable booking codes directly. 1xBet opens the exact match page directly (tap the odd on the match page to add to Bet slip).",
    };

    surebetCache = { fetchedAt: Date.now(), data: payload };
    return payload;
  };

  scanInflight = run().finally(() => {
    scanInflight = null;
  });

  return scanInflight;
}

async function resolveOpportunity(
  opportunityId: string,
  todayWindow?: TodayWindow,
): Promise<SurebetOpportunity> {
  let opp = findCachedOpportunity(opportunityId);
  if (!opp) {
    const scan = await scanSportyBetVs1xBetSurebets(false, false);
    opp = scan.opportunities.find((o) => o.id === opportunityId);
  }
  if (!opp) {
    const err = new Error(
      "Selected arbitrage opportunity expired or not found. Refresh Surebet scan.",
    ) as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }
  const activeWindow = todayWindow ?? getDefaultTodayWindow();
  if (
    !isKickoffTodayOrLive(
      {
        kickoffIso: opp.kickoffIso,
        kickoffDisplay: opp.kickoffDisplay,
        isLive: opp.isLive,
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
  return opp;
}

export async function bookSurebetSportyBetSide(params: {
  opportunityId: string;
  totalStakeNgn: number;
  todayWindow?: TodayWindow;
}): Promise<{
  shareCode: string;
  shareUrl: string;
  fixture: string;
  legsCount: number;
  totalOdds: string;
  totalSportyStakeNgn: number;
  legs: Array<{ outcomeLabel: string; marketLabel: string; odds: number; stakeNgn: number }>;
}> {
  const opp = await resolveOpportunity(params.opportunityId, params.todayWindow);
  const sportyLegs = opp.legs.filter((l) => l.bookmaker === "SportyBet");
  if (sportyLegs.length === 0) {
    const err = new Error("This arbitrage leg does not require a SportyBet ticket.") as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const selections = sportyLegs.map((l) => ({
    eventId: l.sportyEventId ?? "",
    marketId: l.sportyMarketId ?? "1",
    outcomeId: l.sportyOutcomeId ?? "1",
    specifier: l.sportySpecifier ?? "",
  }));

  const shareRes = await postSportyBetShare(selections);
  if (shareRes?.bizCode !== 10000 || !shareRes?.data?.shareCode) {
    const err = new Error(
      shareRes?.message || "SportyBet temporarily paused or suspended this selection.",
    ) as Error & { statusCode?: number };
    err.statusCode = 502;
    throw err;
  }

  const shareCode = String(shareRes.data.shareCode);
  const shareUrl = `https://www.sportybet.com/ng/?shareCode=${encodeURIComponent(shareCode)}`;
  const legsWithStakes = sportyLegs.map((l) => ({
    outcomeLabel: l.outcomeLabel,
    marketLabel: l.marketLabel,
    odds: l.odds,
    stakeNgn: round2(params.totalStakeNgn * (l.stakePct / 100)),
  }));
  const totalOdds = sportyLegs.reduce((acc, l) => acc * l.odds, 1).toFixed(2);

  return {
    shareCode,
    shareUrl,
    fixture: opp.fixture,
    legsCount: sportyLegs.length,
    totalOdds,
    totalSportyStakeNgn: round2(legsWithStakes.reduce((acc, l) => acc + l.stakeNgn, 0)),
    legs: legsWithStakes,
  };
}

export async function bookSurebetBet9jaSide(params: {
  opportunityId: string;
  totalStakeNgn: number;
  todayWindow?: TodayWindow;
}): Promise<{
  shareCode: string;
  shareUrl: string;
  mobileUrl: string;
  fixture: string;
  legsCount: number;
  totalOdds: string;
  totalBet9jaStakeNgn: number;
  legs: Array<{ outcomeLabel: string; marketLabel: string; odds: number; stakeNgn: number }>;
}> {
  const opp = await resolveOpportunity(params.opportunityId, params.todayWindow);
  const b9Legs = opp.legs.filter((l) => l.bookmaker === "Bet9ja");
  if (b9Legs.length === 0) {
    const err = new Error("This arbitrage leg does not require a Bet9ja ticket.") as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const legsWithStakes = b9Legs.map((l) => ({
    eventId: l.b9EventId ?? 0,
    selectionKey: l.b9SelectionKey ?? "S_1X2_1",
    outcomeLabel: l.outcomeLabel,
    marketLabel: l.marketLabel,
    odds: l.odds,
    stakeNgn: round2(params.totalStakeNgn * (l.stakePct / 100)),
  }));

  const booked = await postBet9jaBookABet(
    legsWithStakes.map((l) => ({
      eventId: l.eventId,
      selectionKey: l.selectionKey,
      odds: l.odds,
      stakeNgn: l.stakeNgn,
    })),
    opp.isLive,
  );

  return {
    shareCode: booked.shareCode,
    shareUrl: booked.shareUrl,
    mobileUrl: booked.mobileUrl,
    fixture: opp.fixture,
    legsCount: booked.legsCount,
    totalOdds: booked.totalOdds,
    totalBet9jaStakeNgn: round2(legsWithStakes.reduce((acc, l) => acc + l.stakeNgn, 0)),
    legs: legsWithStakes.map((l) => ({
      outcomeLabel: l.outcomeLabel,
      marketLabel: l.marketLabel,
      odds: l.odds,
      stakeNgn: l.stakeNgn,
    })),
  };
}

export async function bookSurebetBetPawaSide(params: {
  opportunityId: string;
  totalStakeNgn: number;
  todayWindow?: TodayWindow;
}): Promise<{
  shareCode: string;
  shareUrl: string;
  eventUrl: string;
  fixture: string;
  legsCount: number;
  totalOdds: string;
  totalBetPawaStakeNgn: number;
  legs: Array<{ outcomeLabel: string; marketLabel: string; odds: number; stakeNgn: number }>;
}> {
  const opp = await resolveOpportunity(params.opportunityId, params.todayWindow);
  const bpLegs = opp.legs.filter((l) => l.bookmaker === "betPawa");
  if (bpLegs.length === 0) {
    const err = new Error("This arbitrage leg does not require a betPawa ticket.") as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const priceIds = bpLegs.map((l) => l.bpPriceId ?? "").filter(Boolean);
  const booked = await postBetPawaBookingCode(priceIds, bpLegs[0]?.bpEventId);
  const legsWithStakes = bpLegs.map((l) => ({
    outcomeLabel: l.outcomeLabel,
    marketLabel: l.marketLabel,
    odds: l.odds,
    stakeNgn: round2(params.totalStakeNgn * (l.stakePct / 100)),
  }));
  const totalOdds = bpLegs.reduce((acc, l) => acc * l.odds, 1).toFixed(2);

  return {
    shareCode: booked.shareCode,
    shareUrl: booked.shareUrl,
    eventUrl: booked.eventUrl,
    fixture: opp.fixture,
    legsCount: booked.legsCount,
    totalOdds,
    totalBetPawaStakeNgn: round2(legsWithStakes.reduce((acc, l) => acc + l.stakeNgn, 0)),
    legs: legsWithStakes,
  };
}

export async function bookSurebet1xBetSide(params: {
  opportunityId: string;
  totalStakeNgn: number;
  todayWindow?: TodayWindow;
}): Promise<{
  fixture: string;
  tickets: OneXBetPlayTicket[];
  total1xBetStakeNgn: number;
  note: string;
}> {
  const opp = await resolveOpportunity(params.opportunityId, params.todayWindow);
  const xbLegs = opp.legs.filter((l) => l.bookmaker === "1xBet");
  if (xbLegs.length === 0) {
    const err = new Error("This arbitrage leg does not require a 1xBet ticket.") as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const tickets: OneXBetPlayTicket[] = xbLegs.map((l) => {
    const stakeNgn = round2(params.totalStakeNgn * (l.stakePct / 100));
    const gameId = l.xbGameId ?? 0;
    const champId = l.xbChampId ?? 0;
    const mode = opp.isLive ? "live" : "line";
    const fallbackUrl = `https://1xbet.ng/en/${mode}/football/${l.xbLeagueId || champId}/${champId || gameId}`;
    const fallbackMobiUrl = `https://1xbet.mobi/en/${mode}/football/${l.xbLeagueId || champId}/${champId || gameId}`;
    return {
      fixture: opp.fixture,
      league: opp.league,
      isLive: opp.isLive,
      marketLabel: l.marketLabel,
      outcomeLabel: l.outcomeLabel,
      odds: l.odds,
      stakeNgn,
      expectedReturnNgn: round2(stakeNgn * l.odds),
      xbGameId: gameId,
      xbChampId: champId,
      playUrl: l.xbUrl || fallbackUrl,
      mobileUrl: l.xbMobileUrl || fallbackMobiUrl,
      note: `Match opens directly — tap ${l.marketLabel} → ${l.outcomeLabel} (@ ${l.odds.toFixed(2)}) to add it to Bet slip, then enter ₦${stakeNgn.toLocaleString()}.`,
      generatedAt: new Date().toISOString(),
    };
  });

  return {
    fixture: opp.fixture,
    tickets,
    total1xBetStakeNgn: round2(tickets.reduce((acc, t) => acc + t.stakeNgn, 0)),
    note:
      "Play 1xBet opens the exact match page directly. Unlike SportyBet, Bet9ja & betPawa booking codes, 1xBet requires tapping the odd on the match page to load Bet slip.",
  };
}

export async function bookBothSurebetSides(params: {
  opportunityId: string;
  totalStakeNgn: number;
  todayWindow?: TodayWindow;
}): Promise<{
  fixture: string;
  bookmakers: BookmakerName[];
  betFirstBookmaker: BookmakerName;
  betFirstReason: string;
  sportybet: Awaited<ReturnType<typeof bookSurebetSportyBetSide>> | null;
  sportybetError: string | null;
  bet9ja: Awaited<ReturnType<typeof bookSurebetBet9jaSide>> | null;
  bet9jaError: string | null;
  betpawa: Awaited<ReturnType<typeof bookSurebetBetPawaSide>> | null;
  betpawaError: string | null;
  onexbet: Awaited<ReturnType<typeof bookSurebet1xBetSide>> | null;
  onexbetError: string | null;
  generatedAt: string;
}> {
  const opp = await resolveOpportunity(params.opportunityId, params.todayWindow);
  const hasSporty = opp.legs.some((l) => l.bookmaker === "SportyBet");
  const hasBet9ja = opp.legs.some((l) => l.bookmaker === "Bet9ja");
  const hasBetPawa = opp.legs.some((l) => l.bookmaker === "betPawa");
  const hasXb = opp.legs.some((l) => l.bookmaker === "1xBet");

  const [sbSettled, b9Settled, bpSettled, xbSettled] = await Promise.all([
    hasSporty
      ? bookSurebetSportyBetSide(params).then(
          (val) => ({ ok: true as const, val }),
          (e) => ({ ok: false as const, err: e instanceof Error ? e.message : "SportyBet booking paused." }),
        )
      : Promise.resolve(null),
    hasBet9ja
      ? bookSurebetBet9jaSide(params).then(
          (val) => ({ ok: true as const, val }),
          (e) => ({ ok: false as const, err: e instanceof Error ? e.message : "Bet9ja booking paused." }),
        )
      : Promise.resolve(null),
    hasBetPawa
      ? bookSurebetBetPawaSide(params).then(
          (val) => ({ ok: true as const, val }),
          (e) => ({ ok: false as const, err: e instanceof Error ? e.message : "betPawa booking paused." }),
        )
      : Promise.resolve(null),
    hasXb
      ? bookSurebet1xBetSide(params).then(
          (val) => ({ ok: true as const, val }),
          (e) => ({ ok: false as const, err: e instanceof Error ? e.message : "1xBet ticket error." }),
        )
      : Promise.resolve(null),
  ]);

  return {
    fixture: opp.fixture,
    bookmakers: opp.bookmakers,
    betFirstBookmaker: opp.betFirstBookmaker,
    betFirstReason: opp.betFirstReason,
    sportybet: sbSettled?.ok ? sbSettled.val : null,
    sportybetError: sbSettled && !sbSettled.ok ? sbSettled.err : null,
    bet9ja: b9Settled?.ok ? b9Settled.val : null,
    bet9jaError: b9Settled && !b9Settled.ok ? b9Settled.err : null,
    betpawa: bpSettled?.ok ? bpSettled.val : null,
    betpawaError: bpSettled && !bpSettled.ok ? bpSettled.err : null,
    onexbet: xbSettled?.ok ? xbSettled.val : null,
    onexbetError: xbSettled && !xbSettled.ok ? xbSettled.err : null,
    generatedAt: new Date().toISOString(),
  };
}
