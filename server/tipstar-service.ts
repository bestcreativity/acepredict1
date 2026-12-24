import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { fetchDailyMatches } from "./matches-service.ts";
import type { DailyMatch } from "./prediction-engine.ts";
import type { YesterdayCalibrationSummary } from "./calibration-engine.ts";
import {
  getTrackerCalibrationFeedback,
  getTrackerSnapshot,
  markOpenedFromTipPage,
  reconcileTrackedWithRecentResults,
  recordDeepDecodePrediction,
  recordPredictedTips,
  touchCheckedTimestamp,
  type TrackerCalibrationFeedback,
  type TrackerResponsePayload,
} from "./tipster-tracker.ts";

export type TipsterSourceKey = "tipstar" | "soccertipsters";
export type TipsterTier = "Exclusive" | "Premium" | "Senior" | "Subscription";
export type TipsterMarketType =
  | "Total Goal FT"
  | "Total Goal HT"
  | "Asian Handicap FT"
  | "Asian Handicap HT"
  | "1X2 Full Time"
  | "1X2 Half Time"
  | "Other";

export interface TipsterRecentResult {
  tipId?: string;
  dateText: string;
  fixture: string;
  league: string;
  bettingType: string;
  revealedPick: string;
  odds: string;
  units: string;
  tipsterName: string;
  tipsterTier: string;
  result: "WIN" | "LOST" | "DRAW" | "OTHER";
  score: string;
}

export interface TipsterTrackRecord {
  tipsterName: string;
  tipsterSlug: string;
  wins: number;
  losses: number;
  unitsNet: number;
  winRatePct: number;
  preferredStyle: string;
  recentCalls: TipsterRecentResult[];
  overRate?: number;
  favRate?: number;
  ahHomeRate?: number;
  home1x2Rate?: number;
  draw1x2Rate?: number;
  away1x2Rate?: number;
}

export interface ScrapedPaidTip {
  id: string;
  homeTeam: string;
  awayTeam: string;
  fixture: string;
  league: string;
  kickoffIso: string;
  kickoffDisplay: string;
  bettingTypeRaw: string;
  marketType: TipsterMarketType;
  tipsterName: string;
  tipsterSlug: string;
  tipsterUrl: string;
  tipsterTier: TipsterTier;
  priceLabel: string;
  priceUsd: number | null;
  tipUrl: string;
  consensusCount: number;
  matchedEspnId: string | null;
  espnMatched: boolean;
  decodedPick: string;
  decodedConfidence: number;
  estimatedOdds: string;
  decodeSource: "ESPN + Yesterday Calibrated" | "League & Tipster Model";
  decodeBasis: string;
  tipsterRecord: TipsterTrackRecord | null;
  matchedOddsSummary: string | null;
  matchedXgSummary: string | null;
}

export interface TipstarDeepDecode {
  tipId: string;
  generatedAt: string;
  decodedPick: string;
  alternativePick: string;
  confidencePct: number;
  estimatedOdds: string;
  marketLineClue: string;
  tacticalReasoning: string;
  keySignals: string[];
  riskWarning: string;
  citations: Array<{ title: string; uri: string }>;
}

export interface TipstarSlateResponse {
  fetchedAt: string;
  source: string;
  totalTips: number;
  espnMatchedCount: number;
  clusterCount: number;
  tips: ScrapedPaidTip[];
  recentResults: TipsterRecentResult[];
}

interface CachedTipstarSlate {
  fetchedAt: number;
  data: TipstarSlateResponse;
  rawMap: Map<string, ScrapedPaidTip>;
}

const TIPSTAR_TTL_MS = 180_000;
const RECENT_TTL_MS = 20 * 60_000;
let tipstarCache: CachedTipstarSlate | null = null;
let soccertipstersCache: CachedTipstarSlate | null = null;
let recentResultsCache: {
  fetchedAt: number;
  recentResults: TipsterRecentResult[];
  allResults: TipsterRecentResult[];
  trackRecords: Map<string, TipsterTrackRecord>;
} | null = null;
let stRecentResultsCache: {
  fetchedAt: number;
  recentResults: TipsterRecentResult[];
  allResults: TipsterRecentResult[];
  trackRecords: Map<string, TipsterTrackRecord>;
} | null = null;
const deepDecodeCache = new Map<string, { fetchedAt: number; decode: TipstarDeepDecode }>();

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&rsquo;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(str: string): string {
  return decodeHtmlEntities(str.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " "));
}

function normalizeTeamName(name: string): string {
  return decodeHtmlEntities(name)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\boe\b|oe/g, "o")
    .replace(/\b(fc|sc|cf|ac|as|fk|sk|bk|ik|cd|ud|sd|ca|sv|tsv|vfl|vfb|ssc|us|rc|club|deportivo|sporting)\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function extractAgeOrReserveTag(name: string): string {
  const lower = name.toLowerCase();
  if (/\bu19\b/.test(lower)) return "u19";
  if (/\bu21\b/.test(lower)) return "u21";
  if (/\bu23\b/.test(lower)) return "u23";
  if (/\b(women|ladies|fem|feminino|frauen)\b/.test(lower)) return "w";
  if (/\b(reserves|ii|b)\b/.test(lower)) return "res";
  return "";
}

function teamSimilarity(aRaw: string, bRaw: string): number {
  const tagA = extractAgeOrReserveTag(aRaw);
  const tagB = extractAgeOrReserveTag(bRaw);
  if (tagA !== tagB) return 0;

  const a = normalizeTeamName(aRaw);
  const b = normalizeTeamName(bRaw);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return 0.88;

  const tokA = a.split(" ").filter((w) => w.length >= 2);
  const tokB = b.split(" ").filter((w) => w.length >= 2);
  if (tokA.length === 0 || tokB.length === 0) return 0;
  let matches = 0;
  for (const ta of tokA) {
    if (
      tokB.some(
        (tb) =>
          tb === ta ||
          (ta.length >= 5 && tb.length >= 5 && editDistance(ta, tb) <= 2),
      )
    ) {
      matches++;
    }
  }
  return matches / Math.max(tokA.length, tokB.length);
}

function findMatchingEspnFixture(
  homeTeam: string,
  awayTeam: string,
  espnMatches: DailyMatch[],
): DailyMatch | null {
  let best: DailyMatch | null = null;
  let bestScore = 0;

  for (const m of espnMatches) {
    const hSim = Math.max(
      teamSimilarity(homeTeam, m.home.name),
      teamSimilarity(homeTeam, m.home.shortName),
    );
    const aSim = Math.max(
      teamSimilarity(awayTeam, m.away.name),
      teamSimilarity(awayTeam, m.away.shortName),
    );
    if (hSim >= 0.65 && aSim >= 0.65) {
      const combined = hSim + aSim;
      if (combined > bestScore) {
        bestScore = combined;
        best = m;
      }
    }
  }
  return best;
}

function classifyBettingType(raw: string): TipsterMarketType {
  const s = raw.toLowerCase();
  const isHalf = /\b(half|h\.t\.?|ht|1h|first half)\b/i.test(s) || s.includes("h.t");
  const isTotal =
    s.includes("total goal") ||
    s.includes("over / under") ||
    s.includes("over/under") ||
    s.includes("over under");
  if (isTotal && isHalf) return "Total Goal HT";
  if (isTotal) return "Total Goal FT";
  if (s.includes("asian handicap") && isHalf) return "Asian Handicap HT";
  if (s.includes("asian handicap")) return "Asian Handicap FT";
  const isFixed = s.includes("fixed odd") || s.includes("1x2") || s.includes("fixed draw");
  if (isFixed && isHalf) return "1X2 Half Time";
  if (isFixed) return "1X2 Full Time";
  return "Other";
}

function formatSpread(line: number): string {
  if (line === 0) return "0.0";
  return line > 0 ? `+${line}` : `${line}`;
}

function roundToQuarter(val: number): number {
  return Math.round(val * 4) / 4;
}

function parseTipTable(
  html: string,
  tier: TipsterTier,
): Array<{
  id: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffIso: string;
  kickoffDisplay: string;
  bettingTypeRaw: string;
  marketType: TipsterMarketType;
  tipsterName: string;
  tipsterSlug: string;
  tipsterUrl: string;
  tipsterTier: TipsterTier;
  priceLabel: string;
  priceUsd: number | null;
  tipUrl: string;
}> {
  const rows: Array<any> = [];
  const trMatches = html.match(/<tr\b[^>]*itemtype="http:\/\/schema\.org\/SportsEvent"[\s\S]*?<\/tr>/gi) ?? [];

  for (const tr of trMatches) {
    const urlMatch = tr.match(/href="(https?:\/\/[^"]*fixture-tips(\d+)\.html)"/i) ??
      tr.match(/content="\/fixture-tips(\d+)\.html"/i);
    const id = urlMatch?.[2] ?? urlMatch?.[1] ?? "";
    if (!id || !/^\d+$/.test(id)) continue;

    const tipUrl = `https://www.sportsprediction.asia/fixture-tips${id}.html`;

    const homeMeta = tr.match(/itemprop="homeTeam"[\s\S]*?itemprop="name"\s+content="([^"]+)"/i);
    const awayMeta = tr.match(/itemprop="awayTeam"[\s\S]*?itemprop="name"\s+content="([^"]+)"/i);
    const linkTeam = tr.match(/class="view">([\s\S]*?)<\/a>/i);

    let homeTeam = homeMeta?.[1] ? decodeHtmlEntities(homeMeta[1]) : "";
    let awayTeam = awayMeta?.[1] ? decodeHtmlEntities(awayMeta[1]) : "";
    if ((!homeTeam || !awayTeam) && linkTeam?.[1]) {
      const parts = stripTags(linkTeam[1]).split(/\s+-\s+|\s+vs\s+/i);
      homeTeam = homeTeam || (parts[0] ?? "").trim();
      awayTeam = awayTeam || (parts[1] ?? "").trim();
    }
    if (!homeTeam || !awayTeam) continue;

    const leagueMeta = tr.match(/itemprop="name address"\s+content="([^"]+)"/i);
    const leagueB = tr.match(/<b\s+class="event">([\s\S]*?)<\/b>/i);
    const league = decodeHtmlEntities(leagueMeta?.[1] ?? stripTags(leagueB?.[1] ?? "International"));

    const startMeta = tr.match(/itemprop="startDate"\s+datetime="([^"]+)"/i);
    const kickoffRaw = startMeta?.[1] ?? "";
    const kickoffIso = kickoffRaw ? kickoffRaw.replace(" ", "T") + "Z" : "";
    const kickoffDisplay = kickoffRaw ? kickoffRaw.slice(5, 16) : "Today";

    const tdMatches = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    const bettingTypeRaw = tdMatches[2] ? stripTags(tdMatches[2]) : "FullTime";
    const marketType = classifyBettingType(bettingTypeRaw);

    const tipsterMatch = tr.match(
      /href="(https?:\/\/[^"]*\/soccer-tipster\/([^"]+))"[^>]*class="tipstername"[^>]*>([\s\S]*?)<\/a>/i,
    );
    const tipsterUrl = tipsterMatch?.[1] ?? "https://www.sportsprediction.asia/";
    const tipsterSlug = tipsterMatch?.[2] ?? "pro-tipster";
    const tipsterName = stripTags(tipsterMatch?.[3] ?? "Verified Tipster");

    const buyMatch = tr.match(/BUY TIPS FOR \$([0-9,.]+)/i);
    const cartMatch = tr.match(/addtocart\('\d+','([0-9.]+)'\)/i);
    let priceUsd: number | null = null;
    let priceLabel = tier === "Subscription" ? "Sub Plan" : "Paid VIP";
    if (buyMatch?.[1]) {
      priceUsd = parseFloat(buyMatch[1].replace(/,/g, ""));
      priceLabel = `$${buyMatch[1]}`;
    } else if (cartMatch?.[1]) {
      priceUsd = parseFloat(cartMatch[1]);
      priceLabel = `$${priceUsd.toFixed(0)}`;
    } else if (tier === "Subscription") {
      priceLabel = "Sub Plan";
    }

    rows.push({
      id,
      homeTeam,
      awayTeam,
      league,
      kickoffIso,
      kickoffDisplay,
      bettingTypeRaw,
      marketType,
      tipsterName,
      tipsterSlug,
      tipsterUrl,
      tipsterTier: tier,
      priceLabel,
      priceUsd,
      tipUrl,
    });
  }

  return rows;
}

