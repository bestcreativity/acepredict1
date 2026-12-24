import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Flame, ShieldAlert, Target, TrendingUp } from "lucide-react";
import type {
  HtFtCode,
  VirtualOver25HtFtStudy,
  VirtualUpcomingMatch,
} from "@/lib/virtual-api";

const ALL_HT_FT_CODES: HtFtCode[] = [
  "1/1",
  "2/2",
  "X/1",
  "X/2",
  "X/X",
  "1/X",
  "2/X",
  "2/1",
  "1/2",
];

function signalLabel(strength: "strong" | "moderate" | "flat"): {
  text: string;
  tone: string;
} {
  if (strength === "strong") {
    return { text: "Strong signal", tone: "text-[#0ECB81] border-[#0ECB81]/40 bg-[#0ECB81]/10" };
  }
  if (strength === "moderate") {
    return { text: "Moderate", tone: "text-[#F0B90B] border-[#F0B90B]/40 bg-[#F0B90B]/10" };
  }
  return { text: "Flat / noisy", tone: "text-[#848E9C] border-[#2B3139] bg-[#0B0E11]" };
}

function codeTone(code: HtFtCode): string {
  if (code === "1/2" || code === "2/1") return "text-[#F0B90B] font-bold";
  if (code === "1/X" || code === "2/X") return "text-[#F6465D] font-semibold";
  if (code === "1/1" || code === "2/2") return "text-[#0ECB81] font-semibold";
  return "text-[#EAECEF] font-semibold";
}

function formatMatchday(name: string | undefined, total?: number): string {
  if (!name) return "MD --";
  return total && total > 0 ? `MD ${name}/${total}` : `MD ${name}`;
}

