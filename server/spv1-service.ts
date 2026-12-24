import fs from "node:fs";
import path from "node:path";
import type {
  HtFtCode,
  VirtualPreMatchPattern,
  VirtualPreMatchTraits,
  VirtualUpcomingMatch,
} from "../src/lib/virtual-api.ts";
import {
  buildHistoryRatings,
  buildPoissonFromLambdas,
  buildSpvPatterns,
  H2H_PRIOR,
  H2H_WEIGHT,
  parseScorePair,
  solveMarketLambdas,
  SPORTY_BASE,
  SPORTY_HEADERS,
  toHtFtCode,
  toResultCode,
  VENUE_BLEND,
  type SpvLeagueStat,
  type SpvLiveMatch,
  type SpvSettledMatch,
  type SpvTrainingSummary,
} from "./spv-service.ts";

const ESOCCER_SPORT_ID = "sr:sport:137";
const HISTORY_FILE = path.resolve(process.cwd(), "data", "spv1-virtual-history.json");
const CACHE_TTL_MS = 60_000;
const COLLECT_INTERVAL_MS = 120_000;

interface Spv1Store {
  version: 1;
  lastCollectedAt: string | null;
  snapshots: Record<
    string,
    {
      estimateStartTime: number;
      odds1X2: { home: number; draw: number; away: number } | null;
      oddsOu25: { over: number; under: number } | null;
    }
  >;
  settled: Record<string, SpvSettledMatch>;
}

export interface Spv1MatchLinkMeta {
  categoryName: string;
  tournamentName: string;
  matchUrl: string;
}

export interface Spv1DeskResponse {
  fetchedAt: string;
  cached: boolean;
  hubUrl: string;
  rateLimited: boolean;
  training: SpvTrainingSummary;
  leagues: SpvLeagueStat[];
  upcomingMatches: VirtualUpcomingMatch[];
  liveMatches: SpvLiveMatch[];
  settledMatches: SpvSettledMatch[];
  preMatchPatterns: VirtualPreMatchPattern[];
  matchLinks: Record<string, Spv1MatchLinkMeta>;
}

let storeLoaded = false;
let store: Spv1Store = {
  version: 1,
  lastCollectedAt: null,
  snapshots: {},
  settled: {},
};
let deskCache: { expiresAt: number; data: Spv1DeskResponse } | null = null;
let collectorStarted = false;
const liveBuffer = new Map<string, SpvLiveMatch>();

function ensureStoreLoaded() {
  if (storeLoaded) return;
  storeLoaded = true;
  try {
    if (!fs.existsSync(HISTORY_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8")) as Partial<Spv1Store>;
    if (raw && typeof raw === "object") {
      store = {
        version: 1,
        lastCollectedAt: typeof raw.lastCollectedAt === "string" ? raw.lastCollectedAt : null,
        snapshots: raw.snapshots && typeof raw.snapshots === "object" ? raw.snapshots : {},
        settled: raw.settled && typeof raw.settled === "object" ? raw.settled : {},
      };
    }
  } catch {
    // Fresh empty store on unreadable JSON
  }
}

function persistStore() {
  try {
    const dir = path.dirname(HISTORY_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    // Prune snapshots older than 18 hours so file stays small
    const cutoff = Date.now() - 18 * 3600_000;
    for (const [k, v] of Object.entries(store.snapshots)) {
      if (v.estimateStartTime < cutoff && !store.settled[k]) {
        delete store.snapshots[k];
      }
    }
    const keys = Object.keys(store.settled);
    if (keys.length > 15_000) {
      keys
        .sort((a, b) => store.settled[a].estimateStartTime - store.settled[b].estimateStartTime)
        .slice(0, keys.length - 12_000)
        .forEach((k) => delete store.settled[k]);
    }
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(store));
  } catch {
    // Non-fatal disk write error
  }
}

function toSlug(s: string): string {
  return s
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^A-Za-z0-9_\-()]/g, "");
}

