import {
  fetchFullEventMarkets,
  getSportyBetEventPool,
  postSportyBetShare,
  refreshSportyBetLiveEvents,
  teamSimilarity,
  type SportyBetEvent,
  type SportyBetMarket,
} from "./sportybet-service.ts";
import {
  fetchBet9jaEvents,
  fetchBet9jaFullMarkets,
  postBet9jaBookABet,
  type Bet9jaEvent,
} from "./bet9ja-service.ts";
import {
  fetchBetPawaEvents,
  fetchBetPawaFullMarkets,
  postBetPawaBookingCode,
  type BetPawaEvent,
  type BetPawaMarket,
} from "./betpawa-service.ts";
import {
  fetch1xBetEvents,
  fetch1xBetFullOdds,
  formatXbUrl,
  parseBpOdd,
  parseSbOdd,
  parseXbOdd,
  type BookmakerName,
  type OneXBetEvent,
  type OneXBetOddItem,
} from "./surebet-service.ts";
import {
  getDefaultTodayWindow,
  isExchangeEventTodayOrLive,
  isKickoffTodayOrLive,
  type TodayWindow,
} from "./today-filter.ts";

export interface VipCandidateInput {
  id: string;
  homeTeam: string;
  awayTeam: string;
  leagueName?: string;
  market: string;
  selection: string;
  confidencePct?: number;
  isLive?: boolean;
  kickoffIso?: string;
  kickoffDisplay?: string;
}

export interface VipBookedLeg {
  pickId: string;
  fixture: string;
  marketLabel: string;
  outcomeLabel: string;
  odds: number;
  confidencePct: number;
  playUrl?: string;
  mobileUrl?: string;
}

export interface VipExchangeTicket {
  bookmaker: BookmakerName;
  status: "booked" | "direct-link" | "unavailable";
  shareCode: string | null;
  shareUrl: string | null;
  mobileUrl: string | null;
  totalOdds: string;
  stakeNgn: number;
  legsCount: number;
  legs: VipBookedLeg[];
  skipped: Array<{ fixture: string; reason: string }>;
  error: string | null;
}

export interface VipAllExchangesResponse {
  sourcePage: string;
  requestedCount: number;
  stakeNgn: number;
  readyExchangesCount: number;
  codesCount: number;
  tickets: VipExchangeTicket[];
  generatedAt: string;
}

type SideKind = "home" | "draw" | "away";

type SelectionIntent =
  | { kind: "ML"; side: SideKind }
  | { kind: "DC"; dc: "1X" | "12" | "X2" }
  | { kind: "OU"; direction: "over" | "under"; line: number; halfTime: boolean }
  | { kind: "BTTS"; yes: boolean }
  | { kind: "DNB"; side: "home" | "away" }
  | { kind: "AH"; side: "home" | "away"; line: number; halfTime: boolean }
  | { kind: "HTFT"; ht: SideKind; ft: SideKind }
  | { kind: "WIN_GG"; side: "home" | "away" }
  | { kind: "WIN_OVER"; side: "home" | "away"; direction: "over" | "under"; line: number }
  | { kind: "DC_OU"; dc: "1X" | "12" | "X2"; direction: "over" | "under"; line: number }
  | { kind: "DC_GG"; dc: "1X" | "12" | "X2"; yes: boolean }
  | { kind: "CS"; homeGoals: number; awayGoals: number }
  | { kind: "CORNERS_OU"; direction: "over" | "under"; line: number }
  | { kind: "CORNERS_1X2"; side: SideKind }
  | { kind: "CARDS_OU"; direction: "over" | "under"; line: number };

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function normalizeFixtureKey(home: string, away: string): string {
  const norm = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\b(fc|sc|ac|cf|afc)\b/g, " ")
      .replace(/[^a-z0-9]+/g, "")
      .trim();
  return `${norm(home)}|${norm(away)}`;
}

function detectSide(
  text: string,
  homeTeam: string,
  awayTeam: string,
): SideKind {
  const lower = text.toLowerCase();
  const hSim = teamSimilarity(text, homeTeam);
  const aSim = teamSimilarity(text, awayTeam);
  if (aSim > hSim && aSim >= 0.45) return "away";
  if (hSim > aSim && hSim >= 0.45) return "home";
  if (/\baway\b|\(2\)|\b2\b/.test(lower) && !/\bhome\b/.test(lower)) return "away";
  if (/\bdraw\b|\(x\)|\bx\b/.test(lower) && !/\bhome\b|\baway\b/.test(lower)) {
    return "draw";
  }
  return "home";
}

