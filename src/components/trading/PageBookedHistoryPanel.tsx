import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudOff,
  Copy,
  ExternalLink,
  History,
  LogOut,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { formatTradingCopy } from "@/lib/exchange-labels";
import type { BookedHistoryPageKey, BookedTradeRecord } from "@/lib/booked-history";
import { useBookedHistory } from "@/lib/booked-history-context";

type TimeframeFilter = "all" | "365d" | "30d" | "7d" | "today";

interface PageBookedHistoryPanelProps {
  pageKey: BookedHistoryPageKey;
  pageLabel: string;
  defaultLimit?: number;
}

const ONE_DAY_MS = 86_400_000;

function formatFullDateTime(ms: number, iso: string): string {
  const dt = Number.isFinite(ms) && ms > 0 ? new Date(ms) : new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function exchangeBadgeClasses(sym: string): string {
  if (sym === "S") return "border-[#F6465D]/40 text-[#F6465D]";
  if (sym === "B") return "border-[#0ECB81]/40 text-[#0ECB81]";
  if (sym === "X") return "border-[#3B82F6]/40 text-[#60A5FA]";
  return "border-[#F0B90B]/40 text-[#F0B90B]";
}

export function PageBookedHistoryPanel({
  pageKey,
  pageLabel,
  defaultLimit = 3,
}: PageBookedHistoryPanelProps) {
  const {
    records,
    loading,
    user,
    cloudConnected,
    syncingAuth,
    refreshBookedHistory,
    deleteBookedTrade,
    signInWithGoogle,
    signOutUser,
  } = useBookedHistory(pageKey);

  const [timeframe, setTimeframe] = useState<TimeframeFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(defaultLimit);
  const [refreshing, setRefreshing] = useState(false);
  const prevCountRef = useRef<number>(records.length);

  useEffect(() => {
    void refreshBookedHistory();
  }, [pageKey, refreshBookedHistory]);

  useEffect(() => {
    if (records.length > prevCountRef.current) {
      setCollapsed(false);
    }
    prevCountRef.current = records.length;
  }, [records.length]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshBookedHistory();
    } finally {
      setRefreshing(false);
    }
  };

  const filteredRecords = useMemo(() => {
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const q = searchQuery.trim().toLowerCase();

    return records.filter((rec) => {
      if (timeframe === "today" && rec.bookedAtMs < todayMs) return false;
      if (timeframe === "7d" && rec.bookedAtMs < now - 7 * ONE_DAY_MS) return false;
      if (timeframe === "30d" && rec.bookedAtMs < now - 30 * ONE_DAY_MS) return false;
      if (timeframe === "365d" && rec.bookedAtMs < now - 365 * ONE_DAY_MS) return false;

      if (!q) return true;
      const hay = [
        rec.title,
        rec.sourceLabel,
        rec.codesSummary,
        ...rec.tickets.flatMap((t) => [
          t.exchangeSymbol,
          t.shareCode,
          ...t.legs.map((l) => `${l.fixture} ${l.outcomeLabel}`),
        ]),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [records, timeframe, searchQuery]);

  const visibleRecords = useMemo(
    () => filteredRecords.slice(0, visibleCount),
    [filteredRecords, visibleCount],
  );

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`Copied ${text}`);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      toast.error("Could not copy automatically.");
    }
  };

  const handleDelete = async (rec: BookedTradeRecord) => {
    setDeletingId(rec.id);
    try {
      await deleteBookedTrade(rec.id);
      setConfirmDeleteId(null);
      toast.success("Removed trade from booked history.");
    } catch {
      toast.error("Could not delete booked trade.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section
      aria-label={`${pageLabel} Booked Trade History`}
      className="rounded-lg border border-[#2B3139] bg-[#161A1E] text-[#EAECEF]"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2B3139] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex size-7 items-center justify-center rounded bg-[#2B3139] text-[#F0B90B]">
            <History className="size-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold tracking-tight text-[#EAECEF]">
                {pageLabel} · Booked Trade History
              </h2>
              <span className="font-mono text-xs font-semibold text-[#0ECB81] tabular-nums">
                {records.length} saved
              </span>
            </div>
            <p className="text-[11px] text-[#848E9C]">
              Every trade you book on {pageLabel} stays saved for 1+ year until you delete it.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {cloudConnected && user ? (
            <div className="flex items-center gap-2 rounded border border-[#0ECB81]/30 bg-[#0B0E11] px-2.5 py-1 text-[11px]">
              <Cloud className="size-3.5 text-[#0ECB81]" />
              <span className="max-w-40 truncate font-mono text-[#EAECEF]">
                {user.email || "Cloud Synced"}
              </span>
              <button
                type="button"
                onClick={() => void signOutUser()}
                disabled={syncingAuth}
                title="Disconnect Google Cloud Sync"
                className="inline-flex items-center gap-1 text-[#848E9C] hover:text-[#EAECEF]"
              >
                <LogOut className="size-3" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              disabled={syncingAuth}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-[#2B3139] bg-[#0B0E11] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#F0B90B] transition-colors hover:border-[#F0B90B]/60 disabled:opacity-50"
            >
              <CloudOff className="size-3.5" />
              <span>{syncingAuth ? "Connecting…" : "Sync Google Cloud"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={refreshing}
            title="Refresh saved history"
            className="inline-flex items-center gap-1 rounded border border-[#2B3139] bg-[#0B0E11] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#848E9C] hover:text-[#EAECEF] disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-[#2B3139] bg-[#0B0E11] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#848E9C] hover:text-[#EAECEF]"
          >
            {collapsed ? (
              <>
                <span>Show ({records.length})</span>
                <ChevronDown className="size-3.5" />
              </>
            ) : (
              <>
                <span>Collapse</span>
                <ChevronUp className="size-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {!collapsed ? (
        <div>
          {/* Filters Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B3139] bg-[#0B0E11]/50 px-3.5 py-2.5 sm:px-4">
            <div className="no-scrollbar inline-flex w-full items-center gap-1 overflow-x-auto rounded border border-[#2B3139] bg-[#0B0E11] p-0.5 font-mono text-[11px] sm:w-auto">
              {(
                [
                  { id: "all", label: "All (1Y+)" },
                  { id: "365d", label: "1 Year" },
                  { id: "30d", label: "30D" },
                  { id: "7d", label: "7D" },
                  { id: "today", label: "Today" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTimeframe(tab.id)}
                  className={`min-h-[34px] shrink-0 cursor-pointer whitespace-nowrap rounded px-2.5 py-1 transition-colors ${
                    timeframe === tab.id
                      ? "bg-[#2B3139] font-bold text-[#F0B90B]"
                      : "text-[#848E9C] hover:text-[#EAECEF]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#848E9C]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search match, code, pick..."
                className="h-10 w-full rounded border border-[#2B3139] bg-[#0B0E11] pl-8 pr-3 font-mono text-xs text-[#EAECEF] placeholder:text-[#848E9C] focus:border-[#F0B90B] focus:outline-none sm:h-8"
              />
            </div>
          </div>

          {/* Records List */}
          {loading && records.length === 0 ? (
            <div className="px-4 py-6 text-center font-mono text-xs text-[#848E9C]">
              Loading saved {pageLabel} history…
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-[#848E9C]">
              {records.length === 0
                ? `No trades booked on ${pageLabel} yet. Whenever you book a code here, it will stay saved in this history for 1+ year until you delete it.`
                : "No booked trades match the active timeframe or search filter."}
            </div>
          ) : (
            <div className="divide-y divide-[#2B3139]">
              {visibleRecords.map((rec) => {
                const isExpanded = Boolean(expandedIds[rec.id]);
                const totalLegs = rec.tickets.reduce(
                  (acc, t) => Math.max(acc, t.legs.length, t.legsCount),
                  0,
                );
                return (
                  <article key={rec.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#848E9C]">
                          <span className="font-mono tabular-nums text-[#EAECEF]">
                            {formatFullDateTime(rec.bookedAtMs, rec.bookedAtIso)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[#F0B90B]">
                            {formatTradingCopy(rec.sourceLabel)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            Stake ₦{rec.stakeNgn.toLocaleString("en-NG")}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-semibold text-[#0ECB81] tabular-nums">
                            {rec.totalOddsLabel}
                          </span>
                        </div>

                        <h3 className="truncate text-sm font-semibold text-[#EAECEF]">
                          {formatTradingCopy(rec.title)}
                        </h3>

                        {/* Exchange Tickets Strip (S, B, X, 9) */}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {rec.tickets.map((t, idx) => {
                            const copyId = `${rec.id}-${t.bookmaker}-${idx}`;
                            return (
                              <div
                                key={copyId}
                                className="inline-flex items-center gap-1.5 rounded border border-[#2B3139] bg-[#0B0E11] px-2 py-1 font-mono text-[11px]"
                              >
                                <span
                                  className={`inline-flex size-5 items-center justify-center rounded border text-[10px] font-bold ${exchangeBadgeClasses(t.exchangeSymbol)}`}
                                >
                                  {t.exchangeSymbol}
                                </span>

                                {t.shareCode ? (
                                  <button
                                    type="button"
                                    onClick={() => void handleCopy(copyId, t.shareCode)}
                                    className="inline-flex items-center gap-1 font-bold text-[#F0B90B] hover:text-[#FCD535]"
                                  >
                                    <span>{t.shareCode}</span>
                                    {copiedKey === copyId ? (
                                      <Check className="size-3 text-[#0ECB81]" />
                                    ) : (
                                      <Copy className="size-3 text-[#848E9C]" />
                                    )}
                                  </button>
                                ) : (
                                  <span className="text-[#848E9C]">Direct</span>
                                )}

                                <span className="text-[#0ECB81] tabular-nums">
                                  @{t.totalOdds}
                                </span>

                                {t.shareUrl ? (
                                  <a
                                    href={t.shareUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={`Open ${t.exchangeSymbol}`}
                                    className="inline-flex items-center text-[#848E9C] hover:text-[#EAECEF]"
                                  >
                                    <ExternalLink className="size-3" />
                                  </a>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Row Actions: View Legs + Delete */}
                      <div className="flex w-full shrink-0 items-center justify-end gap-2 sm:w-auto">
                        {totalLegs > 0 ? (
                          <button
                            type="button"
                            onClick={() => toggleExpanded(rec.id)}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded border border-[#2B3139] bg-[#0B0E11] px-3 py-1.5 font-mono text-[11px] font-medium text-[#EAECEF] hover:border-[#848E9C]"
                          >
                            <span>{isExpanded ? "Hide Legs" : `Legs (${totalLegs})`}</span>
                            {isExpanded ? (
                              <ChevronUp className="size-3" />
                            ) : (
                              <ChevronDown className="size-3" />
                            )}
                          </button>
                        ) : null}

                        {confirmDeleteId === rec.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingId === rec.id}
                              onClick={() => void handleDelete(rec)}
                              className="min-h-[38px] rounded border border-[#F6465D]/60 bg-[#F6465D]/15 px-3 py-1.5 font-mono text-[11px] font-bold text-[#F6465D] hover:bg-[#F6465D]/25 disabled:opacity-50"
                            >
                              {deletingId === rec.id ? "Deleting…" : "Confirm Delete"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[38px] rounded border border-[#2B3139] bg-[#0B0E11] px-2.5 py-1.5 font-mono text-[11px] text-[#848E9C] hover:text-[#EAECEF]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(rec.id)}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded border border-[#2B3139] bg-[#0B0E11] px-3 py-1.5 font-mono text-[11px] text-[#848E9C] transition-colors hover:border-[#F6465D]/50 hover:text-[#F6465D]"
                          >
                            <Trash2 className="size-3" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Expanded Legs Per Exchange */}
                    {isExpanded ? (
                      <div className="mt-3 grid grid-cols-1 gap-2 rounded border border-[#2B3139] bg-[#0B0E11] p-3 md:grid-cols-2">
                        {rec.tickets.map((t, tIdx) => (
                          <div key={`${rec.id}-detail-${tIdx}`} className="space-y-1.5">
                            <div className="flex items-center justify-between border-b border-[#2B3139] pb-1 font-mono text-[11px]">
                              <span className="font-bold text-[#EAECEF]">
                                Exchange {t.exchangeSymbol}{" "}
                                {t.shareCode ? `· ${t.shareCode}` : ""}
                              </span>
                              <span className="text-[#848E9C] tabular-nums">
                                Stake ₦{t.stakeNgn.toLocaleString("en-NG")} · @{t.totalOdds}
                              </span>
                            </div>
                            <ul className="space-y-1">
                              {t.legs.map((leg, lIdx) => (
                                <li
                                  key={`${rec.id}-${tIdx}-${lIdx}`}
                                  className="flex items-center justify-between gap-2 text-[11px]"
                                >
                                  <div className="min-w-0 truncate text-[#EAECEF]">
                                    <span>{leg.fixture}</span>
                                    <span className="mx-1.5 text-[#848E9C]">·</span>
                                    <span className="font-mono text-[#848E9C]">
                                      {formatTradingCopy(leg.outcomeLabel)}
                                    </span>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <span className="font-mono font-bold text-[#0ECB81] tabular-nums">
                                      @{leg.odds.toFixed(2)}
                                    </span>
                                    {leg.playUrl ? (
                                      <a
                                        href={leg.playUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-[#60A5FA] hover:underline"
                                      >
                                        <ExternalLink className="size-3" />
                                      </a>
                                    ) : null}
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </article>
                );
              })}

              {filteredRecords.length > visibleCount || visibleCount > defaultLimit ? (
                <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-3">
                  {filteredRecords.length > visibleCount ? (
                    <button
                      type="button"
                      onClick={() => setVisibleCount(filteredRecords.length)}
                      className="rounded border border-[#2B3139] bg-[#0B0E11] px-4 py-1.5 font-mono text-xs font-semibold text-[#F0B90B] hover:border-[#F0B90B]"
                    >
                      Show All ({filteredRecords.length} saved · {filteredRecords.length - visibleCount} more)
                    </button>
                  ) : null}
                  {visibleCount > defaultLimit ? (
                    <button
                      type="button"
                      onClick={() => setVisibleCount(defaultLimit)}
                      className="rounded border border-[#2B3139] bg-[#0B0E11] px-3 py-1.5 font-mono text-xs text-[#848E9C] hover:text-[#EAECEF]"
                    >
                      Show Latest {defaultLimit}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
