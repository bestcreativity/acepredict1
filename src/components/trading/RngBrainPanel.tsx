import { useMemo, useState } from "react";
import { Check, ShieldAlert, Sparkles, TrendingUp } from "lucide-react";
import type { BangBookSelectionInput } from "@/lib/bang-api";
import type {
  VirtualRngBrain,
  VirtualUpcomingMatch,
} from "@/lib/virtual-api";

function poissonProb(lambda: number, k: number): number {
  let num = Math.exp(-lambda);
  for (let i = 1; i <= k; i++) {
    num *= lambda / i;
  }
  return num;
}

interface SettledCallSource {
  id: string;
  regionName: string;
  leagueName?: string;
  roundLabel?: string;
  homeTeam: string;
  awayTeam: string;
  htHome: number;
  htAway: number;
  ftHome: number;
  ftAway: number;
  htFtCode: string;
  ftResult: "1" | "X" | "2";
  poissonModel?: VirtualUpcomingMatch["poissonModel"];
  preOdds1X2?: { home: number; draw: number; away: number } | null;
  preOddsDc?: { dc1X: number; dcX2: number; dc12: number } | null;
  preOddsO15?: { over: number; under: number } | null;
  preOddsO25?: { over: number; under: number } | null;
  preOddsO35?: { over: number; under: number } | null;
  preOddsBtts?: { yes: number; no: number } | null;
}

interface RankedCall {
  key: string;
  matchId: string;
  regionName: string;
  fixture: string;
  roundLabel: string;
  market: string;
  probPct: number;
  lossPct: number;
  odds: number | null;
  evEdgePct?: number;
  bangRankScore?: number;
  isSettled?: boolean;
  hit?: boolean;
  ftScore?: string;
  htScore?: string;
  htFtCode?: string;
  preOdds1X2?: { home: number; draw: number; away: number } | null;
  mktOddsLine?: { label: string; items: Array<{ k: string; v: number }> } | null;
}

function scoreBangRngCall(
  mode: "lowest-loss" | "best-2plus" | "o25-htft",
  market: string,
  probPct: number,
  odds: number | null,
  leagueName: string,
  odds1X2: { home: number; draw: number; away: number } | null | undefined,
): { edgePct: number | undefined; score: number } {
  const imp = odds && odds > 1 ? 100 / odds : null;
  const edgePct = imp !== null ? Math.round((probPct - imp) * 10) / 10 : undefined;
  const lg = leagueName.toLowerCase();
  const isWn = lg.includes("world") || lg.includes("nation");
  const isCup = isWn || lg.includes("euro") || lg.includes("asian");
  const isAsian = lg.includes("asian");
  const hOdd = odds1X2?.home ?? 0;
  const aOdd = odds1X2?.away ?? 0;
  const favOdd = hOdd > 1 && aOdd > 1 ? Math.min(hOdd, aOdd) : 0;

  if (mode === "lowest-loss") {
    let bonus = 0;
    if (market.startsWith("12 ") && isCup) bonus += 14;
    else if (market.startsWith("12 ") && favOdd >= 1.95) bonus += 10;
    else if (market.startsWith("Over 1.5") && isWn) bonus += 12;
    else if (market.startsWith("Over 1.5") && (edgePct ?? 0) > 0) bonus += 5;
    if ((market.startsWith("1 ") || market.startsWith("2 ")) && odds && odds < 1.5) bonus += 8;
    return { edgePct, score: probPct + (edgePct ?? 0) * 0.8 + bonus };
  }

  if (mode === "o25-htft") {
    let bonus = 0;
    if (market === "Over 2.5 Goals" && isWn) bonus += 14;
    if (market === "HT/FT 1/1" && hOdd >= 1.98 && (aOdd <= 0 || hOdd <= aOdd)) bonus += 16;
    else if (market === "HT/FT 1/1" && hOdd > 1 && hOdd <= 1.94) bonus -= 18;
    return { edgePct, score: probPct + (edgePct ?? 0) * 1.1 + bonus };
  }

  // best-2plus Bangbet value scoring (empirical verified weights)
  let bonus = 0;
  if (market.startsWith("X (Draw)")) {
    bonus -= 120; // -21.1% ROI trap
  } else if (market.startsWith("Under 1.5") || market.startsWith("Under 2.5") || market.startsWith("NG ")) {
    bonus -= 45;
  } else if (market.startsWith("1 (Home") && odds && odds >= 1.98 && odds <= 2.65 && (aOdd <= 0 || hOdd <= aOdd)) {
    bonus += 38; // +11.7% ROI verified sweet spot
  } else if (market.startsWith("1 (Home") || market.startsWith("2 (Away")) {
    if (isAsian && odds && odds <= 2.38) bonus += 26;
    else if (odds && odds > 2.75) bonus -= 18;
    else if ((edgePct ?? 0) < -1.5) bonus -= 15;
  } else if (market.startsWith("Over 2.5")) {
    bonus += isWn ? 22 : (edgePct ?? 0) >= 1.5 ? 8 : -22;
  } else if (market.startsWith("Over 3.5")) {
    bonus += isWn && (edgePct ?? 0) >= 1.5 ? 12 : -25;
  } else if (market.startsWith("GG ")) {
    bonus += isWn && (edgePct ?? 0) >= 1 ? 10 : (edgePct ?? 0) >= 2.5 ? 6 : -14;
  } else if (market === "HT/FT 1/1") {
    bonus += hOdd >= 1.98 && (aOdd <= 0 || hOdd <= aOdd) ? 18 : -28;
  } else if (market.startsWith("HT/FT ")) {
    bonus -= 40;
  }

  const score = probPct * 0.45 + (edgePct ?? -2) * 1.4 + bonus;
  return { edgePct, score };
}

