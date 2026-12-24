import {
  americanToDecimal,
  buildPrecisionModel,
  parseFormIndex,
  parseRecordMetrics,
  type DailyMatch,
  type MarketOdds,
  type MatchCalibrationInput,
  type MatchFormResult,
  type MatchNewsItem,
  type MatchSummaryDetails,
  type PlayerLeader,
  type StandingsRow,
  type TeamSide,
} from "./prediction-engine.ts";
import {
  getYesterdayCalibration,
  toMatchCalibrationInput,
  type YesterdayCalibrationSummary,
} from "./calibration-engine.ts";

interface CachedSlate {
  fetchedAt: number;
  matches: DailyMatch[];
  yesterdayCalibration: YesterdayCalibrationSummary | null;
}

interface CachedSummary {
  fetchedAt: number;
  summary: MatchSummaryDetails;
}

const SLATE_TTL_MS = 90_000;
const SUMMARY_TTL_MS = 180_000;

const slateCache = new Map<string, CachedSlate>();
const summaryCache = new Map<string, CachedSummary>();
const matchByIdCache = new Map<string, DailyMatch>();
const matchCalibrationCache = new Map<string, MatchCalibrationInput>();

const ELITE_LEAGUES = new Set([
  "english premier league",
  "laliga",
  "bundesliga",
  "serie a",
  "ligue 1",
  "uefa champions league",
  "uefa europa league",
  "uefa conference league",
]);

const CONTINENTAL_LEAGUES = new Set([
  "eredivisie",
  "liga portugal",
  "efl championship",
  "turkish super lig",
  "scottish premiership",
  "belgian pro league",
  "mls",
  "copa libertadores",
  "copa sudamericana",
  "brazilian serie a",
  "liga mx",
]);

function classifyLeagueTier(leagueName: string): DailyMatch["leagueTier"] {
  const lower = leagueName.toLowerCase();
  if (ELITE_LEAGUES.has(lower) || lower.includes("champions league") || lower.includes("premier league")) {
    return "elite";
  }
  if (
    CONTINENTAL_LEAGUES.has(lower) ||
    lower.includes("europa") ||
    lower.includes("fa cup") ||
    lower.includes("laliga 2") ||
    lower.includes("2. bundesliga") ||
    lower.includes("serie b")
  ) {
    return "continental";
  }
  if (
    lower.includes("liga") ||
    lower.includes("super") ||
    lower.includes("primera") ||
    lower.includes("j1")
  ) {
    return "domestic";
  }
  return "global";
}