function buildEsoccerMatchUrl(categoryName: string, tournamentName: string, eventId: string): string {
  const cat = encodeURIComponent(toSlug(categoryName || "Virtual_eComp"));
  const trn = encodeURIComponent(toSlug(tournamentName || "League"));
  return `https://www.sportybet.com/ng/sport/eSoccer/${cat}/${trn}/${encodeURIComponent(eventId)}`;
}

function finalizeLiveMatchesIntoStore(currentLiveIds: Set<string>): number {
  let added = 0;
  for (const [eid, prev] of liveBuffer.entries()) {
    if (currentLiveIds.has(eid)) continue;
    if (!store.settled[eid] && (prev.matchStatus === "H2" || prev.matchStatus === "OT" || prev.matchStatus === "Ended")) {
      const snap = store.snapshots[eid];
      const htR = toResultCode(prev.htHome, prev.htAway);
      const ftR = toResultCode(prev.ftHome, prev.ftAway);
      store.settled[eid] = {
        eventId: eid,
        leagueId: prev.leagueId,
        leagueName: prev.leagueName,
        regionName: prev.regionName,
        homeTeam: prev.homeTeam,
        awayTeam: prev.awayTeam,
        estimateStartTime: prev.estimateStartTime,
        capturedAtIso: new Date().toISOString(),
        htHome: prev.htHome,
        htAway: prev.htAway,
        ftHome: prev.ftHome,
        ftAway: prev.ftAway,
        htResult: htR,
        ftResult: ftR,
        htFtCode: toHtFtCode(htR, ftR),
        isComeback: (htR === "1" && ftR === "2") || (htR === "2" && ftR === "1"),
        totalGoals: prev.ftHome + prev.ftAway,
        over25: prev.ftHome + prev.ftAway >= 3,
        btts: prev.ftHome >= 1 && prev.ftAway >= 1,
        preOdds1X2: snap?.odds1X2 ?? null,
        preOddsOu25: snap?.oddsOu25 ?? null,
        finalConfirmed: prev.matchStatus === "Ended",
      };
      added += 1;
    }
    liveBuffer.delete(eid);
  }
  return added;
}