function parseRecentTipsterResults(html: string): {
  recentResults: TipsterRecentResult[];
  allResults: TipsterRecentResult[];
  trackRecords: Map<string, TipsterTrackRecord>;
} {
  const recentResults: TipsterRecentResult[] = [];
  const statsAcc = new Map<
    string,
    {
      tipsterName: string;
      tipsterSlug: string;
      wins: number;
      losses: number;
      unitsNet: number;
      overCount: number;
      underCount: number;
      favCount: number;
      dogCount: number;
      recentCalls: TipsterRecentResult[];
    }
  >();

  const tbodyMatch = html.match(/<table[^>]*recentresult-table[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/i);
  const trMatches = (tbodyMatch?.[1] ?? "").match(/<tr>[\s\S]*?<\/tr>/gi) ?? [];

  for (const tr of trMatches.slice(0, 120)) {
    const tds = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (tds.length < 8) continue;

    const dateText = stripTags(tds[0]);
    const teamSpan = tds[1].match(/class="team">([\s\S]*?)<\/span>/i);
    const leagueB = tds[1].match(/class="event">([\s\S]*?)<\/b>/i);
    const fixture = stripTags(teamSpan?.[1] ?? tds[1]);
    const league = stripTags(leagueB?.[1] ?? "");
    const bettingType = stripTags(tds[2]);
    const revealedPick = stripTags(tds[3]);
    const odds = stripTags(tds[4]);
    const units = stripTags(tds[5]);
    const tipsterLink = tds[6].match(/soccer-tipster\/([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    const tipsterTierMatch = tds[6].match(/tipsterlevel">([\s\S]*?)<\/b>/i);
    const tipsterSlug = tipsterLink?.[1] ?? "";
    const tipsterName = stripTags(tipsterLink?.[2] ?? tds[6]);
    const tipsterTier = stripTags(tipsterTierMatch?.[1] ?? "Tipster");

    const resRaw = stripTags(tds[7]).replace(/More Detail/gi, "").trim();
    const upperRes = resRaw.toUpperCase();
    const result: TipsterRecentResult["result"] = upperRes.startsWith("WIN")
      ? "WIN"
      : upperRes.startsWith("LOST") || upperRes.startsWith("LOSE")
        ? "LOST"
        : upperRes.startsWith("DRAW")
          ? "DRAW"
          : "OTHER";
    const scoreMatch = resRaw.match(/(\d+\s*-\s*\d+)/);
    const score = scoreMatch?.[1] ?? resRaw.replace(/^(WIN|LOST|LOSE|DRAW)\s*/i, "");

    const row: TipsterRecentResult = {
      dateText,
      fixture,
      league,
      bettingType,
      revealedPick,
      odds,
      units,
      tipsterName,
      tipsterTier,
      result,
      score,
    };
    recentResults.push(row);

    const key = tipsterSlug || tipsterName.toLowerCase();
    if (!key) continue;
    let acc = statsAcc.get(key);
    if (!acc) {
      acc = {
        tipsterName,
        tipsterSlug,
        wins: 0,
        losses: 0,
        unitsNet: 0,
        overCount: 0,
        underCount: 0,
        favCount: 0,
        dogCount: 0,
        recentCalls: [],
      };
      statsAcc.set(key, acc);
    }
    if (result === "WIN") acc.wins += 1;
    else if (result === "LOST") acc.losses += 1;
    const uNum = parseFloat(units.replace(/[^0-9.-]/g, ""));
    if (Number.isFinite(uNum)) acc.unitsNet += uNum;

    const lowerPick = revealedPick.toLowerCase();
    if (lowerPick.includes("over")) acc.overCount += 1;
    if (lowerPick.includes("under")) acc.underCount += 1;
    if (lowerPick.includes("-0.") || lowerPick.includes("-1.") || lowerPick.includes("-2.")) {
      acc.favCount += 1;
    } else if (lowerPick.includes("+")) {
      acc.dogCount += 1;
    }

    if (acc.recentCalls.length < 4) acc.recentCalls.push(row);
  }

  const trackRecords = buildTrackRecordMap(statsAcc);
  return { recentResults: recentResults.slice(0, 35), allResults: recentResults, trackRecords };
}

function classifySettledCallDirection(
  fixture: string,
  bettingType: string,
  revealedPick: string,
): {
  isOver?: boolean;
  isUnder?: boolean;
  isFav?: boolean;
  isDog?: boolean;
  ahHome?: boolean;
  ahAway?: boolean;
  outcome1x2?: "HOME" | "DRAW" | "AWAY";
} {
  const lp = revealedPick.toLowerCase().trim();
  const bt = bettingType.toLowerCase();
  if (lp.includes("over")) return { isOver: true };
  if (lp.includes("under")) return { isUnder: true };

  const parts = fixture.split(/\s+vs?\s+/i);
  const homePart = parts[0]?.trim() ?? "";
  const awayPart = parts[1]?.trim() ?? "";
  const cleanTeam = lp.replace(/\s+[+-]?\d+(?:\.\d+)?\s*(ah)?$/i, "").trim();

  if (
    lp === "home" ||
    lp === "1" ||
    lp === "away" ||
    lp === "2" ||
    lp === "draw" ||
    lp === "x" ||
    bt.includes("1x2") ||
    bt.includes("fixed odd") ||
    bt.includes("fixed draw")
  ) {
    if (lp === "draw" || lp === "x") return { outcome1x2: "DRAW" };
    if (lp === "home" || lp === "1") return { outcome1x2: "HOME" };
    if (lp === "away" || lp === "2") return { outcome1x2: "AWAY" };
    if (homePart && awayPart) {
      const hSim = teamSimilarity(cleanTeam, homePart);
      const aSim = teamSimilarity(cleanTeam, awayPart);
      if (hSim > aSim && hSim >= 0.4) return { outcome1x2: "HOME" };
      if (aSim > hSim && aSim >= 0.4) return { outcome1x2: "AWAY" };
    }
    return {};
  }

  const spreadMatch = lp.match(/([+-]?\d+(?:\.\d+)?)\s*(?:ah)?$/);
  const spreadNum = spreadMatch ? parseFloat(spreadMatch[1]) : NaN;
  const isFav = Number.isFinite(spreadNum) ? spreadNum < 0 : lp.includes("-0.") || lp.includes("-1.") || lp.includes("-2.");
  const isDog = Number.isFinite(spreadNum) ? spreadNum > 0 : lp.includes("+");

  let ahHome = false;
  let ahAway = false;
  if (homePart && awayPart) {
    const hSim = teamSimilarity(cleanTeam, homePart);
    const aSim = teamSimilarity(cleanTeam, awayPart);
    if (hSim > aSim && hSim >= 0.35) ahHome = true;
    else if (aSim > hSim && aSim >= 0.35) ahAway = true;
  }

  return { isFav, isDog, ahHome, ahAway };
}

function buildTrackRecordFromCounts(params: {
  tipsterName: string;
  tipsterSlug: string;
  wins: number;
  losses: number;
  unitsNet: number;
  overCount: number;
  underCount: number;
  favCount: number;
  dogCount: number;
  ahHomeCount: number;
  ahAwayCount: number;
  home1x2Count: number;
  draw1x2Count: number;
  away1x2Count: number;
  recentCalls: TipsterRecentResult[];
}): TipsterTrackRecord {
  const total = params.wins + params.losses;
  const winRatePct = total > 0 ? Math.round((params.wins / total) * 1000) / 10 : 50;
  const styleParts: string[] = [];

  if (params.overCount > params.underCount + 1) styleParts.push("Over Specialist");
  else if (params.underCount > params.overCount + 1) styleParts.push("Under Specialist");

  if (params.favCount > params.dogCount + 1) styleParts.push("Favorite Backer");
  else if (params.dogCount > params.favCount + 1) styleParts.push("Underdog Value Hunter");

  const total1x2 = params.home1x2Count + params.draw1x2Count + params.away1x2Count;
  if (total1x2 >= 4 && params.draw1x2Count / total1x2 >= 0.28) {
    styleParts.push("Draw Finder");
  }
  if (styleParts.length === 0) styleParts.push("Balanced Market Selector");

  const totalOu = params.overCount + params.underCount;
  const totalFavDog = params.favCount + params.dogCount;
  const totalAh = params.ahHomeCount + params.ahAwayCount;

  return {
    tipsterName: params.tipsterName,
    tipsterSlug: params.tipsterSlug,
    wins: params.wins,
    losses: params.losses,
    unitsNet: Math.round(params.unitsNet * 10) / 10,
    winRatePct,
    preferredStyle: styleParts.join(" · "),
    recentCalls: params.recentCalls,
    overRate: totalOu >= 3 ? params.overCount / totalOu : undefined,
    favRate: totalFavDog >= 3 ? params.favCount / totalFavDog : undefined,
    ahHomeRate: totalAh >= 3 ? params.ahHomeCount / totalAh : undefined,
    home1x2Rate: total1x2 >= 3 ? params.home1x2Count / total1x2 : undefined,
    draw1x2Rate: total1x2 >= 3 ? params.draw1x2Count / total1x2 : undefined,
    away1x2Rate: total1x2 >= 3 ? params.away1x2Count / total1x2 : undefined,
  };
}

export function parseSportsPredictionTipsterProfileResults(
  html: string,
  fallbackTipsterName: string,
  tipsterSlug: string,
): {
  allResults: TipsterRecentResult[];
  trackRecord: TipsterTrackRecord | null;
} {
  if (!html) return { allResults: [], trackRecord: null };

  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const tipsterName = stripTags(h1Match?.[1] ?? "") || fallbackTipsterName;

  const tbodyMatch = html.match(/<table[^>]*tperformance-result[\s\S]*?<\/table>/i);
  const trMatches = (tbodyMatch?.[0] ?? "").match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) ?? [];

  const allResults: TipsterRecentResult[] = [];
  let wins = 0;
  let losses = 0;
  let unitsNet = 0;
  let overCount = 0;
  let underCount = 0;
  let favCount = 0;
  let dogCount = 0;
  let ahHomeCount = 0;
  let ahAwayCount = 0;
  let home1x2Count = 0;
  let draw1x2Count = 0;
  let away1x2Count = 0;
  const recentCalls: TipsterRecentResult[] = [];

  for (const tr of trMatches) {
    if (/Pending For Results/i.test(tr)) continue;
    const tds = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (tds.length < 8) continue;

    const tipIdMatch = tds[0].match(/<span[^>]*display:\s*none[^>]*>\s*\d+-(\d+)\s*<\/span>/i);
    const tipId = tipIdMatch?.[1];
    const dateText = stripTags(tds[0].replace(/<span[^>]*display:\s*none[^>]*>[\s\S]*?<\/span>/gi, ""));

    const teamSpan = tds[1].match(/class="team">([\s\S]*?)<\/span>/i);
    const leagueB = tds[1].match(/class="event">([\s\S]*?)<\/b>/i);
    const fixture = stripTags(teamSpan?.[1] ?? tds[1]);
    const league = stripTags(leagueB?.[1] ?? "");
    const bettingType = stripTags(tds[2]);
    const revealedPick = stripTags(tds[3]);
    const odds = stripTags(tds[4]);
    const units = stripTags(tds[6]);

    if (!revealedPick || /postponed|pending|locked/i.test(revealedPick)) continue;

    const resRaw = stripTags(tds[7]);
    const upperRes = resRaw.toUpperCase();
    const result: TipsterRecentResult["result"] = upperRes.includes("WIN")
      ? "WIN"
      : upperRes.includes("LOSE") || upperRes.includes("LOST")
        ? "LOST"
        : upperRes.includes("DRAW")
          ? "DRAW"
          : "OTHER";
    const scoreMatch = resRaw.match(/(\d+\s*-\s*\d+(?:\s*\(\d+\s*-\s*\d+\))?)/);
    const score = scoreMatch?.[1] ?? resRaw.replace(/^(WIN|LOST|LOSE|DRAW|VOID)\s*/i, "").trim();

    const row: TipsterRecentResult = {
      tipId,
      dateText,
      fixture,
      league,
      bettingType,
      revealedPick,
      odds,
      units,
      tipsterName,
      tipsterTier: "Verified",
      result,
      score,
    };
    allResults.push(row);

    if (result === "WIN") wins++;
    else if (result === "LOST") losses++;
    const uNum = parseFloat(units.replace(/[^0-9.-]/g, ""));
    if (Number.isFinite(uNum)) unitsNet += uNum;

    const dir = classifySettledCallDirection(fixture, bettingType, revealedPick);
    if (dir.isOver) overCount++;
    if (dir.isUnder) underCount++;
    if (dir.isFav) favCount++;
    if (dir.isDog) dogCount++;
    if (dir.ahHome) ahHomeCount++;
    if (dir.ahAway) ahAwayCount++;
    if (dir.outcome1x2 === "HOME") home1x2Count++;
    else if (dir.outcome1x2 === "DRAW") draw1x2Count++;
    else if (dir.outcome1x2 === "AWAY") away1x2Count++;

    if (recentCalls.length < 4) recentCalls.push(row);
  }

  if (allResults.length === 0) return { allResults: [], trackRecord: null };

  return {
    allResults,
    trackRecord: buildTrackRecordFromCounts({
      tipsterName,
      tipsterSlug,
      wins,
      losses,
      unitsNet,
      overCount,
      underCount,
      favCount,
      dogCount,
      ahHomeCount,
      ahAwayCount,
      home1x2Count,
      draw1x2Count,
      away1x2Count,
      recentCalls,
    }),
  };
}

function buildTrackRecordMap(
  statsAcc: Map<
    string,
    {
      tipsterName: string;
      tipsterSlug: string;
      wins: number;
      losses: number;
      unitsNet: number;
      overCount: number;
      underCount: number;
      favCount: number;
      dogCount: number;
      ahHomeCount?: number;
      ahAwayCount?: number;
      home1x2Count?: number;
      draw1x2Count?: number;
      away1x2Count?: number;
      recentCalls: TipsterRecentResult[];
    }
  >,
): Map<string, TipsterTrackRecord> {
  const trackRecords = new Map<string, TipsterTrackRecord>();
  for (const [key, acc] of statsAcc.entries()) {
    trackRecords.set(
      key,
      buildTrackRecordFromCounts({
        tipsterName: acc.tipsterName,
        tipsterSlug: acc.tipsterSlug,
        wins: acc.wins,
        losses: acc.losses,
        unitsNet: acc.unitsNet,
        overCount: acc.overCount,
        underCount: acc.underCount,
        favCount: acc.favCount,
        dogCount: acc.dogCount,
        ahHomeCount: acc.ahHomeCount ?? 0,
        ahAwayCount: acc.ahAwayCount ?? 0,
        home1x2Count: acc.home1x2Count ?? 0,
        draw1x2Count: acc.draw1x2Count ?? 0,
        away1x2Count: acc.away1x2Count ?? 0,
        recentCalls: acc.recentCalls,
      }),
    );
  }
  return trackRecords;
}

function parseSoccertipstersTable(
  html: string,
  tier: TipsterTier,
): ReturnType<typeof parseTipTable> {
  const rows: ReturnType<typeof parseTipTable> = [];
  const trMatches =
    html.match(/<tr\b[^>]*itemtype="http:\/\/schema\.org\/SportsEvent"[\s\S]*?<\/tr>/gi) ?? [];

  for (let idx = 0; idx < trMatches.length; idx++) {
    const tr = trMatches[idx];
    const urlMatch =
      tr.match(/href="(https?:\/\/[^"]*fixture-tips(\d+)\.html)"/i) ??
      tr.match(/content="\/fixture-tips(\d+)\.html"/i);
    const numericId = urlMatch?.[2] ?? (urlMatch?.[1] && /^\d+$/.test(urlMatch[1]) ? urlMatch[1] : "");

    const homeMeta = tr.match(/itemprop="homeTeam"[\s\S]*?itemprop="name"\s+content="([^"]+)"/i);
    const awayMeta = tr.match(/itemprop="awayTeam"[\s\S]*?itemprop="name"\s+content="([^"]+)"/i);
    const teamSpans = [
      ...tr.matchAll(/<ul\s+class="match-team">[\s\S]*?<\/ul>/gi),
    ];
    let homeTeam = homeMeta?.[1] ? decodeHtmlEntities(homeMeta[1]) : "";
    let awayTeam = awayMeta?.[1] ? decodeHtmlEntities(awayMeta[1]) : "";
    if ((!homeTeam || !awayTeam) && teamSpans[0]) {
      const spans = [...teamSpans[0][0].matchAll(/<span>([\s\S]*?)<\/span>/gi)].map((m) =>
        stripTags(m[1]),
      );
      homeTeam = homeTeam || (spans[0] ?? "");
      awayTeam = awayTeam || (spans[1] ?? "");
    }
    if (!homeTeam || !awayTeam) continue;

    const leagueMeta = tr.match(/itemprop="name address"\s+content="([^"]+)"/i);
    const leagueSpan = tr.match(/<span\s+class="match-event">([\s\S]*?)<\/span>/i);
    const league = decodeHtmlEntities(
      leagueMeta?.[1] ?? stripTags(leagueSpan?.[1] ?? "International"),
    );

    const endMeta = tr.match(/itemprop="endDate"\s+datetime="([^"]+)"/i);
    const startMeta = tr.match(/itemprop="startDate"\s+datetime="([^"]+)"/i);
    const timeSpan = tr.match(/<span\s+class="match-time">([\s\S]*?)<\/span>/i);
    const timeText = stripTags(timeSpan?.[1] ?? "");
    const rawDt = endMeta?.[1] ?? startMeta?.[1] ?? "";

    let kickoffIso = "";
    let kickoffDisplay = "Today";
    if (rawDt && !rawDt.endsWith("00:00:00")) {
      kickoffIso = rawDt.replace(" ", "T") + "Z";
      kickoffDisplay = rawDt.slice(5, 16);
    } else if (timeText) {
      // Format on soccertipsters: DD-MM-YYYY HH:mm
      const m = timeText.match(/(\d{2})-(\d{2})-(\d{4})\s+(\d{2}:\d{2})/);
      if (m) {
        kickoffIso = `${m[3]}-${m[2]}-${m[1]}T${m[4]}:00Z`;
        kickoffDisplay = `${m[2]}-${m[1]} ${m[4]}`;
      } else {
        kickoffDisplay = timeText;
      }
    }

    const marketP = tr.match(/<td\b[^>]*>[\s\S]*?<span\s+class="match-event">[\s\S]*?<\/span>\s*<p>([\s\S]*?)<\/p>/i);
    const bettingTypeRaw = marketP?.[1] ? stripTags(marketP[1]) : "Fixed Odds F.T";
    const marketType = classifyBettingType(bettingTypeRaw);

    const tipsterMatch = tr.match(
      /href="(https?:\/\/[^"]*\/soccer-tipster\/([^"]+))"[^>]*class="tipsterlink"[^>]*>([\s\S]*?)<\/a>/i,
    );
    const tipsterUrl = tipsterMatch?.[1] ?? "https://www.soccertipsters.com/";
    const tipsterSlug = tipsterMatch?.[2] ?? "pro-tipster";
    const rawTipsterLabel = stripTags(tipsterMatch?.[3] ?? "Verified Tipster");
    const tipsterName =
      rawTipsterLabel.replace(/\s*\([^)]*Tipsters?\)\s*/gi, "").trim() || rawTipsterLabel;

    const id =
      numericId ||
      `st-${tier.toLowerCase()}-${tipsterSlug}-${idx}-${homeTeam
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "")
        .slice(0, 8)}`;
    const tipUrl = numericId
      ? `https://www.soccertipsters.com/fixture-tips${numericId}.html`
      : "https://www.soccertipsters.com/today-tips.html";

    const buyMatch = tr.match(/BUY TIPS FOR \$([0-9,.]+)/i);
    const cartMatch = tr.match(/addtocart\('\d+','([0-9.]+)'\)/i);
    let priceUsd: number | null = null;
    let priceLabel = tier === "Subscription" ? "Sub Plan" : "Paid VIP";
    if (buyMatch?.[1]) {
      priceUsd = parseFloat(buyMatch[1].replace(/,/g, ""));
      priceLabel = `$${buyMatch[1]}`;
    } else if (cartMatch?.[1]) {
      priceUsd = parseFloat(cartMatch[1]);
      priceLabel = `$${priceUsd.toFixed(0)}`;
    }

    rows.push({
      id,
      homeTeam,
      awayTeam,
      league,
      kickoffIso,
      kickoffDisplay,
      bettingTypeRaw,
      marketType,
      tipsterName,
      tipsterSlug,
      tipsterUrl,
      tipsterTier: tier,
      priceLabel,
      priceUsd,
      tipUrl,
    });
  }

  return rows;
}

