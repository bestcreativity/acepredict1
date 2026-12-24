import { useMemo, useState } from "react";
import { CheckCircle2, Dices, ShieldAlert, Sparkles, TrendingUp, XCircle } from "lucide-react";
import type {
  HtFtCode,
  VirtualRngBrain,
  VirtualUpcomingMatch,
} from "@/lib/virtual-api";

function samplePoisson(lambda: number): number {
  const safe = Math.max(0.01, lambda);
  const L = Math.exp(-safe);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= Math.random();
  } while (p > L && k < 15);
  return k - 1;
}

function poissonProb(lambda: number, k: number): number {
  let num = Math.exp(-lambda);
  for (let i = 1; i <= k; i++) {
    num *= lambda / i;
  }
  return num;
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
}

type ScannerMode = "lowest-loss" | "best-2plus" | "o25-htft";

export function RngBrainPanel({
  brain,
  upcomingMatches,
}: {
  brain: VirtualRngBrain;
  upcomingMatches: VirtualUpcomingMatch[];
}) {
  const candidates = useMemo(
    () => upcomingMatches.filter((m) => Boolean(m.poissonModel)),
    [upcomingMatches],
  );
  const [selectedId, setSelectedId] = useState<string>(() => candidates[0]?.id ?? "");
  const [scannerMode, setScannerMode] = useState<ScannerMode>("best-2plus");
  const [sandboxRoll, setSandboxRoll] = useState<{
    h1: number;
    a1: number;
    ftH: number;
    ftA: number;
    code: HtFtCode;
  } | null>(null);

  const selectedMatch = useMemo(
    () => candidates.find((m) => m.id === selectedId) ?? candidates[0] ?? null,
    [candidates, selectedId],
  );

  const pm = selectedMatch?.poissonModel ?? null;
  const htFrac = Math.max(0.35, Math.min(0.55, brain.rngFormula.htSharePct / 100));
  const shFrac = 1 - htFrac;
  const l1H = pm ? pm.lambdaHome * htFrac : brain.rngFormula.htHomeAvg;
  const l1A = pm ? pm.lambdaAway * htFrac : brain.rngFormula.htAwayAvg;
  const l2H = pm ? pm.lambdaHome * shFrac : brain.rngFormula.shHomeAvg;
  const l2A = pm ? pm.lambdaAway * shFrac : brain.rngFormula.shAwayAvg;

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
    const roundLbl = (m: VirtualUpcomingMatch) =>
      m.seasonTotalRounds && m.seasonTotalRounds > 0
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
        rows.push({
          ...base,
          key: `${m.id}:${market}`,
          market,
          probPct: p,
          lossPct: Math.max(0, 100 - p),
          odds: o,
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

    return filtered
      .sort((a, b) => b.probPct - a.probPct || (b.odds ?? 0) - (a.odds ?? 0))
      .slice(0, 20);
  }, [candidates, scannerMode]);

  const topRow = rankedCalls[0] ?? null;

  const handleSandboxRoll = () => {
    const h1 = samplePoisson(l1H);
    const a1 = samplePoisson(l1A);
    const ftH = h1 + samplePoisson(l2H);
    const ftA = a1 + samplePoisson(l2A);
    const hr = h1 > a1 ? "1" : h1 === a1 ? "X" : "2";
    const fr = ftH > ftA ? "1" : ftH === ftA ? "X" : "2";
    setSandboxRoll({ h1, a1, ftH, ftA, code: `${hr}/${fr}` as HtFtCode });
  };

  return (
    <div className="space-y-4">
      {/* VERDICT + TRAINING REPORT BANNER */}
      <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#F0B90B]">
              <Dices className="size-3.5" />
              <span>Full-Memory Trained Engine · Every Signal Tested</span>
            </div>
            <h2 className="mt-1 text-base font-bold text-[#EAECEF]">
              Trained on all {brain.totalMatches.toLocaleString()} settled games — locked, honest probabilities
            </h2>
            <p className="mt-0.5 text-xs text-[#848E9C]">
              Combines every historical signal that actually improved unseen accuracy. Past streaks do not predict the next match, and no honest model can promise 99%+ wins at 2.00+ odds.
            </p>
          </div>
          {brain.trainingReport ? (
            <div className="text-[11px] text-[#848E9C] tabular-nums sm:text-right">
              <div>
                Unseen test: <span className="font-semibold text-[#EAECEF]">{brain.trainingReport.testMatches.toLocaleString()}</span> games
              </div>
              <div>
                Log-loss: <span className="font-mono font-semibold text-[#0ECB81]">{brain.trainingReport.combinedLogLoss.toFixed(4)}</span> (O2.5{" "}
                {brain.trainingReport.llO25.toFixed(4)} · 1X2 {brain.trainingReport.ll1x2.toFixed(4)})
              </div>
            </div>
          ) : null}
        </div>

        {/* 4 Core Findings */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <div className="rounded-lg border border-[#0ECB81]/30 bg-[#0B0E11] p-3">
            <div className="text-[11px] text-[#848E9C]">Past → Next Club Memory</div>
            <div className="mt-1 font-mono text-xl font-bold text-[#0ECB81] tabular-nums">
              {brain.memoryTests.goalsResidualCorr >= 0 ? "+" : ""}
              {brain.memoryTests.goalsResidualCorr.toFixed(4)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#848E9C]">0.000 = zero streak carryover</div>
          </div>
          <div className="rounded-lg border border-[#0ECB81]/30 bg-[#0B0E11] p-3">
            <div className="text-[11px] text-[#848E9C]">Same-Round Draw Ratio</div>
            <div className="mt-1 font-mono text-xl font-bold text-[#0ECB81] tabular-nums">
              {brain.sameRoundCheck.drawRatio.toFixed(3)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#848E9C]">1.000 = no round quota</div>
          </div>
          <div className="rounded-lg border border-[#F0B90B]/30 bg-[#0B0E11] p-3">
            <div className="text-[11px] text-[#848E9C]">H2H Repeat Signal</div>
            <div className="mt-1 font-mono text-xl font-bold text-[#F0B90B] tabular-nums">
              +{brain.memoryTests.h2hDiffCorr.toFixed(4)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#848E9C]">{brain.memoryTests.h2hPairs.toLocaleString()} pairs trained</div>
          </div>
          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
            <div className="text-[11px] text-[#848E9C]">Home Goal Advantage</div>
            <div className="mt-1 font-mono text-xl font-bold text-[#EAECEF] tabular-nums">
              {brain.rngFormula.homeBoostRatio.toFixed(2)}×
            </div>
            <div className="mt-0.5 text-[11px] text-[#848E9C]">
              {brain.rngFormula.htSharePct.toFixed(1)}% 1H · {brain.rngFormula.shSharePct.toFixed(1)}% 2H
            </div>
          </div>
        </div>
      </section>

      {/* HONEST RANKED SCANNER: 2.00+ ODDS vs LOWEST LOSS RATE */}
      <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#EAECEF]">
              <TrendingUp className="size-4 text-[#F0B90B]" />
              <span>Honest Trained Scanner (Win % vs Real Loss %)</span>
            </h3>
            <p className="text-[11px] text-[#848E9C]">
              {scannerMode === "best-2plus"
                ? "Every open option at 2.00+ odds ranked by highest trained win chance. Real loss rate is shown honestly—no fake 99% claims."
                : scannerMode === "lowest-loss"
                  ? "The genuinely lowest-loss markets across all open matches (regardless of odds), showing the real tradeoff between safety and 2.00+ odds."
                  : "Strongest trained Over 2.5 and HT/FT (1/1 · 2/2) calls across all open matches."}
            </p>
          </div>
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
        </div>

        {scannerMode === "best-2plus" && topRow ? (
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
                <th className="py-1.5 pr-2">Country · Match</th>
                <th className="px-2 py-1.5">Market</th>
                <th className="px-2 py-1.5 text-right">Odds</th>
                <th className="px-2 py-1.5 text-right">Model Win %</th>
                <th className="py-1.5 pl-2 text-right">Real Loss %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2B3139]/60">
              {rankedCalls.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-[#848E9C]">
                    No open fixtures match this filter right now.
                  </td>
                </tr>
              ) : (
                rankedCalls.map((row) => (
                  <tr
                    key={row.key}
                    onClick={() => setSelectedId(row.matchId)}
                    className="cursor-pointer transition-colors hover:bg-[#0B0E11]/70"
                  >
                    <td className="py-2 pr-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-[#F0B90B]">{row.regionName}</span>
                        <span className="text-[10px] text-[#848E9C]">{row.roundLabel}</span>
                      </div>
                      <div className="font-semibold text-[#EAECEF]">{row.fixture}</div>
                    </td>
                    <td className="px-2 py-2 font-semibold text-[#EAECEF]">{row.market}</td>
                    <td className="px-2 py-2 text-right font-mono text-[#F0B90B]">
                      {row.odds !== null ? row.odds.toFixed(2) : "—"}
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
                      className={`py-2 pl-2 text-right font-semibold ${
                        row.lossPct <= 10 ? "text-[#0ECB81]" : "text-[#F6465D]"
                      }`}
                    >
                      {row.lossPct.toFixed(1)}%
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* LOCKED EXACT MATCH MODEL & HEATMAP */}
      <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#EAECEF]">
              <Sparkles className="size-4 text-[#0ECB81]" />
              <span>Locked Exact Match Probabilities (Never Changes on Click)</span>
            </h3>
            <p className="text-[11px] text-[#848E9C]">
              Every probability below is mathematically fixed from the full-memory trained model. Nothing random changes these numbers.
            </p>
          </div>
          {candidates.length > 0 ? (
            <select
              value={selectedMatch?.id ?? ""}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setSandboxRoll(null);
              }}
              aria-label="Select match to inspect"
              className="max-w-xs rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 py-1.5 text-xs text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
            >
              {candidates.slice(0, 66).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.regionName}: {m.homeTeam} vs {m.awayTeam} (xG {m.poissonModel?.lambdaTotal.toFixed(2)})
                </option>
              ))}
            </select>
          ) : null}
        </div>

        {/* 4 Goal Rates */}
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: "1H Home Rate", val: l1H, sub: selectedMatch?.homeTeam ?? "Home" },
            { label: "1H Away Rate", val: l1A, sub: selectedMatch?.awayTeam ?? "Away" },
            { label: "2H Home Rate", val: l2H, sub: selectedMatch?.homeTeam ?? "Home" },
            { label: "2H Away Rate", val: l2A, sub: selectedMatch?.awayTeam ?? "Away" },
          ].map((d) => (
            <div key={d.label} className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2.5 text-center">
              <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">{d.label}</div>
              <div className="mt-1 font-mono text-lg font-bold text-[#F0B90B] tabular-nums">
                λ = {d.val.toFixed(2)}
              </div>
              <div className="truncate text-[10px] text-[#848E9C]">{d.sub} expected</div>
            </div>
          ))}
        </div>

        {pm ? (
          <div className="mt-3 grid grid-cols-2 gap-2 text-center text-xs tabular-nums sm:grid-cols-4 lg:grid-cols-8">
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

        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          {/* Exact Score Probability Heatmap */}
          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
            <div className="mb-2 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#EAECEF]">
                Exact Score Probability Map (Home rows × Away cols)
              </span>
              <span className="text-[#848E9C] tabular-nums">
                Top: <strong className="text-[#F0B90B]">{pm?.topScore ?? "1-1"}</strong> ({pm?.topScorePct.toFixed(1) ?? "--"}%)
              </span>
            </div>
            <div className="overflow-x-auto">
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

          {/* All Trained Memory Signals */}
          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
            <div className="mb-2 text-[11px] font-semibold text-[#EAECEF]">
              Every Historical Signal Tested & Trained (Zero Points Untouched)
            </div>
            <div className="space-y-1.5">
              {(brain.trainingReport?.signals ?? []).map((sig) => (
                <div
                  key={sig.label}
                  className="flex items-start justify-between gap-2 rounded border border-[#2B3139] bg-[#161A1E] px-2.5 py-1.5 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-semibold text-[#EAECEF]">
                      {sig.status === "kept" ? (
                        <CheckCircle2 className="size-3.5 shrink-0 text-[#0ECB81]" />
                      ) : (
                        <XCircle className="size-3.5 shrink-0 text-[#848E9C]" />
                      )}
                      <span>{sig.label}</span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-[#848E9C]">{sig.note}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-semibold ${
                      sig.status === "kept"
                        ? "border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#0ECB81]"
                        : "border-[#2B3139] bg-[#0B0E11] text-[#848E9C]"
                    }`}
                  >
                    {sig.setting}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Optional collapsed random variance check */}
        <details className="mt-4 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2 text-xs text-[#848E9C]">
          <summary className="cursor-pointer font-semibold text-[#848E9C] hover:text-[#EAECEF]">
            Optional: Watch a random variance sample (not connected to the live game)
          </summary>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleSandboxRoll}
              className="cursor-pointer rounded border border-[#2B3139] bg-[#161A1E] px-2.5 py-1 text-[11px] font-semibold text-[#EAECEF] hover:border-[#F0B90B]/60"
            >
              Sample 1 Random Outcome
            </button>
            {sandboxRoll ? (
              <span className="tabular-nums text-[#EAECEF]">
                Sampled: HT <strong>{sandboxRoll.h1}–{sandboxRoll.a1}</strong> → FT{" "}
                <strong className="text-[#F0B90B]">{sandboxRoll.ftH}–{sandboxRoll.ftA}</strong> ({sandboxRoll.code})
              </span>
            ) : (
              <span className="text-[11px]">
                Just a reminder that even a 70% probability loses ~3 times out of 10.
              </span>
            )}
          </div>
        </details>
      </section>

      {/* HARD PROOF TABLES */}
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="space-y-4 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
          <div>
            <h3 className="text-sm font-bold text-[#EAECEF]">Proof 1: Past Streaks Do Not Shift the Next Game</h3>
            <p className="text-[11px] text-[#848E9C]">
              Even after 3 straight wins, 3 losses, 3 Over 2.5s, or 3 Under 2.5s, the very next game matches each club&apos;s normal baseline.
            </p>
          </div>
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                <th className="py-1.5 pr-2">After Streak</th>
                <th className="px-2 py-1.5 text-right">Samples</th>
                <th className="px-2 py-1.5 text-right">Actual Next</th>
                <th className="py-1.5 pl-2 text-right">Expected</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2B3139]/60">
              <tr>
                <td className="py-1.5 pr-2 font-semibold text-[#EAECEF]">3 straight Wins</td>
                <td className="px-2 py-1.5 text-right text-[#848E9C]">{brain.streakProof.after3Wins.n.toLocaleString()}</td>
                <td className="px-2 py-1.5 text-right font-bold text-[#0ECB81]">{brain.streakProof.after3Wins.actualPts.toFixed(3)} pts</td>
                <td className="py-1.5 pl-2 text-right text-[#848E9C]">{brain.streakProof.after3Wins.expectedPts.toFixed(3)} pts</td>
              </tr>
              <tr>
                <td className="py-1.5 pr-2 font-semibold text-[#EAECEF]">3 straight Losses</td>
                <td className="px-2 py-1.5 text-right text-[#848E9C]">{brain.streakProof.after3Losses.n.toLocaleString()}</td>
                <td className="px-2 py-1.5 text-right font-bold text-[#EAECEF]">{brain.streakProof.after3Losses.actualPts.toFixed(3)} pts</td>
                <td className="py-1.5 pl-2 text-right text-[#848E9C]">{brain.streakProof.after3Losses.expectedPts.toFixed(3)} pts</td>
              </tr>
              <tr>
                <td className="py-1.5 pr-2 font-semibold text-[#EAECEF]">3 straight Over 2.5</td>
                <td className="px-2 py-1.5 text-right text-[#848E9C]">{brain.streakProof.after3O25.n.toLocaleString()}</td>
                <td className="px-2 py-1.5 text-right font-bold text-[#F0B90B]">{brain.streakProof.after3O25.actualPct.toFixed(1)}%</td>
                <td className="py-1.5 pl-2 text-right text-[#848E9C]">{brain.streakProof.after3O25.expectedPct.toFixed(1)}%</td>
              </tr>
              <tr>
                <td className="py-1.5 pr-2 font-semibold text-[#EAECEF]">3 straight Under 2.5</td>
                <td className="px-2 py-1.5 text-right text-[#848E9C]">{brain.streakProof.after3U25.n.toLocaleString()}</td>
                <td className="px-2 py-1.5 text-right font-bold text-[#EAECEF]">{brain.streakProof.after3U25.actualPct.toFixed(1)}%</td>
                <td className="py-1.5 pl-2 text-right text-[#848E9C]">{brain.streakProof.after3U25.expectedPct.toFixed(1)}%</td>
              </tr>
            </tbody>
          </table>

          <div className="pt-1">
            <h4 className="text-xs font-bold text-[#EAECEF]">
              Same-Round Independence ({brain.sameRoundCheck.roundsAnalyzed} rounds · avg {brain.sameRoundCheck.avgPerRound} games)
            </h4>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs tabular-nums sm:grid-cols-4">
              {[
                ["Home Win", brain.sameRoundCheck.homeWinRatio, brain.sameRoundCheck.homeWinObsSdPct, brain.sameRoundCheck.homeWinExpSdPct],
                ["Draw", brain.sameRoundCheck.drawRatio, brain.sameRoundCheck.drawObsSdPct, brain.sameRoundCheck.drawExpSdPct],
                ["Over 2.5", brain.sameRoundCheck.o25Ratio, brain.sameRoundCheck.o25ObsSdPct, brain.sameRoundCheck.o25ExpSdPct],
                ["Comeback", brain.sameRoundCheck.comebackRatio, brain.sameRoundCheck.comebackObsSdPct, brain.sameRoundCheck.comebackExpSdPct],
              ].map(([lbl, ratio, obs, exp]) => (
                <div key={String(lbl)} className="rounded border border-[#2B3139] bg-[#0B0E11] p-2 text-center">
                  <div className="text-[10px] text-[#848E9C]">{lbl}</div>
                  <div className="font-mono font-bold text-[#0ECB81]">{Number(ratio).toFixed(3)}</div>
                  <div className="text-[9px] text-[#848E9C]">
                    {Number(obs).toFixed(1)}% vs {Number(exp).toFixed(1)}%
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
          <div>
            <h3 className="text-sm font-bold text-[#EAECEF]">Proof 2: The Poisson Fingerprint (VMR ≈ 1.00)</h3>
            <p className="text-[11px] text-[#848E9C]">
              A pure Poisson RNG has Variance ÷ Mean = 1.00. Slightly above 1.00 (1.03–1.11) reflects fixed club strengths sharing the same league.
            </p>
          </div>
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                <th className="py-1.5 pr-2">Channel</th>
                <th className="px-2 py-1.5 text-right">Mean</th>
                <th className="px-2 py-1.5 text-right">Variance</th>
                <th className="px-2 py-1.5 text-right">VMR</th>
                <th className="py-1.5 pl-2 text-right">Max</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2B3139]/60">
              {brain.poissonFingerprint.map((r) => (
                <tr key={r.label}>
                  <td className="py-1.5 pr-2 font-semibold text-[#EAECEF]">{r.label}</td>
                  <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.mean.toFixed(3)}</td>
                  <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.variance.toFixed(3)}</td>
                  <td className="px-2 py-1.5 text-right font-mono font-bold text-[#0ECB81]">{r.vmr.toFixed(3)}</td>
                  <td className="py-1.5 pl-2 text-right text-[#F0B90B]">{r.max}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="pt-1">
            <h4 className="text-xs font-bold text-[#EAECEF]">Actual Goals vs Pure Poisson Curve (0 to 6+)</h4>
            <table className="mt-2 w-full text-left text-[11px] tabular-nums">
              <thead>
                <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                  <th className="py-1 pr-2">Goals</th>
                  <th className="px-2 py-1 text-right">Home Real</th>
                  <th className="px-2 py-1 text-right">Home Pois</th>
                  <th className="px-2 py-1 text-right">Away Real</th>
                  <th className="py-1 pl-2 text-right">Away Pois</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2B3139]/50">
                {brain.goalDistribution.map((g) => (
                  <tr key={g.goals}>
                    <td className="py-1 pr-2 font-semibold text-[#EAECEF]">{g.goals === 6 ? "6+" : g.goals}</td>
                    <td className="px-2 py-1 text-right text-[#EAECEF]">{g.homeActualPct.toFixed(1)}%</td>
                    <td className="px-2 py-1 text-right text-[#848E9C]">{g.homePoissonPct.toFixed(1)}%</td>
                    <td className="px-2 py-1 text-right text-[#EAECEF]">{g.awayActualPct.toFixed(1)}%</td>
                    <td className="py-1 pl-2 text-right text-[#848E9C]">{g.awayPoissonPct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
