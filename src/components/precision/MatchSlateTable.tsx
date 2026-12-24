import { Plus, Check, ArrowUpRight, Lock } from "lucide-react";
import type { DailyMatch } from "@/lib/matches-api";
import {
  calculateRecommendedStake,
  formatMoney,
  isMatchVipGated,
  type BankrollConfig,
} from "@/lib/business";
import { TeamCrest } from "./TeamCrest";

interface MatchSlateTableProps {
  matches: DailyMatch[];
  isLoading: boolean;
  error: string | null;
  selectedMatchId: string | null;
  slipIds: Set<string>;
  bankrollConfig: BankrollConfig;
  onSelectMatch: (match: DailyMatch) => void;
  onToggleSlip: (match: DailyMatch) => void;
  onOpenVip: (match: DailyMatch) => void;
  onOpenPricing: () => void;
  onRetry: () => void;
}

function formatKickoffTime(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return "--:--";
  return parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

function FormStrip({ form }: { form: string }) {
  if (!form) return <span className="text-[11px] text-muted-foreground/60">—</span>;
  const letters = form.toUpperCase().replace(/[^WDL]/g, "").slice(-5).split("");
  return (
    <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold">
      {letters.map((ch, idx) => {
        const cls =
          ch === "W"
            ? "text-emerald-400"
            : ch === "D"
              ? "text-amber-400"
              : "text-rose-400";
        return (
          <span key={idx} className={cls}>
            {ch}
          </span>
        );
      })}
    </span>
  );
}

export function MatchSlateTable({
  matches,
  isLoading,
  error,
  selectedMatchId,
  slipIds,
  bankrollConfig,
  onSelectMatch,
  onToggleSlip,
  onOpenVip,
  onOpenPricing,
  onRetry,
}: MatchSlateTableProps) {
  const unlockedSet = new Set(bankrollConfig.unlockedMatchIds ?? []);

  return (
    <div className="space-y-4">
      {/* Loading Skeleton */}
      {isLoading ? (
        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div className="space-y-2">
                <div className="h-3 w-36 rounded bg-secondary/80" />
                <div className="h-4 w-56 rounded bg-secondary" />
              </div>
              <div className="h-8 w-32 rounded bg-secondary/70" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-5 text-sm">
          <p className="font-medium text-foreground">Could not fetch daily match feed</p>
          <p className="mt-1 text-xs text-muted-foreground">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 cursor-pointer rounded-md border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
          >
            Retry Fetch
          </button>
        </div>
      ) : matches.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-8 text-center">
          <p className="font-display text-base font-semibold text-foreground">
            No fixtures scheduled for this date
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Try choosing another match date or refreshing the slate.
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 cursor-pointer rounded-md border border-border bg-secondary px-4 py-2 text-xs font-medium text-foreground hover:bg-accent"
          >
            Refresh Slate
          </button>
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {/* Desktop Column Headers */}
          <div className="hidden grid-cols-[minmax(0,1.45fr)_132px_minmax(0,1.3fr)_110px] items-center gap-3 border-b border-border bg-secondary/35 px-4 py-2.5 text-[11px] font-medium text-muted-foreground md:grid">
            <span>Fixture & Recent Form</span>
            <span className="text-right font-mono">Market Odds</span>
            <span>Focused Call (Win&GG / Over / HT-FT / CS)</span>
            <span className="text-right">Action</span>
          </div>

          {matches.map((match, idx) => {
            const isSelected = match.id === selectedMatchId;
            const inSlip = slipIds.has(match.id);
            const { bestPick, topScorelines, focusedMarkets, lambdaHome, lambdaAway } =
              match.model;
            const isLive = match.statusState === "in";
            const isPost = match.statusState === "post";

            const gated =
              isMatchVipGated(match, idx) &&
              !bankrollConfig.isProMember &&
              !unlockedSet.has(match.id);

            const { stakePct, stakeAmount } = calculateRecommendedStake(
              bestPick.kellyPct,
              bankrollConfig,
            );

            const minOdds =
              bestPick.minProfitableOdds ??
              Math.round(bestPick.fairOdds * 1.03 * 100) / 100;

            return (
              <div
                key={match.id}
                onClick={() => onSelectMatch(match)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectMatch(match);
                  }
                }}
                className={`group grid cursor-pointer grid-cols-1 items-center gap-3 px-4 py-3.5 transition-colors md:grid-cols-[minmax(0,1.45fr)_132px_minmax(0,1.3fr)_110px] ${
                  isSelected ? "bg-secondary/75" : "hover:bg-secondary/35"
                }`}
              >
                {/* Col 1: Fixture, Time, League, Form */}
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      className={`font-mono font-medium tabular-nums ${
                        isLive
                          ? "text-emerald-400"
                          : isPost
                            ? "text-muted-foreground"
                            : "text-foreground/85"
                      }`}
                    >
                      {isLive
                        ? `LIVE ${match.displayClock || match.statusDetail}`
                        : isPost
                          ? "FT"
                          : formatKickoffTime(match.date)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{match.leagueName}</span>
                    {match.odds?.overLine ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Goal Line {match.odds.overLine}
                        </span>
                      </>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <TeamCrest
                          logo={match.home.logo}
                          name={match.home.name}
                          abbr={match.home.abbr}
                        />
                        <span className="truncate text-sm font-medium text-foreground">
                          {match.home.shortName}
                        </span>
                        <FormStrip form={match.home.form} />
                      </div>
                      {isLive || isPost ? (
                        <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                          {match.home.score}
                        </span>
                      ) : match.home.record ? (
                        <span className="hidden font-mono text-[11px] tabular-nums text-muted-foreground sm:inline">
                          {match.home.record}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <TeamCrest
                          logo={match.away.logo}
                          name={match.away.name}
                          abbr={match.away.abbr}
                        />
                        <span className="truncate text-sm font-medium text-foreground">
                          {match.away.shortName}
                        </span>
                        <FormStrip form={match.away.form} />
                      </div>
                      {isLive || isPost ? (
                        <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                          {match.away.score}
                        </span>
                      ) : match.away.record ? (
                        <span className="hidden font-mono text-[11px] tabular-nums text-muted-foreground sm:inline">
                          {match.away.record}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                {/* Col 2: Bookmaker 1X2 Decimal Odds + Exp. Goals */}
                <div className="flex items-center justify-between gap-2 md:flex-col md:items-end md:justify-center">
                  <span className="text-[11px] text-muted-foreground md:hidden">
                    Exchange Odds
                  </span>
                  {match.odds?.homeDecimal &&
                  match.odds?.drawDecimal &&
                  match.odds?.awayDecimal ? (
                    <div className="text-right font-mono text-xs tabular-nums text-foreground/90">
                      <div>
                        {match.odds.homeDecimal.toFixed(2)}{" "}
                        <span className="text-muted-foreground">/</span>{" "}
                        {match.odds.drawDecimal.toFixed(2)}{" "}
                        <span className="text-muted-foreground">/</span>{" "}
                        {match.odds.awayDecimal.toFixed(2)}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        Exp. Goals {lambdaHome.toFixed(2)} – {lambdaAway.toFixed(2)}
                      </div>
                    </div>
                  ) : (
                    <div className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                      <div>Odds pending</div>
                      <div className="mt-0.5 text-[11px]">
                        Exp. Goals {lambdaHome.toFixed(2)} – {lambdaAway.toFixed(2)}
                      </div>
                    </div>
                  )}
                </div>

                {/* Col 3: Focused Markets Call & Correct Score */}
                <div className="min-w-0 space-y-1 border-t border-border/60 pt-2 md:border-t-0 md:pt-0">
                  {gated ? (
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-gold">
                        <Lock className="size-3.5 shrink-0" />
                        <span>VIP Pick Ready</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className="font-mono tabular-nums text-emerald-400">
                          {bestPick.modelProb}% chance
                        </span>
                        {bestPick.edgePct != null && bestPick.edgePct > 0 ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-emerald-400">
                              +{bestPick.edgePct.toFixed(1)}% edge
                            </span>
                          </>
                        ) : null}
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenPricing();
                          }}
                          className="cursor-pointer text-gold hover:underline"
                        >
                          Pro Access
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2 md:justify-start">
                        <span className="truncate text-xs font-semibold text-primary">
                          {bestPick.selection}
                        </span>
                        {bestPick.edgePct != null && bestPick.edgePct > 0 ? (
                          <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-emerald-400">
                            +{bestPick.edgePct.toFixed(1)}% edge
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className="font-mono tabular-nums">
                          {bestPick.modelProb}% · Min {minOdds.toFixed(2)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-medium tabular-nums text-gold">
                          {formatMoney(stakeAmount, bankrollConfig.currency)} ({stakePct}%)
                        </span>
                        {topScorelines[0]?.score ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono font-medium tabular-nums text-foreground">
                              CS {topScorelines[0].score}
                            </span>
                          </>
                        ) : null}
                        {focusedMarkets?.htFt && bestPick.category !== "HT/FT" ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {focusedMarkets.htFt.selection}
                            </span>
                          </>
                        ) : null}
                      </div>
                      {match.model.calibrationMeta?.changedFromBaseline ? (
                        <div className="truncate font-mono text-[10px] tabular-nums text-emerald-400/90">
                          Yesterday adj: {match.model.calibrationMeta.baselineSelection !== bestPick.selection
                            ? `${match.model.calibrationMeta.baselineSelection} → ${bestPick.selection}`
                            : `CS ${match.model.calibrationMeta.baselineScore} → ${topScorelines[0]?.score ?? match.model.calibrationMeta.baselineScore} (${match.model.calibrationMeta.goalScalePct >= 0 ? "+" : ""}${match.model.calibrationMeta.goalScalePct}% tempo)`}
                        </div>
                      ) : null}
                    </>
                  )}
                </div>

                {/* Col 4: Instant Open VIP or Slip */}
                <div className="flex items-center justify-end gap-1.5">
                  {gated ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenVip(match);
                      }}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-gold/40 bg-gold/10 px-2.5 text-xs font-semibold text-gold transition-colors hover:bg-gold/20"
                    >
                      <Lock className="size-3" />
                      <span>Open VIP</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSlip(match);
                      }}
                      aria-label={inSlip ? "Remove from precision slip" : "Add to precision slip"}
                      className={`inline-flex h-8 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors ${
                        inSlip
                          ? "border-primary/50 bg-primary/15 text-primary"
                          : "border-border bg-secondary/60 text-foreground hover:bg-secondary"
                      }`}
                    >
                      {inSlip ? <Check className="size-3.5" /> : <Plus className="size-3.5" />}
                      <span>{inSlip ? "Added" : "Slip"}</span>
                    </button>
                  )}
                  <ArrowUpRight className="hidden size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground md:block" />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