function parseSoccertipstersRecentResults(html: string): {
  recentResults: TipsterRecentResult[];
  allResults: TipsterRecentResult[];
  trackRecords: Map<string, TipsterTrackRecord>;
} {
  const recentResults: TipsterRecentResult[] = [];
  const statsAcc = new Map<
    string,
    {
      tipsterName: string;
      tipsterSlug: string;
      wins: number;
      losses: number;
      unitsNet: number;
      overCount: number;
      underCount: number;
      favCount: number;
      dogCount: number;
      recentCalls: TipsterRecentResult[];
    }
  >();

  const chunks = html.split(/<div\s+class="subtable-content">/i).slice(1, 140);
  for (const chunk of chunks) {
    const dateP = chunk.match(/<span\s+class="date">\s*<p>([\s\S]*?)<\/p>/i);
    const dateText = stripTags(dateP?.[1] ?? "");

    const eventMatch = chunk.match(
      /<span\s+class="event">\s*<p>([\s\S]*?)<\/p>\s*<b>([\s\S]*?)<\/b>/i,
    );
    const fixture = stripTags(eventMatch?.[1] ?? "");
    const league = stripTags(eventMatch?.[2] ?? "");
    if (!fixture) continue;

    const tipSpan = chunk.match(/<span\s+class="tips[^"]*">([\s\S]*?)<\/span>/i);
    const oddSpan = chunk.match(/<span\s+class="odd[^"]*">([\s\S]*?)<\/span>/i);
    const pointSpan = chunk.match(/<span\s+class="point[^"]*">([\s\S]*?)<\/span>/i);
    const resultSpan = chunk.match(
      /<span\s+class="result[^"]*">\s*<p[^>]*>([\s\S]*?)<\/p>\s*<b>([\s\S]*?)<\/b>/i,
    );

    const revealedPick = stripTags(tipSpan?.[1] ?? "");
    const odds = stripTags(oddSpan?.[1] ?? "-");
    const units = stripTags(pointSpan?.[1] ?? "0");
    const resRaw = stripTags(resultSpan?.[1] ?? "").toUpperCase();
    const score = stripTags(resultSpan?.[2] ?? "");

    const result: TipsterRecentResult["result"] = resRaw.includes("WIN")
      ? "WIN"
      : resRaw.includes("LOST") || resRaw.includes("LOSE")
        ? "LOST"
        : resRaw.includes("DRAW") || resRaw.includes("PUSH")
          ? "DRAW"
          : "OTHER";

    const tipsterLink = chunk.match(
      /href="(?:https?:\/\/[^"]*)?\/soccer-tipster\/([^"]+)"[^>]*>([\s\S]*?)<\/a>/i,
    );
    const tipsterSlug = tipsterLink?.[1] ?? "";
    const fullTipster = stripTags(tipsterLink?.[2] ?? "Tipster");
    const tierMatch = fullTipster.match(/\(([^)]+)\)/);
    const tipsterTier = tierMatch?.[1] ?? "Tipster";
    const tipsterName = fullTipster.replace(/\s*\([^)]+\)\s*/g, "").trim() || fullTipster;

    const bTypeMatch = chunk.match(/fa-futbol-o[^>]*><\/i>([\s\S]*?)<\/p>/i);
    const bettingType = stripTags(bTypeMatch?.[1] ?? "Full Time");

    const row: TipsterRecentResult = {
      dateText,
      fixture,
      league,
      bettingType,
      revealedPick,
      odds,
      units,
      tipsterName,
      tipsterTier,
      result,
      score,
    };
    recentResults.push(row);

    const key = tipsterSlug || tipsterName.toLowerCase();
    if (!key) continue;
    let acc = statsAcc.get(key);
    if (!acc) {
      acc = {
        tipsterName,
        tipsterSlug,
        wins: 0,
        losses: 0,
        unitsNet: 0,
        overCount: 0,
        underCount: 0,
        favCount: 0,
        dogCount: 0,
        recentCalls: [],
      };
      statsAcc.set(key, acc);
    }
    if (result === "WIN") acc.wins += 1;
    else if (result === "LOST") acc.losses += 1;
    const uNum = parseFloat(units.replace(/[^0-9.-]/g, ""));
    if (Number.isFinite(uNum)) acc.unitsNet += uNum;

    const lowerPick = revealedPick.toLowerCase();
    if (lowerPick.includes("over")) acc.overCount += 1;
    if (lowerPick.includes("under")) acc.underCount += 1;
    if (lowerPick.includes("-0.") || lowerPick.includes("-1.") || lowerPick.includes("-2.")) {
      acc.favCount += 1;
    } else if (lowerPick.includes("+")) {
      acc.dogCount += 1;
    }
    if (acc.recentCalls.length < 4) acc.recentCalls.push(row);
  }

  return {
    recentResults: recentResults.slice(0, 40),
    allResults: recentResults,
    trackRecords: buildTrackRecordMap(statsAcc),
  };
}

function normalizeSoccertipstersNetIso(raw: string): {
  kickoffIso: string;
  kickoffDisplay: string;
} {
  const cleaned = raw.replace(/\s+/g, "").trim();
  if (!cleaned) return { kickoffIso: "", kickoffDisplay: "Today" };
  const norm = cleaned
    .replace(/([+-]\d)$/, (_m, z: string) => `${z[0]}0${z[1]}:00`)
    .replace(/([+-]\d{2})$/, "$1:00");
  const dt = new Date(norm);
  if (Number.isNaN(dt.getTime())) {
    return { kickoffIso: "", kickoffDisplay: cleaned.slice(5, 16).replace("T", " ") || "Today" };
  }
  const iso = dt.toISOString();
  return {
    kickoffIso: iso,
    kickoffDisplay: iso.slice(5, 16).replace("T", " "),
  };
}

