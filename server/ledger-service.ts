import {
  isRemoteKvConfigured,
  readDataFileTextSync,
  remoteKvGetJson,
  remoteKvSetJson,
  writeDataAtomicSync,
} from "./runtime-storage.ts";
import type { BookedTradeRecord } from "./booked-history-store.ts";
import { fetchDailyMatches } from "./matches-service.ts";
import type { DailyMatch } from "./prediction-engine.ts";
import { teamSimilarity } from "./sportybet-service.ts";

export type SettlementStatus = "pending" | "won" | "lost" | "void";

export interface TradeSettlementRecord {
  id: string;
  tradeId: string;
  status: SettlementStatus;
  payoutNgn: number;
  closingOdds: number;
  note: string;
  settledAtMs: number;
}

const SETTLEMENTS_FILE_NAME = "trade-settlements.json";
const KV_KEY = "acepredict:ledger:v1";

let loaded = false;
let remoteHydrated = false;
let remoteHydrateInFlight: Promise<void> | null = null;
const settlementsMap = new Map<string, TradeSettlementRecord>();

function ensureLoaded(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = readDataFileTextSync(SETTLEMENTS_FILE_NAME);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { records?: TradeSettlementRecord[] };
    if (Array.isArray(parsed.records)) {
      for (const rec of parsed.records) {
        if (rec && typeof rec.tradeId === "string" && rec.tradeId) {
          settlementsMap.set(rec.tradeId, rec);
        }
      }
    }
  } catch (err) {
    console.warn("[Ledger] Could not read trade-settlements.json:", err);
  }
}

export async function hydrateLedgerStore(forceRemote = false): Promise<void> {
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
      const remote = await remoteKvGetJson<{ records?: TradeSettlementRecord[] }>(KV_KEY);
      if (Array.isArray(remote?.records)) {
        for (const rec of remote.records) {
          if (rec && typeof rec.tradeId === "string" && rec.tradeId && !settlementsMap.has(rec.tradeId)) {
            settlementsMap.set(rec.tradeId, rec);
          }
        }
      }
      remoteHydrated = true;
    } catch (err) {
      console.warn("[Ledger] Failed remote KV hydration:", err);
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
    const records = Array.from(settlementsMap.values()).sort(
      (a, b) => b.settledAtMs - a.settledAtMs,
    );
    const payload = { updatedAt: new Date().toISOString(), records };
    writeDataAtomicSync(SETTLEMENTS_FILE_NAME, JSON.stringify(payload, null, 2));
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
    console.warn("[Ledger] Could not write trade-settlements.json:", err);
  }
}

export async function awaitLedgerFlush(): Promise<void> {
  if (pendingRemoteWrite) {
    await pendingRemoteWrite;
  }
}

export function sanitizeSettlementInput(raw: unknown): TradeSettlementRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const rawId = typeof obj.tradeId === "string" ? obj.tradeId.trim() : typeof obj.id === "string" ? obj.id.trim() : "";
  const id = rawId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 128);
  if (!id) return null;

  const statusRaw = String(obj.status ?? "pending").trim().toLowerCase();
  const status: SettlementStatus =
    statusRaw === "won" || statusRaw === "lost" || statusRaw === "void"
      ? statusRaw
      : "pending";

  const payoutRaw = Number(obj.payoutNgn);
  const payoutNgn =
    Number.isFinite(payoutRaw) && payoutRaw >= 0 ? Math.min(1_000_000_000, Math.round(payoutRaw * 100) / 100) : 0;

  const closingRaw = Number(obj.closingOdds);
  const closingOdds =
    Number.isFinite(closingRaw) && closingRaw >= 0 ? Math.min(10_000, Math.round(closingRaw * 100) / 100) : 0;

  const note = String(obj.note ?? "").trim().slice(0, 200);
  const settledAtMsRaw = Number(obj.settledAtMs);
  const settledAtMs =
    Number.isFinite(settledAtMsRaw) && settledAtMsRaw > 0 ? settledAtMsRaw : Date.now();

  return {
    id,
    tradeId: id,
    status,
    payoutNgn,
    closingOdds,
    note,
    settledAtMs,
  };
}

export function listSettlements(): TradeSettlementRecord[] {
  ensureLoaded();
  return Array.from(settlementsMap.values()).sort((a, b) => b.settledAtMs - a.settledAtMs);
}

