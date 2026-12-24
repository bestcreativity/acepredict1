import {
  americanToDecimal,
  buildPrecisionModel,
  parseFormIndex,
  parseRecordMetrics,
  type CategoryMarketStats,
  type DailyMatch,
  type FocusedCategory,
  type MarketOdds,
  type MatchCalibrationInput,
  type OddsBracketBias,
  type OddsBracketKey,
  type TeamYesterdaySignal,
  type TierCalibrationBias,
  type YesterdayLossLessons,
} from "./prediction-engine.ts";

export interface YesterdayMatchProof {
  id: string;
  fixture: string;
  leagueName: string;
  leagueTier: DailyMatch["leagueTier"];
  predictedPick: string;
  predictedCategory: FocusedCategory;
  predictedScore: string;
  actualScore: string;
  htScore: string | null;
  hit: boolean;
  projectedTotal: number;
  actualTotal: number;
}

export interface YesterdayCalibrationSummary {
  yesterdayDate: string;
  twoDaysAgoDate: string;
  settledMatches: number;
  yesterdayOnlyMatches: number;
  bestPickEvaluated: number;
  bestPickHits: number;
  bestPickHitRatePct: number;
  simulatedYesterdayRoiPct: number;
  avgProjectedGoals: number;
  avgActualGoals: number;
  goalDriftPct: number;
  homeMarginDrift: number;
  htGoalSharePct: number;
  bttsActualPct: number;
  bttsExpectedPct: number;
  categoryStats: Record<FocusedCategory, CategoryMarketStats>;
  tierBiases: Record<DailyMatch["leagueTier"], TierCalibrationBias>;
  bracketBiases: Record<OddsBracketKey, OddsBracketBias>;
  lossLessons?: YesterdayLossLessons | null;
  recentProof: YesterdayMatchProof[];
}

export interface YesterdayCalibrationBundle {
  summary: YesterdayCalibrationSummary;
  htGoalShare: number;
  bttsGoalLift: number;
  leagueGoalScales: Map<string, number>;
  teamSignals: Map<string, TeamYesterdaySignal>;
}

const CALIBRATION_TTL_MS = 15 * 60_000;
const calibrationCache = new Map<
  string,
  { fetchedAt: number; bundle: YesterdayCalibrationBundle }