export function Over25HtFtLabPanel({
  study,
  upcomingMatches,
  onSelectMatch,
}: {
  study: VirtualOver25HtFtStudy;
  upcomingMatches: VirtualUpcomingMatch[];
  onSelectMatch: (matchId: string) => void;
}) {
  const [o25View, setO25View] = useState<"over" | "under">("over");
  const [selectedHtFtCode, setSelectedHtFtCode] = useState<HtFtCode>("1/1");

  const withModel = useMemo(
    () => upcomingMatches.filter((m) => Boolean(m.poissonModel)),
    [upcomingMatches],
  );

  const o25Ranked = useMemo(() => {
    const sorted = [...withModel].sort((a, b) => {
      const pa = a.poissonModel?.pOver25 ?? 0;
      const pb = b.poissonModel?.pOver25 ?? 0;
      return o25View === "over" ? pb - pa : pa - pb;
    });
    return sorted.slice(0, 15);
  }, [withModel, o25View]);

  const htFtRanked = useMemo(() => {
    return [...withModel]
      .sort((a, b) => {
        const pa = a.poissonModel?.htFtProbs?.[selectedHtFtCode] ?? 0;
        const pb = b.poissonModel?.htFtProbs?.[selectedHtFtCode] ?? 0;
        return pb - pa;
      })
      .slice(0, 15);
  }, [withModel, selectedHtFtCode]);

  const selectedCodeBacktest = useMemo(
    () => study.htFtBacktest.find((r) => r.code === selectedHtFtCode) ?? null,
    [study.htFtBacktest, selectedHtFtCode],
  );

  const selectedCodeHistorical = useMemo(
    () => study.htFtCodeBreakdown.find((r) => r.code === selectedHtFtCode) ?? null,
    [study.htFtCodeBreakdown, selectedHtFtCode],
  );

  const top10O25 = study.o25TopTiers.find((t) => t.tierLabel === "Top 10%");
  const c11Bt = study.htFtBacktest.find((r) => r.code === "1/1");
  const c22Bt = study.htFtBacktest.find((r) => r.code === "2/2");
  const hottestLeague = study.leagueBreakdown[0];
  const coldestLeague = study.leagueBreakdown[study.leagueBreakdown.length - 1];
  const leagueSpread =
    hottestLeague && coldestLeague
      ? (hottestLeague.o25Pct - coldestLeague.o25Pct).toFixed(1)
      : "0.0";

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#F0B90B]">
              <Target className="size-3.5" />
              <span>Deep Over 2.5 & HT/FT Lab · Odds Ignored</span>
            </div>
            <h2 className="mt-1 text-base font-bold text-[#EAECEF]">
              Calibrated goal & half-time/full-time study across {study.totalMatches.toLocaleString()} settled matches
            </h2>
            <p className="mt-0.5 text-xs text-[#848E9C]">
              Model uses shrinkage prior {study.modelMetrics.priorUsed} with blended Home/Away venue splits (log-loss{" "}
              <span className="font-mono text-[#EAECEF]">{study.modelMetrics.o25LogLoss.toFixed(4)}</span> for O2.5 ·{" "}
              <span className="font-mono text-[#EAECEF]">{study.modelMetrics.htFtLogLoss.toFixed(4)}</span> for HT/FT). Zero odds used.
            </p>
          </div>
          <div className="text-[11px] text-[#848E9C] tabular-nums sm:text-right">
            <div>
              Avg goals: <span className="font-semibold text-[#EAECEF]">{study.avgFtGoals.toFixed(2)}</span> FT ({study.avgHtGoals.toFixed(2)} 1H ·{" "}
              {study.avgShGoals.toFixed(2)} 2H)
            </div>
            <div>
              Walk-forward test: <span className="font-semibold text-[#EAECEF]">{study.modelMetrics.testMatches.toLocaleString()}</span> unseen games
            </div>
          </div>
        </div>

        {/* 4 Key Takeaways */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
            <div className="text-[11px] text-[#848E9C]">Overall Over 2.5</div>
            <div className="mt-1 text-xl font-bold text-[#EAECEF] tabular-nums">{study.overallO25Pct.toFixed(1)}%</div>
            <div className="mt-0.5 text-[11px] text-[#848E9C] tabular-nums">
              O3.5: {study.overallO35Pct.toFixed(1)}% · GG: {study.overallBttsPct.toFixed(1)}%
            </div>
          </div>
          <div className="rounded-lg border border-[#0ECB81]/30 bg-[#0B0E11] p-3">
            <div className="text-[11px] text-[#848E9C]">Top 10% O2.5 (Unseen)</div>
            <div className="mt-1 text-xl font-bold text-[#0ECB81] tabular-nums">
              {top10O25 ? `${top10O25.actualO25Pct.toFixed(1)}%` : "--"}
            </div>
            <div className="mt-0.5 text-[11px] text-[#848E9C] tabular-nums">
              {top10O25
                ? `${top10O25.liftPct >= 0 ? "+" : ""}${top10O25.liftPct.toFixed(1)}% vs base (${top10O25.matches} games)`
                : "Needs more history"}
            </div>
          </div>
          <div className="rounded-lg border border-[#F0B90B]/30 bg-[#0B0E11] p-3">
            <div className="text-[11px] text-[#848E9C]">Strongest HT/FT (Top 10%)</div>
            <div className="mt-1 text-xl font-bold text-[#F0B90B] tabular-nums">
              {c11Bt ? `1/1: ${c11Bt.top10Pct.toFixed(1)}%` : "--"}
            </div>
            <div className="mt-0.5 text-[11px] text-[#848E9C] tabular-nums">
              {c11Bt && c22Bt
                ? `2/2: ${c22Bt.top10Pct.toFixed(1)}% (+${c22Bt.liftTop10Pct.toFixed(1)}% lift)`
                : "Needs more history"}
            </div>
          </div>
          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
            <div className="text-[11px] text-[#848E9C]">League O2.5 Spread</div>
            <div className="mt-1 text-xl font-bold text-[#EAECEF] tabular-nums">+{leagueSpread}%</div>
            <div className="mt-0.5 truncate text-[11px] text-[#848E9C] tabular-nums">
              {hottestLeague && coldestLeague
                ? `${hottestLeague.regionName} ${hottestLeague.o25Pct.toFixed(1)}% vs ${coldestLeague.regionName} ${coldestLeague.o25Pct.toFixed(1)}%`
                : "--"}
            </div>
          </div>
        </div>
      </section>

      {/* LIVE RADARS: Upcoming Over 2.5 & HT/FT */}
      <div className="grid gap-4 xl:grid-cols-2">
        {/* Live Upcoming Over 2.5 / Under 2.5 Radar */}
        <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#EAECEF]">
                {o25View === "over" ? (
                  <Flame className="size-4 text-[#0ECB81]" />
                ) : (
                  <ShieldAlert className="size-4 text-[#F6465D]" />
                )}
                <span>Live Upcoming {o25View === "over" ? "Over 2.5" : "Under 2.5 Traps"}</span>
              </h3>
              <p className="text-[11px] text-[#848E9C]">
                Ranked purely by calibrated Poisson goal probabilities ({withModel.length} open fixtures).
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-[#2B3139] bg-[#0B0E11] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setO25View("over")}
                className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  o25View === "over"
                    ? "bg-[#0ECB81] text-[#0B0E11]"
                    : "text-[#848E9C] hover:text-[#EAECEF]"
                }`}
              >
                Top O2.5
              </button>
              <button
                type="button"
                onClick={() => setO25View("under")}
                className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  o25View === "under"
                    ? "bg-[#F6465D] text-[#0B0E11]"
                    : "text-[#848E9C] hover:text-[#EAECEF]"
                }`}
              >
                Under 2.5 Traps
              </button>
            </div>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                  <th className="py-1.5 pr-2">Country · Match</th>
                  <th className="px-2 py-1.5 text-right">xG</th>
                  <th className="px-2 py-1.5 text-right">O2.5</th>
                  <th className="px-2 py-1.5 text-right">U2.5</th>
                  <th className="px-2 py-1.5 text-right">O3.5</th>
                  <th className="py-1.5 pl-2 text-right">Top Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2B3139]/60">
                {o25Ranked.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[#848E9C]">
                      No open fixtures loaded right now.
                    </td>
                  </tr>
                ) : (
                  o25Ranked.map((m) => {
                    const pm = m.poissonModel!;
                    return (
                      <tr
                        key={m.id}
                        onClick={() => onSelectMatch(m.id)}
                        className="cursor-pointer transition-colors hover:bg-[#0B0E11]/70"
                      >
                        <td className="py-2 pr-2">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-[#F0B90B]">{m.regionName}</span>
                            <span className="text-[10px] text-[#848E9C]">{formatMatchday(m.roundName, m.seasonTotalRounds)}</span>
                          </div>
                          <div className="font-semibold text-[#EAECEF]">
                            {m.homeTeam} vs {m.awayTeam}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right text-[#EAECEF]">{pm.lambdaTotal.toFixed(2)}</td>
                        <td
                          className={`px-2 py-2 text-right font-bold ${
                            pm.pOver25 >= 65
                              ? "text-[#0ECB81]"
                              : pm.pOver25 <= 50
                                ? "text-[#F6465D]"
                                : "text-[#EAECEF]"
                          }`}
                        >
                          {pm.pOver25.toFixed(1)}%
                        </td>
                        <td className="px-2 py-2 text-right text-[#848E9C]">{pm.pUnder25.toFixed(1)}%</td>
                        <td className="px-2 py-2 text-right text-[#848E9C]">{pm.pOver35.toFixed(1)}%</td>
                        <td className="py-2 pl-2 text-right text-[#EAECEF]">
                          {pm.topScore} <span className="text-[10px] text-[#848E9C]">({pm.topScorePct.toFixed(1)}%)</span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Live Upcoming HT/FT Radar */}
        <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#EAECEF]">
                <TrendingUp className="size-4 text-[#F0B90B]" />
                <span>Live Upcoming HT/FT Radar ({selectedHtFtCode})</span>
              </h3>
              <p className="text-[11px] text-[#848E9C]">
                {selectedCodeBacktest
                  ? `Base ${selectedCodeBacktest.basePct.toFixed(1)}% → Top 10% hit ${selectedCodeBacktest.top10Pct.toFixed(1)}% on unseen data`
                  : "Ranked by independent 1H × 2H Poisson model."}
                {selectedCodeHistorical
                  ? ` · O2.5 when ${selectedHtFtCode}: ${selectedCodeHistorical.o25Pct.toFixed(1)}%`
                  : ""}
              </p>
            </div>
            {selectedCodeBacktest ? (
              <span
                className={`rounded border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                  signalLabel(selectedCodeBacktest.signalStrength).tone
                }`}
              >
                {signalLabel(selectedCodeBacktest.signalStrength).text}
              </span>
            ) : null}
          </div>

          <div className="mt-2.5 flex flex-wrap gap-1">
            {ALL_HT_FT_CODES.map((code) => {
              const bt = study.htFtBacktest.find((r) => r.code === code);
              const active = selectedHtFtCode === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setSelectedHtFtCode(code)}
                  className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] font-bold transition-colors ${
                    active
                      ? "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
                      : "border-[#2B3139] bg-[#0B0E11] text-[#EAECEF] hover:border-[#F0B90B]/50"
                  }`}
                >
                  {code}
                  {bt && bt.signalStrength === "strong" && !active ? (
                    <span className="ml-1 inline-block size-1.5 rounded-full bg-[#0ECB81]" />
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                  <th className="py-1.5 pr-2">Country · Match</th>
                  <th className="px-2 py-1.5 text-right">xG</th>
                  <th className="px-2 py-1.5 text-right">{selectedHtFtCode} %</th>
                  <th className="px-2 py-1.5 text-right">O2.5 %</th>
                  <th className="py-1.5 pl-2 text-right">Top HT/FT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2B3139]/60">
                {htFtRanked.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-[#848E9C]">
                      No open fixtures loaded right now.
                    </td>
                  </tr>
                ) : (
                  htFtRanked.map((m) => {
                    const pm = m.poissonModel!;
                    const pCode = pm.htFtProbs?.[selectedHtFtCode] ?? 0;
                    return (
                      <tr
                        key={m.id}
                        onClick={() => onSelectMatch(m.id)}
                        className="cursor-pointer transition-colors hover:bg-[#0B0E11]/70"
                      >
                        <td className="py-2 pr-2">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-[#F0B90B]">{m.regionName}</span>
                            <span className="text-[10px] text-[#848E9C]">{formatMatchday(m.roundName, m.seasonTotalRounds)}</span>
                          </div>
                          <div className="font-semibold text-[#EAECEF]">
                            {m.homeTeam} vs {m.awayTeam}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right text-[#EAECEF]">{pm.lambdaTotal.toFixed(2)}</td>
                        <td className="px-2 py-2 text-right font-bold text-[#0ECB81]">{pCode.toFixed(1)}%</td>
                        <td className="px-2 py-2 text-right text-[#848E9C]">{pm.pOver25.toFixed(1)}%</td>
                        <td className={`py-2 pl-2 text-right ${codeTone(pm.bestHtFtCode)}`}>
                          {pm.bestHtFtCode}{" "}
                          <span className="font-normal text-[10px] text-[#848E9C]">({pm.bestHtFtPct.toFixed(1)}%)</span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* ALL 9 HT/FT × OVER 2.5 / O3.5 / GG MATRIX */}
      <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#EAECEF]">All 9 HT/FT Outcomes × Over 2.5, Over 3.5 & GG</h3>
            <p className="text-[11px] text-[#848E9C]">
              Comebacks (1/2 & 2/1) hit 100% Over 2.5 and 100% GG mathematically. X/X stalemates crush Over 2.5.
            </p>
          </div>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                <th className="py-1.5 pr-2">HT/FT</th>
                <th className="px-2 py-1.5 text-right">Count</th>
                <th className="px-2 py-1.5 text-right">Share</th>
                <th className="px-2 py-1.5 text-right">Avg 1H</th>
                <th className="px-2 py-1.5 text-right">Avg 2H</th>
                <th className="px-2 py-1.5 text-right">Avg FT</th>
                <th className="px-2 py-1.5 text-right">Over 2.5</th>
                <th className="px-2 py-1.5 text-right">Over 3.5</th>
                <th className="py-1.5 pl-2 text-right">GG</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2B3139]/60">
              {study.htFtCodeBreakdown.map((r) => (
                <tr key={r.code} className="hover:bg-[#0B0E11]/50">
                  <td className={`py-1.5 pr-2 ${codeTone(r.code)}`}>{r.code}</td>
                  <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.count.toLocaleString()}</td>
                  <td className="px-2 py-1.5 text-right text-[#EAECEF]">{r.sharePct.toFixed(1)}%</td>
                  <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.avgHtGoals.toFixed(2)}</td>
                  <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.avgShGoals.toFixed(2)}</td>
                  <td className="px-2 py-1.5 text-right font-semibold text-[#EAECEF]">{r.avgFtGoals.toFixed(2)}</td>
                  <td
                    className={`px-2 py-1.5 text-right font-bold ${
                      r.o25Pct >= 70
                        ? "text-[#0ECB81]"
                        : r.o25Pct <= 35
                          ? "text-[#F6465D]"
                          : "text-[#EAECEF]"
                    }`}
                  >
                    {r.o25Pct.toFixed(1)}%
                  </td>
                  <td className="px-2 py-1.5 text-right text-[#EAECEF]">{r.o35Pct.toFixed(1)}%</td>
                  <td className="py-1.5 pl-2 text-right text-[#EAECEF]">{r.bttsPct.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* HT GOAL COUNT + TOP HT SCORES */}
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
          <h3 className="text-sm font-bold text-[#EAECEF]">Over 2.5 by Half-Time Goal Count</h3>
          <p className="text-[11px] text-[#848E9C]">
            Notice avg 2H goals stays flat (~1.6–1.8) regardless of how many goals fell in the 1st half.
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                  <th className="py-1.5 pr-2">HT Goals</th>
                  <th className="px-2 py-1.5 text-right">Share</th>
                  <th className="px-2 py-1.5 text-right">Avg 2H</th>
                  <th className="px-2 py-1.5 text-right">Avg FT</th>
                  <th className="px-2 py-1.5 text-right">O2.5 %</th>
                  <th className="py-1.5 pl-2 text-right">O3.5 %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2B3139]/60">
                {study.htGoalBreakdown.map((r) => (
                  <tr key={r.label}>
                    <td className="py-1.5 pr-2 font-semibold text-[#EAECEF]">{r.label}</td>
                    <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.sharePct.toFixed(1)}%</td>
                    <td className="px-2 py-1.5 text-right text-[#F0B90B]">{r.avgShGoals.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-right text-[#EAECEF]">{r.avgFtGoals.toFixed(2)}</td>
                    <td
                      className={`px-2 py-1.5 text-right font-bold ${
                        r.o25Pct >= 80
                          ? "text-[#0ECB81]"
                          : r.o25Pct <= 30
                            ? "text-[#F6465D]"
                            : "text-[#EAECEF]"
                      }`}
                    >
                      {r.o25Pct.toFixed(1)}%
                    </td>
                    <td className="py-1.5 pl-2 text-right text-[#848E9C]">{r.o35Pct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
          <h3 className="text-sm font-bold text-[#EAECEF]">Top 10 Half-Time Scores → Full-Time Goals</h3>
          <p className="text-[11px] text-[#848E9C]">
            How each common HT score finishes on Over 2.5, Over 3.5, and full comeback flips.
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                  <th className="py-1.5 pr-2">HT</th>
                  <th className="px-2 py-1.5 text-right">Share</th>
                  <th className="px-2 py-1.5 text-right">Avg 2H</th>
                  <th className="px-2 py-1.5 text-right">O2.5 %</th>
                  <th className="px-2 py-1.5 text-right">O3.5 %</th>
                  <th className="py-1.5 pl-2 text-right">Flip %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2B3139]/60">
                {study.topHtScores.map((r) => (
                  <tr key={r.score}>
                    <td className="py-1.5 pr-2 font-mono font-bold text-[#EAECEF]">{r.score}</td>
                    <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.sharePct.toFixed(1)}%</td>
                    <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.avgShGoals.toFixed(2)}</td>
                    <td
                      className={`px-2 py-1.5 text-right font-bold ${
                        r.o25Pct >= 80
                          ? "text-[#0ECB81]"
                          : r.o25Pct <= 30
                            ? "text-[#F6465D]"
                            : "text-[#EAECEF]"
                      }`}
                    >
                      {r.o25Pct.toFixed(1)}%
                    </td>
                    <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.o35Pct.toFixed(1)}%</td>
                    <td className="py-1.5 pl-2 text-right text-[#F0B90B]">{r.comebackPct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* LEAGUE BREAKDOWN */}
      <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
        <h3 className="text-sm font-bold text-[#EAECEF]">Over 2.5 & HT/FT Rates by League</h3>
        <p className="text-[11px] text-[#848E9C]">
          Huge league-level goal environment difference—target high-scoring countries for O2.5 and tread carefully in low-scoring leagues.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                <th className="py-1.5 pr-2">Country</th>
                <th className="px-2 py-1.5 text-right">Games</th>
                <th className="px-2 py-1.5 text-right">O2.5 %</th>
                <th className="px-2 py-1.5 text-right">O3.5 %</th>
                <th className="px-2 py-1.5 text-right">GG %</th>
                <th className="px-2 py-1.5 text-right">Avg FT</th>
                <th className="px-2 py-1.5 text-right">1/1 %</th>
                <th className="px-2 py-1.5 text-right">2/2 %</th>
                <th className="px-2 py-1.5 text-right">X/1 %</th>
                <th className="px-2 py-1.5 text-right">X/X %</th>
                <th className="py-1.5 pl-2 text-right">Flip %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2B3139]/60">
              {study.leagueBreakdown.map((l) => (
                <tr key={l.leagueId} className="hover:bg-[#0B0E11]/50">
                  <td className="py-1.5 pr-2 font-bold text-[#F0B90B]">{l.regionName}</td>
                  <td className="px-2 py-1.5 text-right text-[#848E9C]">{l.matches.toLocaleString()}</td>
                  <td
                    className={`px-2 py-1.5 text-right font-bold ${
                      l.o25Pct >= 61
                        ? "text-[#0ECB81]"
                        : l.o25Pct <= 56
                          ? "text-[#F6465D]"
                          : "text-[#EAECEF]"
                    }`}
                  >
                    {l.o25Pct.toFixed(1)}%
                  </td>
                  <td className="px-2 py-1.5 text-right text-[#EAECEF]">{l.o35Pct.toFixed(1)}%</td>
                  <td className="px-2 py-1.5 text-right text-[#EAECEF]">{l.bttsPct.toFixed(1)}%</td>
                  <td className="px-2 py-1.5 text-right text-[#EAECEF]">{l.avgFtGoals.toFixed(2)}</td>
                  <td className="px-2 py-1.5 text-right text-[#0ECB81]">{l.c11Pct.toFixed(1)}%</td>
                  <td className="px-2 py-1.5 text-right text-[#EAECEF]">{l.c22Pct.toFixed(1)}%</td>
                  <td className="px-2 py-1.5 text-right text-[#848E9C]">{l.cx1Pct.toFixed(1)}%</td>
                  <td className="px-2 py-1.5 text-right text-[#848E9C]">{l.cxxPct.toFixed(1)}%</td>
                  <td className="py-1.5 pl-2 text-right text-[#F0B90B]">{l.comebackPct.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* HOT VS COLD CLUBS */}
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#0ECB81]">
            <ArrowUpRight className="size-4" />
            <span>Top 10 Hottest Over 2.5 Clubs</span>
          </h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                  <th className="py-1.5 pr-2">Country · Club</th>
                  <th className="px-2 py-1.5 text-right">n</th>
                  <th className="px-2 py-1.5 text-right">O2.5 %</th>
                  <th className="px-2 py-1.5 text-right">O3.5 %</th>
                  <th className="px-2 py-1.5 text-right">Avg G</th>
                  <th className="py-1.5 pl-2 text-right">GF/GA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2B3139]/60">
                {study.hotO25Teams.map((t) => (
                  <tr key={`${t.leagueId}:${t.team}`}>
                    <td className="py-1.5 pr-2">
                      <span className="font-bold text-[#F0B90B]">{t.regionName}</span>{" "}
                      <span className="font-semibold text-[#EAECEF]">{t.team}</span>
                    </td>
                    <td className="px-2 py-1.5 text-right text-[#848E9C]">{t.matches}</td>
                    <td className="px-2 py-1.5 text-right font-bold text-[#0ECB81]">{t.o25Pct.toFixed(1)}%</td>
                    <td className="px-2 py-1.5 text-right text-[#EAECEF]">{t.o35Pct.toFixed(1)}%</td>
                    <td className="px-2 py-1.5 text-right text-[#EAECEF]">{t.avgTotalGoals.toFixed(2)}</td>
                    <td className="py-1.5 pl-2 text-right text-[#848E9C]">
                      {t.avgGf.toFixed(2)}/{t.avgGa.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#F6465D]">
            <ArrowDownRight className="size-4" />
            <span>Top 10 Coldest Over 2.5 Clubs (Traps)</span>
          </h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                  <th className="py-1.5 pr-2">Country · Club</th>
                  <th className="px-2 py-1.5 text-right">n</th>
                  <th className="px-2 py-1.5 text-right">O2.5 %</th>
                  <th className="px-2 py-1.5 text-right">O3.5 %</th>
                  <th className="px-2 py-1.5 text-right">Avg G</th>
                  <th className="py-1.5 pl-2 text-right">GF/GA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2B3139]/60">
                {study.coldO25Teams.map((t) => (
                  <tr key={`${t.leagueId}:${t.team}`}>
                    <td className="py-1.5 pr-2">
                      <span className="font-bold text-[#F0B90B]">{t.regionName}</span>{" "}
                      <span className="font-semibold text-[#EAECEF]">{t.team}</span>
                    </td>
                    <td className="px-2 py-1.5 text-right text-[#848E9C]">{t.matches}</td>
                    <td className="px-2 py-1.5 text-right font-bold text-[#F6465D]">{t.o25Pct.toFixed(1)}%</td>
                    <td className="px-2 py-1.5 text-right text-[#848E9C]">{t.o35Pct.toFixed(1)}%</td>
                    <td className="px-2 py-1.5 text-right text-[#EAECEF]">{t.avgTotalGoals.toFixed(2)}</td>
                    <td className="py-1.5 pl-2 text-right text-[#848E9C]">
                      {t.avgGf.toFixed(2)}/{t.avgGa.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* WALK-FORWARD PROOF + CALIBRATION + ROUND MEMORY */}
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="space-y-4 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
          <div>
            <h3 className="text-sm font-bold text-[#EAECEF]">Over 2.5 Calibration & Top-Tier Hit Rates (Unseen 35%)</h3>
            <p className="text-[11px] text-[#848E9C]">
              Trained strictly on the oldest 65% ({study.modelMetrics.trainMatches.toLocaleString()} matches) and tested on the newest 35% (
              {study.modelMetrics.testMatches.toLocaleString()} unseen matches).
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                  <th className="py-1.5 pr-2">Predicted Tier</th>
                  <th className="px-2 py-1.5 text-right">Games</th>
                  <th className="px-2 py-1.5 text-right">Avg Pred</th>
                  <th className="px-2 py-1.5 text-right">Actual O2.5</th>
                  <th className="py-1.5 pl-2 text-right">Gap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2B3139]/60">
                {study.o25Calibration.map((c) => (
                  <tr key={c.bucketLabel}>
                    <td className="py-1.5 pr-2 font-semibold text-[#EAECEF]">{c.bucketLabel}</td>
                    <td className="px-2 py-1.5 text-right text-[#848E9C]">{c.matches}</td>
                    <td className="px-2 py-1.5 text-right text-[#848E9C]">{c.avgPredPct.toFixed(1)}%</td>
                    <td className="px-2 py-1.5 text-right font-bold text-[#EAECEF]">{c.actualO25Pct.toFixed(1)}%</td>
                    <td
                      className={`py-1.5 pl-2 text-right font-semibold ${
                        Math.abs(c.gapPct) <= 4 ? "text-[#0ECB81]" : "text-[#F0B90B]"
                      }`}
                    >
                      {c.gapPct >= 0 ? "+" : ""}
                      {c.gapPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="overflow-x-auto pt-1">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                  <th className="py-1.5 pr-2">Ranked Slice</th>
                  <th className="px-2 py-1.5 text-right">Games</th>
                  <th className="px-2 py-1.5 text-right">Min Pred</th>
                  <th className="px-2 py-1.5 text-right">Actual O2.5</th>
                  <th className="py-1.5 pl-2 text-right">Lift vs Base</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2B3139]/60">
                {study.o25TopTiers.map((t) => (
                  <tr key={t.tierLabel}>
                    <td className="py-1.5 pr-2 font-semibold text-[#EAECEF]">{t.tierLabel}</td>
                    <td className="px-2 py-1.5 text-right text-[#848E9C]">{t.matches}</td>
                    <td className="px-2 py-1.5 text-right text-[#848E9C]">{t.minPredPct.toFixed(1)}%</td>
                    <td className="px-2 py-1.5 text-right font-bold text-[#0ECB81]">{t.actualO25Pct.toFixed(1)}%</td>
                    <td className="py-1.5 pl-2 text-right font-semibold text-[#F0B90B]">
                      {t.liftPct >= 0 ? "+" : ""}
                      {t.liftPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
          <div>
            <h3 className="text-sm font-bold text-[#EAECEF]">All 9 HT/FT Codes — Unseen Walk-Forward Proof</h3>
            <p className="text-[11px] text-[#848E9C]">
              Shows which HT/FT codes truly have club-level predictability vs flat noise.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                  <th className="py-1.5 pr-2">Code</th>
                  <th className="px-2 py-1.5 text-right">Base</th>
                  <th className="px-2 py-1.5 text-right">Model Avg</th>
                  <th className="px-2 py-1.5 text-right">Top 20%</th>
                  <th className="px-2 py-1.5 text-right">Top 10%</th>
                  <th className="py-1.5 pl-2 text-right">Signal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2B3139]/60">
                {study.htFtBacktest.map((r) => {
                  const sig = signalLabel(r.signalStrength);
                  return (
                    <tr key={r.code}>
                      <td className={`py-1.5 pr-2 ${codeTone(r.code)}`}>{r.code}</td>
                      <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.basePct.toFixed(1)}%</td>
                      <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.modelPct.toFixed(1)}%</td>
                      <td className="px-2 py-1.5 text-right text-[#EAECEF]">{r.top20Pct.toFixed(1)}%</td>
                      <td
                        className={`px-2 py-1.5 text-right font-bold ${
                          r.signalStrength === "strong"
                            ? "text-[#0ECB81]"
                            : r.signalStrength === "moderate"
                              ? "text-[#F0B90B]"
                              : "text-[#848E9C]"
                        }`}
                      >
                        {r.top10Pct.toFixed(1)}%
                      </td>
                      <td className="py-1.5 pl-2 text-right">
                        <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${sig.tone}`}>
                          {sig.text}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
            <div className="text-[11px] font-semibold text-[#EAECEF]">
              Round-to-Round Streak Memory ({study.roundMemory.roundsAnalyzed} rounds, lag-1 correlation)
            </div>
            <div className="mt-2 grid grid-cols-5 gap-2 text-center text-[11px] tabular-nums">
              {[
                ["O2.5", study.roundMemory.o25Autocorr],
                ["Flip", study.roundMemory.comebackAutocorr],
                ["1/1", study.roundMemory.c11Autocorr],
                ["2/2", study.roundMemory.c22Autocorr],
                ["X/X", study.roundMemory.cxxAutocorr],
              ].map(([label, val]) => (
                <div key={String(label)} className="rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1.5">
                  <div className="text-[10px] text-[#848E9C]">{label}</div>
                  <div className="font-mono font-bold text-[#EAECEF]">
                    {Number(val) >= 0 ? "+" : ""}
                    {Number(val).toFixed(3)}
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[10px] text-[#848E9C]">
              Values near 0.00 confirm each round draws independently—chasing a &quot;due&quot; Over 2.5 or comeback round does not beat base rates.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