function parseOdds(rawOdds: any): MarketOdds | null {
  if (!rawOdds) return null;

  const homeRaw =
    rawOdds?.moneyline?.home?.close?.odds ??
    rawOdds?.moneyline?.home?.open?.odds ??
    rawOdds?.homeTeamOdds?.moneyLine;
  const drawRaw =
    rawOdds?.moneyline?.draw?.close?.odds ??
    rawOdds?.moneyline?.draw?.open?.odds ??
    rawOdds?.drawOdds?.moneyLine;
  const awayRaw =
    rawOdds?.moneyline?.away?.close?.odds ??
    rawOdds?.moneyline?.away?.open?.odds ??
    rawOdds?.awayTeamOdds?.moneyLine;

  const homeDecimal = americanToDecimal(homeRaw);
  const drawDecimal = americanToDecimal(drawRaw);
  const awayDecimal = americanToDecimal(awayRaw);

  let impliedHomePct: number | null = null;
  let impliedDrawPct: number | null = null;
  let impliedAwayPct: number | null = null;

  if (homeDecimal && drawDecimal && awayDecimal) {
    const rawH = 1 / homeDecimal;
    const rawD = 1 / drawDecimal;
    const rawA = 1 / awayDecimal;
    const sum = rawH + rawD + rawA;
    impliedHomePct = Math.round((rawH / sum) * 1000) / 10;
    impliedDrawPct = Math.round((rawD / sum) * 1000) / 10;
    impliedAwayPct = Math.round((rawA / sum) * 1000) / 10;
  }

  const overLineRaw =
    rawOdds?.total?.over?.close?.line ?? rawOdds?.total?.over?.open?.line ?? rawOdds?.overUnder;
  const overLineNum = overLineRaw
    ? parseFloat(String(overLineRaw).replace(/[^0-9.]/g, ""))
    : null;
  const overDecimal = americanToDecimal(
    rawOdds?.total?.over?.close?.odds ?? rawOdds?.total?.over?.open?.odds ?? rawOdds?.overOdds,
  );
  const underDecimal = americanToDecimal(
    rawOdds?.total?.under?.close?.odds ?? rawOdds?.total?.under?.open?.odds ?? rawOdds?.underOdds,
  );

  let impliedOverPct: number | null = null;
  if (overDecimal && underDecimal) {
    const rawO = 1 / overDecimal;
    const rawU = 1 / underDecimal;
    impliedOverPct = Math.round((rawO / (rawO + rawU)) * 1000) / 10;
  }

  const spreadLineRaw =
    rawOdds?.pointSpread?.home?.close?.line ?? rawOdds?.pointSpread?.home?.open?.line;
  const spreadLine =
    spreadLineRaw !== undefined && spreadLineRaw !== null
      ? parseFloat(String(spreadLineRaw))
      : null;

  return {
    provider: rawOdds?.provider?.name ?? "Market Consensus",
    homeDecimal,
    drawDecimal,
    awayDecimal,
    overLine: Number.isFinite(overLineNum) ? overLineNum : null,
    overDecimal,
    underDecimal,
    spreadLine: Number.isFinite(spreadLine) ? spreadLine : null,
    spreadHomeDecimal: americanToDecimal(
      rawOdds?.pointSpread?.home?.close?.odds ?? rawOdds?.pointSpread?.home?.open?.odds,
    ),
    spreadAwayDecimal: americanToDecimal(
      rawOdds?.pointSpread?.away?.close?.odds ?? rawOdds?.pointSpread?.away?.open?.odds,
    ),
    impliedHomePct,
    impliedDrawPct,
    impliedAwayPct,
    impliedOverPct,
    details: String(rawOdds?.details ?? ""),
  };
}

function buildTeamSide(competitor: any): TeamSide {
  const recordSummary = competitor?.records?.[0]?.summary ?? "";
  const formStr = String(competitor?.form ?? "");
  const { ppg } = parseRecordMetrics(recordSummary);
  const formIndex = parseFormIndex(formStr);

  return {
    id: String(competitor?.team?.id ?? ""),
    name: String(competitor?.team?.displayName ?? competitor?.team?.name ?? "TBD"),
    shortName: String(
      competitor?.team?.shortDisplayName ?? competitor?.team?.displayName ?? "TBD",
    ),
    abbr: String(competitor?.team?.abbreviation ?? "---"),
    logo: String(competitor?.team?.logo ?? ""),
    color: String(competitor?.team?.color ?? "1e293b"),
    score: String(competitor?.score ?? "0"),
    form: formStr,
    record: recordSummary,
    ppg,
    formIndex,
  };
}

