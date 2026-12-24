import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  ExternalLink,
  History,
  Radio,
  RefreshCw,
} from "lucide-react";
import { TradingHeader } from "@/components/layout/TradingHeader";
import { SimplePicksView } from "@/components/trading/SimplePicksView";
import {
  fetchSpvDeskClient,
  type SpvDeskResponse,
} from "@/lib/spv-api";

function sportyVirtualMatchUrl(regionName: string, eventId: string): string {
  return `https://www.sportybet.com/ng/sport/vFootball/${encodeURIComponent(regionName)}/Virtual/${encodeURIComponent(eventId)}`;
}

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

function formatClock(iso: string | undefined): string {
  if (!iso) return "--:--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

type SpvAdvTab = "live" | "upcoming" | "leagues" | "history";

export function SpvLabWorkspace() {
  const [data, setData] = useState<SpvDeskResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [countryFilter, setCountryFilter] = useState("ALL");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [advTab, setAdvTab] = useState<SpvAdvTab>("live");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastAutoKoRef = useRef<string | null>(null);

  const loadDesk = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetchSpvDeskClient(forceRefresh);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load SPV LAB.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadDesk(false);
    const id = setInterval(() => {
      void loadDesk(false);
    }, 45_000);
    const tick = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => {
      clearInterval(id);
      clearInterval(tick);
    };
  }, [loadDesk]);

  const countries = useMemo(() => {
    const s = new Set<string>();
    for (const m of data?.upcomingMatches ?? []) s.add(m.regionName);
    return ["ALL", ...[...s].sort()];
  }, [data?.upcomingMatches]);

  const filteredUpcoming = useMemo(() => {
    const list = data?.upcomingMatches ?? [];
    if (countryFilter === "ALL") return list;
    return list.filter((m) => m.regionName === countryFilter);
  }, [data?.upcomingMatches, countryFilter]);

  const filteredLive = useMemo(() => {
    const list = data?.liveMatches ?? [];
    if (countryFilter === "ALL") return list;
    return list.filter((m) => m.regionName === countryFilter);
  }, [data?.liveMatches, countryFilter]);

  const nextKickoffIso = useMemo(() => {
    let bestMs = Infinity;
    let bestIso: string | undefined;
    for (const m of filteredUpcoming) {
      const iso = m.matchStartIso || m.roundStartIso;
      if (!iso) continue;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms) && ms > nowMs - 15_000 && ms < bestMs) {
        bestMs = ms;
        bestIso = iso;
      }
    }
    return bestIso;
  }, [filteredUpcoming, nowMs]);

  useEffect(() => {
    if (!nextKickoffIso) return;
    if (getSecondsLeft(nextKickoffIso, nowMs) === 0 && lastAutoKoRef.current !== nextKickoffIso) {
      lastAutoKoRef.current = nextKickoffIso;
      void loadDesk(false);
    }
  }, [nextKickoffIso, nowMs, loadDesk]);

  const nextSecsLeft = getSecondsLeft(nextKickoffIso, nowMs);
  const tr = data?.training;

  return (
    <div className="min-h-screen bg-[#0B0E11] pb-24 text-[#EAECEF] lg:pb-12">
      <TradingHeader
        activeRoute="spv-lab"
        primaryAction={
          <button
            type="button"
            onClick={() => void loadDesk(true)}
            disabled={refreshing}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-1.5 font-mono text-[11px] font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B] disabled:opacity-60"
          >
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        }
      />

      <main className="mx-auto max-w-[1480px] space-y-4 px-3.5 pt-5 sm:px-6">
        {/* Clean SPV LAB Header */}
        <section className="rounded-2xl border border-[#2B3139] bg-[#161A1E] p-4 sm:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-xl font-bold tracking-tight text-[#EAECEF] sm:text-2xl">
                  SPV LAB
                </h1>
                <span className="rounded bg-[#0ECB81]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#0ECB81] tabular-nums">
                  LIVE · {tr?.upcomingCount ?? 0} UPCOMING · {tr?.liveTracking ?? 0} IN-PLAY
                </span>
                <span className="rounded bg-[#F0B90B]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#F0B90B] tabular-nums">
                  {tr?.settledMatches ?? 0} SETTLED CAPTURED
                </span>
                {nextKickoffIso ? (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${
                      nextSecsLeft === 0
                        ? "bg-[#0ECB81]/15 text-[#0ECB81]"
                        : nextSecsLeft <= 45
                          ? "bg-[#F6465D]/15 text-[#F6465D]"
                          : "bg-[#0B0E11] text-[#EAECEF]"
                    }`}
                  >
                    <Clock className="size-3.5 text-[#F0B90B]" />
                    <span>
                      {nextSecsLeft === 0 ? "IN PLAY" : formatCountdown(nextKickoffIso, nowMs)}
                    </span>
                    <span className="hidden text-[10px] font-normal text-[#848E9C] sm:inline">
                      KO {formatClock(nextKickoffIso)}
                    </span>
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-[#848E9C]">
                {tr?.note ||
                  "SportyBet Virtual Football desk trained the same way as Virtual Lab. Records live rounds automatically in the background."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {countries.map((c) => {
                const active = countryFilter === c;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCountryFilter(c)}
                    className={`cursor-pointer rounded-lg border px-2.5 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                      active
                        ? "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
                        : "border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]"
                    }`}
                  >
                    {c === "ALL" ? "All Countries" : c}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Kiron quick links (honest status note) */}
          {data?.kironGames && data.kironGames.length > 0 ? (
            <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-[#2B3139] pt-3">
              <span className="text-[11px] text-[#848E9C]">
                Kiron games (login launcher):
              </span>
              {data.kironGames.map((kg) => (
                <a
                  key={kg.id}
                  href={kg.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-[#2B3139] bg-[#0B0E11] px-2 py-1 text-[11px] text-[#EAECEF] transition-colors hover:border-[#F0B90B] hover:text-[#F0B90B]"
                >
                  <span>{kg.name}</span>
                  <ExternalLink className="size-3" />
                </a>
              ))}
            </div>
          ) : null}
        </section>

        {error ? (
          <div className="rounded-xl border border-[#F6465D]/40 bg-[#F6465D]/10 px-4 py-3 text-sm text-[#F6465D]">
            {error}
          </div>
        ) : null}

        {/* Exact Same Ultra-Simple Default View as Virtual Lab */}
        {loading ? (
          <div className="h-64 animate-pulse rounded-2xl border border-[#2B3139] bg-[#161A1E]" />
        ) : data ? (
          <SimplePicksView
            upcomingMatches={filteredUpcoming}
            patterns={data.preMatchPatterns}
            totalMatches={data.training.settledMatches}
            roundPrefix=""
            nowMs={nowMs}
            getMatchUrl={(m) => sportyVirtualMatchUrl(m.regionName, m.id)}
          />
        ) : null}

        {/* Quiet Toggle for Live Rounds, Full Schedule, Leagues & Captured History */}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowAdvanced((p) => !p)}
            className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-[#2B3139] bg-[#161A1E] px-4 py-3 text-xs font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B]/50"
          >
            <span className="flex items-center gap-2">
              <Database className="size-4 text-[#F0B90B]" />
              More Live Rounds, Leagues &amp; Captured History
            </span>
            {showAdvanced ? <ChevronUp className="size-4 text-[#848E9C]" /> : <ChevronDown className="size-4 text-[#848E9C]" />}
          </button>

          {showAdvanced && data ? (
            <div className="mt-3 space-y-3 rounded-2xl border border-[#2B3139] bg-[#161A1E] p-4">
              <div className="flex flex-wrap gap-1.5">
                {([
                  { id: "live", label: `Live (${filteredLive.length})`, icon: Radio },
                  { id: "upcoming", label: `All Matches (${filteredUpcoming.length})`, icon: Database },
                  { id: "leagues", label: "Leagues", icon: Database },
                  { id: "history", label: `Captured History (${data.settledMatches.length})`, icon: History },
                ] as const).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setAdvTab(t.id)}
                    className={`cursor-pointer rounded-lg border px-3 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                      advTab === t.id
                        ? "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
                        : "border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {advTab === "live" ? (
                filteredLive.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#848E9C]">No in-play matches right now.</p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredLive.map((m) => (
                      <a
                        key={m.eventId}
                        href={sportyVirtualMatchUrl(m.regionName, m.eventId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2.5 transition-colors hover:border-[#F0B90B]/60"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[10px]">
                            <span className="font-mono font-bold text-[#F0B90B]">{m.regionName}</span>
                            <span className="text-[#0ECB81] font-mono font-bold">{m.matchStatus} {m.playedSeconds}</span>
                          </div>
                          <div className="truncate text-xs font-semibold text-[#EAECEF]">
                            {m.homeTeam} vs {m.awayTeam}
                          </div>
                          <div className="font-mono text-[10px] text-[#848E9C]">HT {m.htScore}</div>
                        </div>
                        <span className="font-mono text-base font-bold text-[#EAECEF] tabular-nums">
                          {m.score}
                        </span>
                      </a>
                    ))}
                  </div>
                )
              ) : null}

              {advTab === "upcoming" ? (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredUpcoming.slice(0, 60).map((m) => (
                    <a
                      key={m.id}
                      href={sportyVirtualMatchUrl(m.regionName, m.id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2.5 transition-colors hover:border-[#F0B90B]/60"
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-mono font-bold text-[#F0B90B]">{m.regionName}</span>
                        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                          <span className="text-[#848E9C]">{m.roundName}</span>
                          <span
                            className={`font-bold ${
                              getSecondsLeft(m.matchStartIso || m.roundStartIso, nowMs) === 0
                                ? "text-[#0ECB81]"
                                : getSecondsLeft(m.matchStartIso || m.roundStartIso, nowMs) <= 45
                                  ? "text-[#F6465D]"
                                  : "text-[#EAECEF]"
                            }`}
                          >
                            {getSecondsLeft(m.matchStartIso || m.roundStartIso, nowMs) === 0
                              ? "LIVE"
                              : formatCountdown(m.matchStartIso || m.roundStartIso, nowMs)}
                          </span>
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-xs font-semibold text-[#EAECEF]">
                        {m.homeTeam} vs {m.awayTeam}
                      </div>
                      {m.odds1X2 ? (
                        <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#848E9C] tabular-nums">
                          <span>1: {m.odds1X2.home.toFixed(2)}</span>
                          <span>X: {m.odds1X2.draw.toFixed(2)}</span>
                          <span>2: {m.odds1X2.away.toFixed(2)}</span>
                          {m.poissonModel ? (
                            <span className="text-[#0ECB81]">xG {m.poissonModel.lambdaHome}–{m.poissonModel.lambdaAway}</span>
                          ) : null}
                        </div>
                      ) : null}
                    </a>
                  ))}
                </div>
              ) : null}

              {advTab === "leagues" ? (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                  {data.leagues.map((lg) => (
                    <div key={lg.leagueId} className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
                      <div className="font-mono text-xs font-bold text-[#F0B90B]">{lg.regionName}</div>
                      <div className="mt-1 space-y-0.5 font-mono text-[11px] text-[#848E9C] tabular-nums">
                        <div>Upcoming: <span className="text-[#EAECEF]">{lg.upcomingCount}</span></div>
                        <div>Live: <span className="text-[#0ECB81]">{lg.liveCount}</span></div>
                        <div>Settled: <span className="text-[#EAECEF]">{lg.settledCount}</span></div>
                        {lg.settledCount > 0 ? (
                          <>
                            <div>Avg goals: <span className="text-[#EAECEF]">{lg.avgGoals}</span></div>
                            <div>O2.5: <span className="text-[#EAECEF]">{lg.over25Pct}%</span></div>
                            <div>GG: <span className="text-[#EAECEF]">{lg.bttsPct}%</span></div>
                          </>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              {advTab === "history" ? (
                data.settledMatches.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#848E9C]">
                    First round is currently being tracked in-play. Finished HT/FT scores save automatically here every 90 seconds.
                  </p>
                ) : (
                  <div className="divide-y divide-[#2B3139] rounded-xl border border-[#2B3139] bg-[#0B0E11]">
                    {data.settledMatches.slice(0, 60).map((m) => (
                      <div key={m.eventId} className="flex items-center justify-between px-3 py-2 text-xs">
                        <div className="min-w-0">
                          <span className="mr-2 font-mono text-[10px] font-bold text-[#F0B90B]">{m.regionName}</span>
                          <span className="font-semibold text-[#EAECEF]">{m.homeTeam} vs {m.awayTeam}</span>
                        </div>
                        <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                          <span className="text-[#848E9C]">HT {m.htHome}:{m.htAway}</span>
                          <span className="font-bold text-[#EAECEF]">FT {m.ftHome}:{m.ftAway}</span>
                          <span className={m.isComeback ? "font-bold text-[#F0B90B]" : "text-[#848E9C]"}>
                            {m.htFtCode}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : null}
            </div>
          ) : null}
        </div>
      </main>
    </div>
  );
}
