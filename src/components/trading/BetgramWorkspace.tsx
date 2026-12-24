import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  RefreshCw,
  Search,
  Ticket,
  X,
} from "lucide-react";
import { TradingHeader } from "@/components/layout/TradingHeader";
import {
  bookBetgram5OddsClient,
  fetchBetgramEventClient,
  fetchBetgramFeedClient,
  type BetgramBook5OddsResponse,
  type BetgramDayFilter,
  type BetgramEventDetail,
  type BetgramFeedResponse,
  type BetgramMatchSummary,
} from "@/lib/betgram-api";

type MarketView = "1x2" | "ou25" | "gg" | "dc" | "ht";

const MARKET_TABS: Array<{ id: MarketView; label: string }> = [
  { id: "1x2", label: "1 X 2" },
  { id: "ou25", label: "O/U 2.5" },
  { id: "gg", label: "GG / NG" },
  { id: "dc", label: "Double Chance" },
  { id: "ht", label: "1H & Early" },
];

const DAY_TABS: Array<{ id: BetgramDayFilter; label: string }> = [
  { id: "highlights", label: "Highlights" },
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
];

function fmtOdds(v: number | null | undefined): string {
  return typeof v === "number" && Number.isFinite(v) ? v.toFixed(2) : "—";
}

function fmtPct(v: number | null | undefined): string {
  return typeof v === "number" && Number.isFinite(v) ? `${v.toFixed(1)}%` : "—";
}

function TeamCrest({ src, name }: { src: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[#2B3139] font-mono text-[9px] font-bold text-[#848E9C]">
        {name.slice(0, 2).toUpperCase()}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="size-5 shrink-0 rounded-full bg-[#0B0E11] object-contain"
    />
  );
}

function PriceBox({
  label,
  odds,
  pct,
  modelPct,
}: {
  label: string;
  odds: number | null;
  pct?: number | null;
  modelPct?: number | null;
}) {
  const displayPct = typeof modelPct === "number" && modelPct > 0 ? modelPct : pct;
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2 py-1.5 text-center">
      <span className="font-mono text-[10px] text-[#848E9C]">{label}</span>
      <span className="font-mono text-xs font-bold text-[#EAECEF] tabular-nums">
        {fmtOdds(odds)}
      </span>
      {typeof displayPct === "number" ? (
        <span
          className={`font-mono text-[9px] tabular-nums ${
            typeof modelPct === "number" && modelPct > 0 ? "text-[#0ECB81]" : "text-[#848E9C]"
          }`}
        >
          {displayPct.toFixed(1)}%
        </span>
      ) : null}
    </div>
  );
}

function MarketCells({
  match,
  view,
}: {
  match: BetgramMatchSummary;
  view: MarketView;
}) {
  const md = match.model?.trained ? match.model : null;
  if (view === "ou25") {
    return (
      <div className="grid grid-cols-2 gap-1.5">
        <PriceBox
          label="Over 2.5"
          odds={match.oddsOu25.over}
          pct={match.fairProbs.over25Pct}
          modelPct={md?.pOver25}
        />
        <PriceBox
          label="Under 2.5"
          odds={match.oddsOu25.under}
          pct={match.fairProbs.under25Pct}
          modelPct={md?.pUnder25}
        />
      </div>
    );
  }
  if (view === "gg") {
    return (
      <div className="grid grid-cols-2 gap-1.5">
        <PriceBox
          label="GG"
          odds={match.oddsGg.gg}
          pct={match.fairProbs.ggPct}
          modelPct={md?.pGG}
        />
        <PriceBox
          label="NG"
          odds={match.oddsGg.ng}
          pct={match.fairProbs.ngPct}
          modelPct={md?.pNG}
        />
      </div>
    );
  }
  if (view === "dc") {
    return (
      <div className="grid grid-cols-3 gap-1.5">
        <PriceBox label="1X" odds={match.oddsDc.dc1x} modelPct={md?.p1X} />
        <PriceBox label="12" odds={match.oddsDc.dc12} modelPct={md?.p12} />
        <PriceBox label="X2" odds={match.oddsDc.dcX2} modelPct={md?.pX2} />
      </div>
    );
  }
  if (view === "ht") {
    return (
      <div className="grid grid-cols-4 gap-1.5">
        <PriceBox label="1H 1" odds={match.oddsHt1x2.home} modelPct={md?.pHt1} />
        <PriceBox label="1H X" odds={match.oddsHt1x2.draw} modelPct={md?.pHtX} />
        <PriceBox label="1H 2" odds={match.oddsHt1x2.away} modelPct={md?.pHt2} />
        <PriceBox label="1H O0.5" odds={match.oddsHtOu05.over} modelPct={md?.pHtO05} />
      </div>
    );
  }
  return (
    <div className="grid grid-cols-3 gap-1.5">
      <PriceBox
        label="1"
        odds={match.odds1x2.home}
        pct={match.fairProbs.homePct}
        modelPct={md?.pHome}
      />
      <PriceBox
        label="X"
        odds={match.odds1x2.draw}
        pct={match.fairProbs.drawPct}
        modelPct={md?.pDraw}
      />
      <PriceBox
        label="2"
        odds={match.odds1x2.away}
        pct={match.fairProbs.awayPct}
        modelPct={md?.pAway}
      />
    </div>
  );
}

