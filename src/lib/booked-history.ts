import { type UpstreamBookmaker } from "./exchange-labels";
import type { SportyBetBookingResponse } from "./tipstar-api";
import type {
  BookBothSurebetResponse,
  SurebetOpportunity,
} from "./surebet-api";
import type {
  BackToLayPair,
  BookBackToLayResponse,
  BookedTicketCode,
  LiveTradeExecutionResponse,
} from "./trading-api";
import type { VipAllExchangesResponse } from "./vip-api";

export type BookedHistoryPageKey =
  | "tipstar"
  | "soccertipsters"
  | "dropping-odds"
  | "surebet"
  | "back-to-lay"
  | "live-trading"
  | "fixed-trade"
  | "confluence"
  | "safe-compounder"
  | "high-odds-alpha"
  | "value-edge"
  | "fast-settle"
  | "ht-ft"
  | "correct-score"
  | "combo-edge"
  | "corners-cards"
  | "bankroll-ledger"
  | "virtual-desk";

export interface BookedHistoryLeg {
  fixture: string;
  outcomeLabel: string;
  odds: number;
  playUrl?: string;
}

export interface BookedHistoryTicket {
  bookmaker: UpstreamBookmaker;
  exchangeSymbol: "S" | "B" | "X" | "9";
  status: "booked" | "direct-link" | "unavailable";
  shareCode: string;
  shareUrl: string;
  totalOdds: string;
  stakeNgn: number;
  legsCount: number;
  legs: BookedHistoryLeg[];
}

export interface BookedTradeRecord {
  id: string;
  pageKey: BookedHistoryPageKey;
  pageLabel: string;
  sourceLabel: string;
  title: string;
  stakeNgn: number;
  totalOddsLabel: string;
  codesSummary: string;
  tickets: BookedHistoryTicket[];
  bookedAtIso: string;
  bookedAtMs: number;
}

const LOCAL_STORAGE_KEY = "ace_trading_booked_history_v1";
const DELETED_IDS_KEY = "ace_trading_deleted_booking_ids_v1";

export const PAGE_KEY_LABELS: Record<BookedHistoryPageKey, string> = {
  tipstar: "TIPSTAR ONE",
  soccertipsters: "TIPSTAR TWO",
  "dropping-odds": "REAL ODDS",
  surebet: "SURETRADE",
  "back-to-lay": "BACK-TO-LAY",
  "live-trading": "LIVE-TRADING",
  "fixed-trade": "FIXED-TRADE",
  confluence: "CONFLUENCE-DESK",
  "safe-compounder": "SAFE-COMPOUNDER-DESK",
  "high-odds-alpha": "HIGH-ODDS-ALPHA-DESK",
  "value-edge": "VALUE-EDGE-DESK",
  "fast-settle": "FAST-SETTLE-DESK",
  "ht-ft": "HT-FT-DESK",
  "correct-score": "CORRECT-SCORE-DESK",
  "combo-edge": "COMBO-EDGE-DESK",
  "corners-cards": "CORNERS-CARDS-DESK",
  "bankroll-ledger": "BANKROLL-LEDGER",
  "virtual-desk": "VIRTUAL LAB",
};