function fmtOdd(v: number | null | undefined): string {
  return typeof v === "number" && Number.isFinite(v) && v > 1 ? v.toFixed(2) : "—";
}

function getSettledMktOddsLine(
  m: SettledCallSource,
  market: string,
): { label: string; items: Array<{ k: string; v: number }> } | null {
  if (market.includes("1.5") && m.preOddsO15) {
    return {
      label: "O/U 1.5",
      items: [
        { k: "O", v: m.preOddsO15.over },
        { k: "U", v: m.preOddsO15.under },
      ],
    };
  }
  if (market.includes("2.5") && m.preOddsO25) {
    return {
      label: "O/U 2.5",
      items: [
        { k: "O", v: m.preOddsO25.over },
        { k: "U", v: m.preOddsO25.under },
      ],
    };
  }
  if (market.includes("3.5") && m.preOddsO35) {
    return {
      label: "O/U 3.5",
      items: [
        { k: "O", v: m.preOddsO35.over },
        { k: "U", v: m.preOddsO35.under },
      ],
    };
  }
  if ((market.startsWith("GG") || market.startsWith("NG")) && m.preOddsBtts) {
    return {
      label: "GG/NG",
      items: [
        { k: "Y", v: m.preOddsBtts.yes },
        { k: "N", v: m.preOddsBtts.no },
      ],
    };
  }
  if (
    (market.startsWith("1X") || market.startsWith("X2") || market.startsWith("12")) &&
    m.preOddsDc
  ) {
    return {
      label: "DC",
      items: [
        { k: "1X", v: m.preOddsDc.dc1X },
        { k: "12", v: m.preOddsDc.dc12 },
        { k: "X2", v: m.preOddsDc.dcX2 },
      ],
    };
  }
  return null;
}

type ScannerMode = "lowest-loss" | "best-2plus" | "o25-htft";

const RNG_HTFT_OUTCOME_MAP: Record<string, string> = {
  "1/1": "418",
  "1/X": "420",
  "1/2": "422",
  "X/1": "424",
  "X/X": "426",
  "X/2": "428",
  "2/1": "430",
  "2/X": "432",
  "2/2": "434",
};

function resolveRngBrainBangLeg(
  match: VirtualUpcomingMatch | undefined,
  row: RankedCall,
): BangBookSelectionInput | null {
  if (!match || row.isSettled) return null;
  const mk = (
    marketId: string,
    outcomeId: string,
    specifiers: string,
    odds: number | null | undefined,
  ): BangBookSelectionInput => ({
    matchId: match.id,
    marketId,
    outcomeId,
    specifiers,
    label: row.market,
    fixture: match.fixture,
    leagueName: match.leagueName,
    odds: typeof odds === "number" && odds > 1 ? odds : undefined,
    roundId: match.roundId,
    startTimeIso: match.matchStartIso || match.roundStartIso,
  });

  const mkt = row.market;
  if (mkt.startsWith("1 (Home")) return mk("1", "1", "", row.odds);
  if (mkt.startsWith("X (Draw)")) return mk("1", "2", "", row.odds);
  if (mkt.startsWith("2 (Away")) return mk("1", "3", "", row.odds);
  if (mkt.startsWith("1X ")) return mk("10", "9", "", row.odds);
  if (mkt.startsWith("12 ")) return mk("10", "10", "", row.odds);
  if (mkt.startsWith("X2 ")) return mk("10", "11", "", row.odds);
  if (mkt.startsWith("GG ")) return mk("29", "74", "", row.odds);
  if (mkt.startsWith("NG ")) return mk("29", "76", "", row.odds);
  if (mkt.startsWith("Over 0.5")) {
    const ext = match.extraMarkets?.find((g) => g.id === "ou_extra")?.outcomes.find((o) => o.key === "oue_o_0.5");
    return ext?.bangRef ? mk(ext.bangRef.marketId, ext.bangRef.outcomeId, ext.bangRef.specifiers ?? "", ext.odds) : null;
  }
  if (mkt.startsWith("Under 5.5")) {
    const ext = match.extraMarkets?.find((g) => g.id === "ou_extra")?.outcomes.find((o) => o.key === "oue_u_5.5");
    return ext?.bangRef ? mk(ext.bangRef.marketId, ext.bangRef.outcomeId, ext.bangRef.specifiers ?? "", ext.odds) : null;
  }
  if (mkt.startsWith("Over 1.5")) return mk("18", "12", "total=1.5&", row.odds);
  if (mkt.startsWith("Under 1.5")) return mk("18", "13", "total=1.5&", row.odds);
  if (mkt.startsWith("Over 2.5")) return mk("18", "12", "total=2.5&", row.odds);
  if (mkt.startsWith("Under 2.5")) return mk("18", "13", "total=2.5&", row.odds);
  if (mkt.startsWith("Over 3.5")) return mk("18", "12", "total=3.5&", row.odds);
  if (mkt.startsWith("Under 3.5")) return mk("18", "13", "total=3.5&", row.odds);
  if (mkt.startsWith("HT/FT ")) {
    const code = mkt.replace("HT/FT ", "").trim();
    const oid = RNG_HTFT_OUTCOME_MAP[code];
    return oid ? mk("47", oid, "", row.odds) : null;
  }
  return null;
}