function parseLineNum(text: string): number | null {
  const m = text.match(/([+-]?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const v = parseFloat(m[1]);
  return Number.isFinite(v) ? v : null;
}

export function parseSelectionIntent(pick: VipCandidateInput): SelectionIntent {
  const mLower = (pick.market || "").toLowerCase();
  const sLower = (pick.selection || "").toLowerCase();
  const combined = `${mLower} ${sLower}`;

  // 0. Corners & Cards / Bookings
  if (mLower.includes("corner") || sLower.includes("corner")) {
    if (/\b(over|under)\b/i.test(sLower)) {
      const isUnder = /\bunder\b/i.test(sLower);
      const line = parseLineNum(pick.selection) ?? 9.5;
      return { kind: "CORNERS_OU", direction: isUnder ? "under" : "over", line };
    }
    return { kind: "CORNERS_1X2", side: detectSide(pick.selection, pick.homeTeam, pick.awayTeam) };
  }

  if (mLower.includes("card") || mLower.includes("booking") || sLower.includes("card") || sLower.includes("booking")) {
    const isUnder = /\bunder\b/i.test(sLower);
    const plusMatch = sLower.match(/(\d+)\s*\+/);
    const line = plusMatch ? Math.max(0.5, Number(plusMatch[1]) - 0.5) : (parseLineNum(pick.selection) ?? 3.5);
    return { kind: "CARDS_OU", direction: isUnder ? "under" : "over", line };
  }

  // 1. Double Chance & Over/Under or Double Chance & GG
  if ((/\b(1x|x2|12)\b/i.test(sLower) || mLower.includes("dc &") || mLower.includes("double chance &")) && (sLower.includes("&") || mLower.includes("&"))) {
    const dc: "1X" | "12" | "X2" = sLower.includes("x2") ? "X2" : sLower.includes("12") ? "12" : "1X";
    if (/\b(gg|ng|btts|yes|no)\b/i.test(sLower)) {
      const isNo = /\b(ng|no)\b/i.test(sLower) && !/\b(gg|yes)\b/i.test(sLower);
      return { kind: "DC_GG", dc, yes: !isNo };
    }
    const isUnder = /\bunder\b/i.test(sLower);
    const line = parseLineNum(pick.selection.split("&")[1] ?? pick.selection) ?? 1.5;
    return { kind: "DC_OU", dc, direction: isUnder ? "under" : "over", line };
  }

  // 1b. Win & GG
  if (sLower.includes("& gg") || mLower.includes("win & gg")) {
    const side = detectSide(pick.selection, pick.homeTeam, pick.awayTeam);
    return { kind: "WIN_GG", side: side === "away" ? "away" : "home" };
  }

  // 2. Win & Over / Win & Under
  if (sLower.includes("& over") || sLower.includes("& under") || mLower.includes("win & over")) {
    const side = detectSide(pick.selection, pick.homeTeam, pick.awayTeam);
    const isUnder = sLower.includes("& under");
    const line = parseLineNum(pick.selection.split("&")[1] ?? pick.selection) ?? 1.5;
    return {
      kind: "WIN_OVER",
      side: side === "away" ? "away" : "home",
      direction: isUnder ? "under" : "over",
      line,
    };
  }

  // 3. HT/FT
  const htftShort = pick.selection.match(
    /^\s*(?:ht\/ft\s*:?\s*)?(home|draw|away|1|x|2)\s*\/\s*(home|draw|away|1|x|2)\s*$/i,
  );
  if (htftShort || mLower.includes("ht/ft") || sLower.includes("ht/ft")) {
    const cleaned = pick.selection
      .replace(/^ht\/ft\s*:?\s*/i, "")
      .trim()
      .toLowerCase();
    const parts = cleaned.split("/").map((p) => p.trim());
    const toSide = (tok: string): SideKind => {
      if (tok === "2" || tok.includes("away")) return "away";
      if (tok === "x" || tok.includes("draw")) return "draw";
      return "home";
    };
    if (parts.length >= 2) {
      return { kind: "HTFT", ht: toSide(parts[0]), ft: toSide(parts[1]) };
    }
  }

  // 4. Double Chance
  if (
    mLower.includes("double chance") ||
    /\b(1x|x2|12)\b/i.test(sLower) ||
    sLower.includes("or draw") ||
    sLower.includes("home or away")
  ) {
    if (sLower.includes("x2") || sLower.includes("draw or away") || sLower.includes("draw or " + pick.awayTeam.toLowerCase())) {
      return { kind: "DC", dc: "X2" };
    }
    if (sLower.includes("12") || sLower.includes("home or away")) {
      return { kind: "DC", dc: "12" };
    }
    if (sLower.includes("1x") || sLower.includes("or draw")) {
      const side = detectSide(pick.selection, pick.homeTeam, pick.awayTeam);
      return { kind: "DC", dc: side === "away" ? "X2" : "1X" };
    }
  }

  // 5. BTTS (GG / NG)
  if (
    mLower.includes("btts") ||
    mLower.includes("gg/ng") ||
    mLower.includes("both teams") ||
    /\b(gg|ng)\b/i.test(sLower)
  ) {
    const isNo =
      /\b(no|ng)\b/i.test(sLower) && !/\b(yes|gg)\b/i.test(sLower);
    return { kind: "BTTS", yes: !isNo };
  }

  // 6. Draw No Bet
  if (mLower.includes("draw no bet") || mLower === "dnb" || /\bdnb\b/i.test(sLower)) {
    const side = detectSide(pick.selection, pick.homeTeam, pick.awayTeam);
    return { kind: "DNB", side: side === "away" ? "away" : "home" };
  }

  // 7. Over / Under
  if (
    /\b(over|under)\b/i.test(sLower) ||
    mLower.includes("total") ||
    mLower.includes("o/u") ||
    mLower.includes("over/under")
  ) {
    const isUnder = /\bunder\b/i.test(sLower);
    const halfTime = /\b(1h|ht|half time|1st half)\b/i.test(combined);
    const line = parseLineNum(pick.selection) ?? parseLineNum(pick.market) ?? (halfTime ? 0.5 : 2.5);
    return {
      kind: "OU",
      direction: isUnder ? "under" : "over",
      line,
      halfTime,
    };
  }

  // 8. Asian Handicap
  if (
    mLower.includes("handicap") ||
    mLower.includes("ah") ||
    /\bah\b/i.test(sLower) ||
    /[+-]\d+(?:\.\d+)?/.test(sLower)
  ) {
    const halfTime = /\b(1h|ht|half time|1st half)\b/i.test(combined);
    const clean = pick.selection.replace(/^1h\s+/i, "");
    const side = detectSide(clean, pick.homeTeam, pick.awayTeam);
    const lineMatch =
      clean.match(/([+-]?\d+(?:\.\d+)?)\s*ah/i) ??
      clean.match(/([+-]\d+(?:\.\d+)?)/) ??
      pick.market.match(/([+-]?\d+(?:\.\d+)?)/);
    const line = lineMatch ? parseFloat(lineMatch[1]) : 0;
    if (Number.isFinite(line) && Math.abs(line) < 0.01) {
      return { kind: "DNB", side: side === "away" ? "away" : "home" };
    }
    return {
      kind: "AH",
      side: side === "away" ? "away" : "home",
      line: Number.isFinite(line) ? line : -0.5,
      halfTime,
    };
  }

  // 9. Correct Score -> Exact Correct Score intent
  const cs = pick.selection.match(/(\d+)\s*[-:]\s*(\d+)/);
  if (cs && (mLower.includes("correct score") || sLower.includes("correct score") || /^\s*\d+\s*[-:]\s*\d+\s*$/.test(sLower))) {
    return { kind: "CS", homeGoals: Number(cs[1]), awayGoals: Number(cs[2]) };
  }

  // 10. Default Moneyline 1X2
  return { kind: "ML", side: detectSide(pick.selection, pick.homeTeam, pick.awayTeam) };
}

function findBestByTeams<T>(
  homeTeam: string,
  awayTeam: string,
  list: T[],
  getTeams: (item: T) => [string, string],
): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const item of list) {
    const [h, a] = getTeams(item);
    const hSim = teamSimilarity(homeTeam, h);
    const aSim = teamSimilarity(awayTeam, a);
    if (hSim >= 0.62 && aSim >= 0.62) {
      const comb = hSim + aSim;
      if (comb > bestScore) {
        bestScore = comb;
        best = item;
      }
    }
  }
  return best;
}

