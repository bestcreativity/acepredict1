import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Database,
  ExternalLink,
  Flame,
  History,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Target,
  Trophy,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { TradingHeader } from "@/components/layout/TradingHeader";
const Over25HtFtLabPanel = lazy(() =>
  import("@/components/trading/Over25HtFtLabPanel").then((m) => ({
    default: m.Over25HtFtLabPanel,
  })),
);
import { SimplePicksView, VirtualMatchOddsLines } from "@/components/trading/SimplePicksView";
import { RolloverSection } from "@/components/trading/RolloverSection";
const ResultsHistoryView = lazy(() =>
  import("@/components/trading/ResultsHistoryView").then((m) => ({
    default: m.ResultsHistoryView,
  })),
);
const PageBookedHistoryPanel = lazy(() =>
  import("@/components/trading/PageBookedHistoryPanel").then((m) => ({
    default: m.PageBookedHistoryPanel,
  })),
);
const PanelFallback = () => (
  <div className="animate-pulse rounded-xl border border-[#2B3139] bg-[#12161C] p-4 text-[12px] text-[#848E9C]">
    Loading…
  </div>
);
import { useBookedHistory } from "@/lib/booked-history-context";
import {
  bookVirtualDeskPicks,
  fetchVirtualDesk,
  fetchVirtualResultsMatchday,
  gradeVirtualTickets,
  htFtCodeToMarketOption,
  resolveClientVirtualSelection,
  scanMoreVirtualRounds,
  VIRTUAL_MARKET_OPTIONS,
  type GradedVirtualTicket,
  type HtFtCode,
  type VirtualBookingLeg,
  type VirtualBookingResponse,
  type VirtualDeskResponse,
  type VirtualMarketOption,
  type VirtualSettledMatch,
  type VirtualUpcomingMatch,
} from "@/lib/virtual-api";

// Toggle to false to unhide Market, TTT, RNG Brain, and More Stats buttons in Pawa Lab.
const BOOKING_ONLY_MODE = true;

type DeskTab = "none" | "upcoming" | "o25-htft" | "comebacks" | "decisions" | "analytics" | "teams" | "results";
type ResultFilter = "ALL" | "COMEBACK" | "LEAD_LOST" | "HIGH_GOALS" | "NIL_NIL";
type FlipFilter = "ALL" | "1/2" | "2/1" | "1/X" | "2/X";

function classifyMatchDecision(m: {
  htResult: "1" | "X" | "2";
  ftResult: "1" | "X" | "2";
  ftHome: number;
  ftAway: number;
}): { label: string; tone: string } {
  const diff = Math.abs(m.ftHome - m.ftAway);
  if (m.htResult === "X" && m.ftResult === "X") {
    return { label: "Stalemate", tone: "text-[#848E9C]" };
  }
  if (m.htResult === "X" && m.ftResult !== "X") {
    return { label: `2H Decider (+${diff})`, tone: "text-[#F0B90B]" };
  }
  if (m.htResult === m.ftResult) {
    return { label: `Wire-to-Wire (+${diff})`, tone: "text-[#0ECB81]" };
  }
  if (m.ftResult === "X") {
    return { label: "Blown Lead", tone: "text-[#F6465D]" };
  }
  return { label: `Comeback Flip (+${diff})`, tone: "font-bold text-[#F0B90B]" };
}

function formatCountdown(targetIso: string | undefined, nowMs: number): string {
  if (!targetIso) return "--:--";
  const diff = Math.max(0, Math.floor((Date.parse(targetIso) - nowMs) / 1000));
  if (!Number.isFinite(diff)) return "--:--";
  const m = Math.floor(diff / 60);
  const s = diff % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function getSecondsLeft(targetIso: string | undefined, nowMs: number): number {
  if (!targetIso) return 0;
  const ms = Date.parse(targetIso) - nowMs;
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.floor(ms / 1000));
}

function formatClock(iso: string | undefined): string {
  if (!iso) return "--:--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatMatchday(name: string | undefined, total?: number): string {
  if (!name) return "/--";
  return total && total > 0 ? `/${name}` : `/${name}`;
}

function codeTone(code: HtFtCode): string {
  if (code === "1/2" || code === "2/1") return "text-[#F0B90B] font-bold";
  if (code === "1/X" || code === "2/X") return "text-[#F6465D] font-semibold";
  if (code === "1/1" || code === "2/2") return "text-[#0ECB81] font-semibold";
  return "text-[#EAECEF]";
}

let lastVirtualDeskCache: VirtualDeskResponse | null = null;

