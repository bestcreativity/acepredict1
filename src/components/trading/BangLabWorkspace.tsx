import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  ExternalLink,
  History,
  RefreshCw,
} from "lucide-react";
import { TradingHeader } from "@/components/layout/TradingHeader";
import { SimplePicksView } from "@/components/trading/SimplePicksView";
import { fetchBangLabClient, type BangLabResponse } from "@/lib/bang-api";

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

type AdvTab = "upcoming" | "leagues" | "history";

export function BangLabWorkspace() {
  const [data, setData] = useState<BangLabResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [leagueFilter, setLeagueFilter] = useState("ALL");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [advTab, setAdvTab] = useState<AdvTab>("upcoming");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastAutoKoRef = useRef<string | null>(null);

  const loadLab = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetchBangLabClient(forceRefresh);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load BANG LAB.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadLab(false);
    const id = setInterval(() => {
      void loadLab(false);
    }, 35_000);
    const tick = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => {
      clearInterval(id);
      clearInterval(tick);
    };
  }, [loadLab]);

  const leaguesList = useMemo(() => {
    const s = new Set<string>();
    for (const m of data?.upcomingMatches ?? []) s.add(m.leagueName);
    return ["ALL", ...[...s].sort()];
  }, [data?.upcomingMatches]);

  const filteredUpcoming = useMemo(() => {
    const list = data?.upcomingMatches ?? [];
    if (leagueFilter === "ALL") return list;
    return list.filter((m) => m.leagueName === leagueFilter);
  }, [data?.upcomingMatches, leagueFilter]);

  const nextKickoffIso = useMemo(() => {
    let bestMs = Infinity;
    let bestIso: string | undefined;
    for (const m of filteredUpcoming) {
      const iso = m.matchStartIso || m.roundStartIso;
      if (!iso) continue;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms) && ms > nowMs - 10_000 && ms < bestMs) {
        bestMs = ms;
        bestIso = iso;
      }
    }
    return bestIso;
  }, [filteredUpcoming, nowMs]);

  useEffect(() => {
    if (!nextKickoffIso) return;
    const secs = getSecondsLeft(nextKickoffIso, nowMs);
    if (secs === 0 && lastAutoKoRef.current !== nextKickoffIso) {
      lastAutoKoRef.current = nextKickoffIso;
      void loadLab(true);
    }
  }, [nextKickoffIso, nowMs, loadLab]);

  return (
    <div className="min-h-screen bg-[#0B0E11] pb-20 text-[#EAECEF] lg:pb-10">
      <TradingHeader
        activeRoute="bang-lab"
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

      <main className="mx-auto max-w-[1200px] space-y-5 px-3.5 pt-4 sm:px-6 sm:pt-6">
        {/* Header Card */}
        <section className="rounded-lg border border-[#2B3139] bg-[#181A20] p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded bg-[#0ECB81]/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#0ECB81]">
                  8 Leagues · ~3.7 Min Rounds
                </span>
                {nextKickoffIso ? (
                  <span className="inline-flex items-center gap-1 rounded bg-[#2B3139] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#F0B90B]">
                    <Clock className="size-3" />
                    Next KO {formatCountdown(nextKickoffIso, nowMs)}
                  </span>
                ) : null}
              </div>

              <h1 className="font-display text-2xl font-bold tracking-tight text-[#EAECEF]">
                BANG LAB
              </h1>
              <p className="max-w-2xl text-xs leading-relaxed text-[#848E9C] sm:text-sm">
                Fast virtual football rounds across English League, Bundesliga,
                Champions Cup, League Mode, World Championship, Nations Cup,
                Asian Cup, and Euro Cup with fair Win/Loss % and live countdowns.
              </p>
            </div>

            <a
              href={data?.hubUrl || "https://www.bangbet.com/ng/virtual"}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded border border-[#2B3139] bg-[#1E2329] px-3.5 font-mono text-xs font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
            >
              <span>Open Virtual Hub</span>
              <ExternalLink className="size-3.5" />
            </a>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#2B3139] pt-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {leaguesList.map((lg) => {
                const active = leagueFilter === lg;
                return (
                  <button
                    key={lg}
                    type="button"
                    onClick={() => setLeagueFilter(lg)}
                    className={`h-7 cursor-pointer rounded px-2.5 font-mono text-[11px] font-semibold transition-colors ${
                      active
                        ? "bg-[#F0B90B] text-[#0B0E11]"
                        : "bg-[#1E2329] text-[#B7BDC6] hover:bg-[#2B3139] hover:text-[#EAECEF]"
                    }`}
                  >
                    {lg}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#848E9C]">
              <span>
                Open:{" "}
                <strong className="text-[#EAECEF]">
                  {filteredUpcoming.length}
                </strong>
                {data?.allUpcomingCount && data.allUpcomingCount > (data?.upcomingMatches.length ?? 0)
                  ? ` / ${data.allUpcomingCount}`
                  : ""}
              </span>
              <span>
                Saved:{" "}
                <strong className="text-[#EAECEF]">
                  {data?.training.settledMatchesCount ?? 0}
                </strong>
              </span>
              {data?.fetchedAt ? (
                <span>Updated {formatClock(data.fetchedAt)}</span>
              ) : null}
            </div>
          </div>
        </section>

        {error ? (
          <div className="rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 px-4 py-3 text-sm text-[#F6465D]">
            {error}
          </div>
        ) : null}

        {loading && !data ? (
          <div className="rounded-xl border border-[#2B3139] bg-[#161A1E] px-4 py-12 text-center font-mono text-xs text-[#848E9C]">
            Loading live V-Football rounds and market prices...
          </div>
        ) : (
          <SimplePicksView
            upcomingMatches={filteredUpcoming}
            patterns={data?.preMatchPatterns ?? []}
            totalMatches={data?.training.settledMatchesCount ?? 0}
            getMatchUrl={(m) => m.matchdayUrl || "https://www.bangbet.com/ng/virtual"}
            roundPrefix="#"
            nowMs={nowMs}
          />
        )}

        {/* Expandable Details */}
        <section className="rounded-lg border border-[#2B3139] bg-[#181A20]">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-left transition-colors hover:bg-[#1E2329]"
          >
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-[#EAECEF]">
              All Matches, Leagues & Saved History
            </span>
            {showAdvanced ? (
              <ChevronUp className="size-4 text-[#848E9C]" />
            ) : (
              <ChevronDown className="size-4 text-[#848E9C]" />
            )}
          </button>

          {showAdvanced ? (
            <div className="space-y-4 border-t border-[#2B3139] p-4">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    {
                      id: "upcoming",
                      label: `All Matches (${filteredUpcoming.length})`,
                      icon: Clock,
                    },
                    {
                      id: "leagues",
                      label: `Leagues (${data?.leagues.length ?? 0})`,
                      icon: Database,
                    },
                    {
                      id: "history",
                      label: `History (${data?.settledMatches.length ?? 0})`,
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

              {advTab === "upcoming" ? (
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredUpcoming.map((m) => (
                    <a
                      key={m.id}
                      href={m.matchdayUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded border border-[#2B3139] bg-[#0B0E11] p-3 transition-colors hover:border-[#F0B90B]/60"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                        <span className="truncate text-[#F0B90B]">
                          {m.leagueName}
                        </span>
                        <span className="shrink-0 font-bold text-[#EAECEF]">
                          {formatCountdown(m.matchStartIso, nowMs)}
                        </span>
                      </div>
                      <div className="mt-1.5 truncate text-xs font-semibold text-[#EAECEF]">
                        {m.homeTeam} vs {m.awayTeam}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-[#848E9C]">
                        <span>
                          {m.odds1X2
                            ? `1: ${m.odds1X2.home.toFixed(2)}  X: ${m.odds1X2.draw.toFixed(2)}  2: ${m.odds1X2.away.toFixed(2)}`
                            : "Open prices"}
                        </span>
                        <span>{formatClock(m.matchStartIso)}</span>
                      </div>
                    </a>
                  ))}
                </div>
              ) : null}

              {advTab === "leagues" ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead className="border-b border-[#2B3139] text-[#848E9C]">
                      <tr>
                        <th className="py-2 pr-3">League</th>
                        <th className="py-2 pr-3">Open</th>
                        <th className="py-2 pr-3">Saved</th>
                        <th className="py-2 pr-3">Avg Goals</th>
                        <th className="py-2 pr-3">O2.5 %</th>
                        <th className="py-2 pr-3">GG %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2B3139]/60">
                      {(data?.leagues ?? []).map((lg) => (
                        <tr key={lg.leagueId}>
                          <td className="py-2 pr-3 font-semibold text-[#EAECEF]">
                            {lg.leagueName}
                          </td>
                          <td className="py-2 pr-3">{lg.upcomingCount}</td>
                          <td className="py-2 pr-3">{lg.settledCount}</td>
                          <td className="py-2 pr-3">
                            {lg.settledCount > 0 ? lg.avgGoals.toFixed(2) : "—"}
                          </td>
                          <td className="py-2 pr-3">
                            {lg.settledCount > 0 ? `${lg.over25Pct.toFixed(1)}%` : "—"}
                          </td>
                          <td className="py-2 pr-3">
                            {lg.settledCount > 0 ? `${lg.bttsPct.toFixed(1)}%` : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {advTab === "history" ? (
                (data?.settledMatches.length ?? 0) === 0 ? (
                  <p className="text-xs text-[#848E9C]">
                    Real finished rounds are collected automatically in the
                    background as matches finish. No fake history is added.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {(data?.settledMatches ?? []).map((m) => (
                      <div
                        key={m.eventId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#2B3139] bg-[#0B0E11] px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-[#EAECEF]">
                            {m.homeTeam} vs {m.awayTeam}
                          </span>
                          <span className="ml-2 font-mono text-[10px] text-[#848E9C]">
                            {m.leagueName} · HT {m.htHome}-{m.htAway}
                          </span>
                        </div>
                        <div className="font-mono text-xs font-bold text-[#F0B90B]">
                          FT {m.ftHome}-{m.ftAway}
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
