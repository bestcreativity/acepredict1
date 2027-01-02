import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  History,
  RefreshCw,
} from "lucide-react";
import { TradingHeader } from "@/components/layout/TradingHeader";
import { SimplePicksView, VirtualMatchOddsLines } from "@/components/trading/SimplePicksView";
import { RolloverSection } from "@/components/trading/RolloverSection";
const ResultsHistoryView = lazy(() =>
  import("@/components/trading/ResultsHistoryView").then((m) => ({
    default: m.ResultsHistoryView,
  })),
);
import { fetchBangLabClient, type BangLabResponse } from "@/lib/bang-api";

// Toggle to false to unhide Market, TTT, RNG Brain, and More Markets buttons in Bang Lab.
const BOOKING_ONLY_MODE = true;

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

function formatClockSec(isoOrMs: string | number | undefined): string {
  if (isoOrMs === undefined || isoOrMs === "") return "--:--:--";
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return "--:--:--";
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function parseKoStartMs(roundId: string | undefined, fallbackMs: number): number {
  if (roundId && roundId.startsWith("ko_")) {
    const n = Number(roundId.slice(3));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return fallbackMs;
}

type AdvTab = "upcoming" | "leagues" | "history";

let lastBangLabCache: BangLabResponse | null = null;

export function BangLabWorkspace() {
  const [data, setData] = useState<BangLabResponse | null>(() => lastBangLabCache);
  const [loading, setLoading] = useState(() => !lastBangLabCache);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [headerOpen, setHeaderOpen] = useState(false);
  const [leagueFilter, setLeagueFilter] = useState("ALL");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [advTab, setAdvTab] = useState<AdvTab>("upcoming");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastAutoKoRef = useRef<string | null>(null);

  const loadLab = useCallback(async (forceRefresh = false, silent = false) => {
    if (!silent) {
      if (forceRefresh) setRefreshing(true);
      else if (!lastBangLabCache) setLoading(true);
      setError(null);
    }
    try {
      const res = await fetchBangLabClient(forceRefresh);
      lastBangLabCache = res;
      setData(res);
      if (!silent) setError(null);
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : "Could not load BANG LAB.");
      }
    } finally {
      if (!silent) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadLab(false, Boolean(lastBangLabCache));
    const id = setInterval(() => {
      void loadLab(false, true);
    }, 30_000);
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

  const filteredRounds = useMemo(() => {
    const rounds = data?.upcomingRounds ?? [];
    if (leagueFilter === "ALL") return rounds;
    const validIds = new Set(filteredUpcoming.map((m) => m.roundId));
    return rounds
      .filter((r) => validIds.has(r.id))
      .map((r) => ({
        ...r,
        matchCount: filteredUpcoming.filter((m) => m.roundId === r.id).length,
      }));
  }, [data?.upcomingRounds, filteredUpcoming, leagueFilter]);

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
      void loadLab(false, true);
    }
  }, [nextKickoffIso, nowMs, loadLab]);

  return (
    <div className="min-h-screen bg-[#0B0E11] pb-20 text-[#EAECEF] lg:pb-10">
      <TradingHeader
        activeRoute="bang-lab"
        hideInstallButton={BOOKING_ONLY_MODE}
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
          <button
            type="button"
            onClick={() => setHeaderOpen((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
            aria-expanded={headerOpen}
          >
            <div className="min-w-0 space-y-1.5">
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
            </div>

            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-[#2B3139] bg-[#0B0E11] text-[#848E9C]">
              {headerOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </span>
          </button>

          {headerOpen ? (
            <div className="mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-[#2B3139] pt-3.5">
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
          ) : null}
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
          <>
            <RolloverSection book100Rounds={data?.book100Rounds} providerLabel="bang" />
            <SimplePicksView
            upcomingMatches={filteredUpcoming}
            upcomingRounds={filteredRounds}
            patterns={data?.preMatchPatterns ?? []}
            totalMatches={data?.training.settledMatchesCount ?? 0}
            rngBrain={data?.rngBrain}
            bookCalibration={data?.bookCalibration}
            enableExtraMarkets
            enableBooking
            bangCalibrated
            hideSecondaryButtons={BOOKING_ONLY_MODE}
            isLoading={loading || refreshing}
            onRefresh={() => void loadLab(true)}
            getMatchUrl={(m) => m.matchdayUrl || "https://www.bangbet.com/ng/virtual"}
            roundPrefix="KO "
            nowMs={nowMs}
          />
          </>
        )}

        {/* Expandable Details */}
        {!BOOKING_ONLY_MODE ? (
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
                      <VirtualMatchOddsLines
                        match={m}
                        className="mt-1.5"
                        trailing={
                          <span className="text-[#848E9C]">{formatClock(m.matchStartIso)}</span>
                        }
                      />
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
                  <div className="space-y-3">
                    {(() => {
                      const waveMap = new Map<
                        string,
                        { key: string; startMs: number; leagues: Set<string>; items: NonNullable<typeof data>["settledMatches"] }
                      >();
                      for (const m of data?.settledMatches ?? []) {
                        const ts = m.estimateStartTime || Date.parse(m.capturedAtIso) || 0;
                        const waveMs = parseKoStartMs(m.roundId, ts);
                        const key = m.roundId || `ko_${waveMs}`;
                        const existing = waveMap.get(key);
                        if (existing) {
                          existing.leagues.add(m.leagueName);
                          existing.items.push(m);
                        } else {
                          waveMap.set(key, {
                            key,
                            startMs: waveMs,
                            leagues: new Set([m.leagueName]),
                            items: [m],
                          });
                        }
                      }
                      const waves = [...waveMap.values()].sort((a, b) => b.startMs - a.startMs);
                      return waves.map((wave) => (
                        <div key={wave.key} className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#1E2329]/70 px-2.5 py-1 font-mono text-[10.5px]">
                            <span className="font-bold text-[#F0B90B]">
                              KO {formatClockSec(wave.startMs)}
                            </span>
                            <span className="text-[#848E9C]">
                              {[...wave.leagues].join(" · ")} · {wave.items.length}m
                            </span>
                          </div>
                          {wave.items.map((m) => (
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
                      ));
                    })()}
                  </div>
                )
              ) : null}
            </div>
          ) : null}
          </section>
        ) : null}

        {data ? (
          <>
          <Suspense fallback={null}>
          <ResultsHistoryView
            patterns={data.preMatchPatterns}
            rngBrain={data.rngBrain}
            upcomingMatches={filteredUpcoming}
            book100Rounds={data.book100Rounds}
            book100Scoreboard={data.book100Scoreboard}
            enableExtraMarkets
            bangCalibrated
            hideSecondaryButtons={BOOKING_ONLY_MODE}
            matches={data.settledMatches.map((m) => {
              const ts = m.estimateStartTime || Date.parse(m.capturedAtIso) || 0;
              const waveMs = parseKoStartMs(m.roundId, ts);
              const matchdayKey = m.roundId || `ko_${waveMs}`;
              const koClock = Number.isFinite(waveMs) && waveMs > 0 ? formatClockSec(waveMs) : undefined;
              const kickoffIso =
                Number.isFinite(ts) && ts > 0 ? new Date(ts).toISOString() : m.capturedAtIso;
              return {
                id: m.eventId,
                regionName: m.leagueName,
                leagueName: m.leagueName,
                matchdayKey,
                roundLabel: koClock ? `KO ${koClock}` : undefined,
                timestampIso: kickoffIso,
                homeTeam: m.homeTeam,
                awayTeam: m.awayTeam,
                htHome: m.htHome,
                htAway: m.htAway,
                ftHome: m.ftHome,
                ftAway: m.ftAway,
                htFtCode: m.htFtCode,
                ftResult: m.ftResult,
                isComeback: m.isComeback,
                poissonModel: m.poissonModel,
                preMatchTraits: m.preMatchTraits,
                preOdds1X2: m.preOdds1X2,
                preOddsDc: m.preOddsDc,
                preOddsO15: m.preOddsO15,
                preOddsO25: m.preOddsOu25,
                preOddsO35: m.preOddsO35,
                preOddsBtts: m.preOddsBtts,
                fullOddsBest100: m.fullOddsBest100 ?? null,
                tttPicks: m.tttPicks ?? null,
              };
            })}
          />
        </Suspense>
        <Suspense fallback={null}>
        <ResultsHistoryView section="seasons"
            patterns={data.preMatchPatterns}
            rngBrain={data.rngBrain}
            upcomingMatches={filteredUpcoming}
            book100Rounds={data.book100Rounds}
            book100Scoreboard={data.book100Scoreboard}
            enableExtraMarkets
            bangCalibrated
            hideSecondaryButtons={BOOKING_ONLY_MODE}
            matches={data.settledMatches.map((m) => {
              const ts = m.estimateStartTime || Date.parse(m.capturedAtIso) || 0;
              const waveMs = parseKoStartMs(m.roundId, ts);
              const matchdayKey = m.roundId || `ko_${waveMs}`;
              const koClock = Number.isFinite(waveMs) && waveMs > 0 ? formatClockSec(waveMs) : undefined;
              const kickoffIso =
                Number.isFinite(ts) && ts > 0 ? new Date(ts).toISOString() : m.capturedAtIso;
              return {
                id: m.eventId,
                regionName: m.leagueName,
                leagueName: m.leagueName,
                matchdayKey,
                roundLabel: koClock ? `KO ${koClock}` : undefined,
                timestampIso: kickoffIso,
                homeTeam: m.homeTeam,
                awayTeam: m.awayTeam,
                htHome: m.htHome,
                htAway: m.htAway,
                ftHome: m.ftHome,
                ftAway: m.ftAway,
                htFtCode: m.htFtCode,
                ftResult: m.ftResult,
                isComeback: m.isComeback,
                poissonModel: m.poissonModel,
                preMatchTraits: m.preMatchTraits,
                preOdds1X2: m.preOdds1X2,
                preOddsDc: m.preOddsDc,
                preOddsO15: m.preOddsO15,
                preOddsO25: m.preOddsOu25,
                preOddsO35: m.preOddsO35,
                preOddsBtts: m.preOddsBtts,
                fullOddsBest100: m.fullOddsBest100 ?? null,
                tttPicks: m.tttPicks ?? null,
              };
            })}
          />
          </Suspense>
          </>
        ) : null}
      </main>
    </div>
  );
}
