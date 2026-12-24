import { fetchDailyMatches } from "./matches-service.ts";
import { americanToDecimal, type DailyMatch } from "./prediction-engine.ts";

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
  predictionCategory: "Sharp Favorite" | "Value Steam" | "Total / Line Move" | "Longshot Alert" | "Pinnacle Steam";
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

const REQUEST_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

const CACHE_TTL_MS = 180_000; // 3 minutes prevents upstream 429 on BetExplorer
let cachedPayload: { fetchedAt: number; data: DroppingOddsResponse } | null = null;
let inflightFetch: Promise<DroppingOddsResponse> | null = null;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&rsquo;/g, "'")
    .replace(/&ndash;|&mdash;/g, "-")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .trim();
}

function stripTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

function normalizeTeamName(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(fc|cf|sc|ac|as|us|ss|cd|sd|ud|ca|fk|sk|bk|ik|nk|afc|united|city|town|rovers|athletic|club|deportivo|real|sporting|if|ff|ai|sv|tsg|vfl|vfb|1\.|women|w|ladies|ii|b)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isReserveOrYouth(name: string): string {
  const lower = name.toLowerCase();
  if (/\b(women|ladies|fem|feminino|frauen|\bw\b)\b/.test(lower)) return "w";
  if (/\bu19\b/.test(lower)) return "u19";
  if (/\bu20\b/.test(lower)) return "u20";
  if (/\bu21\b/.test(lower)) return "u21";
  if (/\bu23\b/.test(lower)) return "u23";
  if (/\b(ii|reserves)\b/.test(lower)) return "res";
  return "";
}

function teamSimilarity(a: string, b: string): number {
  if (isReserveOrYouth(a) !== isReserveOrYouth(b)) return 0;
  const na = normalizeTeamName(a);
  const nb = normalizeTeamName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.88;
  const ta = new Set(na.split(/\s+/).filter((w) => w.length >= 2));
  const tb = new Set(nb.split(/\s+/).filter((w) => w.length >= 2));
  if (ta.size === 0 || tb.size === 0) return 0;
  let overlap = 0;
  for (const t of ta) {
    if (tb.has(t)) overlap++;
  }
  return overlap / Math.max(ta.size, tb.size);
}

function findMatchingDailyMatch(
  home: string,
  away: string,
  slate: DailyMatch[],
): DailyMatch | null {
  let best: DailyMatch | null = null;
  let bestScore = 0;
  for (const m of slate) {
    const hScore = teamSimilarity(home, m.home.name);
    const aScore = teamSimilarity(away, m.away.name);
    if (hScore >= 0.5 && aScore >= 0.5) {
      const combined = hScore + aScore;
      if (combined > bestScore) {
        bestScore = combined;
        best = m;
      }
    }
  }
  return best;
}

function parseAmericanDecimal(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw >= 100 || raw <= -100 ? americanToDecimal(raw) : raw > 1 ? raw : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;
  if (trimmed === "EVEN" || trimmed === "EV" || trimmed === "PK") return 2.0;
  const dec = americanToDecimal(trimmed);
  if (dec && Number.isFinite(dec) && dec > 1.01) return Math.round(dec * 100) / 100;
  return null;
}

function impliedProbPct(decimalOdd: number | null): number | null {
  if (!decimalOdd || decimalOdd <= 1.01) return null;
  return Math.round((100 / decimalOdd) * 10) / 10;
}

function computeDropPct(openOdd: number | null, currOdd: number | null): number {
  if (!openOdd || !currOdd || openOdd <= currOdd || openOdd <= 1.01) return 0;
  return Math.round(((openOdd - currOdd) / openOdd) * 1000) / 10;
}

async function fetchTextWithTimeout(url: string, timeoutMs = 11_000): Promise<{
  ok: boolean;
  status: number;
  text: string;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: REQUEST_HEADERS,
      signal: controller.signal,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch {
    return { ok: false, status: 0, text: "" };
  } finally {
    clearTimeout(timer);
  }
}

interface RawBetExplorerDrop {
  id: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  matchUrl: string;
  dropPct: number;
  droppedOutcome: "1" | "X" | "2";
  openOdds: number;
  currentOdds: number;
  odds1: number | null;
  oddsX: number | null;
  odds2: number | null;
  bookmakerPct: number | null;
  bookmakerRatio: string | null;
  bestBookmaker: string | null;
  bestOdd: number | null;
}

function parseBetExplorerFootballDrops(html: string): RawBetExplorerDrop[] {
  const results: RawBetExplorerDrop[] = [];
  if (!html) return results;

  const trMatches = html.match(/<tr[\s\S]*?<\/tr>/g) ?? [];
  let currentFootballLeague = "";
  let inFootballSection = false;
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);

  for (const tr of trMatches) {
    // Check tournament header row
    const thTour = tr.match(
      /<th[^>]*class="[^"]*h-text-left[^"]*"[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*class="table-main__tournament"[^>]*>([\s\S]*?)<\/a>/i,
    );
    if (thTour) {
      const href = thTour[1] ?? "";
      if (href.startsWith("/football/")) {
        inFootballSection = true;
        currentFootballLeague = stripTags(thTour[2] ?? "").replace(/^\s*:\s*/, "");
      } else {
        inFootballSection = false;
        currentFootballLeague = "";
      }
      continue;
    }

    if (!inFootballSection || !tr.includes("/football/") || !tr.includes("table-main__drop")) {
      continue;
    }

    const timeMatch = tr.match(/<span class="table-main__time">([^<]+)<\/span>/i);
    const linkMatch = tr.match(/<a[^>]*href="(\/football\/[^"]+)"[^>]*>([^<]+)<\/a>/i);
    const dropMatch = tr.match(/<td class="table-main__drop">(\d+(?:\.\d+)?)%<\/td>/i);
    if (!linkMatch || !dropMatch) continue;

    const matchPath = linkMatch[1];
    const fixtureTitle = decodeHtmlEntities(linkMatch[2]);
    const teams = fixtureTitle.split(/\s+-\s+/);
    if (teams.length < 2) continue;
    const homeTeam = teams[0].trim();
    const awayTeam = teams.slice(1).join(" - ").trim();
    const dropPct = Number(dropMatch[1]) || 0;
    const kickoffTime = (timeMatch?.[1] ?? "").trim();

    // Parse 3 odds cells (1, X, 2)
    const oddsCells = tr.match(/<td class="table-main__odds[\s\S]*?<\/td>/g) ?? [];
    if (oddsCells.length < 3) continue;

    const extractCellOdd = (cell: string): number | null => {
      const m = cell.match(/data-odd="(\d+(?:\.\d+)?)"/i);
      return m ? Number(m[1]) : null;
    };

    const c0 = oddsCells[0] ?? "";
    const c1 = oddsCells[1] ?? "";
    const c2 = oddsCells[2] ?? "";

    const odds1 = extractCellOdd(c0);
    const oddsX = extractCellOdd(c1);
    const odds2 = extractCellOdd(c2);

    let droppedOutcome: "1" | "X" | "2" = "1";
    let droppedCell = c0;
    if (c1.includes("list-tags__window--drop")) {
      droppedOutcome = "X";
      droppedCell = c1;
    } else if (c2.includes("list-tags__window--drop")) {
      droppedOutcome = "2";
      droppedCell = c2;
    } else if (c0.includes("list-tags__window--drop")) {
      droppedOutcome = "1";
      droppedCell = c0;
    }

    const openCloseMatch = droppedCell.match(
      /<span data-odd="(\d+(?:\.\d+)?)"[^>]*><\/span>\s*&raquo;\s*<span data-odd="(\d+(?:\.\d+)?)"/i,
    );
    const currentOdds =
      (openCloseMatch ? Number(openCloseMatch[2]) : null) ??
      (droppedOutcome === "1" ? odds1 : droppedOutcome === "X" ? oddsX : odds2) ??
      0;
    const openOdds =
      (openCloseMatch ? Number(openCloseMatch[1]) : null) ??
      (currentOdds > 0 && dropPct > 0 && dropPct < 99
        ? Math.round((currentOdds / (1 - dropPct / 100)) * 100) / 100
        : currentOdds);

    if (currentOdds <= 1.0) continue;

    const bsMatch = droppedCell.match(/B(?:'|&#39;)s:\s*(\d+)%\s*\(([^)]+)\)/i);
    const bookmakerPct = bsMatch ? Number(bsMatch[1]) : null;
    const bookmakerRatio = bsMatch ? bsMatch[2].trim() : null;

    const bestOddMatch = tr.match(/<td class="bestbet-odd"[^>]*data-odd="(\d+(?:\.\d+)?)"/i);
    const bestBookieMatch = tr.match(/<td class="bestbet-logo"[^>]*title="([^"]+)"/i);

    const idSlug = matchPath.split("/").filter(Boolean).pop() ?? `${homeTeam}-${awayTeam}`;
    const kickoffIso = /^\d{2}:\d{2}$/.test(kickoffTime)
      ? `${todayStr}T${kickoffTime}:00.000Z`
      : now.toISOString();

    results.push({
      id: `be-${idSlug}`,
      homeTeam,
      awayTeam,
      league: currentFootballLeague || "Football",
      kickoffTime: kickoffTime ? `${kickoffTime} CET` : "Today",
      kickoffIso,
      matchUrl: `https://www.betexplorer.com${matchPath}`,
      dropPct,
      droppedOutcome,
      openOdds,
      currentOdds,
      odds1,
      oddsX,
      odds2,
      bookmakerPct,
      bookmakerRatio,
      bestBookmaker: bestBookieMatch ? decodeHtmlEntities(bestBookieMatch[1]) : null,
      bestOdd: bestOddMatch ? Number(bestOddMatch[1]) : null,
    });
  }

  return results;
}

interface RawOddsTrackerUpcoming {
  id: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffTime: string;
  kickoffIso: string;
  flaggedNote: string;
  minutesBeforeKickoff: number | null;
  lateSteam: boolean;
}

function parseDayRowDate(dayText: string): string | null {
  // e.g. "Sun 13 Dec 2026 · 45 matches"
  const m = dayText.match(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\b/i);
  if (!m) return null;
  const months: Record<string, string> = {
    jan: "01",
    feb: "02",
    mar: "03",
    apr: "04",
    may: "05",
    jun: "06",
    jul: "07",
    aug: "08",
    sep: "09",
    oct: "10",
    nov: "11",
    dec: "12",
  };
  const dd = m[1].padStart(2, "0");
  const mm = months[m[2].toLowerCase()];
  if (!mm) return null;
  return `${m[3]}-${mm}-${dd}`;
}

function parseMinutesBeforeKickoff(note: string): number | null {
  const mDays = note.match(/(\d+)\s+days?\s+before\s+kickoff/i);
  if (mDays) return Number(mDays[1]) * 1440;
  const hmMatch = note.match(/(\d+)h\s*(\d+)m\s+before\s+kickoff/i);
  if (hmMatch) return Number(hmMatch[1]) * 60 + Number(hmMatch[2]);
  const hMatch = note.match(/(\d+)h\s+before\s+kickoff/i);
  if (hMatch) return Number(hMatch[1]) * 60;
  const mMatch = note.match(/(\d+)\s+min\s+before\s+kickoff/i);
  if (mMatch) return Number(mMatch[1]);
  return null;
}

function parseOddsTrackerUpcoming(html: string): RawOddsTrackerUpcoming[] {
  const rows: RawOddsTrackerUpcoming[] = [];
  if (!html) return rows;

  // Only inspect upcoming section (rows containing "See in the app" or before Results table)
  const tbodyChunks = html.match(/<tr[\s\S]*?<\/tr>/g) ?? [];
  let currentDate = new Date().toISOString().slice(0, 10);
  let enteredHistory = false;

  for (const tr of tbodyChunks) {
    if (tr.includes("hm-dayrow")) {
      const text = stripTags(tr);
      if (/\d+W\s+\d+L/i.test(text) || /ROI/i.test(text)) {
        enteredHistory = true;
        continue;
      }
      const parsed = parseDayRowDate(text);
      if (parsed) currentDate = parsed;
      enteredHistory = false;
      continue;
    }

    if (enteredHistory || tr.includes("is-withdrawn") || !tr.includes("hm-teams")) {
      continue;
    }

    const timeMatch = tr.match(/<td class="hm-c-time">([^<]+)<\/td>/i);
    const teamsMatch = tr.match(/<span class="hm-teams">([^<]+)<\/span>/i);
    const subMatch = tr.match(/<span class="hm-sub">([^<]+)<\/span>/i);
    if (!teamsMatch || !subMatch) continue;

    const fixtureText = decodeHtmlEntities(teamsMatch[1]);
    const parts = fixtureText.split(/\s+v\s+/i);
    if (parts.length < 2) continue;

    const homeTeam = parts[0].trim();
    const awayTeam = parts.slice(1).join(" v ").trim();
    const subText = decodeHtmlEntities(subMatch[1]);
    const subParts = subText.split("·");
    const league = (subParts[0] ?? "Football").trim();
    const flaggedNote = subParts.slice(1).join("·").trim();
    const kickoffTime = (timeMatch?.[1] ?? "").trim();
    const kickoffIso = /^\d{2}:\d{2}$/.test(kickoffTime)
      ? `${currentDate}T${kickoffTime}:00.000Z`
      : `${currentDate}T12:00:00.000Z`;
    const minutesBeforeKickoff = parseMinutesBeforeKickoff(flaggedNote);
    const lateSteam = minutesBeforeKickoff !== null && minutesBeforeKickoff <= 120;

    rows.push({
      id: `ot-${currentDate}-${homeTeam}-${awayTeam}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      homeTeam,
      awayTeam,
      league,
      kickoffTime: kickoffTime ? `${kickoffTime} UTC` : currentDate,
      kickoffIso,
      flaggedNote,
      minutesBeforeKickoff,
      lateSteam,
    });
  }

  return rows;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function parseOddsTrackerCsvHistory(csvText: string): PinnacleHistoryStats {
  const empty: PinnacleHistoryStats = {
    totalGraded: 0,
    wins: 0,
    losses: 0,
    pushes: 0,
    winRatePct: 0,
    roiShownPct: 0,
    roiKickoffPct: 0,
    lateDropCount: 0,
    lateDropWinRatePct: 0,
    earlyDropWinRatePct: 0,
    continuingSteamWinRatePct: 0,
    reboundingSteamWinRatePct: 0,
    priceBrackets: [],
    recentResults: [],
  };
  if (!csvText.trim()) return empty;

  const lines = csvText.trim().split(/\r?\n/);
  if (lines.length < 2) return empty;
  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const col = (name: string) => headers.indexOf(name);

  const iKickoff = col("kickoff_utc");
  const iLeague = col("league");
  const iHome = col("home");
  const iAway = col("away");
  const iStatus = col("status");
  const iScore = col("score");
  const iExpected = col("expected_outcome");
  const iShown = col("price_shown");
  const iKickPrice = col("price_kickoff");
  const iResult = col("result");
  const iLate = col("late_drop");
  const iWithdrawn = col("withdrawn");
  const iLast30 = col("last_30m_change_pct");

  let wins = 0;
  let losses = 0;
  let pushes = 0;
  let profitShown = 0;
  let countShown = 0;
  let profitKick = 0;
  let countKick = 0;

  let lateW = 0;
  let lateL = 0;
  let earlyW = 0;
  let earlyL = 0;
  let contW = 0;
  let contL = 0;
  let rebW = 0;
  let rebL = 0;

  const brackets = [
    { label: "Favorites (< 1.85)", min: 1.0, max: 1.85, wins: 0, losses: 0, pushes: 0, profit: 0, graded: 0 },
    { label: "Mid Odds (1.85 – 2.60)", min: 1.85, max: 2.6, wins: 0, losses: 0, pushes: 0, profit: 0, graded: 0 },
    { label: "Underdogs (> 2.60)", min: 2.6, max: 999, wins: 0, losses: 0, pushes: 0, profit: 0, graded: 0 },
  ];

  const recentResults: PinnacleGradedResult[] = [];

  for (let idx = 1; idx < lines.length; idx++) {
    const row = parseCsvLine(lines[idx]);
    if (row.length < 10) continue;

    const status = (row[iStatus] ?? "").trim().toLowerCase();
    const withdrawn = (row[iWithdrawn] ?? "").trim().toLowerCase();
    const res = (row[iResult] ?? "").trim().toLowerCase();
    if (status !== "finished" || withdrawn === "yes") continue;
    if (res !== "won" && res !== "lost" && res !== "push") continue;

    const kickoffIso = (row[iKickoff] ?? "").trim();
    const league = (row[iLeague] ?? "").trim();
    const home = (row[iHome] ?? "").trim();
    const away = (row[iAway] ?? "").trim();
    const score = (row[iScore] ?? "").trim();
    const expectedOutcome = (row[iExpected] ?? "").trim();
    const priceShownRaw = parseFloat(row[iShown] ?? "");
    const priceKickRaw = parseFloat(row[iKickPrice] ?? "");
    const priceShown = Number.isFinite(priceShownRaw) && priceShownRaw > 1 ? Math.round(priceShownRaw * 100) / 100 : null;
    const priceKickoff = Number.isFinite(priceKickRaw) && priceKickRaw > 1 ? Math.round(priceKickRaw * 100) / 100 : null;
    const lateDrop = (row[iLate] ?? "").trim().toLowerCase() === "yes";
    const last30Raw = parseFloat(row[iLast30] ?? "");
    const last30mChangePct = Number.isFinite(last30Raw) ? Math.round(last30Raw * 10) / 10 : null;

    if (res === "won") wins++;
    else if (res === "lost") losses++;
    else pushes++;

    let profitShownUnits = 0;
    if (priceShown) {
      profitShownUnits = res === "won" ? priceShown - 1 : res === "lost" ? -1 : 0;
      profitShown += profitShownUnits;
      countShown++;
    }
    if (priceKickoff) {
      profitKick += res === "won" ? priceKickoff - 1 : res === "lost" ? -1 : 0;
      countKick++;
    }

    if (res === "won" || res === "lost") {
      if (lateDrop) {
        if (res === "won") lateW++;
        else lateL++;
      } else {
        if (res === "won") earlyW++;
        else earlyL++;
      }

      if (last30mChangePct !== null) {
        if (last30mChangePct <= -2.0) {
          if (res === "won") contW++;
          else contL++;
        } else if (last30mChangePct >= 2.0) {
          if (res === "won") rebW++;
          else rebL++;
        }
      }
    }

    const refPrice = priceShown ?? priceKickoff;
    if (refPrice) {
      const b = brackets.find((x) => refPrice >= x.min && refPrice < x.max);
      if (b) {
        if (res === "won") b.wins++;
        else if (res === "lost") b.losses++;
        else b.pushes++;
        b.profit += res === "won" ? refPrice - 1 : res === "lost" ? -1 : 0;
        b.graded++;
      }
    }

    if (recentResults.length < 45) {
      recentResults.push({
        id: `csv-${idx}-${home}-${away}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        kickoffIso,
        dateStr: kickoffIso.slice(0, 10),
        league,
        fixture: `${home} vs ${away}`,
        expectedOutcome,
        priceShown,
        priceKickoff,
        last30mChangePct,
        lateDrop,
        result: res,
        score,
        profitShownUnits: Math.round(profitShownUnits * 100) / 100,
      });
    }
  }

  const decided = wins + losses;
  const pct = (w: number, l: number) => (w + l > 0 ? Math.round((w / (w + l)) * 1000) / 10 : 0);

  return {
    totalGraded: wins + losses + pushes,
    wins,
    losses,
    pushes,
    winRatePct: pct(wins, losses),
    roiShownPct: countShown > 0 ? Math.round((profitShown / countShown) * 1000) / 10 : 0,
    roiKickoffPct: countKick > 0 ? Math.round((profitKick / countKick) * 1000) / 10 : 0,
    lateDropCount: lateW + lateL,
    lateDropWinRatePct: pct(lateW, lateL),
    earlyDropWinRatePct: pct(earlyW, earlyL),
    continuingSteamWinRatePct: pct(contW, contL),
    reboundingSteamWinRatePct: pct(rebW, rebL),
    priceBrackets: brackets.map((b) => ({
      label: b.label,
      wins: b.wins,
      losses: b.losses,
      pushes: b.pushes,
      winRatePct: pct(b.wins, b.losses),
      roiPct: b.graded > 0 ? Math.round((b.profit / b.graded) * 1000) / 10 : 0,
    })),
    recentResults,
  };
}

interface RawEspnSteamMove {
  matchId: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  kickoffIso: string;
  kickoffTime: string;
  status: "upcoming" | "live";
  marketType: "1X2" | "Total" | "Asian Handicap";
  steamedSide: string;
  openOdds: number;
  currentOdds: number;
  dropPct: number;
  odds1: number | null;
  oddsX: number | null;
  odds2: number | null;
  lineLabel?: string;
}

async function fetchEspnSteamMoves(dateStrs: string[]): Promise<RawEspnSteamMove[]> {
  const moves: RawEspnSteamMove[] = [];
  const seenEventIds = new Set<string>();

  await Promise.all(
    dateStrs.map(async (dateStr) => {
      const compact = dateStr.replace(/-/g, "");
      const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${compact}&limit=300`;
      const res = await fetchTextWithTimeout(url, 10_000);
      if (!res.ok || !res.text) return;

      let parsed: any;
      try {
        parsed = JSON.parse(res.text);
      } catch {
        return;
      }

      const events = Array.isArray(parsed?.events) ? parsed.events : [];
      for (const ev of events) {
        const eventId = String(ev?.id ?? "");
        if (!eventId || seenEventIds.has(eventId)) continue;
        seenEventIds.add(eventId);

        const comp = ev?.competitions?.[0];
        if (!comp) continue;

        const state = comp?.status?.type?.state;
        if (state === "post") continue;
        const matchStatus: "upcoming" | "live" = state === "in" ? "live" : "upcoming";

        const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
        const homeComp = competitors.find((c: any) => c.homeAway === "home") ?? competitors[0];
        const awayComp = competitors.find((c: any) => c.homeAway === "away") ?? competitors[1];
        const homeTeam = String(homeComp?.team?.displayName ?? homeComp?.team?.name ?? "").trim();
        const awayTeam = String(awayComp?.team?.displayName ?? awayComp?.team?.name ?? "").trim();
        if (!homeTeam || !awayTeam) continue;

        const rawNote = typeof comp?.altGameNote === "string" ? comp.altGameNote.trim() : "";
        const rawSlug = String(ev?.season?.slug ?? "").trim();
        const cleanedSlug =
          rawSlug && rawSlug !== "regular-season"
            ? rawSlug
                .replace(/^\d{4}(-\d{2})?-/, "")
                .split("-")
                .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
                .join(" ")
            : "";
        const league = String(
          ev?.league?.name ??
            comp?.league?.name ??
            (rawNote || cleanedSlug || "International Soccer"),
        ).trim();
        const kickoffIso = String(ev?.date ?? `${dateStr}T12:00:00Z`);
        const kickoffTime = new Date(kickoffIso).toISOString().slice(11, 16) + " UTC";

        const oddsBlock = Array.isArray(comp.odds) ? comp.odds[0] : null;
        if (!oddsBlock) continue;

        const mlHomeOpen = parseAmericanDecimal(oddsBlock?.moneyline?.home?.open?.odds);
        const mlHomeClose = parseAmericanDecimal(oddsBlock?.moneyline?.home?.close?.odds);
        const mlDrawOpen = parseAmericanDecimal(oddsBlock?.moneyline?.draw?.open?.odds);
        const mlDrawClose = parseAmericanDecimal(oddsBlock?.moneyline?.draw?.close?.odds);
        const mlAwayOpen = parseAmericanDecimal(oddsBlock?.moneyline?.away?.open?.odds);
        const mlAwayClose = parseAmericanDecimal(oddsBlock?.moneyline?.away?.close?.odds);

        const overOpen = parseAmericanDecimal(oddsBlock?.total?.over?.open?.odds);
        const overClose = parseAmericanDecimal(oddsBlock?.total?.over?.close?.odds);
        const underOpen = parseAmericanDecimal(oddsBlock?.total?.under?.open?.odds);
        const underClose = parseAmericanDecimal(oddsBlock?.total?.under?.close?.odds);
        const totalLine =
          oddsBlock?.total?.over?.close?.line ??
          oddsBlock?.overUnder ??
          oddsBlock?.total?.over?.open?.line ??
          null;

        const spreadHomeOpen = parseAmericanDecimal(oddsBlock?.pointSpread?.home?.open?.odds);
        const spreadHomeClose = parseAmericanDecimal(oddsBlock?.pointSpread?.home?.close?.odds);
        const spreadAwayOpen = parseAmericanDecimal(oddsBlock?.pointSpread?.away?.open?.odds);
        const spreadAwayClose = parseAmericanDecimal(oddsBlock?.pointSpread?.away?.close?.odds);
        const spreadHomeLine = oddsBlock?.pointSpread?.home?.close?.line ?? null;
        const spreadAwayLine = oddsBlock?.pointSpread?.away?.close?.line ?? null;

        const candidates: Array<{
          marketType: "1X2" | "Total" | "Asian Handicap";
          steamedSide: string;
          openOdds: number;
          currentOdds: number;
          dropPct: number;
          lineLabel?: string;
        }> = [];

        const pushCandidate = (
          marketType: "1X2" | "Total" | "Asian Handicap",
          steamedSide: string,
          openOdd: number | null,
          currOdd: number | null,
          lineLabel?: string,
        ) => {
          if (!openOdd || !currOdd) return;
          const drop = computeDropPct(openOdd, currOdd);
          if (drop >= 4.0) {
            candidates.push({ marketType, steamedSide, openOdds: openOdd, currentOdds: currOdd, dropPct: drop, lineLabel });
          }
        };

        pushCandidate("1X2", `Home Win (${homeTeam})`, mlHomeOpen, mlHomeClose);
        pushCandidate("1X2", "Draw (X)", mlDrawOpen, mlDrawClose);
        pushCandidate("1X2", `Away Win (${awayTeam})`, mlAwayOpen, mlAwayClose);
        if (totalLine) {
          const cleanLine = String(totalLine).replace(/^[ou]/i, "");
          pushCandidate("Total", `Over ${cleanLine} Goals`, overOpen, overClose, cleanLine);
          pushCandidate("Total", `Under ${cleanLine} Goals`, underOpen, underClose, cleanLine);
        }
        if (spreadHomeLine) {
          pushCandidate("Asian Handicap", `${homeTeam} ${spreadHomeLine} AH`, spreadHomeOpen, spreadHomeClose, String(spreadHomeLine));
        }
        if (spreadAwayLine) {
          pushCandidate("Asian Handicap", `${awayTeam} ${spreadAwayLine} AH`, spreadAwayOpen, spreadAwayClose, String(spreadAwayLine));
        }

        if (candidates.length === 0) continue;
        candidates.sort((a, b) => b.dropPct - a.dropPct);
        const top = candidates[0];

        moves.push({
          matchId: eventId,
          homeTeam,
          awayTeam,
          league,
          kickoffIso,
          kickoffTime,
          status: matchStatus,
          marketType: top.marketType,
          steamedSide: top.steamedSide,
          openOdds: top.openOdds,
          currentOdds: top.currentOdds,
          dropPct: top.dropPct,
          odds1: mlHomeClose,
          oddsX: mlDrawClose,
          odds2: mlAwayClose,
          lineLabel: top.lineLabel,
        });
      }
    }),
  );

  return moves;
}

function buildPredictionForDrop(params: {
  homeTeam: string;
  awayTeam: string;
  marketType: DroppingMarketType;
  steamedSide: string;
  openOdds: number | null;
  currentOdds: number | null;
  dropPct: number;
  odds1: number | null;
  oddsX: number | null;
  odds2: number | null;
  bookmakerPct: number | null;
  pinnacleConfirmed: boolean;
  lateSteam: boolean;
  espnMatch: DailyMatch | null;
}): {
  predictedPick: string;
  alternativePick: string;
  predictionCategory: DroppingOddsPick["predictionCategory"];
  confidencePct: number;
  steamScore: number;
  impliedOpenPct: number | null;
  impliedCurrentPct: number | null;
  impliedShiftPct: number | null;
  reasoning: string;
  riskWarning: string | null;
  topHtFtCode: HtFtSpecialCode | null;
  topHtFtProb: number | null;
  topHtFtFairOdds: number | null;
  topHtFtReason: string | null;
  htFtAngles: HtFtSteamAngle[];
} {
  const {
    homeTeam,
    awayTeam,
    marketType,
    steamedSide,
    openOdds,
    currentOdds,
    dropPct,
    odds1,
    oddsX,
    odds2,
    bookmakerPct,
    pinnacleConfirmed,
    lateSteam,
    espnMatch,
  } = params;

  const impliedOpenPct = impliedProbPct(openOdds);
  const impliedCurrentPct = impliedProbPct(currentOdds);
  const impliedShiftPct =
    impliedOpenPct !== null && impliedCurrentPct !== null
      ? Math.round((impliedCurrentPct - impliedOpenPct) * 10) / 10
      : null;

  const isLongshotTrap = currentOdds !== null && currentOdds >= 5.5;
  const favHome = odds1 !== null && odds1 <= 1.35;
  const favAway = odds2 !== null && odds2 <= 1.35;

  let predictedPick = steamedSide;
  let alternativePick = steamedSide;
  let predictionCategory: DroppingOddsPick["predictionCategory"] = "Value Steam";
  let riskWarning: string | null = null;
  const reasons: string[] = [];

  if (marketType === "Pinnacle Steam" && currentOdds === null) {
    predictionCategory = "Pinnacle Steam";
    if (espnMatch) {
      predictedPick = espnMatch.model.bestPick.selection;
      alternativePick =
        espnMatch.model.alternativeAngles[0]?.selection ??
        espnMatch.model.focusedMarkets.winAndOver.selection;
      reasons.push(
        `Pinnacle flagged sharp steam${lateSteam ? " within 2h of kickoff" : ""}, aligning with ACE xG model (${espnMatch.model.lambdaHome.toFixed(2)} vs ${espnMatch.model.lambdaAway.toFixed(2)}).`,
      );
    } else {
      predictedPick = `Monitor Pinnacle Steam (${homeTeam} vs ${awayTeam})`;
      alternativePick = "Wait for line confirmation";
      reasons.push(
        "Flagged by Odds-Tracker Pinnacle steam scanner prior to kickoff; exact side price is unexposed publicly unless paired with live market feed.",
      );
      riskWarning = "Unpriced steam alert — confirm local bookmaker line before staking.";
    }
    const baseConf = espnMatch ? Math.min(79, Math.max(54, Math.round(espnMatch.model.bestPick.modelProb))) : lateSteam ? 61 : 54;
    const htFtBundle = computeHtFtAngles({
      homeTeam,
      awayTeam,
      marketType,
      steamedSide,
      dropPct,
      odds1,
      oddsX,
      odds2,
      pinnacleConfirmed,
      espnMatch,
    });
    return {
      predictedPick,
      alternativePick,
      predictionCategory,
      confidencePct: baseConf,
      steamScore: lateSteam ? 72 : 58,
      impliedOpenPct: null,
      impliedCurrentPct: null,
      impliedShiftPct: null,
      reasoning: reasons.join(" "),
      riskWarning,
      ...htFtBundle,
    };
  }

  if (marketType === "1X2") {
    if (isLongshotTrap && (favHome || favAway)) {
      const heavyFavSide = favHome ? `${homeTeam} Win` : `${awayTeam} Win`;
      const dogSide = steamedSide.includes(homeTeam)
        ? `${homeTeam} +2.5 AH`
        : steamedSide.includes(awayTeam)
          ? `${awayTeam} +2.5 AH`
          : "Double Chance";
      predictedPick = `${dogSide} (Handicap Cover)`;
      alternativePick = `${heavyFavSide} (-1.5 AH Fade Caution)`;
      predictionCategory = "Longshot Alert";
      reasons.push(
        `Heavy market drop (${dropPct.toFixed(0)}%: ${openOdds?.toFixed(2)} → ${currentOdds?.toFixed(2)}) hit the massive underdog while ${heavyFavSide} remains near ${Math.min(odds1 ?? 99, odds2 ?? 99).toFixed(2)}.`,
      );
      reasons.push(
        "Books are trimming blowout exposure or reacting to rotation news — safer angle is backing the underdog on an Asian Handicap cushion rather than outright upset.",
      );
      riskWarning = `High variance: raw outright price (${currentOdds?.toFixed(2)}) carries only ${impliedCurrentPct?.toFixed(1)}% implied chance.`;
    } else if (currentOdds !== null && currentOdds <= 1.85) {
      predictionCategory = "Sharp Favorite";
      if (steamedSide.startsWith("Home")) {
        predictedPick = `${homeTeam} Win`;
        alternativePick = `${homeTeam} -0.75 AH`;
      } else if (steamedSide.startsWith("Away")) {
        predictedPick = `${awayTeam} Win`;
        alternativePick = `${awayTeam} -0.75 AH`;
      } else {
        predictedPick = steamedSide;
        alternativePick = "Under 2.5 Goals";
      }
      reasons.push(
        `Strong favorite compression (${dropPct.toFixed(1)}%: ${openOdds?.toFixed(2)} → ${currentOdds.toFixed(2)}), pushing implied win probability up +${impliedShiftPct?.toFixed(1) ?? "0.0"}%.`,
      );
    } else if (currentOdds !== null && currentOdds <= 4.0) {
      predictionCategory = "Value Steam";
      if (steamedSide.startsWith("Draw")) {
        predictedPick = "Draw (X)";
        alternativePick = "Under 2.5 Goals";
      } else if (steamedSide.startsWith("Home")) {
        predictedPick = currentOdds >= 2.35 ? `${homeTeam} Draw No Bet` : `${homeTeam} Win`;
        alternativePick = `${homeTeam} or Draw (1X)`;
      } else {
        predictedPick = currentOdds >= 2.35 ? `${awayTeam} Draw No Bet` : `${awayTeam} Win`;
        alternativePick = `${awayTeam} or Draw (X2)`;
      }
      reasons.push(
        `Notable sharp money drove ${steamedSide} from ${openOdds?.toFixed(2)} down to ${currentOdds.toFixed(2)} (-${dropPct.toFixed(1)}%).`,
      );
      if (currentOdds >= 2.35) {
        reasons.push("Using Draw No Bet protects stake against stalemate while riding the steam direction.");
      }
    } else {
      predictionCategory = "Longshot Alert";
      predictedPick = steamedSide.startsWith("Home")
        ? `${homeTeam} or Draw (1X)`
        : steamedSide.startsWith("Away")
          ? `${awayTeam} or Draw (X2)`
          : steamedSide;
      alternativePick = steamedSide;
      reasons.push(
        `Sharp dog cut from ${openOdds?.toFixed(2)} to ${currentOdds?.toFixed(2)} (-${dropPct.toFixed(1)}%); Double Chance captures the value shift safely.`,
      );
      riskWarning = "Longer-priced dog move — smaller stake recommended.";
    }
  } else {
    predictionCategory = "Total / Line Move";
    predictedPick = steamedSide;
    alternativePick = espnMatch ? espnMatch.model.bestPick.selection : steamedSide;
    reasons.push(
      `Market line steamed ${dropPct.toFixed(1)}% (${openOdds?.toFixed(2)} → ${currentOdds?.toFixed(2)}), boosting implied probability by +${impliedShiftPct?.toFixed(1) ?? "0.0"}%.`,
    );
  }

  if (bookmakerPct !== null) {
    reasons.push(`Broad market sync across ${bookmakerPct}% of tracked books.`);
  }
  if (pinnacleConfirmed) {
    reasons.push("Cross-confirmed by Pinnacle hot-match steam alert.");
  }
  if (espnMatch) {
    reasons.push(
      `ACE xG model projects ${espnMatch.model.lambdaHome.toFixed(2)} vs ${espnMatch.model.lambdaAway.toFixed(2)} (primary call: ${espnMatch.model.bestPick.selection}).`,
    );
  }

  // Compute realistic confidencePct + steamScore
  const fairImplied = impliedCurrentPct ?? 50;
  let confidence = isLongshotTrap
    ? Math.min(62, Math.max(44, Math.round(48 + Math.min(12, dropPct * 0.25))))
    : Math.round(fairImplied * 0.68 + 18);

  if (bookmakerPct !== null) {
    if (bookmakerPct >= 90) confidence += 6;
    else if (bookmakerPct < 60) confidence -= 5;
  }
  if (pinnacleConfirmed) confidence += 6;
  if (lateSteam) confidence += 3;
  if (impliedShiftPct !== null && impliedShiftPct >= 8) confidence += 4;

  // Cross-check ESPN model alignment
  if (espnMatch && !isLongshotTrap) {
    const mlPickAligns =
      (steamedSide.startsWith("Home") && espnMatch.model.probHome > espnMatch.model.probAway) ||
      (steamedSide.startsWith("Away") && espnMatch.model.probAway > espnMatch.model.probHome) ||
      (steamedSide.startsWith("Over") && espnMatch.model.probOver25 >= 52) ||
      (steamedSide.startsWith("Under") && espnMatch.model.probOver25 <= 48);
    if (mlPickAligns) confidence += 4;
    else confidence -= 3;
  }

  confidence = Math.max(38, Math.min(86, confidence));

  let steamScore = Math.round(
    Math.min(40, dropPct * 1.15) +
      Math.min(25, (impliedShiftPct ?? 0) * 1.4) +
      (bookmakerPct !== null ? (bookmakerPct / 100) * 20 : 12) +
      (pinnacleConfirmed ? 12 : 0) +
      (lateSteam ? 6 : 0) -
      (isLongshotTrap ? 22 : 0),
  );
  steamScore = Math.max(25, Math.min(98, steamScore));

  const htFtBundle = computeHtFtAngles({
    homeTeam,
    awayTeam,
    marketType,
    steamedSide,
    dropPct,
    odds1,
    oddsX,
    odds2,
    pinnacleConfirmed,
    espnMatch,
  });

  return {
    predictedPick,
    alternativePick,
    predictionCategory,
    confidencePct: confidence,
    steamScore,
    impliedOpenPct,
    impliedCurrentPct,
    impliedShiftPct,
    reasoning: reasons.join(" "),
    riskWarning,
    ...htFtBundle,
  };
}

function poissonPmf(k: number, lambda: number): number {
  const safeLam = Math.max(0.05, lambda);
  let fact = 1;
  for (let i = 2; i <= k; i++) fact *= i;
  return (Math.exp(-safeLam) * Math.pow(safeLam, k)) / fact;
}

function computeHtFtAngles(params: {
  homeTeam: string;
  awayTeam: string;
  marketType: DroppingMarketType;
  steamedSide: string;
  dropPct: number;
  odds1: number | null;
  oddsX: number | null;
  odds2: number | null;
  pinnacleConfirmed: boolean;
  espnMatch: DailyMatch | null;
}): {
  topHtFtCode: HtFtSpecialCode | null;
  topHtFtProb: number | null;
  topHtFtFairOdds: number | null;
  topHtFtReason: string | null;
  htFtAngles: HtFtSteamAngle[];
} {
  const {
    homeTeam,
    awayTeam,
    steamedSide,
    dropPct,
    odds1,
    oddsX,
    odds2,
    pinnacleConfirmed,
    espnMatch,
  } = params;

  // Derive realistic full-time lambdas from ESPN model or normalized 1X2 odds
  let lamH = espnMatch ? espnMatch.model.lambdaHome : 0;
  let lamA = espnMatch ? espnMatch.model.lambdaAway : 0;

  if (!espnMatch) {
    if (odds1 && oddsX && odds2 && odds1 > 1.01 && oddsX > 1.01 && odds2 > 1.01) {
      const r1 = 1 / odds1;
      const rX = 1 / oddsX;
      const r2 = 1 / odds2;
      const sum = r1 + rX + r2;
      const pH = r1 / sum;
      const pD = rX / sum;
      const pA = r2 / sum;
      // Higher draw share -> lower total goals (~2.1 to 2.95)
      const estTotal = Math.max(1.95, Math.min(3.25, 3.35 - pD * 3.8));
      const hShare = Math.max(0.12, Math.min(0.88, pH + pD * 0.5));
      lamH = estTotal * hShare;
      lamA = estTotal * (1 - hShare);
    } else {
      return {
        topHtFtCode: null,
        topHtFtProb: null,
        topHtFtFairOdds: null,
        topHtFtReason: null,
        htFtAngles: [],
      };
    }
  }

  // Split into 1H (44%) and 2H (56%) with dropping-odds steam directional shift
  const lowerSteam = steamedSide.toLowerCase();
  const homeSteamed = lowerSteam.includes("home") || lowerSteam.includes(homeTeam.toLowerCase());
  const awaySteamed = lowerSteam.includes("away") || lowerSteam.includes(awayTeam.toLowerCase());
  const drawSteamed = lowerSteam.includes("draw");
  const underSteamed = lowerSteam.includes("under");
  const overSteamed = lowerSteam.includes("over");

  let lamH1 = lamH * 0.44;
  let lamA1 = lamA * 0.44;
  let lamH2 = lamH * 0.56;
  let lamA2 = lamA * 0.56;

  const steamBoost = Math.min(0.18, dropPct * 0.0045);
  if (homeSteamed) {
    lamH2 *= 1 + steamBoost;
    lamA1 *= 1 + steamBoost * 0.25;
  } else if (awaySteamed) {
    lamA2 *= 1 + steamBoost;
    lamH1 *= 1 + steamBoost * 0.25;
  } else if (drawSteamed || underSteamed) {
    lamH1 *= 0.88;
    lamA1 *= 0.88;
    lamH2 *= 0.92;
    lamA2 *= 0.92;
  } else if (overSteamed) {
    lamH1 *= 1.08;
    lamA1 *= 1.08;
    lamH2 *= 1.12;
    lamA2 *= 1.12;
  }

  // Joint Poisson 1H x 2H distribution
  let p1_2 = 0; // Home HT / Away FT
  let p2_1 = 0; // Away HT / Home FT
  let p1_X = 0; // Home HT / Draw FT
  let p2_X = 0; // Away HT / Draw FT
  let pX_X = 0; // Draw HT / Draw FT

  const pmfH1 = [0, 1, 2, 3, 4].map((k) => poissonPmf(k, lamH1));
  const pmfA1 = [0, 1, 2, 3, 4].map((k) => poissonPmf(k, lamA1));
  const pmfH2 = [0, 1, 2, 3, 4].map((k) => poissonPmf(k, lamH2));
  const pmfA2 = [0, 1, 2, 3, 4].map((k) => poissonPmf(k, lamA2));

  for (let h1 = 0; h1 <= 4; h1++) {
    for (let a1 = 0; a1 <= 4; a1++) {
      const pFirst = pmfH1[h1]! * pmfA1[a1]!;
      for (let h2 = 0; h2 <= 4; h2++) {
        for (let a2 = 0; a2 <= 4; a2++) {
          const pJoint = pFirst * pmfH2[h2]! * pmfA2[a2]!;
          const hFt = h1 + h2;
          const aFt = a1 + a2;
          if (h1 > a1 && hFt < aFt) p1_2 += pJoint;
          else if (a1 > h1 && hFt > aFt) p2_1 += pJoint;
          else if (h1 > a1 && hFt === aFt) p1_X += pJoint;
          else if (a1 > h1 && hFt === aFt) p2_X += pJoint;
          else if (h1 === a1 && hFt === aFt) pX_X += pJoint;
        }
      }
    }
  }

  const pct = (p: number) => Math.max(0.8, Math.min(45, Math.round(p * 1000) / 10));
  const oddFromPct = (pr: number) => Math.round((100 / Math.max(0.8, pr)) * 10) / 10;

  const prob12 = pct(p1_2);
  const prob21 = pct(p2_1);
  const prob1X = pct(p1_X);
  const prob2X = pct(p2_X);
  const probXX = pct(pX_X);

  const isTightMatch = Math.abs(lamH - lamA) <= 0.45;
  const highDrop = dropPct >= 15;

  const buildAngle = (
    code: HtFtSpecialCode,
    label: string,
    sportySelection: string,
    probPct: number,
    fitBonus: number,
    reason: string,
  ): HtFtSteamAngle => {
    const fitScore = Math.round(probPct * 2.2 + fitBonus + (pinnacleConfirmed ? 6 : 0));
    const steamFit: HtFtSteamAngle["steamFit"] =
      fitScore >= 42 ? "Strong Fit" : fitScore >= 24 ? "Value Watch" : "Longshot";
    return {
      code,
      label,
      sportySelection,
      probPct,
      fairOdds: oddFromPct(probPct),
      fitScore,
      steamFit,
      reason,
    };
  };

  const angles: HtFtSteamAngle[] = [
    buildAngle(
      "X/X",
      "Draw HT / Draw FT",
      "HT/FT: Draw/Draw",
      probXX,
      (drawSteamed ? 26 : 0) + (underSteamed ? 14 : 0) + (isTightMatch ? 12 : 0),
      drawSteamed || underSteamed
        ? "Draw/Under steam points directly to cagey halves ending all square."
        : "Balanced xG profile favors a level opening half and shared points at FT.",
    ),
    buildAngle(
      "1/X",
      `${homeTeam} HT / Draw FT`,
      "HT/FT: Home/Draw",
      prob1X,
      (drawSteamed ? 16 : 0) + (awaySteamed && isTightMatch ? 14 : 0) + (lamH > lamA ? 6 : 0),
      "Home side carries early threat while draw/away market pressure flags a second-half equalizer.",
    ),
    buildAngle(
      "2/X",
      `${awayTeam} HT / Draw FT`,
      "HT/FT: Away/Draw",
      prob2X,
      (drawSteamed ? 16 : 0) + (homeSteamed && isTightMatch ? 14 : 0) + (lamA > lamH ? 6 : 0),
      "Visitors can nick a 1H lead before late home/draw compression pulls it back level.",
    ),
    buildAngle(
      "2/1",
      `${awayTeam} HT / ${homeTeam} FT`,
      "HT/FT: Away/Home",
      prob21,
      (homeSteamed && highDrop ? 26 : homeSteamed ? 14 : 0) + (overSteamed ? 8 : 0),
      homeSteamed
        ? `Strong ${homeTeam} steam (-${dropPct.toFixed(0)}%) supports a second-half home comeback if visitors start fast.`
        : "Turnaround comeback angle when home quality asserts itself after the break.",
    ),
    buildAngle(
      "1/2",
      `${homeTeam} HT / ${awayTeam} FT`,
      "HT/FT: Home/Away",
      prob12,
      (awaySteamed && highDrop ? 26 : awaySteamed ? 14 : 0) + (overSteamed ? 8 : 0),
      awaySteamed
        ? `Sharp ${awayTeam} drop (-${dropPct.toFixed(0)}%) backs away 2H dominance overcoming an early home lead.`
        : "Turnaround comeback angle targeting an away second-half surge.",
    ),
  ];

  angles.sort((a, b) => b.fitScore - a.fitScore);
  const top = angles[0]!;

  return {
    topHtFtCode: top.code,
    topHtFtProb: top.probPct,
    topHtFtFairOdds: top.fairOdds,
    topHtFtReason: top.reason,
    htFtAngles: angles,
  };
}

export async function fetchDroppingOddsData(
  forceRefresh = false,
): Promise<DroppingOddsResponse> {
  const now = Date.now();
  if (!forceRefresh && cachedPayload && now - cachedPayload.fetchedAt < CACHE_TTL_MS) {
    return cachedPayload.data;
  }

  if (!forceRefresh && inflightFetch) {
    return inflightFetch;
  }

  const run = async (): Promise<DroppingOddsResponse> => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const tomorrowDate = new Date();
    tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
    const tomorrowStr = tomorrowDate.toISOString().slice(0, 10);

    const [beRes, otHtmlRes, otCsvRes, espnSteamMoves, todaySlateRes] = await Promise.all([
      fetchTextWithTimeout("https://www.betexplorer.com/dropping-odds/", 12_000),
      fetchTextWithTimeout("https://www.odds-tracker.com/", 12_000),
      fetchTextWithTimeout("https://www.odds-tracker.com/hot-matches.csv", 12_000),
      fetchEspnSteamMoves([todayStr, tomorrowStr]),
      fetchDailyMatches(todayStr, false).catch(() => ({ matches: [] as DailyMatch[] })),
    ]);

    const beDrops = beRes.ok ? parseBetExplorerFootballDrops(beRes.text) : [];
    const otUpcoming = otHtmlRes.ok ? parseOddsTrackerUpcoming(otHtmlRes.text) : [];
    const pinnacleHistory = parseOddsTrackerCsvHistory(otCsvRes.ok ? otCsvRes.text : "");
    const espnSlate = todaySlateRes.matches ?? [];

    const picks: DroppingOddsPick[] = [];
    const matchedOtIds = new Set<string>();
    const matchedEspnKeys = new Set<string>();

    // 1. Primary priced drops from BetExplorer (enriched with Odds-Tracker & ESPN)
    for (const be of beDrops) {
      const otMatch = otUpcoming.find(
        (ot) =>
          teamSimilarity(be.homeTeam, ot.homeTeam) >= 0.5 &&
          teamSimilarity(be.awayTeam, ot.awayTeam) >= 0.5,
      );
      if (otMatch) matchedOtIds.add(otMatch.id);

      const espnMatch = findMatchingDailyMatch(be.homeTeam, be.awayTeam, espnSlate);
      const espnSteam = espnSteamMoves.find(
        (em) =>
          teamSimilarity(be.homeTeam, em.homeTeam) >= 0.5 &&
          teamSimilarity(be.awayTeam, em.awayTeam) >= 0.5,
      );
      if (espnSteam) matchedEspnKeys.add(`${espnSteam.matchId}`);

      const steamedSide =
        be.droppedOutcome === "1"
          ? `Home Win (${be.homeTeam})`
          : be.droppedOutcome === "X"
            ? "Draw (X)"
            : `Away Win (${be.awayTeam})`;

      const sources = ["BetExplorer"];
      if (otMatch) sources.push("Odds-Tracker (Pinnacle)");
      if (espnSteam || espnMatch) sources.push("ESPN Market Steam");

      const pred = buildPredictionForDrop({
        homeTeam: be.homeTeam,
        awayTeam: be.awayTeam,
        marketType: "1X2",
        steamedSide,
        openOdds: be.openOdds,
        currentOdds: be.currentOdds,
        dropPct: be.dropPct,
        odds1: be.odds1,
        oddsX: be.oddsX,
        odds2: be.odds2,
        bookmakerPct: be.bookmakerPct,
        pinnacleConfirmed: Boolean(otMatch),
        lateSteam: otMatch?.lateSteam ?? false,
        espnMatch,
      });

      picks.push({
        id: be.id,
        fixture: `${be.homeTeam} vs ${be.awayTeam}`,
        homeTeam: be.homeTeam,
        awayTeam: be.awayTeam,
        league: be.league,
        kickoffTime: otMatch?.kickoffTime ?? be.kickoffTime,
        kickoffIso: otMatch?.kickoffIso ?? be.kickoffIso,
        status: "upcoming",
        signalType: "priced-drop",
        marketType: "1X2",
        steamedSide,
        predictedPick: pred.predictedPick,
        alternativePick: pred.alternativePick,
        predictionCategory: pred.predictionCategory,
        openOdds: be.openOdds,
        currentOdds: be.currentOdds,
        dropPct: be.dropPct,
        impliedOpenPct: pred.impliedOpenPct,
        impliedCurrentPct: pred.impliedCurrentPct,
        impliedShiftPct: pred.impliedShiftPct,
        odds1: be.odds1,
        oddsX: be.oddsX,
        odds2: be.odds2,
        bookmakerPct: be.bookmakerPct,
        bookmakerRatio: be.bookmakerRatio,
        bestBookmaker: be.bestBookmaker,
        bestOdd: be.bestOdd,
        confidencePct: pred.confidencePct,
        steamScore: pred.steamScore,
        pinnacleConfirmed: Boolean(otMatch),
        lateSteam: otMatch?.lateSteam ?? false,
        flaggedNote: otMatch?.flaggedNote ?? null,
        sources,
        sourceUrl: be.matchUrl,
        espnMatched: Boolean(espnMatch),
        espnModelProb: espnMatch ? Math.round(espnMatch.model.bestPick.modelProb * 10) / 10 : null,
        espnXgSummary: espnMatch
          ? `${espnMatch.model.lambdaHome.toFixed(2)} - ${espnMatch.model.lambdaAway.toFixed(2)} xG`
          : null,
        reasoning: pred.reasoning,
        riskWarning: pred.riskWarning,
        topHtFtCode: pred.topHtFtCode,
        topHtFtProb: pred.topHtFtProb,
        topHtFtFairOdds: pred.topHtFtFairOdds,
        topHtFtReason: pred.topHtFtReason,
        htFtAngles: pred.htFtAngles,
      });
    }

    // 2. Live ESPN Open-to-Close Market Drops (major leagues 1X2, Total, Asian Handicap)
    for (const em of espnSteamMoves) {
      if (matchedEspnKeys.has(em.matchId)) continue;

      const otMatch = otUpcoming.find(
        (ot) =>
          teamSimilarity(em.homeTeam, ot.homeTeam) >= 0.5 &&
          teamSimilarity(em.awayTeam, ot.awayTeam) >= 0.5,
      );
      if (otMatch) matchedOtIds.add(otMatch.id);

      const espnMatch = findMatchingDailyMatch(em.homeTeam, em.awayTeam, espnSlate);
      const sources = ["ESPN Market Steam"];
      if (otMatch) sources.push("Odds-Tracker (Pinnacle)");

      const pred = buildPredictionForDrop({
        homeTeam: em.homeTeam,
        awayTeam: em.awayTeam,
        marketType: em.marketType,
        steamedSide: em.steamedSide,
        openOdds: em.openOdds,
        currentOdds: em.currentOdds,
        dropPct: em.dropPct,
        odds1: em.odds1,
        oddsX: em.oddsX,
        odds2: em.odds2,
        bookmakerPct: null,
        pinnacleConfirmed: Boolean(otMatch),
        lateSteam: otMatch?.lateSteam ?? false,
        espnMatch,
      });

      picks.push({
        id: `espn-${em.matchId}`,
        fixture: `${em.homeTeam} vs ${em.awayTeam}`,
        homeTeam: em.homeTeam,
        awayTeam: em.awayTeam,
        league: em.league,
        kickoffTime: em.kickoffTime,
        kickoffIso: em.kickoffIso,
        status: em.status,
        signalType: "priced-drop",
        marketType: em.marketType,
        steamedSide: em.steamedSide,
        predictedPick: pred.predictedPick,
        alternativePick: pred.alternativePick,
        predictionCategory: pred.predictionCategory,
        openOdds: em.openOdds,
        currentOdds: em.currentOdds,
        dropPct: em.dropPct,
        impliedOpenPct: pred.impliedOpenPct,
        impliedCurrentPct: pred.impliedCurrentPct,
        impliedShiftPct: pred.impliedShiftPct,
        odds1: em.odds1,
        oddsX: em.oddsX,
        odds2: em.odds2,
        bookmakerPct: null,
        bookmakerRatio: null,
        bestBookmaker: "ESPN Market",
        bestOdd: em.currentOdds,
        confidencePct: pred.confidencePct,
        steamScore: pred.steamScore,
        pinnacleConfirmed: Boolean(otMatch),
        lateSteam: otMatch?.lateSteam ?? false,
        flaggedNote: otMatch?.flaggedNote ?? null,
        sources,
        sourceUrl: null,
        espnMatched: Boolean(espnMatch),
        espnModelProb: espnMatch ? Math.round(espnMatch.model.bestPick.modelProb * 10) / 10 : null,
        espnXgSummary: espnMatch
          ? `${espnMatch.model.lambdaHome.toFixed(2)} - ${espnMatch.model.lambdaAway.toFixed(2)} xG`
          : null,
        reasoning: pred.reasoning,
        riskWarning: pred.riskWarning,
        topHtFtCode: pred.topHtFtCode,
        topHtFtProb: pred.topHtFtProb,
        topHtFtFairOdds: pred.topHtFtFairOdds,
        topHtFtReason: pred.topHtFtReason,
        htFtAngles: pred.htFtAngles,
      });
    }

    // 3. Remaining Odds-Tracker Pinnacle Steam Alerts (not yet in BetExplorer/ESPN)
    for (const ot of otUpcoming.slice(0, 45)) {
      if (matchedOtIds.has(ot.id)) continue;
      const espnMatch = findMatchingDailyMatch(ot.homeTeam, ot.awayTeam, espnSlate);
      const pred = buildPredictionForDrop({
        homeTeam: ot.homeTeam,
        awayTeam: ot.awayTeam,
        marketType: "Pinnacle Steam",
        steamedSide: "Pinnacle Sharp Alert",
        openOdds: null,
        currentOdds: null,
        dropPct: 0,
        odds1: espnMatch?.odds?.homeDecimal ?? null,
        oddsX: espnMatch?.odds?.drawDecimal ?? null,
        odds2: espnMatch?.odds?.awayDecimal ?? null,
        bookmakerPct: null,
        pinnacleConfirmed: true,
        lateSteam: ot.lateSteam,
        espnMatch,
      });

      const espnPickOdd = espnMatch
        ? (espnMatch.model.bestPick.marketOdds ?? espnMatch.model.bestPick.fairOdds)
        : null;

      picks.push({
        id: ot.id,
        fixture: `${ot.homeTeam} vs ${ot.awayTeam}`,
        homeTeam: ot.homeTeam,
        awayTeam: ot.awayTeam,
        league: ot.league,
        kickoffTime: ot.kickoffTime,
        kickoffIso: ot.kickoffIso,
        status: "upcoming",
        signalType: "steam-alert",
        marketType: "Pinnacle Steam",
        steamedSide: espnMatch ? espnMatch.model.bestPick.selection : "Pinnacle Sharp Alert",
        predictedPick: pred.predictedPick,
        alternativePick: pred.alternativePick,
        predictionCategory: pred.predictionCategory,
        openOdds: null,
        currentOdds: espnPickOdd,
        dropPct: 0,
        impliedOpenPct: null,
        impliedCurrentPct: null,
        impliedShiftPct: null,
        odds1: espnMatch?.odds?.homeDecimal ?? null,
        oddsX: espnMatch?.odds?.drawDecimal ?? null,
        odds2: espnMatch?.odds?.awayDecimal ?? null,
        bookmakerPct: null,
        bookmakerRatio: null,
        bestBookmaker: "Pinnacle (Odds-Tracker)",
        bestOdd: espnPickOdd,
        confidencePct: pred.confidencePct,
        steamScore: pred.steamScore,
        pinnacleConfirmed: true,
        lateSteam: ot.lateSteam,
        flaggedNote: ot.flaggedNote,
        sources: espnMatch
          ? ["Odds-Tracker (Pinnacle)", "ESPN Model Cross-Check"]
          : ["Odds-Tracker (Pinnacle)"],
        sourceUrl: "https://www.odds-tracker.com/",
        espnMatched: Boolean(espnMatch),
        espnModelProb: espnMatch ? Math.round(espnMatch.model.bestPick.modelProb * 10) / 10 : null,
        espnXgSummary: espnMatch
          ? `${espnMatch.model.lambdaHome.toFixed(2)} - ${espnMatch.model.lambdaAway.toFixed(2)} xG`
          : null,
        reasoning: pred.reasoning,
        riskWarning: pred.riskWarning,
        topHtFtCode: pred.topHtFtCode,
        topHtFtProb: pred.topHtFtProb,
        topHtFtFairOdds: pred.topHtFtFairOdds,
        topHtFtReason: pred.topHtFtReason,
        htFtAngles: pred.htFtAngles,
      });
    }

    // Sort: priced drops first ranked by steamScore + confidencePct, then Pinnacle steam alerts
    picks.sort((a, b) => {
      if (a.signalType !== b.signalType) {
        return a.signalType === "priced-drop" ? -1 : 1;
      }
      if (b.steamScore !== a.steamScore) return b.steamScore - a.steamScore;
      return b.confidencePct - a.confidencePct;
    });

    const pricedPicks = picks.filter((p) => p.signalType === "priced-drop");
    const highSteamCount = pricedPicks.filter((p) => p.dropPct >= 15).length;
    const pinnacleAlertsCount = picks.filter((p) => p.pinnacleConfirmed).length;
    const multiSourceCount = picks.filter((p) => p.sources.length >= 2).length;
    const avgDropPct =
      pricedPicks.length > 0
        ? Math.round(
            (pricedPicks.reduce((sum, p) => sum + p.dropPct, 0) / pricedPicks.length) * 10,
          ) / 10
        : 0;

    const sourcesStatus: SourceHealthInfo[] = [
      {
        id: "betexplorer",
        name: "BetExplorer",
        url: "https://www.betexplorer.com/dropping-odds/",
        status: beRes.ok ? "live" : "blocked",
        itemCount: beDrops.length,
        note: beRes.ok
          ? `${beDrops.length} football 1X2 drops with open→current & B's agreement`
          : `HTTP ${beRes.status || "timeout"}`,
      },
      {
        id: "odds-tracker",
        name: "Odds-Tracker (Pinnacle)",
        url: "https://www.odds-tracker.com/",
        status: otHtmlRes.ok ? "live" : "blocked",
        itemCount: otUpcoming.length,
        note: otHtmlRes.ok
          ? `${otUpcoming.length} upcoming Pinnacle steam alerts + ${pinnacleHistory.totalGraded} graded CSV results`
          : `HTTP ${otHtmlRes.status || "timeout"}`,
      },
      {
        id: "espn-steam",
        name: "ESPN Open/Close Steam",
        url: "https://www.espn.com/soccer/scoreboard",
        status: "live",
        itemCount: espnSteamMoves.length,
        note: `${espnSteamMoves.length} major-league 1X2, Total & Spread line moves (≥4% drop)`,
      },
      {
        id: "oddshub",
        name: "OddsHub",
        url: "https://oddshub.io/",
        status: "partial",
        itemCount: 0,
        note: "Public bookmaker directory only; live dropping feed requires odds-api.io key",
      },
      {
        id: "oddalerts",
        name: "OddAlerts",
        url: "https://oddalerts.com/",
        status: "partial",
        itemCount: 0,
        note: "Dropping-odds scanner requires member login (HTTP 403 on public endpoint)",
      },
      {
        id: "oddsnotifier",
        name: "OddsNotifier",
        url: "https://oddsnotifier.io/",
        status: "partial",
        itemCount: 0,
        note: "Real-time alert dashboard requires subscriber account",
      },
      {
        id: "steamwatch",
        name: "SteamWatch",
        url: "https://www.steamwatch.com/",
        status: "blocked",
        itemCount: 0,
        note: "Cloudflare challenge (HTTP 403 from server)",
      },
      {
        id: "oddschecker",
        name: "OddsChecker",
        url: "https://www.oddschecker.com/",
        status: "blocked",
        itemCount: 0,
        note: "Cloudflare challenge (HTTP 403 from server)",
      },
      {
        id: "oddspedia",
        name: "Oddspedia",
        url: "https://oddspedia.com/",
        status: "blocked",
        itemCount: 0,
        note: "Cloudflare challenge (HTTP 403 from server)",
      },
      {
        id: "totalcorner",
        name: "TotalCorner",
        url: "https://www.totalcorner.com/",
        status: "blocked",
        itemCount: 0,
        note: "Cloudflare challenge (HTTP 403 from server)",
      },
      {
        id: "oddsportal",
        name: "OddsPortal",
        url: "https://www.oddsportal.com/",
        status: "geo-blocked",
        itemCount: 0,
        note: "Region availability block from server IP",
      },
    ];

    const payload: DroppingOddsResponse = {
      generatedAt: new Date().toISOString(),
      cachedAt: new Date().toISOString(),
      summary: {
        totalSignals: picks.length,
        pricedDrops: pricedPicks.length,
        highSteamCount,
        pinnacleAlertsCount,
        multiSourceCount,
        avgDropPct,
        verifiedWinRatePct: pinnacleHistory.winRatePct,
        verifiedTotalGraded: pinnacleHistory.totalGraded,
      },
      picks,
      pinnacleHistory,
      sourcesStatus,
    };

    cachedPayload = { fetchedAt: Date.now(), data: payload };
    return payload;
  };

  inflightFetch = run().finally(() => {
    inflightFetch = null;
  });

  return inflightFetch;
}
