export type BetgramDayFilter = "highlights" | "today" | "tomorrow";

export interface BetgramLeagueInfo {
  slug: string;
  name: string;
  country: string;
  matchCount: number;
}

export interface BetgramOdds1X2 {
  home: number | null;
  draw: number | null;
  away: number | null;
}

export interface BetgramOddsOU {
  over: number | null;
  under: number | null;
}

export interface BetgramOddsDC {
  dc1x: number | null;
  dc12: number | null;
  dcX2: number | null;
}

export interface BetgramOddsGG {
  gg: number | null;
  ng: number | null;
}

export interface BetgramOddsTwoWay {
  home: number | null;
  away: number | null;
}

export interface BetgramFairProbs {
  homePct: number | null;
  drawPct: number | null;
  awayPct: number | null;
  over25Pct: number | null;
  under25Pct: number | null;
  ggPct: number | null;
  ngPct: number | null;
  margin1x2Pct: number | null;
  marginOu25Pct: number | null;
}

export interface BetgramMatchSummary {
  id: string;
  eventUrl: string;
  league: string;
  country: string;
  dayLabel: string;
  kickoffTime: string;
  kickoffIso: string | null;
  startsUnix: number | null;
  homeTeam: string;
  awayTeam: string;
  homeCrest: string | null;
  awayCrest: string | null;
  marketsCount: number;
  odds1x2: BetgramOdds1X2;
  oddsOu25: BetgramOddsOU;
  oddsDc: BetgramOddsDC;
  oddsGg: BetgramOddsGG;
  oddsHt1x2: BetgramOdds1X2;
  oddsHtOu05: BetgramOddsOU;
  odds1up: BetgramOddsTwoWay;
  odds2up: BetgramOddsTwoWay;
  fairProbs: BetgramFairProbs;
  topPick: {
    market: string;
    label: string;
    odds: number;
    winPct: number;
    lossPct: number;
  } | null;
}

export interface BetgramServiceStatus {
  siteReachable: boolean;
  httpStatus: number;
  checkedAt: string;
  virtualStatus: "live" | "coming-soon" | "unreachable";
  virtualNote: string;
  liveGames: string[];
  comingSoonGames: string[];
  totalLeaguesListed: number;
  totalListedFixtures: number;
}

export interface BetgramFeedResponse {
  sourceUrl: string;
  filter: {
    day: BetgramDayFilter;
    league: string | null;
  };
  fetchedAt: string;
  cached: boolean;
  status: BetgramServiceStatus;
  leagues: BetgramLeagueInfo[];
  matches: BetgramMatchSummary[];
  availableDays: Array<{ key: string; label: string }>;
}

export interface BetgramMarketOutcome {
  id: string;
  key: string;
  label: string;
  price: number;
  impliedPct: number;
  fairPct: number;
}

export interface BetgramMarketGroup {
  name: string;
  marginPct: number | null;
  outcomes: BetgramMarketOutcome[];
}

export interface BetgramEventDetail {
  id: string;
  eventUrl: string;
  title: string;
  league: string;
  country: string;
  fetchedAt: string;
  marketCount: number;
  markets: BetgramMarketGroup[];
}

const BETGRAM_ORIGIN = "https://betgram.ng";
const FEED_CACHE_TTL_MS = 60_000;
const EVENT_CACHE_TTL_MS = 120_000;
const STATUS_CACHE_TTL_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 12_000;

const FETCH_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-NG,en;q=0.9",
};

const feedCache = new Map<string, { expiresAt: number; data: BetgramFeedResponse }>();
const eventCache = new Map<string, { expiresAt: number; data: BetgramEventDetail }>();
let statusCache: { expiresAt: number; data: Omit<BetgramServiceStatus, "totalLeaguesListed" | "totalListedFixtures"> } | null = null;
let cachedLeagues: BetgramLeagueInfo[] = [];

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&rsaquo;/g, ">")
    .replace(/&middot;/g, "·")
    .replace(/&rsquo;/g, "'")
    .replace(/&lsquo;/g, "'")
    .replace(/&ndash;/g, "-")
    .replace(/&mdash;/g, "—")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

function stripTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(tag)) !== null) {
    const key = match[1].toLowerCase();
    const rawVal = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeHtmlEntities(rawVal);
  }
  return attrs;
}

function toValidPrice(value: string | undefined): number | null {
  if (!value) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 1.001 || n > 1000) return null;
  return Number(n.toFixed(2));
}

function sanitizeCrestUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^https:\/\/betgram\.ng\/crest\/[a-zA-Z0-9._-]+\.(?:png|svg|webp|jpg)$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function removeVig2Way(
  a: number | null,
  b: number | null,
): { aPct: number | null; bPct: number | null; marginPct: number | null } {
  if (!a || !b) return { aPct: null, bPct: null, marginPct: null };
  const ia = 1 / a;
  const ib = 1 / b;
  const sum = ia + ib;
  return {
    aPct: Number(((ia / sum) * 100).toFixed(1)),
    bPct: Number(((ib / sum) * 100).toFixed(1)),
    marginPct: Number(((sum - 1) * 100).toFixed(2)),
  };
}

function removeVig3Way(
  a: number | null,
  b: number | null,
  c: number | null,
): { aPct: number | null; bPct: number | null; cPct: number | null; marginPct: number | null } {
  if (!a || !b || !c) {
    return { aPct: null, bPct: null, cPct: null, marginPct: null };
  }
  const ia = 1 / a;
  const ib = 1 / b;
  const ic = 1 / c;
  const sum = ia + ib + ic;
  return {
    aPct: Number(((ia / sum) * 100).toFixed(1)),
    bPct: Number(((ib / sum) * 100).toFixed(1)),
    cPct: Number(((ic / sum) * 100).toFixed(1)),
    marginPct: Number(((sum - 1) * 100).toFixed(2)),
  };
}

async function fetchHtml(url: string): Promise<{ status: number; html: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: FETCH_HEADERS,
      redirect: "follow",
      signal: controller.signal,
    });
    const html = await res.text();
    return { status: res.status, html };
  } finally {
    clearTimeout(timer);
  }
}

function parseLeagueDirectory(html: string): BetgramLeagueInfo[] {
  const leagues: BetgramLeagueInfo[] = [];
  const seen = new Set<string>();
  const dlgStart = html.indexOf('id="dlg-leagues"');
  if (dlgStart === -1) return leagues;
  const dlgEnd = html.indexOf("</dialog>", dlgStart);
  const section = html.slice(dlgStart, dlgEnd === -1 ? dlgStart + 30000 : dlgEnd);

  const tokenRegex =
    /<h3[^>]*class="[^"]*lg-country[^"]*"[^>]*>([\s\S]*?)<\/h3>|<a[^>]*href="https:\/\/betgram\.ng\/league\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let currentCountry = "International";
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(section)) !== null) {
    if (m[1] !== undefined) {
      currentCountry = stripTags(m[1]) || "International";
    } else if (m[2] && m[3]) {
      const slug = m[2].toLowerCase();
      if (seen.has(slug)) continue;
      seen.add(slug);
      const countMatch = m[3].match(/<em[^>]*>(\d+)<\/em>/i);
      const nameHtml = m[3].replace(/<em[^>]*>[\s\S]*?<\/em>/gi, "");
      const name = stripTags(nameHtml);
      if (!name) continue;
      leagues.push({
        slug,
        name,
        country: currentCountry,
        matchCount: countMatch ? Number(countMatch[1]) : 0,
      });
    }
  }
  return leagues;
}

function parseAvailableDays(html: string): Array<{ key: string; label: string }> {
  const out: Array<{ key: string; label: string }> = [
    { key: "highlights", label: "All Highlights" },
    { key: "today", label: "Today" },
    { key: "tomorrow", label: "Tomorrow" },
  ];
  const seen = new Set<string>(["highlights", "today", "tomorrow"]);
  const dayRegex = /href="https:\/\/betgram\.ng\/?\?day=([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = dayRegex.exec(html)) !== null) {
    const key = m[1].toLowerCase();
    if (seen.has(key)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    seen.add(key);
    const label = stripTags(m[2]) || key;
    out.push({ key, label: label.slice(0, 24) });
  }
  return out;
}