export async function scanSpv1Desk(forceRefresh = false): Promise<Spv1DeskResponse> {
  ensureStoreLoaded();
  if (!forceRefresh && deskCache && deskCache.expiresAt > Date.now()) {
    return { ...deskCache.data, cached: true };
  }

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const allTournaments: any[] = [];
  let rateLimited = false;

  for (const pageNum of [1, 2, 3]) {
    if (pageNum > 1) await sleep(260);
    const pj = (await fetch(
      `${SPORTY_BASE}/factsCenter/pcUpcomingEvents?sportId=${encodeURIComponent(ESOCCER_SPORT_ID)}&marketId=1,10,18,29,60,68&pageSize=100&pageNum=${pageNum}`,
      { headers: SPORTY_HEADERS, signal: AbortSignal.timeout(12_000) },
    )
      .then((r) => r.json().catch(() => null))
      .catch(() => null)) as any;
    if (pj?.bizCode === 19411) {
      rateLimited = true;
      break;
    }
    const list = pj?.data?.tournaments;
    if (Array.isArray(list) && list.length > 0) {
      allTournaments.push(...list);
    } else if (pageNum > 1) {
      break;
    }
  }

  await sleep(200);
  const liveJson = (await fetch(
    `${SPORTY_BASE}/factsCenter/liveOrPrematchEvents?sportId=${encodeURIComponent(ESOCCER_SPORT_ID)}`,
    { headers: SPORTY_HEADERS, signal: AbortSignal.timeout(12_000) },
  )
    .then((r) => r.json().catch(() => null))
    .catch(() => null)) as any;
  if (liveJson?.bizCode === 19411) rateLimited = true;

  if (allTournaments.length === 0 && deskCache && deskCache.data.upcomingMatches.length > 0) {
    deskCache = {
      expiresAt: Date.now() + (rateLimited ? 35_000 : 15_000),
      data: { ...deskCache.data, rateLimited },
    };
    return { ...deskCache.data, cached: true, rateLimited };
  }

  // 1. Track live matches and capture settled HT/FT results
  const currentLiveIds = new Set<string>();
  const liveMatches: SpvLiveMatch[] = [];
  const matchLinks: Record<string, Spv1MatchLinkMeta> = {};

  for (const lg of liveJson?.data ?? []) {
    const leagueId = String(lg?.id ?? "");
    const lgName = String(lg?.name ?? "Virtual eComp");
    for (const ev of lg?.events ?? []) {
      const eventId = String(ev?.eventId ?? "");
      if (!eventId) continue;
      const status = Number(ev?.status ?? 0);
      if (
        status !== 1 &&
        ev?.matchStatus !== "H1" &&
        ev?.matchStatus !== "HT" &&
        ev?.matchStatus !== "H2" &&
        ev?.matchStatus !== "Ended"
      ) {
        continue;
      }
      const categoryName = String(ev?.sport?.category?.name ?? "Virtual eComp").replace(/С/g, "C");
      const tournamentName = String(ev?.sport?.category?.tournament?.name ?? lgName);
      const ftPair = parseScorePair(ev?.setScore) ?? [0, 0];
      const htPair =
        Array.isArray(ev?.gameScore) && ev.gameScore.length >= 1
          ? parseScorePair(ev.gameScore[0]) ?? [0, 0]
          : [0, 0];
      const item: SpvLiveMatch = {
        eventId,
        leagueId,
        leagueName: tournamentName,
        regionName: categoryName,
        homeTeam: String(ev?.homeTeamName ?? "HOME"),
        awayTeam: String(ev?.awayTeamName ?? "AWAY"),
        matchStatus: String(ev?.matchStatus ?? "LIVE"),
        playedSeconds: String(ev?.playedSeconds ?? "00:00"),
        score: `${ftPair[0]}:${ftPair[1]}`,
        htScore: `${htPair[0]}:${htPair[1]}`,
        ftHome: ftPair[0],
        ftAway: ftPair[1],
        htHome: htPair[0],
        htAway: htPair[1],
        estimateStartTime: Number(ev?.estimateStartTime ?? Date.now()),
      };
      liveMatches.push(item);
      currentLiveIds.add(eventId);
      liveBuffer.set(eventId, item);
      matchLinks[eventId] = {
        categoryName,
        tournamentName,
        matchUrl: buildEsoccerMatchUrl(categoryName, tournamentName, eventId),
      };
    }
  }

  const newlySettled =
    !rateLimited && currentLiveIds.size > 0 ? finalizeLiveMatchesIntoStore(currentLiveIds) : 0;
  store.lastCollectedAt = new Date().toISOString();

  const settledList = Object.values(store.settled).sort(
    (a, b) => b.estimateStartTime - a.estimateStartTime,
  );
  const ratings = buildHistoryRatings(settledList);

  // 2. Parse upcoming eSoccer / Virtual eComp fixtures
  const upcomingMatches: VirtualUpcomingMatch[] = [];
  const seenIds = new Set<string>();
  let newSnaps = 0;

  for (const lg of allTournaments) {
    const leagueId = String(lg?.id ?? "");
    const lgName = String(lg?.name ?? "Virtual eComp");
    for (const ev of lg?.events ?? []) {
      const eventId = String(ev?.eventId ?? "");
      if (!eventId || seenIds.has(eventId)) continue;
      seenIds.add(eventId);
      const startMs = Number(ev?.estimateStartTime ?? Date.now());
      const startIso = new Date(startMs).toISOString();
      const categoryName = String(ev?.sport?.category?.name ?? "Virtual eComp").replace(/С/g, "C");
      const tournamentName = String(ev?.sport?.category?.tournament?.name ?? lgName);
      const homeTeam = String(ev?.homeTeamName ?? "HOME");
      const awayTeam = String(ev?.awayTeamName ?? "AWAY");
      const mkts: any[] = Array.isArray(ev?.markets) ? ev.markets : [];

      matchLinks[eventId] = {
        categoryName,
        tournamentName,
        matchUrl: buildEsoccerMatchUrl(categoryName, tournamentName, eventId),
      };

      const m1 = mkts.find((m) => String(m?.id) === "1");
      const m10 = mkts.find((m) => String(m?.id) === "10");
      const m29 = mkts.find((m) => String(m?.id) === "29");

      const findO = (m: any, id: string): number | null => {
        const o = (m?.outcomes ?? []).find((x: any) => String(x?.id) === id);
        const n = Number(o?.odds);
        return Number.isFinite(n) && n > 1.01 ? Number(n.toFixed(2)) : null;
      };

      const hOdd = findO(m1, "1");
      const dOdd = findO(m1, "2");
      const aOdd = findO(m1, "3");
      const odds1X2 = hOdd && dOdd && aOdd ? { home: hOdd, draw: dOdd, away: aOdd } : null;

      let probs1X2: { home: number; draw: number; away: number } | null = null;
      if (odds1X2) {
        const ih = 1 / odds1X2.home;
        const idr = 1 / odds1X2.draw;
        const ia = 1 / odds1X2.away;
        const tot = ih + idr + ia;
        probs1X2 = {
          home: Number(((ih / tot) * 100).toFixed(1)),
          draw: Number(((idr / tot) * 100).toFixed(1)),
          away: Number(((ia / tot) * 100).toFixed(1)),
        };
      }

      const dc1X = findO(m10, "9");
      const dc12 = findO(m10, "10");
      const dcX2 = findO(m10, "11");
      const doubleChance = dc1X && dc12 && dcX2 ? { dc1X, dc12, dcX2 } : null;

      const bYes = findO(m29, "74");
      const bNo = findO(m29, "76");
      const btts =
        bYes && bNo
          ? {
              yes: bYes,
              no: bNo,
              yesProbPct: Number(((1 / bYes / (1 / bYes + 1 / bNo)) * 100).toFixed(1)),
            }
          : null;

      const totals: VirtualUpcomingMatch["totals"] = [];
      for (const m of mkts) {
        if (String(m?.id) !== "18") continue;
        const spec = String(m?.specifier ?? "");
        const lm = spec.match(/total=([0-9]+(?:\.[0-9]+)?)/);
        if (!lm) continue;
        const over = findO(m, "12");
        const under = findO(m, "13");
        if (!over || !under) continue;
        const ovProb = Number(((1 / over / (1 / over + 1 / under)) * 100).toFixed(1));
        totals.push({ line: lm[1], over, under, overProbPct: ovProb });
      }
      totals.sort((a, b) => Number(a.line) - Number(b.line));

      const o25Entry = totals.find((t) => t.line === "2.5");
      if (!store.snapshots[eventId]) {
        store.snapshots[eventId] = {
          estimateStartTime: startMs,
          odds1X2,
          oddsOu25: o25Entry ? { over: o25Entry.over, under: o25Entry.under } : null,
        };
        newSnaps += 1;
      }

      const mktLam = solveMarketLambdas(probs1X2, o25Entry?.overProbPct ?? null);
      const hk = `${leagueId}:${homeTeam.toUpperCase()}`;
      const ak = `${leagueId}:${awayTeam.toUpperCase()}`;
      const hR = ratings.teamOverall.get(hk);
      const aR = ratings.teamOverall.get(ak);
      const hH = ratings.teamHome.get(hk) ?? hR;
      const aA = ratings.teamAway.get(ak) ?? aR;
      const lb = ratings.leagueBase.get(leagueId);
      const minTeamN = Math.min(hR?.n ?? 0, aR?.n ?? 0);
      const histBlend = minTeamN > 0 ? Math.min(0.65, minTeamN / (minTeamN + 25)) : 0;

      let lamH = mktLam.lamH;
      let lamA = mktLam.lamA;
      if (histBlend > 0 && hR && aR && hH && aA) {
        const baseH = lb?.homeBase ?? ratings.homeAvg;
        const baseA = lb?.awayBase ?? ratings.awayAvg;
        const hAtk = hR.atk * (1 - VENUE_BLEND) + hH.atk * VENUE_BLEND;
        const hDef = hR.def * (1 - VENUE_BLEND) + hH.def * VENUE_BLEND;
        const aAtk = aR.atk * (1 - VENUE_BLEND) + aA.atk * VENUE_BLEND;
        const aDef = aR.def * (1 - VENUE_BLEND) + aA.def * VENUE_BLEND;
        let hLamH = baseH * hAtk * aDef;
        let hLamA = baseA * aAtk * hDef;
        const pair = ratings.h2h.get(`${hk}>${ak}`);
        if (pair && pair.n > 0) {
          const hw = (pair.n / (pair.n + H2H_PRIOR)) * H2H_WEIGHT;
          hLamH = hLamH * (1 - hw) + (pair.homeGoals / pair.n) * hw;
          hLamA = hLamA * (1 - hw) + (pair.awayGoals / pair.n) * hw;
        }
        lamH = mktLam.lamH * (1 - histBlend) + hLamH * histBlend;
        lamA = mktLam.lamA * (1 - histBlend) + hLamA * histBlend;
      }

      const poissonModel = buildPoissonFromLambdas(
        lamH,
        lamA,
        lb?.htShare ?? ratings.htShare,
        hR?.n ?? 0,
        aR?.n ?? 0,
      );

      const hRaw = ratings.teamStatsRaw.get(hk);
      const aRaw = ratings.teamStatsRaw.get(ak);
      const pairRec = ratings.h2h.get(`${hk}>${ak}`);
      const hGf = hRaw && hRaw.n > 0 ? hRaw.gf / hRaw.n : lamH;
      const hGa = hRaw && hRaw.n > 0 ? hRaw.ga / hRaw.n : lamA;
      const aGf = aRaw && aRaw.n > 0 ? aRaw.gf / aRaw.n : lamA;
      const aGa = aRaw && aRaw.n > 0 ? aRaw.ga / aRaw.n : lamH;

      const preMatchTraits: VirtualPreMatchTraits = {
        combTot: Number((hGf + hGa + aGf + aGa).toFixed(2)),
        combDefLeak: Number((hGa + aGa).toFixed(2)),
        comb2H: Number(((hGf + hGa + aGf + aGa) * (1 - (lb?.htShare ?? ratings.htShare))).toFixed(2)),
        homeEdge: Number(((hGf - hGa) - (aGf - aGa)).toFixed(2)),
        h2hAvgGoals: pairRec && pairRec.n > 0 ? Number((pairRec.totalGoals / pairRec.n).toFixed(2)) : null,
        h2hSample: pairRec?.n ?? 0,
        leagueO35Pct: lb?.o35Pct ?? 35,
        leagueComebackPct: lb?.comebackPct ?? 5.5,
        homeMatches: hRaw?.n ?? 0,
        awayMatches: aRaw?.n ?? 0,
      };

      const htFtCodes: HtFtCode[] = ["1/1", "X/1", "2/1", "1/X", "X/X", "2/X", "1/2", "X/2", "2/2"];
      const htFt = htFtCodes.map((code) => {
        const p = poissonModel.htFtProbs[code] ?? 5;
        return {
          code,
          priceId: `${eventId}-htft-${code}`,
          odds: Number((100 / Math.max(2, p * 1.08)).toFixed(2)),
          engineProbPct: p,
          blendedProbPct: p,
          leagueHistPct: p,
          edgePct: 0,
          fairOdds: Number((100 / Math.max(1, p)).toFixed(2)),
        };
      });

      upcomingMatches.push({
        id: eventId,
        seasonId: "spv1-live",
        roundId: String(Math.floor(startMs / 180_000)),
        roundName: new Date(startMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }),
        roundStartIso: startIso,
        roundEndIso: new Date(startMs + 180_000).toISOString(),
        matchStartIso: startIso,
        leagueId,
        leagueName: tournamentName,
        regionName: categoryName,
        homeTeam,
        awayTeam,
        fixture: `${homeTeam} vs ${awayTeam}`,
        odds1X2,
        probs1X2,
        doubleChance,
        btts,
        totals,
        htFt,
        topHtFt: htFt.find((h) => h.code === poissonModel.bestHtFtCode) ?? null,
        topComeback:
          htFt.find(
            (h) =>
              h.code ===
              (poissonModel.htFtProbs["2/1"] >= poissonModel.htFtProbs["1/2"] ? "2/1" : "1/2"),
          ) ?? null,
        comebackScore: Number((poissonModel.htFtProbs["1/2"] + poissonModel.htFtProbs["2/1"]).toFixed(1)),
        scoringRating: poissonModel.lambdaTotal,
        leagueComebackPct: lb?.comebackPct ?? 5.5,
        homeAvgGoals: Number(hGf.toFixed(2)),
        awayAvgGoals: Number(aGf.toFixed(2)),
        homeComebackCount: hRaw?.cb ?? 0,
        awayComebackCount: aRaw?.cb ?? 0,
        homeLeadsLost: hRaw?.ll ?? 0,
        awayLeadsLost: aRaw?.ll ?? 0,
        homeStanding: null,
        awayStanding: null,
        recentH2H: [],
        thesis:
          minTeamN > 0
            ? `Blended odds + ${minTeamN} captured SPV-1 rounds (xG ${poissonModel.lambdaHome}–${poissonModel.lambdaAway}).`
            : `Solved directly from live SportyBet odds (xG ${poissonModel.lambdaHome}–${poissonModel.lambdaAway}).`,
        poissonModel,
        preMatchTraits,
      });
    }
  }

  // Sort upcoming earliest kickoff first so header countdown stays accurate
  upcomingMatches.sort(
    (a, b) => Date.parse(a.matchStartIso || a.roundStartIso) - Date.parse(b.matchStartIso || b.roundStartIso),
  );

  if (newlySettled > 0 || newSnaps > 0) persistStore();

  const leagueIds = new Set<string>([
    ...upcomingMatches.map((m) => m.leagueId),
    ...liveMatches.map((m) => m.leagueId),
    ...settledList.map((m) => m.leagueId),
  ]);
  const leagues: SpvLeagueStat[] = [...leagueIds]
    .map((lid) => {
      const ref =
        upcomingMatches.find((m) => m.leagueId === lid) ??
        liveMatches.find((m) => m.leagueId === lid);
      const region = ref?.regionName || "Virtual eComp";
      const lName = ref?.leagueName || region;
      const s = settledList.filter((m) => m.leagueId === lid);
      const sn = Math.max(1, s.length);
      return {
        leagueId: lid,
        regionName: region,
        leagueName: lName,
        upcomingCount: upcomingMatches.filter((m) => m.leagueId === lid).length,
        liveCount: liveMatches.filter((m) => m.leagueId === lid).length,
        settledCount: s.length,
        avgGoals: s.length ? Number((s.reduce((a, m) => a + m.totalGoals, 0) / sn).toFixed(2)) : 0,
        htSharePct:
          s.length && s.reduce((a, m) => a + m.totalGoals, 0) > 0
            ? Number(
                (
                  (s.reduce((a, m) => a + m.htHome + m.htAway, 0) /
                    s.reduce((a, m) => a + m.totalGoals, 0)) *
                  100
                ).toFixed(1),
              )
            : 44.5,
        over25Pct: s.length ? Number(((s.filter((m) => m.over25).length / sn) * 100).toFixed(1)) : 0,
        bttsPct: s.length ? Number(((s.filter((m) => m.btts).length / sn) * 100).toFixed(1)) : 0,
        comebackPct: s.length ? Number(((s.filter((m) => m.isComeback).length / sn) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.upcomingCount - a.upcomingCount);

  const sn = settledList.length;
  const sumH = settledList.reduce((a, m) => a + m.ftHome, 0);
  const sumA = settledList.reduce((a, m) => a + m.ftAway, 0);
  const sumHt = settledList.reduce((a, m) => a + m.htHome + m.htAway, 0);
  const sumFt = sumH + sumA;
  const avgBlend =
    upcomingMatches.length > 0
      ? Number(
          (
            (upcomingMatches.reduce((acc, m) => {
              const n = Math.min(m.poissonModel?.homeSample ?? 0, m.poissonModel?.awaySample ?? 0);
              return acc + (n > 0 ? Math.min(0.65, n / (n + 25)) : 0);
            }, 0) /
              upcomingMatches.length) *
            100
          ).toFixed(0),
        )
      : 0;

  const training: SpvTrainingSummary = {
    settledMatches: sn,
    liveTracking: liveMatches.length,
    upcomingCount: upcomingMatches.length,
    historyBlendPct: avgBlend,
    avgGoalsPerGame: sn > 0 ? Number((sumFt / sn).toFixed(2)) : 0,
    homeBoost: sumA > 0 ? Number((sumH / sumA).toFixed(2)) : 1.15,
    htGoalSharePct: sumFt > 0 ? Number(((sumHt / sumFt) * 100).toFixed(1)) : 44.5,
    over25Pct: sn > 0 ? Number(((settledList.filter((m) => m.over25).length / sn) * 100).toFixed(1)) : 0,
    bttsPct: sn > 0 ? Number(((settledList.filter((m) => m.btts).length / sn) * 100).toFixed(1)) : 0,
    comebackPct: sn > 0 ? Number(((settledList.filter((m) => m.isComeback).length / sn) * 100).toFixed(1)) : 0,
    mode: sn >= 300 ? "full-history" : sn >= 30 ? "blended" : "market-implied-bootstrap",
    lastCollectedAt: store.lastCollectedAt,
    note:
      sn < 40
        ? `SportyBet /ng/virtual/ hub sits behind a login gateway, so SPV LAB-1 runs on SportyBet's live public Virtual eComp & eSoccer feed (${sn} settled captured so far). Solves xG directly from live odds with zero fake history and collects finished rounds every 2 min.`
        : `Blends live SportyBet Virtual eComp & eSoccer odds with ${sn.toLocaleString()} captured rounds using Empirical Bayes + Dixon-Coles.`,
  };

  const response: Spv1DeskResponse = {
    fetchedAt: new Date().toISOString(),
    cached: false,
    hubUrl: "https://www.sportybet.com/ng/virtual/",
    rateLimited,
    training,
    leagues,
    upcomingMatches,
    liveMatches,
    settledMatches: settledList.slice(0, 120),
    preMatchPatterns: buildSpvPatterns(settledList),
    matchLinks,
  };

  if (upcomingMatches.length > 0 || !deskCache || deskCache.data.upcomingMatches.length === 0) {
    deskCache = { expiresAt: Date.now() + CACHE_TTL_MS, data: response };
  }
  return response;
}

export function startSpv1BackgroundCollector() {
  if (collectorStarted) return;
  collectorStarted = true;
  // Offset by 60s so SPV LAB and SPV LAB-1 collectors don't hit SportyBet at the same second
  setTimeout(() => {
    void scanSpv1Desk(true).catch(() => {});
    setInterval(() => {
      void scanSpv1Desk(true).catch(() => {});
    }, COLLECT_INTERVAL_MS);
  }, 60_000);
}
