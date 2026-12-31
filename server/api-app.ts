import crypto from "node:crypto";
import express from "express";
import zlib from "node:zlib";
import { fetchDailyMatches, fetchMatchSummary } from "./matches-service.ts";
import { analyzeMatchWithGemini } from "./gemini-analyzer.ts";
import {
  checkTipsterOpenedMatches,
  deepDecodeTipWithGemini,
  fetchLiveSoccertipstersSlate,
  fetchLiveTipstarSlate,
  getTipsterTrackerSnapshot,
} from "./tipstar-service.ts";
import {
  bookTipsOnSportyBet,
  bookVipMatchesOnSportyBet,
  type VipMatchBookInput,
} from "./sportybet-service.ts";
import { fetchDroppingOddsData } from "./dropping-odds-service.ts";
import {
  bookBothSurebetSides,
  bookSurebet1xBetSide,
  bookSurebetBet9jaSide,
  bookSurebetBetPawaSide,
  bookSurebetSportyBetSide,
  scanSportyBetVs1xBetSurebets,
} from "./surebet-service.ts";
import {
  bookBackToLayPair,
  executeLiveTradeBookAll,
  scanBackToLayMarkets,
  scanLiveTradingSignals,
} from "./trading-service.ts";
import {
  bookVipPicksAcrossAllExchanges,
  type VipCandidateInput,
} from "./vip-booking-service.ts";
import { scanFixedTradeSuspects } from "./fixed-trade-service.ts";
import {
  scanConfluenceDesk,
  scanSafeCompounderDesk,
} from "./confluence-compounder-service.ts";
import {
  scanFastSettleDesk,
  scanHighOddsAlphaDesk,
  scanValueEdgeDesk,
} from "./alpha-desks-service.ts";
import { scanHtFtDesk, type HtFtCode } from "./ht-ft-service.ts";
import {
  scanComboEdgeDesk,
  scanCornersCardsDesk,
  scanCorrectScoreDesk,
} from "./alpha-markets-service.ts";
import {
  autoSettleBookedTrades,
  awaitLedgerFlush,
  deleteSettlement,
  hydrateLedgerStore,
  listSettlements,
  sanitizeSettlementInput,
  upsertSettlement,
} from "./ledger-service.ts";
import {
  bookVirtualSelections,
  getPawaBookAuditReport,
  getVirtualResultsHistoryByMatchday,
  gradeVirtualBookedRecords,
  isValidVirtualMarket,
  scanBetPawaVirtualDesk,
  type VirtualMarketOption,
} from "./virtual-service.ts";
import {
  bookBangSelections,
  getBangBookAuditReport,
  scanBangLab,
} from "./bang-service.ts";
import {
  getAutoBookStatusAsync,
  runAutoBookCronTick,
  setAutoBookEnabledAsync,
} from "./autobook-service.ts";
import {
  awaitBookedHistoryFlush,
  deleteBookedTrade,
  hydrateBookedHistoryStore,
  isValidPageKey,
  listBookedTrades,
  recordBackToLayBookingOnServer,
  recordLiveTradeBookingOnServer,
  recordSingleSurebetLegOnServer,
  recordSportyBookingOnServer,
  recordSurebetBothOnServer,
  recordVipBookingOnServer,
  resolveServerPageKey,
  sanitizeBookedTradeRecord,
  saveBookedTrade,
} from "./booked-history-store.ts";
import {
  isKickoffTodayOrLive,
  resolveTodayWindow,
} from "./today-filter.ts";
import { getRuntimeStorageDiagnostics } from "./runtime-storage.ts";

function isValidDateParam(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isValidEventId(value: string): boolean {
  return /^\d{1,15}$/.test(value);
}

function authorizeCronRequest(
  req: express.Request,
): { ok: true } | { ok: false; status: number; error: string } {
  const expected = (process.env.CRON_SECRET || "").trim();
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: "CRON_SECRET is not configured on the server.",
    };
  }

  const authHeader =
    typeof req.headers.authorization === "string" ? req.headers.authorization.trim() : "";
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const headerSecret =
    typeof req.headers["x-cron-secret"] === "string" ? req.headers["x-cron-secret"].trim() : "";
  const provided = bearerToken || headerSecret;

  if (!provided) {
    return {
      ok: false,
      status: 401,
      error: "Missing cron authorization token.",
    };
  }

  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return {
      ok: false,
      status: 401,
      error: "Invalid cron authorization token.",
    };
  }

  return { ok: true };
}