export function upsertSettlement(record: TradeSettlementRecord): TradeSettlementRecord {
  ensureLoaded();
  settlementsMap.set(record.tradeId, record);
  flushToDisk();
  return record;
}

export function deleteSettlement(tradeId: string): boolean {
  ensureLoaded();
  const existed = settlementsMap.delete(tradeId);
  if (existed) flushToDisk();
  return existed;
}

function splitFixtureTeams(fixture: string): [string, string] | null {
  const parts = fixture.split(/\s+vs\.?\s+|\s+-\s+/i);
  if (parts.length < 2) return null;
  return [parts[0].trim(), parts[1].trim()];
}

function evaluateLegOutcome(
  outcomeLabel: string,
  match: DailyMatch,
): "won" | "lost" | "void" | "unknown" {
  const hg = Number(match.home.score);
  const ag = Number(match.away.score);
  if (!Number.isFinite(hg) || !Number.isFinite(ag)) return "unknown";

  const tot = hg + ag;
  const lower = outcomeLabel.toLowerCase();

  if (/\bcorner|\bcard|\bbooking/i.test(lower)) return "unknown";

  // Correct Score e.g. "1:0" or "2-1"
  const cs = lower.match(/\b(\d+)\s*[:\-]\s*(\d+)\b/);
  if (cs && !lower.includes("ht/ft") && !lower.includes("over") && !lower.includes("under")) {
    return hg === Number(cs[1]) && ag === Number(cs[2]) ? "won" : "lost";
  }

  // Double Chance & Over/Under or Double Chance & GG
  if ((lower.includes("1x") || lower.includes("x2") || lower.includes("12") || lower.includes("home/draw") || lower.includes("draw/away")) && lower.includes("&")) {
    const dcHit =
      lower.includes("1x") || lower.includes("home/draw")
        ? hg >= ag
        : lower.includes("x2") || lower.includes("draw/away")
          ? ag >= hg
          : hg !== ag;
    if (lower.includes("gg") || lower.includes("yes")) {
      return dcHit && hg > 0 && ag > 0 ? "won" : "lost";
    }
    const lineMatch = lower.match(/(over|under)\s*(\d+(?:\.\d+)?)/);
    if (lineMatch) {
      const line = parseFloat(lineMatch[2]);
      const goalHit = lineMatch[1] === "under" ? tot < line : tot > line;
      return dcHit && goalHit ? "won" : "lost";
    }
  }

  // Win & GG
  if (lower.includes("& gg") || lower.includes("& yes")) {
    const sideWin = lower.includes(match.away.name.toLowerCase()) || lower.includes("away") ? ag > hg : hg > ag;
    return sideWin && hg > 0 && ag > 0 ? "won" : "lost";
  }

  // Win & Over
  if (lower.includes("& over") || lower.includes("& under")) {
    const sideWin = lower.includes(match.away.name.toLowerCase()) || lower.includes("away") ? ag > hg : hg > ag;
    const lm = lower.match(/(over|under)\s*(\d+(?:\.\d+)?)/);
    if (lm) {
      const line = parseFloat(lm[2]);
      const goalHit = lm[1] === "under" ? tot < line : tot > line;
      return sideWin && goalHit ? "won" : "lost";
    }
  }

  // BTTS
  if (/\b(gg|btts yes|both teams.*yes)\b/i.test(lower)) {
    return hg > 0 && ag > 0 ? "won" : "lost";
  }
  if (/\b(ng|btts no|both teams.*no)\b/i.test(lower)) {
    return hg === 0 || ag === 0 ? "won" : "lost";
  }

  // Over / Under (FT only when not 1H)
  if (!/\b(1h|ht|1st half)\b/i.test(lower) && /\b(over|under)\b/i.test(lower)) {
    const lm = lower.match(/(over|under)\s*(\d+(?:\.\d+)?)/);
    if (lm) {
      const line = parseFloat(lm[2]);
      return lm[1] === "under" ? (tot < line ? "won" : "lost") : tot > line ? "won" : "lost";
    }
  }

  // DNB
  if (/\bdnb|draw no bet\b/i.test(lower)) {
    if (hg === ag) return "void";
    const isAway = teamSimilarity(outcomeLabel, match.away.name) > teamSimilarity(outcomeLabel, match.home.name) || /\baway\b/i.test(lower);
    return isAway ? (ag > hg ? "won" : "lost") : hg > ag ? "won" : "lost";
  }

  // Double Chance
  if (/\b1x\b/i.test(lower)) return hg >= ag ? "won" : "lost";
  if (/\bx2\b/i.test(lower)) return ag >= hg ? "won" : "lost";
  if (/\b12\b/i.test(lower)) return hg !== ag ? "won" : "lost";

  // 1X2 Moneyline
  if (/\bdraw\b/i.test(lower)) return hg === ag ? "won" : "lost";
  if (/\baway\b/i.test(lower) || teamSimilarity(outcomeLabel, match.away.name) >= 0.6) {
    return ag > hg ? "won" : "lost";
  }
  if (/\bhome\b/i.test(lower) || teamSimilarity(outcomeLabel, match.home.name) >= 0.6) {
    return hg > ag ? "won" : "lost";
  }

  return "unknown";
}