function parseSoccertipstersNetTable(
  html: string,
  defaultTier?: TipsterTier,
): ReturnType<typeof parseTipTable> {
  if (!html) return [];
  const rows: ReturnType<typeof parseTipTable> = [];
  const cards = html.split(/<div class="col-md-4 col-sm-6"[^>]*data-vc_event_id="/i).slice(1);

  for (let idx = 0; idx < cards.length; idx++) {
    const card = cards[idx];
    const vcEventId = card.match(/^(\d+)/)?.[1] ?? "";

    const homeTitle =
      card.match(/itemprop="homeTeam"[^>]*title="([^"]+)"/i)?.[1] ??
      card.match(/itemprop="homeTeam"[\s\S]*?<p\s+itemprop="name">([\s\S]*?)<\/p>/i)?.[1] ??
      "";
    const awayTitle =
      card.match(/itemprop="awayTeam"[^>]*title="([^"]+)"/i)?.[1] ??
      card.match(/itemprop="awayTeam"[\s\S]*?<p\s+itemprop="name">([\s\S]*?)<\/p>/i)?.[1] ??
      "";
    const homeTeam = stripTags(homeTitle);
    const awayTeam = stripTags(awayTitle);
    if (
      !homeTeam ||
      !awayTeam ||
      /^(private|confidential|hidden)$/i.test(homeTeam) ||
      /^(private|confidential|hidden)$/i.test(awayTeam)
    ) {
      continue;
    }

    const leagueSpan = card.match(/class="event-league-name">([\s\S]*?)<\/span>/i)?.[1] ?? "";
    const addrSpan = card.match(/itemprop="address"[^>]*>([^<]+)</i)?.[1] ?? "";
    const cleanLeague = stripTags(leagueSpan);
    const cleanAddr = decodeHtmlEntities(addrSpan);
    const league =
      cleanLeague && !/^(private|confidential|hidden)$/i.test(cleanLeague)
        ? cleanLeague
        : cleanAddr || "International";

    const descRaw =
      card.match(/<span\s+itemprop="description"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ??
      card.match(/<div\s+class="tipster-logo-nw"[\s\S]*?alt="([^"]+)"/i)?.[1] ??
      "1X2 FIXED ODDS";
    const bettingTypeRaw = stripTags(descRaw) || "1X2 FIXED ODDS";
    const marketType = classifyBettingType(bettingTypeRaw);

    const startRaw = card.match(/itemprop="startDate"[^>]*content="([^"]+)"/i)?.[1] ?? "";
    const { kickoffIso, kickoffDisplay } = normalizeSoccertipstersNetIso(startRaw);

    const tipsterUrlRaw =
      card.match(/<div\s+class="tipster-profile-nw">[\s\S]*?href="([^"]+)"/i)?.[1] ??
      "https://www.soccertipsters.net/prediction/";
    const tipsterUrl = tipsterUrlRaw.startsWith("http")
      ? tipsterUrlRaw
      : `https://www.soccertipsters.net/${tipsterUrlRaw.replace(/^\/+/, "")}`;
    let tipsterSlug = "soccertipsters-pro";
    try {
      const slugPath = new URL(tipsterUrl).pathname.replace(/^\/+|\/+$/g, "");
      if (slugPath && slugPath !== "prediction") tipsterSlug = slugPath;
    } catch {
      /* keep fallback */
    }

    const fbData = card.match(/fb-data="([^"]+)"/i)?.[1] ?? "";
    const fbParts = fbData ? fbData.split("-") : [];
    const fbTipster = fbParts.length >= 5 ? fbParts.slice(4).join("-").trim() : "";
    const logoAlt =
      card.match(/<div\s+class="league-nw2">[\s\S]*?alt="([^"]+)"/i)?.[1] ?? "";
    const cleanLogoAlt =
      logoAlt && !/soccer match predictions|todays soccer prediction/i.test(logoAlt)
        ? decodeHtmlEntities(logoAlt)
        : "";
    const tipsterName =
      cleanLogoAlt ||
      fbTipster ||
      tipsterSlug
        .split("-")
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");

    const fixId = card.match(/name="fixture_id"\s+value="([^"]+)"/i)?.[1] ?? "";
    const curRaw = card.match(/name="currency_code"\s+value="([^"]+)"/i)?.[1]?.toUpperCase() ?? "USD";
    const amtRaw = card.match(/name="product_amount"\s+value="([^"]+)"/i)?.[1] ?? "";
    const amtNum = amtRaw ? parseFloat(amtRaw.replace(/[^0-9.]/g, "")) : NaN;

    let priceUsd: number | null = null;
    let priceLabel = "Paid VIP";
    if (Number.isFinite(amtNum)) {
      if (amtNum <= 0) {
        priceUsd = 0;
        priceLabel = "Free";
      } else {
        const fx = curRaw === "EUR" ? 1.08 : curRaw === "GBP" ? 1.27 : 1;
        priceUsd = Math.round(amtNum * fx);
        priceLabel = `${curRaw} ${Math.round(amtNum)}`;
      }
    }

    const badgeMatch = card.match(/(highroller-badge|premium-badge|senior-badge|free-badge)/i)?.[1]?.toLowerCase() ?? "";
    if (badgeMatch.includes("free") || priceUsd === 0) continue;

    let tipsterTier: TipsterTier = defaultTier ?? "Senior";
    if (badgeMatch.includes("highroller")) tipsterTier = "Exclusive";
    else if (badgeMatch.includes("premium")) tipsterTier = "Premium";
    else if (badgeMatch.includes("senior")) tipsterTier = "Senior";
    else if (!defaultTier && priceUsd != null) {
      tipsterTier =
        priceUsd >= 800
          ? "Exclusive"
          : priceUsd >= 350
            ? "Premium"
            : priceUsd >= 150
              ? "Senior"
              : "Subscription";
    }

    const id = fixId
      ? `stn-${fixId}`
      : vcEventId
        ? `stn-vc-${vcEventId}`
        : `stn-${tipsterSlug}-${idx}-${homeTeam.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8)}`;

    rows.push({
      id,
      homeTeam,
      awayTeam,
      league,
      kickoffIso,
      kickoffDisplay,
      bettingTypeRaw,
      marketType,
      tipsterName,
      tipsterSlug,
      tipsterUrl,
      tipsterTier,
      priceLabel,
      priceUsd,
      tipUrl: tipsterUrl,
    });
  }

  return rows;
}

function parseSoccertipstersNetProfileResults(
  html: string,
  fallbackTipsterName: string,
  tipsterSlug: string,
): {
  allResults: TipsterRecentResult[];
  trackRecord: TipsterTrackRecord | null;
} {
  if (!html) return { allResults: [], trackRecord: null };

  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const rawHeading = stripTags(h1Match?.[1] ?? "").replace(/\s*Tips.*$/i, "").trim();
  const tipsterName =
    rawHeading && rawHeading.length <= 48 ? rawHeading : fallbackTipsterName;

  const trMatches =
    html.match(/<tr\b[^>]*data-vc_event_id=[\s\S]*?<\/tr>/gi) ?? [];

  const allResults: TipsterRecentResult[] = [];
  let wins = 0;
  let losses = 0;
  let unitsNet = 0;
  let overCount = 0;
  let underCount = 0;
  let favCount = 0;
  let dogCount = 0;
  let ahHomeCount = 0;
  let ahAwayCount = 0;
  let home1x2Count = 0;
  let draw1x2Count = 0;
  let away1x2Count = 0;
  const recentCalls: TipsterRecentResult[] = [];

  for (const tr of trMatches.slice(0, 50)) {
    const tds = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (tds.length < 8) continue;

    const resRaw = stripTags(tds[7]).toUpperCase();
    if (!resRaw || resRaw.includes("PENDING") || resRaw.includes("WAIT")) continue;

    const result: TipsterRecentResult["result"] = resRaw.includes("WIN")
      ? "WIN"
      : resRaw.includes("LOST") || resRaw.includes("LOSE")
        ? "LOST"
        : resRaw.includes("DRAW") || resRaw.includes("PUSH") || resRaw.includes("VOID")
          ? "DRAW"
          : "OTHER";

    const revealedPick = stripTags(tds[3]);
    if (
      !revealedPick ||
      /^(pending|private|hidden|locked|confidential|buy now|-)$/i.test(revealedPick)
    ) {
      continue;
    }

    const tipId = tr.match(/data-vc_event_id="(\d+)"/i)?.[1];
    const dateText = stripTags(tds[0]);
    const rawTeamsHtml = tds[1].replace(/<span\s+itemprop="location"[\s\S]*$/i, "");
    const fixture = stripTags(rawTeamsHtml).replace(/\s+Vs\s+/i, " vs ").trim();
    const leagueSmall = tds[1].match(/<small[^>]*>([\s\S]*?)<\/small>/i)?.[1] ?? "";
    const league = stripTags(leagueSmall);
    const bTypeSmall =
      tds[2].match(/<small[^>]*>([\s\S]*?)<\/small>/i)?.[1] ??
      tds[2].match(/alt="([^"]+)"/i)?.[1] ??
      "Full Time";
    const bettingType = stripTags(bTypeSmall);
    const score = stripTags(tds[4]);
    const odds = stripTags(tds[5]) || "-";
    let units = stripTags(tds[6]);
    if (!units) {
      const oddNum = parseFloat(odds.replace(/[^0-9.]/g, ""));
      if (result === "WIN") {
        const profit = Number.isFinite(oddNum) && oddNum > 1 ? oddNum - 1 : 0.9;
        units = `+${profit.toFixed(2)}`;
      } else if (result === "LOST") {
        units = "-1.00";
      } else {
        units = "0";
      }
    }

    const row: TipsterRecentResult = {
      tipId,
      dateText,
      fixture,
      league,
      bettingType,
      revealedPick,
      odds,
      units,
      tipsterName,
      tipsterTier: "Verified",
      result,
      score,
    };
    allResults.push(row);

    if (result === "WIN") wins += 1;
    else if (result === "LOST") losses += 1;
    const uNum = parseFloat(units.replace(/[^0-9.-]/g, ""));
    if (Number.isFinite(uNum)) unitsNet += uNum;

    const dir = classifySettledCallDirection(fixture, bettingType, revealedPick);
    if (dir.isOver) overCount += 1;
    if (dir.isUnder) underCount += 1;
    if (dir.isFav) favCount += 1;
    if (dir.isDog) dogCount += 1;
    if (dir.ahHome) ahHomeCount += 1;
    if (dir.ahAway) ahAwayCount += 1;
    if (dir.outcome1x2 === "HOME") home1x2Count += 1;
    else if (dir.outcome1x2 === "DRAW") draw1x2Count += 1;
    else if (dir.outcome1x2 === "AWAY") away1x2Count += 1;

    if (recentCalls.length < 4) recentCalls.push(row);
  }

  if (allResults.length === 0) return { allResults: [], trackRecord: null };

  return {
    allResults,
    trackRecord: buildTrackRecordFromCounts({
      tipsterName,
      tipsterSlug,
      wins,
      losses,
      unitsNet,
      overCount,
      underCount,
      favCount,
      dogCount,
      ahHomeCount,
      ahAwayCount,
      home1x2Count,
      draw1x2Count,
      away1x2Count,
      recentCalls,
    }),
  };
}

function decodeHiddenPick(
  tip: ReturnType<typeof parseTipTable>[number],
  espnMatch: DailyMatch | null,
  tipsterRecord: TipsterTrackRecord | null,
  consensusCount: number,
  yesterdayCal: YesterdayCalibrationSummary | null,
  trackerFeedback?: TrackerCalibrationFeedback | null,
): Omit<
  ScrapedPaidTip,
  "id" | "homeTeam" | "awayTeam" | "fixture" | "league" | "kickoffIso" | "kickoffDisplay" | "bettingTypeRaw" | "marketType" | "tipsterName" | "tipsterSlug" | "tipsterUrl" | "tipsterTier" | "priceLabel" | "priceUsd" | "tipUrl" | "consensusCount" | "tipsterRecord"