function mapIntentSportyBet(
  intent: SelectionIntent,
  event: SportyBetEvent,
  markets: SportyBetMarket[],
  pick: VipCandidateInput,
): {
  marketId: string;
  outcomeId: string;
  specifier: string;
  marketLabel: string;
  outcomeLabel: string;
  odds: number;
} | null {
  const tryMl = (side: SideKind) => {
    const outId = side === "away" ? "3" : side === "draw" ? "2" : "1";
    const parsed = parseSbOdd(markets, "1", outId);
    if (!parsed) return null;
    return {
      marketId: "1",
      outcomeId: outId,
      specifier: parsed.specifier,
      marketLabel: parsed.marketDesc || "1X2",
      outcomeLabel: parsed.outcomeDesc,
      odds: parsed.odds,
    };
  };

  const tryDc = (dc: "1X" | "12" | "X2") => {
    const outId = dc === "1X" ? "9" : dc === "12" ? "10" : "11";
    const parsed = parseSbOdd(markets, "10", outId);
    if (!parsed) return null;
    return {
      marketId: "10",
      outcomeId: outId,
      specifier: parsed.specifier,
      marketLabel: parsed.marketDesc || "Double Chance",
      outcomeLabel: parsed.outcomeDesc,
      odds: parsed.odds,
    };
  };

  if (intent.kind === "ML") return tryMl(intent.side);
  if (intent.kind === "DC") return tryDc(intent.dc);

  if (intent.kind === "OU") {
    const mktId = intent.halfTime ? "68" : "18";
    const outId = intent.direction === "under" ? "13" : "12";
    const exact = parseSbOdd(markets, mktId, outId, `total=${intent.line}`);
    if (exact) {
      return {
        marketId: mktId,
        outcomeId: outId,
        specifier: exact.specifier,
        marketLabel: exact.marketDesc,
        outcomeLabel: exact.outcomeDesc,
        odds: exact.odds,
      };
    }
    // Nearest half-line match
    let best: { mk: SportyBetMarket; odds: number; diff: number; desc: string } | null = null;
    for (const m of markets) {
      if (String(m.id) !== mktId || (m.status != null && m.status !== 0)) continue;
      const specMatch = (m.specifier ?? "").match(/total=([0-9.]+)/i);
      if (!specMatch) continue;
      const line = parseFloat(specMatch[1]);
      const parsed = parseSbOdd([m], mktId, outId);
      if (!parsed) continue;
      const diff = Math.abs(line - intent.line);
      if (!best || diff < best.diff) {
        best = { mk: m, odds: parsed.odds, diff, desc: parsed.outcomeDesc };
      }
    }
    if (best) {
      return {
        marketId: mktId,
        outcomeId: outId,
        specifier: best.mk.specifier ?? "",
        marketLabel: best.mk.desc,
        outcomeLabel: best.desc,
        odds: best.odds,
      };
    }
    return null;
  }

  if (intent.kind === "BTTS") {
    const outId = intent.yes ? "74" : "76";
    const parsed = parseSbOdd(markets, "29", outId);
    if (!parsed) return null;
    return {
      marketId: "29",
      outcomeId: outId,
      specifier: parsed.specifier,
      marketLabel: parsed.marketDesc || "GG/NG",
      outcomeLabel: parsed.outcomeDesc,
      odds: parsed.odds,
    };
  }

  if (intent.kind === "DNB") {
    const outId = intent.side === "away" ? "5" : "4";
    const parsed = parseSbOdd(markets, "11", outId);
    if (parsed) {
      return {
        marketId: "11",
        outcomeId: outId,
        specifier: parsed.specifier,
        marketLabel: parsed.marketDesc || "Draw No Bet",
        outcomeLabel: parsed.outcomeDesc,
        odds: parsed.odds,
      };
    }
    return tryDc(intent.side === "away" ? "X2" : "1X") ?? tryMl(intent.side);
  }

  if (intent.kind === "AH") {
    const mktId = intent.halfTime ? "66" : "16";
    const outId = intent.side === "away" ? "1715" : "1714";
    const hcpSpec = intent.side === "home" ? intent.line : -intent.line;
    const exact = parseSbOdd(markets, mktId, outId, `hcp=${hcpSpec}`);
    if (exact) {
      return {
        marketId: mktId,
        outcomeId: outId,
        specifier: exact.specifier,
        marketLabel: exact.marketDesc,
        outcomeLabel: exact.outcomeDesc,
        odds: exact.odds,
      };
    }
    return intent.line >= 0.25
      ? tryDc(intent.side === "away" ? "X2" : "1X")
      : tryMl(intent.side);
  }

  if (intent.kind === "HTFT") {
    const targetNorm = `${intent.ht}/${intent.ft}`;
    const m47 = markets.find(
      (mk) => String(mk.id) === "47" && (mk.status == null || mk.status === 0),
    );
    if (m47) {
      const out = (m47.outcomes ?? []).find((o) => {
        if (o.isActive != null && o.isActive !== 1) return false;
        return o.desc.toLowerCase().replace(/\s+/g, "") === targetNorm;
      });
      if (out) {
        const val = parseFloat(String(out.odds));
        if (Number.isFinite(val) && val > 1.01) {
          return {
            marketId: "47",
            outcomeId: String(out.id),
            specifier: m47.specifier ?? "",
            marketLabel: m47.desc || "HT/FT",
            outcomeLabel: out.desc,
            odds: round3(val),
          };
        }
      }
    }
    return tryMl(intent.ft);
  }

  if (intent.kind === "WIN_GG") {
    const outId = intent.side === "away" ? "86" : "78";
    const parsed = parseSbOdd(markets, "35", outId);
    if (parsed) {
      return {
        marketId: "35",
        outcomeId: outId,
        specifier: parsed.specifier,
        marketLabel: parsed.marketDesc || "1X2 & GG/NG",
        outcomeLabel: parsed.outcomeDesc,
        odds: parsed.odds,
      };
    }
    return tryMl(intent.side);
  }

  if (intent.kind === "WIN_OVER") {
    const outId =
      intent.direction === "under"
        ? (intent.side === "away" ? "802" : "794")
        : (intent.side === "away" ? "804" : "796");
    const parsed = parseSbOdd(markets, "37", outId, `total=${intent.line}`);
    if (parsed) {
      return {
        marketId: "37",
        outcomeId: outId,
        specifier: parsed.specifier,
        marketLabel: parsed.marketDesc || "1X2 & O/U",
        outcomeLabel: parsed.outcomeDesc,
        odds: parsed.odds,
      };
    }
    return tryMl(intent.side);
  }

  if (intent.kind === "DC_OU") {
    const outId =
      intent.direction === "over"
        ? (intent.dc === "1X" ? "1727" : intent.dc === "12" ? "1728" : "1729")
        : (intent.dc === "1X" ? "1724" : intent.dc === "12" ? "1725" : "1726");
    const parsed = parseSbOdd(markets, "547", outId, `total=${intent.line}`);
    if (parsed) {
      return {
        marketId: "547",
        outcomeId: outId,
        specifier: parsed.specifier,
        marketLabel: parsed.marketDesc || "DC & O/U",
        outcomeLabel: parsed.outcomeDesc,
        odds: parsed.odds,
      };
    }
    return tryDc(intent.dc);
  }

  if (intent.kind === "DC_GG") {
    const outId = intent.yes
      ? (intent.dc === "1X" ? "1718" : intent.dc === "12" ? "1720" : "1722")
      : (intent.dc === "1X" ? "1719" : intent.dc === "12" ? "1721" : "1723");
    const parsed = parseSbOdd(markets, "546", outId);
    if (parsed) {
      return {
        marketId: "546",
        outcomeId: outId,
        specifier: parsed.specifier,
        marketLabel: parsed.marketDesc || "DC & GG/NG",
        outcomeLabel: parsed.outcomeDesc,
        odds: parsed.odds,
      };
    }
    return tryDc(intent.dc);
  }

  if (intent.kind === "CS") {
    const targetScore = `${intent.homeGoals}:${intent.awayGoals}`;
    const m45 = markets.find(
      (mk) => String(mk.id) === "45" && (mk.status == null || mk.status === 0),
    );
    const out = m45?.outcomes?.find(
      (o) => (o.isActive == null || o.isActive === 1) && o.desc.trim() === targetScore,
    );
    if (m45 && out) {
      const val = parseFloat(String(out.odds));
      if (Number.isFinite(val) && val > 1.01) {
        return {
          marketId: "45",
          outcomeId: String(out.id),
          specifier: m45.specifier ?? "",
          marketLabel: m45.desc || "Correct Score",
          outcomeLabel: out.desc,
          odds: round3(val),
        };
      }
    }
    return null;
  }

  if (intent.kind === "CORNERS_OU") {
    const outId = intent.direction === "under" ? "13" : "12";
    const exact = parseSbOdd(markets, "166", outId, `total=${intent.line}`);
    if (exact) {
      return {
        marketId: "166",
        outcomeId: outId,
        specifier: exact.specifier,
        marketLabel: exact.marketDesc || "Corners O/U",
        outcomeLabel: exact.outcomeDesc,
        odds: exact.odds,
      };
    }
    return null;
  }

  if (intent.kind === "CORNERS_1X2") {
    const outId = intent.side === "away" ? "3" : intent.side === "draw" ? "2" : "1";
    const parsed = parseSbOdd(markets, "162", outId);
    if (parsed) {
      return {
        marketId: "162",
        outcomeId: outId,
        specifier: parsed.specifier,
        marketLabel: parsed.marketDesc || "Corners 1X2",
        outcomeLabel: parsed.outcomeDesc,
        odds: parsed.odds,
      };
    }
    return null;
  }

  if (intent.kind === "CARDS_OU") {
    const neededMin = Math.ceil(intent.line);
    const mCards = markets.find(
      (mk) => String(mk.id) === "800063" && (mk.status == null || mk.status === 0),
    );
    if (mCards && intent.direction === "over") {
      const out = mCards.outcomes?.find(
        (o) =>
          (o.isActive == null || o.isActive === 1) &&
          new RegExp(`^${neededMin}\\+$`).test(o.desc.trim()),
      );
      if (out) {
        const val = parseFloat(String(out.odds));
        if (Number.isFinite(val) && val > 1.01) {
          return {
            marketId: "800063",
            outcomeId: String(out.id),
            specifier: mCards.specifier ?? "",
            marketLabel: mCards.desc || "Match Cards",
            outcomeLabel: `${out.desc} Cards`,
            odds: round3(val),
          };
        }
      }
    }
    return null;
  }

  void event;
  void pick;
  return null;
}