export function BetgramWorkspace() {
  const [day, setDay] = useState<BetgramDayFilter>("highlights");
  const [selectedLeague, setSelectedLeague] = useState<string>("");
  const [marketView, setMarketView] = useState<MarketView>("1x2");
  const [query, setQuery] = useState("");
  const [feed, setFeed] = useState<BetgramFeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showTraining, setShowTraining] = useState(false);
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [bookingResult, setBookingResult] = useState<BetgramBook5OddsResponse | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedPicks, setCopiedPicks] = useState(false);

  const [activeMatch, setActiveMatch] = useState<BetgramMatchSummary | null>(null);
  const [eventDetail, setEventDetail] = useState<BetgramEventDetail | null>(null);
  const [eventLoading, setEventLoading] = useState(false);
  const [eventError, setEventError] = useState<string | null>(null);

  const loadFeed = useCallback(
    async (opts?: { forceRefresh?: boolean }) => {
      const isManual = Boolean(opts?.forceRefresh);
      if (isManual) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const data = await fetchBetgramFeedClient({
          day,
          league: selectedLeague || null,
          refresh: isManual,
          targetOdds: 5.0,
        });
        setFeed(data);
        setBookingResult(null);
        setBookingError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load live feed.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [day, selectedLeague],
  );

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  const handleBook5Odds = useCallback(async () => {
    setBookingBusy(true);
    setBookingError(null);
    setBookingResult(null);
    try {
      const result = await bookBetgram5OddsClient({
        day,
        league: selectedLeague || null,
        targetOdds: 5.0,
      });
      setBookingResult(result);
    } catch (err) {
      setBookingError(
        err instanceof Error ? err.message : "Could not create ~5.00x booking code.",
      );
    } finally {
      setBookingBusy(false);
    }
  }, [day, selectedLeague]);

  const handleCopyCode = useCallback(async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard blocked
    }
  }, []);

  const handleCopyPicks = useCallback(async () => {
    const combo = feed?.combo5Odds;
    if (!combo) return;
    const lines = [
      `BG Trained ~5.00x Ticket (${combo.totalOdds.toFixed(2)}x | Win ${combo.combinedWinPct}% / Loss ${combo.combinedLossPct}%)`,
      ...combo.legs.map(
        (l) => `• ${l.country} · ${l.homeTeam} vs ${l.awayTeam} — ${l.market}: ${l.selection} @ ${l.odds.toFixed(2)}`,
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedPicks(true);
      setTimeout(() => setCopiedPicks(false), 1800);
    } catch {
      // Clipboard blocked
    }
  }, [feed?.combo5Odds]);

  const openMatchDetail = useCallback(async (match: BetgramMatchSummary) => {
    setActiveMatch(match);
    setEventDetail(null);
    setEventError(null);
    setEventLoading(true);
    try {
      const detail = await fetchBetgramEventClient(match.id);
      setEventDetail(detail);
    } catch (err) {
      setEventError(
        err instanceof Error ? err.message : "Could not load extra markets.",
      );
    } finally {
      setEventLoading(false);
    }
  }, []);

  const filteredMatches = useMemo(() => {
    const list = feed?.matches ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (m) =>
        m.homeTeam.toLowerCase().includes(q) ||
        m.awayTeam.toLowerCase().includes(q) ||
        m.league.toLowerCase().includes(q) ||
        m.country.toLowerCase().includes(q),
    );
  }, [feed?.matches, query]);

  const groupedByDay = useMemo(() => {
    const map = new Map<string, BetgramMatchSummary[]>();
    for (const m of filteredMatches) {
      const key = m.dayLabel || "Upcoming";
      const arr = map.get(key) ?? [];
      arr.push(m);
      map.set(key, arr);
    }
    return [...map.entries()];
  }, [filteredMatches]);

  const status = feed?.status;
  const training = feed?.training;
  const combo = feed?.combo5Odds;

  return (
    <div className="min-h-screen bg-[#0B0E11] pb-24 text-[#EAECEF] lg:pb-12">
      <TradingHeader
        activeRoute="betgram"
        primaryAction={
          <button
            type="button"
            onClick={() => void loadFeed({ forceRefresh: true })}
            disabled={refreshing}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-1.5 font-mono text-[11px] font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B] disabled:opacity-60"
          >
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        }
      />

      <main className="mx-auto max-w-[1480px] space-y-4 px-3.5 pt-5 sm:px-6">
        {/* Clean Hero / Status */}
        <section className="rounded-2xl border border-[#2B3139] bg-[#161A1E] p-4 sm:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-xl font-bold tracking-tight text-[#EAECEF] sm:text-2xl">
                  BG Live Feed
                </h1>
                <span className="inline-flex items-center gap-1 rounded bg-[#0ECB81]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#0ECB81]">
                  <CheckCircle2 className="size-3" />
                  {status?.siteReachable ? `LIVE · ${status.totalListedFixtures} MATCHES` : "CHECKING"}
                </span>
                {training ? (
                  <span className="rounded bg-[#F0B90B]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#F0B90B] tabular-nums">
                    TRAINED · {training.totalMatches.toLocaleString()} REAL GAMES
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-[#848E9C] sm:text-sm">
                Full-memory Poisson &amp; Dixon-Coles training on {training ? `${training.seasons.join(", ")} across ${training.leaguesLoaded} leagues` : "real European match history"}.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowTraining((p) => !p)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2 font-mono text-[11px] font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B]"
              >
                Training Stats
                {showTraining ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </button>
              <a
                href="https://betgram.ng/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2 font-mono text-[11px] font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B] hover:text-[#F0B90B]"
              >
                Open betgram.ng
                <ExternalLink className="size-3.5" />
              </a>
            </div>
          </div>

          {/* Collapsible Training Stats */}
          {showTraining && training ? (
            <div className="mt-4 space-y-3 border-t border-[#2B3139] pt-4">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
                  <div className="font-mono text-[10px] text-[#848E9C]">UNSEEN TEST</div>
                  <div className="font-mono text-sm font-bold text-[#EAECEF] tabular-nums">
                    {training.testMatches.toLocaleString()} matches
                  </div>
                  <div className="font-mono text-[10px] text-[#848E9C] tabular-nums">
                    Log-loss {training.combinedLogLoss}
                  </div>
                </div>
                <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
                  <div className="font-mono text-[10px] text-[#848E9C]">OVER 2.5 TOP 10%</div>
                  <div className="font-mono text-sm font-bold text-[#0ECB81] tabular-nums">
                    {training.o25Top10Pct}%
                  </div>
                  <div className="font-mono text-[10px] text-[#848E9C] tabular-nums">
                    vs {training.o25BasePct}% base (+{training.o25Top10LiftPct}%)
                  </div>
                </div>
                <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
                  <div className="font-mono text-[10px] text-[#848E9C]">1H / FULL-TIME</div>
                  <div className="font-mono text-sm font-bold text-[#EAECEF] tabular-nums">
                    {training.htGoalSharePct}% 1H goals
                  </div>
                  <div className="font-mono text-[10px] text-[#848E9C] tabular-nums">
                    Home boost {training.homeBoost}x
                  </div>
                </div>
                <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
                  <div className="font-mono text-[10px] text-[#848E9C]">VIRTUAL STATUS</div>
                  <div className="flex items-center gap-1 font-mono text-sm font-bold text-[#F0B90B]">
                    <Clock className="size-3.5" />
                    {status?.virtualStatus === "live" ? "Live" : "Coming Soon"}
                  </div>
                  <div className="truncate font-mono text-[10px] text-[#848E9C]">
                    Games: {status?.liveGames.join(", ") || "None"}
                  </div>
                </div>
              </div>

              {training.patterns.length > 0 ? (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {training.patterns.slice(0, 8).map((p) => (
                    <div
                      key={p.id}
                      className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-[#EAECEF]">{p.label}</span>
                        <span
                          className={`font-mono text-[10px] font-bold tabular-nums ${
                            p.liftPct >= 5
                              ? "text-[#0ECB81]"
                              : p.liftPct >= 2.5
                                ? "text-[#F0B90B]"
                                : "text-[#848E9C]"
                          }`}
                        >
                          {p.liftPct >= 0 ? "+" : ""}
                          {p.liftPct}%
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-[#848E9C] tabular-nums">
                        {p.baseRatePct}% → {p.topBucketPct}% · {p.topTrait}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>

        {/* Simple Smart ~5.00x Combo Booking Card */}
        {combo ? (
          <section className="rounded-2xl border border-[#F0B90B]/35 bg-[#161A1E] p-4 sm:p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-display text-base font-bold text-[#EAECEF]">
                    <Ticket className="size-4 text-[#F0B90B]" />
                    Smart ~5.00x Ticket ({combo.legCount} Legs)
                  </span>
                  <span className="rounded bg-[#F0B90B]/15 px-2 py-0.5 font-mono text-xs font-bold text-[#F0B90B] tabular-nums">
                    {combo.totalOdds.toFixed(2)}x
                  </span>
                  <span className="font-mono text-xs font-semibold text-[#0ECB81] tabular-nums">
                    Win {combo.combinedWinPct}%
                  </span>
                  <span className="font-mono text-xs font-semibold text-[#F6465D] tabular-nums">
                    Loss {combo.combinedLossPct}%
                  </span>
                </div>
                <p className="text-[11px] text-[#848E9C]">
                  {combo.note} Fair odds: {combo.fairOdds.toFixed(2)}x.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyPicks()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2 font-mono text-xs font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B]"
                >
                  {copiedPicks ? <Check className="size-3.5 text-[#0ECB81]" /> : <Copy className="size-3.5" />}
                  {copiedPicks ? "Copied" : "Copy Picks"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleBook5Odds()}
                  disabled={bookingBusy}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#F0B90B] px-4 py-2 font-mono text-xs font-bold text-[#0B0E11] transition-opacity hover:opacity-90 disabled:opacity-60"
                >
                  <Ticket className="size-3.5" />
                  {bookingBusy ? "Booking…" : `Book ${combo.totalOdds.toFixed(2)}x Code`}
                </button>
              </div>
            </div>

            {/* Selected Legs Strip */}
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {combo.legs.map((leg) => (
                <div
                  key={leg.matchId}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[10px] text-[#848E9C]">
                      <span className="font-mono font-bold text-[#F0B90B]">{leg.country}</span> · {leg.league}
                    </div>
                    <div className="truncate text-xs font-semibold text-[#EAECEF]">
                      {leg.homeTeam} vs {leg.awayTeam}
                    </div>
                    <div className="font-mono text-[10px] tabular-nums">
                      <span className="text-[#EAECEF]">{leg.market}: {leg.selection}</span>{" "}
                      <span className="text-[#0ECB81]">· Win {leg.modelProbPct}%</span>{" "}
                      <span className="text-[#F6465D]">/ Loss {leg.lossPct}%</span>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-xs font-bold text-[#F0B90B] tabular-nums">
                    {leg.odds.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>

            {/* Live Booking Error */}
            {bookingError ? (
              <div className="mt-3 rounded-xl border border-[#F6465D]/40 bg-[#F6465D]/10 px-3.5 py-2.5 text-xs text-[#F6465D]">
                {bookingError}
              </div>
            ) : null}

            {/* Live Booking Result */}
            {bookingResult ? (
              <div className="mt-3 rounded-xl border border-[#0ECB81]/40 bg-[#0ECB81]/10 p-3.5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[10px] font-bold uppercase text-[#0ECB81]">
                        Live Share Code Ready
                      </span>
                      <span className="rounded bg-[#0B0E11] px-2.5 py-0.5 font-mono text-base font-bold tracking-wider text-[#F0B90B]">
                        {bookingResult.shareCode}
                      </span>
                      <span className="font-mono text-xs font-bold text-[#EAECEF] tabular-nums">
                        {bookingResult.totalOdds.toFixed(2)}x ({bookingResult.bookedLegs.length} legs)
                      </span>
                      <span className="font-mono text-[11px] tabular-nums">
                        <span className="text-[#0ECB81]">Win {bookingResult.combinedWinPct}%</span>
                        {" / "}
                        <span className="text-[#F6465D]">Loss {bookingResult.combinedLossPct}%</span>
                      </span>
                    </div>
                    <p className="text-[11px] text-[#EAECEF]/80">
                      {bookingResult.nativeBetgramNote}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyCode(bookingResult.shareCode)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-1.5 font-mono text-[11px] font-semibold text-[#EAECEF] hover:border-[#F0B90B]"
                    >
                      {copiedCode ? <Check className="size-3.5 text-[#0ECB81]" /> : <Copy className="size-3.5" />}
                      {copiedCode ? "Copied" : "Copy Code"}
                    </button>
                    {bookingResult.shareUrl ? (
                      <a
                        href={bookingResult.shareUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0ECB81] px-3 py-1.5 font-mono text-[11px] font-bold text-[#0B0E11]"
                      >
                        Load Code
                        <ExternalLink className="size-3.5" />
                      </a>
                    ) : null}
                  </div>
                </div>
                {bookingResult.unmatchedLegs.length > 0 ? (
                  <p className="mt-2 font-mono text-[10px] text-[#F0B90B]">
                    Skipped ({bookingResult.unmatchedLegs.length}):{" "}
                    {bookingResult.unmatchedLegs.map((u) => `${u.fixture} (${u.selection})`).join(", ")}
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Simple Filter Bar */}
        <section className="flex flex-col gap-3 rounded-2xl border border-[#2B3139] bg-[#161A1E] p-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[#2B3139] bg-[#0B0E11] p-0.5">
              {DAY_TABS.map((t) => {
                const active = !selectedLeague && day === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSelectedLeague("");
                      setDay(t.id);
                    }}
                    className={`cursor-pointer rounded-md px-3 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                      active
                        ? "bg-[#F0B90B] text-[#0B0E11]"
                        : "text-[#848E9C] hover:text-[#EAECEF]"
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            <select
              aria-label="Filter by league"
              value={selectedLeague}
              onChange={(e) => setSelectedLeague(e.target.value)}
              className="h-9 cursor-pointer rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 font-mono text-xs text-[#EAECEF] outline-none focus:border-[#F0B90B]"
            >
              <option value="">All Highlights ({feed?.matches.length ?? 0})</option>
              {(feed?.leagues ?? []).map((lg) => (
                <option key={lg.slug} value={lg.slug}>
                  {lg.country} · {lg.name} ({lg.matchCount})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="no-scrollbar flex items-center gap-1 overflow-x-auto rounded-lg border border-[#2B3139] bg-[#0B0E11] p-0.5">
              {MARKET_TABS.map((tab) => {
                const active = marketView === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMarketView(tab.id)}
                    className={`shrink-0 cursor-pointer rounded-md px-2.5 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                      active
                        ? "bg-[#2B3139] text-[#F0B90B]"
                        : "text-[#848E9C] hover:text-[#EAECEF]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#848E9C]" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search team or country..."
                className="h-9 w-full rounded-lg border border-[#2B3139] bg-[#0B0E11] pl-8 pr-3 text-xs text-[#EAECEF] placeholder-[#848E9C] outline-none focus:border-[#F0B90B] sm:w-56"
              />
            </div>
          </div>
        </section>

        {error ? (
          <div className="rounded-xl border border-[#F6465D]/40 bg-[#F6465D]/10 px-4 py-3 text-sm text-[#F6465D]">
            {error}
          </div>
        ) : null}

        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-20 animate-pulse rounded-xl border border-[#2B3139] bg-[#161A1E]"
              />
            ))}
          </div>
        ) : filteredMatches.length === 0 ? (
          <div className="rounded-2xl border border-[#2B3139] bg-[#161A1E] px-6 py-12 text-center">
            <p className="text-sm font-semibold text-[#EAECEF]">
              No matches found for this filter.
            </p>
            <p className="mt-1 text-xs text-[#848E9C]">
              Try switching to Highlights or picking another league.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {groupedByDay.map(([dayLabel, matches]) => (
              <section key={dayLabel} className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-[#F0B90B]">
                    {dayLabel}
                  </h2>
                  <span className="font-mono text-[11px] text-[#848E9C]">
                    {matches.length} {matches.length === 1 ? "match" : "matches"}
                  </span>
                </div>

                <div className="divide-y divide-[#2B3139] overflow-hidden rounded-2xl border border-[#2B3139] bg-[#161A1E]">
                  {matches.map((m) => {
                    const md = m.model?.trained ? m.model : null;
                    const highlight = md?.topSafePick ?? null;
                    return (
                      <article
                        key={m.id}
                        className="grid grid-cols-1 gap-3 p-3.5 transition-colors hover:bg-[#1E2329]/70 lg:grid-cols-[minmax(0,1.35fr)_minmax(260px,1fr)_195px_auto] lg:items-center lg:gap-4"
                      >
                        <div className="min-w-0 space-y-2">
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="rounded bg-[#F0B90B]/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#F0B90B]">
                              {m.country}
                            </span>
                            <span className="truncate text-[#848E9C]">{m.league}</span>
                            {m.kickoffTime ? (
                              <span className="font-mono text-[#848E9C] tabular-nums">
                                · {m.kickoffTime}
                              </span>
                            ) : null}
                            {md ? (
                              <span className="font-mono text-[10px] text-[#0ECB81] tabular-nums">
                                xG {md.lambdaHome}–{md.lambdaAway} · CS {md.topScore}
                              </span>
                            ) : null}
                          </div>

                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2">
                              <TeamCrest src={m.homeCrest} name={m.homeTeam} />
                              <span className="truncate text-sm font-semibold text-[#EAECEF]">
                                {m.homeTeam}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <TeamCrest src={m.awayCrest} name={m.awayTeam} />
                              <span className="truncate text-sm font-semibold text-[#EAECEF]">
                                {m.awayTeam}
                              </span>
                            </div>
                          </div>
                        </div>

                        <MarketCells match={m} view={marketView} />

                        {/* Trained Top Probability (honest Win % / Loss %) */}
                        <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
                          {highlight ? (
                            <>
                              <div className="flex items-center justify-between gap-2 text-[10px]">
                                <span className="truncate font-mono text-[#848E9C]">
                                  Trained · {highlight.label}
                                </span>
                                <span className="font-mono font-bold text-[#F0B90B] tabular-nums">
                                  {fmtOdds(highlight.odds)}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
                                <span className="font-semibold text-[#0ECB81]">
                                  Win {highlight.modelProbPct.toFixed(1)}%
                                </span>
                                <span className="text-[#F6465D]">
                                  Loss {highlight.lossPct.toFixed(1)}%
                                </span>
                              </div>
                            </>
                          ) : m.topPick ? (
                            <>
                              <div className="flex items-center justify-between gap-2 text-[10px]">
                                <span className="truncate font-mono text-[#848E9C]">
                                  Fair · {m.topPick.label}
                                </span>
                                <span className="font-mono font-bold text-[#F0B90B] tabular-nums">
                                  {fmtOdds(m.topPick.odds)}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
                                <span className="font-semibold text-[#0ECB81]">
                                  Win {m.topPick.winPct.toFixed(1)}%
                                </span>
                                <span className="text-[#F6465D]">
                                  Loss {m.topPick.lossPct.toFixed(1)}%
                                </span>
                              </div>
                            </>
                          ) : (
                            <span className="text-[11px] text-[#848E9C]">Prices pending</span>
                          )}
                        </div>

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => void openMatchDetail(m)}
                            className="cursor-pointer rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2 font-mono text-[11px] font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B] hover:text-[#F0B90B]"
                          >
                            +{m.marketsCount} Markets
                          </button>
                          <a
                            href={m.eventUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${m.homeTeam} vs ${m.awayTeam} on betgram.ng`}
                            className="inline-flex size-9 items-center justify-center rounded-lg border border-[#2B3139] bg-[#0B0E11] text-[#848E9C] transition-colors hover:border-[#F0B90B] hover:text-[#EAECEF]"
                          >
                            <ExternalLink className="size-3.5" />
                          </a>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}

            {feed ? (
              <p className="pt-1 text-center font-mono text-[10px] text-[#848E9C]">
                Green % = trained Poisson/Dixon-Coles probability from real league history. Gray % = vig-removed market baseline. Updated{" "}
                {new Date(feed.fetchedAt).toLocaleTimeString()}
              </p>
            ) : null}
          </div>
        )}
      </main>

      {/* Match Full Markets Drawer / Modal */}
      {activeMatch ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${activeMatch.homeTeam} vs ${activeMatch.awayTeam} markets`}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={() => setActiveMatch(null)}
        >
          <div
            className="flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-[#2B3139] bg-[#161A1E] shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#2B3139] px-5 py-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="rounded bg-[#F0B90B]/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#F0B90B]">
                    {activeMatch.country}
                  </span>
                  <span className="text-[#848E9C]">{activeMatch.league}</span>
                  {activeMatch.model?.trained ? (
                    <span className="font-mono text-[10px] text-[#0ECB81] tabular-nums">
                      xG {activeMatch.model.lambdaHome}–{activeMatch.model.lambdaAway} · Sample {activeMatch.model.homeMatches}/{activeMatch.model.awayMatches}
                    </span>
                  ) : null}
                </div>
                <h2 className="mt-1 truncate text-base font-bold text-[#EAECEF] sm:text-lg">
                  {activeMatch.homeTeam} vs {activeMatch.awayTeam}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveMatch(null)}
                aria-label="Close markets"
                className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
              {eventLoading ? (
                <div className="space-y-3">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-24 animate-pulse rounded-xl border border-[#2B3139] bg-[#0B0E11]"
                    />
                  ))}
                </div>
              ) : eventError ? (
                <div className="rounded-xl border border-[#F6465D]/40 bg-[#F6465D]/10 px-4 py-3 text-sm text-[#F6465D]">
                  {eventError}
                </div>
              ) : eventDetail && eventDetail.markets.length > 0 ? (
                eventDetail.markets.map((group) => (
                  <div
                    key={group.name}
                    className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-[#EAECEF]">{group.name}</h3>
                      {typeof group.marginPct === "number" ? (
                        <span className="font-mono text-[10px] text-[#848E9C] tabular-nums">
                          Margin {group.marginPct.toFixed(1)}%
                        </span>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {group.outcomes.map((o) => (
                        <div
                          key={o.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-[11px] font-medium text-[#EAECEF]">
                              {o.label}
                            </div>
                            <div className="font-mono text-[9px] text-[#848E9C] tabular-nums">
                              Fair {fmtPct(o.fairPct)}
                            </div>
                          </div>
                          <span className="font-mono text-xs font-bold text-[#F0B90B] tabular-nums">
                            {fmtOdds(o.price)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              ) : (
                <p className="py-8 text-center text-sm text-[#848E9C]">
                  No extra markets returned for this fixture yet.
                </p>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[#2B3139] px-5 py-3">
              <span className="font-mono text-[10px] text-[#848E9C]">
                {eventDetail ? `${eventDetail.marketCount} live markets` : "Loading…"}
              </span>
              <a
                href={activeMatch.eventUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#F0B90B] px-3.5 py-2 font-mono text-xs font-bold text-[#0B0E11] transition-opacity hover:opacity-90"
              >
                Open on betgram.ng
                <ExternalLink className="size-3.5" />
              </a>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