> {
  const isOverTipster = tipsterRecord?.preferredStyle.includes("Over Specialist") ?? false;
  const isUnderTipster = tipsterRecord?.preferredStyle.includes("Under Specialist") ?? false;
  const isFavTipster = tipsterRecord?.preferredStyle.includes("Favorite Backer") ?? false;
  const isDogTipster = tipsterRecord?.preferredStyle.includes("Underdog Value") ?? false;
  const htShare = (yesterdayCal?.htGoalSharePct ?? 44) / 100;
  const tStat =
    trackerFeedback?.tipsterStats?.get(tip.tipsterSlug) ??
    trackerFeedback?.tipsterStats?.get(tip.tipsterName.toLowerCase());
  const mktStat = trackerFeedback?.marketHitRates?.[tip.marketType];
  const trackerNudge =
    (tStat && tStat.hits + tStat.misses >= 3 ? Math.round((tStat.hitRatePct - 50) * 0.14) : 0) +
    (mktStat && mktStat.total >= 4 ? Math.round((mktStat.hitRatePct - 50) * 0.12) : 0);

  // Combine tipster profile rates with tracker-observed directional rates
  const tOuTotal = (tStat?.overCount ?? 0) + (tStat?.underCount ?? 0);
  const trackerTipsterOver = tOuTotal >= 2 ? tStat!.overCount / tOuTotal : null;
  const tipsterOverRate =
    tipsterRecord?.overRate != null && trackerTipsterOver != null
      ? tipsterRecord.overRate * 0.7 + trackerTipsterOver * 0.3
      : tipsterRecord?.overRate ?? trackerTipsterOver;

  const tAhTotal = (tStat?.ahHomeCount ?? 0) + (tStat?.ahAwayCount ?? 0);
  const trackerTipsterAhHome = tAhTotal >= 2 ? tStat!.ahHomeCount / tAhTotal : null;
  const tipsterAhHomeRate =
    tipsterRecord?.ahHomeRate != null && trackerTipsterAhHome != null
      ? tipsterRecord.ahHomeRate * 0.7 + trackerTipsterAhHome * 0.3
      : tipsterRecord?.ahHomeRate ?? trackerTipsterAhHome;

  const tipsterFavRate =
    tipsterRecord?.favRate ?? (isFavTipster ? 0.65 : isDogTipster ? 0.35 : null);

  const t1x2Total = (tStat?.home1x2Count ?? 0) + (tStat?.draw1x2Count ?? 0) + (tStat?.away1x2Count ?? 0);
  const tipsterHome1x2Rate =
    tipsterRecord?.home1x2Rate ?? (t1x2Total >= 2 ? tStat!.home1x2Count / t1x2Total : null);
  const tipsterDraw1x2Rate =
    tipsterRecord?.draw1x2Rate ?? (t1x2Total >= 2 ? tStat!.draw1x2Count / t1x2Total : null);
  const tipsterAway1x2Rate =
    tipsterRecord?.away1x2Rate ?? (t1x2Total >= 2 ? tStat!.away1x2Count / t1x2Total : null);

  // Explicit Fixed Draw listing override
  if (/fixed\s*draw/i.test(tip.bettingTypeRaw)) {
    return {
      matchedEspnId: espnMatch?.id ?? null,
      espnMatched: Boolean(espnMatch),
      decodedPick: "Draw",
      decodedConfidence: 68,
      estimatedOdds: espnMatch?.odds?.drawDecimal ? espnMatch.odds.drawDecimal.toFixed(2) : "3.15",
      decodeSource: espnMatch ? "ESPN + Yesterday Calibrated" : "League & Tipster Model",
      decodeBasis: `Explicit Fixed Draw listing from ${tip.tipsterName}${espnMatch?.odds?.drawDecimal ? ` (Draw odds ${espnMatch.odds.drawDecimal.toFixed(2)})` : ""}.`,
      matchedOddsSummary: espnMatch?.odds?.drawDecimal ? `Draw ${espnMatch.odds.drawDecimal.toFixed(2)}` : null,
      matchedXgSummary: espnMatch ? `Calibrated xG ${espnMatch.model.lambdaHome.toFixed(2)} – ${espnMatch.model.lambdaAway.toFixed(2)}` : null,
    };
  }

  if (espnMatch) {
    const m = espnMatch.model;
    const odds = espnMatch.odds;
    const expTotal = m.expectedTotalGoals;
    const oddsSummary =
      odds?.homeDecimal && odds?.drawDecimal && odds?.awayDecimal
        ? `${odds.homeDecimal.toFixed(2)} / ${odds.drawDecimal.toFixed(2)} / ${odds.awayDecimal.toFixed(2)}${odds.overLine ? ` · Line ${odds.overLine}` : ""}${odds.spreadLine != null ? ` · AH ${formatSpread(odds.spreadLine)}` : ""}`
        : "Market consensus derived";
    const xgSummary = `Calibrated xG ${m.lambdaHome.toFixed(2)} – ${m.lambdaAway.toFixed(2)} (${expTotal.toFixed(2)} total)`;

    let decodedPick = "";
    let decodedConfidence = 58;
    let estimatedOdds = "1.90";
    let decodeBasis = "";

    if (tip.marketType === "Total Goal FT") {
      const line = odds?.overLine ?? 2.5;
      const baseOverProb =
        line <= 2.25
          ? m.probOver15 * 0.85
          : line >= 3.25
            ? m.probOver25 * 0.68
            : line >= 2.75
              ? m.probOver25 * 0.86
              : m.probOver25;
      const tipsterOuTilt =
        tipsterOverRate != null
          ? (tipsterOverRate - 0.5) * 28
          : isOverTipster
            ? 5
            : isUnderTipster
              ? -5
              : 0;
      // Inflated bookmaker goal lines (2.75 / 3.0 / 3.5) get faded Under by paid tipsters unless tipster leans Over
      const inflatedLineFade = line >= 3.25 ? -10 : line >= 2.75 ? -5 : 0;
      const trackerOverLean = (trackerFeedback?.overBias ?? 0) * 8;
      const mildUnderAudit = yesterdayCal?.lossLessons?.over25Underperformed && line >= 2.5 ? -1.5 : 0;

      const effectiveOverProb = baseOverProb + tipsterOuTilt + inflatedLineFade + trackerOverLean + mildUnderAudit;
      const pickOver = effectiveOverProb >= 50;
      const chosenProb = pickOver ? effectiveOverProb : 100 - effectiveOverProb;

      decodedPick = pickOver ? `Over ${line} Goals` : `Under ${line} Goals`;
      decodedConfidence = Math.round(Math.min(86, Math.max(52, chosenProb + trackerNudge)));
      estimatedOdds = (odds?.overDecimal && pickOver
        ? odds.overDecimal
        : odds?.underDecimal && !pickOver
          ? odds.underDecimal
          : 100 / Math.max(40, decodedConfidence)
      ).toFixed(2);
      decodeBasis = `${xgSummary} vs ${line} goal line${tipsterOverRate != null ? ` · tipster ${Math.round(tipsterOverRate * 100)}% Over history` : ""}${line >= 2.75 ? " · high-line Under fade" : ""}${consensusCount >= 2 ? ` · ${consensusCount} tipsters` : ""}.`;
    } else if (tip.marketType === "Total Goal HT") {
      const htLambda = expTotal * htShare;
      const pHtOver05 = Math.round((1 - Math.exp(-htLambda)) * 1000) / 10;
      const pHtOver10 = Math.round(
        (1 - Math.exp(-htLambda) * (1 + htLambda * 0.52)) * 1000,
      ) / 10;
      const pickOver = htLambda >= 1.05 || pHtOver05 >= 68;
      decodedPick =
        htLambda >= 1.32
          ? "1H Over 1.0 Goals"
          : pickOver
            ? "1H Over 0.5 Goals"
            : "1H Under 1.0 Goals";
      decodedConfidence = Math.round(
        Math.min(84, Math.max(54, htLambda >= 1.32 ? pHtOver10 : pickOver ? pHtOver05 : 100 - pHtOver10)),
      );
      estimatedOdds = (100 / Math.max(45, decodedConfidence)).toFixed(2);
      decodeBasis = `1st-half expected goals ${htLambda.toFixed(2)} (using yesterday's ${Math.round(htShare * 100)}% 1H scoring share).`;
    } else if (tip.marketType === "Asian Handicap FT") {
      const spread = odds?.spreadLine ?? roundToQuarter(-(m.lambdaHome - m.lambdaAway));
      const homeMargin = m.lambdaHome - m.lambdaAway;
      const homeCoversEdge = Math.max(-0.55, Math.min(0.55, homeMargin + spread));
      const mktHomeAdv = (odds?.impliedHomePct ?? m.probHome) - (odds?.impliedAwayPct ?? m.probAway);
      const favIsHome = spread < 0 || (spread === 0 && mktHomeAdv >= 0);

      // Weighted score (> 0 => Home AH, < 0 => Away AH)
      let homeScore = homeCoversEdge * 20;
      if (tipsterAhHomeRate != null) {
        homeScore += (tipsterAhHomeRate - 0.5) * 26;
      }
      if (tipsterFavRate != null) {
        const favPush = (tipsterFavRate - 0.5) * 24;
        homeScore += favIsHome ? favPush : -favPush;
      } else if (Math.abs(spread) >= 0.5 && !isDogTipster) {
        // Paid AH tipsters lean slightly toward the sharper favorite side over big +0.5/+1.5 traps
        homeScore += favIsHome ? 3.5 : -3.5;
      }
      homeScore += (trackerFeedback?.ahHomeBias ?? 0) * 10;

      const pickHome = homeScore >= 0;
      const chosenTeam = pickHome ? tip.homeTeam : tip.awayTeam;
      const chosenLine = pickHome ? spread : -spread;
      const rawCover = 52 + Math.min(24, Math.abs(homeScore) * 1.4);
      decodedConfidence = Math.round(Math.min(84, Math.max(53, rawCover + trackerNudge)));
      decodedPick = `${chosenTeam} ${formatSpread(chosenLine)} AH`;
      estimatedOdds = (pickHome && odds?.spreadHomeDecimal
        ? odds.spreadHomeDecimal
        : !pickHome && odds?.spreadAwayDecimal
          ? odds.spreadAwayDecimal
          : 1.92
      ).toFixed(2);
      decodeBasis = `AH ${formatSpread(spread)} line (xG margin ${homeMargin >= 0 ? "+" : ""}${homeMargin.toFixed(2)})${tipsterFavRate != null ? ` · tipster ${Math.round(tipsterFavRate * 100)}% favorite rate` : ""}; ${chosenTeam} favored to match tipster call.`;
    } else if (tip.marketType === "Asian Handicap HT") {
      const htMargin = (m.lambdaHome - m.lambdaAway) * htShare;
      const pickHome = htMargin >= 0.08;
      const spreadStr = Math.abs(htMargin) >= 0.35 ? "-0.25" : "0.0";
      decodedPick = pickHome
        ? `1H ${tip.homeTeam} ${spreadStr} AH`
        : Math.abs(htMargin) <= 0.1
          ? `1H ${tip.awayTeam} +0.25 AH`
          : `1H ${tip.awayTeam} ${spreadStr} AH`;
      decodedConfidence = Math.round(Math.min(78, Math.max(54, 54 + Math.abs(htMargin) * 28)));
      estimatedOdds = "1.90";
      decodeBasis = `1st-half projected goal edge ${(htMargin >= 0 ? "+" : "") + htMargin.toFixed(2)} (1H tempo ${Math.round(htShare * 100)}%).`;
    } else if (tip.marketType === "1X2 Full Time") {
      const homeEdge = odds?.impliedHomePct != null ? m.probHome - odds.impliedHomePct : 0;
      const drawEdge = odds?.impliedDrawPct != null ? m.probDraw - odds.impliedDrawPct : 0;
      const awayEdge = odds?.impliedAwayPct != null ? m.probAway - odds.impliedAwayPct : 0;

      const gap = Math.abs(m.probHome - m.probAway);
      const tightMatchDrawBoost = gap <= 12 ? 9 : gap <= 18 ? 4 : 0;
      const tipsterHomePush = tipsterHome1x2Rate != null ? (tipsterHome1x2Rate - 0.36) * 24 : 0;
      const tipsterDrawPush = tipsterDraw1x2Rate != null ? (tipsterDraw1x2Rate - 0.22) * 42 : 0;
      const tipsterAwayPush = tipsterAway1x2Rate != null ? (tipsterAway1x2Rate - 0.30) * 26 : 0;

      const options = [
        {
          label: `${tip.homeTeam} Win`,
          prob: m.probHome,
          score: m.probHome * 0.65 + homeEdge * 2.0 + tipsterHomePush,
          odd: odds?.homeDecimal,
        },
        {
          label: "Draw",
          prob: m.probDraw,
          score: m.probDraw * 0.90 + drawEdge * 2.4 + tightMatchDrawBoost + tipsterDrawPush,
          odd: odds?.drawDecimal,
        },
        {
          label: `${tip.awayTeam} Win`,
          prob: m.probAway,
          score: m.probAway * 0.68 + awayEdge * 2.1 + tipsterAwayPush,
          odd: odds?.awayDecimal,
        },
      ].sort((a, b) => b.score - a.score);

      decodedPick = options[0].label;
      decodedConfidence = Math.round(Math.min(82, Math.max(36, options[0].prob)));
      estimatedOdds = (options[0].odd ?? 100 / Math.max(30, decodedConfidence)).toFixed(2);
      decodeBasis = `1X2 split ${m.probHome}% / ${m.probDraw}% / ${m.probAway}%${tipsterDraw1x2Rate != null ? ` · tipster Draw ${Math.round(tipsterDraw1x2Rate * 100)}%` : ""} weighted by value edge & tipster history.`;
    } else {
      const htMargin = (m.lambdaHome - m.lambdaAway) * htShare;
      if (htMargin >= 0.34) {
        decodedPick = `1H ${tip.homeTeam} Lead`;
        decodedConfidence = Math.round(Math.min(72, 46 + htMargin * 25));
      } else if (htMargin <= -0.34) {
        decodedPick = `1H ${tip.awayTeam} Lead`;
        decodedConfidence = Math.round(Math.min(72, 46 + Math.abs(htMargin) * 25));
      } else {
        decodedPick = "1H Draw";
        decodedConfidence = 48;
      }
      estimatedOdds = (100 / Math.max(38, decodedConfidence)).toFixed(2);
      decodeBasis = `1st-half pace split (${Math.round(htShare * 100)}% of match goals) gives ${decodedPick} highest first-45 probability.`;
    }

    return {
      matchedEspnId: espnMatch.id,
      espnMatched: true,
      decodedPick,
      decodedConfidence,
      estimatedOdds,
      decodeSource: "ESPN + Yesterday Calibrated",
      decodeBasis,
      matchedOddsSummary: oddsSummary,
      matchedXgSummary: xgSummary,
    };
  }

  // Fallback for leagues/matches not covered by ESPN's scoreboard — driven primarily by each tipster's real settled DNA + league profile
  const lgLower = tip.league.toLowerCase();
  const isHighScoringLeague =
    lgLower.includes("youth") ||
    lgLower.includes("u19") ||
    lgLower.includes("u21") ||
    lgLower.includes("u23") ||
    lgLower.includes("women") ||
    lgLower.includes("liga f") ||
    lgLower.includes("eredivisie") ||
    lgLower.includes("eerste divisie") ||
    lgLower.includes("oberliga") ||
    lgLower.includes("regionalliga") ||
    lgLower.includes("2. liga") ||
    lgLower.includes("challenge league") ||
    lgLower.includes("a-league") ||
    lgLower.includes("northern") ||
    lgLower.includes("southern");
  const isLowScoringLeague =
    lgLower.includes("tunisia") ||
    lgLower.includes("egypt") ||
    lgLower.includes("algeria") ||
    lgLower.includes("morocco") ||
    lgLower.includes("serie b") ||
    lgLower.includes("serie c") ||
    lgLower.includes("ligue 2") ||
    lgLower.includes("segunda") ||
    lgLower.includes("j2") ||
    lgLower.includes("ekstraklasa");

  let decodedPick = "";
  let decodedConfidence = 56;
  let estimatedOdds = "1.90";
  let decodeBasis = "";

  if (tip.marketType === "Total Goal FT") {
    let overScore = 50;
    if (isHighScoringLeague) overScore += 8;
    else if (isLowScoringLeague) overScore -= 9;

    if (tipsterOverRate != null) {
      overScore += (tipsterOverRate - 0.5) * 34;
    } else if (isOverTipster) {
      overScore += 8;
    } else if (isUnderTipster) {
      overScore -= 8;
    }

    overScore += (trackerFeedback?.overBias ?? 0) * 12;
    overScore += Math.max(-4, Math.min(4, (yesterdayCal?.goalDriftPct ?? 0) * 0.14));

    const pickOver = overScore >= 50;
    decodedPick = pickOver ? "Over 2.5 Goals" : "Under 2.5 Goals";
    decodedConfidence = Math.round(
      Math.min(82, Math.max(52, 52 + Math.abs(overScore - 50) * 0.9 + trackerNudge)),
    );
    estimatedOdds = "1.88";
    decodeBasis = `${tipsterOverRate != null ? `${tip.tipsterName} ${Math.round(tipsterOverRate * 100)}% Over history · ` : ""}${isHighScoringLeague ? "High-scoring regional/2nd-tier pace" : isLowScoringLeague ? "Tight defensive domestic league" : "Settled tipster & tracker O/U baseline"}. Run Deep AI Decode for live Asian lines.`;
  } else if (tip.marketType === "Total Goal HT") {
    const tempoPos = (yesterdayCal?.goalDriftPct ?? 0) > 6;
    const pickOver = (tipsterOverRate != null ? tipsterOverRate >= 0.52 : isOverTipster) || isHighScoringLeague || (!isLowScoringLeague && tempoPos);
    decodedPick = pickOver ? "1H Over 0.5 / 1.0 Goals" : "1H Under 1.0 Goals";
    decodedConfidence = pickOver ? 62 : 58;
    estimatedOdds = "1.85";
    decodeBasis = `1st-half tempo (${yesterdayCal?.htGoalSharePct ?? 44}% 1H share) + ${tip.league} scoring pace.`;
  } else if (tip.marketType === "Asian Handicap FT") {
    let homeScore = 2.5;
    if (tipsterAhHomeRate != null) {
      homeScore += (tipsterAhHomeRate - 0.5) * 36;
    }
    if (tipsterFavRate != null) {
      homeScore += (tipsterFavRate - 0.5) * 16;
    } else if (isFavTipster) {
      homeScore += 6;
    } else if (isDogTipster) {
      homeScore -= 8;
    }
    homeScore += (trackerFeedback?.ahHomeBias ?? 0) * 14;

    const homeLean = homeScore >= 0;
    const favSide = (tipsterFavRate ?? 0.5) >= 0.55;
    decodedPick = homeLean
      ? `${tip.homeTeam} ${favSide ? "-0.25" : "+0.25"} AH`
      : `${tip.awayTeam} ${favSide ? "-0.25" : "+0.25"} AH`;
    decodedConfidence = Math.round(
      Math.min(78, Math.max(53, 54 + Math.abs(homeScore) * 0.9 + trackerNudge)),
    );
    estimatedOdds = "1.92";
    decodeBasis = `${tipsterAhHomeRate != null ? `${tip.tipsterName} ${Math.round(tipsterAhHomeRate * 100)}% Home AH history · ` : ""}${tipsterRecord ? `${tipsterRecord.preferredStyle} · ` : ""}${tip.tipsterTier} tier (${tip.priceLabel}). Click Deep AI Decode for live AH line.`;
  } else if (tip.marketType === "Asian Handicap HT") {
    const homeLean = (tipsterAhHomeRate ?? 0.55) >= 0.48;
    decodedPick = homeLean ? `1H ${tip.homeTeam} 0.0 AH` : `1H ${tip.awayTeam} +0.25 AH`;
    decodedConfidence = 56;
    estimatedOdds = "1.88";
    decodeBasis = `1st-half AH profile from tipster history; use Deep AI Decode for live 1H spread.`;
  } else if (tip.marketType === "1X2 Full Time") {
    const trackerDraw = (trackerFeedback?.draw1x2Rate ?? 0.28) * 100;
    const trackerAway = (trackerFeedback?.away1x2Rate ?? 0.32) * 100;
    const trackerHome = Math.max(25, 100 - trackerDraw - trackerAway);

    let homeScore = tipsterHome1x2Rate != null ? tipsterHome1x2Rate * 100 : trackerHome + 4;
    let drawScore = tipsterDraw1x2Rate != null ? tipsterDraw1x2Rate * 100 : trackerDraw;
    let awayScore = tipsterAway1x2Rate != null ? tipsterAway1x2Rate * 100 : trackerAway;

    if (/draw/i.test(tip.tipsterName)) drawScore += 16;
    if (isDogTipster) awayScore += 10;

    const options = [
      { label: `${tip.homeTeam} Win`, score: homeScore, odd: "2.05" },
      { label: "Draw", score: drawScore, odd: "3.15" },
      { label: `${tip.awayTeam} Win`, score: awayScore, odd: "2.45" },
    ].sort((a, b) => b.score - a.score);

    decodedPick = options[0].label;
    decodedConfidence = Math.round(Math.min(76, Math.max(36, options[0].score)));
    estimatedOdds = options[0].odd;
    decodeBasis = `${tipsterDraw1x2Rate != null ? `${tip.tipsterName} 1X2 profile (${Math.round((tipsterHome1x2Rate ?? 0) * 100)}% H / ${Math.round((tipsterDraw1x2Rate ?? 0) * 100)}% D / ${Math.round((tipsterAway1x2Rate ?? 0) * 100)}% A)` : `Settled 1X2 tracker distribution + ${tip.tipsterTier} pricing`}; run Deep AI Decode for live odds.`;
  } else {
    decodedPick = "1H Draw";
    decodedConfidence = 48;
    estimatedOdds = "2.15";
    decodeBasis = `Opening 45-minute caution baseline; run Deep AI Decode for live team lineups.`;
  }

  return {
    matchedEspnId: null,
    espnMatched: false,
    decodedPick,
    decodedConfidence,
    estimatedOdds,
    decodeSource: "League & Tipster Model",
    decodeBasis,
    matchedOddsSummary: null,
    matchedXgSummary: null,
  };
}

