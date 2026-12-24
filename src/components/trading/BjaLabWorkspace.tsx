import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  History,
  Radio,
  RefreshCw,
  Users,
} from "lucide-react";
import { TradingHeader } from "@/components/layout/TradingHeader";
import {
  fetchBjaLabClient,
  type BjaLabResponse,
  type BjaLiveMatch,
  type BjaSport,
} from "@/lib/bja-api";

type SportFilter = "ALL" | BjaSport;
type AdvTab = "live" | "players" | "history";

function formatCountdown(targetIso: string | null | undefined, nowMs: number): string {
  if (!targetIso) return "--:--";
  const diff = Math.max(0, Math.floor((Date.parse(targetIso) - nowMs) / 1000));
  if (!Number.isFinite(diff)) return "--:--";
  const m = Math.floor(diff / 60);
  const s = diff % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatClock(iso: string | undefined): string {
  if (!iso) return "--:--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--";
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatOddsChips(m: BjaLiveMatch): string[] {
  const chips: string[] = [];
  if (m.odds.oneXTwo) {
    chips.push(
      `1: ${m.odds.oneXTwo.home.toFixed(2)}  X: ${m.odds.oneXTwo.draw.toFixed(2)}  2: ${m.odds.oneXTwo.away.toFixed(2)}`,
    );
  }
  if (m.odds.moneyline) {
    chips.push(
      `H: ${m.odds.moneyline.home.toFixed(2)}  A: ${m.odds.moneyline.away.toFixed(2)}`,
    );
  }
  if (m.odds.totals) {
    chips.push(
      `O/U ${m.odds.totals.line}: ${m.odds.totals.over.toFixed(2)} / ${m.odds.totals.under.toFixed(2)}`,
    );
  }
  if (m.odds.btts) {
    chips.push(
      `BTTS: ${m.odds.btts.yes.toFixed(2)} / ${m.odds.btts.no.toFixed(2)}`,
    );
  }
  return chips;
}

export function BjaLabWorkspace() {
  const [data, setData] = useState<BjaLabResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sportFilter, setSportFilter] = useState<SportFilter>("ALL");
  const [showDetails, setShowDetails] = useState(false);
  const [advTab, setAdvTab] = useState<AdvTab>("live");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastAutoRefreshRef = useRef<string | null>(null);

  const loadLab = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetchBjaLabClient(forceRefresh);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load BJA LAB.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadLab(false);
    const poll = setInterval(() => {
      void loadLab(false);
    }, 25_000);
    const tick = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [loadLab]);

  const nextRoundIso = useMemo(() => {
    if (!data) return null;
    if (sportFilter === "esoccer") return data.nextRoundIso.esoccer;
    if (sportFilter === "ebasketball") return data.nextRoundIso.ebasketball;
    return data.nextRoundIso.overall;
  }, [data, sportFilter]);

  useEffect(() => {
    if (!nextRoundIso) return;
    const diff = Date.parse(nextRoundIso) - nowMs;
    if (diff <= 0 && lastAutoRefreshRef.current !== nextRoundIso) {
      lastAutoRefreshRef.current = nextRoundIso;
      void loadLab(true);
    }
  }, [nextRoundIso, nowMs, loadLab]);

  const filteredSignals = useMemo(() => {
    const list = data?.topSignals ?? [];
    if (sportFilter === "ALL") return list;
    return list.filter((m) => m.sport === sportFilter);
  }, [data?.topSignals, sportFilter]);

  const filteredLive = useMemo(() => {
    const list = data?.liveMatches ?? [];
    if (sportFilter === "ALL") return list;
    return list.filter((m) => m.sport === sportFilter);
  }, [data?.liveMatches, sportFilter]);

  const filteredPlayers = useMemo(() => {
    const list = data?.playerStats ?? [];
    if (sportFilter === "ALL") return list;
    return list.filter((p) => p.sport === sportFilter);
  }, [data?.playerStats, sportFilter]);

  const filteredSettled = useMemo(() => {
    const list = data?.recentSettled ?? [];
    if (sportFilter === "ALL") return list;
    return list.filter((m) => m.sport === sportFilter);
  }, [data?.recentSettled, sportFilter]);

  return (
    <div className="min-h-screen bg-[#0B0E11] pb-20 text-[#EAECEF] lg:pb-10">
      <TradingHeader
        activeRoute="bja-lab"
        primaryAction={
          <button
            type="button"
            onClick={() => void loadLab(true)}
            disabled={refreshing}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded bg-[#1E2329] px-3 font-mono text-[11px] font-semibold text-[#EAECEF] transition-colors hover:bg-[#2B3139] disabled:opacity-50"
          >
            <RefreshCw
              className={`size-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
        }
      />

      <main className="mx-auto max-w-[1160px] space-y-5 px-3.5 pt-4 sm:px-6 sm:pt-6">
        {/* Compact Header Strip */}
        <section className="rounded-lg border border-[#2B3139] bg-[#181A20] p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded bg-[#0ECB81]/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#0ECB81]">
                  <Radio className="size-3" />
                  Live · Every ~4 Min
                </span>
                {nextRoundIso ? (
                  <span className="inline-flex items-center gap-1 rounded bg-[#2B3139] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#F0B90B]">
                    <Clock className="size-3" />
                    Next ~KO {formatCountdown(nextRoundIso, nowMs)}
                  </span>
                ) : null}
              </div>

              <h1 className="font-display text-2xl font-bold tracking-tight text-[#EAECEF]">
                BJA LAB
              </h1>
              <p className="max-w-2xl text-xs leading-relaxed text-[#848E9C] sm:text-sm">
                Live fast rounds from EA Sports FC eSoccer H2H GG League and
                NBA2K eBasketball H2H GG League with real open prices, fair
                Win/Loss %, and automatic finished-match tracking.
              </p>
            </div>

            <a
              href={data?.hubUrl || "https://sports.bet9ja.com/mobile/live"}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded border border-[#2B3139] bg-[#1E2329] px-3.5 font-mono text-xs font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
            >
              <span>Open Live Lobby</span>
              <ExternalLink className="size-3.5" />
            </a>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#2B3139] pt-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "ALL", label: `All (${data?.counts.totalLive ?? 0})` },
                  {
                    id: "esoccer",
                    label: `eSoccer (${data?.counts.esoccerLive ?? 0})`,
                  },
                  {
                    id: "ebasketball",
                    label: `eBasketball (${data?.counts.ebasketballLive ?? 0})`,
                  },
                ] as const
              ).map((chip) => {
                const active = sportFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setSportFilter(chip.id)}
                    className={`h-8 cursor-pointer rounded px-3 font-mono text-[11px] font-semibold transition-colors ${
                      active
                        ? "bg-[#F0B90B] text-[#0B0E11]"
                        : "bg-[#1E2329] text-[#B7BDC6] hover:bg-[#2B3139] hover:text-[#EAECEF]"
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#848E9C]">
              <span>
                Open Prices:{" "}
                <strong className="text-[#EAECEF]">
                  {data?.counts.withOpenOdds ?? 0}
                </strong>
              </span>
              <span>
                Saved Results:{" "}
                <strong className="text-[#EAECEF]">
                  {data?.counts.settledTotal ?? 0}
                </strong>
              </span>
              {data?.fetchedAtIso ? (
                <span>Updated {formatClock(data.fetchedAtIso)}</span>
              ) : null}
            </div>
          </div>
        </section>

        {error ? (
          <div className="rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 px-4 py-3 text-sm text-[#F6465D]">
            {error}
          </div>
        ) : null}

        {/* Simple Live Signals List */}
        <section className="space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-base font-bold text-[#EAECEF]">
              Live Picks (Open Prices)
            </h2>
            <span className="font-mono text-[11px] text-[#848E9C]">
              Sorted by fair Win % · Suspended lines hidden
            </span>
          </div>

          {loading && !data ? (
            <div className="rounded-lg border border-[#2B3139] bg-[#181A20] px-4 py-10 text-center font-mono text-xs text-[#848E9C]">
              Loading live eSoccer and eBasketball rounds...
            </div>
          ) : filteredSignals.length === 0 ? (
            <div className="rounded-lg border border-[#2B3139] bg-[#181A20] px-4 py-8 text-center text-sm text-[#848E9C]">
              All current live rounds are momentarily suspended between plays.
              New open prices appear automatically every ~4 minutes—tap Refresh
              or open All Live Matches below to watch live scores.
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {filteredSignals.map((m) => {
                const sig = m.topSignal!;
                return (
                  <div
                    key={m.id}
                    className="rounded-lg border border-[#2B3139] bg-[#181A20] p-4 transition-colors hover:border-[#474D57]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#F0B90B]">
                        {m.sportLabel} · {m.period}
                        {m.elapsedMinute > 0 ? ` ${m.elapsedMinute}'` : ""}
                      </span>
                      <span className="rounded bg-[#0B0E11] px-2 py-0.5 font-mono text-xs font-bold text-[#EAECEF]">
                        {m.score}
                      </span>
                    </div>

                    <div className="mt-2 font-display text-sm font-bold text-[#EAECEF]">
                      {m.homeTeam}{" "}
                      <span className="font-normal text-[#848E9C]">vs</span>{" "}
                      {m.awayTeam}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded bg-[#0B0E11] px-3 py-2">
                      <div>
                        <div className="font-mono text-[10px] uppercase tracking-wider text-[#848E9C]">
                          {sig.market} · {sig.basis}
                        </div>
                        <div className="font-display text-sm font-bold text-[#EAECEF]">
                          {sig.pick}
                        </div>
                      </div>
                      <div className="text-right font-mono">
                        <div className="text-sm font-bold text-[#F0B90B]">
                          {sig.odds.toFixed(2)}
                        </div>
                        <div className="text-[10px] text-[#848E9C]">
                          <span className="text-[#0ECB81]">
                            Win {sig.winProbPct.toFixed(1)}%
                          </span>{" "}
                          ·{" "}
                          <span className="text-[#F6465D]">
                            Loss {sig.lossProbPct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2">
                      <div className="truncate font-mono text-[10px] text-[#848E9C]">
                        {formatOddsChips(m).slice(0, 1).join(" · ")}
                      </div>
                      <a
                        href={m.matchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-semibold text-[#F0B90B] hover:text-[#F8D12F]"
                      >
                        Open
                        <ExternalLink className="size-3" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Expandable Details Drawer */}
        <section className="rounded-lg border border-[#2B3139] bg-[#181A20]">
          <button
            type="button"
            onClick={() => setShowDetails((prev) => !prev)}
            className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-left transition-colors hover:bg-[#1E2329]"
          >
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-[#EAECEF]">
              All Live Rounds, Player Records & Saved History
            </span>
            {showDetails ? (
              <ChevronUp className="size-4 text-[#848E9C]" />
            ) : (
              <ChevronDown className="size-4 text-[#848E9C]" />
            )}
          </button>

          {showDetails ? (
            <div className="border-t border-[#2B3139] p-4 space-y-4">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    {
                      id: "live",
                      label: `All Live (${filteredLive.length})`,
                      icon: Radio,
                    },
                    {
                      id: "players",
                      label: `Players (${filteredPlayers.length})`,
                      icon: Users,
                    },
                    {
                      id: "history",
                      label: `History (${filteredSettled.length})`,
                      icon: History,
                    },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = advTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setAdvTab(tab.id)}
                      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded px-3 font-mono text-[11px] font-semibold transition-colors ${
                        active
                          ? "bg-[#F0B90B] text-[#0B0E11]"
                          : "bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]"
                      }`}
                    >
                      <Icon className="size-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {advTab === "live" ? (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {filteredLive.map((m) => (
                    <a
                      key={m.id}
                      href={m.matchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded border border-[#2B3139] bg-[#0B0E11] p-3 transition-colors hover:border-[#474D57]"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                        <span className="text-[#F0B90B]">
                          {m.sportLabel} · {m.period}
                          {m.elapsedMinute > 0 ? ` ${m.elapsedMinute}'` : ""}
                        </span>
                        <span className="font-bold text-[#EAECEF]">{m.score}</span>
                      </div>
                      <div className="mt-1.5 text-xs font-semibold text-[#EAECEF]">
                        {m.homeTeam} vs {m.awayTeam}
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[10px] text-[#848E9C]">
                        <span>
                          {m.openMarketsCount > 0
                            ? formatOddsChips(m).join(" · ")
                            : "Markets paused"}
                        </span>
                        <span>KO {formatClock(m.startTimeIso)}</span>
                      </div>
                    </a>
                  ))}
                  {filteredLive.length === 0 ? (
                    <p className="text-xs text-[#848E9C]">
                      No live rounds active right now.
                    </p>
                  ) : null}
                </div>
              ) : null}

              {advTab === "players" ? (
                filteredPlayers.length === 0 ? (
                  <p className="text-xs text-[#848E9C]">
                    Real player records populate automatically as live matches
                    finish and save to history.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left font-mono text-[11px]">
                      <thead className="border-b border-[#2B3139] text-[#848E9C]">
                        <tr>
                          <th className="py-2 pr-3">Player</th>
                          <th className="py-2 pr-3">Sport</th>
                          <th className="py-2 pr-3">P</th>
                          <th className="py-2 pr-3">W-D-L</th>
                          <th className="py-2 pr-3">Win %</th>
                          <th className="py-2 pr-3">Avg Score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#2B3139]/60">
                        {filteredPlayers.map((p) => (
                          <tr key={`${p.sport}:${p.tag}`}>
                            <td className="py-2 pr-3 font-semibold text-[#EAECEF]">
                              {p.tag}
                            </td>
                            <td className="py-2 pr-3 text-[#848E9C]">
                              {p.sport === "esoccer" ? "eSoccer" : "eBasket"}
                            </td>
                            <td className="py-2 pr-3">{p.played}</td>
                            <td className="py-2 pr-3">
                              {p.wins}-{p.draws}-{p.losses}
                            </td>
                            <td className="py-2 pr-3 text-[#0ECB81]">
                              {p.winPct.toFixed(1)}%
                            </td>
                            <td className="py-2 pr-3 text-[#EAECEF]">
                              {p.avgFor.toFixed(1)} - {p.avgAgainst.toFixed(1)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : null}

              {advTab === "history" ? (
                filteredSettled.length === 0 ? (
                  <p className="text-xs text-[#848E9C]">
                    Finished rounds are being collected automatically in the
                    background every minute. No fake history is added.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {filteredSettled.map((m) => (
                      <div
                        key={m.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#2B3139] bg-[#0B0E11] px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-[#EAECEF]">
                            {m.homeTeam} vs {m.awayTeam}
                          </span>
                          <span className="ml-2 font-mono text-[10px] text-[#848E9C]">
                            {m.sport === "esoccer" ? "eSoccer" : "eBasket"} ·{" "}
                            {formatClock(m.startTimeIso)}
                          </span>
                        </div>
                        <div className="font-mono text-xs font-bold text-[#F0B90B]">
                          {m.homeScore}-{m.awayScore}
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : null}
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
}
