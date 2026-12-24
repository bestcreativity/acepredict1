import { useMemo, useState } from "react";
import { Clock, ExternalLink, Sparkles } from "lucide-react";
import type {
  PreMatchPatternId,
  VirtualPreMatchPattern,
  VirtualUpcomingMatch,
} from "@/lib/virtual-api";

function getSecondsLeft(targetIso: string | undefined, nowMs: number): number {
  if (!targetIso) return 0;
  const ms = Date.parse(targetIso) - nowMs;
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.floor(ms / 1000));
}

function formatCountdown(targetIso: string | undefined, nowMs: number): string {
  if (!targetIso) return "--:--";
  const diff = Math.max(0, Math.floor((Date.parse(targetIso) - nowMs) / 1000));
  if (!Number.isFinite(diff)) return "--:--";
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const OUTCOME_TABS: Array<{ id: PreMatchPatternId; label: string }> = [
  { id: "over25", label: "Over 2.5" },
  { id: "over35", label: "Over 3.5" },
  { id: "comeback", label: "Comeback" },
  { id: "draw", label: "Draw (X)" },
  { id: "btts", label: "GG" },
  { id: "htft11", label: "1/1" },
  { id: "htft22", label: "2/2" },
  { id: "under15", label: "Under 1.5" },
];

function verdictBadge(v: "strong" | "moderate" | "weak"): { label: string; cls: string } {
  if (v === "strong") {
    return { label: "Strong signal", cls: "border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#0ECB81]" };
  }
  if (v === "moderate") {
    return { label: "Moderate signal", cls: "border-[#F0B90B]/40 bg-[#F0B90B]/10 text-[#F0B90B]" };
  }
  return { label: "Weak / noisy", cls: "border-[#2B3139] bg-[#0B0E11] text-[#848E9C]" };
}

function getOutcomeMetrics(
  m: VirtualUpcomingMatch,
  outcome: PreMatchPatternId,
): { probPct: number; odds: number | null; reason: string } | null {
  const pm = m.poissonModel;
  if (!pm) return null;
  const tr = m.preMatchTraits;
  const tot25 = m.totals?.find((t) => t.line === "2.5");
  const tot35 = m.totals?.find((t) => t.line === "3.5");
  const tot15 = m.totals?.find((t) => t.line === "1.5");
  const ht11 = m.htFt?.find((h) => h.code === "1/1");
  const ht22 = m.htFt?.find((h) => h.code === "2/2");

  const defStr = tr ? `${tr.combDefLeak.toFixed(2)} GA` : "";
  const totStr = tr ? `${tr.combTot.toFixed(2)} avg goals` : `${pm.lambdaTotal.toFixed(2)} xG`;
  const shStr = tr ? `${tr.comb2H.toFixed(2)} 2H goals` : "";
  const h2hStr = tr && tr.h2hAvgGoals !== null && tr.h2hSample >= 2 ? `H2H ${tr.h2hAvgGoals.toFixed(1)} g` : "";

  switch (outcome) {
    case "over25":
      return {
        probPct: pm.pOver25,
        odds: tot25?.over ?? null,
        reason: [defStr && `Defense leak ${defStr}`, shStr && `2H ${shStr.replace(" 2H goals", "")}`, totStr].filter(Boolean).join(" · "),
      };
    case "over35":
      return {
        probPct: pm.pOver35,
        odds: tot35?.over ?? null,
        reason: [totStr, defStr && `Defense leak ${defStr}`, tr && `${tr.leagueO35Pct.toFixed(0)}% league O3.5`].filter(Boolean).join(" · "),
      };
    case "comeback": {
      const p12 = pm.htFtProbs?.["1/2"] ?? 0;
      const p21 = pm.htFtProbs?.["2/1"] ?? 0;
      const cbProb = Math.min(99, Math.round((p12 + p21) * 10) / 10);
      const bestCbCode = p21 >= p12 ? "2/1" : "1/2";
      const cbOdd = m.htFt?.find((h) => h.code === bestCbCode)?.odds ?? null;
      return {
        probPct: cbProb,
        odds: cbOdd,
        reason: [
          defStr && `Shaky defenses ${defStr}`,
          tr && tr.homeEdge < 0.05 ? "Dangerous away side" : "Open matchup",
          tr && `${tr.leagueComebackPct.toFixed(1)}% league flips`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
    case "draw":
      return {
        probPct: pm.pX,
        odds: m.odds1X2?.draw ?? null,
        reason: [
          tr && Math.abs(tr.homeEdge) <= 0.2 ? "Even team strength" : `Edge ${tr?.homeEdge.toFixed(2) ?? "0.00"}`,
          shStr && `Lower 2H pace (${tr?.comb2H.toFixed(2)})`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    case "btts":
      return {
        probPct: pm.pBttsYes,
        odds: m.btts?.yes ?? null,
        reason: [defStr && `Both concede (${defStr})`, h2hStr || totStr].filter(Boolean).join(" · "),
      };
    case "htft11":
      return {
        probPct: pm.htFtProbs?.["1/1"] ?? 0,
        odds: ht11?.odds ?? null,
        reason: [
          tr && tr.homeEdge > 0 ? `Home edge +${tr.homeEdge.toFixed(2)} g/game` : "Home favorite",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htft22":
      return {
        probPct: pm.htFtProbs?.["2/2"] ?? 0,
        odds: ht22?.odds ?? null,
        reason: [
          tr && tr.homeEdge < 0 ? `Away edge +${Math.abs(tr.homeEdge).toFixed(2)} g/game` : "Strong away side",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "under15":
      return {
        probPct: pm.pUnder15,
        odds: tot15?.under ?? null,
        reason: [defStr && `Tight defenses (${defStr})`, totStr].filter(Boolean).join(" · "),
      };
  }
}

export function SimplePicksView({
  upcomingMatches,
  patterns,
  totalMatches,
  onSelectMatch,
  getMatchUrl,
  roundPrefix = "MD ",
  nowMs,
}: {
  upcomingMatches: VirtualUpcomingMatch[];
  patterns: VirtualPreMatchPattern[];
  totalMatches: number;
  onSelectMatch?: (id: string) => void;
  getMatchUrl?: (match: VirtualUpcomingMatch) => string;
  roundPrefix?: string;
  nowMs?: number;
}) {
  const [selectedOutcome, setSelectedOutcome] = useState<PreMatchPatternId>("over25");
  const [showAll, setShowAll] = useState(false);

  const activePattern = useMemo(
    () => patterns.find((p) => p.id === selectedOutcome) ?? null,
    [patterns, selectedOutcome],
  );

  const ranked = useMemo(() => {
    const list = upcomingMatches
      .map((m) => {
        const met = getOutcomeMetrics(m, selectedOutcome);
        if (!met) return null;
        return { match: m, ...met };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => b.probPct - a.probPct);
    return showAll ? list : list.slice(0, 12);
  }, [upcomingMatches, selectedOutcome, showAll]);

  const badge = activePattern ? verdictBadge(activePattern.verdict) : null;

  return (
    <div className="space-y-4">
      {/* Outcome Picker */}
      <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-[#EAECEF]">
              <Sparkles className="size-4 text-[#F0B90B]" />
              <span>What do you want to see?</span>
            </h2>
            <p className="mt-0.5 text-xs text-[#848E9C]">
              Trained quietly in the backend from {totalMatches.toLocaleString()} settled matches. Every row shows real win &amp; loss chances.
            </p>
          </div>
          {badge ? (
            <span className={`self-start rounded-md border px-2.5 py-1 text-[11px] font-semibold sm:self-auto ${badge.cls}`}>
              {badge.label}
            </span>
          ) : null}
        </div>

        <div className="mt-3.5 flex flex-wrap gap-1.5">
          {OUTCOME_TABS.map((tab) => {
            const active = selectedOutcome === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSelectedOutcome(tab.id);
                  setShowAll(false);
                }}
                className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                  active
                    ? "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
                    : "border-[#2B3139] bg-[#0B0E11] text-[#EAECEF] hover:border-[#F0B90B]/50"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Quiet 1-box Pattern Summary: What these matches have in common BEFORE kickoff */}
        {activePattern ? (
          <div className="mt-4 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs font-semibold text-[#EAECEF]">
                What <span className="text-[#F0B90B]">{activePattern.shortLabel}</span> matches have in common before kickoff
              </div>
              <div className="text-[11px] tabular-nums text-[#848E9C]">
                Base <strong className="text-[#EAECEF]">{activePattern.basePct.toFixed(1)}%</strong> → Top 10%{" "}
                <strong className={activePattern.lift10Pct >= 2 ? "text-[#0ECB81]" : "text-[#EAECEF]"}>
                  {activePattern.top10Pct.toFixed(1)}%
                </strong>{" "}
                <span className="text-[#848E9C]">
                  ({activePattern.lift10Pct >= 0 ? "+" : ""}
                  {activePattern.lift10Pct.toFixed(1)}%)
                </span>
              </div>
            </div>
            <p className="mt-1 text-[11px] text-[#848E9C]">{activePattern.plainSummary}</p>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
              {activePattern.commonTraits.map((tr) => (
                <div
                  key={tr.key}
                  className="flex items-center justify-between rounded-md border border-[#2B3139] bg-[#161A1E] px-2.5 py-1.5 text-[11px] tabular-nums"
                >
                  <span className="truncate text-[#848E9C]">{tr.label}</span>
                  <span className="ml-2 shrink-0 font-semibold text-[#EAECEF]">
                    {tr.yesAvg.toFixed(2)}{" "}
                    <span className="font-normal text-[#848E9C]">vs {tr.noAvg.toFixed(2)}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Clean Ranked List */}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                <th className="py-2 pr-2">Country · Match</th>
                <th className="hidden px-2 py-2 md:table-cell">Why it matches</th>
                <th className="px-2 py-2 text-right">Win %</th>
                <th className="px-2 py-2 text-right">Loss %</th>
                <th className="py-2 pl-2 text-right">Open</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2B3139]/60">
              {ranked.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[#848E9C]">
                    Loading live upcoming matches…
                  </td>
                </tr>
              ) : (
                ranked.map(({ match, probPct, reason }) => {
                  const lossPct = Math.max(0, 100 - probPct);
                  const playUrl = getMatchUrl
                    ? getMatchUrl(match)
                    : `https://www.betpawa.ng/virtual-sports/match/${encodeURIComponent(match.id)}?virtualTab=upcoming`;
                  const koIso = match.matchStartIso || match.roundStartIso;
                  const secsLeft = nowMs !== undefined ? getSecondsLeft(koIso, nowMs) : null;
                  const countdownEl =
                    nowMs !== undefined && koIso ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                          secsLeft === 0
                            ? "bg-[#0ECB81]/15 text-[#0ECB81]"
                            : secsLeft !== null && secsLeft <= 45
                              ? "bg-[#F6465D]/15 text-[#F6465D]"
                              : "bg-[#0B0E11] text-[#EAECEF]"
                        }`}
                      >
                        <Clock className="size-2.5" />
                        {secsLeft === 0 ? "LIVE" : formatCountdown(koIso, nowMs)}
                      </span>
                    ) : null;
                  return (
                    <tr
                      key={match.id}
                      onClick={() => onSelectMatch?.(match.id)}
                      className={`transition-colors hover:bg-[#0B0E11]/70 ${onSelectMatch ? "cursor-pointer" : ""}`}
                    >
                      <td className="py-2.5 pr-2">
                        {getMatchUrl ? (
                          <a
                            href={playUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="block hover:text-[#F0B90B]"
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-[#F0B90B]">{match.regionName}</span>
                              <span className="text-[10px] text-[#848E9C]">
                                {roundPrefix}{match.roundName}
                                {match.seasonTotalRounds ? `/${match.seasonTotalRounds}` : ""}
                              </span>
                              {countdownEl}
                            </div>
                            <div className="font-semibold text-[#EAECEF]">
                              {match.homeTeam} vs {match.awayTeam}
                            </div>
                            <div className="mt-0.5 text-[10px] text-[#848E9C] md:hidden">{reason}</div>
                          </a>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-[#F0B90B]">{match.regionName}</span>
                              <span className="text-[10px] text-[#848E9C]">
                                {roundPrefix}{match.roundName}
                                {match.seasonTotalRounds ? `/${match.seasonTotalRounds}` : ""}
                              </span>
                              {countdownEl}
                            </div>
                            <div className="font-semibold text-[#EAECEF]">
                              {match.homeTeam} vs {match.awayTeam}
                            </div>
                            <div className="mt-0.5 text-[10px] text-[#848E9C] md:hidden">{reason}</div>
                          </>
                        )}
                      </td>
                      <td className="hidden px-2 py-2.5 text-[11px] text-[#848E9C] md:table-cell">
                        {reason}
                      </td>
                      <td
                        className={`px-2 py-2.5 text-right text-sm font-bold ${
                          probPct >= 65
                            ? "text-[#0ECB81]"
                            : probPct >= 35
                              ? "text-[#F0B90B]"
                              : "text-[#EAECEF]"
                        }`}
                      >
                        {probPct.toFixed(1)}%
                      </td>
                      <td className="px-2 py-2.5 text-right text-xs font-semibold text-[#F6465D]">
                        {lossPct.toFixed(1)}%
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        <a
                          href={playUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 rounded-md border border-[#2B3139] bg-[#0B0E11] px-2 py-1 text-[10px] font-semibold text-[#EAECEF] hover:border-[#F0B90B] hover:text-[#F0B90B]"
                        >
                          <span>Open</span>
                          <ExternalLink className="size-3" />
                        </a>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {upcomingMatches.length > 12 ? (
          <div className="mt-3 flex items-center justify-between text-[11px] text-[#848E9C]">
            <span>
              Showing {ranked.length} of {upcomingMatches.length} open matches (odds ignored)
            </span>
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="cursor-pointer font-semibold text-[#F0B90B] hover:underline"
            >
              {showAll ? "Show Top 12" : `Show all ${upcomingMatches.length} matches`}
            </button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
