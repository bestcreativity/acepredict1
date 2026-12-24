import { useMemo, useState } from "react";
import { Check, Copy, Crown, ExternalLink, Layers, Minus, Plus, RefreshCw } from "lucide-react";
import { formatTradingCopy, getExchangeSymbol } from "@/lib/exchange-labels";
import {
  bookVipAllExchangesApi,
  type VipAllExchangesResponse,
  type VipCandidateInput,
} from "@/lib/vip-api";
import {
  buildBookedRecordFromVip,
  resolvePageKeyFromLabel,
  unwrapServerHistoryRecord,
} from "@/lib/booked-history";
import { useBookedHistory } from "@/lib/booked-history-context";
import { isPickTodayOrLive } from "@/lib/today-filter";

interface PageVipDeskProps {
  pageLabel: string;
  candidates: VipCandidateInput[];
  defaultLimit?: number;
}

const VIP_LIMIT_OPTIONS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const QUICK_PRESETS = [2, 3, 4, 5, 8, 10, 15];

export function PageVipDesk({
  pageLabel,
  candidates,
  defaultLimit = 5,
}: PageVipDeskProps) {
  const [bestCount, setBestCount] = useState<number>(
    Math.min(15, Math.max(2, defaultLimit)),
  );
  const [stakeNgn, setStakeNgn] = useState<number>(2000);
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VipAllExchangesResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showPreviewList, setShowPreviewList] = useState(true);
  const { recordBookedTrade } = useBookedHistory();

  const todayCandidates = useMemo(
    () =>
      candidates.filter((c) =>
        isPickTodayOrLive({
          kickoffIso: c.kickoffIso,
          kickoffDisplay: c.kickoffDisplay,
          isLive: c.isLive,
        }),
      ),
    [candidates],
  );

  const selectedPicks = useMemo(
    () => todayCandidates.slice(0, bestCount),
    [todayCandidates, bestCount],
  );

  const handleStep = (delta: number) => {
    setBestCount((prev) => Math.min(15, Math.max(2, prev + delta)));
  };

  const handleBookAllExchanges = async () => {
    if (selectedPicks.length === 0) return;
    setBooking(true);
    setError(null);
    try {
      const res = await bookVipAllExchangesApi({
        picks: selectedPicks,
        maxLegs: bestCount,
        stakeNgn: Math.max(100, stakeNgn || 2000),
        sourcePage: `${pageLabel} VIP (Best ${bestCount})`,
      });
      setResult(res);
      const serverRec = unwrapServerHistoryRecord(res);
      const record =
        serverRec ??
        buildBookedRecordFromVip({
          pageKey: resolvePageKeyFromLabel(pageLabel),
          pageLabel,
          sourceLabel: `VIP Best ${bestCount}`,
          res,
        });
      void recordBookedTrade(record, { alreadySavedOnServer: Boolean(serverRec) });
    } catch (err) {
      setError(
        formatTradingCopy(
          err instanceof Error
            ? err.message
            : "Could not generate VIP codes across exchanges.",
        ),
      );
    } finally {
      setBooking(false);
    }
  };

  const copyCode = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const exchangeAccent = (sym: string): string => {
    if (sym === "S") return "border-[#F6465D]/40 text-[#F6465D]";
    if (sym === "B") return "border-[#0ECB81]/40 text-[#0ECB81]";
    if (sym === "X") return "border-[#3B82F6]/40 text-[#60A5FA]";
    return "border-[#F0B90B]/40 text-[#F0B90B]";
  };

  return (
    <section className="rounded-lg border border-[#F0B90B]/35 bg-[#161A1E] text-[#EAECEF]">
      {/* Top VIP Control Bar */}
      <div className="flex flex-col gap-3 border-b border-[#2B3139] px-3.5 py-3 sm:px-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded bg-[#F0B90B]/15 text-[#F0B90B]">
            <Crown className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold tracking-tight text-[#EAECEF]">
                {pageLabel} · VIP DESK
              </h2>
              <span className="font-mono text-[11px] font-semibold text-[#F0B90B] tabular-nums">
                BEST {bestCount}
              </span>
            </div>
            <p className="text-[11px] text-[#848E9C]">
              Today&apos;s games only (tomorrow excluded) · Best 2–15 across S · B · X · 9
            </p>
          </div>
        </div>

        {/* Adjustable Best 2..15 + Stake + Book All Exchanges CTA */}
        <div className="flex w-full flex-col gap-2.5 lg:w-auto lg:flex-row lg:flex-wrap lg:items-center lg:gap-2">
          {/* Quick Presets 2..15 */}
          <div className="no-scrollbar flex items-center gap-1 overflow-x-auto rounded border border-[#2B3139] bg-[#0B0E11] p-1">
            {QUICK_PRESETS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setBestCount(n)}
                className={`min-h-[34px] min-w-[36px] flex-1 cursor-pointer rounded px-2.5 py-1 font-mono text-xs font-semibold tabular-nums transition-colors lg:min-h-0 lg:min-w-0 lg:flex-none lg:px-2 lg:py-0.5 lg:text-[11px] ${
                  bestCount === n
                    ? "bg-[#F0B90B] text-[#0B0E11]"
                    : "text-[#848E9C] hover:text-[#EAECEF]"
                }`}
              >
                {n}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-[1fr_auto] items-center gap-2 lg:flex">
            {/* Exact Stepper + Dropdown 2..15 */}
            <div className="flex min-h-[44px] items-center justify-between rounded border border-[#2B3139] bg-[#0B0E11] lg:min-h-0 lg:justify-start">
              <button
                type="button"
                onClick={() => handleStep(-1)}
                disabled={bestCount <= 2}
                aria-label="Decrease VIP count"
                className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center text-[#848E9C] hover:text-[#EAECEF] disabled:opacity-35 lg:min-h-0 lg:min-w-0 lg:px-2 lg:py-1.5"
              >
                <Minus className="size-4 lg:size-3.5" />
              </button>
              <select
                value={bestCount}
                onChange={(e) => setBestCount(Number(e.target.value))}
                aria-label="Select VIP Best count from 2 to 15"
                className="bg-transparent px-1 py-1 text-center font-mono text-sm font-bold text-[#F0B90B] tabular-nums focus:outline-none lg:text-xs"
              >
                {VIP_LIMIT_OPTIONS.map((n) => (
                  <option key={n} value={n} className="bg-[#0B0E11] text-[#EAECEF]">
                    Best {n}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => handleStep(1)}
                disabled={bestCount >= 15}
                aria-label="Increase VIP count"
                className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center text-[#848E9C] hover:text-[#EAECEF] disabled:opacity-35 lg:min-h-0 lg:min-w-0 lg:px-2 lg:py-1.5"
              >
                <Plus className="size-4 lg:size-3.5" />
              </button>
            </div>

            {/* Stake input */}
            <label className="flex min-h-[44px] items-center gap-1.5 rounded border border-[#2B3139] bg-[#0B0E11] px-3 py-1 text-xs lg:min-h-0 lg:px-2.5 lg:py-1">
              <span className="font-mono text-xs text-[#848E9C] lg:text-[11px]">₦</span>
              <input
                type="number"
                inputMode="numeric"
                min={100}
                step={500}
                value={stakeNgn}
                onChange={(e) => setStakeNgn(Number(e.target.value) || 0)}
                aria-label="VIP stake in NGN"
                className="w-24 bg-transparent font-mono text-sm font-semibold text-[#EAECEF] tabular-nums focus:outline-none lg:w-20 lg:text-xs"
              />
            </label>
          </div>

          {/* Primary Book All Exchanges CTA */}
          <button
            type="button"
            onClick={handleBookAllExchanges}
            disabled={booking || selectedPicks.length === 0}
            className="inline-flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded bg-[#F0B90B] px-4 py-2 font-mono text-xs font-bold text-[#0B0E11] transition-colors hover:bg-[#FCD535] disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-0 lg:w-auto lg:px-3.5 lg:py-1.5"
          >
            {booking ? (
              <RefreshCw className="size-4 animate-spin lg:size-3.5" />
            ) : (
              <Layers className="size-4 lg:size-3.5" />
            )}
            <span>
              {booking
                ? `Booking ${selectedPicks.length}…`
                : `Book All Exchanges (S · B · X · 9)`}
            </span>
          </button>
        </div>
      </div>

      {/* Selected VIP Queue Preview */}
      <div className="border-b border-[#2B3139] bg-[#0B0E11]/60 px-4 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] text-[#848E9C] tabular-nums">
            TODAY&apos;S VIP QUEUE · {selectedPicks.length} OF {todayCandidates.length} TODAY SIGNALS READY
          </span>
          <button
            type="button"
            onClick={() => setShowPreviewList((v) => !v)}
            className="font-mono text-[11px] text-[#F0B90B] hover:underline"
          >
            {showPreviewList ? "Hide Picks" : "Show Picks"}
          </button>
        </div>

        {showPreviewList && selectedPicks.length > 0 ? (
          <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {selectedPicks.map((p, idx) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 rounded border border-[#2B3139] bg-[#161A1E] px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-[#EAECEF]">
                    <span className="mr-1.5 font-mono text-[10px] text-[#F0B90B] tabular-nums">
                      #{idx + 1}
                    </span>
                    {p.homeTeam} vs {p.awayTeam}
                  </div>
                  <div className="truncate font-mono text-[11px] text-[#0ECB81]">
                    {formatTradingCopy(p.selection)}
                  </div>
                </div>
                {typeof p.confidencePct === "number" ? (
                  <span className="shrink-0 font-mono text-[11px] font-semibold text-[#EAECEF] tabular-nums">
                    {Math.round(p.confidencePct)}%
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        ) : selectedPicks.length === 0 ? (
          <p className="mt-1.5 font-mono text-xs text-[#848E9C]">
            Waiting for live market signals on {pageLabel} to populate VIP picks.
          </p>
        ) : null}
      </div>

      {/* Error Notice */}
      {error ? (
        <div className="border-b border-[#F6465D]/40 bg-[#F6465D]/10 px-4 py-2.5 font-mono text-xs text-[#F6465D]">
          {error}
        </div>
      ) : null}

      {/* Multi-Exchange Booking Tickets Output (S, B, X, 9) */}
      {result ? (
        <div className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#848E9C]">
            <span>
              EXECUTED FOR BEST {result.requestedCount} · {result.readyExchangesCount}/4 EXCHANGES READY ·{" "}
              {result.codesCount} INSTANT CODES
            </span>
            <span>STAKE: ₦{result.stakeNgn.toLocaleString()}</span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {result.tickets.map((t) => {
              const sym = getExchangeSymbol(t.bookmaker);
              const isReady = t.status !== "unavailable";
              return (
                <div
                  key={t.bookmaker}
                  className="flex flex-col justify-between rounded border border-[#2B3139] bg-[#0B0E11] p-3"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 border-b border-[#2B3139] pb-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex size-6 items-center justify-center rounded border font-mono text-xs font-bold ${exchangeAccent(sym)}`}
                        >
                          {sym}
                        </span>
                        <div>
                          <div className="text-xs font-bold text-[#EAECEF]">
                            Exchange {sym}
                          </div>
                          <div className="font-mono text-[10px] text-[#848E9C] tabular-nums">
                            {t.legsCount} legs · Total @{t.totalOdds}
                          </div>
                        </div>
                      </div>

                      {t.shareCode ? (
                        <button
                          type="button"
                          onClick={() => copyCode(t.bookmaker, t.shareCode!)}
                          className="inline-flex items-center gap-1 rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1 font-mono text-xs font-bold text-[#F0B90B] hover:border-[#F0B90B]/60"
                        >
                          <span>{t.shareCode}</span>
                          {copiedKey === t.bookmaker ? (
                            <Check className="size-3 text-[#0ECB81]" />
                          ) : (
                            <Copy className="size-3 text-[#848E9C]" />
                          )}
                        </button>
                      ) : (
                        <span className="font-mono text-[10px] font-semibold uppercase text-[#848E9C]">
                          {t.status === "direct-link" ? "DIRECT LINKS" : "UNAVAILABLE"}
                        </span>
                      )}
                    </div>

                    {/* Matched Legs + @ Odds */}
                    {isReady && t.legs.length > 0 ? (
                      <ul className="mt-2.5 max-h-48 space-y-1.5 overflow-y-auto pr-1">
                        {t.legs.map((leg, i) => (
                          <li
                            key={`${t.bookmaker}-${leg.pickId}-${i}`}
                            className="flex items-start justify-between gap-2 border-b border-[#2B3139]/60 pb-1.5 text-[11px] last:border-b-0 last:pb-0"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-[#EAECEF]">
                                {leg.fixture}
                              </div>
                              <div className="truncate font-mono text-[10px] text-[#848E9C]">
                                {formatTradingCopy(leg.outcomeLabel)}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span className="font-mono font-bold text-[#0ECB81] tabular-nums">
                                @{leg.odds.toFixed(2)}
                              </span>
                              {leg.playUrl && t.bookmaker === "1xBet" ? (
                                <a
                                  href={leg.playUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`Open ${sym} fixture`}
                                  className="inline-flex items-center text-[#60A5FA] hover:underline"
                                >
                                  <ExternalLink className="size-3" />
                                </a>
                              ) : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2.5 font-mono text-[11px] text-[#F6465D]">
                        {formatTradingCopy(t.error || "No active markets matched on this exchange.")}
                      </p>
                    )}

                    {t.skipped.length > 0 ? (
                      <p className="mt-2 font-mono text-[10px] text-[#848E9C]">
                        Skipped {t.skipped.length} fixture(s) unavailable on {sym}.
                      </p>
                    ) : null}
                  </div>

                  {/* Open Exchange Button (Always target="_blank" so user stays inside ACE TRADING) */}
                  {t.shareUrl ? (
                    <a
                      href={t.shareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded border border-[#2B3139] bg-[#161A1E] px-3 py-1.5 font-mono text-xs font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B] hover:text-[#F0B90B]"
                    >
                      <span>Open {sym}</span>
                      <ExternalLink className="size-3" />
                    </a>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}