function parseMatchBlock(
  block: string,
  league: string,
  country: string,
  dayLabel: string,
): BetgramMatchSummary | null {
  const eventIdMatch = block.match(/\/event\/(\d+)/);
  const dataEventMatch = block.match(/data-event="(\d+)"/);
  const id = dataEventMatch?.[1] || eventIdMatch?.[1];
  if (!id) return null;

  const timeMatch = block.match(/<div class="time"[^>]*>([\s\S]*?)<\/div>/i);
  const kickoffTime = timeMatch ? stripTags(timeMatch[1]) : "";

  const teamLinks = [
    ...block.matchAll(/<a[^>]*class="[^"]*\btl\b[^"]*"[^>]*>([\s\S]*?)<\/a>/gi),
  ];
  let homeTeam = "";
  let awayTeam = "";
  let homeCrest: string | null = null;
  let awayCrest: string | null = null;

  if (teamLinks.length >= 2) {
    homeCrest = sanitizeCrestUrl(teamLinks[0][1].match(/<img[^>]*src="([^"]+)"/i)?.[1]);
    awayCrest = sanitizeCrestUrl(teamLinks[1][1].match(/<img[^>]*src="([^"]+)"/i)?.[1]);
    homeTeam = stripTags(teamLinks[0][1]);
    awayTeam = stripTags(teamLinks[1][1]);
  }

  const startsMatch = block.match(/data-starts="(\d+)"/);
  const startsUnix = startsMatch ? Number(startsMatch[1]) : null;
  const kickoffIso =
    startsUnix && Number.isFinite(startsUnix)
      ? new Date(startsUnix * 1000).toISOString()
      : null;

  if (!homeTeam || !awayTeam) {
    const evNameMatch = block.match(/data-event-name="([^"]+)"/);
    if (evNameMatch) {
      const parts = decodeHtmlEntities(evNameMatch[1]).split(/\s+vs\s+/i);
      if (parts.length === 2) {
        homeTeam = homeTeam || parts[0].trim();
        awayTeam = awayTeam || parts[1].trim();
      }
    }
  }
  if (!homeTeam || !awayTeam) return null;

  const marketsCountMatch = block.match(/class="more"[^>]*>\s*\+?(\d+)/i);
  const marketsCount = marketsCountMatch ? Number(marketsCountMatch[1]) + 1 : 1;

  const odds1x2: BetgramOdds1X2 = { home: null, draw: null, away: null };
  const oddsOu25: BetgramOddsOU = { over: null, under: null };
  const oddsDc: BetgramOddsDC = { dc1x: null, dc12: null, dcX2: null };
  const oddsGg: BetgramOddsGG = { gg: null, ng: null };
  const oddsHt1x2: BetgramOdds1X2 = { home: null, draw: null, away: null };
  const oddsHtOu05: BetgramOddsOU = { over: null, under: null };
  const odds1up: BetgramOddsTwoWay = { home: null, away: null };
  const odds2up: BetgramOddsTwoWay = { home: null, away: null };

  const btnRegex = /<button\b[^>]*class="[^"]*\bodd\b[^"]*"[^>]*>/gi;
  let btn: RegExpExecArray | null;
  while ((btn = btnRegex.exec(block)) !== null) {
    const attrs = parseAttributes(btn[0]);
    const price = toValidPrice(attrs["data-price"]);
    if (!price) continue;
    const market = (attrs["data-market"] || "").trim();
    const key = (attrs["data-key"] || "").trim().toLowerCase();

    if (market === "Match Result") {
      if (key === "home" && odds1x2.home === null) odds1x2.home = price;
      else if (key === "draw" && odds1x2.draw === null) odds1x2.draw = price;
      else if (key === "away" && odds1x2.away === null) odds1x2.away = price;
    } else if (market === "Over/Under 2.5 Goals") {
      if (key === "over" && oddsOu25.over === null) oddsOu25.over = price;
      else if (key === "under" && oddsOu25.under === null) oddsOu25.under = price;
    } else if (market === "Double Chance") {
      if (key === "1x" && oddsDc.dc1x === null) oddsDc.dc1x = price;
      else if (key === "12" && oddsDc.dc12 === null) oddsDc.dc12 = price;
      else if (key === "x2" && oddsDc.dcX2 === null) oddsDc.dcX2 = price;
    } else if (market.startsWith("GG / NG")) {
      if (key === "yes" && oddsGg.gg === null) oddsGg.gg = price;
      else if (key === "no" && oddsGg.ng === null) oddsGg.ng = price;
    } else if (market.startsWith("1st Half Result")) {
      if (key === "home" && oddsHt1x2.home === null) oddsHt1x2.home = price;
      else if (key === "draw" && oddsHt1x2.draw === null) oddsHt1x2.draw = price;
      else if (key === "away" && oddsHt1x2.away === null) oddsHt1x2.away = price;
    } else if (market === "1st Half Over/Under 0.5 Goals") {
      if (key === "over" && oddsHtOu05.over === null) oddsHtOu05.over = price;
      else if (key === "under" && oddsHtOu05.under === null) oddsHtOu05.under = price;
    } else if (market.startsWith("1UP")) {
      if (key === "home" && odds1up.home === null) odds1up.home = price;
      else if (key === "away" && odds1up.away === null) odds1up.away = price;
    } else if (market.startsWith("2UP")) {
      if (key === "home" && odds2up.home === null) odds2up.home = price;
      else if (key === "away" && odds2up.away === null) odds2up.away = price;
    }
  }

  const p1x2 = removeVig3Way(odds1x2.home, odds1x2.draw, odds1x2.away);
  const pOu = removeVig2Way(oddsOu25.over, oddsOu25.under);
  const pGg = removeVig2Way(oddsGg.gg, oddsGg.ng);

  const fairProbs: BetgramFairProbs = {
    homePct: p1x2.aPct,
    drawPct: p1x2.bPct,
    awayPct: p1x2.cPct,
    over25Pct: pOu.aPct,
    under25Pct: pOu.bPct,
    ggPct: pGg.aPct,
    ngPct: pGg.bPct,
    margin1x2Pct: p1x2.marginPct,
    marginOu25Pct: pOu.marginPct,
  };

  // Determine highest vig-removed probability outcome across core 1X2 / O2.5 / GG markets
  const candidates: Array<{ market: string; label: string; odds: number; winPct: number }> = [];
  if (odds1x2.home && p1x2.aPct !== null)
    candidates.push({ market: "1X2", label: "Home (1)", odds: odds1x2.home, winPct: p1x2.aPct });
  if (odds1x2.draw && p1x2.bPct !== null)
    candidates.push({ market: "1X2", label: "Draw (X)", odds: odds1x2.draw, winPct: p1x2.bPct });
  if (odds1x2.away && p1x2.cPct !== null)
    candidates.push({ market: "1X2", label: "Away (2)", odds: odds1x2.away, winPct: p1x2.cPct });
  if (oddsOu25.over && pOu.aPct !== null)
    candidates.push({ market: "O/U 2.5", label: "Over 2.5", odds: oddsOu25.over, winPct: pOu.aPct });
  if (oddsOu25.under && pOu.bPct !== null)
    candidates.push({ market: "O/U 2.5", label: "Under 2.5", odds: oddsOu25.under, winPct: pOu.bPct });
  if (oddsGg.gg && pGg.aPct !== null)
    candidates.push({ market: "GG/NG", label: "GG", odds: oddsGg.gg, winPct: pGg.aPct });
  if (oddsGg.ng && pGg.bPct !== null)
    candidates.push({ market: "GG/NG", label: "NG", odds: oddsGg.ng, winPct: pGg.bPct });

  candidates.sort((a, b) => b.winPct - a.winPct);
  const best = candidates[0] ?? null;

  return {
    id,
    eventUrl: `${BETGRAM_ORIGIN}/event/${id}`,
    league,
    country,
    dayLabel,
    kickoffTime,
    kickoffIso,
    startsUnix,
    homeTeam,
    awayTeam,
    homeCrest,
    awayCrest,
    marketsCount,
    odds1x2,
    oddsOu25,
    oddsDc,
    oddsGg,
    oddsHt1x2,
    oddsHtOu05,
    odds1up,
    odds2up,
    fairProbs,
    topPick: best
      ? {
          ...best,
          lossPct: Number((100 - best.winPct).toFixed(1)),
        }
      : null,
  };
}

