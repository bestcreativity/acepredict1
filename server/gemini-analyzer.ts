import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { DailyMatch, MatchSummaryDetails } from "./prediction-engine.ts";
import type { YesterdayCalibrationSummary } from "./calibration-engine.ts";

export interface PropAngle {
  market: string;
  call: string;
  probabilityPct: number;
  reasoning: string;
}

export interface GroundingCitation {
  title: string;
  uri: string;
}

export interface TacticalDossier {
  eventId: string;
  generatedAt: string;
  primaryMarket: string;
  primarySelection: string;
  exactScorePrimary: string;
  exactScoreSecondary: string;
  halfTimeFullTime: string;
  confidenceScore: number;
  convictionTier: "High Conviction" | "Value Edge" | "Tactical Lean" | "High Variance";
  tacticalEdge: string;
  keyDrivers: string[];
  marketMispricing: string;
  invalidationTrigger: string;
  propAngles: PropAngle[];
  citations: GroundingCitation[];
}

const dossierCache = new Map<string, { fetchedAt: number; dossier: TacticalDossier }>();
const DOSSIER_TTL_MS = 15 * 60_000;

function extractJsonObject(rawText: string): any {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("Model response did not contain valid JSON structure");
  }
}

export async function analyzeMatchWithGemini(
  match: DailyMatch,
  summary: MatchSummaryDetails,
  forceRefresh = false,
  yesterdayCalibration?: YesterdayCalibrationSummary | null,
): Promise<TacticalDossier> {
  if (!forceRefresh) {
    const cached = dossierCache.get(match.id);
    if (cached && Date.now() - cached.fetchedAt < DOSSIER_TTL_MS) {
      return cached.dossier;
    }
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error(
      "GEMINI_API_KEY is not configured in server secrets. Add your Gemini API key in Settings > Secrets to run deep tactical match analysis.",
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

  const homeRow = summary.standings.find((r) => r.teamId === match.home.id);
  const awayRow = summary.standings.find((r) => r.teamId === match.away.id);

  const contextPayload = {
    fixture: `${match.home.name} (Home) vs ${match.away.name} (Away)`,
    league: match.leagueName,
    kickoffUtc: match.date,
    venue: [match.venue, match.city].filter(Boolean).join(", "),
    homeStats: {
      record: match.home.record || "N/A",
      formString: match.home.form || "N/A",
      ppg: match.home.ppg,
      leagueRank: homeRow ? `#${homeRow.rank} (${homeRow.points} pts, GD ${homeRow.goalDiff})` : "N/A",
      lastFiveMatches: summary.homeLastFive,
    },
    awayStats: {
      record: match.away.record || "N/A",
      formString: match.away.form || "N/A",
      ppg: match.away.ppg,
      leagueRank: awayRow ? `#${awayRow.rank} (${awayRow.points} pts, GD ${awayRow.goalDiff})` : "N/A",
      lastFiveMatches: summary.awayLastFive,
    },
    marketOdds: match.odds,
    oddsMovement: summary.oddsMovement,
    quantitativePoissonModel: {
      lambdaHome: match.model.lambdaHome,
      lambdaAway: match.model.lambdaAway,
      probHome: match.model.probHome,
      probDraw: match.model.probDraw,
      probAway: match.model.probAway,
      probOver25: match.model.probOver25,
      probBttsYes: match.model.probBttsYes,
      topScorelines: match.model.topScorelines,
      modelBestAngle: match.model.bestPick,
      yesterdayAdjustmentApplied: match.model.calibrationMeta ?? null,
    },
    yesterdayEmpiricalFeedback: yesterdayCalibration
      ? {
          yesterdayDate: yesterdayCalibration.yesterdayDate,
          settledMatches: yesterdayCalibration.settledMatches,
          topPickHitRatePct: yesterdayCalibration.bestPickHitRatePct,
          goalTempoDriftPct: yesterdayCalibration.goalDriftPct,
          homeMarginDrift: yesterdayCalibration.homeMarginDrift,
          marketHitRates: yesterdayCalibration.categoryStats,
        }
      : null,
    keyLeaders: summary.leaders,
    recentHeadlines: summary.news.map((n) => n.headline),
  };

  const systemInstruction = `You are a sharp, institutional-grade football quantitative & tactical match analyst.
Your job is to produce a HIGH-PRECISION, NON-GENERIC outcome dossier for a single football fixture.
Never give generic advice like "Both teams are strong and Home should win."
Instead:
- Use Google Search to verify latest team news, injuries, suspensions, managerial tactics, and expected lineups for this exact fixture date.
- Cross-reference the quantitative Poisson model, market odds movement, and last-5 match goal dynamics provided.
- Choose the SHARPEST angle strictly from ONLY these 4 markets:
  1) Win & GG (e.g. "Home Win & GG" or "Away Win & GG")
  2) Win & Over (e.g. "Home Win & Over 1.5", "Home Win & Over 2.5", "Away Win & Over 1.5", or "Away Win & Over 2.5")
  3) HT/FT (e.g. "HT/FT: Home / Home", "HT/FT: Draw / Home", "HT/FT: Away / Away", "HT/FT: Draw / Away", or "HT/FT: Draw / Draw")
  4) Correct Score (e.g. "Correct Score 2-1")
- CRITICAL: exactScorePrimary, halfTimeFullTime, and primarySelection MUST strictly agree with one another (e.g. if primarySelection is Home Win & GG, exactScorePrimary must be a home win with both teams scoring like 2-1 or 3-1; if Home Win & Over 2.5, total goals must be 3+ with home winning).
- State exact tactical mechanisms (pressing height, transition threat, set-piece mismatch, rest days, travel, missing CB/DM) and an explicit invalidation trigger.

Return ONLY valid JSON (no markdown commentary outside JSON) matching this exact schema:
{
  "primaryMarket": "Win & GG" | "Win & Over" | "HT/FT" | "Correct Score",
  "primarySelection": "string (e.g. Home Win & GG, Home Win & Over 2.5, HT/FT: Draw / Home, or Correct Score 2-1)",
  "exactScorePrimary": "string (must match primarySelection, e.g. 2-1)",
  "exactScoreSecondary": "string (must match primarySelection, e.g. 3-1)",
  "halfTimeFullTime": "string (e.g. Draw / Home Win)",
  "confidenceScore": number (integer 45-92, realistically calibrated),
  "convictionTier": "High Conviction" | "Value Edge" | "Tactical Lean" | "High Variance",
  "tacticalEdge": "string (2-3 sharp sentences explaining exact tactical & personnel matchup)",
  "keyDrivers": ["string", "string", "string"],
  "marketMispricing": "string (1-2 sentences explaining where bookmaker pricing diverges from true game-state probability)",
  "invalidationTrigger": "string (concrete lineup/tactical condition that would void this edge)",
  "propAngles": [
    {
      "market": "string (e.g. Anytime Goalscorer Threat / Half-Time Result / Team Total)",
      "call": "string",
      "probabilityPct": number,
      "reasoning": "string"
    }
  ]
}`;

  let response;
  try {
    response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `Analyze this fixture with precision and return the structured JSON dossier:\n${JSON.stringify(contextPayload, null, 2)}`,
      config: {
        systemInstruction,
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      },
    });
  } catch (apiErr: any) {
    const rawMsg = String(apiErr?.message || apiErr || "Gemini request failed");
    let statusCode = typeof apiErr?.status === "number" ? apiErr.status : 502;
    let friendly = rawMsg;

    try {
      const parsedErr = JSON.parse(rawMsg);
      const errObj = parsedErr?.error ?? parsedErr;
      if (typeof errObj?.code === "number") statusCode = errObj.code;
      if (errObj?.status === "RESOURCE_EXHAUSTED" || statusCode === 429) {
        statusCode = 429;
        friendly =
          "Gemini API quota limit reached (429). Upgrade your plan or select a billing-enabled API key in Settings > Secrets to run deep tactical analyses.";
      } else if (statusCode === 403 || statusCode === 400) {
        friendly =
          "Gemini API key was rejected. Verify your GEMINI_API_KEY in Settings > Secrets.";
      } else if (errObj?.message) {
        friendly = String(errObj.message);
      }
    } catch {
      /* keep raw message if not JSON */
    }

    const wrapped = new Error(friendly) as Error & { statusCode?: number };
    wrapped.statusCode = statusCode;
    throw wrapped;
  }

  const text = response.text;
  if (!text) {
    throw new Error("Gemini returned an empty tactical analysis response.");
  }

  const parsed = extractJsonObject(text);

  const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const citations: GroundingCitation[] = [];
  const seenUris = new Set<string>();
  for (const chunk of rawChunks as any[]) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title;
    if (uri && typeof uri === "string" && !seenUris.has(uri)) {
      seenUris.add(uri);
      citations.push({
        title: String(title || uri),
        uri,
      });
    }
  }

  const validTiers = new Set(["High Conviction", "Value Edge", "Tactical Lean", "High Variance"]);
  const tier = validTiers.has(parsed.convictionTier)
    ? parsed.convictionTier
    : match.model.conviction;

  const dossier: TacticalDossier = {
    eventId: match.id,
    generatedAt: new Date().toISOString(),
    primaryMarket: String(parsed.primaryMarket || match.model.bestPick.market),
    primarySelection: String(parsed.primarySelection || match.model.bestPick.selection),
    exactScorePrimary: String(
      parsed.exactScorePrimary || match.model.topScorelines[0]?.score || "1-1",
    ),
    exactScoreSecondary: String(
      parsed.exactScoreSecondary || match.model.topScorelines[1]?.score || "2-1",
    ),
    halfTimeFullTime: String(parsed.halfTimeFullTime || "Draw / Draw"),
    confidenceScore: Math.min(95, Math.max(40, Number(parsed.confidenceScore) || match.model.precisionIndex)),
    convictionTier: tier,
    tacticalEdge: String(parsed.tacticalEdge || ""),
    keyDrivers: Array.isArray(parsed.keyDrivers)
      ? parsed.keyDrivers.map((d: unknown) => String(d)).slice(0, 5)
      : [],
    marketMispricing: String(parsed.marketMispricing || ""),
    invalidationTrigger: String(parsed.invalidationTrigger || ""),
    propAngles: Array.isArray(parsed.propAngles)
      ? parsed.propAngles.slice(0, 3).map((p: any) => ({
          market: String(p?.market ?? "Secondary Angle"),
          call: String(p?.call ?? ""),
          probabilityPct: Math.min(95, Math.max(5, Number(p?.probabilityPct) || 50)),
          reasoning: String(p?.reasoning ?? ""),
        }))
      : [],
    citations: citations.slice(0, 5),
  };

  dossierCache.set(match.id, { fetchedAt: Date.now(), dossier });
  return dossier;
}
