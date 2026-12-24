import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Crown,
  ExternalLink,
  Loader2,
  Ticket,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { DailyMatch } from "@/lib/matches-api";
import {
  calculateRecommendedStake,
  formatMoney,
  type BankrollConfig,
} from "@/lib/business";
import { isPickTodayOrLive } from "@/lib/today-filter";
import {
  bookVipMatchesOnSportyBetApi,
  type SportyBetBookingResponse,
} from "@/lib/tipstar-api";

interface PricingAccessViewProps {
  matches: DailyMatch[];
  bankrollConfig: BankrollConfig;
}

function safeExternalUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function PricingAccessView({
  matches,
  bankrollConfig,
}: PricingAccessViewProps) {
  const [isBooking, setIsBooking] = useState(false);
  const [bookingResult, setBookingResult] = useState<SportyBetBookingResponse | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [showSkipped, setShowSkipped] = useState(false);

  const topPicks = useMemo(() => {
    const scoreVip = (m: DailyMatch): number => {
      const sep = Math.abs(m.model.probHome - m.model.probAway);
      const drawPenalty = m.model.probDraw >= 26 ? -18 : m.model.probDraw >= 24 ? -8 : 0;
      const sepBonus = sep >= 22 ? 12 : sep < 16 ? -16 : 0;
      const convBonus =
        m.model.conviction === "High Conviction"
          ? 18
          : m.model.conviction === "Value Edge"
            ? 8
            : m.model.conviction === "High Variance"
              ? -20
              : 0;
      const edgeBonus = Math.min(8, Math.max(-6, m.model.bestPick.edgePct ?? 0)) * 0.9;
      return m.model.precisionIndex + m.model.bestPick.modelProb * 0.35 + convBonus + sepBonus + drawPenalty + edgeBonus;
    };

    const upcoming = matches.filter((m) => m.statusState !== "post");
    const pool = upcoming.length > 0 ? upcoming : matches;
    const highSafety = pool.filter(
      (m) =>
        m.model.conviction === "High Conviction" ||
        (m.model.precisionIndex >= 68 &&
          m.model.probDraw < 25.5 &&
          Math.abs(m.model.probHome - m.model.probAway) >= 16),
    );
    const ranked = (highSafety.length >= 3 ? highSafety : pool)
      .slice()
      .sort((a, b) => scoreVip(b) - scoreVip(a));
    return ranked.slice(0, 5);
  }, [matches]);

  const broadcastText = useMemo(() => {
    if (topPicks.length === 0) {
      return "ACE TRADING VIP PICK\nLoad today's slate to view the top model selections.";
    }
    const header = `ACE TRADING — VIP PICK (${new Date().toISOString().slice(0, 10)})\nBankroll Profile: ${bankrollConfig.kellyMultiplier}x Kelly`;
    const body = topPicks
      .map((m, i) => {
        const pick = m.model.bestPick;
        const { stakePct, stakeAmount } = calculateRecommendedStake(
          pick.kellyPct,
          bankrollConfig,
        );
        const minOdds =
          pick.minProfitableOdds ??
          Math.round(pick.fairOdds * 1.03 * 100) / 100;
        const score = m.model.topScorelines[0]?.score ?? "1-0";
        return `${i + 1}. ${m.home.shortName} vs ${m.away.shortName} (${m.leagueName})\n   Play: ${pick.selection}\n   Take at Odds: ${minOdds.toFixed(2)}+ | Win Chance: ${pick.modelProb}%\n   Stake: ${formatMoney(stakeAmount, bankrollConfig.currency)} (${stakePct}%) | Correct Score: ${score}`;
      })
      .join("\n\n");
    return `${header}\n\n${body}`;
  }, [topPicks, bankrollConfig]);

  async function handleBookOnSportyBet() {
    if (matches.length === 0) {
      toast.error("Load today's slate first.");
      return;
    }

    const todayFilter = (m: DailyMatch) =>
      isPickTodayOrLive({
        kickoffIso: m.date,
        isLive: m.statusState === "in",
      });
    const activeTop = topPicks.filter((m) => m.statusState !== "post" && todayFilter(m));
    const topIds = new Set(topPicks.map((m) => m.id));
    const fallbackUpcoming = [...matches]
      .filter((m) => m.statusState === "pre" && !topIds.has(m.id) && todayFilter(m))
      .sort((a, b) => b.model.precisionIndex - a.model.precisionIndex);
    const orderedCandidates = [
      ...activeTop,
      ...fallbackUpcoming,
    ].slice(0, 15);

    if (orderedCandidates.length === 0) {
      toast.error("Only today's games can be booked. Tomorrow fixtures are excluded.");
      return;
    }

    setIsBooking(true);
    setBookingError(null);
    setShowSkipped(false);
    try {
      const payload = orderedCandidates.map((m) => ({
        id: m.id,
        homeTeam: m.home.name || m.home.shortName,
        awayTeam: m.away.name || m.away.shortName,
        leagueName: m.leagueName,
        market: m.model.bestPick.market,
        selection: m.model.bestPick.selection,
        modelProb: m.model.bestPick.modelProb,
        edgePct: m.model.bestPick.edgePct,
        kickoffIso: m.date,
        isLive: m.statusState === "in",
      }));
      const res = await bookVipMatchesOnSportyBetApi(payload);
      setBookingResult(res);
      toast.success(
        `S code ${res.shareCode} ready (${res.bookedCount} trades @ ${res.totalOdds}x)`,
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to generate S trade code.";
      setBookingError(msg);
      toast.error(msg);
    } finally {
      setIsBooking(false);
    }
  }

  async function handleCopyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      toast.success(`Copied booking code ${code}`);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      toast.error("Could not copy automatically — copy the code manually.");
    }
  }

  return (
    <div className="space-y-6">
      {/* VIP Pick */}
      <div className="space-y-3 rounded-lg border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-foreground">
            <Crown className="size-3.5 text-gold" />
            <span>VIP Pick</span>
          </h3>
          <button
            type="button"
            disabled={isBooking || matches.length === 0}
            onClick={() => void handleBookOnSportyBet()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isBooking ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                <span>Trading on S…</span>
              </>
            ) : (
              <>
                <Ticket className="size-3.5" />
                <span>Execute on S</span>
              </>
            )}
          </button>
        </div>

        {(bookingResult || bookingError) && (
          <div className="overflow-hidden rounded-lg border border-emerald-500/40 bg-background">
            {bookingError && !bookingResult ? (
              <div className="flex items-start justify-between gap-3 p-3.5 text-xs">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                  <div>
                    <p className="font-semibold text-foreground">
                      Could not execute VIP trades on S
                    </p>
                    <p className="mt-1 text-muted-foreground">{bookingError}</p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss S notice"
                  onClick={() => setBookingError(null)}
                  className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                >
                  <X className="size-4" />
                </button>
              </div>
            ) : bookingResult ? (
              <div className="divide-y divide-border">
                <div className="flex flex-col justify-between gap-3 bg-emerald-500/10 p-3.5 sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
                      <Ticket className="size-3.5" />
                      <span>S Trade Code Ready</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-xl font-bold tracking-widest text-foreground">
                        {bookingResult.shareCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyCode(bookingResult.shareCode)}
                        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-semibold text-foreground hover:bg-secondary"
                      >
                        {copiedCode ? (
                          <>
                            <Check className="size-3 text-emerald-400" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="size-3" />
                            <span>Copy Code</span>
                          </>
                        )}
                      </button>
                      {safeExternalUrl(bookingResult.shareUrl) ? (
                        <a
                          href={safeExternalUrl(bookingResult.shareUrl)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 text-xs font-semibold text-white hover:bg-emerald-500"
                        >
                          <span>Load on S</span>
                          <ExternalLink className="size-3" />
                        </a>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex items-center gap-4 self-start sm:self-center">
                    <div className="text-left sm:text-right">
                      <p className="text-[11px] text-muted-foreground">Booked</p>
                      <p className="font-mono text-sm font-bold tabular-nums text-foreground">
                        {bookingResult.bookedCount} legs
                      </p>
                    </div>
                    <div className="text-left sm:text-right">
                      <p className="text-[11px] text-muted-foreground">Total Odds</p>
                      <p className="font-mono text-sm font-bold tabular-nums text-emerald-400">
                        {bookingResult.totalOdds}x
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Close S slip"
                      onClick={() => setBookingResult(null)}
                      className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                </div>

                <div className="max-h-60 divide-y divide-border/50 overflow-y-auto">
                  {bookingResult.bookedLegs.map((leg, i) => (
                    <div
                      key={`${leg.tipId}-${i}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-foreground">
                          {leg.sportyEventName}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {leg.league}
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5 font-mono tabular-nums">
                        <div className="text-right font-sans">
                          <span className="font-semibold text-primary">
                            {leg.sportyMarketDesc}: {leg.sportyOutcomeDesc}
                          </span>
                          <div className="text-[10px] text-muted-foreground">
                            VIP call: {leg.decodedPick} ({leg.confidencePct}%)
                          </div>
                        </div>
                        <span className="rounded bg-secondary px-2 py-0.5 text-xs font-semibold text-emerald-400">
                          {leg.sportyOdds}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {bookingResult.skippedMatches.length > 0 && (
                  <div className="bg-secondary/25 px-3.5 py-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setShowSkipped((v) => !v)}
                      className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-muted-foreground hover:text-foreground"
                    >
                      <span>
                        {showSkipped ? "Hide" : "Show"} {bookingResult.skippedMatches.length}{" "}
                        skipped{" "}
                        {bookingResult.skippedMatches.length === 1 ? "match" : "matches"}
                      </span>
                      {showSkipped ? (
                        <ChevronUp className="size-3.5" />
                      ) : (
                        <ChevronDown className="size-3.5" />
                      )}
                    </button>
                    {showSkipped && (
                      <div className="mt-1.5 grid grid-cols-1 gap-1 text-[11px] text-muted-foreground sm:grid-cols-2">
                        {bookingResult.skippedMatches.map((sm, idx) => (
                          <div key={idx} className="truncate">
                            <span className="font-medium text-foreground/85">{sm.fixture}:</span>{" "}
                            {sm.reason}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        )}

        <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-background p-3.5 font-mono text-xs leading-relaxed text-foreground/90">
          {broadcastText}
        </pre>
      </div>
    </div>
  );
}