function parseMatchesFromHtml(html: string, fallbackLeague = "", fallbackCountry = ""): BetgramMatchSummary[] {
  const matches: BetgramMatchSummary[] = [];
  const seenIds = new Set<string>();

  const sectionRegex = /<section\b[^>]*class="[^"]*\bleague\b[^"]*"[^>]*>([\s\S]*?)<\/section>/gi;
  let sec: RegExpExecArray | null;
  let foundSections = false;

  while ((sec = sectionRegex.exec(html)) !== null) {
    foundSections = true;
    const body = sec[1];
    const h2Match = body.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    let league = fallbackLeague || "Football";
    let country = fallbackCountry || "International";

    if (h2Match) {
      const smallMatch = h2Match[1].match(/<small[^>]*>([\s\S]*?)<\/small>/i);
      if (smallMatch) country = stripTags(smallMatch[1]) || country;
      const leagueHtml = h2Match[1].replace(/<small[^>]*>[\s\S]*?<\/small>/gi, "");
      league = stripTags(leagueHtml) || league;
    }

    // Track day headings and match blocks in order
    const markerRegex = /<div class="day-head"[^>]*>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>|<div class="match">/gi;
    const markers: Array<{ type: "day" | "match"; index: number; dayText?: string }> = [];
    let mk: RegExpExecArray | null;
    while ((mk = markerRegex.exec(body)) !== null) {
      if (mk[1] !== undefined) {
        markers.push({ type: "day", index: mk.index, dayText: stripTags(mk[1]) });
      } else {
        markers.push({ type: "match", index: mk.index });
      }
    }

    let currentDay = "";
    for (let i = 0; i < markers.length; i++) {
      const cur = markers[i];
      if (cur.type === "day") {
        currentDay = cur.dayText || "";
        continue;
      }
      const nextIdx =
        i + 1 < markers.length ? markers[i + 1].index : body.length;
      const block = body.slice(cur.index, nextIdx);
      const parsed = parseMatchBlock(block, league, country, currentDay);
      if (parsed && !seenIds.has(parsed.id)) {
        seenIds.add(parsed.id);
        matches.push(parsed);
      }
    }
  }

  // Fallback for league pages that may render <div class="match"> without <section class="league">
  if (!foundSections) {
    const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const leagueTitle = fallbackLeague || (h1Match ? stripTags(h1Match[1]) : "Football");
    const markerRegex = /<div class="day-head"[^>]*>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>|<div class="match">/gi;
    const markers: Array<{ type: "day" | "match"; index: number; dayText?: string }> = [];
    let mk: RegExpExecArray | null;
    while ((mk = markerRegex.exec(html)) !== null) {
      if (mk[1] !== undefined) {
        markers.push({ type: "day", index: mk.index, dayText: stripTags(mk[1]) });
      } else {
        markers.push({ type: "match", index: mk.index });
      }
    }
    let currentDay = "";
    for (let i = 0; i < markers.length; i++) {
      const cur = markers[i];
      if (cur.type === "day") {
        currentDay = cur.dayText || "";
        continue;
      }
      const nextIdx = i + 1 < markers.length ? markers[i + 1].index : html.length;
      const block = html.slice(cur.index, nextIdx);
      const parsed = parseMatchBlock(block, leagueTitle, fallbackCountry || "International", currentDay);
      if (parsed && !seenIds.has(parsed.id)) {
        seenIds.add(parsed.id);
        matches.push(parsed);
      }
    }
  }

  return matches;
}