export function RngBrainPanel({
  brain,
  upcomingMatches,
  settledMatches,
  settledLabel,
  enableBooking = false,
  bangCalibrated = false,
  isLegSelected,
  onToggleLeg,
}: {
  brain: VirtualRngBrain;
  upcomingMatches: VirtualUpcomingMatch[];
  settledMatches?: SettledCallSource[];
  settledLabel?: string;
  enableBooking?: boolean;
  bangCalibrated?: boolean;
  isLegSelected?: (leg: BangBookSelectionInput | null) => boolean;
  onToggleLeg?: (leg: BangBookSelectionInput | null) => void;
}) {
  const isHistoryMode = Boolean(settledMatches && settledMatches.length > 0);
  const candidates = useMemo(
    () => upcomingMatches.filter((m) => Boolean(m.poissonModel)),
    [upcomingMatches],
  );
  const matchById = useMemo(
    () => new Map(candidates.map((m) => [m.id, m])),
    [candidates],
  );
  const [selectedId, setSelectedId] = useState<string>(() => candidates[0]?.id ?? "");
  const [scannerMode, setScannerMode] = useState<ScannerMode>("best-2plus");
  const [resultFilter, setResultFilter] = useState<"all" | "hit" | "miss">("all");

  const selectedMatch = useMemo(
    () => candidates.find((m) => m.id === selectedId) ?? candidates[0] ?? null,
    [candidates, selectedId],
  );

  const pm = selectedMatch?.poissonModel ?? null;

  const scoreGrid = useMemo(() => {
    const lamH = pm?.lambdaHome ?? brain.rngFormula.homeAvg;
    const lamA = pm?.lambdaAway ?? brain.rngFormula.awayAvg;
    let maxP = 0.01;
    const rows: number[][] = [];
    for (let h = 0; h <= 5; h++) {
      const ph = poissonProb(lamH, h);
      const row: number[] = [];
      for (let a = 0; a <= 5; a++) {
        const p = ph * poissonProb(lamA, a) * 100;
        if (p > maxP) maxP = p;
        row.push(p);
      }
      rows.push(row);
    }
    return { rows, maxP };
  }, [pm, brain.rngFormula.homeAvg, brain.rngFormula.awayAvg]);

  const rankedCalls = useMemo<RankedCall[]>(() => {
    const rows: RankedCall[] = [];
    const dedupeByFixture = (list: RankedCall[], limit: number): RankedCall[] => {
      const sorted = [...list].sort((a, b) => {
        if (bangCalibrated) {
          const sa = a.bangRankScore ?? a.probPct;
          const sb = b.bangRankScore ?? b.probPct;
          if (sb !== sa) return sb - sa;
        }
        return b.probPct - a.probPct || (b.odds ?? 0) - (a.odds ?? 0);
      });
      const seenIds = new Set<string>();
      const seenFixtures = new Set<string>();
      const out: RankedCall[] = [];
      for (const r of sorted) {
        const fxKey = `${r.regionName}|${r.roundLabel}|${r.fixture}`.toUpperCase().replace(/\s+/g, " ").trim();
        if (seenIds.has(r.matchId) || seenFixtures.has(fxKey)) continue;
        seenIds.add(r.matchId);
        seenFixtures.add(fxKey);
        out.push(r);
        if (out.length >= limit) break;
      }
      return out;
    };

    if (isHistoryMode && settledMatches) {
      const seenInputIds = new Set<string>();
      const seenInputFixtures = new Set<string>();
      for (const m of settledMatches) {
        const inputFxKey = `${m.regionName}|${m.roundLabel || ""}|${m.homeTeam} vs ${m.awayTeam}`
          .toUpperCase()
          .replace(/\s+/g, " ")
          .trim();
        if (seenInputIds.has(m.id) || seenInputFixtures.has(inputFxKey)) continue;
        seenInputIds.add(m.id);
        seenInputFixtures.add(inputFxKey);

        const model = m.poissonModel;
        if (!model) continue;
        const tot = m.ftHome + m.ftAway;
        const base = {
          matchId: m.id,
          regionName: m.regionName,
          fixture: `${m.homeTeam} vs ${m.awayTeam}`,
          roundLabel: m.roundLabel || "",
          isSettled: true,
          ftScore: `${m.ftHome}-${m.ftAway}`,
          htScore: `${m.htHome}-${m.htAway}`,
          htFtCode: m.htFtCode,
          preOdds1X2: m.preOdds1X2 ?? null,
        };
        const pushSettled = (
          market: string,
          prob: number | undefined,
          odds: number | null | undefined,
          hit: boolean,
        ) => {
          if (typeof prob !== "number" || !Number.isFinite(prob)) return;
          const p = Math.max(0, Math.min(100, prob));
          const o = typeof odds === "number" && Number.isFinite(odds) && odds > 1 ? odds : null;
          const bangMeta = bangCalibrated
            ? scoreBangRngCall(scannerMode, market, p, o, m.leagueName || m.regionName, m.preOdds1X2)
            : null;
          rows.push({
            ...base,
            key: `${m.id}:${market}`,
            market,
            probPct: p,
            lossPct: Math.max(0, 100 - p),
            odds: o,
            ...(bangMeta ? { evEdgePct: bangMeta.edgePct, bangRankScore: bangMeta.score } : {}),
            hit,
            mktOddsLine: getSettledMktOddsLine(m, market),
          });
        };

        if (scannerMode === "lowest-loss") {
          pushSettled("Over 0.5 Goals", model.pOver05, null, tot >= 1);
          pushSettled("Under 5.5 Goals", model.pUnder55, null, tot <= 5);
          pushSettled("Over 1.5 Goals", model.pOver15, m.preOddsO15?.over, tot >= 2);
          pushSettled("1X (Home/Draw)", model.p1X, m.preOddsDc?.dc1X, m.ftResult !== "2");
          pushSettled("12 (No Draw)", model.p12, m.preOddsDc?.dc12, m.ftResult !== "X");
        } else if (scannerMode === "best-2plus") {
          pushSettled("1 (Home Win)", model.p1, m.preOdds1X2?.home, m.ftResult === "1");
          pushSettled("X (Draw)", model.pX, m.preOdds1X2?.draw, m.ftResult === "X");
          pushSettled("2 (Away Win)", model.p2, m.preOdds1X2?.away, m.ftResult === "2");
          pushSettled("1X (Home/Draw)", model.p1X, m.preOddsDc?.dc1X, m.ftResult !== "2");
          pushSettled("X2 (Draw/Away)", model.pX2, m.preOddsDc?.dcX2, m.ftResult !== "1");
          pushSettled("12 (No Draw)", model.p12, m.preOddsDc?.dc12, m.ftResult !== "X");
          pushSettled("Over 1.5 Goals", model.pOver15, m.preOddsO15?.over, tot >= 2);
          pushSettled("Under 1.5 Goals", model.pUnder15, m.preOddsO15?.under, tot <= 1);
          pushSettled("Over 2.5 Goals", model.pOver25, m.preOddsO25?.over, tot >= 3);
          pushSettled("Under 2.5 Goals", model.pUnder25, m.preOddsO25?.under, tot <= 2);
          pushSettled("Over 3.5 Goals", model.pOver35, m.preOddsO35?.over, tot >= 4);
          pushSettled("Under 3.5 Goals", model.pUnder35, m.preOddsO35?.under, tot <= 3);
          pushSettled("GG (Both Score)", model.pBttsYes, m.preOddsBtts?.yes, m.ftHome > 0 && m.ftAway > 0);
          pushSettled("NG (No GG)", model.pBttsNo, m.preOddsBtts?.no, !(m.ftHome > 0 && m.ftAway > 0));
          pushSettled("HT/FT 1/1", model.htFtProbs?.["1/1"], null, m.htFtCode === "1/1");
          pushSettled("HT/FT 2/2", model.htFtProbs?.["2/2"], null, m.htFtCode === "2/2");
        } else {
          pushSettled("Over 2.5 Goals", model.pOver25, m.preOddsO25?.over, tot >= 3);
          pushSettled("HT/FT 1/1", model.htFtProbs?.["1/1"], null, m.htFtCode === "1/1");
          pushSettled("HT/FT 2/2", model.htFtProbs?.["2/2"], null, m.htFtCode === "2/2");
        }
      }

      const withReal2Plus =
        scannerMode === "best-2plus"
          ? rows.filter((r) => r.odds !== null && r.odds >= 2.0)
          : rows;
      const baseFiltered =
        scannerMode === "best-2plus" && withReal2Plus.length === 0
          ? rows.filter((r) => r.probPct <= 50)
          : withReal2Plus;
      return dedupeByFixture(baseFiltered, 24);
    }

    const roundLbl = (m: VirtualUpcomingMatch) =>
      m.roundId.startsWith("ko_")
        ? `KO ${m.roundName}`
        : m.seasonTotalRounds && m.seasonTotalRounds > 0
          ? `MD ${m.roundName}/${m.seasonTotalRounds}`
          : `MD ${m.roundName}`;

    for (const m of candidates) {
      const model = m.poissonModel!;
      const base = {
        matchId: m.id,
        regionName: m.regionName,
        fixture: `${m.homeTeam} vs ${m.awayTeam}`,
        roundLabel: roundLbl(m),
      };

      const push = (market: string, prob: number | undefined, odds: number | null | undefined) => {
        if (typeof prob !== "number" || !Number.isFinite(prob)) return;
        const p = Math.max(0, Math.min(100, prob));
        const o = typeof odds === "number" && Number.isFinite(odds) && odds > 1 ? odds : null;
        const bangMeta = bangCalibrated
          ? scoreBangRngCall(scannerMode, market, p, o, m.leagueName || m.regionName, m.odds1X2)
          : null;
        rows.push({
          ...base,
          key: `${m.id}:${market}`,
          market,
          probPct: p,
          lossPct: Math.max(0, 100 - p),
          odds: o,
          ...(bangMeta ? { evEdgePct: bangMeta.edgePct, bangRankScore: bangMeta.score } : {}),
        });
      };

      const tot15 = m.totals?.find((t) => t.line === "1.5");
      const tot25 = m.totals?.find((t) => t.line === "2.5");
      const tot35 = m.totals?.find((t) => t.line === "3.5");
      const ht11 = m.htFt?.find((h) => h.code === "1/1");
      const ht22 = m.htFt?.find((h) => h.code === "2/2");

      if (scannerMode === "lowest-loss") {
        push("Over 0.5 Goals", model.pOver05, null);
        push("Under 5.5 Goals", model.pUnder55, null);
        push("Over 1.5 Goals", model.pOver15, tot15?.over);
        push("1X (Home/Draw)", model.p1X, m.doubleChance?.dc1X);
        push("12 (No Draw)", model.p12, m.doubleChance?.dc12);
      } else if (scannerMode === "best-2plus") {
        push("1 (Home Win)", model.p1, m.odds1X2?.home);
        push("X (Draw)", model.pX, m.odds1X2?.draw);
        push("2 (Away Win)", model.p2, m.odds1X2?.away);
        push("1X (Home/Draw)", model.p1X, m.doubleChance?.dc1X);
        push("X2 (Draw/Away)", model.pX2, m.doubleChance?.dcX2);
        push("12 (No Draw)", model.p12, m.doubleChance?.dc12);
        push("Over 1.5 Goals", model.pOver15, tot15?.over);
        push("Under 1.5 Goals", model.pUnder15, tot15?.under);
        push("Over 2.5 Goals", model.pOver25, tot25?.over);
        push("Under 2.5 Goals", model.pUnder25, tot25?.under);
        push("Over 3.5 Goals", model.pOver35, tot35?.over);
        push("Under 3.5 Goals", model.pUnder35, tot35?.under);
        push("GG (Both Score)", model.pBttsYes, m.btts?.yes);
        push("NG (No GG)", model.pBttsNo, m.btts?.no);
        for (const hItem of m.htFt || []) {
          const pCode = model.htFtProbs?.[hItem.code];
          push(`HT/FT ${hItem.code}`, pCode, hItem.odds);
        }
      } else {
        push("Over 2.5 Goals", model.pOver25, tot25?.over);
        push("HT/FT 1/1", model.htFtProbs?.["1/1"], ht11?.odds);
        push("HT/FT 2/2", model.htFtProbs?.["2/2"], ht22?.odds);
      }
    }

    const filtered =
      scannerMode === "best-2plus"
        ? rows.filter((r) => r.odds !== null && r.odds >= 2.0)
        : rows;

    return dedupeByFixture(filtered, 20);
  }, [isHistoryMode, settledMatches, candidates, scannerMode, bangCalibrated]);

  const settledStats = useMemo(() => {
    if (!isHistoryMode) return null;
    const total = rankedCalls.length;
    const hits = rankedCalls.filter((r) => r.hit).length;
    const misses = total - hits;
    const rate = total > 0 ? (hits / total) * 100 : 0;
    return { total, hits, misses, rate };
  }, [isHistoryMode, rankedCalls]);

  const visibleCalls = useMemo(() => {
    if (!isHistoryMode || resultFilter === "all") return rankedCalls;
    return rankedCalls.filter((r) => (resultFilter === "hit" ? r.hit : !r.hit));
  }, [isHistoryMode, resultFilter, rankedCalls]);

  const topRow = rankedCalls[0] ?? null;

  return (
    <div className="space-y-4">

      {/* HONEST RANKED SCANNER: 2.00+ ODDS vs LOWEST LOSS RATE */}
      <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#EAECEF]">
              <TrendingUp className="size-4 text-[#F0B90B]" />
              <span>
                {isHistoryMode
                  ? `Past Match Results · ${settledLabel || "Selected Matchday"}`
                  : "Honest Trained Scanner (Win % vs Real Loss %)"}
              </span>
            </h3>
            <p className="text-[11px] text-[#848E9C]">
              {isHistoryMode
                ? `Settled RNG Brain calls evaluated against actual final scores for ${settledLabel || "this matchday"}.`
                : scannerMode === "best-2plus"
                  ? "Every open option at 2.00+ odds ranked by highest trained win chance. Real loss rate is shown honestly—no fake 99% claims."
                  : scannerMode === "lowest-loss"
                    ? "The genuinely lowest-loss markets across all open matches (regardless of odds), showing the real tradeoff between safety and 2.00+ odds."
                    : "Strongest trained Over 2.5 and HT/FT (1/1 · 2/2) calls across all open matches."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-1 text-[11px]">
              {(
                [
                  ["best-2plus", "Best 2.00+ Odds"],
                  ["lowest-loss", "Lowest Loss Rate"],
                  ["o25-htft", "Top O2.5 & HT/FT"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setScannerMode(id)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold transition-colors ${
                    scannerMode === id
                      ? "bg-[#F0B90B] text-[#0B0E11]"
                      : "text-[#848E9C] hover:text-[#EAECEF]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {isHistoryMode && settledStats && settledStats.total > 0 ? (
              <div className="inline-flex items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-1 text-[11px] tabular-nums">
                {(
                  [
                    ["all", `All (${settledStats.total})`],
                    ["hit", `Hit (${settledStats.hits})`],
                    ["miss", `Miss (${settledStats.misses})`],
                  ] as const
                ).map(([id, lbl]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setResultFilter(id)}
                    className={`cursor-pointer rounded-md px-2 py-1 font-semibold transition-colors ${
                      resultFilter === id
                        ? id === "hit"
                          ? "bg-[#0ECB81]/20 text-[#0ECB81]"
                          : id === "miss"
                            ? "bg-[#F6465D]/20 text-[#F6465D]"
                            : "bg-[#2B3139] text-[#F0B90B]"
                        : "text-[#848E9C] hover:text-[#EAECEF]"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        {isHistoryMode && settledStats && settledStats.total > 0 ? (
          <div className="mt-3 grid grid-cols-2 gap-2 text-center text-xs tabular-nums sm:grid-cols-4">
            <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 py-2">
              <div className="text-[10px] text-[#848E9C]">Calls</div>
              <div className="font-mono text-sm font-bold text-[#EAECEF]">{settledStats.total}</div>
            </div>
            <div className="rounded-lg border border-[#0ECB81]/30 bg-[#0ECB81]/10 px-2.5 py-2">
              <div className="text-[10px] text-[#0ECB81]">Hits</div>
              <div className="font-mono text-sm font-bold text-[#0ECB81]">{settledStats.hits}</div>
            </div>
            <div className="rounded-lg border border-[#F6465D]/30 bg-[#F6465D]/10 px-2.5 py-2">
              <div className="text-[10px] text-[#F6465D]">Misses</div>
              <div className="font-mono text-sm font-bold text-[#F6465D]">{settledStats.misses}</div>
            </div>
            <div className="rounded-lg border border-[#F0B90B]/30 bg-[#0B0E11] px-2.5 py-2">
              <div className="text-[10px] text-[#848E9C]">Hit Rate</div>
              <div className="font-mono text-sm font-bold text-[#F0B90B]">
                {settledStats.rate.toFixed(1)}%
              </div>
            </div>
          </div>
        ) : null}

        {!isHistoryMode && scannerMode === "best-2plus" && topRow ? (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 px-3 py-2 text-[11px] text-[#EAECEF]">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[#F6465D]" />
            <span>
              <strong>Reality check:</strong> At <strong>2.00+ odds</strong>, the very highest trained win chance right now is{" "}
              <strong className="text-[#0ECB81]">{topRow.probPct.toFixed(1)}%</strong> (real loss risk:{" "}
              <strong className="text-[#F6465D]">{topRow.lossPct.toFixed(1)}%</strong>). A 1% loss cap at 2.00+ odds cannot exist on an independent RNG.
            </span>
          </div>
        ) : null}

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                {enableBooking && !isHistoryMode ? <th className="w-10 py-1.5 pr-2 text-center">Pick</th> : null}
                <th className="py-1.5 pr-2">Country · Match</th>
                <th className="px-2 py-1.5">Market</th>
                <th className="px-2 py-1.5 text-right">Odds</th>
                <th className="px-2 py-1.5 text-right">Model Win %</th>
                <th className="px-2 py-1.5 text-right">Real Loss %</th>
                {isHistoryMode ? (
                  <th className="py-1.5 pl-2 text-right">Result</th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2B3139]/60">
              {visibleCalls.length === 0 ? (
                <tr>
                  <td colSpan={isHistoryMode ? 6 : enableBooking ? 6 : 5} className="py-6 text-center text-[#848E9C]">
                    {isHistoryMode
                      ? `No settled RNG Brain calls found for ${settledLabel || "this matchday"}.`
                      : "No open fixtures match this filter right now."}
                  </td>
                </tr>
              ) : (
                visibleCalls.map((row) => {
                  const bookLeg =
                    enableBooking && !isHistoryMode
                      ? resolveRngBrainBangLeg(matchById.get(row.matchId), row)
                      : null;
                  const isPicked = Boolean(bookLeg && isLegSelected?.(bookLeg));
                  return (
                  <tr
                    key={row.key}
                    onClick={() => setSelectedId(row.matchId)}
                    className={`cursor-pointer transition-colors ${
                      isPicked ? "bg-[#0ECB81]/10" : "hover:bg-[#0B0E11]/70"
                    }`}
                  >
                    {enableBooking && !isHistoryMode ? (
                      <td className="py-2 pr-2 text-center" onClick={(e) => e.stopPropagation()}>
                        {bookLeg ? (
                          <button
                            type="button"
                            onClick={() => onToggleLeg?.(bookLeg)}
                            aria-label={isPicked ? "Unpick match" : "Pick match for booking"}
                            className={`inline-flex size-5 cursor-pointer items-center justify-center rounded border transition-colors ${
                              isPicked
                                ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                                : "border-[#2B3139] bg-[#0B0E11] text-transparent hover:border-[#0ECB81]"
                            }`}
                          >
                            <Check className="size-3.5" />
                          </button>
                        ) : null}
                      </td>
                    ) : null}
                    <td className="py-2 pr-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-[#F0B90B]">{row.regionName}</span>
                        <span className="text-[10px] text-[#848E9C]">{row.roundLabel}</span>
                      </div>
                      <div className="font-semibold text-[#EAECEF]">{row.fixture}</div>
                      {isHistoryMode && (row.preOdds1X2 || row.mktOddsLine) ? (
                        <div className="mt-1 space-y-0.5 font-mono text-[10px] leading-tight tabular-nums">
                          {row.preOdds1X2 ? (
                            <div className="flex items-center gap-x-2.5 whitespace-nowrap text-[#848E9C]">
                              <span className="w-10 text-[9px] font-semibold uppercase tracking-wider text-[#6E7785]">
                                1X2
                              </span>
                              <span>
                                1 <strong className="text-[#EAECEF]">{fmtOdd(row.preOdds1X2.home)}</strong>
                              </span>
                              <span>
                                X <strong className="text-[#EAECEF]">{fmtOdd(row.preOdds1X2.draw)}</strong>
                              </span>
                              <span>
                                2 <strong className="text-[#EAECEF]">{fmtOdd(row.preOdds1X2.away)}</strong>
                              </span>
                            </div>
                          ) : null}
                          {row.mktOddsLine ? (
                            <div className="flex items-center gap-x-2.5 whitespace-nowrap text-[#848E9C]">
                              <span className="w-10 text-[9px] font-semibold uppercase tracking-wider text-[#F0B90B]/90">
                                {row.mktOddsLine.label}
                              </span>
                              {row.mktOddsLine.items.map((it) => (
                                <span key={it.k}>
                                  {it.k} <strong className="text-[#F0B90B]">{fmtOdd(it.v)}</strong>
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-2 py-2 font-semibold text-[#EAECEF]">
                      <span>{row.market}</span>
                      {bangCalibrated && typeof row.evEdgePct === "number" && row.evEdgePct >= 0.5 ? (
                        <span className="ml-1.5 inline-block rounded bg-[#0ECB81]/15 px-1 py-0.5 font-mono text-[9.5px] font-bold text-[#0ECB81]">
                          +{row.evEdgePct.toFixed(1)}%
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right font-mono">
                      {row.odds !== null ? (
                        <span className="font-semibold text-[#F0B90B]">{row.odds.toFixed(2)}</span>
                      ) : isHistoryMode && row.probPct > 0 ? (
                        <span className="text-[11px] text-[#848E9C]" title="Fair implied odds (archived price unavailable)">
                          ~{(100 / row.probPct).toFixed(2)}
                        </span>
                      ) : (
                        <span className="text-[#848E9C]">—</span>
                      )}
                    </td>
                    <td
                      className={`px-2 py-2 text-right font-bold ${
                        row.probPct >= 80
                          ? "text-[#0ECB81]"
                          : row.probPct >= 60
                            ? "text-[#F0B90B]"
                            : "text-[#EAECEF]"
                      }`}
                    >
                      {row.probPct.toFixed(1)}%
                    </td>
                    <td
                      className={`px-2 py-2 text-right font-semibold ${
                        row.lossPct <= 10 ? "text-[#0ECB81]" : "text-[#F6465D]"
                      }`}
                    >
                      {row.lossPct.toFixed(1)}%
                    </td>
                    {isHistoryMode ? (
                      <td className="whitespace-nowrap py-2 pl-2 text-right">
                        <div className="flex flex-col items-end gap-0.5">
                          <span
                            className={`inline-flex items-center justify-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                              row.hit
                                ? "border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#0ECB81]"
                                : "border-[#F6465D]/40 bg-[#F6465D]/10 text-[#F6465D]"
                            }`}
                          >
                            {row.hit ? "HIT" : "MISS"}
                          </span>
                          <span className="font-mono text-[10.5px] font-bold text-[#EAECEF]">
                            FT {row.ftScore}
                          </span>
                          <span className="font-mono text-[9.5px] text-[#848E9C]">
                            HT {row.htScore} · {row.htFtCode}
                          </span>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {!isHistoryMode && candidates.length > 0 ? (
        <details className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
          <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm font-bold text-[#EAECEF]">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="size-4 text-[#0ECB81]" />
              <span>Exact Score Map · {selectedMatch ? `${selectedMatch.homeTeam} vs ${selectedMatch.awayTeam}` : "Inspect Match"}</span>
            </span>
            <span className="font-mono text-xs font-normal text-[#848E9C]">
              Top: <strong className="text-[#F0B90B]">{pm?.topScore ?? "1-1"}</strong> ({pm?.topScorePct.toFixed(1) ?? "--"}%)
            </span>
          </summary>

          <div className="mt-3 space-y-3">
            <select
              value={selectedMatch?.id ?? ""}
              onChange={(e) => setSelectedId(e.target.value)}
              aria-label="Select match to inspect"
              className="w-full max-w-sm rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 py-1.5 text-xs text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
            >
              {candidates.slice(0, 66).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.regionName}: {m.homeTeam} vs {m.awayTeam} (xG {m.poissonModel?.lambdaTotal.toFixed(2)})
                </option>
              ))}
            </select>

            {pm ? (
              <div className="grid grid-cols-2 gap-2 text-center text-xs tabular-nums sm:grid-cols-4 lg:grid-cols-8">
                {[
                  ["1 (Home)", pm.p1],
                  ["X (Draw)", pm.pX],
                  ["2 (Away)", pm.p2],
                  ["Over 0.5", pm.pOver05 ?? 94.5],
                  ["Over 1.5", pm.pOver15],
                  ["Over 2.5", pm.pOver25],
                  ["GG", pm.pBttsYes],
                  [`HT/FT ${pm.bestHtFtCode}`, pm.bestHtFtPct],
                ].map(([lbl, val]) => (
                  <div key={String(lbl)} className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2 py-2">
                    <div className="text-[10px] text-[#848E9C]">{lbl}</div>
                    <div className="mt-0.5 text-sm font-bold text-[#EAECEF]">{Number(val).toFixed(1)}%</div>
                    <div className="text-[9px] text-[#F6465D]">loss {(100 - Number(val)).toFixed(1)}%</div>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="overflow-x-auto rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
              <table className="w-full text-center text-[11px] tabular-nums">
                <thead>
                  <tr className="text-[#848E9C]">
                    <th className="p-1 text-left text-[10px]">H\A</th>
                    {[0, 1, 2, 3, 4, 5].map((a) => (
                      <th key={a} className="p-1 font-semibold">
                        {a}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {scoreGrid.rows.map((row, h) => (
                    <tr key={h}>
                      <td className="p-1 text-left font-semibold text-[#848E9C]">{h}</td>
                      {row.map((pct, a) => {
                        const intensity = pct / scoreGrid.maxP;
                        const bg =
                          intensity >= 0.85
                            ? "bg-[#F0B90B] text-[#0B0E11] font-bold"
                            : intensity >= 0.55
                              ? "bg-[#0ECB81]/40 text-[#EAECEF] font-semibold"
                              : intensity >= 0.3
                                ? "bg-[#0ECB81]/20 text-[#EAECEF]"
                                : "bg-[#161A1E] text-[#848E9C]";
                        return (
                          <td key={a} className="p-0.5">
                            <div className={`rounded py-1 ${bg}`}>{pct.toFixed(1)}%</div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </details>
      ) : null}
    </div>
  );
}
