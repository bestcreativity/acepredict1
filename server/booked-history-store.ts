import {
  isRemoteKvConfigured,
  readDataFileTextSync,
  remoteKvGetJson,
  remoteKvSetJson,
  writeDataAtomicSync,
} from "./runtime-storage.ts";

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
  bookmaker: "SportyBet" | "betPawa" | "1xBet" | "Bet9ja";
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

const VALID_PAGE_KEYS = new Set<BookedHistoryPageKey>([
  "tipstar",
  "soccertipsters",
  "dropping-odds",
  "surebet",
  "back-to-lay",
  "live-trading",
  "fixed-trade",
  "confluence",
  "safe-compounder",
  "high-odds-alpha",
  "value-edge",
  "fast-settle",
  "ht-ft",
  "correct-score",
  "combo-edge",
  "corners-cards",
  "bankroll-ledger",
  "virtual-desk",
]);

const HISTORY_FILE_NAME = "booked-history.json";
const KV_KEY = "acepredict:booked-history:v1";
const MAX_STORED_RECORDS = 10000;

let loaded = false;
let remoteHydrated = false;
let remoteHydrateInFlight: Promise<void> | null = null;
const historyMap = new Map<string, BookedTradeRecord>();

function ingestRecords(records: BookedTradeRecord[]): void {
  for (const rec of records) {
    if (rec && typeof rec.id === "string" && rec.id && VALID_PAGE_KEYS.has(rec.pageKey)) {
      historyMap.set(rec.id, rec);
    }
  }
}

function ensureLoaded(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = readDataFileTextSync(HISTORY_FILE_NAME);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { records?: BookedTradeRecord[] };
    if (Array.isArray(parsed.records)) {
      ingestRecords(parsed.records);
    }
  } catch (err) {
    console.warn("[BookedHistory] Could not read booked-history.json:", err);
  }
}

export async function hydrateBookedHistoryStore(forceRemote = false): Promise<void> {
  ensureLoaded();
  if (!isRemoteKvConfigured()) return;
  if (remoteHydrated && !forceRemote) return;
  if (remoteHydrateInFlight && !forceRemote) {
    await remoteHydrateInFlight;
    return;
  }
  let task: Promise<void> | null = null;
  task = (async () => {
    try {
      const remote = await remoteKvGetJson<{ records?: BookedTradeRecord[] }>(KV_KEY);
      if (Array.isArray(remote?.records)) {
        ingestRecords(remote.records);
      }
      remoteHydrated = true;
    } catch (err) {
      console.warn("[BookedHistory] Failed remote KV hydration:", err);
    } finally {
      if (remoteHydrateInFlight === task) remoteHydrateInFlight = null;
    }
  })();
  remoteHydrateInFlight = task;
  await task;
}

let pendingRemoteWrite: Promise<void> | null = null;

function flushToDisk(): void {
  try {
    const records = Array.from(historyMap.values()).sort(
      (a, b) => b.bookedAtMs - a.bookedAtMs,
    );
    if (records.length > MAX_STORED_RECORDS) {
      records.length = MAX_STORED_RECORDS;
      historyMap.clear();
      for (const rec of records) {
        historyMap.set(rec.id, rec);
      }
    }
    const payload = { updatedAt: new Date().toISOString(), records };
    writeDataAtomicSync(HISTORY_FILE_NAME, JSON.stringify(payload, null, 2));
    if (isRemoteKvConfigured()) {
      const task = remoteKvSetJson(KV_KEY, payload)
        .then(() => undefined)
        .catch(() => undefined)
        .finally(() => {
          if (pendingRemoteWrite === task) pendingRemoteWrite = null;
        });
      pendingRemoteWrite = task;
    }
  } catch (err) {
    console.warn("[BookedHistory] Could not persist booked-history.json:", err);
  }
}

export async function awaitBookedHistoryFlush(): Promise<void> {
  if (pendingRemoteWrite) {
    await pendingRemoteWrite;
  }
}

export function isValidPageKey(value: string): value is BookedHistoryPageKey {
  return VALID_PAGE_KEYS.has(value as BookedHistoryPageKey);
}

