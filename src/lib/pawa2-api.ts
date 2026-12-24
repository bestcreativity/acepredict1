export interface Pawa2LobbyGame {
  id: number;
  name: string;
  provider: string;
  providerGameId: string;
  thumbnailUrl: string;
  launchPageUrl: string;
  isPrimary: boolean;
}

export interface Pawa2FeedProbe {
  realLaunchStatus: number | null;
  realLaunchCode: string;
  demoLaunchStatus: number | null;
  demoLaunchCode: string;
  hasPublicOddsFeed: false;
  hasPublicResultsFeed: false;
}

export interface Pawa2StatusResponse {
  fetchedAtIso: string;
  sourceName: string;
  lobbyUrl: string;
  totalLobbyGames: number;
  providerSummary: string[];
  primaryGame: Pawa2LobbyGame | null;
  kironGames: Pawa2LobbyGame[];
  feedProbe: Pawa2FeedProbe;
  stale: boolean;
}

export async function fetchPawa2StatusClient(
  forceRefresh = false,
): Promise<Pawa2StatusResponse> {
  const qs = forceRefresh ? "?refresh=1" : "";
  const res = await fetch(`/api/pawa-2${qs}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || "Could not load PAWA 2 status.");
  }
  return (await res.json()) as Pawa2StatusResponse;
}