async function fetchPageHtml(url: string, timeoutMs = 12_000): Promise<string> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return "";
    return await res.text();
  } catch {
    return "";
  }
}

let recentFetchPromise: Promise<{
  recentResults: TipsterRecentResult[];
  allResults: TipsterRecentResult[];
  trackRecords: Map<string, TipsterTrackRecord>;
}> | null = null;

async function getRecentTipsterTrackRecords(forceRefresh = false): Promise<{
  recentResults: TipsterRecentResult[];
  allResults: TipsterRecentResult[];
  trackRecords: Map<string, TipsterTrackRecord>;
}> {
  if (
    !forceRefresh &&
    recentResultsCache &&
    Date.now() - recentResultsCache.fetchedAt < RECENT_TTL_MS
  ) {
    return {
      recentResults: recentResultsCache.recentResults,
      allResults: recentResultsCache.allResults,
      trackRecords: recentResultsCache.trackRecords,
    };
  }

  if (!recentFetchPromise || forceRefresh) {
    recentFetchPromise = (async () => {
      const html = await fetchPageHtml(
        "https://www.sportsprediction.asia/premium-recent-tips-result.html",
        10_000,
      );
      if (html) {
        const parsed = parseRecentTipsterResults(html);
        if (parsed.allResults.length > 0) {
          recentResultsCache = { fetchedAt: Date.now(), ...parsed };
          reconcileTrackedWithRecentResults("tipstar", parsed.allResults);
          return parsed;
        }
      }
      return (
        recentResultsCache ?? {
          recentResults: [],
          allResults: [],
          trackRecords: new Map<string, TipsterTrackRecord>(),
        }
      );
    })();
  }

  const fallback = recentResultsCache
    ? {
        recentResults: recentResultsCache.recentResults,
        allResults: recentResultsCache.allResults,
        trackRecords: recentResultsCache.trackRecords,
      }
    : {
        recentResults: [] as TipsterRecentResult[],
        allResults: [] as TipsterRecentResult[],
        trackRecords: new Map<string, TipsterTrackRecord>(),
      };

  return Promise.race([
    recentFetchPromise,
    new Promise<typeof fallback>((resolve) => setTimeout(() => resolve(fallback), 3_500)),
  ]);
}

let stRecentFetchPromise: Promise<{
  recentResults: TipsterRecentResult[];
  allResults: TipsterRecentResult[];
  trackRecords: Map<string, TipsterTrackRecord>;
}> | null = null;

async function getSoccertipstersRecentTrackRecords(forceRefresh = false): Promise<{
  recentResults: TipsterRecentResult[];
  allResults: TipsterRecentResult[];
  trackRecords: Map<string, TipsterTrackRecord>;
}> {
  if (
    !forceRefresh &&
    stRecentResultsCache &&
    Date.now() - stRecentResultsCache.fetchedAt < RECENT_TTL_MS
  ) {
    return {
      recentResults: stRecentResultsCache.recentResults,
      allResults: stRecentResultsCache.allResults,
      trackRecords: stRecentResultsCache.trackRecords,
    };
  }

  if (!stRecentFetchPromise || forceRefresh) {
    stRecentFetchPromise = (async () => {
      const profileSeeds: Array<{ slug: string; name: string }> = [
        { slug: "syndicate-soccer", name: "Syndicate Soccer Tips" },
        { slug: "sure-win-bet", name: "Sure Win Bet" },
        { slug: "soccer-bets-tips", name: "Soccer Bets Tips" },
        { slug: "score-forecast", name: "Score Forecast Tips" },
        { slug: "genuinesoccerpicks", name: "Genuine Soccer Picks" },
      ];

      const htmls = await Promise.all(
        profileSeeds.map((p) =>
          fetchPageHtml(`https://www.soccertipsters.net/${p.slug}`, 7_500),
        ),
      );

      const allResults: TipsterRecentResult[] = [];
      const trackRecords = new Map<string, TipsterTrackRecord>();

      for (let i = 0; i < profileSeeds.length; i++) {
        const html = htmls[i];
        if (!html) continue;
        const seed = profileSeeds[i];
        const parsed = parseSoccertipstersNetProfileResults(html, seed.name, seed.slug);
        allResults.push(...parsed.allResults);
        if (parsed.trackRecord) {
          trackRecords.set(seed.slug, parsed.trackRecord);
          trackRecords.set(parsed.trackRecord.tipsterName.toLowerCase(), parsed.trackRecord);
          trackRecords.set(seed.name.toLowerCase(), parsed.trackRecord);
        }
      }

      if (allResults.length > 0) {
        const out = {
          recentResults: allResults.slice(0, 40),
          allResults,
          trackRecords,
        };
        stRecentResultsCache = { fetchedAt: Date.now(), ...out };
        reconcileTrackedWithRecentResults("soccertipsters", allResults);
        return out;
      }

      return (
        stRecentResultsCache ?? {
          recentResults: [],
          allResults: [],
          trackRecords: new Map<string, TipsterTrackRecord>(),
        }
      );
    })();
  }

  const fallback = stRecentResultsCache
    ? {
        recentResults: stRecentResultsCache.recentResults,
        allResults: stRecentResultsCache.allResults,
        trackRecords: stRecentResultsCache.trackRecords,
      }
    : {
        recentResults: [] as TipsterRecentResult[],
        allResults: [] as TipsterRecentResult[],
        trackRecords: new Map<string, TipsterTrackRecord>(),
      };

  return Promise.race([
    stRecentFetchPromise,
    new Promise<typeof fallback>((resolve) =>
      setTimeout(() => resolve(fallback), stRecentResultsCache ? 4_000 : 8_000),
    ),
  ]);
}

