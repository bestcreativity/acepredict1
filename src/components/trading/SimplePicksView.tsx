import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronUp, Clock, Copy, Dices, ExternalLink, Play, ShieldCheck, Sparkles, Square, Ticket, Trash2 } from "lucide-react";
import { RngBrainPanel } from "@/components/trading/RngBrainPanel";
import {
  bookBangLabClient,
  type BangBookResponse,
  type BangBookSelectionInput,
} from "@/lib/bang-api";
import {
  buildBook100Plan,
  buildInsuranceSplitPlan,
  buildSaferStepDownPlan,
  formatBookTargetLabel,
  getBookTargetSolveOdds,
  type Book100Mode,
  type BookCalibrationProfile,
  type BookOddsTarget,
  type InsuranceSplitPlan,
  BOOK_ODDS_TARGETS,
} from "@/lib/bang-book100";
import type { RoundQualityAssessment } from "@/lib/book-engine-audit";
import {
  BEST_INCLUDED_MARKETS,
  EXTRA_MARKET_TABS,
  TTT_SUB_TABS,
  bookVirtualDeskPicks,
  get1X2Pick,
  getMarketWinProbPct,
  selectBest100OddsPicks,
  selectBestMarketPicks,
  selectMarketMatches,
  selectTttMethodPicks,
  type BestPickFilter,
  type ExtraMarketGroupId,
  type ExtraMarketOutcome,
  type ExtraMarketTabId,
  type MarketSelectorOptions,
  type PreMatchPatternId,
  type TradingMarketTabId,
  type TttMethodId,
  type TttSubTabId,
  type VirtualBookingResponse,
  type VirtualMarketOption,
  type VirtualPreMatchPattern,
  type VirtualPreMatchTraits,
  type VirtualRngBrain,
  type VirtualRoundSummary,
  type VirtualUpcomingMatch,
} from "@/lib/virtual-api";

function getSecondsLeft(targetIso: string | undefined, nowMs: number): number {
  if (!targetIso) return 0;
  const ms = Date.parse(targetIso) - nowMs;
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.floor(ms / 1000));
}