export function sanitizeBookedTradeRecord(raw: unknown): BookedTradeRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  const rawId = typeof obj.id === "string" ? obj.id.trim() : "";
  const id = rawId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 128);
  const pageKey = typeof obj.pageKey === "string" ? obj.pageKey.trim() : "";
  if (!id || !isValidPageKey(pageKey)) return null;

  const pageLabel = String(obj.pageLabel ?? "").trim().slice(0, 40) || pageKey;
  const sourceLabel = String(obj.sourceLabel ?? "").trim().slice(0, 120) || "Booked Trade";
  const title = String(obj.title ?? "").trim().slice(0, 180) || "Booked Ticket";
  const stakeRaw = Number(obj.stakeNgn);
  const stakeNgn = Number.isFinite(stakeRaw) && stakeRaw > 0 ? Math.min(100_000_000, stakeRaw) : 2000;
  const totalOddsLabel = String(obj.totalOddsLabel ?? "").trim().slice(0, 64) || "1.00";
  const codesSummary = String(obj.codesSummary ?? "").trim().slice(0, 240);

  const rawTickets = Array.isArray(obj.tickets) ? obj.tickets.slice(0, 4) : [];
  const tickets: BookedHistoryTicket[] = rawTickets
    .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
    .map((t) => {
      const bmRaw = String(t.bookmaker ?? "SportyBet");
      const bookmaker: BookedHistoryTicket["bookmaker"] =
        bmRaw === "betPawa" || bmRaw === "1xBet" || bmRaw === "Bet9ja"
          ? bmRaw
          : "SportyBet";
      const symbolMap: Record<BookedHistoryTicket["bookmaker"], BookedHistoryTicket["exchangeSymbol"]> = {
        SportyBet: "S",
        betPawa: "B",
        "1xBet": "X",
        Bet9ja: "9",
      };
      const statusRaw = String(t.status ?? "booked");
      const status: BookedHistoryTicket["status"] =
        statusRaw === "direct-link" || statusRaw === "unavailable" ? statusRaw : "booked";
      const rawLegs = Array.isArray(t.legs) ? t.legs.slice(0, 30) : [];
      const legs: BookedHistoryLeg[] = rawLegs
        .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === "object"))
        .map((l) => {
          const playUrl = typeof l.playUrl === "string" && l.playUrl.trim() ? l.playUrl.trim().slice(0, 512) : undefined;
          const oddsNum = Number(l.odds);
          return {
            fixture: String(l.fixture ?? "").trim().slice(0, 140),
            outcomeLabel: String(l.outcomeLabel ?? "").trim().slice(0, 120),
            odds: Number.isFinite(oddsNum) && oddsNum > 0 ? Math.round(oddsNum * 100) / 100 : 1,
            ...(playUrl ? { playUrl } : {}),
          };
        });

      const tStake = Number(t.stakeNgn);
      const tLegsCount = Number(t.legsCount);
      return {
        bookmaker,
        exchangeSymbol: symbolMap[bookmaker],
        status,
        shareCode: String(t.shareCode ?? "").trim().slice(0, 64),
        shareUrl: String(t.shareUrl ?? "").trim().slice(0, 512),
        totalOdds: String(t.totalOdds ?? "1.00").trim().slice(0, 24) || "1.00",
        stakeNgn: Number.isFinite(tStake) && tStake >= 0 ? tStake : stakeNgn,
        legsCount: Number.isFinite(tLegsCount) && tLegsCount >= 0 ? tLegsCount : legs.length,
        legs,
      };
    });

  if (tickets.length === 0) return null;

  const bookedAtMsRaw = Number(obj.bookedAtMs);
  const bookedAtMs =
    Number.isFinite(bookedAtMsRaw) && bookedAtMsRaw > 0 ? bookedAtMsRaw : Date.now();
  const bookedAtIso =
    typeof obj.bookedAtIso === "string" && obj.bookedAtIso.trim().length >= 10
      ? obj.bookedAtIso.trim().slice(0, 40)
      : new Date(bookedAtMs).toISOString();

  return {
    id,
    pageKey,
    pageLabel,
    sourceLabel,
    title,
    stakeNgn,
    totalOddsLabel,
    codesSummary,
    tickets,
    bookedAtIso,
    bookedAtMs,
  };
}

export function listBookedTrades(pageKey?: BookedHistoryPageKey | null): BookedTradeRecord[] {
  ensureLoaded();
  const all = Array.from(historyMap.values());
  const filtered = pageKey ? all.filter((r) => r.pageKey === pageKey) : all;
  return filtered.sort((a, b) => b.bookedAtMs - a.bookedAtMs);
}

export function saveBookedTrade(record: BookedTradeRecord): BookedTradeRecord {
  ensureLoaded();
  historyMap.set(record.id, record);
  flushToDisk();
  return record;
}

export function deleteBookedTrade(id: string): boolean {
  ensureLoaded();
  const existed = historyMap.delete(id);
  if (existed) {
    flushToDisk();
  }
  return existed;
}