async function fetchPlatformStatus(
  homeStatus: number,
  forceRefresh = false,
): Promise<Omit<BetgramServiceStatus, "totalLeaguesListed" | "totalListedFixtures">> {
  if (!forceRefresh && statusCache && statusCache.expiresAt > Date.now()) {
    return statusCache.data;
  }

  let virtualStatus: "live" | "coming-soon" | "unreachable" = "unreachable";
  let virtualNote = "Unable to check /virtual right now.";
  const liveGames: string[] = [];
  const comingSoonGames: string[] = [];

  const [vRes, gRes] = await Promise.allSettled([
    fetchHtml(`${BETGRAM_ORIGIN}/virtual`),
    fetchHtml(`${BETGRAM_ORIGIN}/games`),
  ]);

  if (vRes.status === "fulfilled" && vRes.value.status === 200) {
    const text = stripTags(
      vRes.value.html
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/<style[\s\S]*?<\/style>/gi, ""),
    );
    if (/under development|coming soon/i.test(text)) {
      virtualStatus = "coming-soon";
      virtualNote = "Page opens (HTTP 200), but Virtual Football is marked Coming Soon.";
    } else if (/data-price=/i.test(vRes.value.html)) {
      virtualStatus = "live";
      virtualNote = "Virtual Football odds are live.";
    } else {
      virtualStatus = "coming-soon";
      virtualNote = "Page opens (HTTP 200), no live virtual rounds published yet.";
    }
  }

  if (gRes.status === "fulfilled" && gRes.value.status === 200) {
    const gText = gRes.value.html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "");
    const knownGames = ["Penalty", "Mines", "Golden Shot", "2 : 1"];
    for (const g of knownGames) {
      if (gText.includes(g)) liveGames.push(g);
    }
    if (/Virtual football[\s\S]{0,160}Soon/i.test(gText)) comingSoonGames.push("Virtual Football");
    if (/Aviator[\s\S]{0,160}Soon/i.test(gText)) comingSoonGames.push("Aviator");
  }

  const data = {
    siteReachable: homeStatus >= 200 && homeStatus < 400,
    httpStatus: homeStatus,
    checkedAt: new Date().toISOString(),
    virtualStatus,
    virtualNote,
    liveGames,
    comingSoonGames,
  };
  statusCache = { expiresAt: Date.now() + STATUS_CACHE_TTL_MS, data };
  return data;
}