function formatLeagueName(event: any, comp: any): string {
  const note = comp?.altGameNote;
  if (note && typeof note === "string") return note;
  const slug = String(event?.season?.slug ?? "");
  if (!slug) return "International Football";
  return slug
    .replace(/^\d{4}(-\d{2})?-/, "")
    .split("-")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

function computeGoalContextFromSummary(
  homeLastFiveEvents: any[],
  awayLastFiveEvents: any[],
  homeTeamId: string,
  awayTeamId: string,
  standings: StandingsRow[],
): {
  homeAvgScored: number | null;
  homeAvgConceded: number | null;
  awayAvgScored: number | null;
  awayAvgConceded: number | null;
  homeGdPerGame: number | null;
  awayGdPerGame: number | null;
} {
  const calcAvg = (events: any[], teamId: string) => {
    let scored = 0;
    let conceded = 0;
    let count = 0;
    for (const ev of events.slice(0, 5)) {
      const hScore = Number(ev?.homeTeamScore);
      const aScore = Number(ev?.awayTeamScore);
      if (!Number.isFinite(hScore) || !Number.isFinite(aScore)) continue;
      const isHome = String(ev?.homeTeamId) === teamId || ev?.atVs === "vs";
      scored += isHome ? hScore : aScore;
      conceded += isHome ? aScore : hScore;
      count += 1;
    }
    if (count === 0) return { avgScored: null, avgConceded: null };
    return {
      avgScored: Math.round((scored / count) * 100) / 100,
      avgConceded: Math.round((conceded / count) * 100) / 100,
    };
  };

  const homeAvgs = calcAvg(homeLastFiveEvents, homeTeamId);
  const awayAvgs = calcAvg(awayLastFiveEvents, awayTeamId);
  const homeRow = standings.find((r) => r.teamId === homeTeamId);
  const awayRow = standings.find((r) => r.teamId === awayTeamId);

  return {
    homeAvgScored: homeAvgs.avgScored,
    homeAvgConceded: homeAvgs.avgConceded,
    awayAvgScored: awayAvgs.avgScored,
    awayAvgConceded: awayAvgs.avgConceded,
    homeGdPerGame:
      homeRow && homeRow.played > 0
        ? Math.round((homeRow.goalDiff / homeRow.played) * 100) / 100
        : null,
    awayGdPerGame:
      awayRow && awayRow.played > 0
        ? Math.round((awayRow.goalDiff / awayRow.played) * 100) / 100
        : null,
  };
}

export async function fetchDailyMatches(
  dateStr: string,
  forceRefresh = false,
): Promise<{
  matches: DailyMatch[];
  cachedAt: number;
  yesterdayCalibration: YesterdayCalibrationSummary | null;
}> {
  const cached = slateCache.get(dateStr);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < SLATE_TTL_MS) {
    return {
      matches: cached.matches,
      cachedAt: cached.fetchedAt,
      yesterdayCalibration: cached.yesterdayCalibration,
    };
  }

  const yyyymmdd = dateStr.replace(/-/g, "");
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${yyyymmdd}&limit=300`;

  const [response, calibrationBundle] = await Promise.all([
    fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
    }),
    getYesterdayCalibration(dateStr, forceRefresh),
  ]);

  if (!response.ok) {
    throw new Error(`Fixture feed responded with HTTP ${response.status}`);
  }

  const payload = (await response.json()) as { events?: any[] };
  const rawEvents = Array.isArray(payload.events) ? payload.events : [];

  const matches: DailyMatch[] = [];
  const seenIds = new Set<string>();

  for (const event of rawEvents) {
    const id = String(event?.id ?? "");
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const comp = event?.competitions?.[0];
    if (!comp || !Array.isArray(comp.competitors) || comp.competitors.length < 2) {
      continue;
    }

    const homeComp =
      comp.competitors.find((c: any) => c.homeAway === "home") ?? comp.competitors[0];
    const awayComp =
      comp.competitors.find((c: any) => c.homeAway === "away") ?? comp.competitors[1];

    const home = buildTeamSide(homeComp);
    const away = buildTeamSide(awayComp);
    const odds = parseOdds(comp.odds?.[0]);

    const leagueName = formatLeagueName(event, comp);
    const leagueTier = classifyLeagueTier(leagueName);
    const rawState = comp?.status?.type?.state;
    const statusState: DailyMatch["statusState"] =
      rawState === "in" ? "in" : rawState === "post" ? "post" : "pre";

    const matchCalibration = toMatchCalibrationInput(
      calibrationBundle,
      leagueTier,
      leagueName,
      home.id,
      away.id,
      odds,
      home.ppg,
      away.ppg,
    );
    if (matchCalibration) {
      matchCalibrationCache.set(id, matchCalibration);
    }

    const model = buildPrecisionModel(
      home.formIndex,
      away.formIndex,
      home.ppg,
      away.ppg,
      odds,
      null,
      matchCalibration,
    );

    matches.push({
      id,
      date: String(event?.date ?? comp?.date ?? ""),
      statusState,
      statusDetail: String(
        comp?.status?.type?.shortDetail ?? comp?.status?.type?.description ?? "Scheduled",
      ),
      displayClock: String(comp?.status?.displayClock ?? ""),
      leagueName,
      leagueSlug: String(event?.season?.slug ?? ""),
      leagueTier,
      venue: String(comp?.venue?.fullName ?? ""),
      city: String(comp?.venue?.address?.city ?? ""),
      home,
      away,
      odds,
      model,
    });
  }

  // Sort: live matches first, then elite leagues, then chronological kickoff
  const tierRank = { elite: 0, continental: 1, domestic: 2, global: 3 };
  matches.sort((a, b) => {
    if (a.statusState === "in" && b.statusState !== "in") return -1;
    if (b.statusState === "in" && a.statusState !== "in") return 1;
    const tierDiff = tierRank[a.leagueTier] - tierRank[b.leagueTier];
    if (tierDiff !== 0) return tierDiff;
    return new Date(a.date).getTime() - new Date(b.date).getTime();
  });

  // Cache individual fixtures for summary-level goal calibration
  for (const m of matches) {
    matchByIdCache.set(m.id, m);
  }

  // Enrich top 16 featured fixtures in parallel with exact 5-match goals-scored/conceded stats for sharper Correct Score
  const featured = matches.slice(0, 16);
  await Promise.allSettled(
    featured.map(async (m) => {
      try {
        const enriched = await fetchMatchSummary(
          m.id,
          m.home.id,
          m.away.id,
          m,
          matchCalibrationCache.get(m.id) ?? null,
        );
        if (enriched.calibratedModel) {
          m.model = enriched.calibratedModel;
          matchByIdCache.set(m.id, m);
        }
      } catch {
        /* keep base model if individual summary request times out */
      }
    }),
  );

  const yesterdayCalibration = calibrationBundle?.summary ?? null;
  const now = Date.now();
  slateCache.set(dateStr, { fetchedAt: now, matches, yesterdayCalibration });
  return { matches, cachedAt: now, yesterdayCalibration };
}

export async function fetchMatchSummary(
  eventId: string,
  homeTeamId: string,
  awayTeamId: string,
  baseMatch?: DailyMatch,
  calibrationInput?: MatchCalibrationInput | null,
): Promise<MatchSummaryDetails> {
  const effectiveMatch = baseMatch ?? matchByIdCache.get(eventId);
  const cached = summaryCache.get(eventId);
  if (cached && Date.now() - cached.fetchedAt < SUMMARY_TTL_MS && (!effectiveMatch || cached.summary.calibratedModel)) {
    return cached.summary;
  }

  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${encodeURIComponent(eventId)}`;
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });

  if (!response.ok) {
    throw new Error(`Match summary feed responded with HTTP ${response.status}`);
  }

  const data = (await response.json()) as any;

  const mapLastFive = (teamBlock: any): MatchFormResult[] => {
    const events = Array.isArray(teamBlock?.events) ? teamBlock.events : [];
    return events.slice(0, 5).map((ev: any) => ({
      date: String(ev?.gameDate ?? ""),
      opponent: String(ev?.opponent?.displayName ?? ev?.opponent?.abbreviation ?? "Opponent"),
      atVs: String(ev?.atVs ?? "vs"),
      score: String(ev?.score ?? "-"),
      result: String(ev?.gameResult ?? "-"),
    }));
  };

  const lastFiveArray = Array.isArray(data?.lastFiveGames) ? data.lastFiveGames : [];
  const homeBlock =
    lastFiveArray.find((t: any) => String(t?.team?.id) === homeTeamId) ?? lastFiveArray[0];
  const awayBlock =
    lastFiveArray.find((t: any) => String(t?.team?.id) === awayTeamId) ?? lastFiveArray[1];

  const homeLastFiveEvents = Array.isArray(homeBlock?.events) ? homeBlock.events : [];
  const awayLastFiveEvents = Array.isArray(awayBlock?.events) ? awayBlock.events : [];

  const homeLastFive = homeBlock ? mapLastFive(homeBlock) : [];
  const awayLastFive = awayBlock ? mapLastFive(awayBlock) : [];

  // Extract league table rows
  const entries =
    data?.standings?.groups?.[0]?.standings?.entries ?? [];
  const allRows: StandingsRow[] = entries.map((entry: any, idx: number) => {
    const stats = Array.isArray(entry?.stats) ? entry.stats : [];
    const getStat = (name: string) => {
      const found = stats.find((s: any) => s?.name === name || s?.abbreviation === name);
      return Number(found?.value ?? 0);
    };
    const teamId = String(entry?.team?.id ?? "");
    return {
      rank: Number(getStat("rank") || idx + 1),
      teamId,
      teamName: String(entry?.team?.displayName ?? entry?.team?.shortDisplayName ?? "Club"),
      played: getStat("gamesPlayed"),
      wins: getStat("wins"),
      draws: getStat("ties"),
      losses: getStat("losses"),
      goalDiff: getStat("pointDifferential"),
      points: getStat("points"),
      isFocusTeam: teamId === homeTeamId || teamId === awayTeamId,
    };
  });

  const goalContext = computeGoalContextFromSummary(
    homeLastFiveEvents,
    awayLastFiveEvents,
    homeTeamId,
    awayTeamId,
    allRows,
  );

  // Keep top 4 plus rows around focus teams for compact high-signal table display
  const standings = allRows.filter((row, idx) => {
    if (row.isFocusTeam || idx < 3) return true;
    const nearFocus = allRows.some(
      (f) => f.isFocusTeam && Math.abs(f.rank - row.rank) <= 1,
    );
    return nearFocus;
  });

  // Extract team leaders
  const leaders: PlayerLeader[] = [];
  if (Array.isArray(data?.leaders)) {
    for (const teamLeaderGroup of data.leaders) {
      const teamName = String(teamLeaderGroup?.team?.shortDisplayName ?? "");
      const cats = Array.isArray(teamLeaderGroup?.leaders) ? teamLeaderGroup.leaders : [];
      for (const cat of cats.slice(0, 2)) {
        const top = cat?.leaders?.[0];
        if (top?.athlete?.displayName) {
          leaders.push({
            teamName,
            category: String(cat?.displayName ?? cat?.name ?? "Leader"),
            playerName: String(top.athlete.displayName),
            value: String(top.displayValue ?? top.value ?? ""),
          });
        }
      }
    }
  }

  // Extract news headlines
  const rawNews = Array.isArray(data?.news?.articles) ? data.news.articles : [];
  const news: MatchNewsItem[] = rawNews.slice(0, 4).map((art: any) => ({
    headline: String(art?.headline ?? ""),
    description: String(art?.description ?? ""),
    published: String(art?.published ?? ""),
    link: String(art?.links?.web?.href ?? ""),
  }));

  // Extract odds movement
  const rawOdds = data?.odds?.[0];
  const oddsMovement = rawOdds
    ? {
        homeOpen: rawOdds?.moneyline?.home?.open?.odds ?? null,
        homeClose: rawOdds?.moneyline?.home?.close?.odds ?? null,
        drawOpen: rawOdds?.moneyline?.draw?.open?.odds ?? null,
        drawClose: rawOdds?.moneyline?.draw?.close?.odds ?? null,
        awayOpen: rawOdds?.moneyline?.away?.open?.odds ?? null,
        awayClose: rawOdds?.moneyline?.away?.close?.odds ?? null,
        totalLine: rawOdds?.total?.over?.close?.line ?? rawOdds?.total?.over?.open?.line ?? null,
        overOpen: rawOdds?.total?.over?.open?.odds ?? null,
        overClose: rawOdds?.total?.over?.close?.odds ?? null,
        spreadLine: rawOdds?.pointSpread?.home?.close?.line ?? null,
      }
    : null;

  let calibratedModel: MatchSummaryDetails["calibratedModel"] = undefined;
  if (effectiveMatch) {
    const activeCal = calibrationInput ?? matchCalibrationCache.get(eventId) ?? null;
    calibratedModel = buildPrecisionModel(
      effectiveMatch.home.formIndex,
      effectiveMatch.away.formIndex,
      effectiveMatch.home.ppg,
      effectiveMatch.away.ppg,
      effectiveMatch.odds,
      goalContext,
      activeCal,
    );
  }

  const summary: MatchSummaryDetails = {
    eventId,
    homeLastFive,
    awayLastFive,
    standings,
    leaders,
    news,
    oddsMovement,
    ...(calibratedModel ? { calibratedModel } : {}),
  };

  summaryCache.set(eventId, { fetchedAt: Date.now(), summary });
  return summary;
}
