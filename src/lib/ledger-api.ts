import type { BookedTradeRecord } from "./booked-history";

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

const LOCAL_SETTLEMENTS_KEY = "ace_trading_settlements_v1";

export function readLocalSettlements(): TradeSettlementRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_SETTLEMENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TradeSettlementRecord[]) : [];
  } catch {
    return [];
  }
}

export function writeLocalSettlements(records: TradeSettlementRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_SETTLEMENTS_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage issues
  }
}

export async function fetchServerSettlements(): Promise<TradeSettlementRecord[]> {
  const res = await fetch("/api/ledger/settlements");
  if (!res.ok) return [];
  const data = (await res.json().catch(() => null)) as {
    records?: TradeSettlementRecord[];
  } | null;
  return Array.isArray(data?.records) ? data.records : [];
}

export async function saveServerSettlement(
  record: TradeSettlementRecord,
): Promise<TradeSettlementRecord | null> {
  const res = await fetch("/api/ledger/settlements", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(record),
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as {
    record?: TradeSettlementRecord;
  } | null;
  return data?.record ?? null;
}

export async function deleteServerSettlement(tradeId: string): Promise<void> {
  await fetch(`/api/ledger/settlements/${encodeURIComponent(tradeId)}`, {
    method: "DELETE",
  });
}

export async function triggerAutoSettle(
  records: BookedTradeRecord[],
): Promise<{ settledCount: number; settlements: TradeSettlementRecord[] }> {
  const res = await fetch("/api/ledger/auto-settle", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ records }),
  });
  const data = (await res.json().catch(() => null)) as {
    settledCount?: number;
    settlements?: TradeSettlementRecord[];
    error?: string;
  } | null;
  if (!res.ok) {
    throw new Error(data?.error || "Auto-settlement failed.");
  }
  return {
    settledCount: data?.settledCount ?? 0,
    settlements: Array.isArray(data?.settlements) ? data.settlements : [],
  };
}