export function resolvePageKeyFromLabel(label: string): BookedHistoryPageKey {
  const upper = label.toUpperCase();
  if (upper.includes("TIPSTAR TWO") || upper.includes("SOCCERTIPSTERS")) {
    return "soccertipsters";
  }
  if (upper.includes("REAL ODDS") || upper.includes("DROPPING")) {
    return "dropping-odds";
  }
  if (upper.includes("SURETRADE") || upper.includes("SUREBET")) {
    return "surebet";
  }
  if (upper.includes("BACK-TO-LAY")) {
    return "back-to-lay";
  }
  if (upper.includes("LIVE-TRADING")) {
    return "live-trading";
  }
  if (upper.includes("FIXED-TRADE")) {
    return "fixed-trade";
  }
  if (upper.includes("CONFLUENCE")) {
    return "confluence";
  }
  if (upper.includes("SAFE-COMPOUNDER") || upper.includes("SAFE COMPOUNDER") || upper.includes("SAFE SLIP")) {
    return "safe-compounder";
  }
  if (upper.includes("HIGH-ODDS") || upper.includes("HIGH ODDS") || upper.includes("ALPHA")) {
    return "high-odds-alpha";
  }
  if (upper.includes("VALUE-EDGE") || upper.includes("VALUE EDGE")) {
    return "value-edge";
  }
  if (upper.includes("FAST-SETTLE") || upper.includes("FAST SETTLE")) {
    return "fast-settle";
  }
  if (upper.includes("HT-FT") || upper.includes("HT/FT")) {
    return "ht-ft";
  }
  if (upper.includes("CORRECT-SCORE") || upper.includes("CORRECT SCORE")) {
    return "correct-score";
  }
  if (upper.includes("COMBO-EDGE") || upper.includes("COMBO SWEETSPOT") || upper.includes("COMBO-SWEETSPOT")) {
    return "combo-edge";
  }
  if (upper.includes("CORNERS-CARDS") || upper.includes("CORNERS & CARDS")) {
    return "corners-cards";
  }
  if (upper.includes("BANKROLL") || upper.includes("LEDGER")) {
    return "bankroll-ledger";
  }
  if (upper.includes("VIRTUAL")) {
    return "virtual-desk";
  }
  return "dropping-odds";
}

function makeTradeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 20) || "bh";
  return `${safePrefix}_${Date.now()}_${rand}`;
}

function summarizeCodes(tickets: BookedHistoryTicket[]): string {
  const parts: string[] = [];
  for (const t of tickets) {
    if (t.status === "unavailable") continue;
    if (t.shareCode) {
      parts.push(`${t.exchangeSymbol}: ${t.shareCode}`);
    } else if (t.status === "direct-link") {
      parts.push(`${t.exchangeSymbol}: Direct`);
    }
  }
  return parts.join(" · ").slice(0, 240);
}

function summarizeOdds(tickets: BookedHistoryTicket[]): string {
  const ready = tickets.filter((t) => t.status !== "unavailable");
  if (ready.length === 0) return "1.00";
  if (ready.length === 1) return `@${ready[0].totalOdds}`;
  return ready
    .slice(0, 4)
    .map((t) => `${t.exchangeSymbol}@${t.totalOdds}`)
    .join(" · ")
    .slice(0, 64);
}

function toExchangeSymbol(bm: UpstreamBookmaker): "S" | "B" | "X" | "9" {
  if (bm === "betPawa") return "B";
  if (bm === "1xBet") return "X";
  if (bm === "Bet9ja") return "9";
  return "S";
}

export function unwrapServerHistoryRecord(res: unknown): BookedTradeRecord | null {
  if (!res || typeof res !== "object") return null;
  const candidate = (res as { historyRecord?: unknown }).historyRecord;
  if (!candidate || typeof candidate !== "object") return null;
  const rec = candidate as BookedTradeRecord;
  if (!rec.id || !rec.pageKey || !Array.isArray(rec.tickets) || rec.tickets.length === 0) {
    return null;
  }
  return rec;
}