export function createApiApp(): express.Express {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.use("/api", (req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    const accept = String(req.headers["accept-encoding"] ?? "");
    if (!accept.includes("gzip")) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.headersSent) return origJson(body);
      let raw: Buffer;
      try {
        raw = Buffer.from(JSON.stringify(body), "utf8");
      } catch {
        return origJson(body);
      }
      if (raw.length < 2048) {
        return origJson(body);
      }
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Vary", "Accept-Encoding");
      zlib.gzip(raw, { level: zlib.constants.Z_BEST_SPEED }, (err, compressed) => {
        if (err || res.headersSent) {
          res.end(raw);
          return;
        }
        res.setHeader("Content-Encoding", "gzip");
        res.setHeader("Content-Length", String(compressed.length));
        res.end(compressed);
      });
      return res;
    }) as typeof res.json;
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      cronConfigured: Boolean(process.env.CRON_SECRET?.trim()),
      ...getRuntimeStorageDiagnostics(),
    });
  });

  app.get("/api/matches", async (req, res) => {
    try {
      const rawDate = typeof req.query.date === "string" ? req.query.date.trim() : "";
      const dateStr = rawDate || new Date().toISOString().slice(0, 10);

      if (!isValidDateParam(dateStr)) {
        res.status(400).json({ error: "Invalid date format. Expected YYYY-MM-DD." });
        return;
      }

      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const { matches, cachedAt, yesterdayCalibration } = await fetchDailyMatches(
        dateStr,
        forceRefresh,
      );

      res.json({
        date: dateStr,
        fetchedAt: new Date(cachedAt).toISOString(),
        count: matches.length,
        matches,
        yesterdayCalibration,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to fetch daily matches.";
      res.status(502).json({ error: message });
    }
  });

  app.get("/api/matches/:eventId/summary", async (req, res) => {
    try {
      const { eventId } = req.params;
      if (!isValidEventId(eventId)) {
        res.status(400).json({ error: "Invalid match event ID." });
        return;
      }

      const homeId =
        typeof req.query.homeId === "string" && /^\d{1,12}$/.test(req.query.homeId)
          ? req.query.homeId
          : "";
      const awayId =
        typeof req.query.awayId === "string" && /^\d{1,12}$/.test(req.query.awayId)
          ? req.query.awayId
          : "";

      const summary = await fetchMatchSummary(eventId, homeId, awayId);
      res.json(summary);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load match summary.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/matches/:eventId/analyze", async (req, res) => {
    try {
      const { eventId } = req.params;
      if (!isValidEventId(eventId)) {
        res.status(400).json({ error: "Invalid match event ID." });
        return;
      }

      const rawDate =
        typeof req.body?.date === "string"
          ? req.body.date.trim()
          : new Date().toISOString().slice(0, 10);

      if (!isValidDateParam(rawDate)) {
        res.status(400).json({ error: "Invalid date format. Expected YYYY-MM-DD." });
        return;
      }

      const forceRefresh = req.body?.forceRefresh === true;
      const { matches, yesterdayCalibration } = await fetchDailyMatches(rawDate);
      const match = matches.find((m) => m.id === eventId);

      if (!match) {
        res.status(404).json({
          error: "Match not found on the selected date slate.",
        });
        return;
      }

      const summary = await fetchMatchSummary(eventId, match.home.id, match.away.id);
      const dossier = await analyzeMatchWithGemini(
        match,
        summary,
        forceRefresh,
        yesterdayCalibration,
      );

      res.json({ summary, dossier });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to analyze match.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/tipstar", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await fetchLiveTipstarSlate(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to fetch live tipster feed.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/tipstar/:tipId/decode", async (req, res) => {
    try {
      const { tipId } = req.params;
      if (!/^\d{1,15}$/.test(tipId)) {
        res.status(400).json({ error: "Invalid tipster match ID." });
        return;
      }
      const forceRefresh = req.body?.forceRefresh === true;
      const decode = await deepDecodeTipWithGemini(tipId, forceRefresh);
      res.json(decode);
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to decode tipster pick.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.post("/api/tipstar/sportybet-book", async (req, res) => {
    try {
      const slate = await fetchLiveTipstarSlate(false);
      const requestedIds: string[] = Array.isArray(req.body?.tipIds)
        ? req.body.tipIds.map((x: unknown) => String(x))
        : [];
      const deepDecodedPicks: Record<string, string> =
        req.body?.deepDecodedPicks && typeof req.body.deepDecodedPicks === "object"
          ? req.body.deepDecodedPicks
          : {};
      const deepDecodedConfidences: Record<string, number> = {};
      if (
        req.body?.deepDecodedConfidences &&
        typeof req.body.deepDecodedConfidences === "object"
      ) {
        for (const [k, v] of Object.entries(req.body.deepDecodedConfidences)) {
          if (typeof v === "number" && Number.isFinite(v)) {
            deepDecodedConfidences[k] = v;
          }
        }
      }
      const rawMax = req.body?.maxLegs;
      const maxLegs =
        typeof rawMax === "number" && Number.isFinite(rawMax) && rawMax > 0
          ? Math.min(35, Math.floor(rawMax))
          : null;

      const tipById = new Map(slate.tips.map((t) => [t.id, t]));
      const candidateTips =
        requestedIds.length > 0
          ? requestedIds
              .map((id) => tipById.get(id))
              .filter((t): t is NonNullable<typeof t> => Boolean(t))
          : slate.tips;

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const result = await bookTipsOnSportyBet(
        candidateTips,
        deepDecodedPicks,
        deepDecodedConfidences,
        maxLegs,
        todayWindow,
      );
      await hydrateBookedHistoryStore();
      const historyRecord = recordSportyBookingOnServer({
        pageKey: "tipstar",
        pageLabel: "TIPSTAR ONE",
        sourceLabel: `S Quick Ticket (${result.selectionLabel || "All Picks"})`,
        result,
      });
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to create SportyBet booking code.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/soccertipsters", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await fetchLiveSoccertipstersSlate(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to fetch live SoccerTipsters feed.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/soccertipsters/:tipId/decode", async (req, res) => {
    try {
      const { tipId } = req.params;
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(tipId)) {
        res.status(400).json({ error: "Invalid tipster match ID." });
        return;
      }
      const forceRefresh = req.body?.forceRefresh === true;
      const decode = await deepDecodeTipWithGemini(tipId, forceRefresh, "soccertipsters");
      res.json(decode);
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to decode tipster pick.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.post("/api/soccertipsters/sportybet-book", async (req, res) => {
    try {
      const slate = await fetchLiveSoccertipstersSlate(false);
      const requestedIds: string[] = Array.isArray(req.body?.tipIds)
        ? req.body.tipIds.map((x: unknown) => String(x))
        : [];
      const deepDecodedPicks: Record<string, string> =
        req.body?.deepDecodedPicks && typeof req.body.deepDecodedPicks === "object"
          ? req.body.deepDecodedPicks
          : {};
      const deepDecodedConfidences: Record<string, number> = {};
      if (
        req.body?.deepDecodedConfidences &&
        typeof req.body.deepDecodedConfidences === "object"
      ) {
        for (const [k, v] of Object.entries(req.body.deepDecodedConfidences)) {
          if (typeof v === "number" && Number.isFinite(v)) {
            deepDecodedConfidences[k] = v;
          }
        }
      }
      const rawMax = req.body?.maxLegs;
      const maxLegs =
        typeof rawMax === "number" && Number.isFinite(rawMax) && rawMax > 0
          ? Math.min(35, Math.floor(rawMax))
          : null;

      const tipById = new Map(slate.tips.map((t) => [t.id, t]));
      const candidateTips =
        requestedIds.length > 0
          ? requestedIds
              .map((id) => tipById.get(id))
              .filter((t): t is NonNullable<typeof t> => Boolean(t))
          : slate.tips;

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const result = await bookTipsOnSportyBet(
        candidateTips,
        deepDecodedPicks,
        deepDecodedConfidences,
        maxLegs,
        todayWindow,
      );
      await hydrateBookedHistoryStore();
      const historyRecord = recordSportyBookingOnServer({
        pageKey: "soccertipsters",
        pageLabel: "TIPSTAR TWO",
        sourceLabel: `S Quick Ticket (${result.selectionLabel || "All Picks"})`,
        result,
      });
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to create SportyBet booking code.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.post("/api/vip/sportybet-book", async (req, res) => {
    try {
      const rawPicks = Array.isArray(req.body?.picks) ? req.body.picks : [];
      const picks: VipMatchBookInput[] = rawPicks
        .filter((p: unknown): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
        .map((p: Record<string, unknown>) => ({
          id: String(p.id ?? ""),
          homeTeam: String(p.homeTeam ?? ""),
          awayTeam: String(p.awayTeam ?? ""),
          leagueName: String(p.leagueName ?? ""),
          market: String(p.market ?? ""),
          selection: String(p.selection ?? ""),
          modelProb: Number(p.modelProb ?? 50) || 50,
          edgePct: typeof p.edgePct === "number" ? p.edgePct : null,
          kickoffIso: typeof p.kickoffIso === "string" ? p.kickoffIso : undefined,
          kickoffDisplay: typeof p.kickoffDisplay === "string" ? p.kickoffDisplay : undefined,
          isLive: Boolean(p.isLive),
        }))
        .filter((p: VipMatchBookInput) => Boolean(p.homeTeam && p.awayTeam && p.selection));

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const result = await bookVipMatchesOnSportyBet(picks, { todayWindow });
      await hydrateBookedHistoryStore();
      const historyRecord = recordSportyBookingOnServer({
        pageKey: "tipstar",
        pageLabel: "TIPSTAR ONE",
        sourceLabel: `S Quick Ticket (${result.selectionLabel || "VIP"})`,
        result,
      });
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to create SportyBet booking code.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/tipstar/tracker", (req, res) => {
    try {
      const rawDate = typeof req.query.date === "string" ? req.query.date.trim() : "";
      if (rawDate && !isValidDateParam(rawDate)) {
        res.status(400).json({ error: "Invalid date format. Expected YYYY-MM-DD." });
        return;
      }
      res.json(getTipsterTrackerSnapshot("tipstar", rawDate || null));
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load tipster tracker.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/tipstar/tracker/check", async (req, res) => {
    try {
      const tipIds = Array.isArray(req.body?.tipIds)
        ? req.body.tipIds.map((x: unknown) => String(x))
        : undefined;
      const rawDate = typeof req.body?.date === "string" ? req.body.date.trim() : "";
      const dateFilter = rawDate && isValidDateParam(rawDate) ? rawDate : null;
      const result = await checkTipsterOpenedMatches("tipstar", tipIds, dateFilter);
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to check opened tipster matches.";
      res.status(502).json({ error: message });
    }
  });

  app.get("/api/soccertipsters/tracker", (req, res) => {
    try {
      const rawDate = typeof req.query.date === "string" ? req.query.date.trim() : "";
      if (rawDate && !isValidDateParam(rawDate)) {
        res.status(400).json({ error: "Invalid date format. Expected YYYY-MM-DD." });
        return;
      }
      res.json(getTipsterTrackerSnapshot("soccertipsters", rawDate || null));
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load tipster tracker.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/soccertipsters/tracker/check", async (req, res) => {
    try {
      const tipIds = Array.isArray(req.body?.tipIds)
        ? req.body.tipIds.map((x: unknown) => String(x))
        : undefined;
      const rawDate = typeof req.body?.date === "string" ? req.body.date.trim() : "";
      const dateFilter = rawDate && isValidDateParam(rawDate) ? rawDate : null;
      const result = await checkTipsterOpenedMatches("soccertipsters", tipIds, dateFilter);
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to check opened tipster matches.";
      res.status(502).json({ error: message });
    }
  });

  app.get("/api/dropping-odds", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await fetchDroppingOddsData(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to fetch live dropping odds.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/dropping-odds/sportybet-book", async (req, res) => {
    try {
      const data = await fetchDroppingOddsData(false);
      const requestedIds: string[] = Array.isArray(req.body?.pickIds)
        ? req.body.pickIds.map((x: unknown) => String(x))
        : [];
      const rawMax = req.body?.maxLegs;
      const maxLegs =
        typeof rawMax === "number" && Number.isFinite(rawMax) && rawMax > 0
          ? Math.min(15, Math.floor(rawMax))
          : 5;
      const requestedHtFt =
        typeof req.body?.htFtCode === "string" ? req.body.htFtCode.trim() : "";

      const byId = new Map(data.picks.map((p) => [p.id, p]));
      let candidates =
        requestedIds.length > 0
          ? requestedIds
              .map((id) => byId.get(id))
              .filter((p): p is NonNullable<typeof p> => Boolean(p))
          : requestedHtFt
            ? data.picks.filter((p) =>
                requestedHtFt === "auto"
                  ? Boolean(p.topHtFtCode)
                  : p.htFtAngles.some((a) => a.code === requestedHtFt),
              )
            : data.picks.filter(
                (p) =>
                  p.signalType === "priced-drop" &&
                  p.predictionCategory !== "Longshot Alert",
              );

      if (requestedIds.length === 0 && requestedHtFt) {
        candidates = [...candidates].sort((a, b) => {
          const scoreA =
            requestedHtFt === "auto"
              ? (a.htFtAngles[0]?.fitScore ?? 0)
              : (a.htFtAngles.find((x) => x.code === requestedHtFt)?.fitScore ?? 0);
          const scoreB =
            requestedHtFt === "auto"
              ? (b.htFtAngles[0]?.fitScore ?? 0)
              : (b.htFtAngles.find((x) => x.code === requestedHtFt)?.fitScore ?? 0);
          return scoreB - scoreA;
        });
      }

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const todayCandidates = candidates.filter((p) =>
        isKickoffTodayOrLive(
          {
            kickoffIso: p.kickoffIso,
            kickoffDisplay: p.kickoffTime,
            isLive: p.status === "live",
          },
          todayWindow,
        ),
      );

      const vipInputs: VipMatchBookInput[] = todayCandidates.map((p) => {
        const chosenHtFt =
          requestedHtFt && requestedHtFt !== "auto"
            ? p.htFtAngles.find((a) => a.code === requestedHtFt)
            : requestedHtFt === "auto"
              ? p.htFtAngles[0]
              : undefined;

        return {
          id: p.id,
          homeTeam: p.homeTeam,
          awayTeam: p.awayTeam,
          leagueName: p.league,
          market: chosenHtFt ? "HT/FT" : p.marketType,
          selection: chosenHtFt ? chosenHtFt.sportySelection : p.predictedPick,
          modelProb: chosenHtFt ? chosenHtFt.probPct : p.confidencePct,
          edgePct: p.impliedShiftPct,
          kickoffIso: p.kickoffIso,
          kickoffDisplay: p.kickoffTime,
          isLive: p.status === "live",
        };
      });

      const result = await bookVipMatchesOnSportyBet(vipInputs, {
        maxLegs,
        selectionLabel: requestedHtFt
          ? `D Page HT/FT (${requestedHtFt === "auto" ? "Best Fits" : requestedHtFt})`
          : `D Page Dropping Odds (${Math.min(maxLegs, vipInputs.length)} picks)`,
        sourceTag: "D Page Steam",
        todayWindow,
      });
      await hydrateBookedHistoryStore();
      const historyRecord = recordSportyBookingOnServer({
        pageKey: "dropping-odds",
        pageLabel: "REAL ODDS",
        sourceLabel: requestedHtFt ? `HT/FT (${requestedHtFt})` : "Top Steam Drops",
        result,
      });
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to create SportyBet booking code.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/surebet", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const liveOnly = req.query.live === "1" || req.query.live === "true";
      const data = await scanSportyBetVs1xBetSurebets(forceRefresh, liveOnly);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan SportyBet vs 1xBet surebets.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/surebet/book-both", async (req, res) => {
    try {
      const opportunityId =
        typeof req.body?.opportunityId === "string" ? req.body.opportunityId.trim() : "";
      const rawStake = Number(req.body?.totalStakeNgn);
      if (!opportunityId) {
        res.status(400).json({ error: "Missing arbitrage opportunityId." });
        return;
      }
      if (!Number.isFinite(rawStake) || rawStake <= 0) {
        res.status(400).json({ error: "Enter a valid total stake greater than 0." });
        return;
      }
      const result = await bookBothSurebetSides({
        opportunityId,
        totalStakeNgn: rawStake,
        todayWindow: resolveTodayWindow(req.body?.todayWindow),
      });
      await hydrateBookedHistoryStore();
      const historyRecord = recordSurebetBothOnServer(result);
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book both arbitrage sides.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.post("/api/surebet/book-sportybet", async (req, res) => {
    try {
      const opportunityId =
        typeof req.body?.opportunityId === "string" ? req.body.opportunityId.trim() : "";
      const rawStake = Number(req.body?.totalStakeNgn);
      if (!opportunityId) {
        res.status(400).json({ error: "Missing arbitrage opportunityId." });
        return;
      }
      if (!Number.isFinite(rawStake) || rawStake <= 0) {
        res.status(400).json({ error: "Enter a valid total stake greater than 0." });
        return;
      }
      const result = await bookSurebetSportyBetSide({
        opportunityId,
        totalStakeNgn: rawStake,
        todayWindow: resolveTodayWindow(req.body?.todayWindow),
      });
      await hydrateBookedHistoryStore();
      const historyRecord = recordSingleSurebetLegOnServer({
        bookmaker: "SportyBet",
        fixture: result.fixture,
        shareCode: result.shareCode,
        shareUrl: result.shareUrl,
        totalOdds: result.totalOdds,
        stakeNgn: result.totalSportyStakeNgn,
        legs: result.legs,
      });
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book SportyBet arbitrage leg.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.post("/api/surebet/book-bet9ja", async (req, res) => {
    try {
      const opportunityId =
        typeof req.body?.opportunityId === "string" ? req.body.opportunityId.trim() : "";
      const rawStake = Number(req.body?.totalStakeNgn);
      if (!opportunityId) {
        res.status(400).json({ error: "Missing arbitrage opportunityId." });
        return;
      }
      if (!Number.isFinite(rawStake) || rawStake <= 0) {
        res.status(400).json({ error: "Enter a valid total stake greater than 0." });
        return;
      }
      const result = await bookSurebetBet9jaSide({
        opportunityId,
        totalStakeNgn: rawStake,
        todayWindow: resolveTodayWindow(req.body?.todayWindow),
      });
      await hydrateBookedHistoryStore();
      const historyRecord = recordSingleSurebetLegOnServer({
        bookmaker: "Bet9ja",
        fixture: result.fixture,
        shareCode: result.shareCode,
        shareUrl: result.shareUrl,
        totalOdds: result.totalOdds,
        stakeNgn: result.totalBet9jaStakeNgn,
        legs: result.legs,
      });
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book Bet9ja arbitrage leg.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.post("/api/surebet/book-betpawa", async (req, res) => {
    try {
      const opportunityId =
        typeof req.body?.opportunityId === "string" ? req.body.opportunityId.trim() : "";
      const rawStake = Number(req.body?.totalStakeNgn);
      if (!opportunityId) {
        res.status(400).json({ error: "Missing arbitrage opportunityId." });
        return;
      }
      if (!Number.isFinite(rawStake) || rawStake <= 0) {
        res.status(400).json({ error: "Enter a valid total stake greater than 0." });
        return;
      }
      const result = await bookSurebetBetPawaSide({
        opportunityId,
        totalStakeNgn: rawStake,
        todayWindow: resolveTodayWindow(req.body?.todayWindow),
      });
      await hydrateBookedHistoryStore();
      const historyRecord = recordSingleSurebetLegOnServer({
        bookmaker: "betPawa",
        fixture: result.fixture,
        shareCode: result.shareCode,
        shareUrl: result.shareUrl,
        totalOdds: result.totalOdds,
        stakeNgn: result.totalBetPawaStakeNgn,
        legs: result.legs,
      });
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book betPawa arbitrage leg.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.post("/api/surebet/book-1xbet", async (req, res) => {
    try {
      const opportunityId =
        typeof req.body?.opportunityId === "string" ? req.body.opportunityId.trim() : "";
      const rawStake = Number(req.body?.totalStakeNgn);
      if (!opportunityId) {
        res.status(400).json({ error: "Missing arbitrage opportunityId." });
        return;
      }
      if (!Number.isFinite(rawStake) || rawStake <= 0) {
        res.status(400).json({ error: "Enter a valid total stake greater than 0." });
        return;
      }
      const result = await bookSurebet1xBetSide({
        opportunityId,
        totalStakeNgn: rawStake,
        todayWindow: resolveTodayWindow(req.body?.todayWindow),
      });
      await hydrateBookedHistoryStore();
      const historyRecord = recordSingleSurebetLegOnServer({
        bookmaker: "1xBet",
        fixture: result.fixture,
        shareCode: "",
        shareUrl: result.tickets[0]?.playUrl || "",
        totalOdds: result.tickets.map((t) => t.odds.toFixed(2)).join("/"),
        stakeNgn: result.total1xBetStakeNgn,
        legs: result.tickets.map((t) => ({
          outcomeLabel: t.outcomeLabel,
          odds: t.odds,
          playUrl: t.playUrl,
        })),
      });
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to generate 1xBet play ticket.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/back-to-lay", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const liveOnly = req.query.live === "1" || req.query.live === "true";
      const data = await scanBackToLayMarkets(forceRefresh, liveOnly);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan Back-to-Lay markets.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/back-to-lay/book", async (req, res) => {
    try {
      const pairId = typeof req.body?.pairId === "string" ? req.body.pairId.trim() : "";
      const backStakeNgn = Number(req.body?.backStakeNgn);
      const layStakeNgn = Number(req.body?.layStakeNgn);
      const includeHedge = req.body?.includeHedge === true;

      if (!pairId) {
        res.status(400).json({ error: "Missing Back-to-Lay pairId." });
        return;
      }
      if (!Number.isFinite(backStakeNgn) || backStakeNgn <= 0) {
        res.status(400).json({ error: "Enter a valid Back stake greater than 0." });
        return;
      }

      const result = await bookBackToLayPair({
        pairId,
        backStakeNgn,
        layStakeNgn: Number.isFinite(layStakeNgn) && layStakeNgn > 0 ? layStakeNgn : undefined,
        includeHedge,
        todayWindow: resolveTodayWindow(req.body?.todayWindow),
      });
      await hydrateBookedHistoryStore();
      const historyRecord = recordBackToLayBookingOnServer({
        stakeNgn: backStakeNgn,
        res: result,
      });
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book Back-to-Lay order.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/live-trading", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanLiveTradingSignals(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan live in-play markets.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/live-trading/trade", async (req, res) => {
    try {
      const predictionId =
        typeof req.body?.predictionId === "string" ? req.body.predictionId.trim() : "";
      const stakeNgn = Number(req.body?.stakeNgn) || 5000;
      if (!predictionId) {
        res.status(400).json({ error: "Missing predictionId." });
        return;
      }
      if (!Number.isFinite(stakeNgn) || stakeNgn <= 0) {
        res.status(400).json({ error: "Enter a valid stake greater than 0." });
        return;
      }
      const result = await executeLiveTradeBookAll({
        predictionId,
        stakeNgn,
      });
      await hydrateBookedHistoryStore();
      const historyRecord = recordLiveTradeBookingOnServer(result);
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to execute multi-book live trade.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.post("/api/vip/book-all", async (req, res) => {
    try {
      const rawPicks = Array.isArray(req.body?.picks) ? req.body.picks : [];
      const picks: VipCandidateInput[] = rawPicks
        .filter((p: unknown): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
        .map((p: Record<string, unknown>) => ({
          id: String(p.id ?? ""),
          homeTeam: String(p.homeTeam ?? ""),
          awayTeam: String(p.awayTeam ?? ""),
          leagueName: String(p.leagueName ?? ""),
          market: String(p.market ?? ""),
          selection: String(p.selection ?? ""),
          confidencePct: typeof p.confidencePct === "number" ? p.confidencePct : 65,
          isLive: Boolean(p.isLive),
          kickoffIso: typeof p.kickoffIso === "string" ? p.kickoffIso : undefined,
          kickoffDisplay: typeof p.kickoffDisplay === "string" ? p.kickoffDisplay : undefined,
        }))
        .filter((p: VipCandidateInput) => Boolean(p.homeTeam && p.awayTeam && p.selection));

      if (picks.length === 0) {
        res.status(400).json({ error: "No VIP picks provided to book." });
        return;
      }

      const rawMax = Number(req.body?.maxLegs);
      const maxLegs =
        Number.isFinite(rawMax) && rawMax >= 1 ? Math.min(15, Math.floor(rawMax)) : 5;
      const stakeNgn = Number(req.body?.stakeNgn) || 2000;
      const sourcePage =
        typeof req.body?.sourcePage === "string" ? req.body.sourcePage.trim() : "ACE TRADING VIP";
      const todayWindow = resolveTodayWindow(req.body?.todayWindow);

      const result = await bookVipPicksAcrossAllExchanges({
        picks,
        stakeNgn,
        sourcePage,
        maxLegs,
        todayWindow,
      });
      await hydrateBookedHistoryStore();
      const resolvedPageKey = resolveServerPageKey(sourcePage);
      const historyRecord = recordVipBookingOnServer({
        pageKey: resolvedPageKey,
        sourceLabel: sourcePage || `VIP Best ${maxLegs}`,
        result,
      });
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book VIP picks across all exchanges.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/fixed-trade", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanFixedTradeSuspects(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan fixed-trade anomaly alerts.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/fixed-trade/book", async (req, res) => {
    try {
      const suspectId =
        typeof req.body?.suspectId === "string" ? req.body.suspectId.trim() : "";
      const stakeNgn = Number(req.body?.stakeNgn) || 2000;
      if (!suspectId) {
        res.status(400).json({ error: "Missing suspectId." });
        return;
      }
      const scan = await scanFixedTradeSuspects(false);
      const suspect = scan.suspects.find((s) => s.id === suspectId);
      if (!suspect) {
        res.status(404).json({ error: "Flagged match expired. Re-scan FIXED-TRADE alerts." });
        return;
      }
      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      if (
        !isKickoffTodayOrLive(
          {
            kickoffIso: suspect.kickoffIso,
            kickoffDisplay: suspect.kickoffTime,
            isLive: suspect.isLive,
          },
          todayWindow,
        )
      ) {
        res.status(400).json({
          error: "Only today's games can be booked. Tomorrow fixtures are excluded.",
        });
        return;
      }
      const result = await bookVipPicksAcrossAllExchanges({
        picks: [
          {
            id: suspect.id,
            homeTeam: suspect.homeTeam,
            awayTeam: suspect.awayTeam,
            leagueName: suspect.league,
            market: suspect.suspectedMarket,
            selection: suspect.suspectedSelection,
            confidencePct: suspect.confidencePct,
            isLive: suspect.isLive,
            kickoffIso: suspect.kickoffIso,
            kickoffDisplay: suspect.kickoffTime,
          },
        ],
        stakeNgn,
        sourcePage: `FIXED-TRADE · ${suspect.fixture}`,
        maxLegs: 1,
        todayWindow,
      });
      await hydrateBookedHistoryStore();
      const historyRecord = recordVipBookingOnServer({
        pageKey: "fixed-trade",
        pageLabel: "FIXED-TRADE",
        sourceLabel: `Anomaly Alert (${suspect.riskTier})`,
        result,
      });
      await awaitBookedHistoryFlush();
      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book flagged trade across exchanges.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/confluence", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanConfluenceDesk(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan Confluence Desk consensus feeds.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/confluence/book", async (req, res) => {
    try {
      const itemIds: string[] = Array.isArray(req.body?.itemIds)
        ? req.body.itemIds.map((x: unknown) => String(x)).filter(Boolean)
        : typeof req.body?.itemId === "string" && req.body.itemId.trim()
          ? [req.body.itemId.trim()]
          : [];
      const stakeNgn = Number(req.body?.stakeNgn) || 2000;
      const sourceLabelInput =
        typeof req.body?.sourceLabel === "string" ? req.body.sourceLabel.trim() : "";

      if (itemIds.length === 0) {
        res.status(400).json({ error: "Select at least one today match to book." });
        return;
      }

      const scan = await scanConfluenceDesk(false);
      const itemById = new Map(scan.items.map((item) => [item.id, item]));
      const chosen = itemIds
        .map((id) => itemById.get(id))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (chosen.length === 0) {
        res.status(404).json({ error: "Selected Confluence matches expired. Re-scan desk." });
        return;
      }

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const todayChosen = chosen.filter((item) =>
        isKickoffTodayOrLive(
          {
            kickoffIso: item.kickoffIso,
            kickoffDisplay: item.kickoffTime,
            isLive: item.isLive,
          },
          todayWindow,
        ),
      );

      if (todayChosen.length === 0) {
        res.status(400).json({
          error: "Only today's games can be booked. Tomorrow fixtures are excluded.",
        });
        return;
      }

      const sourcePage =
        todayChosen.length === 1
          ? `CONFLUENCE-DESK · ${todayChosen[0].fixture}`
          : `CONFLUENCE-DESK (${todayChosen.length} Aligned)`;

      const result = await bookVipPicksAcrossAllExchanges({
        picks: todayChosen.map((item) => ({
          id: item.id,
          homeTeam: item.homeTeam,
          awayTeam: item.awayTeam,
          leagueName: item.league,
          market: item.market,
          selection: item.selection,
          confidencePct: item.confidencePct,
          isLive: item.isLive,
          kickoffIso: item.kickoffIso,
          kickoffDisplay: item.kickoffTime,
        })),
        stakeNgn,
        sourcePage,
        maxLegs: Math.min(15, todayChosen.length),
        todayWindow,
      });

      await hydrateBookedHistoryStore();
      const historyRecord = recordVipBookingOnServer({
        pageKey: "confluence",
        pageLabel: "CONFLUENCE-DESK",
        sourceLabel:
          sourceLabelInput ||
          (todayChosen.length === 1
            ? `${todayChosen[0].alignedEnginesCount}x Consensus (${todayChosen[0].tier})`
            : `Confluence ${todayChosen.length}-Leg Slip`),
        result,
      });
      await awaitBookedHistoryFlush();

      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book Confluence picks across exchanges.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/safe-compounder", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanSafeCompounderDesk(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan Safe Compounder markets.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/safe-compounder/book", async (req, res) => {
    try {
      const pickIds: string[] = Array.isArray(req.body?.pickIds)
        ? req.body.pickIds.map((x: unknown) => String(x)).filter(Boolean)
        : typeof req.body?.pickId === "string" && req.body.pickId.trim()
          ? [req.body.pickId.trim()]
          : [];
      const stakeNgn = Number(req.body?.stakeNgn) || 2000;
      const sourceLabelInput =
        typeof req.body?.sourceLabel === "string" ? req.body.sourceLabel.trim() : "";

      if (pickIds.length === 0) {
        res.status(400).json({ error: "Select at least one safe pick to book." });
        return;
      }

      const scan = await scanSafeCompounderDesk(false);
      const pickById = new Map(scan.picks.map((p) => [p.id, p]));
      const chosen = pickIds
        .map((id) => pickById.get(id))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (chosen.length === 0) {
        res.status(404).json({ error: "Selected Safe Compounder picks expired. Re-scan desk." });
        return;
      }

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const todayChosen = chosen.filter((pick) =>
        isKickoffTodayOrLive(
          {
            kickoffIso: pick.kickoffIso,
            kickoffDisplay: pick.kickoffTime,
            isLive: pick.isLive,
          },
          todayWindow,
        ),
      );

      if (todayChosen.length === 0) {
        res.status(400).json({
          error: "Only today's games can be booked. Tomorrow fixtures are excluded.",
        });
        return;
      }

      const sourcePage =
        todayChosen.length === 1
          ? `SAFE-COMPOUNDER-DESK · ${todayChosen[0].fixture}`
          : `SAFE-COMPOUNDER-DESK (${todayChosen.length} Legs)`;

      const result = await bookVipPicksAcrossAllExchanges({
        picks: todayChosen.map((pick) => ({
          id: pick.id,
          homeTeam: pick.homeTeam,
          awayTeam: pick.awayTeam,
          leagueName: pick.league,
          market: pick.market,
          selection: pick.selection,
          confidencePct: pick.confidencePct,
          isLive: pick.isLive,
          kickoffIso: pick.kickoffIso,
          kickoffDisplay: pick.kickoffTime,
        })),
        stakeNgn,
        sourcePage,
        maxLegs: Math.min(15, todayChosen.length),
        todayWindow,
      });

      await hydrateBookedHistoryStore();
      const historyRecord = recordVipBookingOnServer({
        pageKey: "safe-compounder",
        pageLabel: "SAFE-COMPOUNDER-DESK",
        sourceLabel:
          sourceLabelInput ||
          (todayChosen.length === 1
            ? `${todayChosen[0].categoryLabel} (${todayChosen[0].riskGrade})`
            : `Safe Compounder ${todayChosen.length}-Leg Slip`),
        result,
      });
      await awaitBookedHistoryFlush();

      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book Safe Compounder slip across exchanges.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/high-odds-alpha", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanHighOddsAlphaDesk(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan High-Odds Alpha markets.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/high-odds-alpha/book", async (req, res) => {
    try {
      const itemIds: string[] = Array.isArray(req.body?.itemIds)
        ? req.body.itemIds.map((x: unknown) => String(x)).filter(Boolean)
        : typeof req.body?.itemId === "string" && req.body.itemId.trim()
          ? [req.body.itemId.trim()]
          : [];
      const stakeNgn = Number(req.body?.stakeNgn) || 2000;
      const sourceLabelInput =
        typeof req.body?.sourceLabel === "string" ? req.body.sourceLabel.trim() : "";

      if (itemIds.length === 0) {
        res.status(400).json({ error: "Select at least one High-Odds Alpha pick to book." });
        return;
      }

      const scan = await scanHighOddsAlphaDesk(false);
      const itemById = new Map(scan.items.map((item) => [item.id, item]));
      const chosen = itemIds
        .map((id) => itemById.get(id))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (chosen.length === 0) {
        res.status(404).json({ error: "Selected High-Odds Alpha picks expired. Re-scan desk." });
        return;
      }

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const todayChosen = chosen.filter((item) =>
        isKickoffTodayOrLive(
          {
            kickoffIso: item.kickoffIso,
            kickoffDisplay: item.kickoffTime,
            isLive: item.isLive,
          },
          todayWindow,
        ),
      );

      if (todayChosen.length === 0) {
        res.status(400).json({
          error: "Only today's games can be booked. Tomorrow fixtures are excluded.",
        });
        return;
      }

      const result = await bookVipPicksAcrossAllExchanges({
        picks: todayChosen.map((item) => ({
          id: item.id,
          homeTeam: item.homeTeam,
          awayTeam: item.awayTeam,
          leagueName: item.league,
          market: item.market,
          selection: item.selection,
          confidencePct: item.winProbPct,
          isLive: item.isLive,
          kickoffIso: item.kickoffIso,
          kickoffDisplay: item.kickoffTime,
        })),
        stakeNgn,
        sourcePage:
          todayChosen.length === 1
            ? `HIGH-ODDS-ALPHA-DESK · ${todayChosen[0].fixture}`
            : `HIGH-ODDS-ALPHA-DESK (${todayChosen.length} Legs)`,
        maxLegs: Math.min(15, todayChosen.length),
        todayWindow,
      });

      await hydrateBookedHistoryStore();
      const historyRecord = recordVipBookingOnServer({
        pageKey: "high-odds-alpha",
        pageLabel: "HIGH-ODDS-ALPHA-DESK",
        sourceLabel:
          sourceLabelInput ||
          (todayChosen.length === 1
            ? `${todayChosen[0].categoryLabel} (${todayChosen[0].tier})`
            : `High-Odds Alpha ${todayChosen.length}-Leg`),
        result,
      });
      await awaitBookedHistoryFlush();

      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book High-Odds Alpha picks.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/value-edge", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanValueEdgeDesk(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan Value-Edge (+EV) markets.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/value-edge/book", async (req, res) => {
    try {
      const itemIds: string[] = Array.isArray(req.body?.itemIds)
        ? req.body.itemIds.map((x: unknown) => String(x)).filter(Boolean)
        : typeof req.body?.itemId === "string" && req.body.itemId.trim()
          ? [req.body.itemId.trim()]
          : [];
      const stakeNgn = Number(req.body?.stakeNgn) || 2000;
      const sourceLabelInput =
        typeof req.body?.sourceLabel === "string" ? req.body.sourceLabel.trim() : "";

      if (itemIds.length === 0) {
        res.status(400).json({ error: "Select at least one +EV pick to book." });
        return;
      }

      const scan = await scanValueEdgeDesk(false);
      const itemById = new Map(scan.items.map((item) => [item.id, item]));
      const chosen = itemIds
        .map((id) => itemById.get(id))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (chosen.length === 0) {
        res.status(404).json({ error: "Selected +EV picks expired. Re-scan Value-Edge desk." });
        return;
      }

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const todayChosen = chosen.filter((item) =>
        isKickoffTodayOrLive(
          {
            kickoffIso: item.kickoffIso,
            kickoffDisplay: item.kickoffTime,
            isLive: item.isLive,
          },
          todayWindow,
        ),
      );

      if (todayChosen.length === 0) {
        res.status(400).json({
          error: "Only today's games can be booked. Tomorrow fixtures are excluded.",
        });
        return;
      }

      const result = await bookVipPicksAcrossAllExchanges({
        picks: todayChosen.map((item) => ({
          id: item.id,
          homeTeam: item.homeTeam,
          awayTeam: item.awayTeam,
          leagueName: item.league,
          market: item.market,
          selection: item.selection,
          confidencePct: Math.round(item.fairProbPct),
          isLive: item.isLive,
          kickoffIso: item.kickoffIso,
          kickoffDisplay: item.kickoffTime,
        })),
        stakeNgn,
        sourcePage:
          todayChosen.length === 1
            ? `VALUE-EDGE-DESK · ${todayChosen[0].fixture}`
            : `VALUE-EDGE-DESK (${todayChosen.length} +EV)`,
        maxLegs: Math.min(15, todayChosen.length),
        todayWindow,
      });

      await hydrateBookedHistoryStore();
      const historyRecord = recordVipBookingOnServer({
        pageKey: "value-edge",
        pageLabel: "VALUE-EDGE-DESK",
        sourceLabel:
          sourceLabelInput ||
          (todayChosen.length === 1
            ? `+${todayChosen[0].edgePct.toFixed(1)}% EV (${todayChosen[0].tier})`
            : `Value-Edge ${todayChosen.length}-Leg`),
        result,
      });
      await awaitBookedHistoryFlush();

      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book Value-Edge picks.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/fast-settle", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanFastSettleDesk(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan Fast-Settle markets.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/fast-settle/book", async (req, res) => {
    try {
      const itemIds: string[] = Array.isArray(req.body?.itemIds)
        ? req.body.itemIds.map((x: unknown) => String(x)).filter(Boolean)
        : typeof req.body?.itemId === "string" && req.body.itemId.trim()
          ? [req.body.itemId.trim()]
          : [];
      const stakeNgn = Number(req.body?.stakeNgn) || 2000;
      const sourceLabelInput =
        typeof req.body?.sourceLabel === "string" ? req.body.sourceLabel.trim() : "";

      if (itemIds.length === 0) {
        res.status(400).json({ error: "Select at least one Fast-Settle pick to book." });
        return;
      }

      const scan = await scanFastSettleDesk(false);
      const itemById = new Map(scan.items.map((item) => [item.id, item]));
      const chosen = itemIds
        .map((id) => itemById.get(id))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (chosen.length === 0) {
        res.status(404).json({ error: "Selected Fast-Settle picks expired. Re-scan desk." });
        return;
      }

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const todayChosen = chosen.filter((item) =>
        isKickoffTodayOrLive(
          {
            kickoffIso: item.kickoffIso,
            kickoffDisplay: item.kickoffTime,
            isLive: item.isLive,
          },
          todayWindow,
        ),
      );

      if (todayChosen.length === 0) {
        res.status(400).json({
          error: "Only today's games can be booked. Tomorrow fixtures are excluded.",
        });
        return;
      }

      const result = await bookVipPicksAcrossAllExchanges({
        picks: todayChosen.map((item) => ({
          id: item.id,
          homeTeam: item.homeTeam,
          awayTeam: item.awayTeam,
          leagueName: item.league,
          market: item.market,
          selection: item.selection,
          confidencePct: item.confidencePct,
          isLive: item.isLive,
          kickoffIso: item.kickoffIso,
          kickoffDisplay: item.kickoffTime,
        })),
        stakeNgn,
        sourcePage:
          todayChosen.length === 1
            ? `FAST-SETTLE-DESK · ${todayChosen[0].fixture}`
            : `FAST-SETTLE-DESK (${todayChosen.length} Legs)`,
        maxLegs: Math.min(15, todayChosen.length),
        todayWindow,
      });

      await hydrateBookedHistoryStore();
      const historyRecord = recordVipBookingOnServer({
        pageKey: "fast-settle",
        pageLabel: "FAST-SETTLE-DESK",
        sourceLabel:
          sourceLabelInput ||
          (todayChosen.length === 1
            ? `${todayChosen[0].settleWindow} (${todayChosen[0].selection})`
            : `Fast-Settle ${todayChosen.length}-Leg`),
        result,
      });
      await awaitBookedHistoryFlush();

      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book Fast-Settle picks.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/ht-ft", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanHtFtDesk(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan HT/FT markets.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/ht-ft/book", async (req, res) => {
    try {
      const rawSelections: Array<{ itemId: string; code?: HtFtCode }> = Array.isArray(
        req.body?.selections,
      )
        ? req.body.selections
            .filter((s: unknown): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
            .map((s) => ({
              itemId: String(s.itemId ?? "").trim(),
              code: typeof s.code === "string" ? (s.code.trim() as HtFtCode) : undefined,
            }))
            .filter((s) => Boolean(s.itemId))
        : Array.isArray(req.body?.itemIds)
          ? req.body.itemIds
              .map((x: unknown) => ({ itemId: String(x).trim() }))
              .filter((s: { itemId: string }) => Boolean(s.itemId))
          : typeof req.body?.itemId === "string" && req.body.itemId.trim()
            ? [
                {
                  itemId: req.body.itemId.trim(),
                  code:
                    typeof req.body?.code === "string"
                      ? (req.body.code.trim() as HtFtCode)
                      : undefined,
                },
              ]
            : [];

      const stakeNgn = Number(req.body?.stakeNgn) || 2000;
      const sourceLabelInput =
        typeof req.body?.sourceLabel === "string" ? req.body.sourceLabel.trim() : "";

      if (rawSelections.length === 0) {
        res.status(400).json({ error: "Select at least one HT/FT pick to book." });
        return;
      }

      const scan = await scanHtFtDesk(false);
      const itemById = new Map(scan.items.map((item) => [item.id, item]));
      const chosen = rawSelections
        .map((sel) => {
          const base = itemById.get(sel.itemId);
          if (!base) return null;
          const cell = sel.code ? base.matrix9.find((c) => c.code === sel.code) : null;
          return {
            item: base,
            code: cell ? cell.code : base.code,
            selection: cell ? cell.selection : base.selection,
            probPct: cell ? cell.probPct : base.probPct,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (chosen.length === 0) {
        res.status(404).json({ error: "Selected HT/FT picks expired. Re-scan HT/FT desk." });
        return;
      }

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const todayChosen = chosen.filter((entry) =>
        isKickoffTodayOrLive(
          {
            kickoffIso: entry.item.kickoffIso,
            kickoffDisplay: entry.item.kickoffTime,
            isLive: entry.item.isLive,
          },
          todayWindow,
        ),
      );

      if (todayChosen.length === 0) {
        res.status(400).json({
          error: "Only today's games can be booked. Tomorrow fixtures are excluded.",
        });
        return;
      }

      const result = await bookVipPicksAcrossAllExchanges({
        picks: todayChosen.map((entry) => ({
          id: `${entry.item.id}-${entry.code.replace("/", "")}`,
          homeTeam: entry.item.homeTeam,
          awayTeam: entry.item.awayTeam,
          leagueName: entry.item.league,
          market: "HT/FT",
          selection: entry.selection,
          confidencePct: Math.round(entry.probPct),
          isLive: entry.item.isLive,
          kickoffIso: entry.item.kickoffIso,
          kickoffDisplay: entry.item.kickoffTime,
        })),
        stakeNgn,
        sourcePage:
          todayChosen.length === 1
            ? `HT-FT-DESK · ${todayChosen[0].item.fixture} (${todayChosen[0].code})`
            : `HT-FT-DESK (${todayChosen.length} Legs)`,
        maxLegs: Math.min(15, todayChosen.length),
        todayWindow,
      });

      await hydrateBookedHistoryStore();
      const historyRecord = recordVipBookingOnServer({
        pageKey: "ht-ft",
        pageLabel: "HT-FT-DESK",
        sourceLabel:
          sourceLabelInput ||
          (todayChosen.length === 1
            ? `HT/FT (${todayChosen[0].code})`
            : `HT/FT ${todayChosen.length}-Leg Combo`),
        result,
      });
      await awaitBookedHistoryFlush();

      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book HT/FT picks.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/correct-score", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanCorrectScoreDesk(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan Correct Score markets.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/correct-score/book", async (req, res) => {
    try {
      const rawSelections: Array<{ itemId: string; score?: string }> = Array.isArray(
        req.body?.selections,
      )
        ? req.body.selections
            .filter((s: unknown): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
            .map((s) => ({
              itemId: String(s.itemId ?? "").trim(),
              score: typeof s.score === "string" ? s.score.trim() : undefined,
            }))
            .filter((s) => Boolean(s.itemId))
        : typeof req.body?.itemId === "string" && Array.isArray(req.body?.scores)
          ? req.body.scores
              .map((sc: unknown) => ({
                itemId: String(req.body.itemId).trim(),
                score: String(sc).trim(),
              }))
              .filter((s: { itemId: string; score: string }) => Boolean(s.itemId && s.score))
          : Array.isArray(req.body?.itemIds)
            ? req.body.itemIds
                .map((x: unknown) => ({ itemId: String(x).trim() }))
                .filter((s: { itemId: string }) => Boolean(s.itemId))
            : [];

      const stakeNgn = Number(req.body?.stakeNgn) || 2000;
      const sourceLabelInput =
        typeof req.body?.sourceLabel === "string" ? req.body.sourceLabel.trim() : "";

      if (rawSelections.length === 0) {
        res.status(400).json({ error: "Select at least one Correct Score pick to book." });
        return;
      }

      const scan = await scanCorrectScoreDesk(false);
      const itemById = new Map(scan.items.map((item) => [item.id, item]));
      const chosen = rawSelections
        .map((sel) => {
          const base = itemById.get(sel.itemId);
          if (!base) return null;
          const cell = sel.score ? base.scores12.find((c) => c.score === sel.score) : null;
          return {
            item: base,
            score: cell ? cell.score : base.topScore,
            probPct: cell ? cell.probPct : base.topProbPct,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (chosen.length === 0) {
        res.status(404).json({ error: "Selected Correct Score picks expired. Re-scan desk." });
        return;
      }

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const todayChosen = chosen.filter((entry) =>
        isKickoffTodayOrLive(
          {
            kickoffIso: entry.item.kickoffIso,
            kickoffDisplay: entry.item.kickoffTime,
            isLive: entry.item.isLive,
          },
          todayWindow,
        ),
      );

      if (todayChosen.length === 0) {
        res.status(400).json({
          error: "Only today's games can be booked. Tomorrow fixtures are excluded.",
        });
        return;
      }

      const allowDup =
        new Set(todayChosen.map((c) => c.item.id)).size < todayChosen.length;

      const result = await bookVipPicksAcrossAllExchanges({
        picks: todayChosen.map((entry) => ({
          id: `${entry.item.id}-${entry.score.replace(":", "-")}`,
          homeTeam: entry.item.homeTeam,
          awayTeam: entry.item.awayTeam,
          leagueName: entry.item.league,
          market: "Correct Score",
          selection: `Correct Score ${entry.score}`,
          confidencePct: Math.round(entry.probPct),
          isLive: entry.item.isLive,
          kickoffIso: entry.item.kickoffIso,
          kickoffDisplay: entry.item.kickoffTime,
        })),
        stakeNgn,
        sourcePage:
          todayChosen.length === 1
            ? `CORRECT-SCORE-DESK · ${todayChosen[0].item.fixture} (${todayChosen[0].score})`
            : `CORRECT-SCORE-DESK (${todayChosen.length} Scores)`,
        maxLegs: Math.min(15, todayChosen.length),
        todayWindow,
        allowDuplicateFixtures: allowDup,
      });

      await hydrateBookedHistoryStore();
      const historyRecord = recordVipBookingOnServer({
        pageKey: "correct-score",
        pageLabel: "CORRECT-SCORE-DESK",
        sourceLabel:
          sourceLabelInput ||
          (todayChosen.length === 1
            ? `Correct Score (${todayChosen[0].score})`
            : allowDup
              ? `Score Dutch (${todayChosen.map((c) => c.score).join(", ")})`
              : `Correct Score ${todayChosen.length}-Leg`),
        result,
      });
      await awaitBookedHistoryFlush();

      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book Correct Score picks.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/combo-edge", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanComboEdgeDesk(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan Combo Sweet-Spot markets.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/combo-edge/book", async (req, res) => {
    try {
      const itemIds: string[] = Array.isArray(req.body?.itemIds)
        ? req.body.itemIds.map((x: unknown) => String(x))
        : typeof req.body?.itemId === "string"
          ? [req.body.itemId]
          : [];
      const stakeNgn = Number(req.body?.stakeNgn) || 2000;
      const sourceLabelInput =
        typeof req.body?.sourceLabel === "string" ? req.body.sourceLabel.trim() : "";

      if (itemIds.length === 0) {
        res.status(400).json({ error: "Select at least one Combo pick to book." });
        return;
      }

      const scan = await scanComboEdgeDesk(false);
      const itemById = new Map(scan.items.map((item) => [item.id, item]));
      const chosen = itemIds
        .map((id) => itemById.get(id))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (chosen.length === 0) {
        res.status(404).json({ error: "Selected Combo picks expired. Re-scan desk." });
        return;
      }

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const todayChosen = chosen.filter((item) =>
        isKickoffTodayOrLive(
          {
            kickoffIso: item.kickoffIso,
            kickoffDisplay: item.kickoffTime,
            isLive: item.isLive,
          },
          todayWindow,
        ),
      );

      if (todayChosen.length === 0) {
        res.status(400).json({
          error: "Only today's games can be booked. Tomorrow fixtures are excluded.",
        });
        return;
      }

      const result = await bookVipPicksAcrossAllExchanges({
        picks: todayChosen.map((item) => ({
          id: item.id,
          homeTeam: item.homeTeam,
          awayTeam: item.awayTeam,
          leagueName: item.league,
          market: item.market,
          selection: item.selection,
          confidencePct: Math.round(item.probPct),
          isLive: item.isLive,
          kickoffIso: item.kickoffIso,
          kickoffDisplay: item.kickoffTime,
        })),
        stakeNgn,
        sourcePage:
          todayChosen.length === 1
            ? `COMBO-EDGE-DESK · ${todayChosen[0].fixture}`
            : `COMBO-EDGE-DESK (${todayChosen.length} Legs)`,
        maxLegs: Math.min(15, todayChosen.length),
        todayWindow,
      });

      await hydrateBookedHistoryStore();
      const historyRecord = recordVipBookingOnServer({
        pageKey: "combo-edge",
        pageLabel: "COMBO-EDGE-DESK",
        sourceLabel:
          sourceLabelInput ||
          (todayChosen.length === 1
            ? `${todayChosen[0].categoryLabel} (${todayChosen[0].selection})`
            : `Combo Sweet-Spot ${todayChosen.length}-Leg`),
        result,
      });
      await awaitBookedHistoryFlush();

      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book Combo Sweet-Spot picks.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/corners-cards", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanCornersCardsDesk(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan Corners & Cards markets.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/corners-cards/book", async (req, res) => {
    try {
      const itemIds: string[] = Array.isArray(req.body?.itemIds)
        ? req.body.itemIds.map((x: unknown) => String(x))
        : typeof req.body?.itemId === "string"
          ? [req.body.itemId]
          : [];
      const stakeNgn = Number(req.body?.stakeNgn) || 2000;
      const sourceLabelInput =
        typeof req.body?.sourceLabel === "string" ? req.body.sourceLabel.trim() : "";

      if (itemIds.length === 0) {
        res.status(400).json({ error: "Select at least one Corners or Cards pick to book." });
        return;
      }

      const scan = await scanCornersCardsDesk(false);
      const itemById = new Map(scan.items.map((item) => [item.id, item]));
      const chosen = itemIds
        .map((id) => itemById.get(id))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (chosen.length === 0) {
        res.status(404).json({ error: "Selected Corners/Cards picks expired. Re-scan desk." });
        return;
      }

      const todayWindow = resolveTodayWindow(req.body?.todayWindow);
      const todayChosen = chosen.filter((item) =>
        isKickoffTodayOrLive(
          {
            kickoffIso: item.kickoffIso,
            kickoffDisplay: item.kickoffTime,
            isLive: item.isLive,
          },
          todayWindow,
        ),
      );

      if (todayChosen.length === 0) {
        res.status(400).json({
          error: "Only today's games can be booked. Tomorrow fixtures are excluded.",
        });
        return;
      }

      const result = await bookVipPicksAcrossAllExchanges({
        picks: todayChosen.map((item) => ({
          id: item.id,
          homeTeam: item.homeTeam,
          awayTeam: item.awayTeam,
          leagueName: item.league,
          market: item.market,
          selection: item.selection,
          confidencePct: Math.round(item.probPct),
          isLive: item.isLive,
          kickoffIso: item.kickoffIso,
          kickoffDisplay: item.kickoffTime,
        })),
        stakeNgn,
        sourcePage:
          todayChosen.length === 1
            ? `CORNERS-CARDS-DESK · ${todayChosen[0].fixture}`
            : `CORNERS-CARDS-DESK (${todayChosen.length} Legs)`,
        maxLegs: Math.min(15, todayChosen.length),
        todayWindow,
      });

      await hydrateBookedHistoryStore();
      const historyRecord = recordVipBookingOnServer({
        pageKey: "corners-cards",
        pageLabel: "CORNERS-CARDS-DESK",
        sourceLabel:
          sourceLabelInput ||
          (todayChosen.length === 1
            ? `${todayChosen[0].categoryLabel} (${todayChosen[0].selection})`
            : `Corners & Cards ${todayChosen.length}-Leg`),
        result,
      });
      await awaitBookedHistoryFlush();

      res.json({ ...result, historyRecord });
    } catch (error) {
      const errWithCode = error as Error & { statusCode?: number; status?: number };
      const statusCode =
        errWithCode.statusCode ??
        (typeof errWithCode.status === "number" && errWithCode.status >= 400
          ? errWithCode.status
          : 500);
      const message =
        error instanceof Error ? error.message : "Failed to book Corners & Cards picks.";
      res.status(statusCode).json({ error: message });
    }
  });

  app.get("/api/ledger/settlements", async (_req, res) => {
    try {
      await hydrateLedgerStore();
      res.json({ records: listSettlements() });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load ledger settlements.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/ledger/settlements", async (req, res) => {
    try {
      const clean = sanitizeSettlementInput(req.body);
      if (!clean) {
        res.status(400).json({ error: "Invalid settlement payload." });
        return;
      }
      await hydrateLedgerStore();
      const saved = upsertSettlement(clean);
      await awaitLedgerFlush();
      res.json({ record: saved });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to save trade settlement.";
      res.status(500).json({ error: message });
    }
  });

  app.delete("/api/ledger/settlements/:tradeId", async (req, res) => {
    try {
      const rawId = typeof req.params.tradeId === "string" ? req.params.tradeId.trim() : "";
      const id = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
      if (!id || id !== rawId) {
        res.status(400).json({ error: "Invalid trade ID." });
        return;
      }
      await hydrateLedgerStore();
      const deleted = deleteSettlement(id);
      await awaitLedgerFlush();
      res.json({ ok: true, deleted });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to reset trade settlement.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/ledger/auto-settle", async (req, res) => {
    try {
      await Promise.all([hydrateBookedHistoryStore(), hydrateLedgerStore()]);
      const clientRecords = Array.isArray(req.body?.records)
        ? req.body.records
            .map((r: unknown) => sanitizeBookedTradeRecord(r))
            .filter(
              (
                r: ReturnType<typeof sanitizeBookedTradeRecord>,
              ): r is NonNullable<typeof r> => Boolean(r),
            )
        : [];
      const serverRecords = listBookedTrades();
      const mergedMap = new Map(serverRecords.map((r) => [r.id, r]));
      for (const r of clientRecords) {
        if (!mergedMap.has(r.id)) mergedMap.set(r.id, r);
      }
      const out = await autoSettleBookedTrades(Array.from(mergedMap.values()));
      await awaitLedgerFlush();
      res.json(out);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to auto-settle finished fixtures.";
      res.status(502).json({ error: message });
    }
  });

  app.get("/api/virtual-desk", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanBetPawaVirtualDesk({ forceRefresh });
      res.setHeader("Cache-Control", "no-store");
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load virtual sports analytics.";
      res.status(502).json({ error: message });
    }
  });

  app.get("/api/virtual-desk/results-history", (req, res) => {
    try {
      const rawKey = typeof req.query.matchday === "string" ? req.query.matchday.trim() : "";
      if (rawKey && !/^[a-zA-Z0-9:_-]{1,64}$/.test(rawKey)) {
        res.status(400).json({ error: "Invalid matchday parameter." });
        return;
      }
      const data = getVirtualResultsHistoryByMatchday(rawKey || undefined);
      res.setHeader("Cache-Control", "no-store");
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load matchday history.";
      res.status(500).json({ error: message });
    }
  });

  app.get("/api/book-engine/audit", (req, res) => {
    try {
      const rawProvider = String(req.query.provider ?? "pawa").trim().toLowerCase();
      if (rawProvider !== "pawa" && rawProvider !== "bang") {
        res.status(400).json({ error: "Invalid provider parameter. Use 'pawa' or 'bang'." });
        return;
      }
      const report =
        rawProvider === "bang" ? getBangBookAuditReport() : getPawaBookAuditReport();
      res.setHeader("Cache-Control", "no-store");
      res.json(report);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to compute engine audit report.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/virtual-desk/scan-more", async (req, res) => {
    try {
      const rawExtra = Number(req.body?.extraPastRounds);
      const extraPastRounds = Number.isFinite(rawExtra)
        ? Math.min(18, Math.max(1, Math.round(rawExtra)))
        : 6;
      const data = await scanBetPawaVirtualDesk({
        forceRefresh: true,
        extraPastRounds,
      });
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to scan additional virtual rounds.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/virtual-desk/book", async (req, res) => {
    try {
      const rawMarket = String(req.body?.marketKey ?? "ALL_MARKETS_HIGH_HIT").trim();
      const marketKey: VirtualMarketOption = isValidVirtualMarket(rawMarket)
        ? rawMarket
        : "ALL_MARKETS_HIGH_HIT";
      const rawCount = Number(req.body?.count);
      const count = Number.isFinite(rawCount) ? Math.min(30, Math.max(1, Math.round(rawCount))) : 5;
      const rawStake = Number(req.body?.stakeNgn);
      const stakeNgn =
        Number.isFinite(rawStake) && rawStake > 0 ? Math.min(100_000_000, rawStake) : 1000;
      const rawMinOdds = Number(req.body?.minOdds);
      const minOdds = Number.isFinite(rawMinOdds) ? Math.min(50, Math.max(1.01, rawMinOdds)) : 1.01;
      const rawMinProb = Number(req.body?.minProbPct);
      const minProbPct = Number.isFinite(rawMinProb) ? Math.min(99, Math.max(0, rawMinProb)) : 0;
      const leagueId = typeof req.body?.leagueId === "string" ? req.body.leagueId.trim() : undefined;
      const sourceLabel =
        typeof req.body?.sourceLabel === "string" ? req.body.sourceLabel.trim().slice(0, 120) : undefined;
      const eventIds = Array.isArray(req.body?.eventIds)
        ? req.body.eventIds.map((x: unknown) => String(x)).filter(Boolean).slice(0, 30)
        : undefined;
      const ignoreOdds = req.body?.ignoreOdds === true;
      const customSelections = Array.isArray(req.body?.customSelections)
        ? req.body.customSelections
            .filter(
              (x: unknown): x is { eventId: string; marketKey: string } =>
                Boolean(x && typeof x === "object"),
            )
            .slice(0, 30)
            .map((x: { eventId: string; marketKey: string }) => ({
              eventId: String(x.eventId),
              marketKey: isValidVirtualMarket(String(x.marketKey))
                ? (String(x.marketKey) as VirtualMarketOption)
                : marketKey,
            }))
        : undefined;

      const rawMeta = req.body?.book100Meta;
      const book100Meta =
        rawMeta && typeof rawMeta === "object"
          ? {
              roundId: String((rawMeta as Record<string, unknown>).roundId ?? "").trim(),
              roundName: String((rawMeta as Record<string, unknown>).roundName ?? "").trim(),
              startTimeIso: String((rawMeta as Record<string, unknown>).startTimeIso ?? "").trim(),
              winProbPct: Number((rawMeta as Record<string, unknown>).winProbPct) || 0,
              mode:
                (rawMeta as Record<string, unknown>).mode === "big"
                  ? ("big" as const)
                  : ("low" as const),
              targetOdds: (() => {
                const n = Number((rawMeta as Record<string, unknown>).targetOdds);
                return n === 2 || n === 3 || n === 4 || n === 5 || n === 10 || n === 20 || n === 50 || n === 100
                  ? (n as 2 | 3 | 4 | 5 | 10 | 20 | 50 | 100)
                  : (100 as const);
              })(),
              variant:
                (rawMeta as Record<string, unknown>).variant === "over35"
                  ? ("over35" as const)
                  : undefined,
              legs: Array.isArray((rawMeta as Record<string, unknown>).legs)
                ? ((rawMeta as Record<string, unknown>).legs as unknown[])
                    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
                    .slice(0, 30)
                    .map((x) => ({
                      matchId: String(x.matchId ?? "").trim(),
                      marketId: String(x.marketId ?? "").trim(),
                      outcomeId: String(x.outcomeId ?? "").trim(),
                      specifiers: typeof x.specifiers === "string" ? x.specifiers.slice(0, 80) : "",
                      label: typeof x.label === "string" ? x.label.slice(0, 120) : "",
                      fixture: typeof x.fixture === "string" ? x.fixture.slice(0, 140) : "",
                      leagueName: typeof x.leagueName === "string" ? x.leagueName.slice(0, 80) : "",
                      odds: typeof x.odds === "number" && Number.isFinite(x.odds) ? x.odds : 1,
                      roundId: typeof x.roundId === "string" ? x.roundId.slice(0, 60) : undefined,
                      startTimeIso:
                        typeof x.startTimeIso === "string" ? x.startTimeIso.slice(0, 60) : undefined,
                    }))
                : undefined,
              totalOdds: Number((rawMeta as Record<string, unknown>).totalOdds) || undefined,
            }
          : undefined;

      const result = await bookVirtualSelections({
        marketKey,
        count,
        stakeNgn,
        minOdds,
        minProbPct,
        ignoreOdds,
        leagueId,
        eventIds,
        customSelections,
        sourceLabel,
        book100Meta: book100Meta && book100Meta.roundId ? book100Meta : undefined,
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to prepare virtual slip.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/virtual-desk/grade", async (req, res) => {
    try {
      await hydrateBookedHistoryStore();
      const serverRecords = listBookedTrades("virtual-desk");
      const clientRecords = Array.isArray(req.body?.records)
        ? req.body.records
            .map((r: unknown) => sanitizeBookedTradeRecord(r))
            .filter(
              (
                r: ReturnType<typeof sanitizeBookedTradeRecord>,
              ): r is NonNullable<typeof r> => Boolean(r && r.pageKey === "virtual-desk"),
            )
        : [];
      const mergedMap = new Map(serverRecords.map((r) => [r.id, r]));
      for (const r of clientRecords) {
        if (!mergedMap.has(r.id)) mergedMap.set(r.id, r);
      }
      const result = await gradeVirtualBookedRecords(Array.from(mergedMap.values()));
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to grade settled virtual slips.";
      res.status(502).json({ error: message });
    }
  });

  app.get("/api/booked-history", async (req, res) => {
    try {
      const rawPageKey = typeof req.query.pageKey === "string" ? req.query.pageKey.trim() : "";
      if (rawPageKey && !isValidPageKey(rawPageKey)) {
        res.status(400).json({ error: "Invalid pageKey parameter." });
        return;
      }
      await hydrateBookedHistoryStore();
      const pageKey = rawPageKey && isValidPageKey(rawPageKey) ? rawPageKey : null;
      const records = listBookedTrades(pageKey);
      res.json({ records, count: records.length });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load booked trade history.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/booked-history", async (req, res) => {
    try {
      const sanitized = sanitizeBookedTradeRecord(req.body);
      if (!sanitized) {
        res.status(400).json({ error: "Invalid booked trade payload." });
        return;
      }
      await hydrateBookedHistoryStore();
      const saved = saveBookedTrade(sanitized);
      await awaitBookedHistoryFlush();
      res.status(201).json({ record: saved });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to save booked trade history.";
      res.status(500).json({ error: message });
    }
  });

  app.delete("/api/booked-history/:id", async (req, res) => {
    try {
      const rawId = typeof req.params.id === "string" ? req.params.id.trim() : "";
      const id = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
      if (!id || id !== rawId) {
        res.status(400).json({ error: "Invalid booked trade ID." });
        return;
      }
      await hydrateBookedHistoryStore();
      const deleted = deleteBookedTrade(id);
      await awaitBookedHistoryFlush();
      res.json({ ok: true, deleted });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to delete booked trade record.";
      res.status(500).json({ error: message });
    }
  });

  app.get("/api/bang-lab", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const data = await scanBangLab(forceRefresh);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load BANG LAB feed.";
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/bang-lab/book", async (req, res) => {
    try {
      const rawLegs = Array.isArray(req.body?.legs) ? req.body.legs : [];
      const sanitizedLegs = rawLegs
        .filter((x: unknown): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .slice(0, 40)
        .map((x: Record<string, unknown>) => ({
          matchId: String(x.matchId ?? "").trim(),
          marketId: String(x.marketId ?? "").trim(),
          outcomeId: String(x.outcomeId ?? "").trim(),
          specifiers: typeof x.specifiers === "string" ? x.specifiers.slice(0, 80) : "",
          label: typeof x.label === "string" ? x.label.slice(0, 80) : "",
          fixture: typeof x.fixture === "string" ? x.fixture.slice(0, 120) : "",
          leagueName: typeof x.leagueName === "string" ? x.leagueName.slice(0, 80) : "",
          odds: typeof x.odds === "number" && Number.isFinite(x.odds) ? x.odds : undefined,
        }))
        .filter(
          (x: { matchId: string; marketId: string; outcomeId: string }) =>
            Boolean(x.matchId && x.marketId && x.outcomeId),
        );

      if (sanitizedLegs.length === 0) {
        res.status(400).json({ error: "Select at least one match to book on Bangbet." });
        return;
      }

      const minTotalOdds =
        typeof req.body?.minTotalOdds === "number" &&
        Number.isFinite(req.body.minTotalOdds) &&
        req.body.minTotalOdds > 1
          ? req.body.minTotalOdds
          : undefined;

      const rawMeta = req.body?.book100Meta;
      const book100Meta =
        rawMeta && typeof rawMeta === "object"
          ? {
              roundId:
                typeof rawMeta.roundId === "string"
                  ? rawMeta.roundId.slice(0, 60)
                  : undefined,
              roundName:
                typeof rawMeta.roundName === "string"
                  ? rawMeta.roundName.slice(0, 40)
                  : undefined,
              startTimeIso:
                typeof rawMeta.startTimeIso === "string"
                  ? rawMeta.startTimeIso.slice(0, 40)
                  : undefined,
              winProbPct:
                typeof rawMeta.winProbPct === "number" &&
                Number.isFinite(rawMeta.winProbPct)
                  ? rawMeta.winProbPct
                  : undefined,
              mode:
                rawMeta.mode === "big"
                  ? ("big" as const)
                  : ("low" as const),
              targetOdds:
                typeof rawMeta.targetOdds === "number" &&
                [2, 5, 10, 20, 50, 100].includes(rawMeta.targetOdds)
                  ? (rawMeta.targetOdds as 2 | 5 | 10 | 20 | 50 | 100)
                  : undefined,
              variant:
                rawMeta.variant === "over35"
                  ? ("over35" as const)
                  : undefined,
            }
          : undefined;

      const result = await bookBangSelections(sanitizedLegs, minTotalOdds, book100Meta);
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to create Bangbet booking code.";
      res.status(502).json({ error: message });
    }
  });

  app.get("/api/autobook/status", async (req, res) => {
    try {
      const raw =
        typeof req.query.provider === "string" ? req.query.provider.trim().toLowerCase() : "";
      if (raw === "pawa" || raw === "bang") {
        res.json(await getAutoBookStatusAsync(raw));
        return;
      }
      const [pawa, bang] = await Promise.all([
        getAutoBookStatusAsync("pawa"),
        getAutoBookStatusAsync("bang"),
      ]);
      res.json({ pawa, bang });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load AutoBook status.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/autobook/toggle", async (req, res) => {
    try {
      const rawProvider =
        typeof req.body?.provider === "string" ? req.body.provider.trim().toLowerCase() : "";
      if (rawProvider !== "pawa" && rawProvider !== "bang") {
        res.status(400).json({ error: "Invalid provider. Expected 'pawa' or 'bang'." });
        return;
      }
      if (typeof req.body?.enabled !== "boolean") {
        res.status(400).json({ error: "Invalid enabled flag. Expected boolean." });
        return;
      }
      const status = await setAutoBookEnabledAsync(rawProvider, req.body.enabled, {
        targetOdds: req.body?.targetOdds,
        mode: req.body?.mode,
        stakeAmount: req.body?.stakeAmount,
        refreshFirst: req.body?.refreshFirst !== false,
      });
      res.json(status);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to toggle AutoBook.";
      res.status(500).json({ error: message });
    }
  });

  const handleCronTick = async (req: express.Request, res: express.Response) => {
    const auth = authorizeCronRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }

    const rawProvider =
      req.query.provider ?? (req.body && typeof req.body === "object" ? req.body.provider : undefined);
    let provider: "pawa" | "bang" | "all" = "all";
    if (typeof rawProvider === "string" && rawProvider.trim()) {
      const cleaned = rawProvider.trim().toLowerCase();
      if (cleaned !== "pawa" && cleaned !== "bang" && cleaned !== "all") {
        res.status(400).json({ error: "Invalid provider. Expected 'pawa', 'bang', or 'all'." });
        return;
      }
      provider = cleaned;
    } else if (rawProvider !== undefined && rawProvider !== null) {
      res.status(400).json({ error: "Invalid provider parameter." });
      return;
    }

    const rawForce =
      req.query.force ?? (req.body && typeof req.body === "object" ? req.body.force : undefined);
    let force = false;
    if (typeof rawForce === "boolean") {
      force = rawForce;
    } else if (typeof rawForce === "string" && rawForce.trim()) {
      const cleaned = rawForce.trim().toLowerCase();
      if (cleaned === "true" || cleaned === "1") {
        force = true;
      } else if (cleaned === "false" || cleaned === "0") {
        force = false;
      } else {
        res.status(400).json({ error: "Invalid force flag. Expected boolean." });
        return;
      }
    } else if (rawForce !== undefined && rawForce !== null) {
      res.status(400).json({ error: "Invalid force parameter." });
      return;
    }

    try {
      const result = await runAutoBookCronTick({ provider, force });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to run AutoBook cron tick.";
      res.status(500).json({ ok: false, error: message });
    }
  };

  app.get("/api/autobook/tick", handleCronTick);
  app.post("/api/autobook/tick", handleCronTick);
  app.get("/api/cron/autobook", handleCronTick);
  app.post("/api/cron/autobook", handleCronTick);

  return app;
}