function mapIntentBetPawa(
  intent: SelectionIntent,
  markets: BetPawaMarket[],
  ev: BetPawaEvent,
): {
  priceId: string;
  marketLabel: string;
  outcomeLabel: string;
  odds: number;
} | null {
  const tryMl = (side: SideKind) => {
    const typeId = side === "away" ? "3746" : side === "draw" ? "3745" : "3744";
    const parsed = parseBpOdd(markets, "3743", typeId);
    if (!parsed) return null;
    const outcomeLabel =
      side === "away"
        ? `Away (${ev.awayTeam})`
        : side === "draw"
          ? "Draw (X)"
          : `Home (${ev.homeTeam})`;
    return {
      priceId: parsed.priceId,
      marketLabel: "1X2",
      outcomeLabel,
      odds: parsed.odds,
    };
  };

  const tryDc = (dc: "1X" | "12" | "X2") => {
    const typeId = dc === "1X" ? "4694" : dc === "12" ? "4696" : "4695";
    const parsed = parseBpOdd(markets, "4693", typeId);
    if (!parsed) return null;
    return {
      priceId: parsed.priceId,
      marketLabel: "Double Chance",
      outcomeLabel: dc,
      odds: parsed.odds,
    };
  };

  if (intent.kind === "ML") return tryMl(intent.side);
  if (intent.kind === "DC") return tryDc(intent.dc);

  if (intent.kind === "OU" && !intent.halfTime) {
    const typeId = intent.direction === "under" ? "5002" : "5001";
    const exact = parseBpOdd(markets, "5000", typeId, intent.line);
    if (exact) {
      return {
        priceId: exact.priceId,
        marketLabel: `Over/Under ${intent.line}`,
        outcomeLabel: `${intent.direction === "under" ? "Under" : "Over"} ${intent.line}`,
        odds: exact.odds,
      };
    }
    const m = markets.find((mk) => mk.marketTypeId === "5000");
    if (m) {
      let best: { priceId: string; odds: number; line: number; diff: number } | null = null;
      for (const p of m.prices) {
        if (p.typeId !== typeId) continue;
        const h = Number(p.handicap ?? p.specifier?.total);
        if (!Number.isFinite(h)) continue;
        const diff = Math.abs(h - intent.line);
        if (!best || diff < best.diff) {
          best = { priceId: p.priceId, odds: p.odds, line: h, diff };
        }
      }
      if (best) {
        return {
          priceId: best.priceId,
          marketLabel: `Over/Under ${best.line}`,
          outcomeLabel: `${intent.direction === "under" ? "Under" : "Over"} ${best.line}`,
          odds: best.odds,
        };
      }
    }
    return null;
  }

  if (intent.kind === "BTTS") {
    const typeId = intent.yes ? "3796" : "3797";
    const parsed = parseBpOdd(markets, "3795", typeId);
    if (!parsed) return null;
    return {
      priceId: parsed.priceId,
      marketLabel: "BTTS",
      outcomeLabel: intent.yes ? "Yes (GG)" : "No (NG)",
      odds: parsed.odds,
    };
  }

  if (intent.kind === "DNB") {
    const typeId = intent.side === "away" ? "4705" : "4704";
    const parsed = parseBpOdd(markets, "4703", typeId);
    if (parsed) {
      return {
        priceId: parsed.priceId,
        marketLabel: "Draw No Bet",
        outcomeLabel: `${intent.side === "away" ? ev.awayTeam : ev.homeTeam} (DNB)`,
        odds: parsed.odds,
      };
    }
    return tryDc(intent.side === "away" ? "X2" : "1X") ?? tryMl(intent.side);
  }

  if (intent.kind === "AH" && !intent.halfTime) {
    const typeId = intent.side === "away" ? "3776" : "3775";
    const parsed = parseBpOdd(markets, "3774", typeId, intent.line);
    if (parsed) {
      return {
        priceId: parsed.priceId,
        marketLabel: `Asian Handicap ${intent.line}`,
        outcomeLabel: `${intent.side === "away" ? ev.awayTeam : ev.homeTeam} (${intent.line > 0 ? `+${intent.line}` : intent.line})`,
        odds: parsed.odds,
      };
    }
    return intent.line >= 0.25
      ? tryDc(intent.side === "away" ? "X2" : "1X")
      : tryMl(intent.side);
  }

  if (intent.kind === "HTFT") {
    return tryMl(intent.ft);
  }

  if (intent.kind === "WIN_GG" || intent.kind === "WIN_OVER") {
    return tryMl(intent.side);
  }

  if (intent.kind === "DC_OU" || intent.kind === "DC_GG") {
    return tryDc(intent.dc);
  }

  if (intent.kind === "CS") {
    const side: SideKind =
      intent.homeGoals > intent.awayGoals
        ? "home"
        : intent.awayGoals > intent.homeGoals
          ? "away"
          : "draw";
    return tryMl(side);
  }

  return null;
}