export async function autoSettleBookedTrades(
  records: BookedTradeRecord[],
): Promise<{
  settledCount: number;
  settlements: TradeSettlementRecord[];
}> {
  ensureLoaded();
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  const d1 = today.toISOString().slice(0, 10);
  const d2 = yesterday.toISOString().slice(0, 10);

  const [mTodayRes, mYestRes] = await Promise.allSettled([
    fetchDailyMatches(d1, false),
    fetchDailyMatches(d2, false),
  ]);

  const finishedMatches: DailyMatch[] = [
    ...(mTodayRes.status === "fulfilled" ? mTodayRes.value.matches : []),
    ...(mYestRes.status === "fulfilled" ? mYestRes.value.matches : []),
  ].filter((m) => m.statusState === "post");

  let settledCount = 0;

  for (const rec of records) {
    const existing = settlementsMap.get(rec.id);
    if (existing && existing.status !== "pending") continue;

    const primaryTicket = rec.tickets.find((t) => t.status !== "unavailable") ?? rec.tickets[0];
    if (!primaryTicket || primaryTicket.legs.length === 0) continue;

    let allWon = true;
    let anyLost = false;
    let allVoid = true;
    let unknownFound = false;
    const scoreNotes: string[] = [];

    for (const leg of primaryTicket.legs) {
      const teams = splitFixtureTeams(leg.fixture);
      if (!teams) {
        unknownFound = true;
        continue;
      }
      const matched = finishedMatches.find(
        (m) =>
          teamSimilarity(teams[0], m.home.name) >= 0.62 &&
          teamSimilarity(teams[1], m.away.name) >= 0.62,
      );
      if (!matched) {
        unknownFound = true;
        continue;
      }
      scoreNotes.push(`${matched.home.shortName} ${matched.home.score}-${matched.away.score} ${matched.away.shortName}`);
      const res = evaluateLegOutcome(leg.outcomeLabel, matched);
      if (res === "lost") {
        anyLost = true;
        allWon = false;
        allVoid = false;
      } else if (res === "won") {
        allVoid = false;
      } else if (res === "unknown") {
        unknownFound = true;
      }
    }

    if (anyLost) {
      upsertSettlement({
        id: rec.id,
        tradeId: rec.id,
        status: "lost",
        payoutNgn: 0,
        closingOdds: 0,
        note: scoreNotes.slice(0, 2).join(" · "),
        settledAtMs: Date.now(),
      });
      settledCount++;
    } else if (!unknownFound && allWon && !allVoid) {
      const totalOdds = parseFloat(primaryTicket.totalOdds) || 1;
      upsertSettlement({
        id: rec.id,
        tradeId: rec.id,
        status: "won",
        payoutNgn: Math.round(rec.stakeNgn * totalOdds * 100) / 100,
        closingOdds: totalOdds,
        note: scoreNotes.slice(0, 2).join(" · "),
        settledAtMs: Date.now(),
      });
      settledCount++;
    } else if (!unknownFound && allVoid) {
      upsertSettlement({
        id: rec.id,
        tradeId: rec.id,
        status: "void",
        payoutNgn: rec.stakeNgn,
        closingOdds: 1,
        note: "Void / Push",
        settledAtMs: Date.now(),
      });
      settledCount++;
    }
  }

  return { settledCount, settlements: listSettlements() };
}