export function buildBookedRecordFromVip(params: {
  pageKey: BookedHistoryPageKey;
  pageLabel: string;
  sourceLabel: string;
  res: VipAllExchangesResponse;
}): BookedTradeRecord | null {
  const readyTickets = params.res.tickets.filter((t) => t.status !== "unavailable");
  if (readyTickets.length === 0) return null;

  const tickets: BookedHistoryTicket[] = readyTickets.map((t) => ({
    bookmaker: t.bookmaker,
    exchangeSymbol: toExchangeSymbol(t.bookmaker),
    status: t.status,
    shareCode: t.shareCode ?? "",
    shareUrl: t.shareUrl ?? "",
    totalOdds: t.totalOdds || "1.00",
    stakeNgn: t.stakeNgn || params.res.stakeNgn || 2000,
    legsCount: t.legsCount || t.legs.length,
    legs: t.legs.slice(0, 30).map((l) => ({
      fixture: l.fixture,
      outcomeLabel: l.outcomeLabel,
      odds: l.odds,
      ...(l.playUrl ? { playUrl: l.playUrl } : {}),
    })),
  }));

  const firstLeg = tickets[0]?.legs[0];
  const maxLegs = Math.max(...tickets.map((t) => t.legsCount));
  const title =
    maxLegs === 1 && firstLeg
      ? `${firstLeg.fixture} (${firstLeg.outcomeLabel})`
      : `${params.sourceLabel} · ${maxLegs} legs`;

  const bookedAtIso = params.res.generatedAt || new Date().toISOString();
  const bookedAtMs = Date.parse(bookedAtIso) || Date.now();

  return {
    id: makeTradeId(params.pageKey),
    pageKey: params.pageKey,
    pageLabel: params.pageLabel,
    sourceLabel: params.sourceLabel,
    title: title.slice(0, 180),
    stakeNgn: params.res.stakeNgn || 2000,
    totalOddsLabel: summarizeOdds(tickets),
    codesSummary: summarizeCodes(tickets),
    tickets,
    bookedAtIso,
    bookedAtMs,
  };
}

export function buildBookedRecordFromSportyBet(params: {
  pageKey: BookedHistoryPageKey;
  pageLabel: string;
  sourceLabel: string;
  res: SportyBetBookingResponse;
  stakeNgn?: number;
}): BookedTradeRecord | null {
  if (!params.res.shareCode || params.res.bookedLegs.length === 0) return null;
  const stake = params.stakeNgn && params.stakeNgn > 0 ? params.stakeNgn : 2000;
  const ticket: BookedHistoryTicket = {
    bookmaker: "SportyBet",
    exchangeSymbol: "S",
    status: "booked",
    shareCode: params.res.shareCode,
    shareUrl: params.res.shareUrl || "",
    totalOdds: params.res.totalOdds || "1.00",
    stakeNgn: stake,
    legsCount: params.res.bookedCount || params.res.bookedLegs.length,
    legs: params.res.bookedLegs.slice(0, 30).map((l) => ({
      fixture: l.fixture,
      outcomeLabel: l.sportyOutcomeDesc || l.decodedPick,
      odds: Number(l.sportyOdds) || 1,
    })),
  };

  const title =
    ticket.legs.length === 1
      ? `${ticket.legs[0].fixture} (${ticket.legs[0].outcomeLabel})`
      : `${params.res.selectionLabel || params.sourceLabel} · ${ticket.legsCount} legs`;
  const bookedAtIso = params.res.generatedAt || new Date().toISOString();
  const bookedAtMs = Date.parse(bookedAtIso) || Date.now();

  return {
    id: makeTradeId(params.pageKey),
    pageKey: params.pageKey,
    pageLabel: params.pageLabel,
    sourceLabel: params.sourceLabel,
    title: title.slice(0, 180),
    stakeNgn: stake,
    totalOddsLabel: `@${ticket.totalOdds}`,
    codesSummary: `S: ${ticket.shareCode}`,
    tickets: [ticket],
    bookedAtIso,
    bookedAtMs,
  };
}

