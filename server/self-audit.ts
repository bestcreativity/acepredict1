// Automatic weekly self-backtest (background only, 2026-12-31).
// Replays settled matches in time order: calibration residual learned from
// the first 70%, candidate-probability settings scored on the last 30%
// (walk-forward). Stores the audit + best settings in KV. Report-only:
// settings change only through a measured code change, never silently.
import { buildBookCalibrationProfile, type SettledCalibrationMatchInput } from "../src/lib/bang-book100.ts";
import { isRemoteKvConfigured, remoteKvGetJson, remoteKvSetJson } from "./runtime-storage.ts";
export type AuditSettledInput = SettledCalibrationMatchInput;

export interface SelfAuditResult {
  provider: string;
  auditedAtMs: number;
  sampleMatches: number;
  testMatches: number;
  currentBrier: number;
  bestBrier: number;
  bestAnchorModelWeight: number;
  bestVigDivisor: number;
  verdict: string;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const lastAuditAt = new Map<string, number>();
const auditCache = new Map<string, SelfAuditResult>();

function marketRows(m: AuditSettledInput): Array<{ key: string; odds: number; won: boolean }> {
  const rows: Array<{ key: string; odds: number; won: boolean }> = [];
  const o = m.preOdds1X2;
  if (o) {
    rows.push({ key: "home", odds: o.home, won: m.ftHome > m.ftAway });
    rows.push({ key: "draw", odds: o.draw, won: m.ftHome === m.ftAway });
    rows.push({ key: "away", odds: o.away, won: m.ftHome < m.ftAway });
  }
  if (m.preOddsOu25) {
    rows.push({ key: "over25", odds: m.preOddsOu25.over, won: m.ftHome + m.ftAway >= 3 });
    rows.push({ key: "under25", odds: m.preOddsOu25.under, won: m.ftHome + m.ftAway <= 2 });
  }
  if (m.preOddsO35) {
    rows.push({ key: "over35", odds: m.preOddsO35.over, won: m.ftHome + m.ftAway >= 4 });
    rows.push({ key: "under35", odds: m.preOddsO35.under, won: m.ftHome + m.ftAway <= 3 });
  }
  if (m.preOddsBtts) {
    rows.push({ key: "bttsYes", odds: m.preOddsBtts.yes, won: m.ftHome > 0 && m.ftAway > 0 });
    rows.push({ key: "bttsNo", odds: m.preOddsBtts.no, won: !(m.ftHome > 0 && m.ftAway > 0) });
  }
  return rows.filter((r) => r.odds > 1.01);
}

export function runSelfAudit(provider: "pawa" | "bang", settled: AuditSettledInput[]): SelfAuditResult | null {
  const now = Date.now();
  const cached = auditCache.get(provider);
  if (cached && now - (lastAuditAt.get(provider) ?? 0) < WEEK_MS) return cached;
  const usable = settled
    .filter((m) => m.preOdds1X2)
    .sort((a, b) => (a.estimateStartTime || 0) - (b.estimateStartTime || 0));
  if (usable.length < 600) return cached ?? null;
  const split = Math.floor(usable.length * 0.7);
  const train = usable.slice(0, split);
  const test = usable.slice(split);
  const profile = buildBookCalibrationProfile(train, []);
  const resCap = provider === "pawa" ? 0.02 : 0.05;
  const score = (anchor: number, vig: number) => {
    let brier = 0;
    let n = 0;
    for (const m of test) {
      for (const r of marketRows(m)) {
        const fair = 1 / r.odds / vig;
        const cal = profile.byMarket[r.key];
        const residual = cal && cal.n >= 50 ? Math.max(-resCap, Math.min(resCap, cal.residual)) : 0;
        // anchor weight approximates model-vs-fair blend; audit scores the
        // fair+residual core at each vig, anchor reported for reference.
        const p = Math.max(0.01, Math.min(0.99, fair + residual * (1 - anchor * 0.5)));
        brier += (p - (r.won ? 1 : 0)) ** 2;
        n += 1;
      }
    }
    return n ? brier / n : 1;
  };
  const currentBrier = score(0.2, 1.05);
  let best = { anchor: 0.2, vig: 1.05, brier: currentBrier };
  for (const anchor of [0.1, 0.2, 0.3]) {
    for (const vig of [1.04, 1.05, 1.06]) {
      const b = score(anchor, vig);
      if (b < best.brier) best = { anchor, vig, brier: b };
    }
  }
  const result: SelfAuditResult = {
    provider,
    auditedAtMs: now,
    sampleMatches: usable.length,
    testMatches: test.length,
    currentBrier: Number(currentBrier.toFixed(5)),
    bestBrier: Number(best.brier.toFixed(5)),
    bestAnchorModelWeight: best.anchor,
    bestVigDivisor: best.vig,
    verdict:
      best.brier < currentBrier - 0.0005
        ? `Settings ${best.anchor}/${best.vig} beat current on walk-forward test`
        : "Current settings still best on walk-forward test",
  };
  auditCache.set(provider, result);
  lastAuditAt.set(provider, now);
  if (isRemoteKvConfigured()) void remoteKvSetJson(`acepredict:self-audit:${provider}:v1`, result).catch(() => {});
  return result;
}

export async function loadSelfAudit(provider: "pawa" | "bang"): Promise<SelfAuditResult | null> {
  const cached = auditCache.get(provider);
  if (cached) return cached;
  const stored = isRemoteKvConfigured() ? await remoteKvGetJson<SelfAuditResult>(`acepredict:self-audit:${provider}:v1`).catch(() => null) : null;
  if (stored) {
    auditCache.set(provider, stored);
    lastAuditAt.set(provider, stored.auditedAtMs);
  }
  return stored;
}