function buildDecodedTipsterSlate(
  sourceLabel: string,
  rawRows: ReturnType<typeof parseTipTable>,
  recentParsed: {
    recentResults: TipsterRecentResult[];
    trackRecords: Map<string, TipsterTrackRecord>;
  },
  dailySlate: {
    matches: DailyMatch[];
    yesterdayCalibration: YesterdayCalibrationSummary | null;
  },
): { data: TipstarSlateResponse; rawMap: Map<string, ScrapedPaidTip> } {
  const seenTipIds = new Set<string>();
  const uniqueRows: typeof rawRows = [];
  for (const r of rawRows) {
    if (seenTipIds.has(r.id)) continue;
    seenTipIds.add(r.id);
    uniqueRows.push(r);
  }

  const clusterMap = new Map<string, number>();
  for (const r of uniqueRows) {
    const cKey = `${normalizeTeamName(r.homeTeam)}|${normalizeTeamName(r.awayTeam)}|${r.marketType}`;
    clusterMap.set(cKey, (clusterMap.get(cKey) ?? 0) + 1);
  }

  const { recentResults, trackRecords } = recentParsed;

  const rawMap = new Map<string, ScrapedPaidTip>();
  const tips: ScrapedPaidTip[] = [];
  let espnMatchedCount = 0;

  const trackerSource: TipsterSourceKey = sourceLabel.includes("soccertipsters")
    ? "soccertipsters"
    : "tipstar";
  const trackerFeedback = getTrackerCalibrationFeedback(trackerSource);

  for (const r of uniqueRows) {
    const cKey = `${normalizeTeamName(r.homeTeam)}|${normalizeTeamName(r.awayTeam)}|${r.marketType}`;
    const consensusCount = clusterMap.get(cKey) ?? 1;
    const espnMatch = findMatchingEspnFixture(r.homeTeam, r.awayTeam, dailySlate.matches);
    if (espnMatch) espnMatchedCount += 1;

    const tipsterRecord =
      trackRecords.get(r.tipsterSlug) ??
      trackRecords.get(r.tipsterName.toLowerCase()) ??
      null;

    const decoded = decodeHiddenPick(
      r,
      espnMatch,
      tipsterRecord,
      consensusCount,
      dailySlate.yesterdayCalibration,
      trackerFeedback,
    );

    const item: ScrapedPaidTip = {
      ...r,
      fixture: `${r.homeTeam} vs ${r.awayTeam}`,
      consensusCount,
      tipsterRecord,
      ...decoded,
    };

    tips.push(item);
    rawMap.set(item.id, item);
  }

  const tierOrder: Record<TipsterTier, number> = {
    Exclusive: 0,
    Premium: 1,
    Senior: 2,
    Subscription: 3,
  };
  tips.sort((a, b) => {
    if (a.consensusCount !== b.consensusCount) return b.consensusCount - a.consensusCount;
    if (a.espnMatched !== b.espnMatched) return a.espnMatched ? -1 : 1;
    const tDiff = tierOrder[a.tipsterTier] - tierOrder[b.tipsterTier];
    if (tDiff !== 0) return tDiff;
    return (b.priceUsd ?? 0) - (a.priceUsd ?? 0);
  });

  const uniqueClusters = new Set<string>();
  for (const t of tips) {
    if (t.consensusCount >= 2) {
      uniqueClusters.add(`${normalizeTeamName(t.homeTeam)}|${normalizeTeamName(t.awayTeam)}|${t.marketType}`);
    }
  }

  const data: TipstarSlateResponse = {
    fetchedAt: new Date().toISOString(),
    source: sourceLabel,
    totalTips: tips.length,
    espnMatchedCount,
    clusterCount: uniqueClusters.size,
    tips,
    recentResults,
  };

  return { data, rawMap };
}

export async function fetchLiveTipstarSlate(
  forceRefresh = false,
): Promise<TipstarSlateResponse> {
  if (!forceRefresh && tipstarCache && Date.now() - tipstarCache.fetchedAt < TIPSTAR_TTL_MS) {
    return tipstarCache.data;
  }

  const today = new Date().toISOString().slice(0, 10);

  const [
    exclusiveHtml,
    premiumHtml,
    seniorHtml,
    subscriptionHtml,
    recentParsed,
    dailySlate,
  ] = await Promise.all([
    fetchPageHtml("https://www.sportsprediction.asia/exclusive-soccer-tips.html"),
    fetchPageHtml("https://www.sportsprediction.asia/today-soccer-premium-tips.html"),
    fetchPageHtml("https://www.sportsprediction.asia/today-soccer-senior-tips.html"),
    fetchPageHtml("https://www.sportsprediction.asia/today-soccer-subscription-tips.html"),
    getRecentTipsterTrackRecords(forceRefresh),
    fetchDailyMatches(today).catch(() => ({ matches: [] as DailyMatch[], cachedAt: Date.now(), yesterdayCalibration: null })),
  ]);

  const rawRows = [
    ...parseTipTable(exclusiveHtml, "Exclusive"),
    ...parseTipTable(premiumHtml, "Premium"),
    ...parseTipTable(seniorHtml, "Senior"),
    ...parseTipTable(subscriptionHtml, "Subscription"),
  ];

  // If upstream transiently timed out and we already had a non-empty slate, preserve it cleanly
  if (rawRows.length === 0 && tipstarCache && tipstarCache.data.totalTips > 0) {
    return tipstarCache.data;
  }

  const built = buildDecodedTipsterSlate("sportsprediction.asia", rawRows, recentParsed, dailySlate);
  recordPredictedTips("tipstar", built.data.tips);
  if (recentParsed.allResults.length > 0) {
    reconcileTrackedWithRecentResults("tipstar", recentParsed.allResults);
  }
  if (built.data.totalTips > 0) {
    tipstarCache = { fetchedAt: Date.now(), ...built };
  }
  return built.data;
}

export async function fetchLiveSoccertipstersSlate(
  forceRefresh = false,
): Promise<TipstarSlateResponse> {
  if (
    !forceRefresh &&
    soccertipstersCache &&
    Date.now() - soccertipstersCache.fetchedAt < TIPSTAR_TTL_MS
  ) {
    return soccertipstersCache.data;
  }

  const today = new Date().toISOString().slice(0, 10);

  const [
    allPredHtml,
    asianHtml,
    ouHtml,
    fixed1x2Html,
    fixedDrawHtml,
    recentParsed,
    dailySlate,
  ] = await Promise.all([
    fetchPageHtml("https://www.soccertipsters.net/prediction/", 9_000),
    fetchPageHtml("https://www.soccertipsters.net/asian-handicap", 9_000),
    fetchPageHtml("https://www.soccertipsters.net/over-under-predictions", 9_000),
    fetchPageHtml("https://www.soccertipsters.net/1x2-fixed-odds", 9_000),
    fetchPageHtml("https://www.soccertipsters.net/fixed-draw", 9_000),
    getSoccertipstersRecentTrackRecords(forceRefresh),
    fetchDailyMatches(today).catch(() => ({ matches: [] as DailyMatch[], cachedAt: Date.now(), yesterdayCalibration: null })),
  ]);

  const fixedDrawRows = parseSoccertipstersNetTable(fixedDrawHtml).map((r) => ({
    ...r,
    bettingTypeRaw: /draw/i.test(r.bettingTypeRaw) ? r.bettingTypeRaw : "FIXED DRAW",
  }));

  const rawRows = [
    ...parseSoccertipstersNetTable(allPredHtml),
    ...parseSoccertipstersNetTable(asianHtml),
    ...parseSoccertipstersNetTable(ouHtml),
    ...parseSoccertipstersNetTable(fixed1x2Html),
    ...fixedDrawRows,
  ];

  if (rawRows.length === 0 && soccertipstersCache && soccertipstersCache.data.totalTips > 0) {
    return soccertipstersCache.data;
  }

  // Hydrate missing tipster profiles present on today's live slate so decodeHiddenPick has real per-tipster DNA
  const missingTipsters = new Map<string, { slug: string; name: string; url: string }>();
  for (const r of rawRows) {
    if (
      r.tipsterSlug &&
      !recentParsed.trackRecords.has(r.tipsterSlug) &&
      r.tipsterUrl.includes("soccertipsters.net/") &&
      !r.tipsterUrl.endsWith("/prediction/")
    ) {
      missingTipsters.set(r.tipsterSlug, {
        slug: r.tipsterSlug,
        name: r.tipsterName,
        url: r.tipsterUrl,
      });
    }
  }

  const missingList = Array.from(missingTipsters.values()).slice(0, 16);
  if (missingList.length > 0) {
    const hydratedResults: TipsterRecentResult[] = [];
    for (let i = 0; i < missingList.length; i += 8) {
      const batch = missingList.slice(i, i + 8);
      const htmls = await Promise.all(batch.map((b) => fetchPageHtml(b.url, 5_500)));
      for (let j = 0; j < batch.length; j++) {
        const html = htmls[j];
        if (!html) continue;
        const info = batch[j];
        const parsed = parseSoccertipstersNetProfileResults(html, info.name, info.slug);
        hydratedResults.push(...parsed.allResults);
        if (parsed.trackRecord) {
          recentParsed.trackRecords.set(info.slug, parsed.trackRecord);
          recentParsed.trackRecords.set(parsed.trackRecord.tipsterName.toLowerCase(), parsed.trackRecord);
          recentParsed.trackRecords.set(info.name.toLowerCase(), parsed.trackRecord);
        }
      }
    }
    if (hydratedResults.length > 0) {
      reconcileTrackedWithRecentResults("soccertipsters", hydratedResults);
      if (stRecentResultsCache) {
        for (const [k, v] of recentParsed.trackRecords.entries()) {
          stRecentResultsCache.trackRecords.set(k, v);
        }
      }
    }
  }

  const built = buildDecodedTipsterSlate("soccertipsters.net", rawRows, recentParsed, dailySlate);
  recordPredictedTips("soccertipsters", built.data.tips);
  if (recentParsed.allResults.length > 0) {
    reconcileTrackedWithRecentResults("soccertipsters", recentParsed.allResults);
  }
  if (built.data.totalTips > 0) {
    soccertipstersCache = { fetchedAt: Date.now(), ...built };
  }
  return built.data;
}