export function buildBookedRecordFromSurebet(params: {
  res: BookBothSurebetResponse;
  opportunity: SurebetOpportunity;
}): BookedTradeRecord | null {
  const { res, opportunity } = params;
  const tickets: BookedHistoryTicket[] = [];

  if (res.sportybet) {
    tickets.push({
      bookmaker: "SportyBet",
      exchangeSymbol: "S",
      status: "booked",
      shareCode: res.sportybet.shareCode,
      shareUrl: res.sportybet.shareUrl,
      totalOdds: res.sportybet.totalOdds,
      stakeNgn: res.sportybet.totalSportyStakeNgn,
      legsCount: res.sportybet.legs.length,
      legs: res.sportybet.legs.map((l) => ({
        fixture: opportunity.fixture,
        outcomeLabel: l.outcomeLabel,
        odds: l.odds,
      })),
    });
  }
  if (res.bet9ja) {
    tickets.push({
      bookmaker: "Bet9ja",
      exchangeSymbol: "9",
      status: "booked",
      shareCode: res.bet9ja.shareCode,
      shareUrl: res.bet9ja.shareUrl,
      totalOdds: res.bet9ja.totalOdds,
      stakeNgn: res.bet9ja.totalBet9jaStakeNgn,
      legsCount: res.bet9ja.legs.length,
      legs: res.bet9ja.legs.map((l) => ({
        fixture: opportunity.fixture,
        outcomeLabel: l.outcomeLabel,
        odds: l.odds,
      })),
    });
  }
  if (res.betpawa) {
    tickets.push({
      bookmaker: "betPawa",
      exchangeSymbol: "B",
      status: "booked",
      shareCode: res.betpawa.shareCode,
      shareUrl: res.betpawa.shareUrl,
      totalOdds: res.betpawa.totalOdds,
      stakeNgn: res.betpawa.totalBetPawaStakeNgn,
      legsCount: res.betpawa.legs.length,
      legs: res.betpawa.legs.map((l) => ({
        fixture: opportunity.fixture,
        outcomeLabel: l.outcomeLabel,
        odds: l.odds,
      })),
    });
  }
  if (res.onexbet && res.onexbet.tickets.length > 0) {
    tickets.push({
      bookmaker: "1xBet",
      exchangeSymbol: "X",
      status: "direct-link",
      shareCode: "",
      shareUrl: res.onexbet.tickets[0].playUrl || "",
      totalOdds: res.onexbet.tickets.map((t) => t.odds.toFixed(2)).join("/"),
      stakeNgn: res.onexbet.total1xBetStakeNgn,
      legsCount: res.onexbet.tickets.length,
      legs: res.onexbet.tickets.map((t) => ({
        fixture: opportunity.fixture,
        outcomeLabel: t.outcomeLabel,
        odds: t.odds,
        ...(t.playUrl ? { playUrl: t.playUrl } : {}),
      })),
    });
  }

  if (tickets.length === 0) return null;
  const totalStake =
    tickets.reduce((sum, t) => sum + (Number(t.stakeNgn) || 0), 0) ||
    opportunity.defaultTotalStakeNgn ||
    10000;
  const bookedAtIso = res.generatedAt || new Date().toISOString();
  const bookedAtMs = Date.parse(bookedAtIso) || Date.now();
  return {
    id: makeTradeId("surebet"),
    pageKey: "surebet",
    pageLabel: "SURETRADE",
    sourceLabel: `Book Both Sides · ${opportunity.marketType}`,
    title: `${opportunity.fixture} (${opportunity.roiPct >= 0 ? "+" : ""}${opportunity.roiPct.toFixed(2)}% ROI)`,
    stakeNgn: totalStake,
    totalOddsLabel: summarizeOdds(tickets),
    codesSummary: summarizeCodes(tickets),
    tickets,
    bookedAtIso,
    bookedAtMs,
  };
}

function mapBookedTicketCode(
  t: BookedTicketCode,
  fixture: string,
): BookedHistoryTicket {
  return {
    bookmaker: t.bookmaker,
    exchangeSymbol: toExchangeSymbol(t.bookmaker),
    status: t.status,
    shareCode: t.shareCode ?? "",
    shareUrl: t.shareUrl ?? "",
    totalOdds: t.odds ? t.odds.toFixed(2) : "1.00",
    stakeNgn: t.stakeNgn || 2000,
    legsCount: 1,
    legs: [
      {
        fixture,
        outcomeLabel: `${t.marketLabel ? `${t.marketLabel} · ` : ""}${t.outcomeLabel}`,
        odds: t.odds ?? 1,
        ...(t.shareUrl && t.bookmaker === "1xBet" ? { playUrl: t.shareUrl } : {}),
      },
    ],
  };
}

