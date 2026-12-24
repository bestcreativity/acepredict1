import { useEffect, useState } from "react";
import {
  Check,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Target,
  AlertTriangle,
  Lock,
} from "lucide-react";
import {
  analyzeMatchApi,
  fetchMatchSummaryApi,
  type DailyMatch,
  type MarketAngle,
  type MatchSummaryDetails,
  type TacticalDossier,
} from "@/lib/matches-api";
import {
  calculateRecommendedStake,
  formatMoney,
  type BankrollConfig,
} from "@/lib/business";
import { TeamCrest } from "./TeamCrest";

function safeExternalUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

interface MatchDossierPanelProps {
  match: DailyMatch | null;
  selectedDate: string;
  inSlip: boolean;
  isUnlocked: boolean;
  bankrollConfig: BankrollConfig;
  onAddMatchToSlip: (match: DailyMatch, dossier?: TacticalDossier | null) => void;
  onRemoveMatchFromSlip: (matchId: string) => void;
  onOpenVip: (match: DailyMatch) => void;
  onOpenPricing: () => void;
}

export function MatchDossierPanel({
  match,
  selectedDate,
  inSlip,
  isUnlocked,
  bankrollConfig,
  onAddMatchToSlip,
  onRemoveMatchFromSlip,
  onOpenVip,
  onOpenPricing,
}: MatchDossierPanelProps) {
  const [summary, setSummary] = useState<MatchSummaryDetails | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [dossierMap, setDossierMap] = useState<Record<string, TacticalDossier>>({});
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const activeDossier = match ? dossierMap[match.id] ?? null : null;

  useEffect(() => {
    if (!match) {
      setSummary(null);
      setSummaryError(null);
      setAnalysisError(null);
      return;
    }

    let cancelled = false;
    setSummaryLoading(true);
    setSummaryError(null);
    setAnalysisError(null);

    fetchMatchSummaryApi(match.id, match.home.id, match.away.id)
      .then((res) => {
        if (!cancelled) {
          setSummary(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSummaryError(
            err instanceof Error ? err.message : "Could not load match context.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setSummaryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [match?.id, match?.home.id, match?.away.id]);

  async function runDeepAnalysis(forceRefresh = false) {
    if (!match) return;
    setAnalyzing(true);
    setAnalysisError(null);
    try {
      const result = await analyzeMatchApi(match.id, selectedDate, forceRefresh);
      setSummary(result.summary);
      setDossierMap((prev) => ({ ...prev, [match.id]: result.dossier }));
    } catch (err) {
      setAnalysisError(
        err instanceof Error ? err.message : "Failed to run tactical analysis.",
      );
    } finally {
      setAnalyzing(false);
    }
  }

  if (!match) {
    return (
      <div className="p-6 text-center">
        <p className="font-display text-sm font-semibold text-foreground">
          Select a fixture to inspect
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          Click any match on the daily slate to inspect our 4 precision markets: Win & GG,
          Win & Over, HT/FT, and Correct Score.
        </p>
      </div>
    );
  }

  const model = summary?.calibratedModel ?? match.model;
  const bestPick = model.bestPick;
  const focused = model.focusedMarkets;
  const scoreMatrix = Array.isArray(model?.scoreMatrix) ? model.scoreMatrix : [];
  const topScorelines = Array.isArray(model?.topScorelines) ? model.topScorelines : [];
  const maxMatrixCell = Math.max(1, ...scoreMatrix.flat());

  const { stakePct, stakeAmount } = calculateRecommendedStake(
    bestPick.kellyPct,
    bankrollConfig,
  );
  const minOdds =
    bestPick.minProfitableOdds ??
    Math.round(bestPick.fairOdds * 1.03 * 100) / 100;
  const actionableOdds = bestPick.marketOdds ?? minOdds;
  const projectedNetProfit =
    Math.round(stakeAmount * Math.max(0, actionableOdds - 1) * 100) / 100;

  const kickoffText = (() => {
    const dt = new Date(match.date);
    if (Number.isNaN(dt.getTime())) return match.statusDetail;
    return dt.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  })();

  const focusedRows: Array<{ label: string; angle: MarketAngle }> = focused
    ? [
        { label: "Win & GG", angle: focused.winAndGg },
        { label: "Win & Over", angle: focused.winAndOver },
        { label: "HT/FT", angle: focused.htFt },
        { label: "Correct Score", angle: focused.correctScore },
      ]
    : [];

  return (
    <div className="divide-y divide-border">
      {/* 1. Fixture Header */}
      <div className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate font-medium text-foreground/85">{match.leagueName}</span>
          <span className="font-mono tabular-nums">{kickoffText}</span>
        </div>

        <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
          <div className="flex min-w-0 flex-col items-start gap-1.5">
            <div className="flex items-center gap-2.5">
              <TeamCrest
                logo={match.home.logo}
                name={match.home.name}
                abbr={match.home.abbr}
                size="md"
              />
              <div className="min-w-0">
                <p className="truncate font-display text-sm font-semibold text-foreground">
                  {match.home.shortName}
                </p>
                <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  Home {match.home.record ? `· ${match.home.record}` : ""}
                </p>
              </div>
            </div>
          </div>

          <div className="px-2 text-center font-mono">
            {match.statusState === "pre" ? (
              <span className="text-xs font-medium text-muted-foreground">vs</span>
            ) : (
              <div className="text-base font-bold tabular-nums text-foreground">
                {match.home.score} – {match.away.score}
              </div>
            )}
          </div>

          <div className="flex min-w-0 flex-col items-end gap-1.5 text-right">
            <div className="flex flex-row-reverse items-center gap-2.5">
              <TeamCrest
                logo={match.away.logo}
                name={match.away.name}
                abbr={match.away.abbr}
                size="md"
              />
              <div className="min-w-0">
                <p className="truncate font-display text-sm font-semibold text-foreground">
                  {match.away.shortName}
                </p>
                <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  Away {match.away.record ? `· ${match.away.record}` : ""}
                </p>
              </div>
            </div>
          </div>
        </div>

        {match.venue ? (
          <p className="mt-3 text-xs text-muted-foreground">
            {match.venue}
            {match.city ? ` · ${match.city}` : ""}
          </p>
        ) : null}

        {/* Primary Play & Stake Card OR Instant Open VIP */}
        {!isUnlocked ? (
          <div className="mt-4 space-y-3 rounded-lg border border-gold/40 bg-gold/5 p-4">
            <div className="flex items-start gap-2.5">
              <Lock className="mt-0.5 size-4 shrink-0 text-gold" />
              <div className="space-y-1">
                <p className="text-xs font-semibold text-foreground">
                  VIP Precision Pick ({bestPick.modelProb}% win probability)
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Click Open VIP to reveal Win & GG, Win & Over, HT/FT, Correct Score, and
                  your exact stake size immediately.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onOpenVip(match)}
                className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-gold px-3 text-xs font-semibold text-gold-foreground hover:opacity-90"
              >
                <Lock className="size-3.5" />
                <span>Open VIP</span>
              </button>
              <button
                type="button"
                onClick={onOpenPricing}
                className="inline-flex h-9 cursor-pointer items-center justify-center whitespace-nowrap rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-secondary"
              >
                Go Pro
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-4 space-y-2.5 rounded-lg border border-border bg-secondary/35 p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Top Focused Play · {bestPick.market}
                  </span>
                  <p className="mt-0.5 font-display text-sm font-bold text-primary">
                    {bestPick.selection}
                  </p>
                </div>
                <div className="text-right font-mono text-xs tabular-nums">
                  <span className="font-semibold text-foreground">
                    {bestPick.modelProb}% chance
                  </span>
                  {bestPick.edgePct != null && bestPick.edgePct > 0 ? (
                    <div className="text-emerald-400">
                      +{bestPick.edgePct.toFixed(1)}% value edge
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 border-t border-border/70 pt-2.5 text-xs sm:grid-cols-4">
                <div>
                  <span className="text-[11px] text-muted-foreground">Correct Score</span>
                  <p className="mt-0.5 font-mono font-semibold tabular-nums text-foreground">
                    {topScorelines[0]?.score ?? "1-0"}{" "}
                    {topScorelines[0]?.probability ? (
                      <span className="text-[11px] font-normal text-muted-foreground">
                        ({topScorelines[0].probability}%)
                      </span>
                    ) : null}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground">Take at Odds</span>
                  <p className="mt-0.5 font-mono font-semibold tabular-nums text-foreground">
                    {minOdds.toFixed(2)}+
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground">Rec. Stake</span>
                  <p className="mt-0.5 font-mono font-semibold tabular-nums text-gold">
                    {formatMoney(stakeAmount, bankrollConfig.currency)} ({stakePct}%)
                  </p>
                </div>
                <div className="sm:text-right">
                  <span className="text-[11px] text-muted-foreground">Est. Profit</span>
                  <p className="mt-0.5 font-mono font-semibold tabular-nums text-emerald-400">
                    +{formatMoney(projectedNetProfit, bankrollConfig.currency)}
                  </p>
                </div>
              </div>

              <p className="border-t border-border/70 pt-2 text-[11px] leading-relaxed text-muted-foreground">
                {bestPick.rationale}
              </p>

              {model.calibrationMeta ? (
                <div className="space-y-1 border-t border-border/50 pt-2 text-[11px] leading-relaxed">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] tabular-nums">
                    <span className="text-muted-foreground">
                      Normal Model: {model.calibrationMeta.baselineSelection} (CS{" "}
                      {model.calibrationMeta.baselineScore},{" "}
                      {model.calibrationMeta.baselineTotalGoals.toFixed(2)} xG)
                    </span>
                    <span className="font-semibold text-emerald-400">
                      Calibrated ({model.calibrationMeta.goalScalePct >= 0 ? "+" : ""}
                      {model.calibrationMeta.goalScalePct}% tempo · 1H{" "}
                      {model.calibrationMeta.htGoalSharePct}%)
                    </span>
                  </div>
                  <p className="font-mono text-[10px] tabular-nums text-primary/90">
                    {model.calibrationMeta.shiftReason} ·{" "}
                    {model.calibrationMeta.oddsBracketLabel} · Top Yesterday:{" "}
                    {model.calibrationMeta.topMarketYesterday}
                  </p>
                </div>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  inSlip
                    ? onRemoveMatchFromSlip(match.id)
                    : onAddMatchToSlip(match, activeDossier)
                }
                className={`inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-xs font-medium transition-colors ${
                  inSlip
                    ? "border-primary/50 bg-primary/15 text-primary"
                    : "border-border bg-secondary text-foreground hover:bg-accent"
                }`}
              >
                {inSlip ? <Check className="size-3.5" /> : <Plus className="size-3.5" />}
                <span>{inSlip ? "In Precision Slip" : "Add to Precision Slip"}</span>
              </button>
            </div>
          </>
        )}

        <button
          type="button"
          disabled={analyzing}
          onClick={() => void runDeepAnalysis(Boolean(activeDossier))}
          className="mt-2.5 inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md border border-border bg-card px-4 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
        >
          {analyzing ? (
            <>
              <Loader2 className="size-3.5 animate-spin" />
              <span>Running Live Matchup Research…</span>
            </>
          ) : activeDossier ? (
            <>
              <RefreshCw className="size-3.5" />
              <span>Refresh Live Matchup Research</span>
            </>
          ) : (
            <>
              <Target className="size-3.5" />
              <span>Run Live Tactical & Injury Research</span>
            </>
          )}
        </button>
      </div>

      {/* 2. Deep Tactical Analysis Output (Search-Grounded Gemini Dossier) */}
      {(activeDossier || analysisError) && (
        <div className="space-y-4 p-4 sm:p-5">
          {analysisError ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3.5 text-xs">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
                <div>
                  <p className="font-semibold text-foreground">
                    Live Matchup Research Unavailable
                  </p>
                  <p className="mt-1 leading-relaxed text-muted-foreground">
                    {analysisError}
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          {activeDossier ? (
            <div className="space-y-4">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <p className="text-[11px] font-medium text-muted-foreground">
                    {activeDossier.primaryMarket} · {activeDossier.convictionTier}
                  </p>
                  <h3 className="mt-0.5 font-display text-base font-bold text-primary">
                    {activeDossier.primarySelection}
                  </h3>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <span className="text-sm font-semibold text-gold">
                    {activeDossier.confidenceScore}/100
                  </span>
                  <p className="text-[11px] text-muted-foreground">
                    Score {activeDossier.exactScorePrimary} (alt {activeDossier.exactScoreSecondary})
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 border-y border-border py-2.5 text-xs">
                <div>
                  <span className="text-muted-foreground">HT / FT</span>
                  <p className="mt-0.5 font-mono font-medium text-foreground">
                    {activeDossier.halfTimeFullTime}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-muted-foreground">Correct Score</span>
                  <p className="mt-0.5 font-mono font-medium tabular-nums text-foreground">
                    {activeDossier.exactScorePrimary} · {activeDossier.exactScoreSecondary}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-foreground">
                  Tactical Matchup & Lineup Edge
                </h4>
                <p className="text-xs leading-relaxed text-foreground/90">
                  {activeDossier.tacticalEdge}
                </p>
              </div>

              {(activeDossier.keyDrivers ?? []).length > 0 ? (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-semibold text-foreground">Key Match Drivers</h4>
                  <ul className="space-y-1 text-xs leading-relaxed text-muted-foreground">
                    {(activeDossier.keyDrivers ?? []).map((driver, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="font-mono text-[10px] text-primary">
                          0{idx + 1}.
                        </span>
                        <span>{driver}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 border-t border-border pt-3 text-xs">
                <div>
                  <span className="font-semibold text-foreground">Where Exchanges Are Wrong</span>
                  <p className="mt-1 leading-relaxed text-muted-foreground">
                    {activeDossier.marketMispricing}
                  </p>
                </div>
                <div>
                  <span className="font-semibold text-amber-400">When to Skip This Trade</span>
                  <p className="mt-1 leading-relaxed text-muted-foreground">
                    {activeDossier.invalidationTrigger}
                  </p>
                </div>
              </div>

              {(activeDossier.citations ?? []).length > 0 ? (
                <div className="space-y-1.5 border-t border-border pt-3">
                  <h4 className="text-[11px] font-medium text-muted-foreground">
                    Verified Sources
                  </h4>
                  <div className="flex flex-col gap-1">
                    {(activeDossier.citations ?? []).map((c, idx) => {
                      const safeHref = safeExternalUrl(c.uri);
                      if (!safeHref) return null;
                      return (
                        <a
                          key={idx}
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 truncate text-[11px] text-primary hover:underline"
                        >
                          <ExternalLink className="size-3 shrink-0" />
                          <span className="truncate">{c.title}</span>
                        </a>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {/* 3. Focused 4-Market Precision Matrix: Win & GG · Win & Over · HT/FT · Correct Score */}
      {isUnlocked ? (
        <div className="space-y-4 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-xs font-semibold text-foreground">
              4 Core Precision Markets
            </h3>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              Exp. Goals {model.lambdaHome.toFixed(2)} – {model.lambdaAway.toFixed(2)}
            </span>
          </div>

          {focusedRows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-border text-[11px] font-normal text-muted-foreground">
                    <th className="py-1.5 pr-2 font-normal">Market</th>
                    <th className="py-1.5 px-2 font-sans font-normal">Call</th>
                    <th className="py-1.5 px-2 text-right font-normal">Chance</th>
                    <th className="py-1.5 pl-2 text-right font-normal">Min Odds</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {focusedRows.map(({ label, angle }) => (
                    <tr key={label}>
                      <td className="py-2 pr-2 font-sans text-[11px] text-muted-foreground">
                        {label}
                      </td>
                      <td className="py-2 px-2 font-sans text-xs font-semibold text-foreground">
                        {angle.selection}
                      </td>
                      <td className="py-2 px-2 text-right text-emerald-400">
                        {angle.modelProb}%
                      </td>
                      <td className="py-2 pl-2 text-right text-foreground">
                        {angle.minProfitableOdds.toFixed(2)}+
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {/* 5x5 Exact Scoreline Matrix */}
          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-foreground">
                Correct Score Grid ({match.home.abbr} rows × {match.away.abbr} cols)
              </span>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                Top Correct Score:{" "}
                {topScorelines
                  .slice(0, 3)
                  .map((s) => `${s.score} (${s.probability}%)`)
                  .join(" · ")}
              </span>
            </div>

            <div className="grid grid-cols-6 gap-1 font-mono text-[10px] tabular-nums">
              <div className="py-1 text-center text-muted-foreground">H\A</div>
              {[0, 1, 2, 3, 4].map((a) => (
                <div key={a} className="py-1 text-center text-muted-foreground">
                  {a}
                </div>
              ))}
              {scoreMatrix.map((row, h) => (
                <div key={h} className="contents">
                  <div className="flex items-center justify-center py-1 text-muted-foreground">
                    {h}
                  </div>
                  {(row ?? []).map((prob, a) => {
                    const intensity = prob / maxMatrixCell;
                    const isTop = topScorelines[0]?.score === `${h}-${a}`;
                    return (
                      <div
                        key={`${h}-${a}`}
                        title={`${match.home.abbr} ${h}-${a} ${match.away.abbr}: ${prob}%`}
                        className={`flex h-7 items-center justify-center rounded-sm border text-[10px] ${
                          isTop
                            ? "border-primary/60 font-semibold text-primary"
                            : "border-border/50 text-foreground/85"
                        }`}
                        style={{
                          backgroundColor: `color-mix(in oklab, var(--primary) ${Math.round(
                            intensity * 26,
                          )}%, transparent)`,
                        }}
                      >
                        {prob.toFixed(1)}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* 4. Live Form & Standings Context from ESPN */}
      <div className="space-y-4 p-4 sm:p-5">
        <h3 className="font-display text-xs font-semibold text-foreground">
          Last 5 Matches & League Standings
        </h3>

        {summaryLoading ? (
          <div className="space-y-2 py-2">
            <div className="h-4 w-full rounded bg-secondary/70" />
            <div className="h-4 w-5/6 rounded bg-secondary/70" />
            <div className="h-4 w-2/3 rounded bg-secondary/70" />
          </div>
        ) : summaryError ? (
          <p className="text-xs text-muted-foreground">{summaryError}</p>
        ) : summary ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <p className="mb-1.5 text-xs font-semibold text-foreground">
                  {match.home.shortName} (Last 5)
                </p>
                {(summary.homeLastFive ?? []).length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">No recent results posted.</p>
                ) : (
                  <div className="divide-y divide-border/50 text-[11px]">
                    {(summary.homeLastFive ?? []).map((ev, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 py-1">
                        <span className="truncate text-muted-foreground">
                          {ev.atVs} {ev.opponent}
                        </span>
                        <span className="shrink-0 font-mono tabular-nums text-foreground">
                          {ev.score}{" "}
                          <span
                            className={
                              ev.result === "W"
                                ? "text-emerald-400"
                                : ev.result === "D"
                                  ? "text-amber-400"
                                  : "text-rose-400"
                            }
                          >
                            {ev.result}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <p className="mb-1.5 text-xs font-semibold text-foreground">
                  {match.away.shortName} (Last 5)
                </p>
                {(summary.awayLastFive ?? []).length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">No recent results posted.</p>
                ) : (
                  <div className="divide-y divide-border/50 text-[11px]">
                    {(summary.awayLastFive ?? []).map((ev, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 py-1">
                        <span className="truncate text-muted-foreground">
                          {ev.atVs} {ev.opponent}
                        </span>
                        <span className="shrink-0 font-mono tabular-nums text-foreground">
                          {ev.score}{" "}
                          <span
                            className={
                              ev.result === "W"
                                ? "text-emerald-400"
                                : ev.result === "D"
                                  ? "text-amber-400"
                                  : "text-rose-400"
                            }
                          >
                            {ev.result}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {(summary.standings ?? []).length > 0 ? (
              <div className="overflow-x-auto border-t border-border pt-3">
                <table className="w-full text-left font-mono text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-1 pr-2 font-normal">#</th>
                      <th className="py-1 px-2 font-sans font-normal">Club</th>
                      <th className="py-1 px-1.5 text-right font-normal">Played</th>
                      <th className="py-1 px-1.5 text-right font-normal">GD</th>
                      <th className="py-1 pl-1.5 text-right font-normal">Pts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {(summary.standings ?? []).map((row) => (
                      <tr
                        key={row.teamId + row.rank}
                        className={
                          row.isFocusTeam
                            ? "bg-primary/10 font-semibold text-foreground"
                            : "text-muted-foreground"
                        }
                      >
                        <td className="py-1 pr-2">{row.rank}</td>
                        <td className="max-w-[140px] truncate py-1 px-2 font-sans">
                          {row.teamName}
                        </td>
                        <td className="py-1 px-1.5 text-right">{row.played}</td>
                        <td className="py-1 px-1.5 text-right">
                          {row.goalDiff > 0 ? `+${row.goalDiff}` : row.goalDiff}
                        </td>
                        <td className="py-1 pl-1.5 text-right text-foreground">{row.points}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {(summary.news ?? []).length > 0 ? (
              <div className="space-y-1.5 border-t border-border pt-3">
                <h4 className="text-[11px] font-medium text-muted-foreground">
                  Latest Team Headlines
                </h4>
                <div className="space-y-1.5">
                  {(summary.news ?? []).slice(0, 3).map((item, idx) => {
                    const safeHref = safeExternalUrl(item.link);
                    return safeHref ? (
                      <a
                        key={idx}
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block text-xs leading-snug text-foreground/90 hover:text-primary"
                      >
                        {item.headline}
                      </a>
                    ) : (
                      <p key={idx} className="text-xs leading-snug text-foreground/90">
                        {item.headline}
                      </p>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