export const SERVER_PAGE_KEY_LABELS: Record<BookedHistoryPageKey, string> = {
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

export function resolveServerPageKey(label: string): BookedHistoryPageKey {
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

function makeServerTradeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 20) || "bh";
  return `${safePrefix}_${Date.now()}_${rand}`;
}

function toSymbol(bm: string): "S" | "B" | "X" | "9" {
  if (bm === "betPawa") return "B";
  if (bm === "1xBet") return "X";
  if (bm === "Bet9ja") return "9";
  return "S";
}

function toBookmaker(bm: string): BookedHistoryTicket["bookmaker"] {
  if (bm === "betPawa" || bm === "1xBet" || bm === "Bet9ja") return bm;
  return "SportyBet";
}

function buildCodesSummary(tickets: BookedHistoryTicket[]): string {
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

function buildOddsSummary(tickets: BookedHistoryTicket[]): string {
  const ready = tickets.filter((t) => t.status !== "unavailable");
  if (ready.length === 0) return "1.00";
  if (ready.length === 1) return `@${ready[0].totalOdds}`;
  return ready
    .slice(0, 4)
    .map((t) => `${t.exchangeSymbol}@${t.totalOdds}`)
    .join(" · ")
    .slice(0, 64);
}

export function recordVipBookingOnServer(params: {
  pageKey: BookedHistoryPageKey;
  pageLabel?: string;
  sourceLabel: string;
  result: {
    stakeNgn: number;
    generatedAt?: string;
    tickets: Array<{
      bookmaker: string;
      status: "booked" | "direct-link" | "unavailable";
      shareCode: string | null;
      shareUrl: string | null;
      totalOdds: string;
      stakeNgn: number;
      legsCount: number;
      legs: Array<{
        fixture: string;
        outcomeLabel: string;
        odds: number;
        playUrl?: string;
      }>;
    }>;
  };
}): BookedTradeRecord | null {
  const ready = params.result.tickets.filter((t) => t.status !== "unavailable");
  if (ready.length === 0) return null;

  const tickets: BookedHistoryTicket[] = ready.map((t) => {
    const bm = toBookmaker(t.bookmaker);
    return {
      bookmaker: bm,
      exchangeSymbol: toSymbol(bm),
      status: t.status,
      shareCode: t.shareCode ?? "",
      shareUrl: t.shareUrl ?? "",
      totalOdds: t.totalOdds || "1.00",
      stakeNgn: t.stakeNgn || params.result.stakeNgn || 2000,
      legsCount: t.legsCount || t.legs.length,
      legs: t.legs.slice(0, 30).map((l) => ({
        fixture: l.fixture,
        outcomeLabel: l.outcomeLabel,
        odds: Number(l.odds) || 1,
        ...(l.playUrl ? { playUrl: l.playUrl } : {}),
      })),
    };
  });

  const firstLeg = tickets[0]?.legs[0];
  const maxLegs = Math.max(...tickets.map((t) => t.legsCount));
  const title =
    maxLegs === 1 && firstLeg
      ? `${firstLeg.fixture} (${firstLeg.outcomeLabel})`
      : `${params.sourceLabel} · ${maxLegs} legs`;
  const bookedAtIso = params.result.generatedAt || new Date().toISOString();
  const bookedAtMs = Date.parse(bookedAtIso) || Date.now();

  const record: BookedTradeRecord = {
    id: makeServerTradeId(params.pageKey),
    pageKey: params.pageKey,
    pageLabel: params.pageLabel || SERVER_PAGE_KEY_LABELS[params.pageKey],
    sourceLabel: params.sourceLabel,
    title: title.slice(0, 180),
    stakeNgn: params.result.stakeNgn || 2000,
    totalOddsLabel: buildOddsSummary(tickets),
    codesSummary: buildCodesSummary(tickets),
    tickets,
    bookedAtIso,
    bookedAtMs,
  };
  return saveBookedTrade(record);
}

export function recordSportyBookingOnServer(params: {
  pageKey: BookedHistoryPageKey;
  pageLabel?: string;
  sourceLabel: string;
  stakeNgn?: number;
  result: {
    shareCode: string;
    shareUrl: string;
    totalOdds: string;
    bookedCount: number;
    selectionLabel: string;
    generatedAt?: string;
    bookedLegs: Array<{
      fixture: string;
      sportyOutcomeDesc: string;
      decodedPick: string;
      sportyOdds: string;
    }>;
  };
}): BookedTradeRecord | null {
  if (!params.result.shareCode || params.result.bookedLegs.length === 0) return null;
  const stake = params.stakeNgn && params.stakeNgn > 0 ? params.stakeNgn : 2000;
  const ticket: BookedHistoryTicket = {
    bookmaker: "SportyBet",
    exchangeSymbol: "S",
    status: "booked",
    shareCode: params.result.shareCode,
    shareUrl: params.result.shareUrl || "",
    totalOdds: params.result.totalOdds || "1.00",
    stakeNgn: stake,
    legsCount: params.result.bookedCount || params.result.bookedLegs.length,
    legs: params.result.bookedLegs.slice(0, 30).map((l) => ({
      fixture: l.fixture,
      outcomeLabel: l.sportyOutcomeDesc || l.decodedPick,
      odds: Number(l.sportyOdds) || 1,
    })),
  };
  const title =
    ticket.legs.length === 1
      ? `${ticket.legs[0].fixture} (${ticket.legs[0].outcomeLabel})`
      : `${params.result.selectionLabel || params.sourceLabel} · ${ticket.legsCount} legs`;
  const bookedAtIso = params.result.generatedAt || new Date().toISOString();
  const bookedAtMs = Date.parse(bookedAtIso) || Date.now();

  const record: BookedTradeRecord = {
    id: makeServerTradeId(params.pageKey),
    pageKey: params.pageKey,
    pageLabel: params.pageLabel || SERVER_PAGE_KEY_LABELS[params.pageKey],
    sourceLabel: params.sourceLabel,
    title: title.slice(0, 180),
    stakeNgn: stake,
    totalOddsLabel: `@${ticket.totalOdds}`,
    codesSummary: `S: ${ticket.shareCode}`,
    tickets: [ticket],
    bookedAtIso,
    bookedAtMs,
  };
  return saveBookedTrade(record);
}

export function recordSurebetBothOnServer(res: {
  fixture: string;
  generatedAt?: string;
  sportybet: {
    shareCode: string;
    shareUrl: string;
    totalOdds: string;
    totalSportyStakeNgn: number;
    legs: Array<{ outcomeLabel: string; odds: number }>;
  } | null;
  bet9ja: {
    shareCode: string;
    shareUrl: string;
    totalOdds: string;
    totalBet9jaStakeNgn: number;
    legs: Array<{ outcomeLabel: string; odds: number }>;
  } | null;
  betpawa: {
    shareCode: string;
    shareUrl: string;
    totalOdds: string;
    totalBetPawaStakeNgn: number;
    legs: Array<{ outcomeLabel: string; odds: number }>;
  } | null;
  onexbet: {
    total1xBetStakeNgn: number;
    tickets: Array<{ outcomeLabel: string; odds: number; playUrl?: string }>;
  } | null;
}): BookedTradeRecord | null {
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
        fixture: res.fixture,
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
        fixture: res.fixture,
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
        fixture: res.fixture,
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
        fixture: res.fixture,
        outcomeLabel: t.outcomeLabel,
        odds: t.odds,
        ...(t.playUrl ? { playUrl: t.playUrl } : {}),
      })),
    });
  }

  if (tickets.length === 0) return null;
  const totalStake = tickets.reduce((sum, t) => sum + (Number(t.stakeNgn) || 0), 0) || 10000;
  const bookedAtIso = res.generatedAt || new Date().toISOString();
  const bookedAtMs = Date.parse(bookedAtIso) || Date.now();

  const record: BookedTradeRecord = {
    id: makeServerTradeId("surebet"),
    pageKey: "surebet",
    pageLabel: "SURETRADE",
    sourceLabel: "Book Both Sides",
    title: res.fixture.slice(0, 180),
    stakeNgn: totalStake,
    totalOddsLabel: buildOddsSummary(tickets),
    codesSummary: buildCodesSummary(tickets),
    tickets,
    bookedAtIso,
    bookedAtMs,
  };
  return saveBookedTrade(record);
}