export function buildBookedRecordFromBackToLay(params: {
  res: BookBackToLayResponse;
  pair: BackToLayPair;
  stakeNgn: number;
}): BookedTradeRecord | null {
  const list = [params.res.backTicket, params.res.hedgeTicket]
    .filter((t): t is BookedTicketCode => Boolean(t && t.status !== "unavailable"))
    .map((t) => mapBookedTicketCode(t, params.res.fixture));
  if (list.length === 0) return null;

  const bookedAtIso = params.res.generatedAt || new Date().toISOString();
  const bookedAtMs = Date.parse(bookedAtIso) || Date.now();
  return {
    id: makeTradeId("b2l"),
    pageKey: "back-to-lay",
    pageLabel: "BACK-TO-LAY",
    sourceLabel: params.res.hedgeTicket ? "Back + Synthetic Lay" : "Back Order",
    title: `${params.res.fixture} (${params.pair.selectionLabel})`,
    stakeNgn: Math.max(100, params.stakeNgn || 2000),
    totalOddsLabel: summarizeOdds(list),
    codesSummary: summarizeCodes(list),
    tickets: list,
    bookedAtIso,
    bookedAtMs,
  };
}

export function buildBookedRecordFromLiveTrade(
  res: LiveTradeExecutionResponse,
): BookedTradeRecord | null {
  const list = res.tickets
    .filter((t) => t.status !== "unavailable")
    .map((t) => mapBookedTicketCode(t, res.fixture));
  if (list.length === 0) return null;

  const bookedAtIso = res.generatedAt || new Date().toISOString();
  const bookedAtMs = Date.parse(bookedAtIso) || Date.now();
  return {
    id: makeTradeId("live"),
    pageKey: "live-trading",
    pageLabel: "LIVE-TRADING",
    sourceLabel: `In-Play Trade · ${res.matchClock || "LIVE"}`,
    title: `${res.fixture} (${res.outcomeLabel})`,
    stakeNgn: res.stakeNgn || 5000,
    totalOddsLabel: summarizeOdds(list),
    codesSummary: summarizeCodes(list),
    tickets: list,
    bookedAtIso,
    bookedAtMs,
  };
}

export function readLocalBookedHistory(): BookedTradeRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BookedTradeRecord[]) : [];
  } catch {
    return [];
  }
}

export function writeLocalBookedHistory(records: BookedTradeRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    const sorted = [...records].sort((a, b) => b.bookedAtMs - a.bookedAtMs);
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(sorted));
  } catch {
    // Ignore storage quota issues
  }
}

export function getDeletedBookingIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(DELETED_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

export function markBookingIdDeleted(id: string): void {
  if (typeof window === "undefined") return;
  try {
    const set = getDeletedBookingIds();
    set.add(id);
    const arr = Array.from(set).slice(-2000);
    window.localStorage.setItem(DELETED_IDS_KEY, JSON.stringify(arr));
  } catch {
    // Ignore
  }
}

export async function fetchServerBookedHistory(
  pageKey?: BookedHistoryPageKey,
): Promise<BookedTradeRecord[]> {
  const qs = pageKey ? `?pageKey=${encodeURIComponent(pageKey)}` : "";
  const res = await fetch(`/api/booked-history${qs}`);
  if (!res.ok) return [];
  const data = (await res.json().catch(() => null)) as {
    records?: BookedTradeRecord[];
  } | null;
  return Array.isArray(data?.records) ? data.records : [];
}

export async function saveServerBookedHistory(
  record: BookedTradeRecord,
): Promise<void> {
  await fetch("/api/booked-history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(record),
  });
}

export async function deleteServerBookedHistory(id: string): Promise<void> {
  await fetch(`/api/booked-history/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