function mapIntentBet9ja(
  intent: SelectionIntent,
  oddsMap: Record<string, number>,
  ev: Bet9jaEvent,
): {
  selectionKey: string;
  marketLabel: string;
  outcomeLabel: string;
  odds: number;
} | null {
  const prefix = ev.isLive ? "LIVES_" : "S_";
  const pickKey = (
    suffix: string,
    marketLabel: string,
    outcomeLabel: string,
  ) => {
    const key = `${prefix}${suffix}`;
    const val = oddsMap[key];
    if (!val || !Number.isFinite(val) || val <= 1.01) return null;
    return {
      selectionKey: key,
      marketLabel,
      outcomeLabel,
      odds: round3(val),
    };
  };

  const tryMl = (side: SideKind) =>
    pickKey(
      side === "away" ? "1X2_2" : side === "draw" ? "1X2_X" : "1X2_1",
      "1X2",
      side === "away"
        ? `Away (${ev.awayTeam})`
        : side === "draw"
          ? "Draw (X)"
          : `Home (${ev.homeTeam})`,
    );

  const tryDc = (dc: "1X" | "12" | "X2") =>
    pickKey(`DC_${dc}`, "Double Chance", dc);

  if (intent.kind === "ML") return tryMl(intent.side);
  if (intent.kind === "DC") return tryDc(intent.dc);

  if (intent.kind === "OU" && !intent.halfTime) {
    const dir = intent.direction === "under" ? "U" : "O";
    const exact = pickKey(
      `OU@${intent.line}_${dir}`,
      `Over/Under ${intent.line}`,
      `${intent.direction === "under" ? "Under" : "Over"} ${intent.line}`,
    );
    if (exact) return exact;
    for (const fallbackLine of [2.5, 1.5, 3.5, 0.5]) {
      const alt = pickKey(
        `OU@${fallbackLine}_${dir}`,
        `Over/Under ${fallbackLine}`,
        `${intent.direction === "under" ? "Under" : "Over"} ${fallbackLine}`,
      );
      if (alt) return alt;
    }
    return null;
  }

  if (intent.kind === "BTTS") {
    return pickKey(
      intent.yes ? "GGNG_Y" : "GGNG_N",
      "GG/NG",
      intent.yes ? "GG (Yes)" : "NG (No)",
    );
  }

  if (intent.kind === "DNB") {
    return (
      pickKey(
        intent.side === "away" ? "DNB_2" : "DNB_1",
        "Draw No Bet",
        `${intent.side === "away" ? ev.awayTeam : ev.homeTeam} (DNB)`,
      ) ??
      tryDc(intent.side === "away" ? "X2" : "1X") ??
      tryMl(intent.side)
    );
  }

  if (intent.kind === "AH" && !intent.halfTime) {
    const hcp = intent.side === "home" ? intent.line : -intent.line;
    const ah = pickKey(
      `AH@${hcp}_${intent.side === "away" ? "2" : "1"}`,
      `Asian Handicap ${intent.line}`,
      `${intent.side === "away" ? ev.awayTeam : ev.homeTeam} (${intent.line})`,
    );
    if (ah) return ah;
    return intent.line >= 0.25
      ? tryDc(intent.side === "away" ? "X2" : "1X")
      : tryMl(intent.side);
  }

  if (intent.kind === "HTFT") {
    const mapCode = (s: SideKind) => (s === "away" ? "2" : s === "draw" ? "X" : "1");
    const mapWord = (s: SideKind) => (s === "away" ? "Away" : s === "draw" ? "Draw" : "Home");
    const code = `${mapCode(intent.ht)}${mapCode(intent.ft)}`;
    const wordKey = `${mapWord(intent.ht)}/${mapWord(intent.ft)}`;
    return (
      pickKey(`HTFT_${wordKey}`, "HT/FT", wordKey) ??
      pickKey(`HTFT_${code}`, "HT/FT", `${mapCode(intent.ht)}/${mapCode(intent.ft)}`) ??
      tryMl(intent.ft)
    );
  }

  if (intent.kind === "WIN_GG") {
    const sideCode = intent.side === "away" ? "2" : "1";
    return (
      pickKey(`1X2GGNG_${sideCode}ANDGG`, "1X2 & GG", `${intent.side === "away" ? ev.awayTeam : ev.homeTeam} & GG`) ??
      tryMl(intent.side)
    );
  }

  if (intent.kind === "WIN_OVER") {
    const sideCode = intent.side === "away" ? "2" : "1";
    const dirCode = intent.direction === "under" ? "U" : "O";
    return (
      pickKey(
        `1X2OU@${intent.line}_${sideCode}${dirCode}`,
        `1X2 & O/U ${intent.line}`,
        `${intent.side === "away" ? ev.awayTeam : ev.homeTeam} & ${intent.direction === "under" ? "Under" : "Over"} ${intent.line}`,
      ) ?? tryMl(intent.side)
    );
  }

  if (intent.kind === "DC_OU") {
    const dirCode = intent.direction === "under" ? "U" : "O";
    return (
      pickKey(
        `DCOU@${intent.line}_${intent.dc}${dirCode}`,
        `DC & O/U ${intent.line}`,
        `${intent.dc} & ${intent.direction === "under" ? "Under" : "Over"} ${intent.line}`,
      ) ?? tryDc(intent.dc)
    );
  }

  if (intent.kind === "DC_GG") {
    const ggCode = intent.yes ? "GG" : "NG";
    return (
      pickKey(
        `DCGGNG_${intent.dc}${ggCode}`,
        "DC & GG/NG",
        `${intent.dc} & ${ggCode}`,
      ) ?? tryDc(intent.dc)
    );
  }

  if (intent.kind === "CS") {
    const score = `${intent.homeGoals}:${intent.awayGoals}`;
    return pickKey(`CSFT_${score}`, "Correct Score", score);
  }

  if (intent.kind === "CORNERS_OU") {
    const dir = intent.direction === "under" ? "U" : "O";
    return pickKey(
      `OUCORNERS@${intent.line}_${dir}`,
      `Corners O/U ${intent.line}`,
      `${intent.direction === "under" ? "Under" : "Over"} ${intent.line} Corners`,
    );
  }

  if (intent.kind === "CORNERS_1X2") {
    const cCode = intent.side === "away" ? "2" : intent.side === "draw" ? "X" : "1";
    return pickKey(
      `TEAMCORNER_${cCode}`,
      "Corners 1X2",
      intent.side === "away"
        ? `Most Corners: ${ev.awayTeam}`
        : intent.side === "draw"
          ? "Corners Draw"
          : `Most Corners: ${ev.homeTeam}`,
    );
  }

  if (intent.kind === "CARDS_OU") {
    const dir = intent.direction === "under" ? "U" : "O";
    return pickKey(
      `OUBOOK@${intent.line}_${dir}`,
      `Bookings O/U ${intent.line}`,
      `${intent.direction === "under" ? "Under" : "Over"} ${intent.line} Cards`,
    );
  }

  return null;
}

function mapIntent1xBet(
  intent: SelectionIntent,
  oddsList: OneXBetOddItem[],
  ev: OneXBetEvent,
): {
  marketLabel: string;
  outcomeLabel: string;
  odds: number;
} | null {
  const tryMl = (side: SideKind) => {
    const typeId = side === "away" ? 3 : side === "draw" ? 2 : 1;
    const parsed = parseXbOdd(oddsList, 1, typeId);
    if (!parsed) return null;
    return {
      marketLabel: "1X2",
      outcomeLabel:
        side === "away"
          ? `Away (${ev.O2E || ev.O2})`
          : side === "draw"
            ? "Draw (X)"
            : `Home (${ev.O1E || ev.O1})`,
      odds: parsed.odds,
    };
  };

  const tryDc = (dc: "1X" | "12" | "X2") => {
    const typeId = dc === "1X" ? 4 : dc === "12" ? 5 : 6;
    const parsed = parseXbOdd(oddsList, 8, typeId);
    if (!parsed) return null;
    return {
      marketLabel: "Double Chance",
      outcomeLabel: dc,
      odds: parsed.odds,
    };
  };

  if (intent.kind === "ML") return tryMl(intent.side);
  if (intent.kind === "DC") return tryDc(intent.dc);

  if (intent.kind === "OU" && !intent.halfTime) {
    const typeId = intent.direction === "under" ? 10 : 9;
    const exact = parseXbOdd(oddsList, 17, typeId, intent.line);
    if (exact) {
      return {
        marketLabel: `Total ${intent.line}`,
        outcomeLabel: `${intent.direction === "under" ? "Under" : "Over"} ${intent.line}`,
        odds: exact.odds,
      };
    }
    for (const fallbackLine of [2.5, 1.5, 3.5]) {
      const alt = parseXbOdd(oddsList, 17, typeId, fallbackLine);
      if (alt) {
        return {
          marketLabel: `Total ${fallbackLine}`,
          outcomeLabel: `${intent.direction === "under" ? "Under" : "Over"} ${fallbackLine}`,
          odds: alt.odds,
        };
      }
    }
    return null;
  }

  if (intent.kind === "BTTS") {
    const parsed = parseXbOdd(oddsList, 19, intent.yes ? 180 : 181);
    if (!parsed) return null;
    return {
      marketLabel: "BTTS",
      outcomeLabel: intent.yes ? "Yes (GG)" : "No (NG)",
      odds: parsed.odds,
    };
  }

  if (intent.kind === "DNB") {
    const parsed = parseXbOdd(oddsList, 2, intent.side === "away" ? 8 : 7, 0);
    if (parsed) {
      return {
        marketLabel: "Handicap 0 (DNB)",
        outcomeLabel: `${intent.side === "away" ? ev.O2E || ev.O2 : ev.O1E || ev.O1} (0)`,
        odds: parsed.odds,
      };
    }
    return tryDc(intent.side === "away" ? "X2" : "1X") ?? tryMl(intent.side);
  }

  if (intent.kind === "AH" && !intent.halfTime) {
    const typeId = intent.side === "away" ? 8 : 7;
    const parsed = parseXbOdd(oddsList, 2, typeId, intent.line);
    if (parsed) {
      return {
        marketLabel: `Handicap ${intent.line}`,
        outcomeLabel: `${intent.side === "away" ? ev.O2E || ev.O2 : ev.O1E || ev.O1} (${intent.line})`,
        odds: parsed.odds,
      };
    }
    return intent.line >= 0.25
      ? tryDc(intent.side === "away" ? "X2" : "1X")
      : tryMl(intent.side);
  }

  if (intent.kind === "HTFT") return tryMl(intent.ft);
  if (intent.kind === "WIN_GG" || intent.kind === "WIN_OVER") return tryMl(intent.side);
  if (intent.kind === "DC_OU" || intent.kind === "DC_GG") return tryDc(intent.dc);
  if (intent.kind === "CS") {
    return tryMl(
      intent.homeGoals > intent.awayGoals
        ? "home"
        : intent.awayGoals > intent.homeGoals
          ? "away"
          : "draw",
    );
  }

  return null;
}