function parseOpenedTipDetailHtml(html: string): {
  revealedPick: string;
  revealedOdds: string | null;
  matchScore: string | null;
  tipsterOutcome: "WIN" | "LOST" | "DRAW" | "OTHER" | null;
} | null {
  if (!html) return null;
  // Ignore locked pages where paywall button is still active
  if (/BUY TIPS FOR \$/i.test(html) || /addtocart\(/i.test(html)) {
    // Unless a revealed result section also exists alongside
    if (!/(WIN|LOST|DRAW)\s*\d+\s*-\s*\d+/i.test(html)) {
      return null;
    }
  }

  // Match revealed pick cells used by sportsprediction.asia and soccertipsters.com
  const tipSpanMatch =
    html.match(/<span\s+class="tips[^"]*">([\s\S]*?)<\/span>/i) ??
    html.match(/<td[^>]*>\s*<strong>\s*Pick\s*:?\s*<\/strong>\s*([\s\S]*?)<\/td>/i) ??
    html.match(/(?:Pick|Selection|Tips)\s*:\s*<[^>]*>([\s\S]*?)<\/[^>]+>/i);

  const revealedPick = tipSpanMatch ? stripTags(tipSpanMatch[1]) : "";
  if (
    !revealedPick ||
    /locked|hidden|subscribe|buy|login|vip only/i.test(revealedPick) ||
    revealedPick.length > 60
  ) {
    return null;
  }

  const oddMatch = html.match(/<span\s+class="odd[^"]*">([\s\S]*?)<\/span>/i);
  const revealedOdds = oddMatch ? stripTags(oddMatch[1]) : null;

  const scoreMatch = html.match(/(\d+\s*-\s*\d+)/);
  const matchScore = scoreMatch ? scoreMatch[1] : null;

  const upper = html.toUpperCase();
  const tipsterOutcome: "WIN" | "LOST" | "DRAW" | "OTHER" | null = /\bWIN\b/.test(upper)
    ? "WIN"
    : /\bLOST\b/.test(upper)
      ? "LOST"
      : /\bDRAW\b/.test(upper)
        ? "DRAW"
        : null;

  return { revealedPick, revealedOdds, matchScore, tipsterOutcome };
}

export function getTipsterTrackerSnapshot(
  source: TipsterSourceKey,
  dateFilter?: string | null,
): TrackerResponsePayload {
  return getTrackerSnapshot(source, undefined, dateFilter);
}

export async function checkTipsterOpenedMatches(
  source: TipsterSourceKey,
  requestedTipIds?: string[],
  dateFilter?: string | null,
): Promise<TrackerResponsePayload> {
  let newlyOpened = 0;

  // Step 1: Collect pending items to check (prioritizing requested IDs, earlier match dates, and least-recently checked)
  const snapshot = getTrackerSnapshot(source, undefined, dateFilter);
  const pendingTargets = snapshot.records
    .filter((r) => {
      if (r.status !== "pending") return false;
      if (requestedTipIds && requestedTipIds.length > 0) {
        return requestedTipIds.includes(r.tipId);
      }
      return true;
    })
    .sort((a, b) => {
      const dCmp = a.trackingDate.localeCompare(b.trackingDate);
      if (dCmp !== 0) return dCmp;
      const aChk = a.lastCheckedAt ? Date.parse(a.lastCheckedAt) : 0;
      const bChk = b.lastCheckedAt ? Date.parse(b.lastCheckedAt) : 0;
      return aChk - bChk;
    });

  // Step 2: Check global recent results page (bounded wait) AND prioritized tipster profile pages
  const uniqueTipsterTargets = new Map<
    string,
    { url: string; name: string; slug: string; keys: string[] }
  >();
  for (const t of pendingTargets) {
    const isProfileUrl =
      t.tipsterUrl &&
      (t.tipsterUrl.includes("/soccer-tipster/") ||
        (t.tipsterUrl.includes("soccertipsters.net/") &&
          !t.tipsterUrl.endsWith("/prediction/") &&
          !t.tipsterUrl.endsWith("/prediction")));
    if (isProfileUrl) {
      const existing = uniqueTipsterTargets.get(t.tipsterUrl);
      if (!existing) {
        uniqueTipsterTargets.set(t.tipsterUrl, {
          url: t.tipsterUrl,
          name: t.tipsterName,
          slug: t.tipsterSlug,
          keys: [t.key],
        });
      } else {
        existing.keys.push(t.key);
      }
    }
  }

  const recentPromise = Promise.race([
    (source === "soccertipsters"
      ? getSoccertipstersRecentTrackRecords(true)
      : getRecentTipsterTrackRecords(true)
    ).catch(() => ({
      recentResults: [] as TipsterRecentResult[],
      allResults: [] as TipsterRecentResult[],
      trackRecords: new Map<string, TipsterTrackRecord>(),
    })),
    new Promise<{
      recentResults: TipsterRecentResult[];
      allResults: TipsterRecentResult[];
      trackRecords: Map<string, TipsterTrackRecord>;
    }>((resolve) =>
      setTimeout(
        () =>
          resolve({
            recentResults: [],
            allResults: [],
            trackRecords: new Map<string, TipsterTrackRecord>(),
          }),
        7_000,
      ),
    ),
  ]);

  // Fetch up to 6 prioritized tipster profile pages in concurrent batches of 2 to avoid proxy throttling
  const profileTargets = Array.from(uniqueTipsterTargets.values()).slice(0, 6);
  const profileResults: TipsterRecentResult[] = [];
  const checkedKeys: string[] = [];

  for (let i = 0; i < profileTargets.length; i += 2) {
    const batch = profileTargets.slice(i, i + 2);
    const htmls = await Promise.all(
      batch.map((b) => fetchPageHtml(b.url, 8_000)),
    );
    for (let j = 0; j < batch.length; j++) {
      const html = htmls[j];
      const info = batch[j];
      checkedKeys.push(...info.keys);
      if (!html) continue;
      if (source === "soccertipsters") {
        if (html.includes("rcrd-tbl") || html.includes("data-vc_event_id")) {
          const parsed = parseSoccertipstersNetProfileResults(
            html,
            info.name,
            info.slug,
          );
          profileResults.push(...parsed.allResults);
          if (parsed.trackRecord) {
            if (!stRecentResultsCache) {
              stRecentResultsCache = {
                fetchedAt: Date.now(),
                recentResults: parsed.allResults.slice(0, 40),
                allResults: parsed.allResults,
                trackRecords: new Map<string, TipsterTrackRecord>(),
              };
            }
            stRecentResultsCache.trackRecords.set(info.slug, parsed.trackRecord);
            stRecentResultsCache.trackRecords.set(
              info.name.toLowerCase(),
              parsed.trackRecord,
            );
          }
        } else {
          const parsed = parseSoccertipstersRecentResults(html);
          profileResults.push(...parsed.allResults);
        }
      } else {
        const parsed = parseSportsPredictionTipsterProfileResults(
          html,
          info.name,
          info.slug,
        );
        profileResults.push(...parsed.allResults);
        if (parsed.trackRecord) {
          if (!recentResultsCache) {
            recentResultsCache = {
              fetchedAt: Date.now(),
              recentResults: parsed.allResults.slice(0, 35),
              allResults: parsed.allResults,
              trackRecords: new Map<string, TipsterTrackRecord>(),
            };
          }
          recentResultsCache.trackRecords.set(info.slug, parsed.trackRecord);
          recentResultsCache.trackRecords.set(
            info.name.toLowerCase(),
            parsed.trackRecord,
          );
        }
      }
    }
  }

  const recentParsed = await recentPromise;
  if (recentParsed.allResults.length > 0) {
    newlyOpened += reconcileTrackedWithRecentResults(source, recentParsed.allResults);
  }
  if (profileResults.length > 0) {
    newlyOpened += reconcileTrackedWithRecentResults(source, profileResults);
  }

  if (pendingTargets.length > 0) {
    if (source === "soccertipsters") {
      const afterProfile = getTrackerSnapshot(source, undefined, dateFilter).records.filter(
        (r) =>
          r.status === "pending" &&
          pendingTargets.some((pt) => pt.key === r.key) &&
          r.tipUrl.includes("fixture-tips"),
      );

      for (const rec of afterProfile.slice(0, 4)) {
        const html = await fetchPageHtml(rec.tipUrl, 6_500);
        const opened = parseOpenedTipDetailHtml(html);
        if (opened) {
          const ok = markOpenedFromTipPage(
            rec,
            opened.revealedPick,
            opened.revealedOdds,
            opened.matchScore,
            opened.tipsterOutcome,
          );
          if (ok) newlyOpened++;
        }
      }
    }

    if (checkedKeys.length > 0) {
      touchCheckedTimestamp(checkedKeys);
    }
  }

  return getTrackerSnapshot(source, newlyOpened, dateFilter);
}

export async function deepDecodeTipWithGemini(
  tipId: string,
  forceRefresh = false,
  source: TipsterSourceKey = "tipstar",
): Promise<TipstarDeepDecode> {
  const cacheKey = `${source}:${tipId}`;
  if (!forceRefresh) {
    const cached = deepDecodeCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 15 * 60_000) {
      return cached.decode;
    }
  }

  if (source === "soccertipsters") {
    if (!soccertipstersCache) await fetchLiveSoccertipstersSlate(false);
  } else {
    if (!tipstarCache) await fetchLiveTipstarSlate(false);
  }

  const tip =
    (source === "soccertipsters"
      ? soccertipstersCache?.rawMap.get(tipId)
      : tipstarCache?.rawMap.get(tipId)) ??
    tipstarCache?.rawMap.get(tipId) ??
    soccertipstersCache?.rawMap.get(tipId);

  if (!tip) {
    const err = new Error("Paid tipster entry not found on today's feed.") as Error & {
      statusCode?: number;
    };
    err.statusCode = 404;
    throw err;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error(
      "GEMINI_API_KEY is not configured in server secrets. Add your Gemini API key in Settings > Secrets to run live search-grounded tipster decoding.",
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const promptPayload = {
    fixture: `${tip.homeTeam} (Home) vs ${tip.awayTeam} (Away)`,
    league: tip.league,
    kickoffUtc: tip.kickoffIso || tip.kickoffDisplay,
    hiddenTipsterMarket: tip.bettingTypeRaw,
    normalizedMarketCategory: tip.marketType,
    tipsterName: tip.tipsterName,
    tipsterTier: tip.tipsterTier,
    tipPrice: tip.priceLabel,
    otherTipstersOnSameMarketToday: tip.consensusCount,
    ourQuantitativeInitialDecode: {
      pick: tip.decodedPick,
      confidence: tip.decodedConfidence,
      oddsSummary: tip.matchedOddsSummary,
      xgSummary: tip.matchedXgSummary,
      basis: tip.decodeBasis,
    },
    tipsterHistoricalStyle: tip.tipsterRecord
      ? {
          recentWins: tip.tipsterRecord.wins,
          recentLosses: tip.tipsterRecord.losses,
          winRatePct: tip.tipsterRecord.winRatePct,
          unitsNet: tip.tipsterRecord.unitsNet,
          style: tip.tipsterRecord.preferredStyle,
          recentRevealedCalls: tip.tipsterRecord.recentCalls.slice(0, 3),
        }
      : "No recent settled calls found on premium results page",
  };

  const systemInstruction = `You are an elite sports betting market reverse-engineer.
A paid football tipster has publicly posted the FIXTURE and the exact BETTING MARKET (${tip.bettingTypeRaw}), while hiding which side/line they picked behind a paywall (${tip.priceLabel}).
Your job:
1. Use Google Search to check live bookmaker odds (1X2, Asian Handicap line, Over/Under line), recent 5-match scores for both teams, injuries/lineup news, and yesterday's results/momentum for this exact match.
2. Predict precisely WHICH side/line inside "${tip.bettingTypeRaw}" the tipster picked (e.g. if Total goal FullTime -> exact Over X.5 or Under X.5; if Asian Handicap Full Time -> exact Team +0.25 / -0.75 etc.; if Fixed Odd Full Time -> Home Win / Draw / Away Win; if Half Time -> exact 1H side/line).
3. Paid tipsters (especially Senior/Premium/Exclusive) target sharp bookmaker line value or mismatched handicaps rather than blind -1000 favorites.

Return ONLY valid JSON (no markdown outside JSON) matching this schema:
{
  "decodedPick": "string (exact predicted hidden pick, e.g. Over 2.5 Goals or Club Africain +0.25 AH)",
  "alternativePick": "string (closest hedge / secondary angle in same market)",
  "confidencePct": number (integer 45-88),
  "estimatedOdds": "string (decimal odds e.g. 1.92)",
  "marketLineClue": "string (1-2 sentences on live odds/line movement & pricing clue found via search)",
  "tacticalReasoning": "string (2-3 crisp sentences explaining form, goals, lineup, and why the tipster locked this side)",
  "keySignals": ["string", "string", "string"],
  "riskWarning": "string (what would invalidate this decoded pick)"
}`;

  const response = await ai.models.generateContent({
    model: "gemini-4-hydrogen",
    contents: `Reverse-engineer the hidden paid tipster pick:\n${JSON.stringify(promptPayload, null, 2)}`,
    config: {
      systemInstruction,
      tools: [{ googleSearch: {} }],
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
    },
  });

  const rawText = (response.text ?? "")
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const start = rawText.indexOf("{");
    const end = rawText.lastIndexOf("}");
    if (start !== -1 && end > start) {
      parsed = JSON.parse(rawText.slice(start, end + 1));
    } else {
      throw new Error("Could not parse structured decode response.");
    }
  }

  const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const citations: Array<{ title: string; uri: string }> = [];
  const seenUris = new Set<string>();
  for (const chunk of rawChunks as any[]) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title;
    if (uri && typeof uri === "string" && !seenUris.has(uri)) {
      seenUris.add(uri);
      citations.push({ title: String(title || uri), uri });
    }
  }

  const decode: TipstarDeepDecode = {
    tipId,
    generatedAt: new Date().toISOString(),
    decodedPick: String(parsed.decodedPick || tip.decodedPick),
    alternativePick: String(parsed.alternativePick || tip.decodedPick),
    confidencePct: Math.min(88, Math.max(45, Number(parsed.confidencePct) || tip.decodedConfidence)),
    estimatedOdds: String(parsed.estimatedOdds || tip.estimatedOdds),
    marketLineClue: String(parsed.marketLineClue || ""),
    tacticalReasoning: String(parsed.tacticalReasoning || ""),
    keySignals: Array.isArray(parsed.keySignals)
      ? parsed.keySignals.map((x: unknown) => String(x)).slice(0, 4)
      : [],
    riskWarning: String(parsed.riskWarning || ""),
    citations: citations.slice(0, 4),
  };

  deepDecodeCache.set(cacheKey, { fetchedAt: Date.now(), decode });
  recordDeepDecodePrediction(
    source,
    tipId,
    decode.decodedPick,
    decode.confidencePct,
    decode.estimatedOdds,
  );
  return decode;
}