function formatCountdown(targetIso: string | undefined, nowMs: number): string {
  if (!targetIso) return "--:--";
  const diff = Math.max(0, Math.floor((Date.parse(targetIso) - nowMs) / 1000));
  if (!Number.isFinite(diff)) return "--:--";
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatLocalClockSec(iso: string | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

const OUTCOME_TABS: Array<{ id: TradingMarketTabId; label: string }> = [
  { id: "best", label: "BEST" },
  { id: "ttt", label: "TTT" },
  { id: "1x2", label: "1X2" },
  { id: "dc12", label: "12" },
  { id: "btts", label: "GG" },
  { id: "ng", label: "NG" },
  { id: "over15", label: "Over 1.5" },
  { id: "under15", label: "Under 1.5" },
  { id: "over25", label: "Over 2.5" },
  { id: "under25", label: "Under 2.5" },
  { id: "over35", label: "Over 3.5" },
  { id: "under35", label: "Under 3.5" },
  { id: "draw", label: "Draw" },
  { id: "htft11", label: "1/1" },
  { id: "htft22", label: "2/2" },
  { id: "htftx1", label: "X/1" },
  { id: "htftx2", label: "X/2" },
  { id: "htftxx", label: "X/X" },
  { id: "htft1x", label: "1/X" },
  { id: "htft2x", label: "2/X" },
  { id: "htft12", label: "1/2" },
  { id: "htft21", label: "2/1" },
  { id: "comeback", label: "CB" },
  { id: "cap", label: "CAP" },
];

const OUTCOME_LABEL_MAP: Partial<Record<PreMatchPatternId, string>> = Object.fromEntries(
  OUTCOME_TABS.filter(
    (t): t is { id: PreMatchPatternId; label: string } =>
      t.id !== "best" && t.id !== "ttt",
  ).map((t) => [t.id, t.label]),
);

function verdictBadge(v: "strong" | "moderate" | "weak"): { label: string; cls: string } {
  if (v === "strong") {
    return { label: "Strong signal", cls: "border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#0ECB81]" };
  }
  if (v === "moderate") {
    return { label: "Moderate signal", cls: "border-[#F0B90B]/40 bg-[#F0B90B]/10 text-[#F0B90B]" };
  }
  return { label: "Weak / noisy", cls: "border-[#2B3139] bg-[#0B0E11] text-[#848E9C]" };
}

function getOutcomeMetrics(
  m: VirtualUpcomingMatch,
  outcome: PreMatchPatternId,
): { probPct: number; odds: number | null; reason: string } | null {
  const pm = m.poissonModel;
  if (!pm) return null;
  const tr = m.preMatchTraits;
  const tot25 = m.totals?.find((t) => t.line === "2.5");
  const tot35 = m.totals?.find((t) => t.line === "3.5");
  const tot15 = m.totals?.find((t) => t.line === "1.5");
  const ht11 = m.htFt?.find((h) => h.code === "1/1");
  const ht22 = m.htFt?.find((h) => h.code === "2/2");

  const defStr = tr ? `${tr.combDefLeak.toFixed(2)} GA` : "";
  const totStr = tr ? `${tr.combTot.toFixed(2)} avg goals` : `${pm.lambdaTotal.toFixed(2)} xG`;
  const shStr = tr ? `${tr.comb2H.toFixed(2)} 2H goals` : "";
  const h2hStr = tr && tr.h2hAvgGoals !== null && tr.h2hSample >= 2 ? `H2H ${tr.h2hAvgGoals.toFixed(1)} g` : "";

  switch (outcome) {
    case "over15":
      return {
        probPct: pm.pOver15,
        odds: tot15?.over ?? null,
        reason: [defStr && `Defense leak ${defStr}`, totStr].filter(Boolean).join(" · "),
      };
    case "over25":
      return {
        probPct: pm.pOver25,
        odds: tot25?.over ?? null,
        reason: [defStr && `Defense leak ${defStr}`, shStr && `2H ${shStr.replace(" 2H goals", "")}`, totStr].filter(Boolean).join(" · "),
      };
    case "over35":
      return {
        probPct: pm.pOver35,
        odds: tot35?.over ?? null,
        reason: [totStr, defStr && `Defense leak ${defStr}`, tr && `${tr.leagueO35Pct.toFixed(0)}% league O3.5`].filter(Boolean).join(" · "),
      };
    case "under35":
      return {
        probPct: pm.pUnder35,
        odds: tot35?.under ?? null,
        reason: [defStr && `Tight defenses (${defStr})`, totStr].filter(Boolean).join(" · "),
      };
    case "htft21": {
      const p21 = pm.htFtProbs?.["2/1"] ?? 0;
      const odd21 = m.htFt?.find((h) => h.code === "2/1")?.odds ?? null;
      return {
        probPct: p21,
        odds: odd21,
        reason: [
          tr && tr.homeEdge > 0 ? `Home edge +${tr.homeEdge.toFixed(2)}` : "Home comeback",
          typeof tr?.combGG === "number" ? `${tr.combGG.toFixed(0)}% GG` : "",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
    case "htft12": {
      const p12 = pm.htFtProbs?.["1/2"] ?? 0;
      const odd12 = m.htFt?.find((h) => h.code === "1/2")?.odds ?? null;
      return {
        probPct: p12,
        odds: odd12,
        reason: [
          tr && tr.homeEdge < 0 ? `Away edge +${Math.abs(tr.homeEdge).toFixed(2)}` : "Away comeback",
          typeof tr?.combGG === "number" ? `${tr.combGG.toFixed(0)}% GG` : "",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
    case "comeback": {
      const p12 = pm.htFtProbs?.["1/2"] ?? 0;
      const p21 = pm.htFtProbs?.["2/1"] ?? 0;
      const cbProb = Math.min(99, Math.round((p12 + p21) * 10) / 10);
      const bestCbCode = p21 >= p12 ? "2/1" : "1/2";
      const cbOdd = m.htFt?.find((h) => h.code === bestCbCode)?.odds ?? null;
      return {
        probPct: cbProb,
        odds: cbOdd,
        reason: [
          `1/2 ${p12.toFixed(1)}% + 2/1 ${p21.toFixed(1)}%`,
          defStr && `Shaky defenses ${defStr}`,
          tr && `${tr.leagueComebackPct.toFixed(1)}% league flips`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
    case "cap": {
      const p12 = pm.htFtProbs?.["1/2"] ?? 0;
      const p21 = pm.htFtProbs?.["2/1"] ?? 0;
      const cbSum = Math.round((p12 + p21) * 10) / 10;
      const capProb = Math.max(0, Math.min(99.9, Math.round((100 - cbSum) * 10) / 10));
      const dcOdd = m.doubleChance?.dc1X ?? m.doubleChance?.dc12 ?? null;
      return {
        probPct: capProb,
        odds: dcOdd,
        reason: [
          `Non-CB match (flip risk ${cbSum.toFixed(1)}%)`,
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
    case "1x2": {
      const pick = get1X2Pick(pm);
      if (!pick) return null;
      const odd =
        pick.code === "1"
          ? m.odds1X2?.home ?? null
          : pick.code === "X"
            ? m.odds1X2?.draw ?? null
            : m.odds1X2?.away ?? null;
      return {
        probPct: pick.probPct,
        odds: odd,
        reason: [
          `Pick ${pick.label}`,
          tr && Math.abs(tr.homeEdge) > 0.15
            ? `Edge ${tr.homeEdge > 0 ? `+${tr.homeEdge.toFixed(2)}` : tr.homeEdge.toFixed(2)}`
            : "",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
    case "dc12":
      return {
        probPct: pm.p12,
        odds: m.doubleChance?.dc12 ?? null,
        reason: [
          tr && Math.abs(tr.homeEdge) > 0.15
            ? `Edge ${tr.homeEdge > 0 ? `+${tr.homeEdge.toFixed(2)}` : tr.homeEdge.toFixed(2)}`
            : "Decisive winner lean",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    case "draw":
      return {
        probPct: pm.pX,
        odds: m.odds1X2?.draw ?? null,
        reason: [
          tr && Math.abs(tr.homeEdge) <= 0.2 ? "Even team strength" : `Edge ${tr?.homeEdge.toFixed(2) ?? "0.00"}`,
          shStr && `Lower 2H pace (${tr?.comb2H.toFixed(2)})`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    case "btts":
      return {
        probPct: pm.pBttsYes,
        odds: m.btts?.yes ?? null,
        reason: [defStr && `Both concede (${defStr})`, h2hStr || totStr].filter(Boolean).join(" · "),
      };
    case "ng":
      return {
        probPct: pm.pBttsNo,
        odds: m.btts?.no ?? null,
        reason: [
          defStr && `Tight defenses (${defStr})`,
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    case "htft11":
      return {
        probPct: pm.htFtProbs?.["1/1"] ?? 0,
        odds: ht11?.odds ?? null,
        reason: [
          tr && tr.homeEdge > 0 ? `Home edge +${tr.homeEdge.toFixed(2)} g/game` : "Home favorite",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htft1x":
      return {
        probPct: pm.htFtProbs?.["1/X"] ?? 0,
        odds: m.htFt?.find((h) => h.code === "1/X")?.odds ?? null,
        reason: [
          "Home HT lead · Draw FT",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htftx1":
      return {
        probPct: pm.htFtProbs?.["X/1"] ?? 0,
        odds: m.htFt?.find((h) => h.code === "X/1")?.odds ?? null,
        reason: [
          "Draw HT · Home FT win",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htftxx":
      return {
        probPct: pm.htFtProbs?.["X/X"] ?? 0,
        odds: m.htFt?.find((h) => h.code === "X/X")?.odds ?? null,
        reason: [
          tr && Math.abs(tr.homeEdge) <= 0.2 ? "Even team strength" : `Edge ${tr?.homeEdge.toFixed(2) ?? "0.00"}`,
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htftx2":
      return {
        probPct: pm.htFtProbs?.["X/2"] ?? 0,
        odds: m.htFt?.find((h) => h.code === "X/2")?.odds ?? null,
        reason: [
          "Draw HT · Away FT win",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htft2x":
      return {
        probPct: pm.htFtProbs?.["2/X"] ?? 0,
        odds: m.htFt?.find((h) => h.code === "2/X")?.odds ?? null,
        reason: [
          "Away HT lead · Draw FT",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htft22":
      return {
        probPct: pm.htFtProbs?.["2/2"] ?? 0,
        odds: ht22?.odds ?? null,
        reason: [
          tr && tr.homeEdge < 0 ? `Away edge +${Math.abs(tr.homeEdge).toFixed(2)} g/game` : "Strong away side",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "under25":
      return {
        probPct: pm.pUnder25,
        odds: tot25?.under ?? null,
        reason: [defStr && `Tight defenses (${defStr})`, totStr].filter(Boolean).join(" · "),
      };
    case "under15":
      return {
        probPct: pm.pUnder15,
        odds: tot15?.under ?? null,
        reason: [defStr && `Tight defenses (${defStr})`, totStr].filter(Boolean).join(" · "),
      };
  }
}

function getTraitValue(
  traits: VirtualPreMatchTraits | undefined,
  key: string,
): number | null {
  if (!traits) return null;
  switch (key) {
    case "combTot":
      return Number.isFinite(traits.combTot) ? traits.combTot : null;
    case "combDefLeak":
    case "combDef":
      return Number.isFinite(traits.combDefLeak) ? traits.combDefLeak : null;
    case "comb2H":
      return Number.isFinite(traits.comb2H) ? traits.comb2H : null;
    case "combO35":
      return typeof traits.combO35 === "number" && Number.isFinite(traits.combO35)
        ? traits.combO35
        : null;
    case "combO25":
      return typeof traits.combO25 === "number" && Number.isFinite(traits.combO25)
        ? traits.combO25
        : null;
    case "combGG":
      return typeof traits.combGG === "number" && Number.isFinite(traits.combGG)
        ? traits.combGG
        : null;
    case "homeEdge":
      return Number.isFinite(traits.homeEdge) ? traits.homeEdge : null;
    case "h2hG":
      return traits.h2hAvgGoals !== null && traits.h2hSample >= 2
        ? traits.h2hAvgGoals
        : Number.isFinite(traits.combTot)
          ? traits.combTot
          : null;
    case "lgDraw":
      return typeof traits.lgDrawPct === "number" && Number.isFinite(traits.lgDrawPct)
        ? traits.lgDrawPct
        : null;
    default:
      return null;
  }
}

export function PatternMatchDots({
  traits,
  pattern,
}: {
  traits?: VirtualPreMatchTraits;
  pattern?: VirtualPreMatchPattern | null;
}) {
  if (!traits || !pattern || !pattern.commonTraits?.length) return null;

  let available = 0;
  let matched = 0;
  let posSum = 0;
  const details: string[] = [];

  for (const tr of pattern.commonTraits) {
    const val = getTraitValue(traits, tr.key);
    if (val === null) continue;
    available += 1;
    const isHit =
      tr.direction === "higher" ? val >= tr.yesAvg : val <= tr.yesAvg;
    if (isHit) matched += 1;
    const diff = tr.yesAvg - tr.noAvg;
    const norm =
      Math.abs(diff) > 1e-6
        ? (val - tr.noAvg) / diff
        : isHit
          ? 1
          : -0.5;
    posSum += Math.max(-1, Math.min(2, norm));
    details.push(
      `${tr.label}: ${val.toFixed(2)} vs ${tr.yesAvg.toFixed(2)} ${isHit ? "✓" : "×"}`,
    );
  }

  if (available === 0) return null;

  let greenCount = 0;
  let levelLabel = "Far";
  if (available >= 3) {
    if (matched >= 3) {
      greenCount = 3;
      levelLabel = "Strong";
    } else if (matched === 2) {
      greenCount = 2;
      levelLabel = "Near";
    } else if (matched === 1) {
      greenCount = 1;
      levelLabel = "Slight";
    } else {
      greenCount = 0;
      levelLabel = "Far";
    }
  } else {
    const avgPos = posSum / available;
    if (avgPos >= 1.0) {
      greenCount = 3;
      levelLabel = "Strong";
    } else if (avgPos >= 0.45) {
      greenCount = 2;
      levelLabel = "Near";
    } else if (avgPos >= 0.0) {
      greenCount = 1;
      levelLabel = "Slight";
    } else {
      greenCount = 0;
      levelLabel = "Far";
    }
  }

  const tooltip = `Pattern fit ${matched}/${available} (${levelLabel}) — visual only, does not affect Win %: ${details.join(" · ")}`;

  return (
    <span
      title={tooltip}
      aria-label={tooltip}
      className="inline-flex shrink-0 items-center gap-0.5 align-middle"
    >
      {greenCount > 0 ? (
        Array.from({ length: greenCount }).map((_, idx) => (
          <span
            key={idx}
            className="size-2 rounded-full bg-[#0ECB81] shadow-[0_0_4px_rgba(14,203,129,0.5)]"
          />
        ))
      ) : (
        <span className="size-2 rounded-full bg-[#F6465D] shadow-[0_0_4px_rgba(246,70,93,0.5)]" />
      )}
    </span>
  );
}

export function PatternMatchLegend() {
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[#2B3139]/60 pt-2 text-[10.5px] text-[#848E9C]">
      <span className="inline-flex items-center gap-1">
        <span className="size-2 rounded-full bg-[#F6465D]" />
        <span>Far (0/3)</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="size-2 rounded-full bg-[#0ECB81]" />
        <span>Slight (1/3)</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="inline-flex items-center gap-0.5">
          <span className="size-2 rounded-full bg-[#0ECB81]" />
          <span className="size-2 rounded-full bg-[#0ECB81]" />
        </span>
        <span>Near (2/3)</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="inline-flex items-center gap-0.5">
          <span className="size-2 rounded-full bg-[#0ECB81]" />
          <span className="size-2 rounded-full bg-[#0ECB81]" />
          <span className="size-2 rounded-full bg-[#0ECB81]" />
        </span>
        <span>Strong (3/3)</span>
      </span>
      <span className="text-[#6E7785]">
        · Visual tag only (does not affect Win % or ranking)
      </span>
    </div>
  );
}

function fmtOdd(v: number | null | undefined): string {
  return typeof v === "number" && Number.isFinite(v) && v > 1.0 ? v.toFixed(2) : "—";
}

function getMarketOddsItems(
  m: VirtualUpcomingMatch,
  outcome?: PreMatchPatternId,
): { label: string; items: Array<{ k: string; v: number }> } | null {
  const tot15 = m.totals?.find((t) => t.line === "1.5");
  const tot25 = m.totals?.find((t) => t.line === "2.5");
  const tot35 = m.totals?.find((t) => t.line === "3.5");
  const ht = (code: string) => m.htFt?.find((h) => h.code === code)?.odds ?? null;

  if (outcome === "over25") {
    const items: Array<{ k: string; v: number }> = [];
    if (tot25?.over) items.push({ k: "O2.5", v: tot25.over });
    if (tot25?.under) items.push({ k: "U2.5", v: tot25.under });
    return items.length ? { label: "O/U 2.5", items } : null;
  }
  if (outcome === "under25") {
    const items: Array<{ k: string; v: number }> = [];
    if (tot25?.under) items.push({ k: "U2.5", v: tot25.under });
    if (tot25?.over) items.push({ k: "O2.5", v: tot25.over });
    return items.length ? { label: "O/U 2.5", items } : null;
  }
  if (outcome === "over35") {
    const items: Array<{ k: string; v: number }> = [];
    if (tot35?.over) items.push({ k: "O3.5", v: tot35.over });
    if (tot35?.under) items.push({ k: "U3.5", v: tot35.under });
    return items.length ? { label: "O/U 3.5", items } : null;
  }
  if (outcome === "under35") {
    const items: Array<{ k: string; v: number }> = [];
    if (tot35?.under) items.push({ k: "U3.5", v: tot35.under });
    if (tot35?.over) items.push({ k: "O3.5", v: tot35.over });
    return items.length ? { label: "O/U 3.5", items } : null;
  }
  if (outcome === "over15") {
    const items: Array<{ k: string; v: number }> = [];
    if (tot15?.over) items.push({ k: "O1.5", v: tot15.over });
    if (tot15?.under) items.push({ k: "U1.5", v: tot15.under });
    return items.length ? { label: "O/U 1.5", items } : null;
  }
  if (outcome === "under15") {
    const items: Array<{ k: string; v: number }> = [];
    if (tot15?.under) items.push({ k: "U1.5", v: tot15.under });
    if (tot15?.over) items.push({ k: "O1.5", v: tot15.over });
    return items.length ? { label: "O/U 1.5", items } : null;
  }
  if (outcome === "btts") {
    const items: Array<{ k: string; v: number }> = [];
    if (m.btts?.yes) items.push({ k: "GG", v: m.btts.yes });
    if (m.btts?.no) items.push({ k: "NG", v: m.btts.no });
    return items.length ? { label: "GG/NG", items } : null;
  }
  if (outcome === "ng") {
    const items: Array<{ k: string; v: number }> = [];
    if (m.btts?.no) items.push({ k: "NG", v: m.btts.no });
    if (m.btts?.yes) items.push({ k: "GG", v: m.btts.yes });
    return items.length ? { label: "GG/NG", items } : null;
  }
  if (outcome === "htft21") {
    const o = ht("2/1");
    return o ? { label: "HT/FT", items: [{ k: "2/1", v: o }] } : null;
  }
  if (outcome === "htft12") {
    const o = ht("1/2");
    return o ? { label: "HT/FT", items: [{ k: "1/2", v: o }] } : null;
  }
  if (outcome === "comeback") {
    const items: Array<{ k: string; v: number }> = [];
    const o21 = ht("2/1");
    const o12 = ht("1/2");
    if (o21) items.push({ k: "2/1", v: o21 });
    if (o12) items.push({ k: "1/2", v: o12 });
    return items.length ? { label: "CB", items } : null;
  }
  if (outcome === "cap" || outcome === "1x2" || outcome === "dc12") {
    const items: Array<{ k: string; v: number }> = [];
    if (m.doubleChance?.dc1X) items.push({ k: "1X", v: m.doubleChance.dc1X });
    if (m.doubleChance?.dcX2) items.push({ k: "X2", v: m.doubleChance.dcX2 });
    if (m.doubleChance?.dc12) items.push({ k: "12", v: m.doubleChance.dc12 });
    if (items.length) return { label: "DC", items };
    const o11 = ht("1/1");
    const o22 = ht("2/2");
    if (o11) items.push({ k: "1/1", v: o11 });
    if (o22) items.push({ k: "2/2", v: o22 });
    return items.length ? { label: "HT/FT", items } : null;
  }
  if (outcome === "htft11") {
    const o = ht("1/1");
    return o ? { label: "HT/FT", items: [{ k: "1/1", v: o }] } : null;
  }
  if (outcome === "htft1x") {
    const o = ht("1/X");
    return o ? { label: "HT/FT", items: [{ k: "1/X", v: o }] } : null;
  }
  if (outcome === "htftx1") {
    const o = ht("X/1");
    return o ? { label: "HT/FT", items: [{ k: "X/1", v: o }] } : null;
  }
  if (outcome === "htftxx") {
    const o = ht("X/X");
    return o ? { label: "HT/FT", items: [{ k: "X/X", v: o }] } : null;
  }
  if (outcome === "htftx2") {
    const o = ht("X/2");
    return o ? { label: "HT/FT", items: [{ k: "X/2", v: o }] } : null;
  }
  if (outcome === "htft2x") {
    const o = ht("2/X");
    return o ? { label: "HT/FT", items: [{ k: "2/X", v: o }] } : null;
  }
  if (outcome === "htft22") {
    const o = ht("2/2");
    return o ? { label: "HT/FT", items: [{ k: "2/2", v: o }] } : null;
  }
  if (outcome === "draw") {
    const items: Array<{ k: string; v: number }> = [];
    if (m.doubleChance?.dc1X) items.push({ k: "1X", v: m.doubleChance.dc1X });
    if (m.doubleChance?.dcX2) items.push({ k: "X2", v: m.doubleChance.dcX2 });
    if (m.doubleChance?.dc12) items.push({ k: "12", v: m.doubleChance.dc12 });
    if (items.length) return { label: "DC", items };
    const ox = ht("X/X");
    return ox ? { label: "HT/FT", items: [{ k: "X/X", v: ox }] } : null;
  }

  // Default summary market line when no single market tab is selected
  const items: Array<{ k: string; v: number }> = [];
  if (tot25?.over) items.push({ k: "O2.5", v: tot25.over });
  if (tot25?.under) items.push({ k: "U2.5", v: tot25.under });
  if (m.btts?.yes) items.push({ k: "GG", v: m.btts.yes });
  if (m.btts?.no) items.push({ k: "NG", v: m.btts.no });
  if (!items.length && m.doubleChance) {
    items.push(
      { k: "1X", v: m.doubleChance.dc1X },
      { k: "12", v: m.doubleChance.dc12 },
      { k: "X2", v: m.doubleChance.dcX2 },
    );
    return { label: "DC", items };
  }
  return items.length ? { label: "MKT", items } : null;
}

export function VirtualMatchOddsLines({
  match,
  outcome,
  className = "mt-1",
  trailing,
}: {
  match: VirtualUpcomingMatch;
  outcome?: PreMatchPatternId;
  className?: string;
  trailing?: ReactNode;
}) {
  const mkt = getMarketOddsItems(match, outcome);
  if (!match.odds1X2 && !mkt) return null;

  return (
    <div className={`${className} space-y-0.5 font-mono text-[10.5px] leading-tight tabular-nums`}>
      {match.odds1X2 ? (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <div className="flex items-center gap-x-2 whitespace-nowrap text-[#848E9C]">
            <span className="w-11 shrink-0 text-[9.5px] font-semibold uppercase tracking-wider text-[#6E7785]">
              1X2
            </span>
            <span>
              1 <strong className="text-[#EAECEF]">{fmtOdd(match.odds1X2.home)}</strong>
            </span>
            <span>
              X <strong className="text-[#EAECEF]">{fmtOdd(match.odds1X2.draw)}</strong>
            </span>
            <span>
              2 <strong className="text-[#EAECEF]">{fmtOdd(match.odds1X2.away)}</strong>
            </span>
          </div>
          {trailing}
        </div>
      ) : null}
      {mkt ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#848E9C]">
          <span className="w-11 shrink-0 text-[9.5px] font-semibold uppercase tracking-wider text-[#F0B90B]/90">
            {mkt.label}
          </span>
          {mkt.items.map((item) => (
            <span key={item.k} className="whitespace-nowrap">
              {item.k} <strong className="text-[#F0B90B]">{fmtOdd(item.v)}</strong>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const BANG_HTFT_OUTCOME_MAP: Record<string, string> = {
  "1/1": "418",
  "1/X": "420",
  "1/2": "422",
  "X/1": "424",
  "X/X": "426",
  "X/2": "428",
  "2/1": "430",
  "2/X": "432",
  "2/2": "434",
};

const PAWA_HTFT_BY_OID: Record<string, VirtualMarketOption> = {
  "418": "HTFT_1_1",
  "420": "HTFT_1_X",
  "422": "HTFT_1_2",
  "424": "HTFT_X_1",
  "426": "HTFT_X_X",
  "428": "HTFT_X_2",
  "430": "HTFT_2_1",
  "432": "HTFT_2_X",
  "434": "HTFT_2_2",
};

function mapBookLegToVirtualMarketOption(leg: BangBookSelectionInput): VirtualMarketOption | null {
  const mid = String(leg.marketId ?? "").trim();
  const oid = String(leg.outcomeId ?? "").trim();
  const spec = String(leg.specifiers ?? "");
  if (mid === "1") {
    if (oid === "1") return "FT_1";
    if (oid === "2") return "FT_X";
    if (oid === "3") return "FT_2";
  }
  if (mid === "10") {
    if (oid === "9") return "DC_1X";
    if (oid === "10") return "DC_12";
    if (oid === "11") return "DC_X2";
  }
  if (mid === "18") {
    if (spec.includes("1.5")) return oid === "12" ? "OVER_15" : oid === "13" ? "UNDER_15" : null;
    if (spec.includes("2.5")) return oid === "12" ? "OVER_25" : oid === "13" ? "UNDER_25" : null;
    if (spec.includes("3.5")) return oid === "12" ? "OVER_35" : oid === "13" ? "UNDER_35" : null;
  }
  if (mid === "29") {
    if (oid === "74") return "BTTS_YES";
    if (oid === "76") return "BTTS_NO";
  }
  if (mid === "47") {
    return PAWA_HTFT_BY_OID[oid] ?? null;
  }
  return null;
}

function resolveStandardBangLeg(
  m: VirtualUpcomingMatch,
  outcome: PreMatchPatternId,
): BangBookSelectionInput | null {
  const pm = m.poissonModel;
  const tot15 = m.totals?.find((t) => t.line === "1.5");
  const tot25 = m.totals?.find((t) => t.line === "2.5");
  const tot35 = m.totals?.find((t) => t.line === "3.5");
  const htOdd = (code: string) => m.htFt?.find((h) => h.code === code)?.odds ?? null;

  const mk = (
    marketId: string,
    outcomeId: string,
    specifiers: string,
    label: string,
    odds: number | null | undefined,
  ): BangBookSelectionInput | null => {
    if (!(typeof odds === "number" && Number.isFinite(odds) && odds > 1.01)) return null;
    return {
      matchId: m.id,
      marketId,
      outcomeId,
      specifiers,
      label,
      fixture: m.fixture,
      leagueName: m.leagueName,
      odds,
      roundId: m.roundId,
      startTimeIso: m.matchStartIso || m.roundStartIso,
    };
  };

  switch (outcome) {
    case "1x2": {
      const pick = get1X2Pick(pm);
      if (!pick) return null;
      if (pick.code === "1") return mk("1", "1", "", `1 (${m.homeTeam})`, m.odds1X2?.home);
      if (pick.code === "X") return mk("1", "2", "", "X (Draw)", m.odds1X2?.draw);
      return mk("1", "3", "", `2 (${m.awayTeam})`, m.odds1X2?.away);
    }
    case "draw":
      return mk("1", "2", "", "Draw (X)", m.odds1X2?.draw);
    case "dc12":
      return mk("10", "10", "", "DC 12", m.doubleChance?.dc12);
    case "btts":
      return mk("29", "74", "", "GG (Yes)", m.btts?.yes);
    case "ng":
      return mk("29", "76", "", "NG (No)", m.btts?.no);
    case "over15":
      return mk("18", "12", "total=1.5&", "Over 1.5", tot15?.over);
    case "under15":
      return mk("18", "13", "total=1.5&", "Under 1.5", tot15?.under);
    case "over25":
      return mk("18", "12", "total=2.5&", "Over 2.5", tot25?.over);
    case "under25":
      return mk("18", "13", "total=2.5&", "Under 2.5", tot25?.under);
    case "over35":
      return mk("18", "12", "total=3.5&", "Over 3.5", tot35?.over);
    case "under35":
      return mk("18", "13", "total=3.5&", "Under 3.5", tot35?.under);
    case "htft11":
      return mk("47", BANG_HTFT_OUTCOME_MAP["1/1"], "", "HT/FT 1/1", htOdd("1/1"));
    case "htft1x":
      return mk("47", BANG_HTFT_OUTCOME_MAP["1/X"], "", "HT/FT 1/X", htOdd("1/X"));
    case "htft12":
      return mk("47", BANG_HTFT_OUTCOME_MAP["1/2"], "", "HT/FT 1/2", htOdd("1/2"));
    case "htftx1":
      return mk("47", BANG_HTFT_OUTCOME_MAP["X/1"], "", "HT/FT X/1", htOdd("X/1"));
    case "htftxx":
      return mk("47", BANG_HTFT_OUTCOME_MAP["X/X"], "", "HT/FT X/X", htOdd("X/X"));
    case "htftx2":
      return mk("47", BANG_HTFT_OUTCOME_MAP["X/2"], "", "HT/FT X/2", htOdd("X/2"));
    case "htft21":
      return mk("47", BANG_HTFT_OUTCOME_MAP["2/1"], "", "HT/FT 2/1", htOdd("2/1"));
    case "htft2x":
      return mk("47", BANG_HTFT_OUTCOME_MAP["2/X"], "", "HT/FT 2/X", htOdd("2/X"));
    case "htft22":
      return mk("47", BANG_HTFT_OUTCOME_MAP["2/2"], "", "HT/FT 2/2", htOdd("2/2"));
    case "comeback": {
      const p21 = pm?.htFtProbs?.["2/1"] ?? 0;
      const p12 = pm?.htFtProbs?.["1/2"] ?? 0;
      const code = p21 >= p12 ? "2/1" : "1/2";
      return mk("47", BANG_HTFT_OUTCOME_MAP[code], "", `CB ${code}`, htOdd(code));
    }
    case "cap": {
      const dc = m.doubleChance;
      if (!dc) return null;
      const cands = [
        { oid: "9", label: "DC 1X", odd: dc.dc1X, p: pm?.p1X ?? 0 },
        { oid: "11", label: "DC X2", odd: dc.dcX2, p: pm?.pX2 ?? 0 },
        { oid: "10", label: "DC 12", odd: dc.dc12, p: pm?.p12 ?? 0 },
      ].sort((a, b) => b.p - a.p);
      const top = cands[0];
      return top ? mk("10", top.oid, "", top.label, top.odd) : null;
    }
  }
}

export function SimplePicksView({
  upcomingMatches,
  upcomingRounds = [],
  patterns,
  totalMatches,
  rngBrain,
  onSelectMatch,
  getMatchUrl,
  roundPrefix = "MD ",
  nowMs,
  enableExtraMarkets = false,
  enableBooking = false,
  bookingProvider = "bang",
  onVirtualBooked,
  onVirtualBook100Saved,
  bangCalibrated = false,
  hideSecondaryButtons = false,
  bookCalibration,
  isLoading = false,
  onRefresh,
}: {
  upcomingMatches: VirtualUpcomingMatch[];
  upcomingRounds?: VirtualRoundSummary[];
  patterns: VirtualPreMatchPattern[];
  totalMatches: number;
  rngBrain?: VirtualRngBrain;
  onSelectMatch?: (id: string) => void;
  getMatchUrl?: (match: VirtualUpcomingMatch) => string;
  roundPrefix?: string;
  nowMs?: number;
  enableExtraMarkets?: boolean;
  enableBooking?: boolean;
  bookingProvider?: "bang" | "pawa";
  onVirtualBooked?: (record: NonNullable<VirtualBookingResponse["historyRecord"]>) => void;
  onVirtualBook100Saved?: () => void;
  bangCalibrated?: boolean;
  hideSecondaryButtons?: boolean;
  bookCalibration?: BookCalibrationProfile;
  isLoading?: boolean;
  onRefresh?: () => void;
}) {
  const [selectedOutcome, setSelectedOutcome] = useState<TradingMarketTabId>("1x2");
  const [selectedExtraTab, setSelectedExtraTab] = useState<ExtraMarketTabId | null>(null);
  const [extraViewMode, setExtraViewMode] = useState<"best" | "edge" | "all">("edge");
  const [bestFilter, setBestFilter] = useState<BestPickFilter>("best");
  const [tttMethod, setTttMethod] = useState<TttSubTabId>("mirrored");
  const [showRngBrain, setShowRngBrain] = useState(false);
  const [marketsOpen, setMarketsOpen] = useState(false);
  const [extraDrawerOpen, setExtraDrawerOpen] = useState(false);
  const [roundsOpen, setRoundsOpen] = useState(false);
  const [selectedRoundId, setSelectedRoundId] = useState<string>("");

  const [selectedLegs, setSelectedLegs] = useState<Record<string, BangBookSelectionInput>>({});
  const [bookingBusy, setBookingBusy] = useState(false);
  const [book100Busy, setBook100Busy] = useState(false);
  const [book100Mode, setBook100Mode] = useState<Book100Mode>("low");
  const [activeBookTarget, setActiveBookTarget] = useState<BookOddsTarget>(100);
  const [bookOddsCollapseOpen, setBookOddsCollapseOpen] = useState(false);
  const [bookingTargetBusy, setBookingTargetBusy] = useState<BookOddsTarget | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [bookingResult, setBookingResult] = useState<BangBookResponse | null>(null);
  const [pawaSlipResult, setPawaSlipResult] = useState<VirtualBookingResponse | null>(null);
  const [copiedBookCode, setCopiedBookCode] = useState(false);
  const [autoBookBusy, setAutoBookBusy] = useState(false);
  const [autoBookStatus, setAutoBookStatus] = useState<{
    enabled: boolean;
    running: boolean;
    syncing: boolean;
    targetOdds: BookOddsTarget;
    mode: Book100Mode;
    lastRoundName: string | null;
    lastOdds: number | null;
    lastBookingCode: string | null;
    lastShareUrl: string | null;
    lastBookedAtIso: string | null;
    lastLegs: Array<{
      matchId: string;
      fixture: string;
      label: string;
      odds: number;
      leagueName: string;
      playUrl?: string;
    }>;
  } | null>(null);
  const autoBookHydratedRef = useRef(false);
  const lastSeenBookedAtRef = useRef<string | null>(null);
  const isPawaBooking = bookingProvider === "pawa";
  const providerLabel = isPawaBooking ? "betPawa" : "Bangbet";
  const [lastRoundQuality, setLastRoundQuality] = useState<RoundQualityAssessment | null>(null);
  const [stepDownNote, setStepDownNote] = useState<string | null>(null);
  const [insuranceSplit, setInsuranceSplit] = useState<InsuranceSplitPlan | null>(null);
  const [insuranceBusy, setInsuranceBusy] = useState(false);
  const [insurancePawaResult, setInsurancePawaResult] = useState<VirtualBookingResponse | null>(null);
  const [insuranceBangResult, setInsuranceBangResult] = useState<BangBookResponse | null>(null);
  const [skipWeakRounds, setSkipWeakRounds] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem("ace_skip_weak_rounds");
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  });
  const toggleSkipWeakRounds = () => {
    setSkipWeakRounds((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("ace_skip_weak_rounds", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const applyAutoBookSnapshot = useCallback(
    (data: {
      enabled: boolean;
      running: boolean;
      syncing: boolean;
      targetOdds: BookOddsTarget;
      mode: Book100Mode;
      lastRoundName: string | null;
      lastOdds: number | null;
      lastBookingCode: string | null;
      lastShareUrl: string | null;
      lastBookedAtIso: string | null;
      lastLegs?: Array<{
        matchId: string;
        fixture: string;
        label: string;
        odds: number;
        leagueName: string;
        playUrl?: string;
      }>;
    }) => {
      const normalized = { ...data, lastLegs: Array.isArray(data.lastLegs) ? data.lastLegs : [] };
      setAutoBookStatus(normalized);

      if (!autoBookHydratedRef.current) {
        autoBookHydratedRef.current = true;
        if (normalized.enabled) {
          setActiveBookTarget(normalized.targetOdds);
          setBook100Mode(normalized.mode);
        }
      }

      // Surface any newly booked round code/slip cleanly inside the existing result box
      if (
        normalized.lastBookedAtIso &&
        normalized.lastBookedAtIso !== lastSeenBookedAtRef.current &&
        (normalized.lastBookingCode || normalized.lastLegs.length > 0)
      ) {
        lastSeenBookedAtRef.current = normalized.lastBookedAtIso;
        if (isPawaBooking) {
          const totalOddsNum = typeof normalized.lastOdds === "number" ? normalized.lastOdds : 1;
          const shareUrl =
            normalized.lastShareUrl ||
            normalized.lastLegs[0]?.playUrl ||
            "https://www.betpawa.ng/virtual-sports?virtualTab=upcoming";
          const copyText = [
            `betPawa Virtual · ${normalized.lastRoundName || "AutoBook"} (@${totalOddsNum.toFixed(2)})`,
            ...normalized.lastLegs.map(
              (l, i) => `${i + 1}. ${l.fixture} — ${l.label} @${l.odds.toFixed(2)}${l.playUrl ? `\n   ${l.playUrl}` : ""}`,
            ),
          ].join("\n");
          setPawaSlipResult({
            shareCode: "",
            shareUrl,
            copyText,
            totalOdds: totalOddsNum.toFixed(2),
            legsCount: normalized.lastLegs.length,
            legs: normalized.lastLegs.map((l) => ({
              eventId: l.matchId,
              fixture: l.fixture,
              leagueName: l.leagueName,
              outcomeLabel: l.label,
              odds: l.odds,
              playUrl:
                l.playUrl ||
                `https://www.betpawa.ng/virtual-sports/match/${encodeURIComponent(l.matchId)}?virtualTab=upcoming`,
            })),
          } as VirtualBookingResponse);
        } else if (normalized.lastBookingCode) {
          setBookingResult({
            bookingCode: normalized.lastBookingCode,
            shareUrl: normalized.lastShareUrl || "https://www.bangbet.com/ng/virtual",
            totalOdds: typeof normalized.lastOdds === "number" ? normalized.lastOdds : 1,
            bookedCount: normalized.lastLegs.length,
            skippedCount: 0,
            skippedReasons: [],
            bookedLegs: [],
          } as unknown as BangBookResponse);
        }
      }
    },
    [isPawaBooking],
  );

  const fetchAutoBookStatus = useCallback(async () => {
    if (!enableBooking) return;
    try {
      const res = await fetch(
        `/api/autobook/status?provider=${encodeURIComponent(bookingProvider)}`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data === "object") {
        applyAutoBookSnapshot(data);
      }
    } catch {
      // Backend unreachable while offline
    }
  }, [enableBooking, bookingProvider, applyAutoBookSnapshot]);

  useEffect(() => {
    if (!enableBooking) return;
    autoBookHydratedRef.current = false;
    void fetchAutoBookStatus();
  }, [enableBooking, bookingProvider, fetchAutoBookStatus]);

  useEffect(() => {
    if (!enableBooking) return;
    const intervalMs = autoBookStatus?.syncing
      ? 2_500
      : autoBookStatus?.running
        ? 5_000
        : 15_000;
    const timer = window.setInterval(() => void fetchAutoBookStatus(), intervalMs);
    return () => window.clearInterval(timer);
  }, [enableBooking, autoBookStatus?.syncing, autoBookStatus?.running, fetchAutoBookStatus]);

  const syncAutoBookConfig = useCallback(
    async (nextEnabled: boolean, targetOdds: BookOddsTarget, mode: Book100Mode, refreshFirst = true) => {
      if (!enableBooking) return;
      setAutoBookBusy(true);
      setBookingError(null);
      try {
        const res = await fetch("/api/autobook/toggle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: bookingProvider,
            enabled: nextEnabled,
            targetOdds,
            mode,
            refreshFirst,
          }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data && typeof data === "object") {
          applyAutoBookSnapshot(data);
        }
      } catch {
        setBookingError("Could not reach AutoBook backend right now.");
      } finally {
        setAutoBookBusy(false);
      }
    },
    [enableBooking, bookingProvider, applyAutoBookSnapshot],
  );

  const handleToggleAutoBook = () => {
    if (autoBookBusy) return;
    const nextEnabled = !(autoBookStatus?.enabled ?? false);
    void syncAutoBookConfig(nextEnabled, activeBookTarget, book100Mode, true);
  };

  const handleSelectBookMode = (nextMode: Book100Mode) => {
    setBook100Mode(nextMode);
    if (autoBookStatus?.enabled) {
      void syncAutoBookConfig(true, activeBookTarget, nextMode, false);
    }
  };

  const selectedLegsList = useMemo(() => Object.values(selectedLegs), [selectedLegs]);
  const selectedCombinedOdds = useMemo(() => {
    if (selectedLegsList.length === 0) return 0;
    const prod = selectedLegsList.reduce((acc, l) => acc * (l.odds && l.odds > 1 ? l.odds : 1), 1);
    return Math.round(prod * 100) / 100;
  }, [selectedLegsList]);

  const isLegExactSelected = (leg: BangBookSelectionInput | null): boolean => {
    if (!leg) return false;
    const cur = selectedLegs[leg.matchId];
    if (!cur) return false;
    return (
      cur.marketId === leg.marketId &&
      cur.outcomeId === leg.outcomeId &&
      (cur.specifiers ?? "") === (leg.specifiers ?? "")
    );
  };

  const toggleBookLeg = (leg: BangBookSelectionInput | null) => {
    if (!leg) return;
    setBookingError(null);
    setBookingResult(null);
    setSelectedLegs((prev) => {
      const next = { ...prev };
      const cur = next[leg.matchId];
      if (
        cur &&
        cur.marketId === leg.marketId &&
        cur.outcomeId === leg.outcomeId &&
        (cur.specifiers ?? "") === (leg.specifiers ?? "")
      ) {
        delete next[leg.matchId];
      } else {
        next[leg.matchId] = leg;
      }
      return next;
    });
  };

  const removeBookLeg = (matchId: string) => {
    setBookingError(null);
    setSelectedLegs((prev) => {
      const next = { ...prev };
      delete next[matchId];
      return next;
    });
  };

  const clearBookLegs = () => {
    setSelectedLegs({});
    setBookingError(null);
    setBookingResult(null);
    setPawaSlipResult(null);
    setLastRoundQuality(null);
    setStepDownNote(null);
    setInsuranceSplit(null);
    setInsurancePawaResult(null);
    setInsuranceBangResult(null);
  };

  const handleSaferStepDown = () => {
    if (selectedLegsList.length === 0) return;
    const result = buildSaferStepDownPlan(selectedLegsList, upcomingMatches, bookCalibration);
    if (!result) return;
    const nextMap: Record<string, BangBookSelectionInput> = {};
    for (const l of result.legs) {
      nextMap[l.matchId] = l;
    }
    setSelectedLegs(nextMap);
    setLastRoundQuality(result.roundQuality);
    setStepDownNote(result.summary);
    setInsuranceSplit(null);
    setInsurancePawaResult(null);
    setInsuranceBangResult(null);
    setBookingResult(null);
    setPawaSlipResult(null);
    setBookingError(null);
  };

  const handleInsuranceSplit = () => {
    if (selectedLegsList.length < 2) return;
    const split = buildInsuranceSplitPlan(selectedLegsList, upcomingMatches, bookCalibration);
    if (!split) return;
    setInsuranceSplit(split);
    setInsurancePawaResult(null);
    setInsuranceBangResult(null);
  };

  const handleBookInsuranceBackup = async () => {
    if (!insuranceSplit || insuranceSplit.backupLegs.length === 0 || insuranceBusy) return;
    setInsuranceBusy(true);
    setBookingError(null);
    try {
      if (isPawaBooking) {
        const res = await bookPawaLegs(
          insuranceSplit.backupLegs,
          `Pawa Lab Insurance Backup (${insuranceSplit.backupOdds.toFixed(2)}x)`,
        );
        setInsurancePawaResult(res);
      } else {
        const res = await bookBangLabClient(insuranceSplit.backupLegs);
        setInsuranceBangResult(res);
      }
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : "Backup slip booking failed.");
    } finally {
      setInsuranceBusy(false);
    }
  };

  const handleCopyBookingCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedBookCode(true);
      setTimeout(() => setCopiedBookCode(false), 1800);
    } catch {
      // Clipboard fallback not needed
    }
  };

  const bookPawaLegs = async (
    legs: BangBookSelectionInput[],
    sourceLabel?: string,
    book100Meta?: {
      roundId: string;
      roundName: string;
      startTimeIso: string;
      winProbPct: number;
      mode: Book100Mode;
      targetOdds: BookOddsTarget;
      legs?: BangBookSelectionInput[];
      totalOdds?: number;
    },
  ): Promise<VirtualBookingResponse> => {
    const customSelections: Array<{ eventId: string; marketKey: VirtualMarketOption }> = [];
    for (const leg of legs) {
      const marketKey = mapBookLegToVirtualMarketOption(leg);
      if (!marketKey) continue;
      customSelections.push({ eventId: leg.matchId, marketKey });
    }
    if (customSelections.length === 0) {
      throw new Error("None of the selected legs map to a supported betPawa virtual market.");
    }
    const res = await bookVirtualDeskPicks({
      marketKey: customSelections[0].marketKey,
      count: customSelections.length,
      stakeNgn: 1000,
      ignoreOdds: false,
      customSelections,
      sourceLabel,
      book100Meta,
    });
    if (res.historyRecord && onVirtualBooked) {
      onVirtualBooked(res.historyRecord);
    }
    if (book100Meta && onVirtualBook100Saved) {
      onVirtualBook100Saved();
    }
    return res;
  };

  const handleBookNow = async () => {
    if (selectedLegsList.length === 0 || bookingBusy) return;
    setBookingBusy(true);
    setBookingError(null);
    setBookingResult(null);
    setPawaSlipResult(null);
    try {
      if (isPawaBooking) {
        const res = await bookPawaLegs(
          selectedLegsList,
          `Pawa Lab Manual (${selectedLegsList.length} legs)`,
        );
        setPawaSlipResult(res);
      } else {
        const res = await bookBangLabClient(selectedLegsList);
        setBookingResult(res);
      }
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : "Booking failed.");
    } finally {
      setBookingBusy(false);
    }
  };

  const roundOptions = useMemo(() => {
    const countsByRound = new Map<string, number>();
    const leaguesByRound = new Map<string, Set<string>>();
    for (const m of upcomingMatches) {
      countsByRound.set(m.roundId, (countsByRound.get(m.roundId) ?? 0) + 1);
      if (m.leagueName) {
        let ls = leaguesByRound.get(m.roundId);
        if (!ls) {
          ls = new Set<string>();
          leaguesByRound.set(m.roundId, ls);
        }
        ls.add(m.leagueName);
      }
    }

    if (upcomingRounds && upcomingRounds.length > 0) {
      return upcomingRounds
        .filter((r) => !r.id.startsWith("ko_") || countsByRound.has(r.id))
        .map((r) => {
          const isKo = r.id.startsWith("ko_");
          const startTimeIso = r.matchStartIso || r.endIso;
          const localClock = isKo ? formatLocalClockSec(startTimeIso) : "";
          const displayClock = localClock || r.name;
          const leagueHint = isKo
            ? r.seasonName || [...(leaguesByRound.get(r.id) ?? [])].join(" · ")
            : undefined;
          return {
            id: r.id,
            label: `${roundPrefix}${displayClock}`,
            displayClock,
            name: r.name,
            startTimeIso,
            hasMarkets: r.hasMarkets,
            matchCount: countsByRound.get(r.id) ?? r.matchCount,
            leagueHint,
            isKo,
          };
        });
    }
    const map = new Map<
      string,
      {
        id: string;
        label: string;
        displayClock: string;
        name: string;
        startTimeIso?: string;
        matchCount: number;
        leagueHint?: string;
        isKo: boolean;
      }
    >();
    for (const m of upcomingMatches) {
      if (!map.has(m.roundId)) {
        const isKo = m.roundId.startsWith("ko_");
        const startTimeIso = m.matchStartIso || m.roundStartIso;
        const localClock = isKo ? formatLocalClockSec(startTimeIso) : "";
        const displayClock = localClock || m.roundName;
        map.set(m.roundId, {
          id: m.roundId,
          label: `${roundPrefix}${displayClock}`,
          displayClock,
          name: m.roundName,
          startTimeIso,
          matchCount: countsByRound.get(m.roundId) ?? 0,
          leagueHint: isKo ? [...(leaguesByRound.get(m.roundId) ?? [])].join(" · ") : undefined,
          isKo,
        });
      }
    }
    return [...map.values()];
  }, [upcomingRounds, upcomingMatches, roundPrefix]);

  const effectiveNowMs = nowMs ?? Date.now();

  const activeRoundId = useMemo(() => {
    if (roundOptions.length === 0) return "";
    const earliestOpen = roundOptions.find((r) => {
      if (!r.startTimeIso) return true;
      const ms = Date.parse(r.startTimeIso);
      if (!Number.isFinite(ms)) return true;
      return ms - effectiveNowMs >= 25_000;
    });
    if (selectedRoundId) {
      const sel = roundOptions.find((r) => r.id === selectedRoundId);
      if (sel) {
        const selMs = sel.startTimeIso ? Date.parse(sel.startTimeIso) : NaN;
        const isExpiredKo =
          enableBooking && sel.isKo && Number.isFinite(selMs) && selMs <= effectiveNowMs + 5_000;
        if (!isExpiredKo) return sel.id;
      }
    }
    return (earliestOpen ?? roundOptions[0])?.id ?? "";
  }, [roundOptions, selectedRoundId, effectiveNowMs, enableBooking]);

  const activeRoundOption = useMemo(
    () => roundOptions.find((r) => r.id === activeRoundId) ?? null,
    [roundOptions, activeRoundId],
  );

  const handleBookOddsTarget = async (target: BookOddsTarget) => {
    if (!enableBooking || bookingBusy || book100Busy) return;
    setActiveBookTarget(target);
    if (autoBookStatus?.enabled) {
      void syncAutoBookConfig(true, target, book100Mode, false);
    }
    setBook100Busy(true);
    setBookingTargetBusy(target);
    setBookingError(null);
    setBookingResult(null);
    setPawaSlipResult(null);
    setMarketsOpen(false);
    setRoundsOpen(false);
    setExtraDrawerOpen(false);

    const minOdds = target;
    const targetOdds = getBookTargetSolveOdds(target);

    try {
      const excludedRoundIds = new Set<string>();
      let lastError: string | null = null;

      for (let attempt = 0; attempt < 3; attempt += 1) {
        const plan = buildBook100Plan(upcomingMatches, {
          provider: isPawaBooking ? "pawa" : "bang",
          nowMs: Date.now(),
          preferredRoundId: activeRoundId,
          excludedRoundIds,
          targetOdds,
          minOdds,
          mode: book100Mode,
          calibration: bookCalibration,
          rngBrain,
          skipWeakRounds,
        });

        if (!plan || plan.legs.length === 0 || plan.totalOdds < minOdds) {
          lastError =
            lastError ??
            (skipWeakRounds
              ? `No non-SKIP wave currently has ${minOdds}+ open odds. Wait for the next round or turn off Skip Weak.`
              : `No simultaneous kickoff wave currently has ${minOdds}+ open odds. Wait for the next round.`);
          break;
        }
        setLastRoundQuality(plan.roundQuality ?? null);
        setStepDownNote(null);
        setInsuranceSplit(null);
        setInsurancePawaResult(null);
        setInsuranceBangResult(null);

        const nextLegs: Record<string, BangBookSelectionInput> = {};
        for (const leg of plan.legs) {
          nextLegs[leg.matchId] = leg;
        }
        setSelectedRoundId(plan.roundId);
        setSelectedLegs(nextLegs);

        try {
          if (isPawaBooking) {
            const minLabel = formatBookTargetLabel(target);
            const firstPlanMatch = upcomingMatches.find((m) => m.id === plan.legs[0]?.matchId);
            const canonicalRoundId = firstPlanMatch
              ? `${firstPlanMatch.seasonId || "0"}:${firstPlanMatch.roundName}`
              : plan.roundId;
            const res = await bookPawaLegs(
              plan.legs,
              `Pawa Lab Book ${minLabel} (${book100Mode === "big" ? "Big Odd" : "Low Odd"})`,
              {
                roundId: canonicalRoundId,
                roundName: firstPlanMatch?.roundName || plan.roundName,
                startTimeIso: plan.startTimeIso,
                winProbPct: plan.winProbPct,
                mode: book100Mode,
                targetOdds: target,
                legs: plan.legs,
                totalOdds: plan.totalOdds,
              },
            );
            setPawaSlipResult(res);
            setBookOddsCollapseOpen(false);
            return;
          }
          const res = await bookBangLabClient(plan.legs, {
            minTotalOdds: minOdds,
            book100Meta: {
              roundId: plan.roundId,
              roundName: plan.roundName,
              startTimeIso: plan.startTimeIso,
              winProbPct: plan.winProbPct,
              mode: book100Mode,
              targetOdds: target,
            },
          });
          if (res.totalOdds >= minOdds) {
            setBookingResult(res);
            setBookOddsCollapseOpen(false);
            return;
          }
          const minLabel = formatBookTargetLabel(minOdds);
          lastError = `Live odds settled at ${res.totalOdds.toFixed(2)} (< ${minLabel}).`;
        } catch (err) {
          lastError = err instanceof Error ? err.message : `Book ${formatBookTargetLabel(target)} failed.`;
        }
        excludedRoundIds.add(plan.roundId);
      }

      setBookingError(lastError ?? `Could not lock a ${minOdds}+ odds slip on a simultaneous round.`);
    } finally {
      setBook100Busy(false);
      setBookingTargetBusy(null);
    }
  };

  const handleBook100 = () => handleBookOddsTarget(100);

  const slipHealth = useMemo(() => {
    const waveSet = new Set<string>();
    let earliestLegMs = Infinity;
    let startedLegsCount = 0;
    for (const leg of selectedLegsList) {
      const ms = leg.startTimeIso ? Date.parse(leg.startTimeIso) : NaN;
      if (leg.roundId) {
        waveSet.add(leg.roundId);
      } else if (Number.isFinite(ms)) {
        waveSet.add(`ko_${Math.floor(ms / 10_000) * 10_000}`);
      }
      if (Number.isFinite(ms)) {
        if (ms < earliestLegMs) earliestLegMs = ms;
        if (ms <= effectiveNowMs + 5_000) startedLegsCount += 1;
      }
    }
    const earliestLegIso = Number.isFinite(earliestLegMs)
      ? new Date(earliestLegMs).toISOString()
      : undefined;
    return {
      uniqueKoWaves: [...waveSet],
      hasMixedKickoffs: waveSet.size > 1,
      earliestLegMs: Number.isFinite(earliestLegMs) ? earliestLegMs : null,
      earliestLegIso,
      earliestClock: earliestLegIso ? formatLocalClockSec(earliestLegIso) : "",
      earliestCountdown: earliestLegIso ? formatCountdown(earliestLegIso, effectiveNowMs) : "",
      startedLegsCount,
    };
  }, [selectedLegsList, effectiveNowMs]);

  const keepCurrentKoWave = () => {
    setBookingError(null);
    setBookingResult(null);
    setSelectedLegs((prev) => {
      const entries = Object.entries(prev);
      const getWave = (l: BangBookSelectionInput) => {
        if (l.roundId) return l.roundId;
        const ms = l.startTimeIso ? Date.parse(l.startTimeIso) : NaN;
        return Number.isFinite(ms) ? `ko_${Math.floor(ms / 10_000) * 10_000}` : "";
      };
      const hasActive = Boolean(activeRoundId && entries.some(([, l]) => getWave(l) === activeRoundId));
      const targetWave = hasActive
        ? activeRoundId
        : (() => {
            const open = entries
              .map(([, l]) => ({
                wave: getWave(l),
                ms: l.startTimeIso ? Date.parse(l.startTimeIso) : Infinity,
              }))
              .filter((x) => x.wave && x.ms > effectiveNowMs + 5_000)
              .sort((a, b) => a.ms - b.ms);
            return open[0]?.wave || (entries[0] ? getWave(entries[0][1]) : "") || "";
          })();
      const next: Record<string, BangBookSelectionInput> = {};
      for (const [k, l] of entries) {
        if (!targetWave || getWave(l) === targetWave) next[k] = l;
      }
      return next;
    });
  };

  const dropStartedLegs = () => {
    setBookingError(null);
    setBookingResult(null);
    setSelectedLegs((prev) => {
      const next: Record<string, BangBookSelectionInput> = {};
      for (const [k, l] of Object.entries(prev)) {
        const ms = l.startTimeIso ? Date.parse(l.startTimeIso) : NaN;
        if (!Number.isFinite(ms) || ms > effectiveNowMs + 5_000) {
          next[k] = l;
        }
      }
      return next;
    });
  };

  const filteredUpcoming = useMemo(() => {
    if (!activeRoundId) return upcomingMatches;
    return upcomingMatches.filter((m) => m.roundId === activeRoundId);
  }, [upcomingMatches, activeRoundId]);

  const activeOutcomeTab = useMemo(
    () => OUTCOME_TABS.find((t) => t.id === selectedOutcome) ?? OUTCOME_TABS[0],
    [selectedOutcome],
  );

  const activePattern = useMemo(
    () =>
      selectedOutcome === "best" || selectedOutcome === "ttt"
        ? null
        : patterns.find((p) => p.id === selectedOutcome) ?? null,
    [patterns, selectedOutcome],
  );

  const activeTttTab = useMemo(
    () => TTT_SUB_TABS.find((t) => t.id === tttMethod) ?? TTT_SUB_TABS[0],
    [tttMethod],
  );
  const isOdds100 = selectedOutcome === "ttt" && tttMethod === "odds100";

  const patternById = useMemo(() => {
    const map = new Map<PreMatchPatternId, VirtualPreMatchPattern>();
    for (const p of patterns) map.set(p.id, p);
    return map;
  }, [patterns]);

  const bangSelectorOpts = useMemo<MarketSelectorOptions<VirtualUpcomingMatch> | undefined>(
    () =>
      bangCalibrated
        ? {
            bangProfile: true,
            getContext: (m) => ({
              leagueName: m.leagueName,
              odds1X2: m.odds1X2 ? { home: m.odds1X2.home, draw: m.odds1X2.draw, away: m.odds1X2.away } : null,
              dc12: m.doubleChance?.dc12 ?? null,
              over15: m.totals.find((t) => t.line === "1.5")?.over ?? null,
              over25: m.totals.find((t) => t.line === "2.5")?.over ?? null,
              over35: m.totals.find((t) => t.line === "3.5")?.over ?? null,
              bttsYes: m.btts?.yes ?? null,
            }),
          }
        : undefined,
    [bangCalibrated],
  );

  const bestCounts = useMemo(
    () => ({
      best: selectBestMarketPicks(filteredUpcoming, (m) => m.id, (m) => m.poissonModel, "best", undefined, bangSelectorOpts).length,
      top1: selectBestMarketPicks(filteredUpcoming, (m) => m.id, (m) => m.poissonModel, "top1", undefined, bangSelectorOpts).length,
      top2: selectBestMarketPicks(filteredUpcoming, (m) => m.id, (m) => m.poissonModel, "top2", undefined, bangSelectorOpts).length,
    }),
    [filteredUpcoming, bangSelectorOpts],
  );

  const odds100Count = useMemo(
    () =>
      selectBest100OddsPicks(
        filteredUpcoming,
        (m) => m.id,
        (m) => m.fullOddsBest100,
        (m) => m.poissonModel,
      ).length,
    [filteredUpcoming],
  );

  const tttCounts = useMemo<Record<TttSubTabId, number>>(
    () => ({
      odds100: odds100Count,
      mirrored: selectTttMethodPicks(filteredUpcoming, (m) => m.id, (m) => m.tttPicks, "mirrored", (m) => m.poissonModel).length,
      knn90: selectTttMethodPicks(filteredUpcoming, (m) => m.id, (m) => m.tttPicks, "knn90", (m) => m.poissonModel).length,
      fair: selectTttMethodPicks(filteredUpcoming, (m) => m.id, (m) => m.tttPicks, "fair", (m) => m.poissonModel).length,
      shape: selectTttMethodPicks(filteredUpcoming, (m) => m.id, (m) => m.tttPicks, "shape", (m) => m.poissonModel).length,
      context: selectTttMethodPicks(filteredUpcoming, (m) => m.id, (m) => m.tttPicks, "context", (m) => m.poissonModel).length,
      edge: selectTttMethodPicks(filteredUpcoming, (m) => m.id, (m) => m.tttPicks, "edge", (m) => m.poissonModel).length,
    }),
    [filteredUpcoming, odds100Count],
  );

  const tttTotalUnique = useMemo(() => {
    const ids = new Set<string>();
    for (const m of filteredUpcoming) {
      if (m.fullOddsBest100 || (m.tttPicks && Object.keys(m.tttPicks).length > 0)) ids.add(m.id);
    }
    return ids.size;
  }, [filteredUpcoming]);

  const ranked = useMemo(() => {
    if (selectedOutcome === "ttt" && tttMethod === "odds100") {
      return selectBest100OddsPicks(
        filteredUpcoming,
        (m) => m.id,
        (m) => m.fullOddsBest100,
        (m) => m.poissonModel,
      ).map(({ item: m, pick, rank }) => {
        const met = getOutcomeMetrics(m, pick.marketId);
        const twinReason = [
          `${pick.twinCount}/${pick.twinCount} (100%) full-odds twins (avg ${pick.avgGoals.toFixed(2)}g)`,
          pick.sampleFixtures.length > 0 ? pick.sampleFixtures.join(", ") : "",
          pick.other100Markets.length > 0
            ? `also 100%: ${pick.other100Markets.join(", ")}`
            : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return {
          match: m,
          sourceMarket: pick.marketId,
          marketLabel: pick.marketLabel,
          badgeText: `${pick.marketLabel} · ${pick.twinCount}/${pick.twinCount}`,
          rank,
          rowPattern: patternById.get(pick.marketId) ?? null,
          probPct: 100,
          odds: met?.odds ?? null,
          reason: twinReason,
        };
      });
    }

    if (selectedOutcome === "ttt") {
      return selectTttMethodPicks(
        filteredUpcoming,
        (m) => m.id,
        (m) => m.tttPicks,
        tttMethod as TttMethodId,
        (m) => m.poissonModel,
      ).map(({ item: m, pick, rank }) => {
        const met = getOutcomeMetrics(m, pick.marketId);
        const hits = pick.hitCount ?? pick.twinCount;
        const confluenceStr = pick.confluenceCount && pick.confluenceCount > 1 ? ` · Confluence ${pick.confluenceCount}/6 Methods` : "";
        const badgeExtra =
          (tttMethod === "edge" && typeof pick.edgePct === "number"
            ? `+${pick.edgePct.toFixed(0)}% edge`
            : `${hits}/${pick.twinCount}`) + (pick.confluenceCount && pick.confluenceCount > 1 ? ` (Conf ${pick.confluenceCount}/6)` : "");
        const tttReason = [
          `${hits}/${pick.twinCount} (${pick.hitRatePct.toFixed(0)}%) ${activeTttTab.label}${confluenceStr}`,
          pick.methodNote ?? "",
          `avg ${pick.avgGoals.toFixed(2)}g`,
          pick.sampleFixtures.length > 0 ? pick.sampleFixtures.join(", ") : "",
          pick.other100Markets.length > 0
            ? `also: ${pick.other100Markets.join(", ")}`
            : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return {
          match: m,
          sourceMarket: pick.marketId,
          marketLabel: pick.marketLabel,
          badgeText: `${pick.marketLabel} · ${badgeExtra}`,
          rank,
          rowPattern: patternById.get(pick.marketId) ?? null,
          probPct: pick.hitRatePct,
          odds: met?.odds ?? null,
          reason: tttReason,
        };
      });
    }

    if (selectedOutcome === "best") {
      return selectBestMarketPicks(
        filteredUpcoming,
        (m) => m.id,
        (m) => m.poissonModel,
        bestFilter,
        undefined,
        bangSelectorOpts,
      ).map(({ item: m, marketId, rank }) => {
        const met = getOutcomeMetrics(m, marketId);
        const prob = getMarketWinProbPct(m.poissonModel, marketId) ?? 50;
        const mLabel = OUTCOME_LABEL_MAP[marketId] || marketId.toUpperCase();
        const reason = "";
        return {
          match: m,
          sourceMarket: marketId,
          marketLabel: mLabel,
          badgeText: `${mLabel} · ${prob.toFixed(0)}% prob`,
          rank,
          rowPattern: patternById.get(marketId) ?? null,
          probPct: prob,
          odds: met?.odds ?? null,
          reason,
        };
      });
    }

    return selectMarketMatches(
      filteredUpcoming,
      (m) => m.id,
      (m) => m.poissonModel,
      selectedOutcome,
      24,
      bangSelectorOpts,
    ).map((m, idx) => {
      const rank = ((idx % 2) + 1) as 1 | 2;
      const met = getOutcomeMetrics(m, selectedOutcome);
      const prob = getMarketWinProbPct(m.poissonModel, selectedOutcome) ?? 50;
      const mLabel = OUTCOME_LABEL_MAP[selectedOutcome] || activeOutcomeTab.label;
      const reason = "";
      return {
        match: m,
        sourceMarket: selectedOutcome,
        marketLabel: mLabel,
        badgeText: `${mLabel} · ${prob.toFixed(0)}% prob`,
        rank,
        rowPattern: patternById.get(selectedOutcome) ?? null,
        probPct: prob,
        odds: met?.odds ?? null,
        reason,
      };
    });
  }, [filteredUpcoming, selectedOutcome, bestFilter, bangSelectorOpts, tttMethod, activeTttTab.label, activeOutcomeTab.label, patternById]);

  const badge = activePattern ? verdictBadge(activePattern.verdict) : null;
  const [open, setOpen] = useState(true);

  const isExtraOutcomePredicted = (
    groupId: ExtraMarketGroupId,
    o: ExtraMarketOutcome,
    pm: VirtualUpcomingMatch["poissonModel"],
  ): boolean => {
    switch (groupId) {
      case "win_o25":
        return Boolean(pm && pm.pOver25 >= 50 && o.modelProbPct >= 24);
      case "win_u25":
        return Boolean(pm && pm.pUnder25 >= 50 && o.modelProbPct >= 26);
      case "win_o15":
        return Boolean(pm && pm.pOver15 >= 74 && o.modelProbPct >= 38);
      case "win_u15":
        return Boolean(pm && pm.pUnder15 >= 28 && o.modelProbPct >= 14);
      case "combo_1x2_ou":
        return o.modelProbPct >= 26;
      case "correct_score":
        return o.modelProbPct >= 13.5;
      case "dnb":
        return o.modelProbPct >= 62;
      case "eu_hcp":
        return o.modelProbPct >= 52;
      case "ah":
        return o.modelProbPct >= 56;
      case "ou_extra":
        return o.modelProbPct >= 58;
      case "first_goal":
        return o.modelProbPct >= 50;
      case "home_total":
      case "away_total":
        return o.modelProbPct >= 62;
      case "odd_even":
        return o.modelProbPct >= 51.2;
      case "ht_1x2":
        return o.modelProbPct >= 44;
      case "ht_dc":
        return o.modelProbPct >= 72;
      case "ht_ou":
        return o.modelProbPct >= 62;
      case "ht_hcp":
        return o.modelProbPct >= 55;
      case "exact_goals":
        return o.modelProbPct >= 26;
      case "home_exact":
      case "away_exact":
        return o.modelProbPct >= 36;
      case "high_half":
        return o.modelProbPct >= 38;
      case "team_to_score":
        return o.modelProbPct >= 54;
      default:
        return o.modelProbPct >= 50;
    }
  };

  const extraMarketCounts = useMemo(() => {
    const counts: Record<string, number> = { all_edge: 0 };
    if (!enableExtraMarkets) return counts;
    for (const m of filteredUpcoming) {
      for (const grp of m.extraMarkets ?? []) {
        let topPred: ExtraMarketOutcome | null = null;
        for (const o of grp.outcomes) {
          if (o.edgePct >= 1.5 && o.modelProbPct >= 12) counts.all_edge += 1;
          if (isExtraOutcomePredicted(grp.id, o, m.poissonModel)) {
            if (!topPred || o.modelProbPct > topPred.modelProbPct) topPred = o;
          }
        }
        if (topPred) {
          counts[grp.id] = (counts[grp.id] ?? 0) + 1;
        }
      }
    }
    return counts;
  }, [enableExtraMarkets, filteredUpcoming]);

  const activeExtraTab = useMemo(() => {
    if (!selectedExtraTab) return null;
    return EXTRA_MARKET_TABS.find((t) => t.id === selectedExtraTab) ?? null;
  }, [selectedExtraTab]);

  const extraRows = useMemo(() => {
    if (!enableExtraMarkets || !selectedExtraTab) return [] as Array<{
      rowKey: string;
      match: VirtualUpcomingMatch;
      groupId: ExtraMarketGroupId;
      groupLabel: string;
      outcome: ExtraMarketOutcome;
    }>;

    const all: Array<{
      rowKey: string;
      match: VirtualUpcomingMatch;
      groupId: ExtraMarketGroupId;
      groupLabel: string;
      outcome: ExtraMarketOutcome;
    }> = [];

    for (const m of filteredUpcoming) {
      for (const grp of m.extraMarkets ?? []) {
        if (selectedExtraTab !== "all_edge" && grp.id !== selectedExtraTab) continue;
        if (extraViewMode === "best") {
          const bestPred = [...grp.outcomes]
            .filter((o) => isExtraOutcomePredicted(grp.id, o, m.poissonModel))
            .sort((a, b) => {
              if (bangCalibrated) {
                const sa = a.modelProbPct + a.edgePct * 1.25;
                const sb = b.modelProbPct + b.edgePct * 1.25;
                if (sb !== sa) return sb - sa;
              }
              return b.modelProbPct - a.modelProbPct || b.edgePct - a.edgePct;
            })[0];
          if (bestPred) {
            all.push({
              rowKey: `${m.id}:${grp.id}:${bestPred.key}`,
              match: m,
              groupId: grp.id,
              groupLabel: grp.label,
              outcome: bestPred,
            });
          }
        } else {
          for (const o of grp.outcomes) {
            if (extraViewMode === "edge") {
              const minProb = selectedExtraTab === "all_edge" ? 12 : 5;
              const minEdge = selectedExtraTab === "all_edge" ? 1.5 : 0.1;
              if (o.edgePct < minEdge || o.modelProbPct < minProb) continue;
            }
            all.push({
              rowKey: `${m.id}:${grp.id}:${o.key}`,
              match: m,
              groupId: grp.id,
              groupLabel: grp.label,
              outcome: o,
            });
          }
        }
      }
    }

    all.sort((a, b) => {
      if (extraViewMode === "edge" || selectedExtraTab === "all_edge") {
        return b.outcome.edgePct - a.outcome.edgePct || b.outcome.modelProbPct - a.outcome.modelProbPct;
      }
      if (bangCalibrated) {
        const sa = a.outcome.modelProbPct + a.outcome.edgePct * 1.25;
        const sb = b.outcome.modelProbPct + b.outcome.edgePct * 1.25;
        if (sb !== sa) return sb - sa;
      }
      return b.outcome.modelProbPct - a.outcome.modelProbPct || b.outcome.edgePct - a.outcome.edgePct;
    });

    return selectedExtraTab === "all_edge" ? all.slice(0, 120) : all.slice(0, 150);
  }, [enableExtraMarkets, selectedExtraTab, filteredUpcoming, extraViewMode, bangCalibrated]);

  const hasExtraAvailable = enableExtraMarkets && filteredUpcoming.some((m) => (m.extraMarkets?.length ?? 0) > 0);

  return (
    <div className="space-y-4">
      {/* Outcome Picker */}
      <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 sm:p-5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
          aria-expanded={open}
        >
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-bold text-[#EAECEF]">
              <Sparkles className="size-4 shrink-0 text-[#F0B90B]" />
              <span>Trading Card</span>
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {badge && open ? (
              <span className={`hidden rounded-md border px-2.5 py-1 text-[11px] font-semibold sm:inline-flex ${badge.cls}`}>
                {badge.label}
              </span>
            ) : null}
            <span className="inline-flex size-7 items-center justify-center rounded-md border border-[#2B3139] bg-[#0B0E11] text-[#848E9C]">
              {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </span>
          </div>
        </button>

        {open ? (
          <>
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              {!hideSecondaryButtons ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMarketsOpen((v) => !v);
                      setRoundsOpen(false);
                    }}
                    aria-expanded={marketsOpen}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-1.5 text-xs font-bold text-[#EAECEF] transition-colors hover:border-[#F0B90B]/50"
                  >
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#848E9C]">
                      Market
                    </span>
                    <span className="text-[#F0B90B]">
                      {activeExtraTab
                        ? activeExtraTab.label
                        : selectedOutcome === "ttt"
                          ? `TTT · ${activeTttTab.label}`
                          : activeOutcomeTab.label}
                    </span>
                    <span className="text-[10px] font-normal text-[#848E9C]">
                      ({activeExtraTab ? extraRows.length : ranked.length})
                    </span>
                    {marketsOpen ? (
                      <ChevronUp className="size-3.5 text-[#848E9C]" />
                    ) : (
                      <ChevronDown className="size-3.5 text-[#848E9C]" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowRngBrain(false);
                      setSelectedExtraTab(null);
                      setSelectedOutcome("ttt");
                      setMarketsOpen(false);
                      setRoundsOpen(false);
                    }}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                      !showRngBrain && !activeExtraTab && selectedOutcome === "ttt"
                        ? "border-[#38BDF8] bg-[#38BDF8] text-[#0B0E11]"
                        : "border-[#2B3139] bg-[#0B0E11] text-[#38BDF8] hover:border-[#38BDF8]/60"
                    }`}
                  >
                    <span>TTT</span>
                    <span className="font-mono text-[10px] opacity-80">({tttTotalUnique})</span>
                  </button>
                </>
              ) : null}

              {enableBooking ? (
                <>
                  <div className="inline-flex items-stretch rounded-lg border border-[#0ECB81]/60 bg-[#0B0E11] p-0.5 shadow-sm">
                    <button
                      type="button"
                      onClick={() => {
                        setBookOddsCollapseOpen((v) => !v);
                        setMarketsOpen(false);
                        setRoundsOpen(false);
                        setExtraDrawerOpen(false);
                      }}
                      aria-expanded={bookOddsCollapseOpen}
                      title="Open Book multipliers (1.50–100) and Low/Big Odd switcher"
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-bold transition-colors ${
                        bookOddsCollapseOpen
                          ? "bg-[#0ECB81] text-[#0B0E11]"
                          : "bg-[#0ECB81]/15 text-[#0ECB81] hover:bg-[#0ECB81]/25"
                      }`}
                    >
                      <Ticket className="size-3.5" />
                      <span>
                        {bookingTargetBusy !== null
                          ? `Booking ${formatBookTargetLabel(bookingTargetBusy)}...`
                          : `Book ${formatBookTargetLabel(activeBookTarget)}`}
                      </span>
                      {bookOddsCollapseOpen ? (
                        <ChevronUp className="size-3.5" />
                      ) : (
                        <ChevronDown className="size-3.5" />
                      )}
                    </button>
                    <div className="mx-0.5 my-1 w-px bg-[#2B3139]" />
                    <button
                      type="button"
                      onClick={handleToggleAutoBook}
                      disabled={autoBookBusy}
                      title={
                        autoBookStatus?.running
                          ? `Stop AutoBook (booking ${formatBookTargetLabel(activeBookTarget)} · ${book100Mode === "big" ? "Big Odd" : "Low Odd"} every round in the backend)`
                          : `AutoBook ${formatBookTargetLabel(activeBookTarget)} · ${book100Mode === "big" ? "Big Odd" : "Low Odd"} automatically every round (fetches past info first, works offline)`
                      }
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors disabled:opacity-60 ${
                        autoBookStatus?.running
                          ? "bg-[#F6465D]/20 text-[#F6465D] hover:bg-[#F6465D] hover:text-[#0B0E11]"
                          : "bg-[#0ECB81] text-[#0B0E11] hover:bg-[#25E096]"
                      }`}
                    >
                      {autoBookStatus?.running ? (
                        <>
                          <span className="size-1.5 animate-pulse rounded-full bg-current" />
                          <Square className="size-2.5 fill-current" />
                          <span>{autoBookStatus.syncing ? "Sync..." : "Stop"}</span>
                        </>
                      ) : (
                        <>
                          <Play className="size-2.5 fill-current" />
                          <span>{autoBookBusy ? "Sync..." : "Play"}</span>
                        </>
                      )}
                    </button>
                  </div>

                  {bookOddsCollapseOpen ? (
                    <div className="w-full space-y-2.5 rounded-xl border border-[#0ECB81]/40 bg-[#0B0E11] p-3 shadow-md">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B3139]/80 pb-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Ticket className="size-3.5 text-[#0ECB81]" />
                          <span className="text-xs font-bold text-[#EAECEF]">
                            Book {formatBookTargetLabel(activeBookTarget)} Multipliers
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              book100Mode === "big"
                                ? "bg-[#F0B90B]/15 text-[#F0B90B]"
                                : "bg-[#0ECB81]/15 text-[#0ECB81]"
                            }`}
                          >
                            {book100Mode === "big" ? "Big Odd" : "Low Odd"}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="inline-flex items-center rounded-lg border border-[#2B3139] bg-[#161A1E] p-0.5">
                            <button
                              type="button"
                              onClick={() => handleSelectBookMode("low")}
                              className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                                book100Mode === "low"
                                  ? "bg-[#0ECB81] text-[#0B0E11] shadow-xs"
                                  : "text-[#848E9C] hover:text-[#EAECEF]"
                              }`}
                              title="Low Odd: Safe probability legs accumulating across simultaneous matches"
                            >
                              Low Odd
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectBookMode("big")}
                              className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                                book100Mode === "big"
                                  ? "bg-[#F0B90B] text-[#0B0E11] shadow-xs"
                                  : "text-[#848E9C] hover:text-[#EAECEF]"
                              }`}
                              title="Big Odd: Fewer legs with higher individual odds"
                            >
                              Big Odd
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={toggleSkipWeakRounds}
                            title="Automatically skip SKIP-graded / high-draw waves before booking"
                            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-bold transition-colors ${
                              skipWeakRounds
                                ? "border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#38BDF8]"
                                : "border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:text-[#EAECEF]"
                            }`}
                          >
                            <ShieldCheck className="size-3" />
                            <span>{skipWeakRounds ? "Skip Weak: ON" : "Skip Weak"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setBookOddsCollapseOpen(false)}
                            className="cursor-pointer text-[11px] text-[#848E9C] hover:text-[#EAECEF]"
                          >
                            Close
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                        {BOOK_ODDS_TARGETS.map((tgt) => {
                          const isBusyThis = bookingTargetBusy === tgt;
                          const isSelected = activeBookTarget === tgt;
                          const tgtLabel = formatBookTargetLabel(tgt);
                          return (
                            <button
                              key={tgt}
                              type="button"
                              onClick={() => void handleBookOddsTarget(tgt)}
                              disabled={book100Busy || bookingBusy}
                              className={`group flex flex-col items-start rounded-lg border p-2.5 text-left transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                                isSelected
                                  ? "border-[#0ECB81] bg-[#0ECB81]/15 text-[#EAECEF] ring-1 ring-[#0ECB81]"
                                  : "border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:border-[#0ECB81]/60 hover:bg-[#1C2127] hover:text-[#EAECEF]"
                              }`}
                            >
                              <div className="flex w-full items-center justify-between">
                                <span className="text-xs font-bold text-[#0ECB81] group-hover:text-[#25E096]">
                                  {isBusyThis ? `Booking ${tgtLabel}...` : `Book ${tgtLabel}`}
                                </span>
                                <span className="font-mono text-[10px] font-bold text-[#F0B90B]">
                                  ≥{tgtLabel}x
                                </span>
                              </div>
                              <span className="mt-1 text-[10px] text-[#848E9C]">
                                {tgt === 1.5
                                  ? book100Mode === "big" ? "1 big safe leg" : "Ultra-safe 1.50+"
                                  : tgt === 2
                                    ? book100Mode === "big" ? "1–2 big legs" : "Safe 2+ slip"
                                    : tgt === 5
                                      ? book100Mode === "big" ? "2–3 big legs" : "Safe 5+ slip"
                                      : tgt === 10
                                        ? book100Mode === "big" ? "3–4 big legs" : "Safe 10+ slip"
                                        : tgt === 20
                                          ? book100Mode === "big" ? "3–5 big legs" : "Safe 20+ slip"
                                          : tgt === 50
                                            ? book100Mode === "big" ? "4–6 big legs" : "Balanced 50+ slip"
                                            : book100Mode === "big" ? "5–8 big legs" : "100+ master slip"}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}

              {!hideSecondaryButtons && rngBrain ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowRngBrain((v) => !v);
                    setMarketsOpen(false);
                    setExtraDrawerOpen(false);
                    setRoundsOpen(false);
                  }}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                    showRngBrain
                      ? "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
                      : "border-[#2B3139] bg-[#0B0E11] text-[#F0B90B] hover:border-[#F0B90B]/60"
                  }`}
                >
                  <Dices className="size-3.5" />
                  <span>RNG Brain</span>
                </button>
              ) : null}

              {!hideSecondaryButtons && hasExtraAvailable ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowRngBrain(false);
                    setMarketsOpen(false);
                    setRoundsOpen(false);
                    setExtraDrawerOpen((v) => !v);
                  }}
                  aria-expanded={extraDrawerOpen}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                    activeExtraTab || extraDrawerOpen
                      ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                      : "border-[#0ECB81]/45 bg-[#0B0E11] text-[#0ECB81] hover:border-[#0ECB81]"
                  }`}
                >
                  <span>More Markets</span>
                  <span className="font-mono text-[10px] opacity-85">({extraMarketCounts.all_edge})</span>
                </button>
              ) : null}

              {roundOptions.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setRoundsOpen((v) => !v);
                    setMarketsOpen(false);
                  }}
                  aria-expanded={roundsOpen}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-1.5 font-mono text-xs font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B]/50"
                >
                  <span className="text-[10px] uppercase tracking-wider text-[#848E9C]">
                    {roundPrefix.trim() || "MD"}
                  </span>
                  <span className="tabular-nums text-[#F0B90B]">
                    {activeRoundOption
                      ? activeRoundOption.isKo
                        ? activeRoundOption.displayClock
                        : activeRoundOption.label.replace(/^(MD|Rd|KO)\s+/i, "")
                      : "—"}
                  </span>
                  {activeRoundOption?.isKo && activeRoundOption.startTimeIso ? (
                    <span
                      className={`text-[10px] tabular-nums ${
                        getSecondsLeft(activeRoundOption.startTimeIso, effectiveNowMs) <= 20
                          ? "text-[#F6465D]"
                          : "text-[#0ECB81]"
                      }`}
                    >
                      {getSecondsLeft(activeRoundOption.startTimeIso, effectiveNowMs) === 0
                        ? "LIVE"
                        : formatCountdown(activeRoundOption.startTimeIso, effectiveNowMs)}
                    </span>
                  ) : null}
                  <span className="text-[10px] font-normal text-[#848E9C]">
                    ({roundOptions.length} {activeRoundOption?.isKo ? "KO" : "Rounds"})
                  </span>
                  {roundOptions.length > 1 ? (
                    roundsOpen ? (
                      <ChevronUp className="size-3.5 text-[#848E9C]" />
                    ) : (
                      <ChevronDown className="size-3.5 text-[#848E9C]" />
                    )
                  ) : null}
                </button>
              ) : null}

              {selectedOutcome === "best" ? (
                <div className="flex items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-0.5">
                  {(
                    [
                      { id: "best", label: `Best (${bestCounts.best})` },
                      { id: "top1", label: `Top 1 (${bestCounts.top1})` },
                      { id: "top2", label: `Top 2 (${bestCounts.top2})` },
                    ] as const
                  ).map((opt) => {
                    const active = bestFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBestFilter(opt.id)}
                        className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                          active
                            ? "bg-[#F0B90B] text-[#0B0E11]"
                            : "text-[#848E9C] hover:text-[#EAECEF]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              ) : null}



              {!showRngBrain && activeExtraTab ? (
                <div className="flex flex-wrap items-center justify-between gap-2 w-full rounded-lg border border-[#0ECB81]/30 bg-[#0B0E11] px-2.5 py-2">
                  <div className="text-[10.5px] text-[#848E9C]">
                    <span className="font-bold text-[#0ECB81]">{activeExtraTab.label}:</span>{" "}
                    {activeExtraTab.shortDesc}
                  </div>
                  <div className="flex items-center gap-1 rounded-md border border-[#2B3139] bg-[#161A1E] p-0.5">
                    {(
                      [
                        { id: "best", label: "Predicted" },
                        { id: "edge", label: "+Edge" },
                        { id: "all", label: "All Lines" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setExtraViewMode(opt.id)}
                        className={`cursor-pointer rounded px-2 py-0.5 text-[10.5px] font-bold transition-colors ${
                          extraViewMode === opt.id
                            ? "bg-[#0ECB81] text-[#0B0E11]"
                            : "text-[#848E9C] hover:text-[#EAECEF]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {!showRngBrain && !activeExtraTab && selectedOutcome === "ttt" ? (
                <div className="w-full space-y-1.5 rounded-lg border border-[#38BDF8]/30 bg-[#0B0E11] p-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {TTT_SUB_TABS.map((opt) => {
                      const active = tttMethod === opt.id;
                      const cnt = tttCounts[opt.id];
                      const isOpt100 = opt.id === "odds100";
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setTttMethod(opt.id)}
                          className={`cursor-pointer rounded-md border px-2.5 py-1 text-[11px] font-bold tabular-nums transition-colors ${
                            active
                              ? isOpt100
                                ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                                : "border-[#38BDF8] bg-[#38BDF8] text-[#0B0E11]"
                              : isOpt100
                                ? "border-[#0ECB81]/40 bg-[#161A1E] text-[#0ECB81] hover:border-[#0ECB81]"
                                : "border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#38BDF8]/50"
                          }`}
                        >
                          <span>{opt.label}</span>
                          <span className="ml-1 font-mono text-[10px] opacity-80">({cnt})</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="px-0.5 text-[10.5px] text-[#848E9C]">
                    <span className={`font-semibold ${isOdds100 ? "text-[#0ECB81]" : "text-[#38BDF8]"}`}>
                      {activeTttTab.label}:
                    </span>{" "}
                    {activeTttTab.shortDesc}
                  </div>
                </div>
              ) : null}

              {!hideSecondaryButtons && marketsOpen ? (
                <div className="space-y-2.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2.5 w-full">
                  <div className="flex flex-wrap gap-1.5">
                    {OUTCOME_TABS.filter((tab) => tab.id !== "ttt").map((tab) => {
                      const active = !activeExtraTab && selectedOutcome === tab.id;
                      const countForTab =
                        tab.id === "best"
                          ? bestCounts[bestFilter]
                          : selectMarketMatches(
                              filteredUpcoming,
                              (m) => m.id,
                              (m) => m.poissonModel,
                              tab.id as PreMatchPatternId,
                              24,
                              bangSelectorOpts,
                            ).length;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setShowRngBrain(false);
                            setSelectedExtraTab(null);
                            setSelectedOutcome(tab.id);
                            setMarketsOpen(false);
                          }}
                          className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                            active
                              ? "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
                              : "border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#F0B90B]/50"
                          }`}
                        >
                          <span>{tab.label}</span>
                          <span className="ml-1.5 font-mono text-[10.5px] opacity-75">
                            ({countForTab})
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {hasExtraAvailable ? (
                    <div className="space-y-1.5 border-t border-[#2B3139] pt-2">
                      <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#0ECB81]">
                        More Markets · Bangbet Extra (23 Total Groups)
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {EXTRA_MARKET_TABS.map((et) => {
                          const active = selectedExtraTab === et.id;
                          const isVal = et.id === "all_edge";
                          const cnt = extraMarketCounts[et.id] ?? 0;
                          if (!isVal && cnt === 0) return null;
                          return (
                            <button
                              key={et.id}
                              type="button"
                              onClick={() => {
                                setShowRngBrain(false);
                                setSelectedExtraTab(et.id);
                                setExtraViewMode(et.id === "all_edge" ? "edge" : "best");
                                setMarketsOpen(false);
                              }}
                              className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors ${
                                active
                                  ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                                  : isVal
                                    ? "border-[#0ECB81]/50 bg-[#161A1E] text-[#0ECB81] hover:border-[#0ECB81]"
                                    : "border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#0ECB81]/50"
                              }`}
                            >
                              <span>{et.label}</span>
                              <span className="ml-1 font-mono text-[10px] opacity-80">({cnt})</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {!hideSecondaryButtons && hasExtraAvailable && extraDrawerOpen ? (
                <div className="space-y-1.5 rounded-lg border border-[#0ECB81]/35 bg-[#0B0E11] p-2.5 w-full">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#0ECB81]">
                    All Bangbet Extra Markets (23 Total Groups)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {EXTRA_MARKET_TABS.map((et) => {
                      const active = selectedExtraTab === et.id;
                      const isVal = et.id === "all_edge";
                      const cnt = extraMarketCounts[et.id] ?? 0;
                      if (!isVal && cnt === 0) return null;
                      return (
                        <button
                          key={et.id}
                          type="button"
                          onClick={() => {
                            setShowRngBrain(false);
                            setSelectedExtraTab(et.id);
                            setExtraViewMode(et.id === "all_edge" ? "edge" : "best");
                            setExtraDrawerOpen(false);
                          }}
                          className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors ${
                            active
                              ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                              : isVal
                                ? "border-[#0ECB81]/50 bg-[#161A1E] text-[#0ECB81] hover:border-[#0ECB81]"
                                : "border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#0ECB81]/50"
                          }`}
                        >
                          <span>{et.label}</span>
                          <span className="ml-1 font-mono text-[10px] opacity-80">({cnt})</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {roundsOpen && roundOptions.length > 1 ? (
                <div
                  className={`grid w-full gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2 ${
                    roundOptions.some((r) => r.isKo)
                      ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
                      : "grid-cols-3 sm:grid-cols-6"
                  }`}
                >
                  {roundOptions.map((rd) => {
                    const active = activeRoundId === rd.id;
                    const secs = rd.startTimeIso ? getSecondsLeft(rd.startTimeIso, effectiveNowMs) : null;
                    return (
                      <button
                        key={rd.id}
                        type="button"
                        onClick={() => {
                          setSelectedRoundId(rd.id);
                          setRoundsOpen(false);
                        }}
                        className={`flex cursor-pointer flex-col items-center justify-center rounded-md border px-2 py-1.5 font-mono transition-colors ${
                          active
                            ? "border-[#F0B90B]/70 bg-[#F0B90B]/15 text-[#F0B90B]"
                            : "border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#F0B90B]/40"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-1 text-[11px] font-bold tabular-nums">
                          <span>{rd.label}</span>
                          <span
                            className={`text-[9.5px] font-semibold ${
                              secs === 0
                                ? "text-[#F6465D]"
                                : secs !== null && secs <= 20
                                  ? "text-[#F6465D]"
                                  : "text-[#0ECB81]"
                            }`}
                          >
                            {secs === 0
                              ? "LIVE"
                              : rd.startTimeIso
                                ? formatCountdown(rd.startTimeIso, effectiveNowMs)
                                : ""}
                          </span>
                        </div>
                        {rd.isKo ? (
                          <span className="mt-0.5 w-full truncate text-left font-sans text-[9.5px] text-[#848E9C]">
                            {rd.matchCount}m{rd.leagueHint ? ` · ${rd.leagueHint}` : ""}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

        {enableBooking && (selectedLegsList.length > 0 || bookingResult || pawaSlipResult || bookingError) ? (
          <div className="mt-3.5 rounded-xl border border-[#0ECB81]/35 bg-[#0B0E11] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded bg-[#0ECB81]/15 px-2 py-1 font-mono text-[11px] font-bold text-[#0ECB81]">
                  <Ticket className="size-3.5" />
                  <span>{providerLabel} Slip ({selectedLegsList.length})</span>
                </span>
                {selectedLegsList.length > 0 ? (
                  <>
                    <span className="font-mono text-xs font-bold text-[#F0B90B]">
                      @{selectedCombinedOdds.toFixed(2)}
                    </span>
                    {lastRoundQuality ? (
                      <span
                        title={lastRoundQuality.reasons.join(" · ")}
                        className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          lastRoundQuality.grade === "A"
                            ? "border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]"
                            : lastRoundQuality.grade === "B"
                              ? "border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]"
                              : lastRoundQuality.grade === "C"
                                ? "border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]"
                                : "border-[#F6465D]/50 bg-[#F6465D]/15 text-[#F6465D]"
                        }`}
                      >
                        {lastRoundQuality.grade === "SKIP"
                          ? `SKIP · ${lastRoundQuality.score}`
                          : `Grade ${lastRoundQuality.grade} · ${lastRoundQuality.score}`}
                      </span>
                    ) : null}
                    {slipHealth.earliestClock ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                          slipHealth.startedLegsCount > 0
                            ? "bg-[#F6465D]/15 text-[#F6465D]"
                            : "bg-[#161A1E] text-[#EAECEF]"
                        }`}
                      >
                        <Clock className="size-2.5" />
                        <span>
                          KO {slipHealth.earliestClock}
                          {slipHealth.startedLegsCount > 0
                            ? " · STARTED"
                            : ` · ${slipHealth.earliestCountdown}`}
                        </span>
                      </span>
                    ) : null}
                  </>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {selectedLegsList.length >= 2 && selectedCombinedOdds >= 6.5 ? (
                  <button
                    type="button"
                    onClick={handleInsuranceSplit}
                    title="Generate a hedged 4x–6x companion backup slip from this 10x+ ticket to cover 1-leg misses"
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-[#F0B90B]/50 bg-[#F0B90B]/10 px-2.5 font-mono text-[11px] font-bold text-[#F0B90B] transition-colors hover:bg-[#F0B90B]/20"
                  >
                    <Copy className="size-3" />
                    <span>Split Backup</span>
                  </button>
                ) : null}
                {selectedLegsList.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleSaferStepDown}
                    title="Upgrade the riskiest leg (e.g. Home 1 → DC 1X, Under 1.5 → Under 2.5) or drop it to turn near-misses into wins"
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-[#38BDF8]/50 bg-[#38BDF8]/10 px-2.5 font-mono text-[11px] font-bold text-[#38BDF8] transition-colors hover:bg-[#38BDF8]/20"
                  >
                    <ShieldCheck className="size-3.5" />
                    <span>Safer</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={clearBookLegs}
                  disabled={
                    selectedLegsList.length === 0 &&
                    !pawaSlipResult &&
                    !bookingResult &&
                    !bookingError
                  }
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-[#2B3139] bg-[#161A1E] px-2.5 font-mono text-[11px] font-semibold text-[#EAECEF] transition-colors hover:border-[#F6465D]/60 hover:text-[#F6465D] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Trash2 className="size-3" />
                  <span>Clear Slip</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleBookNow()}
                  disabled={selectedLegsList.length === 0 || bookingBusy}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-[#0ECB81] px-3.5 font-mono text-xs font-bold text-[#0B0E11] transition-colors hover:bg-[#0ECB81]/90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Ticket className="size-3.5" />
                  <span>
                    {bookingBusy
                      ? "Booking..."
                      : selectedLegsList.length > 0
                        ? `Book (${selectedLegsList.length})`
                        : "Book"}
                  </span>
                </button>
              </div>
            </div>

            {stepDownNote ? (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-2.5 py-1.5 text-[11px] font-medium text-[#7DD3FC]">
                <span>{stepDownNote}</span>
                <button
                  type="button"
                  onClick={() => setStepDownNote(null)}
                  className="cursor-pointer text-[10px] text-[#848E9C] hover:text-[#EAECEF]"
                >
                  Dismiss
                </button>
              </div>
            ) : null}

            {insuranceSplit ? (
              <div className="mt-2 rounded-lg border border-[#F0B90B]/40 bg-[#161A1E] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold text-[#F0B90B]">
                      <span>Insurance Backup ({insuranceSplit.backupLegs.length} legs)</span>
                      <span className="text-[#0ECB81]">@{insuranceSplit.backupOdds.toFixed(2)}</span>
                      <span className="text-[10px] text-[#848E9C]">
                        Grade {insuranceSplit.roundQuality.grade} · {insuranceSplit.roundQuality.score}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-[#848E9C]">{insuranceSplit.summary}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleBookInsuranceBackup()}
                      disabled={insuranceBusy}
                      className="cursor-pointer rounded border border-[#0ECB81]/60 bg-[#0ECB81]/15 px-2.5 py-1 font-mono text-[10.5px] font-bold text-[#0ECB81] hover:bg-[#0ECB81]/25 disabled:opacity-50"
                    >
                      {insuranceBusy ? "Booking..." : "Book Backup"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setInsuranceSplit(null)}
                      className="cursor-pointer text-[10px] text-[#848E9C] hover:text-[#EAECEF]"
                    >
                      Close
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {insuranceSplit.backupLegs.map((bl) => (
                    <span
                      key={bl.matchId}
                      className="inline-flex items-center gap-1 rounded border border-[#2B3139] bg-[#0B0E11] px-2 py-0.5 font-mono text-[10px] text-[#EAECEF]"
                    >
                      <span className="max-w-[120px] truncate font-sans">{bl.fixture || bl.matchId}</span>
                      <span className="text-[#0ECB81]">{bl.label}</span>
                      <span className="text-[#F0B90B]">@{bl.odds?.toFixed(2)}</span>
                    </span>
                  ))}
                </div>
                {insuranceBangResult?.bookingCode || insurancePawaResult?.shareCode ? (
                  <div className="mt-1.5 flex items-center gap-2 font-mono text-[10.5px] font-bold text-[#0ECB81]">
                    <span>
                      Backup Code:{" "}
                      {insuranceBangResult?.bookingCode || insurancePawaResult?.shareCode}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyBookingCode(
                          insuranceBangResult?.bookingCode ||
                            insurancePawaResult?.shareCode ||
                            "",
                        )
                      }
                      className="cursor-pointer rounded border border-[#2B3139] px-1.5 py-0.5 text-[10px] text-[#EAECEF] hover:border-[#F0B90B]"
                    >
                      Copy
                    </button>
                  </div>
                ) : insurancePawaResult ? (
                  <div className="mt-1.5 font-mono text-[10.5px] font-bold text-[#0ECB81]">
                    Backup Slip Saved (@{insurancePawaResult.totalOdds})
                  </div>
                ) : null}
              </div>
            ) : null}

            {slipHealth.hasMixedKickoffs || slipHealth.startedLegsCount > 0 ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F0B90B]/45 bg-[#F0B90B]/10 px-2.5 py-1.5 text-[11px] text-[#F0B90B]">
                <span>
                  {slipHealth.hasMixedKickoffs && slipHealth.startedLegsCount > 0
                    ? `Slip mixes ${slipHealth.uniqueKoWaves.length} kickoff times and ${slipHealth.startedLegsCount} already started.`
                    : slipHealth.hasMixedKickoffs
                      ? `Slip mixes ${slipHealth.uniqueKoWaves.length} different kickoff times — earlier games may start before you place the bet.`
                      : `${slipHealth.startedLegsCount} selected match${slipHealth.startedLegsCount === 1 ? " has" : "es have"} already started or closed.`}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {slipHealth.startedLegsCount > 0 ? (
                    <button
                      type="button"
                      onClick={dropStartedLegs}
                      className="cursor-pointer rounded border border-[#F6465D]/50 bg-[#0B0E11] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#F6465D] hover:border-[#F6465D]"
                    >
                      Drop Started ({slipHealth.startedLegsCount})
                    </button>
                  ) : null}
                  {slipHealth.hasMixedKickoffs ? (
                    <button
                      type="button"
                      onClick={keepCurrentKoWave}
                      className="cursor-pointer rounded border border-[#F0B90B]/60 bg-[#0B0E11] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#F0B90B] hover:border-[#F0B90B]"
                    >
                      Keep Current KO
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {selectedLegsList.length > 0 ? (
              <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-[#2B3139]/70 pt-2">
                {selectedLegsList.map((leg) => {
                  const legMs = leg.startTimeIso ? Date.parse(leg.startTimeIso) : NaN;
                  const legStarted = Number.isFinite(legMs) && legMs <= effectiveNowMs + 5_000;
                  const legClock = formatLocalClockSec(leg.startTimeIso);
                  return (
                    <button
                      key={leg.matchId}
                      type="button"
                      onClick={() => removeBookLeg(leg.matchId)}
                      title="Remove from slip"
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded border bg-[#161A1E] px-2 py-1 font-mono text-[10.5px] text-[#EAECEF] hover:border-[#F6465D]/60 ${
                        legStarted
                          ? "border-[#F6465D]/65"
                          : slipHealth.hasMixedKickoffs
                            ? "border-[#F0B90B]/45"
                            : "border-[#0ECB81]/35"
                      }`}
                    >
                      <span className="max-w-[140px] truncate font-sans font-semibold">
                        {leg.fixture || leg.matchId}
                      </span>
                      <span className="text-[#0ECB81]">{leg.label}</span>
                      {legClock ? (
                        <span
                          className={`text-[9.5px] tabular-nums ${
                            legStarted ? "text-[#F6465D]" : "text-[#848E9C]"
                          }`}
                        >
                          {legStarted ? "LIVE" : legClock}
                        </span>
                      ) : null}
                      {leg.odds ? <span className="font-bold text-[#F0B90B]">@{leg.odds.toFixed(2)}</span> : null}
                      <span className="text-[#848E9C] hover:text-[#F6465D]">×</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {bookingError ? (
              <div className="mt-2.5 rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 px-3 py-2 text-xs text-[#F6465D]">
                {bookingError}
              </div>
            ) : null}

            {pawaSlipResult ? (
              <div className="mt-2.5 space-y-2 rounded-lg border border-[#0ECB81]/50 bg-[#161A1E] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-bold text-[#0ECB81]">
                      <span>
                        {pawaSlipResult.shareCode
                          ? `betPawa Code: ${pawaSlipResult.shareCode}`
                          : "betPawa Slip Saved"}
                      </span>
                      <span className="text-[#F0B90B]">@{pawaSlipResult.totalOdds}</span>
                      <span className="text-[11px] font-normal text-[#848E9C]">
                        ({pawaSlipResult.legsCount} match{pawaSlipResult.legsCount === 1 ? "" : "es"})
                      </span>
                    </div>
                    <p className="text-[10.5px] text-[#848E9C]">
                      {pawaSlipResult.shareCode
                        ? `Ready to load on betPawa.`
                        : `betPawa virtuals don't support external booking codes — copy or open each match below.`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyBookingCode(
                          pawaSlipResult.shareCode || pawaSlipResult.copyText,
                        )
                      }
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#2B3139] bg-[#0B0E11] px-2.5 font-mono text-[11px] font-semibold text-[#EAECEF] hover:border-[#F0B90B] hover:text-[#F0B90B]"
                    >
                      {copiedBookCode ? <Check className="size-3.5 text-[#0ECB81]" /> : <Copy className="size-3.5" />}
                      <span>{copiedBookCode ? "Copied" : pawaSlipResult.shareCode ? "Copy Code" : "Copy Slip"}</span>
                    </button>
                    <a
                      href={pawaSlipResult.shareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#F0B90B] px-3 font-mono text-[11px] font-bold text-[#0B0E11] hover:bg-[#F0B90B]/90"
                    >
                      <span>Open betPawa</span>
                      <ExternalLink className="size-3.5" />
                    </a>
                  </div>
                </div>
                {!pawaSlipResult.shareCode && pawaSlipResult.legs.length > 0 ? (
                  <div className="grid gap-1.5 border-t border-[#2B3139]/70 pt-2 sm:grid-cols-2">
                    {pawaSlipResult.legs.map((leg, i) => (
                      <a
                        key={`${leg.eventId}-${i}`}
                        href={leg.playUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 rounded border border-[#2B3139] bg-[#0B0E11] px-2.5 py-1.5 text-[11px] transition-colors hover:border-[#F0B90B]/60"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-mono text-[10px] text-[#848E9C]">
                            {leg.regionName || leg.leagueName} ·{" "}
                          </span>
                          <span className="font-semibold text-[#EAECEF]">{leg.fixture}</span>
                          <span className="ml-1.5 font-mono text-[#0ECB81]">{leg.outcomeLabel}</span>
                        </div>
                        <span className="shrink-0 font-mono text-[10.5px] font-bold text-[#F0B90B]">
                          @{leg.odds.toFixed(2)} ↗
                        </span>
                      </a>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {bookingResult ? (
              <div className="mt-2.5 space-y-2 rounded-lg border border-[#0ECB81]/50 bg-[#161A1E] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-bold text-[#0ECB81]">
                      <span>Bangbet Code: {bookingResult.bookingCode}</span>
                      <span className="text-[#F0B90B]">@{bookingResult.totalOdds.toFixed(2)}</span>
                      <span className="text-[11px] font-normal text-[#848E9C]">
                        ({bookingResult.bookedCount} match{bookingResult.bookedCount === 1 ? "" : "es"} booked)
                      </span>
                    </div>
                    {bookingResult.skippedCount > 0 ? (
                      <p className="text-[10.5px] text-[#F0B90B]">
                        Skipped {bookingResult.skippedCount}: {bookingResult.skippedReasons.slice(0, 2).join("; ")}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyBookingCode(bookingResult.bookingCode)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#2B3139] bg-[#0B0E11] px-2.5 font-mono text-[11px] font-semibold text-[#EAECEF] hover:border-[#F0B90B] hover:text-[#F0B90B]"
                    >
                      {copiedBookCode ? <Check className="size-3.5 text-[#0ECB81]" /> : <Copy className="size-3.5" />}
                      <span>{copiedBookCode ? "Copied" : "Copy Code"}</span>
                    </button>
                    <a
                      href={bookingResult.shareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#F0B90B] px-3 font-mono text-[11px] font-bold text-[#0B0E11] hover:bg-[#F0B90B]/90"
                    >
                      <span>Open Bangbet Slip</span>
                      <ExternalLink className="size-3.5" />
                    </a>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {showRngBrain && rngBrain ? (
          <div className="mt-4">
            <RngBrainPanel
              brain={rngBrain}
              upcomingMatches={filteredUpcoming}
              enableBooking={enableBooking}
              bangCalibrated={bangCalibrated}
              isLegSelected={isLegExactSelected}
              onToggleLeg={toggleBookLeg}
            />
          </div>
        ) : activeExtraTab ? (
          <div className="mt-4 space-y-2.5">
            {extraRows.length === 0 ? (
              <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-4 py-8 text-center text-xs text-[#848E9C]">
                No matches meet this filter in the current round. Switch to{" "}
                <button
                  type="button"
                  onClick={() => setExtraViewMode("best")}
                  className="cursor-pointer font-semibold text-[#0ECB81] underline"
                >
                  Best / Match
                </button>{" "}
                or{" "}
                <button
                  type="button"
                  onClick={() => setExtraViewMode("all")}
                  className="cursor-pointer font-semibold text-[#0ECB81] underline"
                >
                  All Lines
                </button>
                .
              </div>
            ) : (
              <>
                <div className="space-y-2 md:hidden">
                  {extraRows.map((row) => {
                    const m = row.match;
                    const o = row.outcome;
                    const href = getMatchUrl ? getMatchUrl(m) : "https://www.bangbet.com/ng/virtual";
                    const posEdge = o.edgePct > 0;
                    const secs = getSecondsLeft(m.matchStartIso || m.roundStartIso, nowMs ?? Date.now());
                    const bookLeg: BangBookSelectionInput | null =
                      enableBooking && o.bangRef
                        ? {
                            matchId: m.id,
                            marketId: o.bangRef.marketId,
                            outcomeId: o.bangRef.outcomeId,
                            specifiers: o.bangRef.specifiers ?? "",
                            label: `${row.groupLabel} · ${o.label}`,
                            fixture: m.fixture,
                            leagueName: m.leagueName,
                            odds: o.odds,
                            roundId: m.roundId,
                            startTimeIso: m.matchStartIso || m.roundStartIso,
                          }
                        : null;
                    const isPicked = enableBooking && isLegExactSelected(bookLeg);
                    return (
                      <div
                        key={row.rowKey}
                        className={`rounded-lg border p-3 transition-colors ${
                          isPicked
                            ? "border-[#0ECB81] bg-[#0ECB81]/5"
                            : "border-[#2B3139] bg-[#0B0E11]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                          <span className="truncate font-semibold text-[#F0B90B]">
                            {m.leagueName} · {roundPrefix}{m.roundName}
                          </span>
                          <span className="shrink-0 text-[#848E9C]">
                            {secs === 0 ? "LIVE" : formatCountdown(m.matchStartIso || m.roundStartIso, nowMs ?? Date.now())}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-bold text-[#EAECEF]">
                            {m.fixture}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {enableBooking && bookLeg ? (
                              <button
                                type="button"
                                onClick={() => toggleBookLeg(bookLeg)}
                                className={`inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10px] font-bold transition-colors ${
                                  isPicked
                                    ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                                    : "border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#0ECB81]"
                                }`}
                              >
                                <Check className={`size-2.5 ${isPicked ? "opacity-100" : "opacity-40"}`} />
                                <span>{isPicked ? "Picked" : "Pick"}</span>
                              </button>
                            ) : null}
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 rounded border border-[#2B3139] bg-[#161A1E] px-2 py-0.5 text-[10px] font-semibold text-[#EAECEF] hover:border-[#0ECB81] hover:text-[#0ECB81]"
                            >
                              <span>Open</span>
                              <ExternalLink className="size-2.5" />
                            </a>
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#2B3139]/70 pt-2">
                          <div className="min-w-0">
                            <span className="rounded bg-[#1E2329] px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-[#0ECB81]">
                              {row.groupLabel}
                            </span>{" "}
                            <span className="text-xs font-bold text-[#EAECEF]">{o.label}</span>
                          </div>
                          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                            <span className="text-[#F0B90B] font-bold">{o.odds.toFixed(2)}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                posEdge
                                  ? "bg-[#0ECB81]/15 text-[#0ECB81]"
                                  : "bg-[#2B3139]/60 text-[#848E9C]"
                              }`}
                            >
                              {o.edgePct >= 0 ? "+" : ""}{o.edgePct.toFixed(1)}%
                            </span>
                          </div>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-[10px] text-[#848E9C] tabular-nums">
                          <span>Fair {o.modelProbPct.toFixed(1)}% (~{o.fairOdds.toFixed(2)})</span>
                          <span>Imp {o.impliedPct.toFixed(1)}%</span>
                          {o.histPct !== null && o.histPct !== undefined ? (
                            <span className="text-[#EAECEF]">Hist {o.histPct.toFixed(1)}%</span>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden overflow-x-auto rounded-lg border border-[#2B3139] bg-[#0B0E11] md:block">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#2B3139] bg-[#161A1E] font-mono text-[10px] uppercase tracking-wider text-[#848E9C]">
                      <tr>
                        {enableBooking ? <th className="w-10 px-2 py-2 text-center">Pick</th> : null}
                        <th className="px-3 py-2">League / Rd</th>
                        <th className="px-3 py-2">Match</th>
                        <th className="px-3 py-2">Market · Pick</th>
                        <th className="px-3 py-2 text-right">Odds</th>
                        <th className="px-3 py-2 text-right">Imp %</th>
                        <th className="px-3 py-2 text-right">Fair %</th>
                        <th className="px-3 py-2 text-right">Fair Odds</th>
                        <th className="px-3 py-2 text-right">Edge %</th>
                        <th className="px-3 py-2 text-right">Hist %</th>
                        <th className="px-3 py-2 text-right">Open</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2B3139]/60 font-mono text-[11px] tabular-nums">
                      {extraRows.map((row) => {
                        const m = row.match;
                        const o = row.outcome;
                        const href = getMatchUrl ? getMatchUrl(m) : "https://www.bangbet.com/ng/virtual";
                        const posEdge = o.edgePct > 0;
                        const bookLeg: BangBookSelectionInput | null =
                          enableBooking && o.bangRef
                            ? {
                                matchId: m.id,
                                marketId: o.bangRef.marketId,
                                outcomeId: o.bangRef.outcomeId,
                                specifiers: o.bangRef.specifiers ?? "",
                                label: `${row.groupLabel} · ${o.label}`,
                                fixture: m.fixture,
                                leagueName: m.leagueName,
                                odds: o.odds,
                                roundId: m.roundId,
                                startTimeIso: m.matchStartIso || m.roundStartIso,
                              }
                            : null;
                        const isPicked = enableBooking && isLegExactSelected(bookLeg);
                        return (
                          <tr
                            key={row.rowKey}
                            className={`transition-colors ${
                              isPicked ? "bg-[#0ECB81]/10" : "hover:bg-[#161A1E]/70"
                            }`}
                          >
                            {enableBooking ? (
                              <td className="px-2 py-2 text-center">
                                {bookLeg ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleBookLeg(bookLeg)}
                                    aria-label={isPicked ? "Unpick match" : "Pick match for booking"}
                                    className={`inline-flex size-5 cursor-pointer items-center justify-center rounded border transition-colors ${
                                      isPicked
                                        ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                                        : "border-[#2B3139] bg-[#161A1E] text-transparent hover:border-[#0ECB81]"
                                    }`}
                                  >
                                    <Check className="size-3.5" />
                                  </button>
                                ) : null}
                              </td>
                            ) : null}
                            <td className="whitespace-nowrap px-3 py-2">
                              <div className="font-sans text-[11px] font-semibold text-[#F0B90B]">
                                {m.leagueName}
                              </div>
                              <div className="text-[10px] text-[#848E9C]">
                                {roundPrefix}{m.roundName}
                              </div>
                            </td>
                            <td className="px-3 py-2 font-sans text-xs font-semibold text-[#EAECEF]">
                              {m.fixture}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2">
                              <span className="rounded bg-[#1E2329] px-1.5 py-0.5 text-[9.5px] font-bold text-[#0ECB81]">
                                {row.groupLabel}
                              </span>{" "}
                              <span className="font-sans font-semibold text-[#EAECEF]">{o.label}</span>
                            </td>
                            <td className="px-3 py-2 text-right font-bold text-[#F0B90B]">
                              {o.odds.toFixed(2)}
                            </td>
                            <td className="px-3 py-2 text-right text-[#848E9C]">
                              {o.impliedPct.toFixed(1)}%
                            </td>
                            <td className="px-3 py-2 text-right font-semibold text-[#EAECEF]">
                              {o.modelProbPct.toFixed(1)}%
                            </td>
                            <td className="px-3 py-2 text-right text-[#848E9C]">
                              {o.fairOdds.toFixed(2)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <span
                                className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  posEdge
                                    ? "bg-[#0ECB81]/15 text-[#0ECB81]"
                                    : "bg-[#2B3139]/60 text-[#848E9C]"
                                }`}
                              >
                                {o.edgePct >= 0 ? "+" : ""}{o.edgePct.toFixed(1)}%
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right text-[#848E9C]">
                              {o.histPct !== null && o.histPct !== undefined ? `${o.histPct.toFixed(1)}%` : "—"}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1 font-sans text-[10px] font-semibold text-[#EAECEF] hover:border-[#0ECB81] hover:text-[#0ECB81]"
                              >
                                <span>Open</span>
                                <ExternalLink className="size-3" />
                              </a>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="text-[11px] text-[#848E9C]">
                  Showing {extraRows.length} live Bangbet {activeExtraTab.label} picks ({extraViewMode === "edge" ? "positive model edge vs live Bangbet odds" : extraViewMode === "best" ? "top pick per match" : "all offered lines"}) from {filteredUpcoming.length} matches · Fair % uses calibrated Bangbet Dixon-Coles Poisson model; Hist % uses Bangbet settled history only.
                </div>
              </>
            )}
          </div>
        ) : (
        <>
        {/* Mobile Stacked Cards (full width, crisp alignment, zero awkward wrapping) */}
        <div className="mt-4 space-y-2.5 md:hidden">
          {ranked.length === 0 ? (
            <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-4 py-8 text-center text-xs text-[#848E9C]">
              {filteredUpcoming.length === 0 ? (
                isLoading ? (
                  "Loading live upcoming matches…"
                ) : (
                  <div className="flex flex-col items-center gap-2">
                    <span>No live upcoming matches received yet. Live feed may be transitioning between rounds.</span>
                    {onRefresh ? (
                      <button
                        type="button"
                        onClick={onRefresh}
                        className="cursor-pointer rounded border border-[#F0B90B]/40 bg-[#F0B90B]/10 px-3 py-1 font-mono text-[11px] font-bold text-[#F0B90B] hover:bg-[#F0B90B]/20"
                      >
                        Retry Live Scan
                      </button>
                    ) : null}
                  </div>
                )
              ) : isOdds100
                  ? `No matches in ${activeRoundOption?.label ?? "this round"} match >=3 settled full-odds twins at 100% yet.`
                  : selectedOutcome === "ttt"
                    ? `No matches in ${activeRoundOption?.label ?? "this round"} qualified under ${activeTttTab.label} yet.`
                    : `No matches found in ${activeRoundOption?.label ?? "this round"} for ${activeOutcomeTab.label}.`}
            </div>
          ) : (
            ranked.map(({ match, sourceMarket, badgeText, rowPattern, probPct, reason }) => {
              const lossPct = Math.max(0, 100 - probPct);
              const playUrl = getMatchUrl
                ? getMatchUrl(match)
                : `https://www.betpawa.ng/virtual-sports/match/${encodeURIComponent(match.id)}?virtualTab=upcoming`;
              const koIso = match.matchStartIso || match.roundStartIso;
              const secsLeft = nowMs !== undefined ? getSecondsLeft(koIso, nowMs) : null;
              const mkt = getMarketOddsItems(match, sourceMarket);
              const bookLeg = enableBooking ? resolveStandardBangLeg(match, sourceMarket) : null;
              const isPicked = enableBooking && isLegExactSelected(bookLeg);
              return (
                <div
                  key={`${sourceMarket}:${match.id}`}
                  onClick={() => onSelectMatch?.(match.id)}
                  className={`space-y-2 rounded-lg border p-3 tabular-nums transition-colors ${
                    isPicked
                      ? "border-[#0ECB81] bg-[#0ECB81]/5"
                      : "border-[#2B3139] bg-[#0B0E11]"
                  } ${onSelectMatch ? "cursor-pointer hover:border-[#F0B90B]/50" : ""}`}
                >
                  {/* Row 1: Region · MD · Countdown  <->  Pick + Open buttons */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[11px]">
                      {selectedOutcome === "best" || selectedOutcome === "ttt" ? (
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                            isOdds100
                              ? "border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]"
                              : selectedOutcome === "ttt"
                                ? "border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]"
                                : "border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]"
                          }`}
                        >
                          {badgeText}
                        </span>
                      ) : null}
                      <span className="font-bold text-[#F0B90B]">{match.regionName}</span>
                      <span className="text-[#848E9C]">
                        {roundPrefix}{match.roundName}
                        {match.seasonTotalRounds ? `/${match.seasonTotalRounds}` : ""}
                      </span>
                      {nowMs !== undefined && koIso ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                            secsLeft === 0
                              ? "bg-[#0ECB81]/15 text-[#0ECB81]"
                              : secsLeft !== null && secsLeft <= 45
                                ? "bg-[#F6465D]/15 text-[#F6465D]"
                                : "bg-[#161A1E] text-[#EAECEF]"
                          }`}
                        >
                          <Clock className="size-2.5" />
                          {secsLeft === 0 ? "LIVE" : formatCountdown(koIso, nowMs)}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {enableBooking && bookLeg ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleBookLeg(bookLeg);
                          }}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold transition-colors ${
                            isPicked
                              ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                              : "border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#0ECB81]"
                          }`}
                        >
                          <Check className={`size-2.5 ${isPicked ? "opacity-100" : "opacity-40"}`} />
                          <span>{isPicked ? "Picked" : "Pick"}</span>
                        </button>
                      ) : null}
                      <a
                        href={playUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#2B3139] bg-[#161A1E] px-2 py-0.5 text-[10px] font-semibold text-[#EAECEF] hover:border-[#F0B90B] hover:text-[#F0B90B]"
                      >
                        <span>Open</span>
                        <ExternalLink className="size-2.5" />
                      </a>
                    </div>
                  </div>

                  {/* Row 2: Teams + Dots  <->  Win % / Loss % */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-[#EAECEF]">
                        {match.homeTeam} vs {match.awayTeam}
                      </span>
                      <PatternMatchDots traits={match.preMatchTraits} pattern={rowPattern} />
                    </div>
                    <div className="flex shrink-0 items-center gap-2 whitespace-nowrap font-mono">
                      <span
                        className={`text-sm font-bold ${
                          probPct >= 65
                            ? "text-[#0ECB81]"
                            : probPct >= 35
                              ? "text-[#F0B90B]"
                              : "text-[#EAECEF]"
                        }`}
                      >
                        {probPct.toFixed(1)}%
                      </span>
                      <span className="text-[11px] font-semibold text-[#F6465D]">
                        {lossPct.toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  {/* Row 3: Full-width Odds Grid (1X2 row + Market odds row underneath) */}
                  {match.odds1X2 || mkt ? (
                    <div className="space-y-1.5 font-mono text-[11px]">
                      {match.odds1X2 ? (
                        <div className="grid grid-cols-[44px_1fr_1fr_1fr] items-center gap-1.5">
                          <span className="text-[9.5px] font-semibold uppercase tracking-wider text-[#6E7785]">
                            1X2
                          </span>
                          <div className="flex items-center justify-between rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1">
                            <span className="text-[10px] text-[#848E9C]">1</span>
                            <strong className="text-[#EAECEF]">{fmtOdd(match.odds1X2.home)}</strong>
                          </div>
                          <div className="flex items-center justify-between rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1">
                            <span className="text-[10px] text-[#848E9C]">X</span>
                            <strong className="text-[#EAECEF]">{fmtOdd(match.odds1X2.draw)}</strong>
                          </div>
                          <div className="flex items-center justify-between rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1">
                            <span className="text-[10px] text-[#848E9C]">2</span>
                            <strong className="text-[#EAECEF]">{fmtOdd(match.odds1X2.away)}</strong>
                          </div>
                        </div>
                      ) : null}
                      {mkt ? (
                        <div className="flex items-center gap-1.5">
                          <span className="w-[44px] shrink-0 text-[9.5px] font-semibold uppercase tracking-wider text-[#F0B90B]/90">
                            {mkt.label}
                          </span>
                          <div
                            className="grid flex-1 gap-1.5"
                            style={{
                              gridTemplateColumns: `repeat(${Math.min(mkt.items.length, 3)}, minmax(0, 1fr))`,
                            }}
                          >
                            {mkt.items.map((item) => (
                              <div
                                key={item.k}
                                className="flex items-center justify-between rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1"
                              >
                                <span className="text-[10px] text-[#848E9C]">{item.k}</span>
                                <strong className="text-[#F0B90B]">{fmtOdd(item.v)}</strong>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Row 4: Pre-match traits */}
                  <div className="border-t border-[#2B3139]/70 pt-1.5 text-[10.5px] text-[#848E9C]">
                    {reason}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Aligned Table */}
        <div className="mt-4 hidden overflow-x-auto md:block">
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#2B3139] text-[10px] uppercase tracking-wider text-[#848E9C]">
                {enableBooking ? <th className="w-10 py-2 pr-2 text-center">Pick</th> : null}
                <th className="py-2 pr-3">Country · Match</th>
                <th className="px-2 py-2">Why it matches</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">Win %</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">Loss %</th>
                <th className="whitespace-nowrap py-2 pl-3 text-right">Open</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2B3139]/60">
              {ranked.length === 0 ? (
                <tr>
                  <td colSpan={enableBooking ? 6 : 5} className="py-8 text-center text-[#848E9C]">
                    {filteredUpcoming.length === 0 ? (
                      isLoading ? (
                        "Loading live upcoming matches…"
                      ) : (
                        <div className="flex flex-col items-center gap-2">
                          <span>No live upcoming matches received yet. Live feed may be transitioning between rounds.</span>
                          {onRefresh ? (
                            <button
                              type="button"
                              onClick={onRefresh}
                              className="cursor-pointer rounded border border-[#F0B90B]/40 bg-[#F0B90B]/10 px-3 py-1 font-mono text-[11px] font-bold text-[#F0B90B] hover:bg-[#F0B90B]/20"
                            >
                              Retry Live Scan
                            </button>
                          ) : null}
                        </div>
                      )
                    ) : isOdds100
                        ? `No matches in ${activeRoundOption?.label ?? "this round"} match >=3 settled full-odds twins at 100% yet.`
                        : selectedOutcome === "ttt"
                          ? `No matches in ${activeRoundOption?.label ?? "this round"} qualified under ${activeTttTab.label} yet.`
                          : `No matches in ${activeRoundOption?.label ?? "this round"} qualify with an active ${activeOutcomeTab.label} signal.`}
                  </td>
                </tr>
              ) : (
                ranked.map(({ match, sourceMarket, badgeText, rowPattern, probPct, reason }) => {
                  const lossPct = Math.max(0, 100 - probPct);
                  const playUrl = getMatchUrl
                    ? getMatchUrl(match)
                    : `https://www.betpawa.ng/virtual-sports/match/${encodeURIComponent(match.id)}?virtualTab=upcoming`;
                  const koIso = match.matchStartIso || match.roundStartIso;
                  const secsLeft = nowMs !== undefined ? getSecondsLeft(koIso, nowMs) : null;
                  const bookLeg = enableBooking ? resolveStandardBangLeg(match, sourceMarket) : null;
                  const isPicked = enableBooking && isLegExactSelected(bookLeg);
                  const countdownEl =
                    nowMs !== undefined && koIso ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                          secsLeft === 0
                            ? "bg-[#0ECB81]/15 text-[#0ECB81]"
                            : secsLeft !== null && secsLeft <= 45
                              ? "bg-[#F6465D]/15 text-[#F6465D]"
                              : "bg-[#0B0E11] text-[#EAECEF]"
                        }`}
                      >
                        <Clock className="size-2.5" />
                        {secsLeft === 0 ? "LIVE" : formatCountdown(koIso, nowMs)}
                      </span>
                    ) : null;
                  return (
                    <tr
                      key={`${sourceMarket}:${match.id}`}
                      onClick={() => onSelectMatch?.(match.id)}
                      className={`align-middle transition-colors ${
                        isPicked ? "bg-[#0ECB81]/10" : "hover:bg-[#0B0E11]/70"
                      } ${onSelectMatch ? "cursor-pointer" : ""}`}
                    >
                      {enableBooking ? (
                        <td
                          className="py-2.5 pr-2 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {bookLeg ? (
                            <button
                              type="button"
                              onClick={() => toggleBookLeg(bookLeg)}
                              aria-label={isPicked ? "Unpick match" : "Pick match for booking"}
                              className={`inline-flex size-5 cursor-pointer items-center justify-center rounded border transition-colors ${
                                isPicked
                                  ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                                  : "border-[#2B3139] bg-[#0B0E11] text-transparent hover:border-[#0ECB81]"
                              }`}
                            >
                              <Check className="size-3.5" />
                            </button>
                          ) : null}
                        </td>
                      ) : null}
                      <td className="py-2.5 pr-3">
                        {getMatchUrl ? (
                          <a
                            href={playUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="block hover:text-[#F0B90B]"
                          >
                            <div className="flex items-center gap-1.5 whitespace-nowrap">
                              {selectedOutcome === "best" || selectedOutcome === "ttt" ? (
                                <span
                                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                    isOdds100
                                      ? "border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]"
                                      : selectedOutcome === "ttt"
                                        ? "border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]"
                                        : "border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]"
                                  }`}
                                >
                                  {badgeText}
                                </span>
                              ) : null}
                              <span className="font-bold text-[#F0B90B]">{match.regionName}</span>
                              <span className="text-[10px] text-[#848E9C]">
                                {roundPrefix}{match.roundName}
                                {match.seasonTotalRounds ? `/${match.seasonTotalRounds}` : ""}
                              </span>
                              {countdownEl}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap font-semibold text-[#EAECEF]">
                              <span>{match.homeTeam} vs {match.awayTeam}</span>
                              <PatternMatchDots traits={match.preMatchTraits} pattern={rowPattern} />
                            </div>
                            <VirtualMatchOddsLines match={match} outcome={sourceMarket} />
                          </a>
                        ) : (
                          <>
                            <div className="flex items-center gap-1.5 whitespace-nowrap">
                              {selectedOutcome === "best" || selectedOutcome === "ttt" ? (
                                <span
                                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                    isOdds100
                                      ? "border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]"
                                      : selectedOutcome === "ttt"
                                        ? "border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]"
                                        : "border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]"
                                  }`}
                                >
                                  {badgeText}
                                </span>
                              ) : null}
                              <span className="font-bold text-[#F0B90B]">{match.regionName}</span>
                              <span className="text-[10px] text-[#848E9C]">
                                {roundPrefix}{match.roundName}
                                {match.seasonTotalRounds ? `/${match.seasonTotalRounds}` : ""}
                              </span>
                              {countdownEl}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap font-semibold text-[#EAECEF]">
                              <span>{match.homeTeam} vs {match.awayTeam}</span>
                              <PatternMatchDots traits={match.preMatchTraits} pattern={rowPattern} />
                            </div>
                            <VirtualMatchOddsLines match={match} outcome={sourceMarket} />
                          </>
                        )}
                      </td>
                      <td className="px-2 py-2.5 text-[11px] text-[#848E9C]">
                        {reason}
                      </td>
                      <td
                        className={`whitespace-nowrap px-2 py-2.5 text-right font-mono text-sm font-bold ${
                          probPct >= 65
                            ? "text-[#0ECB81]"
                            : probPct >= 35
                              ? "text-[#F0B90B]"
                              : "text-[#EAECEF]"
                        }`}
                      >
                        {probPct.toFixed(1)}%
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right font-mono text-xs font-semibold text-[#F6465D]">
                        {lossPct.toFixed(1)}%
                      </td>
                      <td className="whitespace-nowrap py-2.5 pl-3 text-right">
                        <a
                          href={playUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 rounded-md border border-[#2B3139] bg-[#0B0E11] px-2 py-1 text-[10px] font-semibold text-[#EAECEF] hover:border-[#F0B90B] hover:text-[#F0B90B]"
                        >
                          <span>Open</span>
                          <ExternalLink className="size-3" />
                        </a>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {ranked.length > 0 ? (
          <div className="mt-3 text-[11px] text-[#848E9C]">
            {isOdds100
              ? `Showing ${ranked.length} unique 100% Full-Odds Twin picks (>=3 settled full-odds matches) across ${BEST_INCLUDED_MARKETS.length} markets from ${filteredUpcoming.length} matches in ${activeRoundOption?.label ?? "this round"} · duplicates omitted`
              : selectedOutcome === "ttt"
                ? `Showing ${ranked.length} ${activeTttTab.label} picks (${activeTttTab.shortDesc}) from ${filteredUpcoming.length} matches in ${activeRoundOption?.label ?? "this round"}`
                : selectedOutcome === "best"
                  ? `Showing ${ranked.length} unique ${bestFilter === "best" ? "BEST (Top 1 & Top 2)" : bestFilter === "top1" ? "Top 1" : "Top 2"} picks across ${BEST_INCLUDED_MARKETS.length} markets from ${filteredUpcoming.length} matches in ${activeRoundOption?.label ?? "this round"} · duplicates omitted`
                : selectedOutcome === "cap"
                  ? `Showing all ${ranked.length} CAP matches (not in Top 20 CB) out of ${filteredUpcoming.length} in ${activeRoundOption?.label ?? "this round"} · ranked by non-CB Win %`
                  : selectedOutcome === "1x2"
                    ? (() => {
                        const hCnt = ranked.filter((r) => get1X2Pick(r.match.poissonModel)?.code === "1").length;
                        const aCnt = ranked.filter((r) => get1X2Pick(r.match.poissonModel)?.code === "2").length;
                        return `Showing ${ranked.length} 1X2 matches (${hCnt} Home · ${aCnt} Away) out of ${filteredUpcoming.length} in ${activeRoundOption?.label ?? "this round"} · ranked by fair Win %`;
                      })()
                    : `Showing ${ranked.length} ${activeOutcomeTab.label} matches out of ${filteredUpcoming.length} in ${activeRoundOption?.label ?? "this round"} · ranked by fair Win %`}
          </div>
        ) : null}
        </>
        )}
          </>
        ) : null}
      </section>

      {enableBooking && (selectedLegsList.length > 0 || bookingError) ? (
        <div className="fixed inset-x-3 bottom-16 z-40 rounded-xl border border-[#0ECB81]/60 bg-[#161A1E]/95 p-3 shadow-2xl backdrop-blur-md lg:inset-x-auto lg:bottom-5 lg:right-6 lg:w-[460px]">
          <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs font-bold text-[#EAECEF]">
                  <span className="text-[#0ECB81]">{selectedLegsList.length} picked</span>
                  <span className="text-[#F0B90B]">@{selectedCombinedOdds.toFixed(2)}</span>
                  {slipHealth.earliestClock ? (
                    <span
                      className={`text-[10px] font-semibold tabular-nums ${
                        slipHealth.startedLegsCount > 0 ? "text-[#F6465D]" : "text-[#848E9C]"
                      }`}
                    >
                      · KO {slipHealth.earliestClock}{" "}
                      {slipHealth.startedLegsCount > 0
                        ? "(LIVE)"
                        : `(${slipHealth.earliestCountdown})`}
                    </span>
                  ) : null}
                </div>
                {bookingError ? (
                  <div className="truncate text-[10.5px] text-[#F6465D]">{bookingError}</div>
                ) : slipHealth.hasMixedKickoffs ? (
                  <div className="flex items-center gap-2 text-[10.5px] text-[#F0B90B]">
                    <span className="truncate">
                      Mixed {slipHealth.uniqueKoWaves.length} kickoff times
                    </span>
                    <button
                      type="button"
                      onClick={keepCurrentKoWave}
                      className="shrink-0 cursor-pointer underline hover:text-[#EAECEF]"
                    >
                      Keep KO
                    </button>
                  </div>
                ) : slipHealth.startedLegsCount > 0 ? (
                  <div className="flex items-center gap-2 text-[10.5px] text-[#F6465D]">
                    <span className="truncate">{slipHealth.startedLegsCount} started</span>
                    <button
                      type="button"
                      onClick={dropStartedLegs}
                      className="shrink-0 cursor-pointer underline hover:text-[#EAECEF]"
                    >
                      Drop
                    </button>
                  </div>
                ) : (
                  <div className="truncate text-[10.5px] text-[#848E9C]">
                    {selectedLegsList.map((l) => l.label).slice(0, 2).join(" · ")}
                    {selectedLegsList.length > 2 ? ` +${selectedLegsList.length - 2} more` : ""}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={clearBookLegs}
                  className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[#2B3139] bg-[#0B0E11] px-2.5 font-mono text-[11px] font-semibold text-[#848E9C] hover:text-[#F6465D]"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => void handleBookNow()}
                  disabled={selectedLegsList.length === 0 || bookingBusy || book100Busy}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-[#0ECB81] px-3.5 font-mono text-xs font-bold text-[#0B0E11] hover:bg-[#0ECB81]/90 disabled:opacity-45"
                >
                  <Ticket className="size-3.5" />
                  <span>{bookingBusy ? "Booking..." : `Book (${selectedLegsList.length})`}</span>
                </button>
              </div>
            </div>
        </div>
      ) : null}
    </div>
  );
}