export async function bookVipPicksAcrossAllExchanges(params: {
  picks: VipCandidateInput[];
  stakeNgn?: number;
  sourcePage?: string;
  maxLegs?: number;
  todayWindow?: TodayWindow;
  allowDuplicateFixtures?: boolean;
}): Promise<VipAllExchangesResponse> {
  const activeWindow = params.todayWindow ?? getDefaultTodayWindow();
  const maxLegs = Math.min(15, Math.max(1, Math.floor(params.maxLegs ?? params.picks.length ?? 5)));
  const stakeNgn = round2(Math.max(100, Number(params.stakeNgn) || 2000));
  const sourcePage = params.sourcePage?.trim() || "ACE TRADING VIP";

  // Strictly exclude tomorrow/future-date fixtures BEFORE counting Best N slots
  const todayPicks = params.picks.filter((p) =>
    isKickoffTodayOrLive(
      {
        kickoffIso: p.kickoffIso,
        kickoffDisplay: p.kickoffDisplay,
        isLive: p.isLive,
      },
      activeWindow,
    ),
  );

  // Deduplicate by normalized fixture (unless Dutching allows multiple outcomes on one match)
  const uniquePicks: VipCandidateInput[] = [];
  const seenFixtures = new Set<string>();
  for (const p of todayPicks) {
    if (!p.homeTeam || !p.awayTeam || !p.selection) continue;
    const fKey = normalizeFixtureKey(p.homeTeam, p.awayTeam);
    if (!params.allowDuplicateFixtures && seenFixtures.has(fKey)) continue;
    seenFixtures.add(fKey);
    uniquePicks.push(p);
    if (uniquePicks.length >= maxLegs) break;
  }

  if (uniquePicks.length === 0) {
    const err = new Error(
      "Only today's games can be booked. Tomorrow fixtures are excluded.",
    ) as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const hasLivePick = uniquePicks.some((p) => p.isLive);

  const [sbPoolMap, sbLiveExtra, rawBpEvents, rawXbEvents, rawB9Events] = await Promise.all([
    getSportyBetEventPool(),
    hasLivePick ? refreshSportyBetLiveEvents() : Promise.resolve([]),
    fetchBetPawaEvents(false),
    fetch1xBetEvents(false),
    fetchBet9jaEvents(false),
  ]);

  const sbEventsMap = new Map<string, SportyBetEvent>(sbPoolMap);
  for (const ev of sbLiveExtra) {
    if (!sbEventsMap.has(ev.eventId)) sbEventsMap.set(ev.eventId, ev);
  }
  const sbEvents = Array.from(sbEventsMap.values()).filter((ev) =>
    isExchangeEventTodayOrLive(ev.estimateStartTime, ev.status === 1, activeWindow),
  );
  const bpEvents = rawBpEvents.filter((ev) =>
    isExchangeEventTodayOrLive(ev.startUtcIso, ev.isLive, activeWindow),
  );
  const xbEvents = rawXbEvents.filter((ev) =>
    isExchangeEventTodayOrLive(ev.S, ev.isLive, activeWindow),
  );
  const b9Events = rawB9Events.filter((ev) =>
    isExchangeEventTodayOrLive(ev.startUtcIso, ev.isLive, activeWindow),
  );

  interface MatchedContext {
    pick: VipCandidateInput;
    fixture: string;
    intent: SelectionIntent;
    sbEv: SportyBetEvent | null;
    bpEv: BetPawaEvent | null;
    xbEv: OneXBetEvent | null;
    b9Ev: Bet9jaEvent | null;
  }

  const contexts: MatchedContext[] = uniquePicks.map((pick) => ({
    pick,
    fixture: `${pick.homeTeam} vs ${pick.awayTeam}`,
    intent: parseSelectionIntent(pick),
    sbEv: findBestByTeams(pick.homeTeam, pick.awayTeam, sbEvents, (e) => [
      e.homeTeamName,
      e.awayTeamName,
    ]),
    bpEv: findBestByTeams(pick.homeTeam, pick.awayTeam, bpEvents, (e) => [
      e.homeTeam,
      e.awayTeam,
    ]),
    xbEv: findBestByTeams(pick.homeTeam, pick.awayTeam, xbEvents, (e) => [
      e.O1,
      e.O2,
    ]),
    b9Ev: findBestByTeams(pick.homeTeam, pick.awayTeam, b9Events, (e) => [
      e.homeTeam,
      e.awayTeam,
    ]),
  }));

  // Map legs for each exchange, fetching full event markets when needed
  const sbMatched: Array<{
    ctx: MatchedContext;
    sel: NonNullable<ReturnType<typeof mapIntentSportyBet>>;
  }> = [];
  const sbSkipped: Array<{ fixture: string; reason: string }> = [];

  const bpMatched: Array<{
    ctx: MatchedContext;
    sel: NonNullable<ReturnType<typeof mapIntentBetPawa>>;
  }> = [];
  const bpSkipped: Array<{ fixture: string; reason: string }> = [];

  const xbMatched: Array<{
    ctx: MatchedContext;
    sel: NonNullable<ReturnType<typeof mapIntent1xBet>>;
    playUrl: string;
    mobileUrl: string;
  }> = [];
  const xbSkipped: Array<{ fixture: string; reason: string }> = [];

  const b9Matched: Array<{
    ctx: MatchedContext;
    sel: NonNullable<ReturnType<typeof mapIntentBet9ja>>;
  }> = [];
  const b9Skipped: Array<{ fixture: string; reason: string }> = [];

  // Process contexts in small parallel batches
  for (let i = 0; i < contexts.length; i += 4) {
    const batch = contexts.slice(i, i + 4);
    await Promise.all(
      batch.map(async (ctx) => {
        const conf = round2(ctx.pick.confidencePct ?? 65);

        // SportyBet
        if (!ctx.sbEv) {
          sbSkipped.push({ fixture: ctx.fixture, reason: "Fixture not listed on S" });
        } else {
          let sbSel = mapIntentSportyBet(
            ctx.intent,
            ctx.sbEv,
            ctx.sbEv.markets ?? [],
            ctx.pick,
          );
          if (!sbSel) {
            const fullMkts = await fetchFullEventMarkets(ctx.sbEv.eventId);
            if (fullMkts.length > 0) {
              sbSel = mapIntentSportyBet(ctx.intent, ctx.sbEv, fullMkts, ctx.pick);
            }
          }
          if (sbSel) {
            sbMatched.push({ ctx, sel: sbSel });
          } else {
            sbSkipped.push({
              fixture: ctx.fixture,
              reason: `Market unavailable (${ctx.pick.selection})`,
            });
          }
        }

        // betPawa
        if (!ctx.bpEv) {
          bpSkipped.push({ fixture: ctx.fixture, reason: "Fixture not listed on B" });
        } else {
          let bpSel = mapIntentBetPawa(ctx.intent, ctx.bpEv.markets, ctx.bpEv);
          if (!bpSel) {
            const fullBp = await fetchBetPawaFullMarkets(ctx.bpEv.id);
            if (fullBp.length > 0) {
              bpSel = mapIntentBetPawa(ctx.intent, fullBp, ctx.bpEv);
            }
          }
          if (bpSel) {
            bpMatched.push({ ctx, sel: bpSel });
          } else {
            bpSkipped.push({
              fixture: ctx.fixture,
              reason: `Market unavailable (${ctx.pick.selection})`,
            });
          }
        }

        // 1xBet
        if (!ctx.xbEv) {
          xbSkipped.push({ fixture: ctx.fixture, reason: "Fixture not listed on X" });
        } else {
          let xbSel = mapIntent1xBet(ctx.intent, ctx.xbEv.E ?? [], ctx.xbEv);
          if (!xbSel) {
            const fullXb = await fetch1xBetFullOdds(ctx.xbEv.I, ctx.xbEv.isLive);
            if (fullXb.length > 0) {
              xbSel = mapIntent1xBet(ctx.intent, fullXb, ctx.xbEv);
            }
          }
          if (xbSel) {
            xbMatched.push({
              ctx,
              sel: xbSel,
              playUrl: formatXbUrl(ctx.xbEv, "1xbet.ng"),
              mobileUrl: formatXbUrl(ctx.xbEv, "1xbet.mobi"),
            });
          } else {
            xbSkipped.push({
              fixture: ctx.fixture,
              reason: `Market unavailable (${ctx.pick.selection})`,
            });
          }
        }

        // Bet9ja
        if (!ctx.b9Ev) {
          b9Skipped.push({ fixture: ctx.fixture, reason: "Fixture not listed on 9" });
        } else {
          let b9Sel = mapIntentBet9ja(ctx.intent, ctx.b9Ev.oddsMap, ctx.b9Ev);
          if (!b9Sel) {
            const fullB9 = await fetchBet9jaFullMarkets(ctx.b9Ev.id, ctx.b9Ev.isLive);
            if (Object.keys(fullB9).length > 0) {
              b9Sel = mapIntentBet9ja(ctx.intent, fullB9, ctx.b9Ev);
            }
          }
          if (b9Sel) {
            b9Matched.push({ ctx, sel: b9Sel });
          } else {
            b9Skipped.push({
              fixture: ctx.fixture,
              reason: `Market unavailable (${ctx.pick.selection})`,
            });
          }
        }

        void conf;
      }),
    );
  }

  // Book all 4 exchanges in parallel
  const bookSportyBet = async (): Promise<VipExchangeTicket> => {
    if (sbMatched.length === 0) {
      return {
        bookmaker: "SportyBet",
        status: "unavailable",
        shareCode: null,
        shareUrl: null,
        mobileUrl: null,
        totalOdds: "0.00",
        stakeNgn,
        legsCount: 0,
        legs: [],
        skipped: sbSkipped,
        error: "No matching fixtures active on S for these selections.",
      };
    }

    // Multi-outcome accumulators (SportyBet/betPawa) cannot mix multiple outcomes from the same eventId
    const seenEventIds = new Set<string>();
    let active = sbMatched.filter((m) => {
      const eid = m.ctx.sbEv!.eventId;
      if (seenEventIds.has(eid)) {
        sbSkipped.push({
          fixture: m.ctx.fixture,
          reason: `Single-outcome multi limit on S (${m.sel.outcomeLabel} skipped)`,
        });
        return false;
      }
      seenEventIds.add(eid);
      return true;
    });
    try {
      let shareRes = await postSportyBetShare(
        active.map((m) => ({
          eventId: m.ctx.sbEv!.eventId,
          marketId: m.sel.marketId,
          outcomeId: m.sel.outcomeId,
          specifier: m.sel.specifier,
        })),
      );

      const badIds = new Set<string>(
        Array.isArray(shareRes?.data?.unavailableOutcomes)
          ? shareRes.data.unavailableOutcomes
              .map((u: any) => String(u?.eventId ?? ""))
              .filter(Boolean)
          : [],
      );
      if (badIds.size > 0) {
        for (const item of active) {
          if (badIds.has(item.ctx.sbEv!.eventId)) {
            sbSkipped.push({
              fixture: item.ctx.fixture,
              reason: "Suspended on S at booking time",
            });
          }
        }
        active = active.filter((m) => !badIds.has(m.ctx.sbEv!.eventId));
        if (active.length > 0) {
          shareRes = await postSportyBetShare(
            active.map((m) => ({
              eventId: m.ctx.sbEv!.eventId,
              marketId: m.sel.marketId,
              outcomeId: m.sel.outcomeId,
              specifier: m.sel.specifier,
            })),
          );
        }
      }

      if (shareRes?.bizCode === 10000 && shareRes?.data?.shareCode && active.length > 0) {
        const code = String(shareRes.data.shareCode);
        const legs: VipBookedLeg[] = active.map((m) => ({
          pickId: m.ctx.pick.id,
          fixture: m.ctx.fixture,
          marketLabel: m.sel.marketLabel,
          outcomeLabel: m.sel.outcomeLabel,
          odds: m.sel.odds,
          confidencePct: round2(m.ctx.pick.confidencePct ?? 65),
        }));
        const totalOdds = legs.reduce((acc, l) => acc * l.odds, 1).toFixed(2);
        return {
          bookmaker: "SportyBet",
          status: "booked",
          shareCode: code,
          shareUrl: `https://www.sportybet.com/ng/?shareCode=${encodeURIComponent(code)}`,
          mobileUrl: null,
          totalOdds,
          stakeNgn,
          legsCount: legs.length,
          legs,
          skipped: sbSkipped,
          error: null,
        };
      }

      return {
        bookmaker: "SportyBet",
        status: "unavailable",
        shareCode: null,
        shareUrl: null,
        mobileUrl: null,
        totalOdds: "0.00",
        stakeNgn,
        legsCount: 0,
        legs: [],
        skipped: sbSkipped,
        error: shareRes?.message || "S rejected or paused these selections.",
      };
    } catch (e) {
      return {
        bookmaker: "SportyBet",
        status: "unavailable",
        shareCode: null,
        shareUrl: null,
        mobileUrl: null,
        totalOdds: "0.00",
        stakeNgn,
        legsCount: 0,
        legs: [],
        skipped: sbSkipped,
        error: e instanceof Error ? e.message : "S booking service error.",
      };
    }
  };

  const bookBetPawa = async (): Promise<VipExchangeTicket> => {
    if (bpMatched.length === 0) {
      return {
        bookmaker: "betPawa",
        status: "unavailable",
        shareCode: null,
        shareUrl: null,
        mobileUrl: null,
        totalOdds: "0.00",
        stakeNgn,
        legsCount: 0,
        legs: [],
        skipped: bpSkipped,
        error: "No matching fixtures active on B for these selections.",
      };
    }

    const seenBpIds = new Set<string>();
    const active = bpMatched.filter((m) => {
      const eid = m.ctx.bpEv!.id;
      if (seenBpIds.has(eid)) {
        bpSkipped.push({
          fixture: m.ctx.fixture,
          reason: `Single-outcome multi limit on B (${m.sel.outcomeLabel} skipped)`,
        });
        return false;
      }
      seenBpIds.add(eid);
      return true;
    });
    try {
      const booked = await postBetPawaBookingCode(
        active.map((m) => m.sel.priceId),
        active[0].ctx.bpEv!.id,
      );
      const legs: VipBookedLeg[] = active.map((m) => ({
        pickId: m.ctx.pick.id,
        fixture: m.ctx.fixture,
        marketLabel: m.sel.marketLabel,
        outcomeLabel: m.sel.outcomeLabel,
        odds: m.sel.odds,
        confidencePct: round2(m.ctx.pick.confidencePct ?? 65),
        playUrl: `https://www.betpawa.ng/event/${encodeURIComponent(m.ctx.bpEv!.id)}`,
      }));
      const totalOdds = legs.reduce((acc, l) => acc * l.odds, 1).toFixed(2);
      return {
        bookmaker: "betPawa",
        status: "booked",
        shareCode: booked.shareCode,
        shareUrl: booked.shareUrl,
        mobileUrl: booked.eventUrl,
        totalOdds,
        stakeNgn,
        legsCount: legs.length,
        legs,
        skipped: bpSkipped,
        error: null,
      };
    } catch (firstErr) {
      // If multi-leg fails (e.g., 1 paused selection), probe individually to salvage valid legs
      if (active.length > 1) {
        const salvaged: typeof active = [];
        for (const item of active) {
          try {
            await postBetPawaBookingCode([item.sel.priceId], item.ctx.bpEv!.id);
            salvaged.push(item);
          } catch {
            bpSkipped.push({
              fixture: item.ctx.fixture,
              reason: "Suspended on B at booking time",
            });
          }
        }
        if (salvaged.length > 0) {
          try {
            const booked = await postBetPawaBookingCode(
              salvaged.map((m) => m.sel.priceId),
              salvaged[0].ctx.bpEv!.id,
            );
            const legs: VipBookedLeg[] = salvaged.map((m) => ({
              pickId: m.ctx.pick.id,
              fixture: m.ctx.fixture,
              marketLabel: m.sel.marketLabel,
              outcomeLabel: m.sel.outcomeLabel,
              odds: m.sel.odds,
              confidencePct: round2(m.ctx.pick.confidencePct ?? 65),
              playUrl: `https://www.betpawa.ng/event/${encodeURIComponent(m.ctx.bpEv!.id)}`,
            }));
            return {
              bookmaker: "betPawa",
              status: "booked",
              shareCode: booked.shareCode,
              shareUrl: booked.shareUrl,
              mobileUrl: booked.eventUrl,
              totalOdds: legs.reduce((acc, l) => acc * l.odds, 1).toFixed(2),
              stakeNgn,
              legsCount: legs.length,
              legs,
              skipped: bpSkipped,
              error: null,
            };
          } catch {
            // Fall through to error return below
          }
        }
      }

      return {
        bookmaker: "betPawa",
        status: "unavailable",
        shareCode: null,
        shareUrl: `https://www.betpawa.ng/event/${encodeURIComponent(active[0].ctx.bpEv!.id)}`,
        mobileUrl: null,
        totalOdds: "0.00",
        stakeNgn,
        legsCount: 0,
        legs: [],
        skipped: bpSkipped,
        error: firstErr instanceof Error ? firstErr.message : "B booking service error.",
      };
    }
  };

  const book1xBet = async (): Promise<VipExchangeTicket> => {
    if (xbMatched.length === 0) {
      return {
        bookmaker: "1xBet",
        status: "unavailable",
        shareCode: null,
        shareUrl: null,
        mobileUrl: null,
        totalOdds: "0.00",
        stakeNgn,
        legsCount: 0,
        legs: [],
        skipped: xbSkipped,
        error: "No matching fixtures active on X for these selections.",
      };
    }
    const legs: VipBookedLeg[] = xbMatched.map((m) => ({
      pickId: m.ctx.pick.id,
      fixture: m.ctx.fixture,
      marketLabel: m.sel.marketLabel,
      outcomeLabel: m.sel.outcomeLabel,
      odds: m.sel.odds,
      confidencePct: round2(m.ctx.pick.confidencePct ?? 65),
      playUrl: m.playUrl,
      mobileUrl: m.mobileUrl,
    }));
    return {
      bookmaker: "1xBet",
      status: "direct-link",
      shareCode: null,
      shareUrl: legs[0].playUrl ?? null,
      mobileUrl: legs[0].mobileUrl ?? null,
      totalOdds: legs.reduce((acc, l) => acc * l.odds, 1).toFixed(2),
      stakeNgn,
      legsCount: legs.length,
      legs,
      skipped: xbSkipped,
      error: null,
    };
  };

  const bookBet9ja = async (): Promise<VipExchangeTicket> => {
    if (b9Matched.length === 0) {
      return {
        bookmaker: "Bet9ja",
        status: "unavailable",
        shareCode: null,
        shareUrl: null,
        mobileUrl: null,
        totalOdds: "0.00",
        stakeNgn,
        legsCount: 0,
        legs: [],
        skipped: b9Skipped,
        error: "No matching fixtures active on 9 for these selections.",
      };
    }

    const active = [...b9Matched];
    const perLegStake = Math.max(100, Math.round(stakeNgn / Math.max(1, active.length)));
    const allLive = active.every((m) => m.ctx.b9Ev!.isLive);

    try {
      const booked = await postBet9jaBookABet(
        active.map((m) => ({
          eventId: m.ctx.b9Ev!.id,
          selectionKey: m.sel.selectionKey,
          odds: m.sel.odds,
          stakeNgn: perLegStake,
        })),
        allLive,
      );
      const legs: VipBookedLeg[] = active.map((m) => ({
        pickId: m.ctx.pick.id,
        fixture: m.ctx.fixture,
        marketLabel: m.sel.marketLabel,
        outcomeLabel: m.sel.outcomeLabel,
        odds: m.sel.odds,
        confidencePct: round2(m.ctx.pick.confidencePct ?? 65),
        playUrl: `https://sports.bet9ja.com/event/${m.ctx.b9Ev!.id}`,
      }));
      return {
        bookmaker: "Bet9ja",
        status: "booked",
        shareCode: booked.shareCode,
        shareUrl: booked.shareUrl,
        mobileUrl: booked.mobileUrl,
        totalOdds: booked.totalOdds,
        stakeNgn,
        legsCount: legs.length,
        legs,
        skipped: b9Skipped,
        error: null,
      };
    } catch (firstErr) {
      // Retry by probing individually if multi-leg failed
      if (active.length > 1) {
        const salvaged: typeof active = [];
        for (const item of active) {
          try {
            await postBet9jaBookABet(
              [
                {
                  eventId: item.ctx.b9Ev!.id,
                  selectionKey: item.sel.selectionKey,
                  odds: item.sel.odds,
                  stakeNgn: perLegStake,
                },
              ],
              item.ctx.b9Ev!.isLive,
            );
            salvaged.push(item);
          } catch {
            b9Skipped.push({
              fixture: item.ctx.fixture,
              reason: "Suspended on 9 at booking time",
            });
          }
        }
        if (salvaged.length > 0) {
          try {
            const booked = await postBet9jaBookABet(
              salvaged.map((m) => ({
                eventId: m.ctx.b9Ev!.id,
                selectionKey: m.sel.selectionKey,
                odds: m.sel.odds,
                stakeNgn: perLegStake,
              })),
              salvaged.every((m) => m.ctx.b9Ev!.isLive),
            );
            const legs: VipBookedLeg[] = salvaged.map((m) => ({
              pickId: m.ctx.pick.id,
              fixture: m.ctx.fixture,
              marketLabel: m.sel.marketLabel,
              outcomeLabel: m.sel.outcomeLabel,
              odds: m.sel.odds,
              confidencePct: round2(m.ctx.pick.confidencePct ?? 65),
              playUrl: `https://sports.bet9ja.com/event/${m.ctx.b9Ev!.id}`,
            }));
            return {
              bookmaker: "Bet9ja",
              status: "booked",
              shareCode: booked.shareCode,
              shareUrl: booked.shareUrl,
              mobileUrl: booked.mobileUrl,
              totalOdds: booked.totalOdds,
              stakeNgn,
              legsCount: legs.length,
              legs,
              skipped: b9Skipped,
              error: null,
            };
          } catch {
            // Fall through
          }
        }
      }

      return {
        bookmaker: "Bet9ja",
        status: "unavailable",
        shareCode: null,
        shareUrl: `https://sports.bet9ja.com/event/${active[0].ctx.b9Ev!.id}`,
        mobileUrl: `https://mobile.bet9ja.com/#/event/${active[0].ctx.b9Ev!.id}`,
        totalOdds: "0.00",
        stakeNgn,
        legsCount: 0,
        legs: [],
        skipped: b9Skipped,
        error: firstErr instanceof Error ? firstErr.message : "9 booking service error.",
      };
    }
  };

  const tickets = await Promise.all([
    bookSportyBet(),
    bookBetPawa(),
    book1xBet(),
    bookBet9ja(),
  ]);

  const readyExchangesCount = tickets.filter((t) => t.status !== "unavailable").length;
  const codesCount = tickets.filter((t) => Boolean(t.shareCode)).length;

  return {
    sourcePage,
    requestedCount: uniquePicks.length,
    stakeNgn,
    readyExchangesCount,
    codesCount,
    tickets,
    generatedAt: new Date().toISOString(),
  };
}