export function isValidBetgramSlug(slug: string): boolean {
  return /^[a-z0-9-]{1,60}$/.test(slug);
}

export function isValidBetgramEventId(id: string): boolean {
  return /^\d{1,12}$/.test(id);
}

export async function fetchBetgramFeed(options: {
  day?: string;
  league?: string;
  forceRefresh?: boolean;
}): Promise<BetgramFeedResponse> {
  const rawDay = (options.day || "highlights").toLowerCase().trim();
  const day: BetgramDayFilter =
    rawDay === "today" || rawDay === "tomorrow" ? rawDay : "highlights";
  const leagueSlug =
    options.league && isValidBetgramSlug(options.league.toLowerCase().trim())
      ? options.league.toLowerCase().trim()
      : null;

  const cacheKey = leagueSlug ? `league:${leagueSlug}` : `day:${day}`;
  if (!options.forceRefresh) {
    const hit = feedCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return { ...hit.data, cached: true };
    }
  }

  const sourceUrl = leagueSlug
    ? `${BETGRAM_ORIGIN}/league/${leagueSlug}`
    : day === "highlights"
      ? `${BETGRAM_ORIGIN}/`
      : `${BETGRAM_ORIGIN}/?day=${day}`;

  const { status: httpStatus, html } = await fetchHtml(sourceUrl);
  if (httpStatus < 200 || httpStatus >= 400) {
    throw new Error(`betgram.ng returned HTTP ${httpStatus}.`);
  }

  const parsedLeagues = parseLeagueDirectory(html);
  if (parsedLeagues.length > 0) {
    cachedLeagues = parsedLeagues;
  }
  const leagues = parsedLeagues.length > 0 ? parsedLeagues : cachedLeagues;
  const activeLeagueInfo = leagueSlug
    ? leagues.find((l) => l.slug === leagueSlug)
    : undefined;

  const matches = parseMatchesFromHtml(
    html,
    activeLeagueInfo?.name || "",
    activeLeagueInfo?.country || "",
  );
  const availableDays = parseAvailableDays(html);
  const platformStatus = await fetchPlatformStatus(httpStatus, Boolean(options.forceRefresh));
  const totalListedFixtures = leagues.reduce((acc, l) => acc + l.matchCount, 0);

  const response: BetgramFeedResponse = {
    sourceUrl,
    filter: {
      day,
      league: leagueSlug,
    },
    fetchedAt: new Date().toISOString(),
    cached: false,
    status: {
      ...platformStatus,
      totalLeaguesListed: leagues.length,
      totalListedFixtures,
    },
    leagues,
    matches,
    availableDays,
  };

  feedCache.set(cacheKey, { expiresAt: Date.now() + FEED_CACHE_TTL_MS, data: response });
  return response;
}

