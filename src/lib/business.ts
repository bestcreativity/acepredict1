import type { DailyMatch } from "./matches-api";

export type CurrencyCode = "USD" | "NGN" | "GBP" | "EUR";

export interface BankrollConfig {
  currency: CurrencyCode;
  bankroll: number;
  kellyMultiplier: 0.25 | 0.5 | 1.0;
  isProMember: boolean;
  unlockedMatchIds: string[];
  freeUnlocksUsedDate: string;
  freeUnlocksUsedCount: number;
}

const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  USD: "$",
  NGN: "₦",
  GBP: "£",
  EUR: "€",
};

const BANKROLL_STORAGE_KEY = "ace:bankroll-config-v1";
export const FREE_DAILY_VIP_ALLOWANCE = 2;

export function getCurrencySymbol(code: CurrencyCode): string {
  return CURRENCY_SYMBOLS[code] ?? "$";
}

export function formatMoney(amount: number, currency: CurrencyCode): string {
  const sym = getCurrencySymbol(currency);
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString(undefined, {
    minimumFractionDigits: abs >= 1000 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return amount < 0 ? `-${sym}${formatted}` : `${sym}${formatted}`;
}

export function loadBankrollConfig(): BankrollConfig {
  const today = new Date().toISOString().slice(0, 10);
  const fallback: BankrollConfig = {
    currency: "USD",
    bankroll: 1000,
    kellyMultiplier: 0.5,
    isProMember: false,
    unlockedMatchIds: [],
    freeUnlocksUsedDate: today,
    freeUnlocksUsedCount: 0,
  };

  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(BANKROLL_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<BankrollConfig>;
    const sameDay = parsed.freeUnlocksUsedDate === today;
    return {
      currency:
        parsed.currency && parsed.currency in CURRENCY_SYMBOLS
          ? parsed.currency
          : "USD",
      bankroll:
        typeof parsed.bankroll === "number" && parsed.bankroll > 0
          ? parsed.bankroll
          : 1000,
      kellyMultiplier:
        parsed.kellyMultiplier === 0.25 ||
        parsed.kellyMultiplier === 0.5 ||
        parsed.kellyMultiplier === 1.0
          ? parsed.kellyMultiplier
          : 0.5,
      isProMember: Boolean(parsed.isProMember),
      unlockedMatchIds: Array.isArray(parsed.unlockedMatchIds)
        ? parsed.unlockedMatchIds
        : [],
      freeUnlocksUsedDate: today,
      freeUnlocksUsedCount: sameDay
        ? Number(parsed.freeUnlocksUsedCount) || 0
        : 0,
    };
  } catch {
    return fallback;
  }
}

export function saveBankrollConfig(cfg: BankrollConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BANKROLL_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    /* ignore storage errors */
  }
}

export function calculateRecommendedStake(
  kellyPct: number | undefined,
  cfg: BankrollConfig,
): { stakePct: number; stakeAmount: number } {
  const basePct = typeof kellyPct === "number" && kellyPct > 0 ? kellyPct : 1.5;
  // basePct is already half-Kelly scaled (0.5% - 5.5%); scale relative to 0.5 default
  const multiplierScale = cfg.kellyMultiplier / 0.5;
  const stakePct = Math.min(8, Math.max(0.5, Math.round(basePct * multiplierScale * 10) / 10));
  const stakeAmount = Math.round(((cfg.bankroll * stakePct) / 100) * 100) / 100;
  return { stakePct, stakeAmount };
}

/**
 * Determines whether a match's high-conviction edge pick requires a VIP/Ad unlock.
 * Standard slate fixtures remain open so visitors always see immediate product value;
 * the highest-edge +EV picks beyond the free showcase require Pro Access, a free daily unlock, or watching a rewarded ad.
 */
export function isMatchVipGated(match: DailyMatch, indexInList: number): boolean {
  if (indexInList < 2) return false;
  return (
    match.model.conviction === "High Conviction" ||
    (match.model.bestPick.edgePct ?? 0) >= 3.0
  );
}