export function recordSingleSurebetLegOnServer(params: {
  bookmaker: BookedHistoryTicket["bookmaker"];
  fixture: string;
  shareCode: string;
  shareUrl: string;
  totalOdds: string;
  stakeNgn: number;
  legs: Array<{ outcomeLabel: string; odds: number; playUrl?: string }>;
}): BookedTradeRecord | null {
  if (params.legs.length === 0) return null;
  const ticket: BookedHistoryTicket = {
    bookmaker: params.bookmaker,
    exchangeSymbol: toSymbol(params.bookmaker),
    status: params.shareCode ? "booked" : "direct-link",
    shareCode: params.shareCode,
    shareUrl: params.shareUrl,
    totalOdds: params.totalOdds || "1.00",
    stakeNgn: params.stakeNgn || 2000,
    legsCount: params.legs.length,
    legs: params.legs.map((l) => ({
      fixture: params.fixture,
      outcomeLabel: l.outcomeLabel,
      odds: Number(l.odds) || 1,
      ...(l.playUrl ? { playUrl: l.playUrl } : {}),
    })),
  };
  const nowIso = new Date().toISOString();
  const record: BookedTradeRecord = {
    id: makeServerTradeId("surebet"),
    pageKey: "surebet",
    pageLabel: "SURETRADE",
    sourceLabel: `Exchange ${ticket.exchangeSymbol} Leg`,
    title: params.fixture.slice(0, 180),
    stakeNgn: ticket.stakeNgn,
    totalOddsLabel: `@${ticket.totalOdds}`,
    codesSummary: buildCodesSummary([ticket]),
    tickets: [ticket],
    bookedAtIso: nowIso,
    bookedAtMs: Date.now(),
  };
  return saveBookedTrade(record);
}