export async function fetchBetgramEventDetail(
  eventId: string,
  forceRefresh = false,
): Promise<BetgramEventDetail> {
  if (!isValidBetgramEventId(eventId)) {
    throw new Error("Invalid event ID.");
  }
  if (!forceRefresh) {
    const hit = eventCache.get(eventId);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.data;
    }
  }

  const eventUrl = `${BETGRAM_ORIGIN}/event/${eventId}`;
  const { status: httpStatus, html } = await fetchHtml(eventUrl);
  if (httpStatus < 200 || httpStatus >= 400) {
    throw new Error(`Event ${eventId} returned HTTP ${httpStatus}.`);
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? stripTags(titleMatch[1]).replace(/\s*Odds\s*·\s*Betgram.*$/i, "").trim()
    : `Match #${eventId}`;

  let league = "Football";
  let country = "";
  const crumbMatch = html.match(/class="[^"]*crumbs[^"]*"[^>]*>([\s\S]*?)<\/(?:nav|div)>/i);
  if (crumbMatch) {
    const parts = stripTags(crumbMatch[1])
      .split(/[›>]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      league = parts[parts.length - 1];
      const known = cachedLeagues.find(
        (l) => l.name.toLowerCase() === league.toLowerCase(),
      );
      if (known) country = known.country;
    }
  }

  const grouped = new Map<string, BetgramMarketOutcome[]>();
  const seenKeys = new Set<string>();
  const btnRegex = /<button\b[^>]*class="[^"]*\bodd\b[^"]*"[^>]*>/gi;
  let btn: RegExpExecArray | null;
  while ((btn = btnRegex.exec(html)) !== null) {
    const attrs = parseAttributes(btn[0]);
    const price = toValidPrice(attrs["data-price"]);
    if (!price) continue;
    const marketName = (attrs["data-market"] || "Other").trim();
    const key = (attrs["data-key"] || "").trim();
    const label = (attrs["data-label"] || key).trim();
    const outcomeId = (attrs["data-id"] || `${marketName}:${key}`).trim();
    const dedupe = `${marketName}::${outcomeId}`;
    if (seenKeys.has(dedupe)) continue;
    seenKeys.add(dedupe);

    const list = grouped.get(marketName) ?? [];
    list.push({
      id: outcomeId,
      key,
      label,
      price,
      impliedPct: Number(((1 / price) * 100).toFixed(1)),
      fairPct: 0,
    });
    grouped.set(marketName, list);
  }

  const markets: BetgramMarketGroup[] = [];
  for (const [name, outcomes] of grouped.entries()) {
    const invSum = outcomes.reduce((acc, o) => acc + 1 / o.price, 0);
    const hasCompleteBook = invSum >= 0.95 && invSum <= 1.35 && outcomes.length >= 2;
    const normalized = outcomes.map((o) => ({
      ...o,
      fairPct: hasCompleteBook
        ? Number((((1 / o.price) / invSum) * 100).toFixed(1))
        : o.impliedPct,
    }));
    markets.push({
      name,
      marginPct: hasCompleteBook ? Number(((invSum - 1) * 100).toFixed(2)) : null,
      outcomes: normalized,
    });
  }

  const detail: BetgramEventDetail = {
    id: eventId,
    eventUrl,
    title,
    league,
    country,
    fetchedAt: new Date().toISOString(),
    marketCount: markets.length,
    markets,
  };
  eventCache.set(eventId, { expiresAt: Date.now() + EVENT_CACHE_TTL_MS, data: detail });
  return detail;
}
