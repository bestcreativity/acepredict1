export type UpstreamBookmaker = "SportyBet" | "Bet9ja" | "betPawa" | "1xBet";

export const EXCHANGE_SYMBOL: Record<UpstreamBookmaker, string> = {
  SportyBet: "S",
  betPawa: "B",
  "1xBet": "X",
  Bet9ja: "9",
};

export function getExchangeSymbol(name: string): string {
  return (EXCHANGE_SYMBOL as Record<string, string>)[name] ?? name;
}

export function formatTradingCopy(text: string): string {
  return text
    .replace(/\bSportyBet\s*NG\b/gi, "S")
    .replace(/\bSportyBet\b/gi, "S")
    .replace(/\bbetPawa\s*NG\b/gi, "B")
    .replace(/\bbetPawa\b/gi, "B")
    .replace(/\b1xBet\b/gi, "X")
    .replace(/\bBet9ja\b/gi, "9")
    .replace(/\bSurebets\b/g, "Suretrades")
    .replace(/\bsurebets\b/g, "suretrades")
    .replace(/\bSurebet\b/g, "Suretrade")
    .replace(/\bsurebet\b/g, "suretrade")
    .replace(/\bBetslip\b/g, "Tradeslip")
    .replace(/\bbetslip\b/g, "tradeslip")
    .replace(/\bBetting\b/g, "Trading")
    .replace(/\bbetting\b/g, "trading")
    .replace(/\bBookmakers\b/g, "Exchanges")
    .replace(/\bbookmakers\b/g, "exchanges")
    .replace(/\bBookmaker\b/g, "Exchange")
    .replace(/\bbookmaker\b/g, "exchange")
    .replace(/\bBets\b/g, "Trades")
    .replace(/\bbets\b/g, "trades")
    .replace(/\bBET\b/g, "TRADE")
    .replace(/\bBet\b/g, "Trade")
    .replace(/\bbet\b/g, "trade");
}