export function VirtualDeskWorkspace() {
  const [data, setData] = useState<VirtualDeskResponse | null>(() => lastVirtualDeskCache);
  const [loading, setLoading] = useState(() => !lastVirtualDeskCache);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<DeskTab>("none");
  const [leagueFilter, setLeagueFilter] = useState<string>("ALL");
  const [matchdayFilter, setMatchdayFilter] = useState<string>("ALL");
  const [query, setQuery] = useState("");
  const [flipFilter, setFlipFilter] = useState<FlipFilter>("ALL");
  const [resultFilter, setResultFilter] = useState<ResultFilter>("ALL");
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [autoSync, setAutoSync] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const dossierRef = useRef<HTMLElement | null>(null);
  const lastRolledRoundRef = useRef<string | null>(null);

  // Best 1-30 Booking Builder state
  const { records: bookedRecords, recordBookedTrade } = useBookedHistory("virtual-desk");
  const [bookMarket, setBookMarket] = useState<VirtualMarketOption>("ALL_MARKETS_POISSON");
  const [ignoreOdds, setIgnoreOdds] = useState<boolean>(true);
  const [bookCount, setBookCount] = useState<number>(999);
  const [stakeNgn, setStakeNgn] = useState<number>(1000);
  const [minOdds, setMinOdds] = useState<number>(1.01);
  const [minProbPct, setMinProbPct] = useState<number>(0);
  const [customPicks, setCustomPicks] = useState<Record<string, VirtualMarketOption>>({});
  const [showFilters, setShowFilters] = useState<boolean>(false);
  const [showAdvancedTools, setShowAdvancedTools] = useState<boolean>(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const isSectionOpen = (key: string) => !collapsedSections[key];
  const toggleSection = (key: string) =>
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  const [selectedHistoryMd, setSelectedHistoryMd] = useState<string>("");
  const [historyMdCache, setHistoryMdCache] = useState<Record<string, VirtualSettledMatch[]>>({});
  const [loadingHistoryMd, setLoadingHistoryMd] = useState<boolean>(false);

  const handleSelectHistoryMatchday = useCallback(
    async (mdKey: string) => {
      setSelectedHistoryMd(mdKey);
      const latestKey = data?.resultsMatchdays?.[0]?.key ?? "";
      if (!mdKey || mdKey === latestKey || historyMdCache[mdKey]) return;
      setLoadingHistoryMd(true);
      try {
        const res = await fetchVirtualResultsMatchday(mdKey);
        setHistoryMdCache((prev) => ({ ...prev, [res.matchdayKey]: res.matches }));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not load matchday results.");
      } finally {
        setLoadingHistoryMd(false);
      }
    },
    [data?.resultsMatchdays, historyMdCache],
  );
  const [booking, setBooking] = useState<boolean>(false);
  const [bookingResult, setBookingResult] = useState<VirtualBookingResponse | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [copiedSlip, setCopiedSlip] = useState<boolean>(false);
  const [grading, setGrading] = useState<boolean>(false);
  const [gradedTickets, setGradedTickets] = useState<GradedVirtualTicket[]>([]);
  const resultCardRef = useRef<HTMLDivElement | null>(null);

  const loadDesk = useCallback(async (force = false, silent = false) => {
    if (!silent) {
      if (force) setRefreshing(true);
      else setLoading(true);
      setError(null);
    }
    try {
      const res = await fetchVirtualDesk(force);
      if (!res || !Array.isArray(res.upcomingMatches)) {
        throw new Error("Received an incomplete virtual sports payload.");
      }
      const upcoming = res.upcomingMatches;
      lastVirtualDeskCache = res;
      setData(res);
      const topMdKey = res.resultsMatchdays?.[0]?.key;
      if (topMdKey && Array.isArray(res.recentResults) && res.recentResults.length > 0) {
        setHistoryMdCache((prev) => ({
          ...prev,
          [topMdKey]: res.recentResults,
        }));
      }
      setError(null);
      const openIds = new Set(upcoming.map((m) => m.id));
      const openRoundIds = new Set(upcoming.map((m) => m.roundId));
      setSelectedMatchId((prev) =>
        prev && openIds.has(prev) ? prev : (upcoming[0]?.id ?? null),
      );
      setMatchdayFilter((prev) =>
        prev !== "ALL" && !openRoundIds.has(prev) ? "ALL" : prev,
      );
      setCustomPicks((prev) => {
        const keys = Object.keys(prev);
        if (keys.length === 0) return prev;
        const kept: Record<string, VirtualMarketOption> = {};
        let dropped = false;
        for (const k of keys) {
          if (openIds.has(k)) kept[k] = prev[k];
          else dropped = true;
        }
        return dropped ? kept : prev;
      });
    } catch (err) {
      if (!silent) {
        setError(
          err instanceof Error ? err.message : "Failed to load virtual sports feed.",
        );
      }
    } finally {
      if (!silent) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const handleLoadMoreRounds = async () => {
    setLoadingMore(true);
    setError(null);
    try {
      const res = await scanMoreVirtualRounds(6);
      if (!res || !Array.isArray(res.upcomingMatches)) {
        throw new Error("Received an incomplete virtual sports payload.");
      }
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to scan extra past rounds.",
      );
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void loadDesk(false, Boolean(lastVirtualDeskCache));
  }, [loadDesk]);

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!autoSync) return;
    const timer = setInterval(() => {
      void loadDesk(false, true);
    }, 30_000);
    return () => clearInterval(timer);
  }, [autoSync, loadDesk]);

  // Automatically sync immediately when the active Matchday kickoff countdown hits 00:00
  useEffect(() => {
    const active = data?.activeRound;
    if (!active || !autoSync) return;
    const kickoffIso = active.matchStartIso || active.endIso;
    const left = getSecondsLeft(kickoffIso, nowMs);
    if (left === 0 && lastRolledRoundRef.current !== active.id) {
      lastRolledRoundRef.current = active.id;
      const t = setTimeout(() => {
        void loadDesk(false, true);
      }, 2_000);
      return () => clearTimeout(t);
    }
  }, [data?.activeRound, nowMs, autoSync, loadDesk]);

  const leagues = useMemo(() => {
    return (data?.leagueStats ?? []).map((l) => ({
      id: l.leagueId,
      name: l.leagueName,
      region: l.regionName,
    }));
  }, [data]);

  const filteredUpcoming = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.upcomingMatches ?? []).filter((m) => {
      if (matchdayFilter !== "ALL" && m.roundId !== matchdayFilter) return false;
      if (leagueFilter !== "ALL" && m.leagueId !== leagueFilter) return false;
      if (q) {
        const hay = `${m.fixture} ${m.leagueName} ${m.regionName} ${m.roundName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, matchdayFilter, leagueFilter, query]);

  const filteredComebacks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.upcomingMatches ?? [])
      .filter((m) => {
        if (matchdayFilter !== "ALL" && m.roundId !== matchdayFilter) return false;
        if (leagueFilter !== "ALL" && m.leagueId !== leagueFilter) return false;
        if (flipFilter !== "ALL") {
          const matchPrice = m.htFt.find((h) => h.code === flipFilter);
          if (!matchPrice) return false;
        }
        if (q) {
          const hay = `${m.fixture} ${m.leagueName} ${m.regionName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (flipFilter !== "ALL") {
          const pa = a.htFt.find((h) => h.code === flipFilter)?.blendedProbPct ?? 0;
          const pb = b.htFt.find((h) => h.code === flipFilter)?.blendedProbPct ?? 0;
          return pb - pa;
        }
        return b.comebackScore - a.comebackScore;
      });
  }, [data, matchdayFilter, leagueFilter, flipFilter, query]);

  const filteredTeams = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.teamStats ?? []).filter((t) => {
      if (leagueFilter !== "ALL" && t.leagueId !== leagueFilter) return false;
      if (q) {
        const hay = `${t.team} ${t.leagueName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, leagueFilter, query]);

  const filteredResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.recentResults ?? []).filter((m) => {
      if (leagueFilter !== "ALL" && m.leagueId !== leagueFilter) return false;
      if (resultFilter === "COMEBACK" && !m.isComeback) return false;
      if (resultFilter === "LEAD_LOST" && !m.isLeadLost) return false;
      if (resultFilter === "HIGH_GOALS" && m.ftHome + m.ftAway < 4) return false;
      if (resultFilter === "NIL_NIL" && (m.ftHome !== 0 || m.ftAway !== 0)) return false;
      if (q) {
        const hay = `${m.homeTeam} ${m.awayTeam} ${m.regionName} ${m.leagueName} ${m.htFtCode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, leagueFilter, resultFilter, query]);

  const selectedMatch: VirtualUpcomingMatch | null = useMemo(() => {
    const pool = activeTab === "comebacks" ? filteredComebacks : filteredUpcoming;
    if (pool.length === 0) return null;
    return pool.find((m) => m.id === selectedMatchId) ?? pool[0];
  }, [activeTab, filteredUpcoming, filteredComebacks, selectedMatchId]);

  const handleCopySummary = async (match: VirtualUpcomingMatch) => {
    const cb = match.topComeback ? `${match.topComeback.code} @${match.topComeback.odds.toFixed(2)}` : "";
    const top = match.topHtFt ? `${match.topHtFt.code} @${match.topHtFt.odds.toFixed(2)}` : "";
    const country = match.regionName || match.leagueName;
    const text = `B Virtual [${country} · MD ${match.roundName}] ${match.fixture} | Top HT/FT: ${top} | Comeback: ${cb}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(match.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const selectAndInspect = (match: VirtualUpcomingMatch) => {
    setSelectedMatchId(match.id);
    if (window.innerWidth < 1024) {
      setTimeout(() => {
        dossierRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    }
  };

  const customPickCount = Object.keys(customPicks).length;

  const previewLegs: VirtualBookingLeg[] = useMemo(() => {
    const matches = data?.upcomingMatches ?? [];
    if (matches.length === 0) return [];
    const qLower = query.trim().toLowerCase();
    if (customPickCount > 0) {
      const byId = new Map(matches.map((m) => [m.id, m]));
      const list: VirtualBookingLeg[] = [];
      for (const [eid, mk] of Object.entries(customPicks)) {
        if (list.length >= 30) break;
        const m = byId.get(eid);
        if (!m) continue;
        const leg = resolveClientVirtualSelection(m, mk, { ignoreOdds });
        if (leg) list.push(leg);
      }
      return list;
    }
    const filters = { minOdds: ignoreOdds ? 0 : minOdds, minProbPct, ignoreOdds };
    const resolved = matches
      .filter((m) => {
        if (matchdayFilter !== "ALL" && m.roundId !== matchdayFilter) return false;
        if (leagueFilter !== "ALL" && m.leagueId !== leagueFilter) return false;
        if (qLower) {
          const hay = `${m.fixture} ${m.regionName} ${m.leagueName}`.toLowerCase();
          if (!hay.includes(qLower)) return false;
        }
        return true;
      })
      .map((m) => resolveClientVirtualSelection(m, bookMarket, filters))
      .filter((x): x is VirtualBookingLeg => Boolean(x))
      .sort((a, b) => b.rankScore - a.rankScore);
    return bookCount >= 999 ? resolved : resolved.slice(0, bookCount);
  }, [data, matchdayFilter, leagueFilter, query, bookMarket, bookCount, minOdds, minProbPct, ignoreOdds, customPicks, customPickCount]);

  const previewCombinedOdds = useMemo(() => {
    if (previewLegs.length === 0) return 0;
    const raw = previewLegs.reduce((acc, l) => acc * l.odds, 1);
    return Math.min(999_999, raw);
  }, [previewLegs]);

  const previewAvgProb = useMemo(() => {
    if (previewLegs.length === 0) return 0;
    return previewLegs.reduce((acc, l) => acc + l.probPct, 0) / previewLegs.length;
  }, [previewLegs]);

  const previewSlipHitPct = useMemo(() => {
    if (previewLegs.length === 0) return 0;
    return previewLegs.reduce((acc, l) => acc * Math.max(0.001, Math.min(0.99, l.probPct / 100)), 1) * 100;
  }, [previewLegs]);

  const previewEstPayout = Math.round(previewCombinedOdds * Math.max(100, stakeNgn || 1000));

  const toggleCustomPick = (eventId: string, marketKey: VirtualMarketOption) => {
    setCustomPicks((prev) => {
      if (prev[eventId] === marketKey) {
        const next = { ...prev };
        delete next[eventId];
        return next;
      }
      if (!prev[eventId] && Object.keys(prev).length >= 30) {
        toast.error("Maximum 30 legs allowed per virtual slip.");
        return prev;
      }
      return { ...prev, [eventId]: marketKey };
    });
  };

  const handleBookVirtual = async (override?: {
    customSelections?: Array<{ eventId: string; marketKey: VirtualMarketOption }>;
    sourceLabel?: string;
    marketKey?: VirtualMarketOption;
    count?: number;
  }) => {
    setBooking(true);
    setBookingError(null);
    try {
      const hasCustom = override?.customSelections
        ? override.customSelections.length > 0
        : customPickCount > 0;
      const customSelections =
        override?.customSelections ??
        (hasCustom
          ? Object.entries(customPicks).map(([eventId, marketKey]) => ({
              eventId,
              marketKey,
            }))
          : undefined);
      const applyFilter = !hasCustom && !override;
      const targetCount = Math.min(30, Math.max(1, hasCustom ? customSelections?.length ?? 1 : bookCount >= 999 ? previewLegs.length : bookCount));
      const scopedIds =
        applyFilter && (matchdayFilter !== "ALL" || bookCount >= 999) && previewLegs.length > 0
          ? previewLegs.slice(0, targetCount).map((l) => l.eventId)
          : undefined;
      const res = await bookVirtualDeskPicks({
        marketKey: override?.marketKey ?? bookMarket,
        count: override?.count ?? targetCount,
        stakeNgn: Math.max(100, Number(stakeNgn) || 1000),
        minOdds: applyFilter && !ignoreOdds ? minOdds : 1.01,
        minProbPct: applyFilter ? minProbPct : 0,
        ignoreOdds: override ? false : ignoreOdds,
        leagueId: hasCustom || override ? undefined : leagueFilter,
        eventIds: scopedIds,
        customSelections,
        sourceLabel: override?.sourceLabel,
      });
      setBookingResult(res);
      if (res.historyRecord) {
        void recordBookedTrade(res.historyRecord, { alreadySavedOnServer: true });
      }
      if (res.status === "booked" && res.shareCode) {
        toast.success(`Live B code ready: ${res.shareCode}`);
      } else {
        toast.success(`Saved ${res.legsCount}-leg virtual slip with direct match links`);
      }
      setTimeout(() => {
        resultCardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 60);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to prepare virtual slip.";
      setBookingError(msg);
      toast.error(msg);
    } finally {
      setBooking(false);
    }
  };

  const handleCopySlipText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSlip(true);
      toast.success("Slip copied to clipboard");
      setTimeout(() => setCopiedSlip(false), 1800);
    } catch {
      toast.error("Could not access clipboard");
    }
  };

  const buildPreviewCopyText = () => {
    if (ignoreOdds) {
      const lines = previewLegs.map(
        (leg, idx) =>
          `${idx + 1}. [${leg.regionName || leg.leagueName}] MD ${leg.roundName} · ${leg.fixture} — ${leg.outcomeLabel} | RNG ${leg.probPct.toFixed(1)}%${leg.xgHome != null && leg.xgAway != null ? ` | xG ${leg.xgHome.toFixed(2)}–${leg.xgAway.toFixed(2)}` : ""}${leg.topScore ? ` | Top ${leg.topScore}` : ""}`,
      );
      return [
        `Pawa Lab — RNG Study Predictions (${previewLegs.length} Games · Odds Ignored)`,
        `Avg RNG ${previewAvgProb.toFixed(1)}% | Model: Club Attack/Defense Ratings + Home Edge + 1H/2H Split`,
        "",
        ...lines,
      ].join("\n");
    }
    const lines = previewLegs.map(
      (leg, idx) =>
        `${idx + 1}. [${leg.regionName || leg.leagueName}] MD ${leg.roundName} · ${leg.fixture} — ${leg.outcomeLabel} @${leg.odds.toFixed(2)} (${leg.probPct.toFixed(1)}%)`,
    );
    return [
      `Pawa Lab — Best ${previewLegs.length} Picks`,
      `Combined @${previewCombinedOdds.toFixed(2)} | Avg Leg ${previewAvgProb.toFixed(1)}% | Est. Return ₦${previewEstPayout.toLocaleString()}`,
      "",
      ...lines,
    ].join("\n");
  };

  const activeFilterCount =
    (!ignoreOdds && minOdds > 1.01 ? 1 : 0) +
    (minProbPct > 0 ? 1 : 0) +
    (leagueFilter !== "ALL" ? 1 : 0) +
    (matchdayFilter !== "ALL" ? 1 : 0) +
    (query.trim() ? 1 : 0);

  const resetAllFilters = () => {
    setMinOdds(1.01);
    setMinProbPct(0);
    setLeagueFilter("ALL");
    setMatchdayFilter("ALL");
    setQuery("");
    setCustomPicks({});
  };

  const handleGradeSavedSlips = async () => {
    setGrading(true);
    try {
      const res = await gradeVirtualTickets(bookedRecords);
      const graded = Array.isArray(res?.graded) ? res.graded : [];
      setGradedTickets(graded);
      const won = graded.filter((g) => g.status === "won").length;
      const lost = graded.filter((g) => g.status === "lost").length;
      const pending = graded.filter((g) => g.status === "pending").length;
      toast.success(`Graded ${graded.length} slip(s): ${won} won · ${lost} lost · ${pending} pending`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to grade settled slips.");
    } finally {
      setGrading(false);
    }
  };

  const groupedMarkets = useMemo(() => {
    const groups = new Map<string, typeof VIRTUAL_MARKET_OPTIONS>();
    for (const opt of VIRTUAL_MARKET_OPTIONS) {
      const arr = groups.get(opt.group) ?? [];
      arr.push(opt);
      groups.set(opt.group, arr);
    }
    return Array.from(groups.entries());
  }, []);

  const summary = data?.historySummary;

  return (
    <div className="min-h-screen bg-[#0B0E11] pb-24 text-[#EAECEF] lg:pb-12">
      <TradingHeader
        activeRoute="virtual-desk"
        hideInstallButton={BOOKING_ONLY_MODE}
        primaryAction={
          <button
            type="button"
            onClick={() => void loadDesk(true)}
            disabled={loading || refreshing}
            className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-1.5 text-xs font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B] hover:text-[#F0B90B] disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span>{refreshing ? "Scanning..." : "Scan Virtuals"}</span>
          </button>
        }
      />

      <main className="mx-auto max-w-[1160px] space-y-4 px-3.5 py-4 sm:px-6">
        {/* Compact Top Strip: Live Matchday Countdown + Filters Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#2B3139] bg-[#161A1E] px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-sm font-bold tracking-tight text-[#EAECEF]">
              Pawa Lab
            </h1>
            {data?.activeRound ? (
              <>
                <span className="h-4 w-px bg-[#2B3139]" />
                <span className="font-mono text-xs font-bold tabular-nums text-[#F0B90B]">
                  {formatMatchday(data.activeRound.name, data.activeRound.seasonTotalRounds)}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 font-mono text-xs font-bold tabular-nums ${
                    getSecondsLeft(data.activeRound.matchStartIso || data.activeRound.endIso, nowMs) === 0
                      ? "text-[#0ECB81]"
                      : getSecondsLeft(data.activeRound.matchStartIso || data.activeRound.endIso, nowMs) <= 45
                        ? "text-[#F6465D]"
                        : "text-[#EAECEF]"
                  }`}
                >
                  <Clock className="size-3.5 text-[#F0B90B]" />
                  <span>
                    {getSecondsLeft(data.activeRound.matchStartIso || data.activeRound.endIso, nowMs) === 0
                      ? "IN PLAY"
                      : formatCountdown(data.activeRound.matchStartIso || data.activeRound.endIso, nowMs)}
                  </span>
                </span>
                <span className="hidden font-mono text-[11px] tabular-nums text-[#848E9C] sm:inline">
                  KO {formatClock(data.activeRound.matchStartIso || data.activeRound.endIso)}
                </span>
              </>
            ) : (
              <span className="text-xs text-[#848E9C]">Loading live round...</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {showAdvancedTools ? (
              <button
                type="button"
                onClick={() => setShowFilters((prev) => !prev)}
                className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  showFilters || activeFilterCount > 0
                    ? "border-[#F0B90B]/60 bg-[#F0B90B]/10 text-[#F0B90B]"
                    : "border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]"
                }`}
              >
                <SlidersHorizontal className="size-3.5" />
                <span>{activeFilterCount > 0 ? `Filters (${activeFilterCount})` : "Filters"}</span>
              </button>
            ) : null}

            <a
              href={
                data?.activeRound?.matchdayUrl ||
                "https://www.betpawa.ng/virtual-sports?virtualTab=upcoming"
              }
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-1.5 text-xs font-semibold text-[#EAECEF] hover:border-[#F0B90B] hover:text-[#F0B90B]"
            >
              <span>{data?.activeRound ? `Open MD ${data.activeRound.name}` : "Open B"}</span>
              <ExternalLink className="size-3.5" />
            </a>
          </div>
        </div>

        {error ? (
          <div className="rounded-xl border border-[#F6465D]/40 bg-[#F6465D]/10 px-4 py-3 text-xs text-[#F6465D]">
            {error}
          </div>
        ) : null}

        <RolloverSection book100Rounds={data?.book100Rounds} providerLabel="pawa" />

        {/* SIMPLE DEFAULT VIEW (ALL HEAVY STATS & AUTOBOOK RUN QUIETLY IN THE BACKEND) */}
        <SimplePicksView
          upcomingMatches={data?.upcomingMatches ?? []}
          upcomingRounds={data?.upcomingRounds ?? []}
          patterns={data?.preMatchPatterns ?? []}
          totalMatches={data?.historySummary.totalMatches ?? 0}
          rngBrain={data?.rngBrain}
          bookCalibration={data?.bookCalibration}
          enableBooking
          bookingProvider="pawa"
          hideSecondaryButtons={BOOKING_ONLY_MODE}
          isLoading={loading || refreshing}
          onRefresh={() => void loadDesk(true)}
          onVirtualBooked={(rec) => void recordBookedTrade(rec, { alreadySavedOnServer: true })}
          onVirtualBook100Saved={() => void loadDesk(false, true)}
          getMatchUrl={(m) =>
            m.matchdayUrl || "https://www.betpawa.ng/virtual-sports?virtualTab=upcoming"
          }
          nowMs={nowMs}
          onSelectMatch={(matchId) => {
            setSelectedMatchId(matchId);
            setShowAdvancedTools(true);
            setActiveTab("upcoming");
          }}
        />

        {/* RESULTS HISTORY (EXACT MIRROR OF Trading Card WITH PAST 100 MATCHDAYS) */}
        <Suspense fallback={<PanelFallback />}>
        <ResultsHistoryView
          patterns={data?.preMatchPatterns ?? []}
          rngBrain={data?.rngBrain}
          upcomingMatches={data?.upcomingMatches ?? []}
          book100Rounds={data?.book100Rounds}
          book100Scoreboard={data?.book100Scoreboard}
          hideSecondaryButtons={BOOKING_ONLY_MODE}
          matchdayCatalog={data?.resultsMatchdays}
          lastSeasonMatchdays={data?.lastSeasonMatchdays}
          activeMatchdayOverride={
            selectedHistoryMd && (data?.resultsMatchdays ?? []).some((d) => d.key === selectedHistoryMd)
              ? selectedHistoryMd
              : data?.resultsMatchdays?.[0]?.key
          }
          onSelectMatchday={(key) => void handleSelectHistoryMatchday(key)}
          loadingMatchday={loadingHistoryMd}
          matches={(() => {
            const latestKey = data?.resultsMatchdays?.[0]?.key ?? "";
            const activeKey =
              selectedHistoryMd && (data?.resultsMatchdays ?? []).some((d) => d.key === selectedHistoryMd)
                ? selectedHistoryMd
                : latestKey;
            const source =
              activeKey && activeKey !== latestKey && historyMdCache[activeKey]
                ? historyMdCache[activeKey]
                : (data?.recentResults ?? []);
            return source.map((m) => ({
              id: m.id,
              regionName: m.regionName || m.leagueName,
              leagueName: m.leagueName,
              matchdayKey: m.roundName ? `${m.seasonId}:${m.roundName}` : undefined,
              roundLabel: m.roundName ? `MD ${m.roundName}` : undefined,
              timestampIso: m.startTimeIso,
              homeTeam: m.homeTeam,
              awayTeam: m.awayTeam,
              htHome: m.htHome,
              htAway: m.htAway,
              shHome: m.shHome,
              shAway: m.shAway,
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
              preOddsO25: m.preOddsO25,
              preOddsO35: m.preOddsO35,
              preOddsBtts: m.preOddsBtts,
              fullOddsBest100: m.fullOddsBest100 ?? null,
              tttPicks: m.tttPicks ?? null,
            }));
          })()}
        />
        </Suspense>
        <Suspense fallback={null}>
        <ResultsHistoryView section="seasons"
          patterns={data?.preMatchPatterns ?? []}
          rngBrain={data?.rngBrain}
          upcomingMatches={data?.upcomingMatches ?? []}
          book100Rounds={data?.book100Rounds}
          book100Scoreboard={data?.book100Scoreboard}
          hideSecondaryButtons={BOOKING_ONLY_MODE}
          matchdayCatalog={data?.resultsMatchdays}
          lastSeasonMatchdays={data?.lastSeasonMatchdays}
          activeMatchdayOverride={
            selectedHistoryMd && (data?.resultsMatchdays ?? []).some((d) => d.key === selectedHistoryMd)
              ? selectedHistoryMd
              : data?.resultsMatchdays?.[0]?.key
          }
          onSelectMatchday={(key) => void handleSelectHistoryMatchday(key)}
          loadingMatchday={loadingHistoryMd}
          matches={(() => {
            const latestKey = data?.resultsMatchdays?.[0]?.key ?? "";
            const activeKey =
              selectedHistoryMd && (data?.resultsMatchdays ?? []).some((d) => d.key === selectedHistoryMd)
                ? selectedHistoryMd
                : latestKey;
            const source =
              activeKey && activeKey !== latestKey && historyMdCache[activeKey]
                ? historyMdCache[activeKey]
                : (data?.recentResults ?? []);
            return source.map((m) => ({
              id: m.id,
              regionName: m.regionName || m.leagueName,
              leagueName: m.leagueName,
              matchdayKey: m.roundName ? `${m.seasonId}:${m.roundName}` : undefined,
              roundLabel: m.roundName ? `MD ${m.roundName}` : undefined,
              timestampIso: m.startTimeIso,
              homeTeam: m.homeTeam,
              awayTeam: m.awayTeam,
              htHome: m.htHome,
              htAway: m.htAway,
              shHome: m.shHome,
              shAway: m.shAway,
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
              preOddsO25: m.preOddsO25,
              preOddsO35: m.preOddsO35,
              preOddsBtts: m.preOddsBtts,
              fullOddsBest100: m.fullOddsBest100 ?? null,
              tttPicks: m.tttPicks ?? null,
            }));
          })()}
        />
        </Suspense>

        {/* ONE QUIET TOGGLE FOR FULL LABS, TOOLS & HISTORY */}
        {!BOOKING_ONLY_MODE ? (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => setShowAdvancedTools((prev) => !prev)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#161A1E] px-4 py-2 text-xs font-semibold text-[#848E9C] transition-colors hover:border-[#F0B90B]/50 hover:text-[#EAECEF]"
          >
            {showAdvancedTools ? (
              <>
                <ChevronUp className="size-3.5" />
                <span>Hide Extra Stats &amp; Tools</span>
              </>
            ) : (
              <>
                <ChevronDown className="size-3.5" />
                <span>More Stats, Labs &amp; History</span>
              </>
            )}
          </button>
        </div>
        ) : null}

        {!BOOKING_ONLY_MODE && showAdvancedTools ? (
          <>
        {/* PRIMARY CARD: PURE RNG STUDY PREDICTIONS */}
        <section className="space-y-3.5 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 sm:p-5">
          {/* Card Header + Quick Count Buttons */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={() => toggleSection("rng-study")}
              aria-expanded={isSectionOpen("rng-study")}
              className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2.5 text-left"
            >
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h2 className="text-base font-bold text-[#EAECEF]">
                  {customPickCount > 0
                    ? `Custom Slip (${customPickCount})`
                    : bookCount >= 999
                      ? `All ${previewLegs.length} Games · RNG Study`
                      : `Top ${bookCount} · ${ignoreOdds ? "RNG Study" : "Market Picks"}`}
                </h2>
                {isSectionOpen("rng-study") ? (
                  <span className="text-xs text-[#848E9C]">
                    {ignoreOdds
                      ? "Predicted purely from settled club attack/defense ratings, home edge & 1H/2H split — odds ignored"
                      : bookMarket === "ALL_MARKETS_BIG_ODDS"
                        ? "Big-odds picks (@2.20–@10.00) ranked by hit-rate + value edge"
                        : bookMarket === "ALL_MARKETS_MID_VALUE"
                          ? "Mid-range picks (@1.50–@2.19) balancing hit-rate and odds"
                          : bookMarket === "ALL_MARKETS_BEST_EDGE"
                            ? "All odds tiers ranked where model % exceeds implied odds"
                            : "Highest observed hit-rate across open games"}
                  </span>
                ) : null}
              </div>
              <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-[#2B3139] bg-[#0B0E11] text-[#848E9C]">
                {isSectionOpen("rng-study") ? (
                  <ChevronUp className="size-4" />
                ) : (
                  <ChevronDown className="size-4" />
                )}
              </span>
            </button>

            {isSectionOpen("rng-study") ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {customPickCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setCustomPicks({})}
                    className="cursor-pointer rounded-lg border border-[#F6465D]/50 bg-[#0B0E11] px-2.5 py-1 text-[11px] font-semibold text-[#F6465D] hover:bg-[#F6465D]/10"
                  >
                    Clear Custom
                  </button>
                ) : (
                  <>
                    <span className="mr-0.5 hidden text-[11px] text-[#848E9C] sm:inline">Show:</span>
                    {[
                      { value: 5, label: "5" },
                      { value: 10, label: "10" },
                      { value: 20, label: "20" },
                      { value: 30, label: "30" },
                      { value: 999, label: "All" },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setBookCount(opt.value)}
                        className={`cursor-pointer rounded-md px-2.5 py-1 font-mono text-xs font-bold tabular-nums transition-colors ${
                          bookCount === opt.value
                            ? "bg-[#F0B90B] text-[#0B0E11]"
                            : "border border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:border-[#F0B90B]/60 hover:text-[#EAECEF]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </>
                )}
              </div>
            ) : null}
          </div>

          {isSectionOpen("rng-study") ? (
            <>

          {/* Mode Switcher + Ignore Odds Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(ignoreOdds
                ? ([
                    { key: "ALL_MARKETS_POISSON", label: "Best Call" },
                    { key: "RNG_1X2_BEST", label: "1X2" },
                    { key: "DC_BEST", label: "Double Chance" },
                    { key: "RNG_OU25_BEST", label: "O/U 2.5" },
                    { key: "RNG_BTTS_BEST", label: "GG / NG" },
                    { key: "RNG_OU15_BEST", label: "O/U 1.5" },
                    { key: "RNG_HTFT_BEST", label: "HT/FT" },
                  ] as Array<{ key: VirtualMarketOption; label: string }>)
                : ([
                    { key: "ALL_MARKETS_POISSON", label: "RNG Poisson" },
                    { key: "ALL_MARKETS_HIGH_HIT", label: "Safe · Low Odds" },
                    { key: "ALL_MARKETS_MID_VALUE", label: "Mid · @1.50–2.19" },
                    { key: "ALL_MARKETS_BIG_ODDS", label: "Big Odds · @2.20+" },
                    { key: "ALL_MARKETS_BEST_EDGE", label: "Best Edge" },
                  ] as Array<{ key: VirtualMarketOption; label: string }>)
              ).map((mode) => {
                const active = customPickCount === 0 && bookMarket === mode.key;
                return (
                  <button
                    key={mode.key}
                    type="button"
                    onClick={() => {
                      setCustomPicks({});
                      setBookMarket(mode.key);
                      setMinOdds(1.01);
                      setMinProbPct(0);
                    }}
                    className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? "border-[#F0B90B] bg-[#F0B90B]/15 text-[#F0B90B]"
                        : "border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:border-[#F0B90B]/50 hover:text-[#EAECEF]"
                    }`}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                setIgnoreOdds((prev) => {
                  const next = !prev;
                  if (next) {
                    setMinOdds(1.01);
                    if (
                      bookMarket === "ALL_MARKETS_MID_VALUE" ||
                      bookMarket === "ALL_MARKETS_BIG_ODDS" ||
                      bookMarket === "ALL_MARKETS_HIGH_HIT" ||
                      bookMarket === "ALL_MARKETS_BEST_EDGE" ||
                      bookMarket === "ALL_MARKETS_SAFE_VALUE" ||
                      bookMarket === "ALL_MARKETS_CORE_FT"
                    ) {
                      setBookMarket("ALL_MARKETS_POISSON");
                    }
                  }
                  return next;
                });
              }}
              className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                ignoreOdds
                  ? "border-[#0ECB81]/50 bg-[#0ECB81]/10 text-[#0ECB81]"
                  : "border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:border-[#F0B90B]/50 hover:text-[#EAECEF]"
              }`}
            >
              <span>{ignoreOdds ? "Odds: Ignored" : "Show Odds: ON"}</span>
            </button>
          </div>

          {/* Live Odds Reality Strip (shown only when Show Odds is ON) */}
          {!ignoreOdds && (data?.decisionAnalysis?.oddsReality?.buckets ?? []).some((b) => b.picks > 0) ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[#2B3139]/80 bg-[#0B0E11]/70 px-3 py-2 font-mono text-[10.5px] tabular-nums">
              <span className="font-sans font-semibold text-[#848E9C]">Actual Win %:</span>
              {data!.decisionAnalysis!.oddsReality.buckets
                .filter((b) => b.picks > 0)
                .map((b) => (
                  <span key={b.key} className="inline-flex items-center gap-1 whitespace-nowrap">
                    <span className="text-[#848E9C]">{b.label}</span>
                    <strong className={b.deltaPct >= 0 ? "text-[#0ECB81]" : "text-[#EAECEF]"}>
                      {b.actualWinPct.toFixed(0)}%
                    </strong>
                    <span className="text-[#848E9C]/80">({b.wins}/{b.picks})</span>
                  </span>
                ))}
            </div>
          ) : null}

          {/* Single Clean Control Row */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12 sm:items-end">
            <div className={ignoreOdds ? "sm:col-span-6" : "sm:col-span-5"}>
              <label className="mb-1 block text-[11px] font-medium text-[#848E9C]">
                Prediction Market
              </label>
              <select
                value={bookMarket}
                onChange={(e) => {
                  const next = e.target.value as VirtualMarketOption;
                  setBookMarket(next);
                  setMinOdds(1.01);
                  setMinProbPct(0);
                }}
                aria-label="Select virtual market"
                className="h-10 w-full rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 text-xs font-semibold text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
              >
                {groupedMarkets.map(([group, opts]) => (
                  <optgroup key={group} label={group}>
                    {opts.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div className={ignoreOdds ? "sm:col-span-3" : "grid grid-cols-2 gap-2.5 sm:col-span-4"}>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#848E9C]">
                  Games Shown
                </label>
                <select
                  value={bookCount}
                  onChange={(e) => setBookCount(Number(e.target.value) || 999)}
                  disabled={customPickCount > 0}
                  aria-label="Select pick count"
                  className="h-10 w-full rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 font-mono text-xs font-bold tabular-nums text-[#F0B90B] focus:border-[#F0B90B] focus:outline-none disabled:opacity-50"
                >
                  <option value={999}>All Open Games</option>
                  {Array.from({ length: 30 }, (_, idx) => idx + 1).map((n) => (
                    <option key={n} value={n}>
                      Top {n}
                    </option>
                  ))}
                </select>
              </div>
              {!ignoreOdds ? (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#848E9C]">
                    Stake (₦)
                  </label>
                  <input
                    type="number"
                    min={100}
                    step={100}
                    value={stakeNgn}
                    onChange={(e) => setStakeNgn(Math.max(0, Number(e.target.value) || 0))}
                    aria-label="Stake amount in Naira"
                    className="h-10 w-full rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 font-mono text-xs font-bold tabular-nums text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                  />
                </div>
              ) : null}
            </div>

            <div className="sm:col-span-3">
              <button
                type="button"
                onClick={() => void handleBookVirtual()}
                disabled={booking || loading || previewLegs.length === 0}
                className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#F0B90B] px-4 text-xs font-bold text-[#0B0E11] transition-colors hover:bg-[#F0B90B]/90 disabled:opacity-50"
              >
                <Send className="size-3.5" />
                <span>
                  {booking
                    ? "Saving..."
                    : `Save ${Math.min(30, previewLegs.length)} on B`}
                </span>
              </button>
            </div>
          </div>

          {/* Collapsible Filters Drawer */}
          {showFilters ? (
            <div className="space-y-3 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3.5">
              {/* Matchdays */}
              {(data?.upcomingRounds ?? []).length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[11px] font-medium text-[#848E9C]">Matchday:</span>
                  <button
                    type="button"
                    onClick={() => setMatchdayFilter("ALL")}
                    className={`cursor-pointer rounded border px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors ${
                      matchdayFilter === "ALL"
                        ? "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
                        : "border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:text-[#EAECEF]"
                    }`}
                  >
                    All ({(data?.upcomingMatches ?? []).length})
                  </button>
                  {data?.upcomingRounds.map((rd) => {
                    const koIso = rd.matchStartIso || rd.endIso;
                    const secs = getSecondsLeft(koIso, nowMs);
                    const isActiveFilter = matchdayFilter === rd.id;
                    return (
                      <button
                        key={rd.id}
                        type="button"
                        onClick={() => setMatchdayFilter(isActiveFilter ? "ALL" : rd.id)}
                        disabled={!rd.hasMarkets}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] tabular-nums transition-colors disabled:opacity-40 ${
                          isActiveFilter
                            ? "border-[#F0B90B] bg-[#F0B90B] font-bold text-[#0B0E11]"
                            : "border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:text-[#EAECEF]"
                        }`}
                      >
                        <span>MD {rd.name}</span>
                        <span className={isActiveFilter ? "text-[#0B0E11]" : "text-[#0ECB81]"}>
                          {rd.hasMarkets ? (secs === 0 ? "LIVE" : formatCountdown(koIso, nowMs)) : formatClock(koIso)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {/* Strategy Presets */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] font-medium text-[#848E9C]">Presets:</span>
                {[
                  { label: "Ultra-Safe ≥80%", market: "ALL_MARKETS_HIGH_HIT" as VirtualMarketOption, odds: 1.05, prob: 80, count: 3 },
                  { label: "High Hit ≥72%", market: "ALL_MARKETS_HIGH_HIT" as VirtualMarketOption, odds: 1.15, prob: 72, count: 5 },
                  { label: "Safe + Value ≥62%", market: "ALL_MARKETS_SAFE_VALUE" as VirtualMarketOption, odds: 1.25, prob: 62, count: 5 },
                  { label: "Best 10 High Hit", market: "ALL_MARKETS_HIGH_HIT" as VirtualMarketOption, odds: 1.01, prob: 0, count: 10 },
                  { label: "Best Edge", market: "ALL_MARKETS_BEST_EDGE" as VirtualMarketOption, odds: 1.2, prob: 0, count: 5 },
                  { label: "Comeback Hunt", market: "HTFT_COMEBACK" as VirtualMarketOption, odds: 1.01, prob: 0, count: 3 },
                ].map((p) => {
                  const active =
                    customPickCount === 0 &&
                    bookMarket === p.market &&
                    minProbPct === p.prob &&
                    minOdds === p.odds &&
                    bookCount === p.count;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setCustomPicks({});
                        setBookMarket(p.market);
                        setMinOdds(p.odds);
                        setMinProbPct(p.prob);
                        setBookCount(p.count);
                      }}
                      className={`cursor-pointer rounded border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                        active
                          ? "border-[#0ECB81] bg-[#0ECB81]/15 text-[#0ECB81]"
                          : "border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:border-[#F0B90B] hover:text-[#EAECEF]"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              {/* Filter Inputs + Tools */}
              <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px] tabular-nums">
                {!ignoreOdds ? (
                  <label className="inline-flex items-center gap-1.5 text-[#848E9C]">
                    <span className="font-sans">Min Odds</span>
                    <select
                      value={minOdds}
                      onChange={(e) => setMinOdds(Number(e.target.value) || 1.01)}
                      disabled={customPickCount > 0}
                      className="rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1 font-bold text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none disabled:opacity-50"
                    >
                      {[1.01, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.75, 2.0].map((v) => (
                        <option key={v} value={v}>
                          ≥ @{v.toFixed(2)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <label className="inline-flex items-center gap-1.5 text-[#848E9C]">
                  <span className="font-sans">Min Prob</span>
                  <select
                    value={minProbPct}
                    onChange={(e) => setMinProbPct(Number(e.target.value) || 0)}
                    disabled={customPickCount > 0}
                    className="rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1 font-bold text-[#0ECB81] focus:border-[#F0B90B] focus:outline-none disabled:opacity-50"
                  >
                    {[0, 50, 60, 65, 70, 72, 75, 78, 80, 82, 85, 88].map((v) => (
                      <option key={v} value={v}>
                        {v === 0 ? "Any %" : `≥ ${v}%`}
                      </option>
                    ))}
                  </select>
                </label>

                <select
                  value={leagueFilter}
                  onChange={(e) => setLeagueFilter(e.target.value)}
                  aria-label="Filter by virtual league"
                  className="rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1 font-sans text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                >
                  <option value="ALL">All 7 Leagues</option>
                  {leagues.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.region ? `${l.region} · ${l.name}` : l.name}
                    </option>
                  ))}
                </select>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-[#848E9C]" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search club..."
                    className="w-40 rounded border border-[#2B3139] bg-[#161A1E] py-1 pl-7 pr-2 font-sans text-[#EAECEF] placeholder-[#848E9C] focus:border-[#F0B90B] focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setAutoSync((prev) => !prev)}
                  className={`cursor-pointer rounded border px-2 py-1 font-semibold ${
                    autoSync
                      ? "border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#0ECB81]"
                      : "border-[#2B3139] bg-[#161A1E] text-[#848E9C]"
                  }`}
                >
                  Auto-Sync 30s: {autoSync ? "ON" : "OFF"}
                </button>

                <button
                  type="button"
                  onClick={() => void handleLoadMoreRounds()}
                  disabled={loadingMore || loading}
                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1 font-sans font-semibold text-[#EAECEF] hover:border-[#F0B90B] disabled:opacity-50"
                >
                  <Database className={`size-3 text-[#F0B90B] ${loadingMore ? "animate-pulse" : ""}`} />
                  <span>{loadingMore ? "Loading..." : "+6 Past Rounds"}</span>
                </button>

                {activeFilterCount > 0 ? (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="cursor-pointer rounded border border-[#F0B90B]/50 px-2 py-1 font-sans font-semibold text-[#F0B90B] hover:bg-[#F0B90B]/10"
                  >
                    Reset
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Always-Visible Best Picks Table */}
          {previewLegs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-4 py-10 text-center">
              <p className="text-xs text-[#848E9C]">
                {loading
                  ? "Scanning live virtual fixtures..."
                  : "No live fixture passes these filters."}
              </p>
              {!loading ? (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="cursor-pointer rounded-lg border border-[#F0B90B]/60 bg-[#161A1E] px-3 py-1.5 text-xs font-semibold text-[#F0B90B] hover:bg-[#F0B90B]/10"
                >
                  Reset Filters
                </button>
              ) : null}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-[#2B3139] bg-[#0B0E11]">
              <table className="w-full text-left font-mono text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#2B3139] bg-[#161A1E]/70 text-[11px] text-[#848E9C]">
                    <th className="py-2 pl-3 pr-2 font-medium">#</th>
                    <th className="px-2 py-2 font-sans font-medium">Country</th>
                    <th className="px-2 py-2 font-sans font-medium">Fixture</th>
                    <th className="px-2 py-2 font-medium">{ignoreOdds ? "RNG Prediction" : "Pick"}</th>
                    {ignoreOdds ? (
                      <>
                        <th className="px-2 py-2 text-right font-medium">xG</th>
                        <th className="px-2 py-2 text-right font-medium">Top Score</th>
                        <th className="px-2 py-2 text-right font-medium">RNG %</th>
                      </>
                    ) : (
                      <>
                        <th className="px-2 py-2 text-right font-medium">Odds</th>
                        <th className="px-2 py-2 text-right font-medium">Win %</th>
                        {bookMarket === "ALL_MARKETS_POISSON" ||
                        bookMarket === "ALL_MARKETS_MID_VALUE" ||
                        bookMarket === "ALL_MARKETS_BIG_ODDS" ||
                        bookMarket === "ALL_MARKETS_BEST_EDGE" ? (
                          <th className="px-2 py-2 text-right font-medium">Edge</th>
                        ) : null}
                      </>
                    )}
                    <th className="py-2 pl-2 pr-3 text-right font-medium">Open</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2B3139]/60">
                  {previewLegs.map((leg, i) => (
                    <tr key={leg.eventId} className="transition-colors hover:bg-[#161A1E]/70">
                      <td className="py-2.5 pl-3 pr-2 text-[#848E9C]">{i + 1}</td>
                      <td className="whitespace-nowrap px-2 py-2.5 font-sans font-bold text-[#F0B90B]">
                        {leg.regionName || leg.leagueName}
                      </td>
                      <td className="px-2 py-2.5 font-sans">
                        <span className="font-semibold text-[#EAECEF]">{leg.fixture}</span>
                        <span className="ml-2 font-mono text-[10.5px] text-[#848E9C]">
                          MD {leg.roundName}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 font-semibold text-[#EAECEF]">
                        {leg.outcomeLabel}
                      </td>
                      {ignoreOdds ? (
                        <>
                          <td className="whitespace-nowrap px-2 py-2.5 text-right text-[#848E9C]">
                            {leg.xgHome != null && leg.xgAway != null
                              ? `${leg.xgHome.toFixed(2)}–${leg.xgAway.toFixed(2)}`
                              : "--"}
                          </td>
                          <td className="whitespace-nowrap px-2 py-2.5 text-right text-[#EAECEF]">
                            {leg.topScore ? (
                              <>
                                <span className="font-bold text-[#F0B90B]">{leg.topScore}</span>
                                {leg.topScorePct != null ? (
                                  <span className="ml-1 text-[10.5px] text-[#848E9C]">
                                    {leg.topScorePct.toFixed(1)}%
                                  </span>
                                ) : null}
                              </>
                            ) : (
                              "--"
                            )}
                          </td>
                          <td
                            className={`whitespace-nowrap px-2 py-2.5 text-right font-bold ${
                              leg.probPct >= 75
                                ? "text-[#0ECB81]"
                                : leg.probPct >= 55
                                  ? "text-[#F0B90B]"
                                  : leg.probPct >= 30
                                    ? "text-[#EAECEF]"
                                    : "text-[#F6465D]"
                            }`}
                          >
                            {leg.probPct.toFixed(1)}%
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="whitespace-nowrap px-2 py-2.5 text-right font-bold text-[#F0B90B]">
                            {leg.odds > 0 ? `@${leg.odds.toFixed(2)}` : "--"}
                          </td>
                          <td
                            className={`whitespace-nowrap px-2 py-2.5 text-right font-bold ${
                              leg.probPct >= 75
                                ? "text-[#0ECB81]"
                                : leg.probPct >= 55
                                  ? "text-[#F0B90B]"
                                  : leg.probPct >= 30
                                    ? "text-[#EAECEF]"
                                    : "text-[#F6465D]"
                            }`}
                          >
                            {leg.probPct.toFixed(1)}%
                          </td>
                          {bookMarket === "ALL_MARKETS_POISSON" ||
                          bookMarket === "ALL_MARKETS_MID_VALUE" ||
                          bookMarket === "ALL_MARKETS_BIG_ODDS" ||
                          bookMarket === "ALL_MARKETS_BEST_EDGE" ? (
                            <td
                              className={`whitespace-nowrap px-2 py-2.5 text-right font-bold ${
                                leg.edgePct >= 0 ? "text-[#0ECB81]" : "text-[#848E9C]"
                              }`}
                            >
                              {leg.odds > 0
                                ? `${leg.edgePct >= 0 ? "+" : ""}${leg.edgePct.toFixed(1)}%`
                                : "--"}
                            </td>
                          ) : null}
                        </>
                      )}
                      <td className="whitespace-nowrap py-2.5 pl-2 pr-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <a
                            href={leg.playUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-sans text-[11px] font-semibold text-[#F0B90B] hover:underline"
                          >
                            <span>Open</span>
                            <ExternalLink className="size-3" />
                          </a>
                          {customPickCount > 0 ? (
                            <button
                              type="button"
                              onClick={() => toggleCustomPick(leg.eventId, leg.marketKey)}
                              aria-label={`Remove ${leg.fixture}`}
                              className="cursor-pointer text-[#848E9C] hover:text-[#F6465D]"
                            >
                              <X className="size-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Compact Honest Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#2B3139] pt-3 font-mono text-xs tabular-nums">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {ignoreOdds ? (
                <>
                  <span className="text-[#848E9C]">
                    Games:{" "}
                    <strong className="text-[#EAECEF]">{previewLegs.length}</strong>
                  </span>
                  <span className="text-[#848E9C]">
                    Avg RNG %:{" "}
                    <strong className={previewAvgProb >= 75 ? "text-[#0ECB81]" : previewAvgProb >= 55 ? "text-[#F0B90B]" : "text-[#F6465D]"}>
                      {previewLegs.length > 0 ? `${previewAvgProb.toFixed(1)}%` : "--"}
                    </strong>
                  </span>
                  <span className="font-sans text-[11px] text-[#848E9C]">
                    Club ratings + home edge + 1H/2H split (odds ignored)
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[#848E9C]">
                    Avg Leg:{" "}
                    <strong className={previewAvgProb >= 75 ? "text-[#0ECB81]" : previewAvgProb >= 55 ? "text-[#F0B90B]" : "text-[#F6465D]"}>
                      {previewLegs.length > 0 ? `${previewAvgProb.toFixed(1)}%` : "--"}
                    </strong>
                  </span>
                  <span className="text-[#848E9C]">
                    Est. Slip Hit:{" "}
                    <strong className={previewSlipHitPct >= 45 ? "text-[#0ECB81]" : previewSlipHitPct >= 20 ? "text-[#F0B90B]" : "text-[#F6465D]"}>
                      {previewLegs.length > 0
                        ? `${previewSlipHitPct >= 1 ? previewSlipHitPct.toFixed(1) : previewSlipHitPct.toFixed(2)}%`
                        : "--"}
                    </strong>
                  </span>
                  <span className="text-[#848E9C]">
                    Combined:{" "}
                    <strong className="text-[#F0B90B]">
                      @{previewCombinedOdds >= 1000 ? previewCombinedOdds.toFixed(0) : previewCombinedOdds.toFixed(2)}
                    </strong>
                  </span>
                  {previewLegs.length > 0 &&
                  (bookMarket === "ALL_MARKETS_BIG_ODDS" ||
                    bookMarket === "ALL_MARKETS_MID_VALUE" ||
                    bookMarket === "ALL_MARKETS_BEST_EDGE") ? (
                    <span className="text-[#848E9C]">
                      Avg Odds:{" "}
                      <strong className="text-[#EAECEF]">
                        @
                        {(
                          previewLegs.reduce((s, l) => s + l.odds, 0) / previewLegs.length
                        ).toFixed(2)}
                      </strong>
                    </span>
                  ) : null}
                  <span className="text-[#848E9C]">
                    Est. Return:{" "}
                    <strong className="text-[#0ECB81]">
                      ₦{previewEstPayout.toLocaleString()}
                    </strong>
                  </span>
                </>
              )}
            </div>

            {previewLegs.length > 0 ? (
              <button
                type="button"
                onClick={() => void handleCopySlipText(buildPreviewCopyText())}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-1.5 font-sans text-xs font-semibold text-[#EAECEF] hover:border-[#F0B90B] hover:text-[#F0B90B]"
              >
                {copiedSlip ? <Check className="size-3.5 text-[#0ECB81]" /> : <Copy className="size-3.5" />}
                <span>{copiedSlip ? "Copied" : ignoreOdds ? "Copy Predictions" : "Copy Slip"}</span>
              </button>
            ) : null}
          </div>

          <p className="text-[11px] leading-relaxed text-[#848E9C]">
            {bookMarket === "ALL_MARKETS_BIG_ODDS" || bookMarket === "ALL_MARKETS_BEST_EDGE"
              ? "Big odds really do win—our tracked data shows @2.20–@3.49 hitting ~1 in 3 and @3.50+ hitting ~1 in 6. Play them as singles or Top 3 rather than long 10-leg slips."
              : previewLegs.length >= 8
                ? `Heads up: virtual rounds are RNG-simulated every 5 minutes, so combining ${previewLegs.length} legs cuts your full-slip hit rate sharply. Tap 3 or 5 above for much steadier wins.`
                : "Virtual rounds are RNG-simulated every 5 minutes — smaller slips (Top 3 or 5) hold up far better than 10+ legs, though no pick can be guaranteed."}
          </p>

          {bookingError ? (
            <div className="rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 px-3 py-2 text-xs text-[#F6465D]">
              {bookingError}
            </div>
          ) : null}

          {bookingResult ? (
            <div
              ref={resultCardRef}
              className="space-y-2.5 rounded-lg border border-[#0ECB81]/40 bg-[#0B0E11] p-3.5"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#0ECB81]">
                    <span>
                      {bookingResult.status === "booked" && bookingResult.shareCode
                        ? `Booking Code: ${bookingResult.shareCode}`
                        : `Slip Saved (${bookingResult.legsCount} Leg${bookingResult.legsCount === 1 ? "" : "s"} · Ready by Country)`}
                    </span>
                    <span className="font-mono text-[#F0B90B]">
                      @{bookingResult.totalOdds}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#848E9C]">
                    {bookingResult.bookingNote}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopySlipText(bookingResult.copyText)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-1.5 text-xs font-semibold text-[#EAECEF] hover:border-[#F0B90B] hover:text-[#F0B90B]"
                  >
                    {copiedSlip ? <Check className="size-3.5 text-[#0ECB81]" /> : <Copy className="size-3.5" />}
                    <span>{copiedSlip ? "Copied Slip" : "Copy Full Slip"}</span>
                  </button>
                  <a
                    href={bookingResult.shareUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#F0B90B] px-3 py-1.5 text-xs font-bold text-[#0B0E11] hover:bg-[#F0B90B]/90"
                  >
                    <span>
                      {bookingResult.status === "booked"
                        ? "Open Code on B"
                        : bookingResult.legsCount === 1
                          ? "Open Match on B"
                          : "Open B Virtuals"}
                    </span>
                    <ExternalLink className="size-3.5" />
                  </a>
                </div>
              </div>

              <div className="max-h-56 space-y-2 overflow-y-auto border-t border-[#2B3139] pt-2.5">
                {Array.from(
                  bookingResult.legs.reduce((map, leg) => {
                    const key = leg.regionName || leg.leagueName;
                    const arr = map.get(key) ?? [];
                    arr.push(leg);
                    map.set(key, arr);
                    return map;
                  }, new Map<string, VirtualBookingLeg[]>()),
                )
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([country, countryLegs]) => (
                    <div key={country} className="space-y-1">
                      <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-[#F0B90B]">
                        <span>{country}</span>
                        <span className="font-mono font-normal text-[#848E9C]">
                          ({countryLegs.length})
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {countryLegs.map((leg) => (
                          <a
                            key={leg.eventId}
                            href={leg.playUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1 font-mono text-[10.5px] text-[#EAECEF] hover:border-[#F0B90B]"
                          >
                            <span className="text-[10px] text-[#848E9C]">MD {leg.roundName}</span>
                            <span className="max-w-[160px] truncate font-sans font-medium">{leg.fixture}</span>
                            <span className="font-bold text-[#F0B90B]">{leg.selectionCode}</span>
                            {ignoreOdds ? (
                              <span className="text-[#0ECB81]">{leg.probPct.toFixed(1)}%</span>
                            ) : (
                              <span className="text-[#0ECB81]">@{leg.odds.toFixed(2)}</span>
                            )}
                            <ExternalLink className="size-2.5 text-[#848E9C]" />
                          </a>
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          ) : null}
            </>
          ) : null}
        </section>

        {/* Quiet Secondary Tabs (click to explore deeper stats & history) */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {(
            [
              { id: "upcoming", label: "All Matches", Icon: Activity },
              { id: "o25-htft", label: "O2.5 & HT/FT Lab", Icon: Target },
              { id: "comebacks", label: "Comebacks", Icon: Flame },
              { id: "decisions", label: "How RNG Decides", Icon: BarChart3 },
              { id: "analytics", label: "HT/FT & Scoring", Icon: Activity },
              { id: "teams", label: "Teams", Icon: Trophy },
              {
                id: "results",
                label:
                  bookedRecords.length > 0
                    ? `Results & History (${bookedRecords.length})`
                    : "Results & History",
                Icon: History,
              },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab((prev) => (prev === id ? "none" : id))}
              className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === id
                  ? "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
                  : "border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:border-[#F0B90B]/50 hover:text-[#EAECEF]"
              }`}
            >
              <Icon className="size-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Inline League + Search bar only when browsing Matches / Comebacks / Results */}
        {activeTab === "upcoming" || activeTab === "comebacks" || activeTab === "results" ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
            <select
              value={leagueFilter}
              onChange={(e) => setLeagueFilter(e.target.value)}
              aria-label="Filter by virtual league"
              className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-1.5 text-xs text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
            >
              <option value="ALL">All 7 Virtual Leagues</option>
              {leagues.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.region ? `${l.region} · ${l.name}` : l.name}
                </option>
              ))}
            </select>

            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#848E9C]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search club or country..."
                className="w-full rounded-lg border border-[#2B3139] bg-[#161A1E] py-1.5 pl-8 pr-3 text-xs text-[#EAECEF] placeholder-[#848E9C] focus:border-[#F0B90B] focus:outline-none"
              />
            </div>
          </div>
        ) : null}

        {/* TAB 1 & TAB 2: UPCOMING / COMEBACK RADAR */}
        {activeTab === "upcoming" || activeTab === "comebacks" ? (
          <div className="space-y-4">
            {activeTab === "comebacks" ? (
              <section className="space-y-3 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-[#EAECEF]">
                      League HT/FT Flip Drought Tracker
                    </h2>
                    <p className="text-[11px] text-[#848E9C]">
                      Rounds elapsed since each flip last settled inside each league (historical sequence only).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-1">
                    {(["ALL", "1/2", "2/1", "1/X", "2/X"] as const).map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setFlipFilter(code)}
                        className={`cursor-pointer whitespace-nowrap rounded px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors ${
                          flipFilter === code
                            ? "bg-[#F0B90B] text-[#0B0E11]"
                            : "text-[#848E9C] hover:text-[#EAECEF]"
                        }`}
                      >
                        {code === "ALL" ? "All Flips" : code}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs tabular-nums">
                    <thead>
                      <tr className="border-b border-[#2B3139] text-[11px] text-[#848E9C]">
                        <th className="py-2 pr-3 font-sans font-medium">League</th>
                        <th className="px-2 py-2 text-right font-medium">Comeback %</th>
                        <th className="px-2 py-2 text-right font-medium">Since 1/2</th>
                        <th className="px-2 py-2 text-right font-medium">Since 2/1</th>
                        <th className="px-2 py-2 text-right font-medium">Since 1/X</th>
                        <th className="px-2 py-2 text-right font-medium">Since 2/X</th>
                        <th className="py-2 pl-2 text-right font-medium">Since 0:0</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2B3139]/70">
                      {(data?.leagueStats ?? []).map((l) => (
                        <tr
                          key={l.leagueId}
                          onClick={() => setLeagueFilter(l.leagueId)}
                          className="cursor-pointer hover:bg-[#0B0E11]/60"
                        >
                          <td className="py-2 pr-3 font-sans font-semibold text-[#EAECEF]">
                            {l.leagueName}
                          </td>
                          <td className="px-2 py-2 text-right text-[#F0B90B]">
                            {l.comebackPct.toFixed(2)}%
                          </td>
                          <td
                            className={`px-2 py-2 text-right ${
                              (l.roundsSince12 ?? 0) >= 4 ? "font-bold text-[#F0B90B]" : "text-[#EAECEF]"
                            }`}
                          >
                            {l.roundsSince12 === null ? `>${summary?.totalRoundsScanned ?? 0}r` : `${l.roundsSince12}r`}
                          </td>
                          <td
                            className={`px-2 py-2 text-right ${
                              (l.roundsSince21 ?? 0) >= 4 ? "font-bold text-[#F0B90B]" : "text-[#EAECEF]"
                            }`}
                          >
                            {l.roundsSince21 === null ? `>${summary?.totalRoundsScanned ?? 0}r` : `${l.roundsSince21}r`}
                          </td>
                          <td className="px-2 py-2 text-right text-[#848E9C]">
                            {l.roundsSince1X === null ? "--" : `${l.roundsSince1X}r`}
                          </td>
                          <td className="px-2 py-2 text-right text-[#848E9C]">
                            {l.roundsSince2X === null ? "--" : `${l.roundsSince2X}r`}
                          </td>
                          <td className="py-2 pl-2 text-right text-[#848E9C]">
                            {l.roundsSince00 === null ? "--" : `${l.roundsSince00}r`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="space-y-2 lg:col-span-7">
                {loading ? (
                  <div className="space-y-2.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <div
                        key={n}
                        className="h-24 animate-pulse rounded-xl border border-[#2B3139] bg-[#161A1E]"
                      />
                    ))}
                  </div>
                ) : (activeTab === "comebacks" ? filteredComebacks : filteredUpcoming).length === 0 ? (
                  <div className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-10 text-center">
                    <Clock className="mx-auto size-7 text-[#848E9C]" />
                    <p className="mt-2 text-sm font-semibold text-[#EAECEF]">
                      No live upcoming round matches this filter
                    </p>
                    <p className="mt-1 text-xs text-[#848E9C]">
                      B refreshes virtual rounds every 5 minutes. Tap Scan Virtuals to pull the newly opened markets.
                    </p>
                  </div>
                ) : (
                  (activeTab === "comebacks" ? filteredComebacks : filteredUpcoming).map((m) => {
                    const isSelected = selectedMatch?.id === m.id;
                    const focusedFlip =
                      activeTab === "comebacks" && flipFilter !== "ALL"
                        ? m.htFt.find((h) => h.code === flipFilter) ?? m.topComeback
                        : m.topComeback;
                    const ou25 = m.totals.find((t) => t.line === "2.5");
                    return (
                      <div
                        key={m.id}
                        onClick={() => selectAndInspect(m)}
                        className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${
                          isSelected
                            ? "border-[#F0B90B] bg-[#161A1E]"
                            : "border-[#2B3139] bg-[#161A1E]/80 hover:border-[#474D57]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-start gap-2.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleCustomPick(m.id, bookMarket);
                              }}
                              title={customPicks[m.id] ? "Remove from custom slip" : "Add to custom slip"}
                              aria-label={customPicks[m.id] ? `Remove ${m.fixture} from slip` : `Add ${m.fixture} to slip`}
                              className={`mt-0.5 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border transition-colors ${
                                customPicks[m.id]
                                  ? "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
                                  : "border-[#474D57] bg-[#0B0E11] text-transparent hover:border-[#F0B90B]"
                              }`}
                            >
                              <Check className="size-3.5" />
                            </button>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#848E9C]">
                                <span className="font-mono font-semibold text-[#F0B90B]">
                                  {formatMatchday(m.roundName, m.seasonTotalRounds)}
                                </span>
                                <span>·</span>
                                <span className="font-semibold text-[#EAECEF]">
                                  {m.regionName || m.leagueName}
                                </span>
                                <span className="text-[#848E9C]">({m.leagueName})</span>
                                <span>·</span>
                                <span className="font-mono tabular-nums text-[#0ECB81]">
                                  KO {formatClock(m.matchStartIso || m.roundEndIso)} (
                                  {getSecondsLeft(m.matchStartIso || m.roundEndIso, nowMs) === 0
                                    ? "LIVE"
                                    : formatCountdown(m.matchStartIso || m.roundEndIso, nowMs)}
                                  )
                                </span>
                                <span>·</span>
                                <span className="font-mono tabular-nums">
                                  Flip {m.comebackScore}
                                </span>
                              </div>
                              <h3 className="mt-1 truncate text-sm font-bold text-[#EAECEF]">
                                {m.fixture}
                              </h3>
                              <VirtualMatchOddsLines
                                match={m}
                                className="mt-1"
                                trailing={
                                  m.poissonModel ? (
                                    <span className="text-[#0ECB81]">
                                      xG {m.poissonModel.lambdaHome.toFixed(2)}–{m.poissonModel.lambdaAway.toFixed(2)}
                                    </span>
                                  ) : ou25 ? (
                                    <span className="text-[#0ECB81]">
                                      O2.5 {ou25.overProbPct.toFixed(0)}%
                                    </span>
                                  ) : null
                                }
                              />
                              {ignoreOdds && m.poissonModel ? (
                                <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] tabular-nums text-[#848E9C]">
                                  <span>
                                    Fair 1:{m.poissonModel.p1.toFixed(0)}% X:{m.poissonModel.pX.toFixed(0)}% 2:{m.poissonModel.p2.toFixed(0)}%
                                  </span>
                                  <span>·</span>
                                  <span className="text-[#0ECB81]">
                                    O2.5 {m.poissonModel.pOver25.toFixed(0)}%
                                  </span>
                                  <span>·</span>
                                  <span>GG {m.poissonModel.pBttsYes.toFixed(0)}%</span>
                                </div>
                              ) : null}
                            </div>
                          </div>

                          <div className="shrink-0 text-right font-mono tabular-nums">
                            {ignoreOdds && m.poissonModel ? (
                              <>
                                <div className="text-xs font-bold text-[#F0B90B]">
                                  Score {m.poissonModel.topScore}
                                </div>
                                <div className="mt-0.5 text-[10.5px] text-[#848E9C]">
                                  {m.poissonModel.topScorePct.toFixed(1)}% likely
                                </div>
                                <div className="mt-1 text-[10.5px] text-[#0ECB81]">
                                  HT/FT {m.poissonModel.bestHtFtCode} ({m.poissonModel.bestHtFtPct.toFixed(0)}%)
                                </div>
                              </>
                            ) : (
                              <>
                                {focusedFlip ? (
                                  <>
                                    <div className="text-xs font-bold text-[#F0B90B]">
                                      {focusedFlip.code} @{focusedFlip.odds.toFixed(2)}
                                    </div>
                                    <div className="mt-0.5 text-[10.5px] text-[#848E9C]">
                                      Eng {focusedFlip.engineProbPct.toFixed(2)}%
                                    </div>
                                  </>
                                ) : null}
                                {m.topHtFt ? (
                                  <div className="mt-1 text-[10.5px] text-[#0ECB81]">
                                    Base {m.topHtFt.code} @{m.topHtFt.odds.toFixed(2)}
                                  </div>
                                ) : null}
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Sticky Right Match Dossier */}
              <section
                ref={dossierRef}
                className="h-fit space-y-4 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 lg:sticky lg:top-20 lg:col-span-5"
              >
                {selectedMatch ? (
                  <>
                    <div className="border-b border-[#2B3139] pb-3">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#848E9C]">
                        <span>
                          {formatMatchday(selectedMatch.roundName, selectedMatch.seasonTotalRounds)} ·{" "}
                          <strong className="text-[#EAECEF]">
                            {selectedMatch.regionName || selectedMatch.leagueName}
                          </strong>{" "}
                          · KO{" "}
                          {formatClock(selectedMatch.matchStartIso || selectedMatch.roundEndIso)} (
                          {getSecondsLeft(selectedMatch.matchStartIso || selectedMatch.roundEndIso, nowMs) === 0
                            ? "LIVE"
                            : formatCountdown(selectedMatch.matchStartIso || selectedMatch.roundEndIso, nowMs)}
                          )
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopySummary(selectedMatch)}
                          className="inline-flex cursor-pointer items-center gap-1 font-mono text-[11px] text-[#F0B90B] hover:underline"
                        >
                          {copiedId === selectedMatch.id ? (
                            <>
                              <Check className="size-3" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="size-3" />
                              <span>Copy Angle</span>
                            </>
                          )}
                        </button>
                      </div>
                      <h2 className="mt-1 text-base font-bold text-[#EAECEF]">
                        {selectedMatch.fixture}
                      </h2>
                      <VirtualMatchOddsLines match={selectedMatch} className="mt-1.5" />
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-[#848E9C]">
                        <span>
                          {selectedMatch.homeTeam} Pos #{selectedMatch.homeStanding?.position ?? "-"} ·{" "}
                          {selectedMatch.homeAvgGoals.toFixed(2)} g/m
                        </span>
                        <span>·</span>
                        <span>
                          {selectedMatch.awayTeam} Pos #{selectedMatch.awayStanding?.position ?? "-"} ·{" "}
                          {selectedMatch.awayAvgGoals.toFixed(2)} g/m
                        </span>
                      </div>
                    </div>

                    {/* All 9 HT/FT Outcomes Grid */}
                    <div>
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-bold text-[#EAECEF]">
                          Live HT / FT 9-Outcome Matrix (B)
                        </span>
                        <span className="font-mono text-[10.5px] text-[#848E9C]">
                          Tap cell to toggle pick
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                        {selectedMatch.htFt.map((cell) => {
                          const isComeback = cell.code === "1/2" || cell.code === "2/1";
                          const isTop = selectedMatch.topHtFt?.code === cell.code;
                          const cellMarket = htFtCodeToMarketOption(cell.code);
                          const isPicked = customPicks[selectedMatch.id] === cellMarket;
                          return (
                            <button
                              key={cell.code}
                              type="button"
                              onClick={() => toggleCustomPick(selectedMatch.id, cellMarket)}
                              className={`cursor-pointer rounded-lg border p-2.5 text-left transition-colors ${
                                isPicked
                                  ? "border-[#F0B90B] bg-[#F0B90B]/15"
                                  : isComeback
                                    ? "border-[#F0B90B]/50 bg-[#0B0E11] hover:border-[#F0B90B]"
                                    : isTop
                                      ? "border-[#0ECB81]/50 bg-[#0B0E11] hover:border-[#0ECB81]"
                                      : "border-[#2B3139] bg-[#0B0E11] hover:border-[#474D57]"
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <span className={`text-xs ${codeTone(cell.code)}`}>
                                  {cell.code}
                                </span>
                                <span className="text-xs font-bold text-[#EAECEF]">
                                  @{cell.odds.toFixed(2)}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center justify-between text-[10px] text-[#848E9C]">
                                <span>E {cell.engineProbPct.toFixed(1)}%</span>
                                <span>H {cell.leagueHistPct.toFixed(1)}%</span>
                              </div>
                              <div
                                className={`mt-0.5 text-[10px] font-semibold ${
                                  cell.edgePct >= 0 ? "text-[#0ECB81]" : "text-[#848E9C]"
                                }`}
                              >
                                {isPicked ? "✓ Added to slip" : `${cell.edgePct >= 0 ? "+" : ""}${cell.edgePct.toFixed(1)}% vs fair`}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Goals & DC Strip */}
                    {selectedMatch.totals.length > 0 ? (
                      <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                        {selectedMatch.totals.map((t) => (
                          <div
                            key={t.line}
                            className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2 text-center"
                          >
                            <div className="text-[10px] text-[#848E9C]">O/U {t.line}</div>
                            <div className="mt-0.5 text-[11px] font-bold text-[#0ECB81]">
                              O @{t.over.toFixed(2)}
                            </div>
                            <div className="text-[10px] text-[#848E9C]">
                              U @{t.under.toFixed(2)}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {/* Club Comeback / Blown Lead Summary */}
                    <div className="grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
                      <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2.5">
                        <div className="font-sans font-bold text-[#EAECEF]">
                          {selectedMatch.homeTeam}
                        </div>
                        <div className="mt-1 text-[#848E9C]">
                          Comebacks:{" "}
                          <span className="font-bold text-[#F0B90B]">
                            {selectedMatch.homeComebackCount}
                          </span>
                        </div>
                        <div className="text-[#848E9C]">
                          Leads Lost:{" "}
                          <span className="font-bold text-[#F6465D]">
                            {selectedMatch.homeLeadsLost}
                          </span>
                        </div>
                      </div>
                      <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2.5">
                        <div className="font-sans font-bold text-[#EAECEF]">
                          {selectedMatch.awayTeam}
                        </div>
                        <div className="mt-1 text-[#848E9C]">
                          Comebacks:{" "}
                          <span className="font-bold text-[#F0B90B]">
                            {selectedMatch.awayComebackCount}
                          </span>
                        </div>
                        <div className="text-[#848E9C]">
                          Leads Lost:{" "}
                          <span className="font-bold text-[#F6465D]">
                            {selectedMatch.awayLeadsLost}
                          </span>
                        </div>
                      </div>
                    </div>

                    <p className="text-xs leading-relaxed text-[#848E9C]">
                      {selectedMatch.thesis}
                    </p>

                    {(() => {
                      const ld = (data?.decisionAnalysis?.leagueDecisions ?? []).find(
                        (r) => r.leagueId === selectedMatch.leagueId,
                      );
                      const minSideOdds = selectedMatch.odds1X2
                        ? Math.min(selectedMatch.odds1X2.home, selectedMatch.odds1X2.away)
                        : null;
                      if (!ld) return null;
                      return (
                        <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2.5 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-bold text-[#EAECEF]">
                              How {ld.regionName} Decides Matches
                            </span>
                            <button
                              type="button"
                              onClick={() => setActiveTab("decisions")}
                              className="cursor-pointer font-mono text-[10.5px] text-[#F0B90B] hover:underline"
                            >
                              Full Report →
                            </button>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono tabular-nums text-[#848E9C]">
                            <span>
                              Held HT: <strong className="text-[#0ECB81]">{ld.wireToWirePct}%</strong>
                            </span>
                            <span>
                              2H Decider: <strong className="text-[#F0B90B]">{ld.secondHalfDeciderPct}%</strong>
                            </span>
                            <span>
                              Blown/Flip:{" "}
                              <strong className="text-[#F6465D]">
                                {(ld.blownLeadPct + ld.comebackPct).toFixed(1)}%
                              </strong>
                            </span>
                          </div>
                          {minSideOdds !== null && minSideOdds < 1.5 ? (
                            <p className="mt-1.5 text-[10.5px] text-[#F0B90B]">
                              Low-odds warning: even a @{minSideOdds.toFixed(2)} favorite faces a{" "}
                              {(ld.blownLeadPct + ld.comebackPct).toFixed(1)}% league lead-loss/flip rate and{" "}
                              {ld.oneGoalMarginPct}% of matches finish by a single goal.
                            </p>
                          ) : null}
                        </div>
                      );
                    })()}

                    {/* Recent H2H Settled Scores */}
                    {selectedMatch.recentH2H.length > 0 ? (
                      <div className="border-t border-[#2B3139] pt-3">
                        <div className="mb-1.5 text-[11px] font-bold text-[#EAECEF]">
                          Recent Settled Head-to-Head
                        </div>
                        <div className="divide-y divide-[#2B3139]/70 font-mono text-[11px] tabular-nums">
                          {selectedMatch.recentH2H.map((h) => (
                            <div
                              key={h.id}
                              className="flex items-center justify-between py-1.5"
                            >
                              <span className="truncate text-[#848E9C]">
                                {h.homeTeam} {h.ftHome}-{h.ftAway} {h.awayTeam} (HT {h.htHome}-{h.htAway})
                              </span>
                              <span className={codeTone(h.htFtCode)}>{h.htFtCode}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <button
                        type="button"
                        onClick={() =>
                          void handleBookVirtual({
                            customSelections: [
                              {
                                eventId: selectedMatch.id,
                                marketKey: customPicks[selectedMatch.id] ?? bookMarket,
                              },
                            ],
                            sourceLabel: `Virtual Single · ${selectedMatch.fixture}`,
                          })
                        }
                        disabled={booking}
                        className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#F0B90B] px-3 py-2 text-xs font-bold text-[#0B0E11] hover:bg-[#F0B90B]/90 disabled:opacity-50"
                      >
                        <Send className="size-3.5" />
                        <span>Save Single Slip</span>
                      </button>
                      <a
                        href={`https://www.betpawa.ng/virtual-sports/match/${encodeURIComponent(selectedMatch.id)}?virtualTab=upcoming`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2 text-xs font-semibold text-[#EAECEF] hover:border-[#F0B90B] hover:text-[#F0B90B]"
                      >
                        <span>Open Match on B</span>
                        <ExternalLink className="size-3.5" />
                      </a>
                      <a
                        href={
                          selectedMatch.matchdayUrl ||
                          `https://www.betpawa.ng/virtual-sports/matchday/${encodeURIComponent(selectedMatch.roundId)}?virtualTab=upcoming`
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2 text-xs font-semibold text-[#EAECEF] hover:border-[#F0B90B] hover:text-[#F0B90B]"
                      >
                        <span>MD {selectedMatch.roundName} on B</span>
                        <ExternalLink className="size-3.5" />
                      </a>
                    </div>
                  </>
                ) : (
                  <p className="py-10 text-center text-xs text-[#848E9C]">
                    Select any upcoming fixture to inspect all 9 HT/FT probabilities and club comeback history.
                  </p>
                )}
              </section>
            </div>
          </div>
        ) : null}

        {/* TAB 3: HT/FT & SCORING ANALYTICS */}
        {activeTab === "analytics" ? (
          <div className="space-y-5">
            {/* Observed Market Hit-Rate Leaderboard (All 23 Markets) */}
            {(data?.marketHitRates ?? []).length > 0 ? (
              <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
                <div className="flex flex-col gap-1 border-b border-[#2B3139] pb-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-[#EAECEF]">
                      Observed Market Win-Rate Benchmark ({summary?.totalMatches.toLocaleString() ?? 0} Settled Matches)
                    </h2>
                    <p className="text-[11px] text-[#848E9C]">
                      Real historical hit rate for every single market on B virtual football — tap Use to load into the Ticket Builder.
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-[#848E9C]">
                    Sorted Highest → Lowest Hit Rate
                  </span>
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs tabular-nums">
                    <thead>
                      <tr className="border-b border-[#2B3139] text-[11px] text-[#848E9C]">
                        <th className="py-2 pr-3 font-sans font-medium">Market</th>
                        <th className="px-2 py-2 font-sans font-medium">Group</th>
                        <th className="px-2 py-2 text-right font-medium">Hits / Total</th>
                        <th className="px-2 py-2 text-right font-medium">Hit Rate</th>
                        <th className="px-2 py-2 text-right font-medium">Fair Odds</th>
                        <th className="py-2 pl-2 text-right font-sans font-medium">Builder</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2B3139]/60">
                      {(data?.marketHitRates ?? []).map((row) => (
                        <tr key={row.marketKey} className="hover:bg-[#0B0E11]/60">
                          <td className="py-2 pr-3 font-sans font-semibold text-[#EAECEF]">
                            {row.label}
                          </td>
                          <td className="px-2 py-2 font-sans text-[11px] text-[#848E9C]">
                            {row.group}
                          </td>
                          <td className="px-2 py-2 text-right text-[#848E9C]">
                            {row.hits.toLocaleString()} / {row.total.toLocaleString()}
                          </td>
                          <td
                            className={`px-2 py-2 text-right font-bold ${
                              row.hitRatePct >= 69
                                ? "text-[#0ECB81]"
                                : row.hitRatePct >= 45
                                  ? "text-[#F0B90B]"
                                  : "text-[#F6465D]"
                            }`}
                          >
                            {row.hitRatePct.toFixed(2)}%
                          </td>
                          <td className="px-2 py-2 text-right text-[#EAECEF]">
                            @{row.fairOdds.toFixed(2)}
                          </td>
                          <td className="py-2 pl-2 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setCustomPicks({});
                                setBookMarket(row.marketKey);
                                setMinOdds(1.01);
                                setMinProbPct(0);
                                window.scrollTo({ top: 0, behavior: "smooth" });
                              }}
                              className="cursor-pointer rounded border border-[#2B3139] bg-[#0B0E11] px-2 py-0.5 font-sans text-[10.5px] font-semibold text-[#F0B90B] hover:border-[#F0B90B]"
                            >
                              Use
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* 9-Outcome HT/FT Matrix */}
              <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 lg:col-span-7">
                <div className="flex items-center justify-between border-b border-[#2B3139] pb-2.5">
                  <h2 className="text-sm font-bold text-[#EAECEF]">
                    Settled HT / FT Distribution ({summary?.totalMatches.toLocaleString() ?? 0} Matches)
                  </h2>
                  <span className="font-mono text-[11px] text-[#848E9C]">
                    Count · Rate · Fair Odds
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2.5 font-mono tabular-nums">
                  {(data?.htFtMatrix ?? []).map((cell) => {
                    const isFlip = cell.code === "1/2" || cell.code === "2/1";
                    const isLost = cell.code === "1/X" || cell.code === "2/X";
                    return (
                      <div
                        key={cell.code}
                        className={`rounded-lg border p-3 ${
                          isFlip
                            ? "border-[#F0B90B]/50 bg-[#0B0E11]"
                            : isLost
                              ? "border-[#F6465D]/40 bg-[#0B0E11]"
                              : "border-[#2B3139] bg-[#0B0E11]"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className={`text-sm ${codeTone(cell.code)}`}>{cell.code}</span>
                          <span className="text-xs font-bold text-[#EAECEF]">
                            {cell.pct.toFixed(2)}%
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#848E9C]">
                          <span>{cell.count} hits</span>
                          <span>@{cell.fairOdds.toFixed(2)}</span>
                        </div>
                        <div className="mt-1 text-[10px] text-[#848E9C]">
                          {cell.lastSeenRoundsAgo !== null
                            ? `Last seen ${cell.lastSeenRoundsAgo}r ago`
                            : "Not in sample"}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Scoring Profile & Exact Scores */}
              <section className="space-y-4 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 lg:col-span-5">
                <div className="border-b border-[#2B3139] pb-2.5">
                  <h2 className="text-sm font-bold text-[#EAECEF]">
                    Goal Timing &amp; Exact Scorelines
                  </h2>
                </div>

                <div className="grid grid-cols-2 gap-2.5 font-mono text-xs tabular-nums">
                  <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2.5">
                    <div className="text-[10px] text-[#848E9C]">Over 1.5 / 2.5 / 3.5</div>
                    <div className="mt-1 font-bold text-[#0ECB81]">
                      {summary?.over15Pct.toFixed(1)}% · {summary?.over25Pct.toFixed(1)}% · {summary?.over35Pct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2.5">
                    <div className="text-[10px] text-[#848E9C]">2nd Half Goal Share</div>
                    <div className="mt-1 font-bold text-[#F0B90B]">
                      {summary?.shGoalSharePct.toFixed(1)}% of all goals
                    </div>
                  </div>
                </div>

                <div>
                  <div className="mb-2 text-[11px] font-bold text-[#EAECEF]">
                    Top Full-Time Scores
                  </div>
                  <div className="grid grid-cols-4 gap-2 font-mono text-xs tabular-nums">
                    {(data?.topFtScores ?? []).map((s) => (
                      <div
                        key={s.score}
                        className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2 text-center"
                      >
                        <div className="font-bold text-[#EAECEF]">{s.score}</div>
                        <div className="text-[10px] text-[#0ECB81]">{s.pct.toFixed(1)}%</div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-2 text-[11px] font-bold text-[#EAECEF]">
                    Top Half-Time Scores
                  </div>
                  <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                    {(data?.topHtScores ?? []).map((s) => (
                      <div
                        key={s.score}
                        className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2 text-center"
                      >
                        <div className="font-bold text-[#EAECEF]">{s.score}</div>
                        <div className="text-[10px] text-[#F0B90B]">{s.pct.toFixed(1)}%</div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            </div>

            {/* League-by-League Breakdown Table */}
            <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
              <h2 className="mb-3 text-sm font-bold text-[#EAECEF]">
                League-by-League Scoring &amp; Comeback Frequency
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-[#2B3139] text-[11px] text-[#848E9C]">
                      <th className="py-2 pr-3 font-sans font-medium">League</th>
                      <th className="px-2 py-2 text-right font-medium">Matches</th>
                      <th className="px-2 py-2 text-right font-medium">Avg FT</th>
                      <th className="px-2 py-2 text-right font-medium">1H / 2H</th>
                      <th className="px-2 py-2 text-right font-medium">BTTS %</th>
                      <th className="px-2 py-2 text-right font-medium">O2.5 %</th>
                      <th className="px-2 py-2 text-right font-medium">1/2 · 2/1</th>
                      <th className="px-2 py-2 text-right font-medium">Lead Lost %</th>
                      <th className="py-2 pl-2 text-right font-medium">Top HT/FT</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2B3139]/70">
                    {(data?.leagueStats ?? []).map((l) => (
                      <tr key={l.leagueId} className="hover:bg-[#0B0E11]/60">
                        <td className="py-2.5 pr-3 font-sans font-semibold text-[#EAECEF]">
                          {l.regionName ? `${l.regionName} · ${l.leagueName}` : l.leagueName}
                        </td>
                        <td className="px-2 py-2.5 text-right text-[#848E9C]">{l.matches}</td>
                        <td className="px-2 py-2.5 text-right font-bold text-[#EAECEF]">
                          {l.avgFtGoals.toFixed(2)}
                        </td>
                        <td className="px-2 py-2.5 text-right text-[#848E9C]">
                          {l.avgHtGoals.toFixed(2)} / {l.avgShGoals.toFixed(2)}
                        </td>
                        <td className="px-2 py-2.5 text-right text-[#EAECEF]">
                          {l.bttsPct.toFixed(1)}%
                        </td>
                        <td className="px-2 py-2.5 text-right text-[#0ECB81]">
                          {l.over25Pct.toFixed(1)}%
                        </td>
                        <td className="px-2 py-2.5 text-right font-bold text-[#F0B90B]">
                          {l.comebackPct.toFixed(2)}% ({l.flip12Count}/{l.flip21Count})
                        </td>
                        <td className="px-2 py-2.5 text-right text-[#F6465D]">
                          {l.leadLostPct.toFixed(2)}%
                        </td>
                        <td className="py-2.5 pl-2 text-right text-[#0ECB81]">
                          {l.topHtFt} ({l.topHtFtPct.toFixed(1)}%)
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        ) : null}

        {/* TAB 4: TEAMS & LIVE STANDINGS */}
        {activeTab === "teams" ? (
          <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#EAECEF]">
                Virtual Clubs: Season Standings &amp; HT/FT Comeback Tendencies
              </h2>
              <span className="font-mono text-xs text-[#848E9C]">
                {filteredTeams.length} clubs
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#2B3139] text-[11px] text-[#848E9C]">
                    <th className="py-2 pr-2 font-medium">Pos</th>
                    <th className="py-2 pr-3 font-sans font-medium">Club · League</th>
                    <th className="px-2 py-2 text-right font-medium">Pts</th>
                    <th className="px-2 py-2 text-right font-medium">Hist P</th>
                    <th className="px-2 py-2 text-right font-medium">Avg G/M</th>
                    <th className="px-2 py-2 text-right font-medium">BTTS %</th>
                    <th className="px-2 py-2 text-right font-medium">HT Lead %</th>
                    <th className="px-2 py-2 text-right font-medium">Comebacks</th>
                    <th className="px-2 py-2 text-right font-medium">Leads Lost</th>
                    <th className="py-2 pl-2 text-right font-medium">Form</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2B3139]/70">
                  {filteredTeams.slice(0, 80).map((t) => (
                    <tr key={t.teamKey} className="hover:bg-[#0B0E11]/60">
                      <td className="py-2 pr-2 text-[#848E9C]">
                        {t.standing?.position ? `#${t.standing.position}` : "-"}
                      </td>
                      <td className="py-2 pr-3 font-sans">
                        <span className="font-bold text-[#EAECEF]">{t.team}</span>
                        <span className="ml-2 text-[11px] text-[#848E9C]">{t.leagueName}</span>
                      </td>
                      <td className="px-2 py-2 text-right font-bold text-[#EAECEF]">
                        {t.standing?.points ?? "-"}
                      </td>
                      <td className="px-2 py-2 text-right text-[#848E9C]">{t.played}</td>
                      <td className="px-2 py-2 text-right text-[#0ECB81]">
                        {t.avgTotalGoals.toFixed(2)}
                      </td>
                      <td className="px-2 py-2 text-right text-[#EAECEF]">
                        {t.bttsPct.toFixed(1)}%
                      </td>
                      <td className="px-2 py-2 text-right text-[#848E9C]">
                        {t.htLeadPct.toFixed(1)}%
                      </td>
                      <td className="px-2 py-2 text-right font-bold text-[#F0B90B]">
                        {t.comebacksWon}
                      </td>
                      <td className="px-2 py-2 text-right font-bold text-[#F6465D]">
                        {t.leadsLost}
                      </td>
                      <td className="py-2 pl-2 text-right text-[11px]">
                        {(t.standing?.form ?? []).join(" ") || "--"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {/* TAB: HOW RESULTS DECIDE (DECISION FLOW & LOW-ODDS REALITY) */}
        {activeTab === "decisions" ? (
          <div className="space-y-5">
            {(() => {
              const da = data?.decisionAnalysis;
              if (!da) {
                return (
                  <div className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-8 text-center text-xs text-[#848E9C]">
                    Decision analysis loads after scanning settled virtual rounds. Tap Scan Virtuals above.
                  </div>
                );
              }
              const w2w = da.pathways.find((p) => p.key === "wire_to_wire");
              const shd = da.pathways.find((p) => p.key === "second_half_decider");
              const blown = da.pathways.find((p) => p.key === "blown_lead");
              const flip = da.pathways.find((p) => p.key === "comeback_flip");
              const or = da.oddsReality;

              return (
                <>
                  {/* Top 4 Reality Cards */}
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <div className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-3.5">
                      <div className="text-[11px] text-[#848E9C]">Wire-to-Wire Holds</div>
                      <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#0ECB81]">
                        {w2w ? `${w2w.pct.toFixed(1)}%` : "--"}
                      </div>
                      <div className="mt-0.5 font-mono text-[10.5px] text-[#848E9C]">
                        HT leader kept lead to FT ({w2w?.count.toLocaleString() ?? 0})
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-3.5">
                      <div className="text-[11px] text-[#848E9C]">Decided in 2nd Half</div>
                      <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#F0B90B]">
                        {shd ? `${shd.pct.toFixed(1)}%` : "--"}
                      </div>
                      <div className="mt-0.5 font-mono text-[10.5px] text-[#848E9C]">
                        Level at HT, broken late ({shd?.count.toLocaleString() ?? 0})
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-3.5">
                      <div className="text-[11px] text-[#848E9C]">Blown Leads &amp; Flips</div>
                      <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#F6465D]">
                        {blown && flip ? `${(blown.pct + flip.pct).toFixed(1)}%` : "--"}
                      </div>
                      <div className="mt-0.5 font-mono text-[10.5px] text-[#848E9C]">
                        Draw {blown?.pct.toFixed(1) ?? 0}% · Flip {flip?.pct.toFixed(1) ?? 0}%
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-3.5">
                      <div className="text-[11px] text-[#848E9C]">Captured Low Odds (&lt;@1.50)</div>
                      <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#EAECEF]">
                        {or.lowOddsSub150Picks > 0 ? `${or.lowOddsSub150WinPct.toFixed(1)}%` : "Tracking"}
                      </div>
                      <div className="mt-0.5 font-mono text-[10.5px] text-[#848E9C]">
                        {or.lowOddsSub150Picks > 0
                          ? `vs ${or.lowOddsSub150ExpectedPct.toFixed(1)}% implied (${or.lowOddsSub150Wins}/${or.lowOddsSub150Picks})`
                          : `${or.trackedOpenMatches} open matches queued`}
                      </div>
                    </div>
                  </div>

                  {/* Empirical RNG Engine Forensic Study */}
                  {da.rngDiagnostics ? (() => {
                    const rng = da.rngDiagnostics;
                    return (
                      <section className="space-y-4 rounded-xl border border-[#F0B90B]/35 bg-[#161A1E] p-4">
                        <div className="border-b border-[#2B3139] pb-2.5">
                          <h2 className="text-sm font-bold text-[#EAECEF]">
                            RNG Engine Study ({rng.cleanMatches.toLocaleString()} Clean Settled Matches)
                          </h2>
                          <p className="text-[11px] text-[#848E9C]">
                            Tests whether virtual scores have hidden patterns, streaks, or comeback switches—measured directly from settled full-time rounds (incomplete live rounds automatically excluded).
                          </p>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
                            <div className="text-[11px] text-[#848E9C]">Team Defense vs Attack Signal</div>
                            <div className="mt-1 flex items-baseline gap-2 font-mono text-base font-bold tabular-nums">
                              <span className="text-[#0ECB81]">Def {rng.defenseSignalRatio.toFixed(2)}×</span>
                              <span className="text-[#F0B90B]">Atk {rng.attackSignalRatio.toFixed(2)}×</span>
                            </div>
                            <p className="mt-1 text-[10.5px] text-[#848E9C]">
                              1.0× = pure random. Higher ratios prove the RNG uses fixed team defense &amp; attack ratings.
                            </p>
                          </div>

                          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
                            <div className="text-[11px] text-[#848E9C]">1st Half vs 2nd Half Link</div>
                            <div className="mt-1 font-mono text-base font-bold tabular-nums text-[#EAECEF]">
                              Corr {rng.htShCorrelation >= 0 ? "+" : ""}{rng.htShCorrelation.toFixed(3)}
                            </div>
                            <p className="mt-1 text-[10.5px] text-[#848E9C]">
                              Split: {rng.htGoalSharePct.toFixed(1)}% 1H ({rng.meanHtGoals.toFixed(2)}g) · {rng.shGoalSharePct.toFixed(1)}% 2H ({rng.meanShGoals.toFixed(2)}g). Near 0 means halves draw independently.
                            </p>
                          </div>

                          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
                            <div className="text-[11px] text-[#848E9C]">2H State Test (No Comeback Switch)</div>
                            <div className="mt-1 flex items-baseline gap-2 font-mono text-sm font-bold tabular-nums">
                              <span className="text-[#0ECB81]">Lead {rng.leadingShGoals.toFixed(2)}</span>
                              <span className="text-[#F6465D]">Trail {rng.trailingShGoals.toFixed(2)}</span>
                              <span className="text-[#848E9C]">Tie {rng.tiedShGoals.toFixed(2)}</span>
                            </div>
                            <p className="mt-1 text-[10.5px] text-[#848E9C]">
                              Avg 2H goals per team. Leaders keep scoring—no forced rubber-banding for trailing teams.
                            </p>
                          </div>

                          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
                            <div className="text-[11px] text-[#848E9C]">Home vs Away +1 Lead Stability</div>
                            <div className="mt-1 flex flex-col gap-0.5 font-mono text-xs font-bold tabular-nums">
                              <span className="text-[#0ECB81]">
                                Home +1: {rng.htHomePlus1HoldPct.toFixed(1)}% hold · {rng.htHomePlus1FlipPct.toFixed(1)}% flip
                              </span>
                              <span className="text-[#F0B90B]">
                                Away +1: {rng.htAwayPlus1HoldPct.toFixed(1)}% hold · {rng.htAwayPlus1FlipPct.toFixed(1)}% flip
                              </span>
                            </div>
                            <p className="mt-1 text-[10.5px] text-[#848E9C]">
                              Home advantage (1H {rng.homeHtAvg.toFixed(2)} vs {rng.awayHtAvg.toFixed(2)}, 2H {rng.homeShAvg.toFixed(2)} vs {rng.awayShAvg.toFixed(2)}) flips away leads far more often.
                            </p>
                          </div>

                          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
                            <div className="text-[11px] text-[#848E9C]">Round-to-Round Memory</div>
                            <div className="mt-1 font-mono text-base font-bold tabular-nums text-[#EAECEF]">
                              Lag-1 {rng.roundAutocorrelation >= 0 ? "+" : ""}{rng.roundAutocorrelation.toFixed(3)}
                            </div>
                            <p className="mt-1 text-[10.5px] text-[#848E9C]">
                              Var {rng.roundObservedVar.toFixed(1)} vs random {rng.roundRandomVar.toFixed(1)}. Cold/hot rounds do not carry over to the next round.
                            </p>
                          </div>

                          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
                            <div className="text-[11px] text-[#848E9C]">Bottom Line on the RNG</div>
                            <p className="mt-1 text-[11px] leading-relaxed text-[#EAECEF]">
                              Scores closely match an <strong className="text-[#F0B90B]">independent Poisson goal draw</strong> driven by each club&apos;s rating, home edge, and 44%/56% half split.
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                          {/* Actual vs Poisson Scorelines */}
                          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3 lg:col-span-5">
                            <div className="mb-2 text-xs font-bold text-[#EAECEF]">
                              Top Scorelines: Actual vs Pure Poisson
                            </div>
                            <table className="w-full text-left font-mono text-[11px] tabular-nums">
                              <thead>
                                <tr className="border-b border-[#2B3139] text-[#848E9C]">
                                  <th className="py-1 font-medium">Score</th>
                                  <th className="py-1 text-right font-medium">Actual</th>
                                  <th className="py-1 text-right font-medium">Poisson</th>
                                  <th className="py-1 text-right font-medium">Diff</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#2B3139]/60">
                                {rng.scorelines.map((s) => (
                                  <tr key={s.score}>
                                    <td className="py-1.5 font-bold text-[#F0B90B]">{s.score}</td>
                                    <td className="py-1.5 text-right text-[#EAECEF]">{s.actualPct.toFixed(2)}%</td>
                                    <td className="py-1.5 text-right text-[#848E9C]">{s.poissonPct.toFixed(2)}%</td>
                                    <td className={`py-1.5 text-right font-semibold ${Math.abs(s.deltaPct) <= 0.6 ? "text-[#0ECB81]" : "text-[#F0B90B]"}`}>
                                      {s.deltaPct >= 0 ? "+" : ""}{s.deltaPct.toFixed(2)}%
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>

                          {/* Club Goal Extremes */}
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-7">
                            <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
                              <div className="mb-2 text-xs font-bold text-[#F6465D]">
                                Highest Under 1.5 Risk Clubs
                              </div>
                              <div className="space-y-1.5 font-mono text-[11px] tabular-nums">
                                {rng.lowScoringTeams.map((t) => (
                                  <div key={`${t.regionName}-${t.team}`} className="flex items-center justify-between gap-2">
                                    <span className="font-sans text-[#EAECEF]">
                                      <strong className="text-[#F0B90B]">{t.regionName}</strong> {t.team}
                                    </span>
                                    <span className="text-[#F6465D]">
                                      U1.5 {t.under15Pct.toFixed(1)}% <span className="text-[#848E9C]">({t.avgGoals.toFixed(2)}g)</span>
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
                              <div className="mb-2 text-xs font-bold text-[#0ECB81]">
                                Safest Over 1.5 Clubs
                              </div>
                              <div className="space-y-1.5 font-mono text-[11px] tabular-nums">
                                {rng.highScoringTeams.map((t) => (
                                  <div key={`${t.regionName}-${t.team}`} className="flex items-center justify-between gap-2">
                                    <span className="font-sans text-[#EAECEF]">
                                      <strong className="text-[#F0B90B]">{t.regionName}</strong> {t.team}
                                    </span>
                                    <span className="text-[#0ECB81]">
                                      O1.5 {t.over15Pct.toFixed(1)}% <span className="text-[#848E9C]">({t.avgGoals.toFixed(2)}g)</span>
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Season Regime Watch (Has the RNG Changed?) */}
                        {(rng.regimeTimeline ?? []).length > 0 ? (
                          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-bold text-[#EAECEF]">
                                  Season Regime Watch (Did the RNG Change Its Method?)
                                </div>
                                <div className="text-[10.5px] text-[#848E9C]">
                                  Early-vs-Late club rating stability: Attack r = {rng.earlyLateAtkCorr?.toFixed(3) ?? "--"} · Defense r = {rng.earlyLateDefCorr?.toFixed(3) ?? "--"}
                                </div>
                              </div>
                              <span
                                className={`font-mono text-[11px] font-bold uppercase ${
                                  rng.regimeVerdict === "shifted"
                                    ? "text-[#F6465D]"
                                    : rng.regimeVerdict === "watch"
                                      ? "text-[#F0B90B]"
                                      : "text-[#0ECB81]"
                                }`}
                              >
                                Status: {rng.regimeVerdict ?? "steady"}
                              </span>
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                                <thead>
                                  <tr className="border-b border-[#2B3139] text-[#848E9C]">
                                    <th className="py-1.5 pr-3 font-medium">Season</th>
                                    <th className="px-2 py-1.5 text-right font-medium">Matches</th>
                                    <th className="px-2 py-1.5 text-right font-medium">Avg Goals</th>
                                    <th className="px-2 py-1.5 text-right font-medium">1H %</th>
                                    <th className="px-2 py-1.5 text-right font-medium">Home Edge</th>
                                    <th className="px-2 py-1.5 text-right font-medium">U1.5 %</th>
                                    <th className="px-2 py-1.5 text-right font-medium">1H-2H r</th>
                                    <th className="py-1.5 pl-2 text-right font-medium">Verdict</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#2B3139]/60">
                                  {rng.regimeTimeline!.map((s) => (
                                    <tr key={s.seasonId}>
                                      <td className="py-1.5 pr-3 font-semibold text-[#F0B90B]">S{s.seasonId}</td>
                                      <td className="px-2 py-1.5 text-right text-[#848E9C]">{s.matches.toLocaleString()}</td>
                                      <td className="px-2 py-1.5 text-right font-semibold text-[#EAECEF]">{s.avgGoals.toFixed(2)}</td>
                                      <td className="px-2 py-1.5 text-right text-[#848E9C]">{s.htSharePct.toFixed(1)}%</td>
                                      <td className="px-2 py-1.5 text-right text-[#0ECB81]">+{s.homeEdge.toFixed(2)}</td>
                                      <td className="px-2 py-1.5 text-right text-[#EAECEF]">{s.under15Pct.toFixed(1)}%</td>
                                      <td className="px-2 py-1.5 text-right text-[#848E9C]">{s.htShCorr >= 0 ? "+" : ""}{s.htShCorr.toFixed(3)}</td>
                                      <td
                                        className={`py-1.5 pl-2 text-right font-bold uppercase ${
                                          s.status === "shifted"
                                            ? "text-[#F6465D]"
                                            : s.status === "watch"
                                              ? "text-[#F0B90B]"
                                              : "text-[#0ECB81]"
                                        }`}
                                      >
                                        {s.status}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        ) : null}

                        {/* Walk-Forward Poisson Backtest */}
                        {(rng.poissonBacktest ?? []).length > 0 ? (
                          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3">
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-bold text-[#EAECEF]">
                                  Walk-Forward Poisson Backtest (Unseen Last {rng.backtestTestMatches?.toLocaleString() ?? 0} Matches)
                                </div>
                                <div className="text-[10.5px] text-[#848E9C]">
                                  Trained only on the oldest 65% of settled rounds, then tested strictly on the newest unseen 35%.
                                </div>
                              </div>
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                                <thead>
                                  <tr className="border-b border-[#2B3139] text-[#848E9C]">
                                    <th className="py-1.5 pr-3 font-sans font-medium">Strategy</th>
                                    <th className="px-2 py-1.5 text-right font-medium">Record</th>
                                    <th className="px-2 py-1.5 text-right font-medium">Model Hit %</th>
                                    <th className="px-2 py-1.5 text-right font-medium">All Games %</th>
                                    <th className="py-1.5 pl-2 text-right font-medium">Lift</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#2B3139]/60">
                                  {rng.poissonBacktest!.map((b) => (
                                    <tr key={b.market}>
                                      <td className="py-1.5 pr-3 font-sans font-semibold text-[#EAECEF]">{b.market}</td>
                                      <td className="px-2 py-1.5 text-right text-[#848E9C]">{b.wins}/{b.picks}</td>
                                      <td className="px-2 py-1.5 text-right font-bold text-[#0ECB81]">{b.modelHitPct.toFixed(1)}%</td>
                                      <td className="px-2 py-1.5 text-right text-[#848E9C]">{b.baselineHitPct.toFixed(1)}%</td>
                                      <td className={`py-1.5 pl-2 text-right font-bold ${b.liftPct >= 0 ? "text-[#0ECB81]" : "text-[#F6465D]"}`}>
                                        {b.liftPct >= 0 ? "+" : ""}{b.liftPct.toFixed(1)}%
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        ) : null}
                      </section>
                    );
                  })() : null}

                  {/* Low-Odds vs Actual Result Tracker */}
                  <section className="space-y-3 rounded-xl border border-[#F0B90B]/40 bg-[#161A1E] p-4">
                    <div className="flex flex-col gap-1 border-b border-[#2B3139] pb-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h2 className="text-sm font-bold text-[#EAECEF]">
                          Low-Odds Reality Check: What Odds Promised vs What Actually Happened
                        </h2>
                        <p className="text-[11px] text-[#848E9C]">
                          Snapshots live pre-match odds before kickoff and grades every outcome once the 5-minute round finishes.
                        </p>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-[#F0B90B]">
                        {or.settledWithOdds} settled w/ odds · {or.trackedOpenMatches} tracking live
                      </span>
                    </div>

                    {or.settledWithOdds === 0 ? (
                      <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-4 py-5 text-center text-xs text-[#848E9C]">
                        Live odds capture is now active for <strong className="text-[#EAECEF]">{or.trackedOpenMatches} open matches</strong>. As soon as the current 5-minute round finishes and you refresh, this table fills with real low-odds wins, losses, and exact HT → 2H → FT favorite failures.
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                          <div className="overflow-x-auto lg:col-span-6">
                            <table className="w-full text-left font-mono text-xs tabular-nums">
                              <thead>
                                <tr className="border-b border-[#2B3139] text-[11px] text-[#848E9C]">
                                  <th className="py-1.5 pr-2 font-sans font-medium">Odds Range</th>
                                  <th className="px-2 py-1.5 text-right font-medium">Won / Total</th>
                                  <th className="px-2 py-1.5 text-right font-medium">Actual %</th>
                                  <th className="px-2 py-1.5 text-right font-medium">Implied %</th>
                                  <th className="py-1.5 pl-2 text-right font-medium">Gap</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#2B3139]/60">
                                {or.buckets.map((b) => (
                                  <tr key={b.key}>
                                    <td className="py-1.5 pr-2 font-semibold text-[#EAECEF]">{b.label}</td>
                                    <td className="px-2 py-1.5 text-right text-[#848E9C]">
                                      {b.wins} / {b.picks}
                                    </td>
                                    <td className="px-2 py-1.5 text-right font-bold text-[#EAECEF]">
                                      {b.picks > 0 ? `${b.actualWinPct.toFixed(1)}%` : "--"}
                                    </td>
                                    <td className="px-2 py-1.5 text-right text-[#848E9C]">
                                      {b.picks > 0 ? `${b.impliedAvgPct.toFixed(1)}%` : "--"}
                                    </td>
                                    <td
                                      className={`py-1.5 pl-2 text-right font-bold ${
                                        b.picks === 0
                                          ? "text-[#848E9C]"
                                          : b.deltaPct >= 0
                                            ? "text-[#0ECB81]"
                                            : "text-[#F6465D]"
                                      }`}
                                    >
                                      {b.picks > 0 ? `${b.deltaPct >= 0 ? "+" : ""}${b.deltaPct.toFixed(1)}%` : "--"}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>

                          <div className="space-y-2 lg:col-span-6">
                            <div className="text-[11px] font-bold text-[#EAECEF]">
                              Recent Failed Favorites &amp; Low-Odds Traps ({or.recentUpsets.length})
                            </div>
                            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                              {or.recentUpsets.length === 0 ? (
                                <p className="text-xs text-[#848E9C]">No favorite upsets in the captured rounds yet.</p>
                              ) : (
                                or.recentUpsets.map((u) => (
                                  <div
                                    key={u.id}
                                    className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 py-2 text-[11px]"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-1 font-mono">
                                      <span className="font-sans font-bold text-[#EAECEF]">
                                        <span className="text-[#F0B90B]">{u.regionName}</span> · {u.fixture}
                                      </span>
                                      <span className="text-[#F6465D]">{u.htFtCode} · {u.pathwayLabel}</span>
                                    </div>
                                    <p className="mt-0.5 text-[#848E9C]">{u.summary}</p>
                                  </div>
                                ))
                              )}
                            </div>
                          </div>
                        </div>
                      </>
                    )}
                  </section>

                  {/* Match Flow Pathways + Half-Time Lead Survival */}
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                    <section className="space-y-3 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 lg:col-span-6">
                      <div className="border-b border-[#2B3139] pb-2">
                        <h2 className="text-sm font-bold text-[#EAECEF]">
                          How Every Result Was Decided ({da.totalAnalyzed.toLocaleString()} Matches)
                        </h2>
                        <p className="text-[11px] text-[#848E9C]">
                          Exact pathway from Half-Time score to Full-Time settlement.
                        </p>
                      </div>
                      <div className="space-y-3">
                        {da.pathways.map((p) => {
                          const barColor =
                            p.key === "wire_to_wire"
                              ? "bg-[#0ECB81]"
                              : p.key === "second_half_decider"
                                ? "bg-[#F0B90B]"
                                : p.key === "stalemate"
                                  ? "bg-[#848E9C]"
                                  : "bg-[#F6465D]";
                          return (
                            <div key={p.key} className="space-y-1">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-semibold text-[#EAECEF]">{p.label}</span>
                                <span className="font-mono font-bold tabular-nums text-[#EAECEF]">
                                  {p.pct.toFixed(1)}%{" "}
                                  <span className="font-normal text-[#848E9C]">({p.count.toLocaleString()})</span>
                                </span>
                              </div>
                              <div className="h-2 w-full overflow-hidden rounded-full bg-[#0B0E11]">
                                <div
                                  className={`h-full ${barColor}`}
                                  style={{ width: `${Math.min(100, Math.max(2, p.pct))}%` }}
                                />
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#848E9C]">
                                <span>{p.description}</span>
                                <span className="font-mono tabular-nums">
                                  1H {p.avgHtGoals.toFixed(2)} · 2H {p.avgShGoals.toFixed(2)} · FT {p.avgFtGoals.toFixed(2)}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>

                    <section className="space-y-3 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 lg:col-span-6">
                      <div className="border-b border-[#2B3139] pb-2">
                        <h2 className="text-sm font-bold text-[#EAECEF]">
                          Half-Time Score Survival: Does an HT Lead Hold?
                        </h2>
                        <p className="text-[11px] text-[#848E9C]">
                          See how fragile a 1-goal HT lead is compared to a 2+ goal lead.
                        </p>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left font-mono text-xs tabular-nums">
                          <thead>
                            <tr className="border-b border-[#2B3139] text-[11px] text-[#848E9C]">
                              <th className="py-1.5 pr-2 font-sans font-medium">HT Situation</th>
                              <th className="px-2 py-1.5 text-right font-medium">Matches</th>
                              <th className="px-2 py-1.5 text-right font-medium">Hold / 1</th>
                              <th className="px-2 py-1.5 text-right font-medium">Draw</th>
                              <th className="px-2 py-1.5 text-right font-medium">Flip / 2</th>
                              <th className="py-1.5 pl-2 text-right font-medium">Avg 2H</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#2B3139]/60">
                            {da.htTransitions.map((row) => (
                              <tr key={row.key} className="hover:bg-[#0B0E11]/60">
                                <td className="py-2 pr-2 font-sans font-semibold text-[#EAECEF]">{row.label}</td>
                                <td className="px-2 py-2 text-right text-[#848E9C]">{row.count.toLocaleString()}</td>
                                <td className="px-2 py-2 text-right font-bold text-[#0ECB81]">{row.holdPct.toFixed(1)}%</td>
                                <td className="px-2 py-2 text-right text-[#F0B90B]">{row.drawPct.toFixed(1)}%</td>
                                <td className="px-2 py-2 text-right font-bold text-[#F6465D]">{row.flipPct.toFixed(1)}%</td>
                                <td className="py-2 pl-2 text-right text-[#EAECEF]">{row.avgShGoals.toFixed(2)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="grid grid-cols-1 gap-3 border-t border-[#2B3139] pt-3 sm:grid-cols-2">
                        <div>
                          <div className="mb-1.5 text-[11px] font-bold text-[#EAECEF]">Final Victory Margins</div>
                          <div className="space-y-1 font-mono text-[11px] tabular-nums">
                            {da.margins.map((m) => (
                              <div key={m.key} className="flex items-center justify-between">
                                <span className="font-sans text-[#848E9C]">{m.label}</span>
                                <span className="font-bold text-[#EAECEF]">{m.pct.toFixed(1)}%</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div>
                          <div className="mb-1.5 text-[11px] font-bold text-[#EAECEF]">Half Scoring Timing</div>
                          <div className="space-y-1 font-mono text-[11px] tabular-nums">
                            {da.halfTiming.map((m) => (
                              <div key={m.key} className="flex items-center justify-between">
                                <span className="font-sans text-[#848E9C]">{m.label}</span>
                                <span className="font-bold text-[#F0B90B]">{m.pct.toFixed(1)}%</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </section>
                  </div>

                  {/* Country Decision Tendencies + Recent Round Volatility */}
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                    <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 lg:col-span-6">
                      <h2 className="border-b border-[#2B3139] pb-2 text-sm font-bold text-[#EAECEF]">
                        How Each Country Decides Matches
                      </h2>
                      <div className="mt-2 overflow-x-auto">
                        <table className="w-full text-left font-mono text-xs tabular-nums">
                          <thead>
                            <tr className="border-b border-[#2B3139] text-[11px] text-[#848E9C]">
                              <th className="py-1.5 pr-2 font-sans font-medium">Country</th>
                              <th className="px-2 py-1.5 text-right font-medium">W2W</th>
                              <th className="px-2 py-1.5 text-right font-medium">2H Dec</th>
                              <th className="px-2 py-1.5 text-right font-medium">Blown</th>
                              <th className="px-2 py-1.5 text-right font-medium">Flip</th>
                              <th className="py-1.5 pl-2 text-right font-medium">1-Goal</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#2B3139]/60">
                            {da.leagueDecisions.map((l) => (
                              <tr
                                key={l.leagueId}
                                onClick={() => setLeagueFilter(l.leagueId)}
                                className="cursor-pointer hover:bg-[#0B0E11]/60"
                              >
                                <td className="py-2 pr-2 font-sans font-semibold text-[#EAECEF]">{l.regionName}</td>
                                <td className="px-2 py-2 text-right text-[#0ECB81]">{l.wireToWirePct.toFixed(1)}%</td>
                                <td className="px-2 py-2 text-right text-[#F0B90B]">{l.secondHalfDeciderPct.toFixed(1)}%</td>
                                <td className="px-2 py-2 text-right text-[#F6465D]">{l.blownLeadPct.toFixed(1)}%</td>
                                <td className="px-2 py-2 text-right font-bold text-[#F0B90B]">{l.comebackPct.toFixed(1)}%</td>
                                <td className="py-2 pl-2 text-right text-[#848E9C]">{l.oneGoalMarginPct.toFixed(1)}%</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>

                    <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 lg:col-span-6">
                      <h2 className="border-b border-[#2B3139] pb-2 text-sm font-bold text-[#EAECEF]">
                        Round-by-Round Volatility (Last 16 Matchdays)
                      </h2>
                      <div className="mt-2 max-h-72 overflow-y-auto overflow-x-auto">
                        <table className="w-full text-left font-mono text-xs tabular-nums">
                          <thead className="sticky top-0 bg-[#161A1E]">
                            <tr className="border-b border-[#2B3139] text-[11px] text-[#848E9C]">
                              <th className="py-1.5 pr-2 font-medium">MD</th>
                              <th className="px-2 py-1.5 text-right font-medium">W2W</th>
                              <th className="px-2 py-1.5 text-right font-medium">2H Dec</th>
                              <th className="px-2 py-1.5 text-right font-medium">Blown</th>
                              <th className="px-2 py-1.5 text-right font-medium">Flips</th>
                              <th className="px-2 py-1.5 text-right font-medium">Draws</th>
                              <th className="py-1.5 pl-2 text-right font-medium">Avg G</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#2B3139]/60">
                            {da.recentRounds.map((r) => (
                              <tr key={r.roundId} className="hover:bg-[#0B0E11]/60">
                                <td className="py-1.5 pr-2 text-[#EAECEF]">MD {r.roundName}</td>
                                <td className="px-2 py-1.5 text-right text-[#0ECB81]">{r.wireToWirePct.toFixed(0)}%</td>
                                <td className="px-2 py-1.5 text-right text-[#F0B90B]">{r.secondHalfDeciderPct.toFixed(0)}%</td>
                                <td className="px-2 py-1.5 text-right text-[#F6465D]">{r.blownLeadCount}</td>
                                <td className="px-2 py-1.5 text-right font-bold text-[#F0B90B]">{r.comebackCount}</td>
                                <td className="px-2 py-1.5 text-right text-[#848E9C]">{r.drawCount}</td>
                                <td className="py-1.5 pl-2 text-right text-[#EAECEF]">{r.avgFtGoals.toFixed(2)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  </div>
                </>
              );
            })()}
          </div>
        ) : null}

        {/* TAB: DEEP OVER 2.5 & HT/FT LAB */}
        {activeTab === "o25-htft" ? (
          <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
            <button
              type="button"
              onClick={() => toggleSection("o25-htft")}
              aria-expanded={isSectionOpen("o25-htft")}
              className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
            >
              <span className="flex items-center gap-2 text-sm font-bold text-[#EAECEF]">
                <Target className="size-4 text-[#F0B90B]" />
                <span>O2.5 &amp; HT/FT Lab</span>
              </span>
              <span className="inline-flex size-7 items-center justify-center rounded-md border border-[#2B3139] bg-[#0B0E11] text-[#848E9C]">
                {isSectionOpen("o25-htft") ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
              </span>
            </button>
            {isSectionOpen("o25-htft") ? (
              <div className="mt-3">
                {data?.over25HtFtStudy ? (
                  <Suspense fallback={<PanelFallback />}>
                  <Over25HtFtLabPanel
                    study={data.over25HtFtStudy}
                    upcomingMatches={data.upcomingMatches}
                    onSelectMatch={(matchId) => {
                      setSelectedMatchId(matchId);
                      setActiveTab("upcoming");
                    }}
                  />
                  </Suspense>
                ) : (
                  <div className="py-6 text-center text-xs text-[#848E9C]">
                    Loading deep Over 2.5 &amp; HT/FT study data…
                  </div>
                )}
              </div>
            ) : null}
          </section>
        ) : null}

        {/* TAB 5: PAST SETTLED RESULTS & FLIPS */}
        {activeTab === "results" ? (
          <section className="space-y-3 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-1">
                {(
                  [
                    { id: "ALL", label: "All Results" },
                    { id: "COMEBACK", label: "Comebacks (1/2 · 2/1)" },
                    { id: "LEAD_LOST", label: "Lead Lost (1/X · 2/X)" },
                    { id: "HIGH_GOALS", label: "4+ Goals" },
                    { id: "NIL_NIL", label: "0:0" },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setResultFilter(f.id)}
                    className={`cursor-pointer whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      resultFilter === f.id
                        ? "bg-[#F0B90B] text-[#0B0E11]"
                        : "text-[#848E9C] hover:text-[#EAECEF]"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <span className="font-mono text-xs text-[#848E9C]">
                {filteredResults.length} recent matches
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#2B3139] text-[11px] text-[#848E9C]">
                    <th className="py-2 pr-3 font-medium">Rd / Time</th>
                    <th className="py-2 pr-3 font-sans font-medium">League</th>
                    <th className="py-2 pr-3 font-sans font-medium">Fixture</th>
                    <th className="px-2 py-2 text-center font-medium">HT</th>
                    <th className="px-2 py-2 text-center font-medium">2H</th>
                    <th className="px-2 py-2 text-center font-medium">FT</th>
                    <th className="px-2 py-2 font-sans font-medium">How Decided</th>
                    <th className="py-2 pl-2 text-right font-medium">HT / FT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2B3139]/70">
                  {filteredResults.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center font-sans text-xs text-[#848E9C]">
                        No settled virtual matches match this filter. Try Load +6 Past Rounds above.
                      </td>
                    </tr>
                  ) : (
                    filteredResults.map((m) => {
                      const dec = classifyMatchDecision(m);
                      return (
                        <tr
                          key={m.id}
                          className={m.isComeback ? "bg-[#F0B90B]/5 hover:bg-[#F0B90B]/10" : "hover:bg-[#0B0E11]/60"}
                        >
                          <td className="py-2 pr-3 text-[#848E9C]">
                            R{m.roundName} · {formatClock(m.startTimeIso)}
                          </td>
                          <td className="py-2 pr-3 font-sans text-[#848E9C]">
                            <span className="font-semibold text-[#EAECEF]">{m.regionName || m.leagueName}</span>
                          </td>
                          <td className="py-2 pr-3 font-sans font-semibold text-[#EAECEF]">
                            {m.homeTeam} vs {m.awayTeam}
                          </td>
                          <td className="px-2 py-2 text-center text-[#848E9C]">
                            {m.htHome}-{m.htAway}
                          </td>
                          <td className="px-2 py-2 text-center text-[#848E9C]">
                            {m.shHome}-{m.shAway}
                          </td>
                          <td className="px-2 py-2 text-center font-bold text-[#EAECEF]">
                            {m.ftHome}-{m.ftAway}
                          </td>
                          <td className={`px-2 py-2 font-sans text-[11px] font-semibold ${dec.tone}`}>
                            {dec.label}
                          </td>
                          <td className={`py-2 pl-2 text-right ${codeTone(m.htFtCode)}`}>
                            {m.htFtCode}
                            {m.isComeback ? " FLIP" : ""}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {/* Saved Virtual Slips Auto-Grader + History (tucked cleanly under Results & History) */}
        {activeTab === "results" ? (
          <div className="space-y-4">
            {bookedRecords.length > 0 ? (
              <section className="space-y-3 rounded-xl border border-[#2B3139] bg-[#161A1E] p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-[#EAECEF]">
                      Auto-Grade Saved Virtual Slips
                    </h2>
                    <p className="text-[11px] text-[#848E9C]">
                      Checks your saved virtual tickets against settled HT &amp; FT scores from finished 5-minute rounds.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleGradeSavedSlips()}
                    disabled={grading}
                    className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-1.5 text-xs font-semibold text-[#F0B90B] hover:border-[#F0B90B] disabled:opacity-50"
                  >
                    <RefreshCw className={`size-3.5 ${grading ? "animate-spin" : ""}`} />
                    <span>{grading ? "Checking Results..." : "Grade Settled Tickets"}</span>
                  </button>
                </div>

                {gradedTickets.length > 0 ? (
                  <div className="space-y-2">
                    {gradedTickets.slice(0, 8).map((g) => (
                      <div
                        key={g.tradeId}
                        className="rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3 font-mono text-xs tabular-nums"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-bold">
                            {g.status === "won" ? (
                              <CheckCircle2 className="size-4 text-[#0ECB81]" />
                            ) : g.status === "lost" ? (
                              <XCircle className="size-4 text-[#F6465D]" />
                            ) : (
                              <Clock className="size-4 text-[#F0B90B]" />
                            )}
                            <span
                              className={
                                g.status === "won"
                                  ? "text-[#0ECB81]"
                                  : g.status === "lost"
                                    ? "text-[#F6465D]"
                                    : "text-[#F0B90B]"
                              }
                            >
                              {g.status.toUpperCase()}
                            </span>
                            <span className="font-normal text-[#EAECEF]">{g.note}</span>
                          </span>
                          {g.status === "won" ? (
                            <span className="font-bold text-[#0ECB81]">
                              +₦{g.payoutNgn.toLocaleString()}
                            </span>
                          ) : null}
                        </div>
                        {g.legs.length > 0 ? (
                          <div className="mt-2 grid grid-cols-1 gap-1 border-t border-[#2B3139]/70 pt-2 sm:grid-cols-2">
                            {g.legs.slice(0, 12).map((l, idx) => (
                              <div
                                key={`${g.tradeId}-${idx}`}
                                className="flex items-center justify-between gap-2 text-[10.5px]"
                              >
                                <span className="truncate font-sans text-[#848E9C]">
                                  {l.fixture} · <span className="text-[#EAECEF]">{l.outcomeLabel}</span>
                                </span>
                                <span
                                  className={
                                    l.status === "won"
                                      ? "font-bold text-[#0ECB81]"
                                      : l.status === "lost"
                                        ? "font-bold text-[#F6465D]"
                                        : "text-[#848E9C]"
                                  }
                                >
                                  {l.scoreText ? `${l.status.toUpperCase()} ${l.scoreText}` : "PENDING"}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            <Suspense fallback={<PanelFallback />}>
              <PageBookedHistoryPanel pageKey="virtual-desk" pageLabel="PAWA LAB" />
            </Suspense>
          </div>
        ) : null}
          </>
        ) : null}
      </main>
    </div>
  );
}