>();

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function classifyTier(leagueName: string): DailyMatch["leagueTier"] {
  const lower = leagueName.toLowerCase();
  if (
    lower.includes("premier league") ||
    lower === "laliga" ||
    lower === "bundesliga" ||
    lower === "serie a" ||
    lower === "ligue 1" ||
    lower.includes("champions league") ||
    lower.includes("europa league")
  ) {
    return "elite";
  }
  if (
    lower.includes("eredivisie") ||
    lower.includes("championship") ||
    lower.includes("liga portugal") ||
    lower.includes("turkish") ||
    lower.includes("scottish") ||
    lower.includes("belgian") ||
    lower.includes("mls") ||
    lower.includes("libertadores")
  ) {
    return "continental";
  }
  if (lower.includes("liga") || lower.includes("super") || lower.includes("primera")) {
    return "domestic";
  }
  return "global";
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

function parseYesterdayOdds(rawOdds: any): MarketOdds | null {
  if (!rawOdds) return null;
  const homeDecimal = americanToDecimal(
    rawOdds?.moneyline?.home?.close?.odds ??
      rawOdds?.moneyline?.home?.open?.odds ??
      rawOdds?.homeTeamOdds?.moneyLine,
  );
  const drawDecimal = americanToDecimal(
    rawOdds?.moneyline?.draw?.close?.odds ??
      rawOdds?.moneyline?.draw?.open?.odds ??
      rawOdds?.drawOdds?.moneyLine,
  );
  const awayDecimal = americanToDecimal(
    rawOdds?.moneyline?.away?.close?.odds ??
      rawOdds?.moneyline?.away?.open?.odds ??
      rawOdds?.awayTeamOdds?.moneyLine,
  );

  let impliedHomePct: number | null = null;
  let impliedDrawPct: number | null = null;
  let impliedAwayPct: number | null = null;
  if (homeDecimal && drawDecimal && awayDecimal) {
    const rawH = 1 / homeDecimal;
    const rawD = 1 / drawDecimal;
    const rawA = 1 / awayDecimal;
    const sum = rawH + rawD + rawA;
    impliedHomePct = round1((rawH / sum) * 100);
    impliedDrawPct = round1((rawD / sum) * 100);
    impliedAwayPct = round1((rawA / sum) * 100);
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
    impliedOverPct = round1((rawO / (rawO + rawU)) * 100);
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

function classifyOddsBracket(odds: MarketOdds | null, homePpg: number, awayPpg: number): OddsBracketKey {
  if (odds?.homeDecimal && odds?.awayDecimal) {
    const minFav = Math.min(odds.homeDecimal, odds.awayDecimal);
    if (minFav <= 1.68) return "strongFav";
    if (minFav <= 2.3) return "moderateFav";
    return "tightMatch";
  }
  const ppgDiff = Math.abs(homePpg - awayPpg);
  if (ppgDiff >= 0.7) return "strongFav";
  if (ppgDiff >= 0.3) return "moderateFav";
  return "tightMatch";
}

function bracketLabel(key: OddsBracketKey): string {
  if (key === "strongFav") return "Strong Favorite (<1.68)";
  if (key === "moderateFav") return "Moderate Favorite (1.68-2.30)";
  return "Tight Matchup (2.30+)";
}

function extractHalfTimeGoals(
  comp: any,
  homeTeamId: string,
  awayTeamId: string,
  ftHome: number,
  ftAway: number,
): { htHome: number; htAway: number } | null {
  if (ftHome === 0 && ftAway === 0) {
    return { htHome: 0, htAway: 0 };
  }
  const details = Array.isArray(comp?.details) ? comp.details : null;
  if (!details) return null;

  const scoringPlays = details.filter(
    (d: any) => d?.scoringPlay === true && d?.shootout !== true,
  );
  if (scoringPlays.length === 0 && ftHome + ftAway > 0) {
    return null;
  }

  let htHome = 0;
  let htAway = 0;
  for (const ev of scoringPlays) {
    const disp = String(ev?.clock?.displayValue ?? "").trim();
    const sec = Number(ev?.clock?.value ?? 9999);
    const isFirstHalf =
      disp.startsWith("45'") ||
      disp.startsWith("45+") ||
      (Number.isFinite(sec) && sec <= 2700 && !disp.startsWith("46"));
    if (!isFirstHalf) continue;

    const scorerTeamId = String(ev?.team?.id ?? "");
    const scoreVal = Number(ev?.scoreValue ?? 1) || 1;
    if (scorerTeamId === homeTeamId) htHome += scoreVal;
    else if (scorerTeamId === awayTeamId) htAway += scoreVal;
  }

  return {
    htHome: Math.min(htHome, ftHome),
    htAway: Math.min(htAway, ftAway),
  };
}

function gradeFocusedSelection(
  selection: string,
  ftHome: number,
  ftAway: number,
  htScore: { htHome: number; htAway: number } | null,
): boolean | null {
  const s = selection.trim().toLowerCase();
  const total = ftHome + ftAway;
  const ftOutcome = ftHome > ftAway ? "home" : ftAway > ftHome ? "away" : "draw";

  if (s === "home win & gg") return ftOutcome === "home" && ftAway >= 1;
  if (s === "away win & gg") return ftOutcome === "away" && ftHome >= 1;
  if (s === "home win & over 1.5") return ftOutcome === "home" && total >= 2;
  if (s === "home win & over 2.5") return ftOutcome === "home" && total >= 3;
  if (s === "away win & over 1.5") return ftOutcome === "away" && total >= 2;
  if (s === "away win & over 2.5") return ftOutcome === "away" && total >= 3;

  if (s.startsWith("correct score ")) {
    const target = s.replace("correct score ", "").trim();
    return target === `${ftHome}-${ftAway}`;
  }

  if (s.startsWith("ht/ft:")) {
    const parts = s.replace("ht/ft:", "").split("/").map((p) => p.trim());
    if (parts.length !== 2) return null;
    if (!htScore) {
      return ftOutcome === parts[1] ? null : false;
    }
    const htOutcome =
      htScore.htHome > htScore.htAway
        ? "home"
        : htScore.htAway > htScore.htHome
          ? "away"
          : "draw";
    return htOutcome === parts[0] && ftOutcome === parts[1];
  }

  return null;
}

async function fetchDayEvents(isoDate: string): Promise<any[]> {
  const yyyymmdd = isoDate.replace(/-/g, "");
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${yyyymmdd}&limit=300`;
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(9_000),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as { events?: any[] };
    return Array.isArray(payload.events) ? payload.events : [];
  } catch {
    return [];
  }
}

export async function getYesterdayCalibration(
  targetDateStr: string,
  forceRefresh = false,
): Promise<YesterdayCalibrationBundle | null> {
  const yesterdayDate = shiftIsoDate(targetDateStr, -1);
  const twoDaysAgoDate = shiftIsoDate(targetDateStr, -2);
  const cached = calibrationCache.get(yesterdayDate);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < CALIBRATION_TTL_MS) {
    return cached.bundle;
  }

  const [yesterdayEvents, twoDaysAgoEvents] = await Promise.all([
    fetchDayEvents(yesterdayDate),
    fetchDayEvents(twoDaysAgoDate),
  ]);

  if (yesterdayEvents.length === 0 && twoDaysAgoEvents.length === 0) {
    return cached?.bundle ?? null;
  }

  const tierAcc: Record<
    DailyMatch["leagueTier"],
    {
      wSum: number;
      rawCount: number;
      expTotalSum: number;
      actTotalSum: number;
      expMarginSum: number;
      actMarginSum: number;
      expDrawSum: number;
      actDrawSum: number;
    }
  > = {
    elite: { wSum: 0, rawCount: 0, expTotalSum: 0, actTotalSum: 0, expMarginSum: 0, actMarginSum: 0, expDrawSum: 0, actDrawSum: 0 },
    continental: { wSum: 0, rawCount: 0, expTotalSum: 0, actTotalSum: 0, expMarginSum: 0, actMarginSum: 0, expDrawSum: 0, actDrawSum: 0 },
    domestic: { wSum: 0, rawCount: 0, expTotalSum: 0, actTotalSum: 0, expMarginSum: 0, actMarginSum: 0, expDrawSum: 0, actDrawSum: 0 },
    global: { wSum: 0, rawCount: 0, expTotalSum: 0, actTotalSum: 0, expMarginSum: 0, actMarginSum: 0, expDrawSum: 0, actDrawSum: 0 },
  };

  const bracketAcc: Record<
    OddsBracketKey,
    { wSum: number; rawCount: number; expTotalSum: number; actTotalSum: number; expFavMarginSum: number; actFavMarginSum: number }
  > = {
    strongFav: { wSum: 0, rawCount: 0, expTotalSum: 0, actTotalSum: 0, expFavMarginSum: 0, actFavMarginSum: 0 },
    moderateFav: { wSum: 0, rawCount: 0, expTotalSum: 0, actTotalSum: 0, expFavMarginSum: 0, actFavMarginSum: 0 },
    tightMatch: { wSum: 0, rawCount: 0, expTotalSum: 0, actTotalSum: 0, expFavMarginSum: 0, actFavMarginSum: 0 },
  };

  const leagueAcc = new Map<string, { wSum: number; count: number; expSum: number; actSum: number }>();
  const teamSignals = new Map<string, TeamYesterdaySignal>();

  const catAcc: Record<
    FocusedCategory,
    { settled: number; wins: number; expProbSum: number; profitSum: number }
  > = {
    "Win & GG": { settled: 0, wins: 0, expProbSum: 0, profitSum: 0 },
    "Win & Over": { settled: 0, wins: 0, expProbSum: 0, profitSum: 0 },
    "HT/FT": { settled: 0, wins: 0, expProbSum: 0, profitSum: 0 },
    "Correct Score": { settled: 0, wins: 0, expProbSum: 0, profitSum: 0 },
  };

  let weightedTotalMatches = 0;
  let yesterdayOnlyMatches = 0;
  let globalExpTotalSum = 0;
  let globalActTotalSum = 0;
  let globalExpMarginSum = 0;
  let globalActMarginSum = 0;
  let bttsWeightedSum = 0;
  let bttsExpWeightedSum = 0;
  let htGoalsTotal = 0;
  let ftGoalsWithHt = 0;

  let bestPickEvaluated = 0;
  let bestPickHits = 0;
  let bestPickProfitSum = 0;

  let drawMisses = 0;
  let sideUpsets = 0;
  let goalLineMisses = 0;
  let yesterdayDraws = 0;
  let winOver15Wins = 0;
  let winOver25Wins = 0;
  let lowSepTotal = 0;
  let lowSepWins = 0;
  let highSepTotal = 0;
  let highSepWins = 0;

  interface YesterdayReplayItem {
    homeFormIdx: number;
    awayFormIdx: number;
    homePpg: number;
    awayPpg: number;
    odds: MarketOdds | null;
    tier: DailyMatch["leagueTier"];
    leagueName: string;
    homeId: string;
    awayId: string;
    actualH: number;
    actualA: number;
    htScore: { htHome: number; htAway: number } | null;
  }
  const yesterdayReplayQueue: YesterdayReplayItem[] = [];

  const yesterdayProofs: YesterdayMatchProof[] = [];
  const seenIds = new Set<string>();

  const ingestEvents = (events: any[], dayWeight: number, isYesterday: boolean) => {
    for (const event of events) {
      const id = String(event?.id ?? "");
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);

      const comp = event?.competitions?.[0];
      if (!comp || comp?.status?.type?.state !== "post") continue;
      if (!Array.isArray(comp.competitors) || comp.competitors.length < 2) continue;

      const homeComp =
        comp.competitors.find((c: any) => c.homeAway === "home") ?? comp.competitors[0];
      const awayComp =
        comp.competitors.find((c: any) => c.homeAway === "away") ?? comp.competitors[1];

      const actualH = Number(homeComp?.score);
      const actualA = Number(awayComp?.score);
      if (!Number.isFinite(actualH) || !Number.isFinite(actualA)) continue;

      const homeId = String(homeComp?.team?.id ?? "");
      const awayId = String(awayComp?.team?.id ?? "");
      const homeName = String(
        homeComp?.team?.shortDisplayName ?? homeComp?.team?.displayName ?? "Home",
      );
      const awayName = String(
        awayComp?.team?.shortDisplayName ?? awayComp?.team?.displayName ?? "Away",
      );

      const leagueName = formatLeagueName(event, comp);
      const tier = classifyTier(leagueName);
      const homePpg = parseRecordMetrics(String(homeComp?.records?.[0]?.summary ?? "")).ppg;
      const awayPpg = parseRecordMetrics(String(awayComp?.records?.[0]?.summary ?? "")).ppg;
      const homeFormIdx = parseFormIndex(String(homeComp?.form ?? ""));
      const awayFormIdx = parseFormIndex(String(awayComp?.form ?? ""));
      const odds = parseYesterdayOdds(comp.odds?.[0]);

      const baseline = buildPrecisionModel(
        homeFormIdx,
        awayFormIdx,
        homePpg,
        awayPpg,
        odds,
        null,
        null,
      );

      const actualTotal = actualH + actualA;
      const expectedTotal = baseline.expectedTotalGoals;
      const actualMargin = actualH - actualA;
      const expectedMargin = baseline.lambdaHome - baseline.lambdaAway;
      const isDraw = actualH === actualA ? 1 : 0;
      const isBtts = actualH >= 1 && actualA >= 1 ? 1 : 0;

      weightedTotalMatches += dayWeight;
      globalExpTotalSum += expectedTotal * dayWeight;
      globalActTotalSum += actualTotal * dayWeight;
      globalExpMarginSum += expectedMargin * dayWeight;
      globalActMarginSum += actualMargin * dayWeight;
      bttsWeightedSum += isBtts * dayWeight;
      bttsExpWeightedSum += (baseline.probBttsYes / 100) * dayWeight;

      const tAcc = tierAcc[tier];
      tAcc.wSum += dayWeight;
      tAcc.rawCount += 1;
      tAcc.expTotalSum += expectedTotal * dayWeight;
      tAcc.actTotalSum += actualTotal * dayWeight;
      tAcc.expMarginSum += expectedMargin * dayWeight;
      tAcc.actMarginSum += actualMargin * dayWeight;
      tAcc.expDrawSum += (baseline.probDraw / 100) * dayWeight;
      tAcc.actDrawSum += isDraw * dayWeight;

      const bracketKey = classifyOddsBracket(odds, homePpg, awayPpg);
      const bAcc = bracketAcc[bracketKey];
      // Track favorite-oriented margin (positive if projected favorite outperformed)
      const favIsHome = baseline.lambdaHome >= baseline.lambdaAway;
      const expFavMargin = Math.abs(expectedMargin);
      const actFavMargin = favIsHome ? actualMargin : -actualMargin;
      bAcc.wSum += dayWeight;
      bAcc.rawCount += 1;
      bAcc.expTotalSum += expectedTotal * dayWeight;
      bAcc.actTotalSum += actualTotal * dayWeight;
      bAcc.expFavMarginSum += expFavMargin * dayWeight;
      bAcc.actFavMarginSum += actFavMargin * dayWeight;

      const lgEntry = leagueAcc.get(leagueName) ?? { wSum: 0, count: 0, expSum: 0, actSum: 0 };
      lgEntry.wSum += dayWeight;
      lgEntry.count += 1;
      lgEntry.expSum += expectedTotal * dayWeight;
      lgEntry.actSum += actualTotal * dayWeight;
      leagueAcc.set(leagueName, lgEntry);

      const htScore = extractHalfTimeGoals(comp, homeId, awayId, actualH, actualA);
      if (htScore && actualTotal > 0) {
        htGoalsTotal += (htScore.htHome + htScore.htAway) * dayWeight;
        ftGoalsWithHt += actualTotal * dayWeight;
      }

      if (isYesterday) {
        yesterdayOnlyMatches += 1;

        if (homeId) {
          teamSignals.set(homeId, {
            teamId: homeId,
            teamName: homeName,
            playedYesterday: true,
            yesterdayScore: `${actualH}-${actualA}`,
            goalResidual: round2(actualH - baseline.lambdaHome),
            fatigueFactor: 0.94,
          });
        }
        if (awayId) {
          teamSignals.set(awayId, {
            teamId: awayId,
            teamName: awayName,
            playedYesterday: true,
            yesterdayScore: `${actualH}-${actualA}`,
            goalResidual: round2(actualA - baseline.lambdaAway),
            fatigueFactor: 0.94,
          });
        }

        const fmEntries: Array<[FocusedCategory, string, number, number]> = [
          [
            "Win & GG",
            baseline.focusedMarkets.winAndGg.selection,
            baseline.focusedMarkets.winAndGg.modelProb,
            baseline.focusedMarkets.winAndGg.minProfitableOdds,
          ],
          [
            "Win & Over",
            baseline.focusedMarkets.winAndOver.selection,
            baseline.focusedMarkets.winAndOver.modelProb,
            baseline.focusedMarkets.winAndOver.minProfitableOdds,
          ],
          [
            "HT/FT",
            baseline.focusedMarkets.htFt.selection,
            baseline.focusedMarkets.htFt.modelProb,
            baseline.focusedMarkets.htFt.minProfitableOdds,
          ],
          [
            "Correct Score",
            baseline.focusedMarkets.correctScore.selection,
            baseline.focusedMarkets.correctScore.modelProb,
            baseline.focusedMarkets.correctScore.minProfitableOdds,
          ],
        ];

        for (const [cat, sel, prob, minOdds] of fmEntries) {
          const won = gradeFocusedSelection(sel, actualH, actualA, htScore);
          if (won !== null) {
            catAcc[cat].settled += 1;
            catAcc[cat].expProbSum += prob;
            if (won) {
              catAcc[cat].wins += 1;
              catAcc[cat].profitSum += Math.max(0.1, minOdds - 1);
            } else {
              catAcc[cat].profitSum -= 1;
            }
          }
        }

        const bestPickWon = gradeFocusedSelection(
          baseline.bestPick.selection,
          actualH,
          actualA,
          htScore,
        );
        if (actualH === actualA) yesterdayDraws += 1;

        const favSide = baseline.lambdaHome >= baseline.lambdaAway ? "home" : "away";
        const ftSide = actualH > actualA ? "home" : actualA > actualH ? "away" : "draw";
        if (ftSide === favSide && actualTotal >= 2) winOver15Wins += 1;
        if (ftSide === favSide && actualTotal >= 3) winOver25Wins += 1;

        const sep = Math.abs(baseline.probHome - baseline.probAway);
        if (sep >= 20) {
          highSepTotal += 1;
          if (bestPickWon) highSepWins += 1;
        } else {
          lowSepTotal += 1;
          if (bestPickWon) lowSepWins += 1;
        }

        yesterdayReplayQueue.push({
          homeFormIdx,
          awayFormIdx,
          homePpg,
          awayPpg,
          odds,
          tier,
          leagueName,
          homeId,
          awayId,
          actualH,
          actualA,
          htScore,
        });

        if (bestPickWon !== null) {
          bestPickEvaluated += 1;
          if (bestPickWon) {
            bestPickHits += 1;
            bestPickProfitSum += Math.max(0.1, baseline.bestPick.minProfitableOdds - 1);
          } else {
            bestPickProfitSum -= 1;
            const selLower = baseline.bestPick.selection.toLowerCase();
            const pickedHome = selLower.includes("home");
            const pickedAway = selLower.includes("away");
            if (ftSide === "draw") {
              drawMisses += 1;
            } else if ((pickedHome && ftSide === "away") || (pickedAway && ftSide === "home")) {
              sideUpsets += 1;
            } else {
              goalLineMisses += 1;
            }
          }

          yesterdayProofs.push({
            id,
            fixture: `${homeName} vs ${awayName}`,
            leagueName,
            leagueTier: tier,
            predictedPick: baseline.bestPick.selection,
            predictedCategory: baseline.bestPick.category,
            predictedScore: baseline.topScorelines[0]?.score ?? "1-0",
            actualScore: `${actualH}-${actualA}`,
            htScore: htScore ? `${htScore.htHome}-${htScore.htAway}` : null,
            hit: bestPickWon,
            projectedTotal: expectedTotal,
            actualTotal,
          });
        }
      }
    }
  };

  // Yesterday gets primary 1.0 weight; D-2 gets 0.38 weight for multi-day noise smoothing
  ingestEvents(yesterdayEvents, 1.0, true);
  ingestEvents(twoDaysAgoEvents, 0.38, false);

  if (weightedTotalMatches < 4 || yesterdayOnlyMatches < 3) {
    return null;
  }

  const globalAvgExp = globalExpTotalSum / weightedTotalMatches;
  const globalAvgAct = globalActTotalSum / weightedTotalMatches;
  const globalAvgExpMargin = globalExpMarginSum / weightedTotalMatches;
  const globalAvgActMargin = globalActMarginSum / weightedTotalMatches;
  const bttsActualPct = round1((bttsWeightedSum / weightedTotalMatches) * 100);
  const bttsExpectedPct = round1((bttsExpWeightedSum / weightedTotalMatches) * 100);

  const rawHtShare =
    ftGoalsWithHt >= 15 ? htGoalsTotal / ftGoalsWithHt : 0.44;
  const htGoalShare = round3(clamp(rawHtShare * 0.7 + 0.44 * 0.3, 0.38, 0.52));

  // If actual BTTS significantly exceeded baseline, lift goal floor slightly
  const bttsDiffRatio = (bttsActualPct - bttsExpectedPct) / 100;
  const bttsGoalLift = round3(clamp(bttsDiffRatio * 0.45, 0, 0.14));

  const computeTierBias = (tier: DailyMatch["leagueTier"]): TierCalibrationBias => {
    const t = tierAcc[tier];
    const tierWeight = t.wSum / (t.wSum + 10);
    const tierAvgExp = t.wSum > 0 ? t.expTotalSum / t.wSum : globalAvgExp;
    const tierAvgAct = t.wSum > 0 ? t.actTotalSum / t.wSum : globalAvgAct;
    const blendedExp = tierAvgExp * tierWeight + globalAvgExp * (1 - tierWeight);
    const blendedAct = tierAvgAct * tierWeight + globalAvgAct * (1 - tierWeight);

    const sampleStrength = weightedTotalMatches / (weightedTotalMatches + 12);
    const goalScaleFactor = round3(
      clamp(
        1 + ((blendedAct - blendedExp) / Math.max(2.1, blendedExp)) * sampleStrength * 0.85,
        0.87,
        1.19,
      ),
    );

    const tierExpMargin = t.wSum > 0 ? t.expMarginSum / t.wSum : globalAvgExpMargin;
    const tierActMargin = t.wSum > 0 ? t.actMarginSum / t.wSum : globalAvgActMargin;
    const marginResidual =
      (tierActMargin - tierExpMargin) * tierWeight +
      (globalAvgActMargin - globalAvgExpMargin) * (1 - tierWeight);
    const homeMarginShift = round3(clamp(marginResidual * sampleStrength * 0.48, -0.18, 0.18));

    const tierExpDraw = t.wSum > 0 ? t.expDrawSum / t.wSum : 0.25;
    const tierActDraw = t.wSum > 0 ? t.actDrawSum / t.wSum : 0.25;
    const drawResidual = (tierActDraw - tierExpDraw) * tierWeight;
    const rhoShift = round3(clamp(-drawResidual * 0.16, -0.028, 0.028));

    return {
      settledCount: t.rawCount,
      goalScaleFactor,
      homeMarginShift,
      rhoShift,
    };
  };

  const tierBiases: Record<DailyMatch["leagueTier"], TierCalibrationBias> = {
    elite: computeTierBias("elite"),
    continental: computeTierBias("continental"),
    domestic: computeTierBias("domestic"),
    global: computeTierBias("global"),
  };

  const computeBracketBias = (key: OddsBracketKey): OddsBracketBias => {
    const b = bracketAcc[key];
    const shrink = b.wSum / (b.wSum + 10);
    const avgExp = b.wSum > 0 ? b.expTotalSum / b.wSum : globalAvgExp;
    const avgAct = b.wSum > 0 ? b.actTotalSum / b.wSum : globalAvgAct;
    const favGoalScale = round3(
      clamp(1 + ((avgAct - avgExp) / Math.max(2.2, avgExp)) * shrink * 0.25, 0.94, 1.07),
    );
    const avgExpMargin = b.wSum > 0 ? b.expFavMarginSum / b.wSum : 0;
    const avgActMargin = b.wSum > 0 ? b.actFavMarginSum / b.wSum : 0;
    const favMarginShift = round3(clamp((avgActMargin - avgExpMargin) * shrink * 0.28, -0.1, 0.1));

    return {
      bracket: key,
      label: bracketLabel(key),
      settledCount: b.rawCount,
      favGoalScale,
      favMarginShift,
    };
  };

  const bracketBiases: Record<OddsBracketKey, OddsBracketBias> = {
    strongFav: computeBracketBias("strongFav"),
    moderateFav: computeBracketBias("moderateFav"),
    tightMatch: computeBracketBias("tightMatch"),
  };

  const leagueGoalScales = new Map<string, number>();
  for (const [leagueName, acc] of leagueAcc.entries()) {
    if (acc.count >= 2 && acc.expSum > 0) {
      const shrink = acc.wSum / (acc.wSum + 5);
      const rawRatio = (acc.actSum - acc.expSum) / acc.expSum;
      const scale = round3(clamp(1 + rawRatio * shrink * 0.55, 0.91, 1.11));
      leagueGoalScales.set(leagueName, scale);
    }
  }

  const buildCatStat = (category: FocusedCategory): CategoryMarketStats => {
    const c = catAcc[category];
    const settled = c.settled;
    const hitRatePct = settled > 0 ? round1((c.wins / settled) * 100) : 0;
    const expectedRatePct = settled > 0 ? round1(c.expProbSum / settled) : 0;
    const simulatedRoiPct = settled > 0 ? round1((c.profitSum / settled) * 100) : 0;
    const sampleWeight = settled / (settled + 10);
    const hitDiff = (hitRatePct - expectedRatePct) / 100;
    const rawRoi = clamp(simulatedRoiPct / 100, -0.35, 0.35);
    // Prevent low-hit lottery markets (<18% hit rate like Correct Score) from dominating reliable combos
    const roiSignal = hitRatePct < 18 ? Math.min(0.12, rawRoi * 0.35) : rawRoi;
    const weightMultiplier = round3(
      clamp(1 + (hitDiff * 0.85 + roiSignal * 0.32) * sampleWeight, 0.84, 1.18),
    );
    return {
      category,
      settled,
      wins: c.wins,
      hitRatePct,
      expectedRatePct,
      simulatedRoiPct,
      weightMultiplier,
    };
  };

  const categoryStats: Record<FocusedCategory, CategoryMarketStats> = {
    "Win & GG": buildCatStat("Win & GG"),
    "Win & Over": buildCatStat("Win & Over"),
    "HT/FT": buildCatStat("HT/FT"),
    "Correct Score": buildCatStat("Correct Score"),
  };

  const totalLosses = Math.max(0, bestPickEvaluated - bestPickHits);
  const drawRatePct = yesterdayOnlyMatches > 0 ? round1((yesterdayDraws / yesterdayOnlyMatches) * 100) : 25;
  const winOver15HitPct = yesterdayOnlyMatches > 0 ? round1((winOver15Wins / yesterdayOnlyMatches) * 100) : 0;
  const winOver25HitPct = yesterdayOnlyMatches > 0 ? round1((winOver25Wins / yesterdayOnlyMatches) * 100) : 0;
  const lowSepHitPct = lowSepTotal > 0 ? round1((lowSepWins / lowSepTotal) * 100) : 0;
  const highSepHitPct = highSepTotal > 0 ? round1((highSepWins / highSepTotal) * 100) : 0;
  const over25Underperformed = winOver15HitPct - winOver25HitPct >= 3.0;
  const highDrawEnvironment = drawRatePct >= 27.5;

  const baseLossLessons: YesterdayLossLessons = {
    totalLosses,
    drawMisses,
    sideUpsets,
    goalLineMisses,
    drawRatePct,
    winOver15HitPct,
    winOver25HitPct,
    lowSepHitPct,
    highSepHitPct,
    over25Underperformed,
    highDrawEnvironment,
    recalibratedHitRatePct:
      bestPickEvaluated > 0 ? round1((bestPickHits / bestPickEvaluated) * 100) : 0,
    topLessons: [],
  };

  // Backtest recalibrated rules on clear-conviction fixtures from yesterday to verify improvement
  let recalEval = 0;
  let recalHits = 0;
  for (const item of yesterdayReplayQueue) {
    const recalModel = buildPrecisionModel(
      item.homeFormIdx,
      item.awayFormIdx,
      item.homePpg,
      item.awayPpg,
      item.odds,
      null,
      {
        yesterdayDate,
        settledMatches: yesterdayOnlyMatches,
        tierBias: tierBiases[item.tier],
        bracketBias: bracketBiases[classifyOddsBracket(item.odds, item.homePpg, item.awayPpg)],
        htGoalShare,
        bttsGoalLift,
        leagueGoalScale: leagueGoalScales.get(item.leagueName) ?? null,
        categoryStats,
        lossLessons: baseLossLessons,
      },
    );
    const won = gradeFocusedSelection(
      recalModel.bestPick.selection,
      item.actualH,
      item.actualA,
      item.htScore,
    );
    if (won !== null) {
      recalEval += 1;
      if (won) recalHits += 1;
    }
  }

  const recalibratedHitRatePct =
    recalEval > 0 ? round1((recalHits / recalEval) * 100) : baseLossLessons.recalibratedHitRatePct;

  const topLessons: string[] = [];
  if (totalLosses > 0) {
    if (drawMisses >= Math.max(3, Math.floor(totalLosses * 0.3))) {
      topLessons.push(
        `${drawMisses}/${totalLosses} yesterday losses were Draws (${drawRatePct}% draw rate) — tight matchups are now draw-penalized and excluded from High Conviction.`,
      );
    }
    if (over25Underperformed) {
      topLessons.push(
        `Win & Over 1.5 hit ${winOver15HitPct}% vs ${winOver25HitPct}% for Over 2.5 — today locks Over 2.5 upgrades unless 3+ goals are strongly backed.`,
      );
    }
    if (highSepTotal >= 5 && lowSepTotal >= 5 && highSepHitPct - lowSepHitPct >= 5) {
      topLessons.push(
        `Clear favorites hit ${highSepHitPct}% vs ${lowSepHitPct}% on tight coin-flips — VIP Pick & Precision Index prioritize high-separation matchups.`,
      );
    } else if (sideUpsets >= 4) {
      topLessons.push(
        `${sideUpsets} misses were side upsets — increased sportsbook odds weighting & directional bracket margin alignment.`,
      );
    }
  }

  const lossLessons: YesterdayLossLessons = {
    ...baseLossLessons,
    recalibratedHitRatePct,
    topLessons,
  };

  // Sort by league tier (Elite first) so proof shows an honest mix of Hits AND Misses from top competitions
  const tierRank = { elite: 0, continental: 1, domestic: 2, global: 3 };
  yesterdayProofs.sort((a, b) => {
    const tierDiff = tierRank[a.leagueTier] - tierRank[b.leagueTier];
    if (tierDiff !== 0) return tierDiff;
    return a.fixture.localeCompare(b.fixture);
  });

  const summary: YesterdayCalibrationSummary = {
    yesterdayDate,
    twoDaysAgoDate,
    settledMatches: yesterdayOnlyMatches,
    yesterdayOnlyMatches,
    bestPickEvaluated,
    bestPickHits,
    bestPickHitRatePct:
      bestPickEvaluated > 0 ? round1((bestPickHits / bestPickEvaluated) * 100) : 0,
    simulatedYesterdayRoiPct:
      bestPickEvaluated > 0 ? round1((bestPickProfitSum / bestPickEvaluated) * 100) : 0,
    avgProjectedGoals: round2(globalAvgExp),
    avgActualGoals: round2(globalAvgAct),
    goalDriftPct: round1(((globalAvgAct - globalAvgExp) / Math.max(2, globalAvgExp)) * 100),
    homeMarginDrift: round2(globalAvgActMargin - globalAvgExpMargin),
    htGoalSharePct: round1(htGoalShare * 100),
    bttsActualPct,
    bttsExpectedPct,
    categoryStats,
    tierBiases,
    bracketBiases,
    lossLessons,
    recentProof: yesterdayProofs.slice(0, 14),
  };

  const bundle: YesterdayCalibrationBundle = {
    summary,
    htGoalShare,
    bttsGoalLift,
    leagueGoalScales,
    teamSignals,
  };

  calibrationCache.set(yesterdayDate, { fetchedAt: Date.now(), bundle });
  return bundle;
}

export function toMatchCalibrationInput(
  bundle: YesterdayCalibrationBundle | null,
  leagueTier: DailyMatch["leagueTier"],
  leagueName: string,
  homeTeamId: string,
  awayTeamId: string,
  odds: MarketOdds | null,
  homePpg: number,
  awayPpg: number,
): MatchCalibrationInput | null {
  if (!bundle) return null;
  const bracketKey = classifyOddsBracket(odds, homePpg, awayPpg);
  return {
    yesterdayDate: bundle.summary.yesterdayDate,
    settledMatches: bundle.summary.settledMatches,
    tierBias: bundle.summary.tierBiases[leagueTier],
    bracketBias: bundle.summary.bracketBiases[bracketKey],
    htGoalShare: bundle.htGoalShare,
    bttsGoalLift: bundle.bttsGoalLift,
    leagueGoalScale: bundle.leagueGoalScales.get(leagueName) ?? null,
    teamFatigueHome: bundle.teamSignals.get(homeTeamId) ?? null,
    teamFatigueAway: bundle.teamSignals.get(awayTeamId) ?? null,
    categoryStats: bundle.summary.categoryStats,
    lossLessons: bundle.summary.lossLessons ?? null,
  };
}