function mapServerTicketCode(
  t: {
    bookmaker: string;
    status: "booked" | "direct-link" | "unavailable";
    shareCode: string | null;
    shareUrl: string | null;
    odds: number | null;
    stakeNgn: number;
    outcomeLabel: string;
    marketLabel: string;
  },
  fixture: string,
): BookedHistoryTicket {
  const bm = toBookmaker(t.bookmaker);
  return {
    bookmaker: bm,
    exchangeSymbol: toSymbol(bm),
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
        ...(t.shareUrl && bm === "1xBet" ? { playUrl: t.shareUrl } : {}),
      },
    ],
  };
}

export function recordBackToLayBookingOnServer(params: {
  stakeNgn: number;
  res: {
    fixture: string;
    selectionLabel: string;
    generatedAt?: string;
    backTicket: Parameters<typeof mapServerTicketCode>[0];
    hedgeTicket: Parameters<typeof mapServerTicketCode>[0] | null;
  };
}): BookedTradeRecord | null {
  const list = [params.res.backTicket, params.res.hedgeTicket]
    .filter((t): t is NonNullable<typeof t> => Boolean(t && t.status !== "unavailable"))
    .map((t) => mapServerTicketCode(t, params.res.fixture));
  if (list.length === 0) return null;

  const bookedAtIso = params.res.generatedAt || new Date().toISOString();
  const bookedAtMs = Date.parse(bookedAtIso) || Date.now();
  const record: BookedTradeRecord = {
    id: makeServerTradeId("b2l"),
    pageKey: "back-to-lay",
    pageLabel: "BACK-TO-LAY",
    sourceLabel: params.res.hedgeTicket ? "Back + Synthetic Lay" : "Back Order",
    title: `${params.res.fixture} (${params.res.selectionLabel})`.slice(0, 180),
    stakeNgn: Math.max(100, params.stakeNgn || 2000),
    totalOddsLabel: buildOddsSummary(list),
    codesSummary: buildCodesSummary(list),
    tickets: list,
    bookedAtIso,
    bookedAtMs,
  };
  return saveBookedTrade(record);
}

export function recordLiveTradeBookingOnServer(res: {
  fixture: string;
  outcomeLabel: string;
  matchClock?: string;
  stakeNgn: number;
  generatedAt?: string;
  tickets: Array<Parameters<typeof mapServerTicketCode>[0]>;
}): BookedTradeRecord | null {
  const list = res.tickets
    .filter((t) => t.status !== "unavailable")
    .map((t) => mapServerTicketCode(t, res.fixture));
  if (list.length === 0) return null;

  const bookedAtIso = res.generatedAt || new Date().toISOString();
  const bookedAtMs = Date.parse(bookedAtIso) || Date.now();
  const record: BookedTradeRecord = {
    id: makeServerTradeId("live"),
    pageKey: "live-trading",
    pageLabel: "LIVE-TRADING",
    sourceLabel: `In-Play Trade · ${res.matchClock || "LIVE"}`,
    title: `${res.fixture} (${res.outcomeLabel})`.slice(0, 180),
    stakeNgn: res.stakeNgn || 5000,
    totalOddsLabel: buildOddsSummary(list),
    codesSummary: buildCodesSummary(list),
    tickets: list,
    bookedAtIso,
    bookedAtMs,
  };
  return saveBookedTrade(record);
}

