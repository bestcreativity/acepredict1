import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  ExternalLink,
  Lock,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { TradingHeader } from "@/components/layout/TradingHeader";
import {
  fetchPawa2StatusClient,
  type Pawa2StatusResponse,
} from "@/lib/pawa2-api";

const PRIMARY_URL =
  "https://www.betpawa.ng/virtual-lobby/game/127243?redirectBack=%2Fvirtual-lobby%2Fcategory%2Fpopular";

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

function formatProbeLabel(code: string): string {
  if (code === "REAL_MODE_FOR_LOGGED_IN_USER_ONLY") return "Login required";
  if (code === "UNKNOWN") return "Guest demo blocked";
  if (code === "OK") return "Available";
  return "Unavailable";
}

export function Pawa2Workspace() {
  const [data, setData] = useState<Pawa2StatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetchPawa2StatusClient(forceRefresh);
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not check PAWA 2 status.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus(false);
  }, [loadStatus]);

  const primary = data?.primaryGame ?? null;

  return (
    <div className="min-h-screen bg-[#0B0E11] pb-20 text-[#EAECEF] lg:pb-10">
      <TradingHeader
        activeRoute="pawa-2"
        primaryAction={
          <button
            type="button"
            onClick={() => void loadStatus(true)}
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
        {/* Top Primary Game Card */}
        <section className="overflow-hidden rounded-lg border border-[#2B3139] bg-[#181A20]">
          <div className="grid gap-5 p-4 sm:p-6 md:grid-cols-[260px_1fr] md:items-center">
            <div className="relative aspect-[16/10] overflow-hidden rounded border border-[#2B3139] bg-[#0B0E11]">
              {primary?.thumbnailUrl ? (
                <img
                  src={primary.thumbnailUrl}
                  alt={primary.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center font-mono text-xs text-[#848E9C]">
                  {loading ? "Loading thumbnail..." : "VIRTUAL LEAGUE"}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded bg-[#2B3139] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#F0B90B]">
                  <Lock className="size-3" />
                  Private Launcher
                </span>
                <span className="font-mono text-[11px] text-[#848E9C]">
                  ID 127243 · Provider: {(primary?.provider || "kiron").toUpperCase()}
                </span>
                {data?.fetchedAtIso ? (
                  <span className="font-mono text-[11px] text-[#848E9C]">
                    · Checked {formatClock(data.fetchedAtIso)}
                  </span>
                ) : null}
              </div>

              <h1 className="font-display text-2xl font-bold tracking-tight text-[#EAECEF]">
                PAWA 2 — {primary?.name || "VIRTUAL LEAGUE"}
              </h1>

              <p className="max-w-2xl text-sm leading-relaxed text-[#B7BDC6]">
                This lobby game runs inside a signed-in Kiron session with no public
                match schedule, live prices, or past results feed. Live predictions
                are turned off here so nothing is guessed or fabricated.
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <a
                  href={primary?.launchPageUrl || PRIMARY_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-2 rounded bg-[#F0B90B] px-4 font-mono text-xs font-bold text-[#0B0E11] transition-colors hover:bg-[#F8D12F]"
                >
                  <span>Open Virtual League</span>
                  <ExternalLink className="size-3.5" />
                </a>

                <Link
                  to="/virtual-desk"
                  className="inline-flex h-9 items-center gap-1.5 rounded border border-[#2B3139] bg-[#1E2329] px-3.5 font-mono text-xs font-semibold text-[#EAECEF] transition-colors hover:border-[#474D57] hover:bg-[#2B3139]"
                >
                  <span>Open Virtual Lab (Live Feed)</span>
                  <ArrowRight className="size-3.5" />
                </Link>

                <Link
                  to="/spv-lab"
                  className="inline-flex h-9 items-center gap-1.5 rounded border border-[#2B3139] bg-[#1E2329] px-3.5 font-mono text-xs font-semibold text-[#EAECEF] transition-colors hover:border-[#474D57] hover:bg-[#2B3139]"
                >
                  <span>Open SPV Lab</span>
                  <ArrowRight className="size-3.5" />
                </Link>
              </div>
            </div>
          </div>

          {/* Live Access Check Strip */}
          <div className="grid divide-y divide-[#2B3139] border-t border-[#2B3139] bg-[#12151A] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="px-4 py-3">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#848E9C]">
                Public Match & Odds Feed
              </div>
              <div className="mt-1 flex items-center gap-1.5 font-mono text-xs font-semibold text-[#F6465D]">
                <ShieldAlert className="size-3.5" />
                <span>Not exposed</span>
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#848E9C]">
                Live Session Launch
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-[#EAECEF]">
                {loading
                  ? "Checking..."
                  : formatProbeLabel(data?.feedProbe.realLaunchCode || "UNAVAILABLE")}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#848E9C]">
                Guest Demo Launch
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-[#EAECEF]">
                {loading
                  ? "Checking..."
                  : formatProbeLabel(data?.feedProbe.demoLaunchCode || "UNAVAILABLE")}
              </div>
            </div>
          </div>
        </section>

        {error ? (
          <div className="rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 px-4 py-3 text-sm text-[#F6465D]">
            {error}
          </div>
        ) : null}

        {/* Real Kiron Lobby Catalog */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-[#EAECEF]">
                Kiron Games in Pawa Virtual Lobby
              </h2>
              <p className="text-xs text-[#848E9C]">
                Live catalog entries directly from the lobby API
                {data?.totalLobbyGames ? ` (${data.totalLobbyGames} total games listed)` : ""}.
                Each opens on Pawa inside a signed-in session.
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(data?.kironGames ?? []).map((game) => (
              <a
                key={game.id}
                href={game.launchPageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`group overflow-hidden rounded-lg border bg-[#181A20] transition-colors hover:border-[#F0B90B]/60 ${
                  game.isPrimary ? "border-[#F0B90B]/50" : "border-[#2B3139]"
                }`}
              >
                <div className="relative aspect-[16/9] overflow-hidden bg-[#0B0E11]">
                  {game.thumbnailUrl ? (
                    <img
                      src={game.thumbnailUrl}
                      alt={game.name}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                    />
                  ) : null}
                  {game.isPrimary ? (
                    <span className="absolute left-2 top-2 rounded bg-[#F0B90B] px-2 py-0.5 font-mono text-[10px] font-bold text-[#0B0E11]">
                      PAWA 2
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center justify-between gap-2 p-3">
                  <div className="min-w-0">
                    <div className="truncate font-display text-sm font-semibold text-[#EAECEF]">
                      {game.name}
                    </div>
                    <div className="font-mono text-[10px] text-[#848E9C]">
                      ID {game.id} · {game.provider.toUpperCase()}
                    </div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-semibold text-[#F0B90B]">
                    Open
                    <ExternalLink className="size-3" />
                  </span>
                </div>
              </a>
            ))}
          </div>

          {!loading && (data?.kironGames?.length ?? 0) === 0 ? (
            <div className="rounded-lg border border-[#2B3139] bg-[#181A20] px-4 py-6 text-center text-sm text-[#848E9C]">
              No Kiron games returned from the lobby right now. Tap Refresh to check again.
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
}
