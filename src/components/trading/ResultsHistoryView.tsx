import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, ChevronDown, ChevronUp, Clock, Dices, History, Ticket } from "lucide-react";
import { RngBrainPanel } from "@/components/trading/RngBrainPanel";
import {
  BOOK_ODDS_TARGETS,
  formatBookTargetLabel,
  type Book100Mode,
  type Book100RoundHistoryItem,
  type BookOddsTarget,
} from "@/lib/bang-book100";
import {
  diagnoseLostLeg,
  diagnoseSlip,
  type BookEngineAuditReport,
} from "@/lib/book-engine-audit";
import {
  BEST_INCLUDED_MARKETS,
  TTT_SUB_TABS,
  get1X2Pick,
  getMarketWinProbPct,
  selectBest100OddsPicks,
  selectBestMarketPicks,
  selectMarketMatches,
  selectTttMethodPicks,
  type BestPickFilter,
  type FullOddsTwinPick,
  type MarketSelectorOptions,
  type PreMatchPatternId,
  type TradingMarketTabId,
  type TttMethodId,
  type TttSubTabId,
  type VirtualPoissonModel,
  type VirtualPreMatchPattern,
  type VirtualPreMatchTraits,
  type VirtualRngBrain,
  type VirtualResultsMatchdaySummary,
  type VirtualUpcomingMatch,
} from "@/lib/virtual-api";
import { PatternMatchDots } from "@/components/trading/SimplePicksView";

export interface ResultsHistoryItem {
  id: string;
  regionName: string;
  leagueName?: string;
  /** Group key for Matchday / Round selector (e.g. "139789:07" or "07") */
  matchdayKey?: string;
  /** Display label for Matchday / Round selector (e.g. "MD 07") */
  roundLabel?: string;
  timestampIso?: string;
  homeTeam: string;
  awayTeam: string;
  htHome: number;
  htAway: number;
  ftHome: number;
  ftAway: number;
  shHome?: number;
  shAway?: number;
  htFtCode: string;
  ftResult: "1" | "X" | "2";
  isComeback: boolean;
  poissonModel?: VirtualPoissonModel;
  preMatchTraits?: VirtualPreMatchTraits;
  preOdds1X2?: { home: number; draw: number; away: number } | null;
  preOddsDc?: { dc1X: number; dcX2: number; dc12: number } | null;
  preOddsO15?: { over: number; under: number } | null;
  preOddsO25?: { over: number; under: number } | null;
  preOddsO35?: { over: number; under: number } | null;
  preOddsBtts?: { yes: number; no: number } | null;
  fullOddsBest100?: FullOddsTwinPick | null;
  tttPicks?: Partial<Record<TttMethodId, FullOddsTwinPick>> | null;
  marketTwinPicks?: Partial<Record<PreMatchPatternId, FullOddsTwinPick>> | null;
}

const MARKET_TABS: Array<{ id: TradingMarketTabId; label: string; shortLabel: string }> = [
  { id: "best", label: "BEST", shortLabel: "BEST (Top 2 × 12)" },
  { id: "ttt", label: "TTT", shortLabel: "TTT (100% Odds + 6 Twin Methods)" },
  { id: "1x2", label: "1X2", shortLabel: "1X2" },
  { id: "dc12", label: "12", shortLabel: "12 (Home/Away)" },
  { id: "btts", label: "GG", shortLabel: "GG (BTTS)" },
  { id: "ng", label: "NG", shortLabel: "NG (No GG)" },
  { id: "over15", label: "Over 1.5", shortLabel: "Over 1.5" },
  { id: "under15", label: "Under 1.5", shortLabel: "Under 1.5" },
  { id: "over25", label: "Over 2.5", shortLabel: "Over 2.5" },
  { id: "under25", label: "Under 2.5", shortLabel: "Under 2.5" },
  { id: "over35", label: "Over 3.5", shortLabel: "Over 3.5" },
  { id: "under35", label: "Under 3.5", shortLabel: "Under 3.5" },
  { id: "draw", label: "Draw", shortLabel: "Draw (X)" },
  { id: "htft11", label: "1/1", shortLabel: "HT/FT 1/1" },
  { id: "htft22", label: "2/2", shortLabel: "HT/FT 2/2" },
  { id: "htftx1", label: "X/1", shortLabel: "HT/FT X/1" },
  { id: "htftx2", label: "X/2", shortLabel: "HT/FT X/2" },
  { id: "htftxx", label: "X/X", shortLabel: "HT/FT X/X" },
  { id: "htft1x", label: "1/X", shortLabel: "HT/FT 1/X" },
  { id: "htft2x", label: "2/X", shortLabel: "HT/FT 2/X" },
  { id: "htft12", label: "1/2", shortLabel: "HT/FT 1/2" },
  { id: "htft21", label: "2/1", shortLabel: "HT/FT 2/1" },
  { id: "comeback", label: "CB", shortLabel: "CB (1/2 · 2/1)" },
  { id: "cap", label: "CAP", shortLabel: "CAP (Non-CB)" },
];

const MARKET_LABEL_MAP: Partial<Record<PreMatchPatternId, string>> = Object.fromEntries(
  MARKET_TABS.filter(
    (t): t is { id: PreMatchPatternId; label: string; shortLabel: string } =>
      t.id !== "best" && t.id !== "ttt",
  ).map((t) => [t.id, t.label]),
);

type ResultFilter = "all" | "hit" | "miss";

function fmtOdd(v: number | null | undefined): string {
  return typeof v === "number" && Number.isFinite(v) && v > 1.0 ? v.toFixed(2) : "—";
}

function formatShortTime(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatShortTimeSec(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function getPreMatchMetrics(
  m: ResultsHistoryItem,
  outcome: PreMatchPatternId,
): { probPct: number; reason: string } | null {
  const pm = m.poissonModel;
  if (!pm) return null;
  const tr = m.preMatchTraits;
  const defStr = tr ? `${tr.combDefLeak.toFixed(2)} GA` : "";
  const totStr = tr ? `${tr.combTot.toFixed(2)} avg goals` : `${pm.lambdaTotal.toFixed(2)} xG`;
  const shStr = tr ? `${tr.comb2H.toFixed(2)} 2H goals` : "";
  const h2hStr =
    tr && tr.h2hAvgGoals !== null && tr.h2hSample >= 2 ? `H2H ${tr.h2hAvgGoals.toFixed(1)} g` : "";

  switch (outcome) {
    case "over15":
      return {
        probPct: pm.pOver15,
        reason: [defStr && `Defense leak ${defStr}`, totStr].filter(Boolean).join(" · "),
      };
    case "over25":
      return {
        probPct: pm.pOver25,
        reason: [defStr && `Defense leak ${defStr}`, shStr && `2H ${shStr.replace(" 2H goals", "")}`, totStr]
          .filter(Boolean)
          .join(" · "),
      };
    case "over35":
      return {
        probPct: pm.pOver35,
        reason: [totStr, defStr && `Defense leak ${defStr}`, tr && `${tr.leagueO35Pct.toFixed(0)}% league O3.5`]
          .filter(Boolean)
          .join(" · "),
      };
    case "under35":
      return {
        probPct: pm.pUnder35,
        reason: [defStr && `Tight defenses (${defStr})`, totStr].filter(Boolean).join(" · "),
      };
    case "htft21":
      return {
        probPct: pm.htFtProbs?.["2/1"] ?? 0,
        reason: [
          tr && tr.homeEdge > 0 ? `Home edge +${tr.homeEdge.toFixed(2)}` : "Home comeback",
          typeof tr?.combGG === "number" ? `${tr.combGG.toFixed(0)}% GG` : "",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    case "htft12":
      return {
        probPct: pm.htFtProbs?.["1/2"] ?? 0,
        reason: [
          tr && tr.homeEdge < 0 ? `Away edge +${Math.abs(tr.homeEdge).toFixed(2)}` : "Away comeback",
          typeof tr?.combGG === "number" ? `${tr.combGG.toFixed(0)}% GG` : "",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    case "comeback": {
      const p12 = pm.htFtProbs?.["1/2"] ?? 0;
      const p21 = pm.htFtProbs?.["2/1"] ?? 0;
      const cbProb = Math.min(99, Math.round((p12 + p21) * 10) / 10);
      return {
        probPct: cbProb,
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
      return {
        probPct: capProb,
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
      return {
        probPct: pick.probPct,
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
        reason: [defStr && `Both concede (${defStr})`, h2hStr || totStr].filter(Boolean).join(" · "),
      };
    case "ng":
      return {
        probPct: pm.pBttsNo,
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
        reason: [
          tr && tr.homeEdge > 0 ? `Home edge +${tr.homeEdge.toFixed(2)} g/game` : "Home favorite",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htft1x":
      return {
        probPct: pm.htFtProbs?.["1/X"] ?? 0,
        reason: [
          "Home HT lead · Draw FT",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htftx1":
      return {
        probPct: pm.htFtProbs?.["X/1"] ?? 0,
        reason: [
          "Draw HT · Home FT win",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htftxx":
      return {
        probPct: pm.htFtProbs?.["X/X"] ?? 0,
        reason: [
          tr && Math.abs(tr.homeEdge) <= 0.2 ? "Even team strength" : `Edge ${tr?.homeEdge.toFixed(2) ?? "0.00"}`,
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htftx2":
      return {
        probPct: pm.htFtProbs?.["X/2"] ?? 0,
        reason: [
          "Draw HT · Away FT win",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htft2x":
      return {
        probPct: pm.htFtProbs?.["2/X"] ?? 0,
        reason: [
          "Away HT lead · Draw FT",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "htft22":
      return {
        probPct: pm.htFtProbs?.["2/2"] ?? 0,
        reason: [
          tr && tr.homeEdge < 0 ? `Away edge +${Math.abs(tr.homeEdge).toFixed(2)} g/game` : "Strong away side",
          `xG ${pm.lambdaHome.toFixed(2)} vs ${pm.lambdaAway.toFixed(2)}`,
        ].join(" · "),
      };
    case "under25":
      return {
        probPct: pm.pUnder25,
        reason: [defStr && `Tight defenses (${defStr})`, totStr].filter(Boolean).join(" · "),
      };
    case "under15":
      return {
        probPct: pm.pUnder15,
        reason: [defStr && `Tight defenses (${defStr})`, totStr].filter(Boolean).join(" · "),
      };
  }
}

function getArchivedMarketOdds(
  m: ResultsHistoryItem,
  market: PreMatchPatternId,
): { label: string; items: Array<{ k: string; v: number }> } | null {
  if (market === "over25" && m.preOddsO25) {
    return {
      label: "O/U 2.5",
      items: [
        { k: "O2.5", v: m.preOddsO25.over },
        { k: "U2.5", v: m.preOddsO25.under },
      ],
    };
  }
  if (market === "under25" && m.preOddsO25) {
    return {
      label: "O/U 2.5",
      items: [
        { k: "U2.5", v: m.preOddsO25.under },
        { k: "O2.5", v: m.preOddsO25.over },
      ],
    };
  }
  if (market === "over35" && m.preOddsO35) {
    return {
      label: "O/U 3.5",
      items: [
        { k: "O3.5", v: m.preOddsO35.over },
        { k: "U3.5", v: m.preOddsO35.under },
      ],
    };
  }
  if (market === "under35" && m.preOddsO35) {
    return {
      label: "O/U 3.5",
      items: [
        { k: "U3.5", v: m.preOddsO35.under },
        { k: "O3.5", v: m.preOddsO35.over },
      ],
    };
  }
  if (market === "over15" && m.preOddsO15) {
    return {
      label: "O/U 1.5",
      items: [
        { k: "O1.5", v: m.preOddsO15.over },
        { k: "U1.5", v: m.preOddsO15.under },
      ],
    };
  }
  if (market === "under15" && m.preOddsO15) {
    return {
      label: "O/U 1.5",
      items: [
        { k: "U1.5", v: m.preOddsO15.under },
        { k: "O1.5", v: m.preOddsO15.over },
      ],
    };
  }
  if (market === "btts" && m.preOddsBtts) {
    return {
      label: "GG/NG",
      items: [
        { k: "GG", v: m.preOddsBtts.yes },
        { k: "NG", v: m.preOddsBtts.no },
      ],
    };
  }
  if (market === "ng" && m.preOddsBtts) {
    return {
      label: "GG/NG",
      items: [
        { k: "NG", v: m.preOddsBtts.no },
        { k: "GG", v: m.preOddsBtts.yes },
      ],
    };
  }
  if ((market === "draw" || market === "cap" || market === "1x2" || market === "dc12") && m.preOddsDc) {
    return {
      label: "DC",
      items: [
        { k: "1X", v: m.preOddsDc.dc1X },
        { k: "X2", v: m.preOddsDc.dcX2 },
        { k: "12", v: m.preOddsDc.dc12 },
      ],
    };
  }
  return null;
}

function evaluateMarketResult(
  m: ResultsHistoryItem,
  market: PreMatchPatternId,
  extra1X2Code?: "1" | "2",
): { hit: boolean; label: string; detail: string } {
  const total = m.ftHome + m.ftAway;
  const bothScored = m.ftHome > 0 && m.ftAway > 0;
  const isFlip = m.isComeback || m.htFtCode === "1/2" || m.htFtCode === "2/1";

  switch (market) {
    case "over15":
      return {
        hit: total >= 2,
        label: total >= 2 ? "Over 1.5" : "Under 1.5",
        detail: `${total} ${total === 1 ? "goal" : "goals"}`,
      };
    case "over25":
      return {
        hit: total >= 3,
        label: total >= 3 ? "Over 2.5" : "Under 2.5",
        detail: `${total} ${total === 1 ? "goal" : "goals"}`,
      };
    case "over35":
      return {
        hit: total >= 4,
        label: total >= 4 ? "Over 3.5" : "Under 3.5",
        detail: `${total} ${total === 1 ? "goal" : "goals"}`,
      };
    case "under35":
      return {
        hit: total <= 3,
        label: total <= 3 ? "Under 3.5" : "Over 3.5",
        detail: `${total} ${total === 1 ? "goal" : "goals"}`,
      };
    case "under25":
      return {
        hit: total <= 2,
        label: total <= 2 ? "Under 2.5" : "Over 2.5",
        detail: `${total} ${total === 1 ? "goal" : "goals"}`,
      };
    case "under15":
      return {
        hit: total <= 1,
        label: total <= 1 ? "Under 1.5" : "Over 1.5",
        detail: `${total} ${total === 1 ? "goal" : "goals"}`,
      };
    case "btts":
      return {
        hit: bothScored,
        label: bothScored ? "GG" : "NG",
        detail: bothScored ? "Both scored" : "Clean sheet / 0-0",
      };
    case "ng":
      return {
        hit: !bothScored,
        label: !bothScored ? "NG" : "GG",
        detail: !bothScored ? "Clean sheet / 0-0" : "Both scored",
      };
    case "htft21":
      return {
        hit: m.htFtCode === "2/1",
        label: `HT/FT ${m.htFtCode}`,
        detail: m.htFtCode === "2/1" ? "Home rallied 2/1" : "Not 2/1",
      };
    case "htft12":
      return {
        hit: m.htFtCode === "1/2",
        label: `HT/FT ${m.htFtCode}`,
        detail: m.htFtCode === "1/2" ? "Away rallied 1/2" : "Not 1/2",
      };
    case "comeback":
      return {
        hit: isFlip,
        label: isFlip ? `CB Hit (${m.htFtCode})` : `No Flip (${m.htFtCode})`,
        detail: isFlip ? "1/2 or 2/1 flip hit" : "Settled without flip",
      };
    case "cap":
      return {
        hit: !isFlip,
        label: !isFlip ? `CAP (${m.htFtCode})` : `Flip (${m.htFtCode})`,
        detail: !isFlip ? "Non-CB settled safely" : "Comeback occurred",
      };
    case "1x2": {
      const targetOverride =
        typeof extra1X2Code === "string" && (extra1X2Code === "1" || extra1X2Code === "2")
          ? extra1X2Code
          : null;
      const pick = get1X2Pick(m.poissonModel);
      const target = targetOverride ?? pick?.code ?? "1";
      const won = m.ftResult === target;
      return {
        hit: won,
        label: `Pick ${target} · FT ${m.ftResult}`,
        detail: `FT ${m.ftHome}-${m.ftAway}`,
      };
    }
    case "dc12":
      return {
        hit: m.ftResult !== "X",
        label: m.ftResult !== "X" ? `12 Hit (${m.ftResult})` : "Draw (X)",
        detail: `FT ${m.ftHome}-${m.ftAway}`,
      };
    case "draw":
      return {
        hit: m.ftResult === "X",
        label: m.ftResult === "X" ? "Draw (X)" : m.ftResult === "1" ? "Home (1)" : "Away (2)",
        detail: `FT ${m.ftHome}-${m.ftAway}`,
      };
    case "htft11":
      return {
        hit: m.htFtCode === "1/1",
        label: `HT/FT ${m.htFtCode}`,
        detail: m.htFtCode === "1/1" ? "Home led & won" : "Not 1/1",
      };
    case "htft1x":
      return {
        hit: m.htFtCode === "1/X",
        label: `HT/FT ${m.htFtCode}`,
        detail: m.htFtCode === "1/X" ? "Home led, drew FT" : "Not 1/X",
      };
    case "htftx1":
      return {
        hit: m.htFtCode === "X/1",
        label: `HT/FT ${m.htFtCode}`,
        detail: m.htFtCode === "X/1" ? "Drew HT, Home won" : "Not X/1",
      };
    case "htftxx":
      return {
        hit: m.htFtCode === "X/X",
        label: `HT/FT ${m.htFtCode}`,
        detail: m.htFtCode === "X/X" ? "Drew HT & FT" : "Not X/X",
      };
    case "htftx2":
      return {
        hit: m.htFtCode === "X/2",
        label: `HT/FT ${m.htFtCode}`,
        detail: m.htFtCode === "X/2" ? "Drew HT, Away won" : "Not X/2",
      };
    case "htft2x":
      return {
        hit: m.htFtCode === "2/X",
        label: `HT/FT ${m.htFtCode}`,
        detail: m.htFtCode === "2/X" ? "Away led, drew FT" : "Not 2/X",
      };
    case "htft22":
      return {
        hit: m.htFtCode === "2/2",
        label: `HT/FT ${m.htFtCode}`,
        detail: m.htFtCode === "2/2" ? "Away led & won" : "Not 2/2",
      };
  }
}

export function ResultsHistoryView({
  matches,
  patterns,
  title = "Results History",
  matchdayCatalog,
  lastSeasonMatchdays,
  activeMatchdayOverride,
  onSelectMatchday,
  loadingMatchday = false,
  rngBrain,
  upcomingMatches = [],
  book100Rounds,
  enableExtraMarkets = false,
  bangCalibrated = false,
  hideSecondaryButtons = false,
}: {
  matches: ResultsHistoryItem[];
  patterns?: VirtualPreMatchPattern[];
  title?: string;
  subtitle?: string;
  matchdayCatalog?: VirtualResultsMatchdaySummary[];
  lastSeasonMatchdays?: VirtualResultsMatchdaySummary[];
  activeMatchdayOverride?: string;
  onSelectMatchday?: (key: string) => void;
  loadingMatchday?: boolean;
  rngBrain?: VirtualRngBrain;
  upcomingMatches?: VirtualUpcomingMatch[];
  book100Rounds?: Book100RoundHistoryItem[];
  enableExtraMarkets?: boolean;
  bangCalibrated?: boolean;
  hideSecondaryButtons?: boolean;
}) {
  const [selectedMarket, setSelectedMarket] = useState<TradingMarketTabId>("1x2");
  const [bestFilter, setBestFilter] = useState<BestPickFilter>("best");
  const [tttMethod, setTttMethod] = useState<TttSubTabId>("mirrored");
  const [showRngBrain, setShowRngBrain] = useState(false);
  const [showExtraHist, setShowExtraHist] = useState(false);
  const [showBook100Hist, setShowBook100Hist] = useState(false);
  const [book100ViewMode, setBook100ViewMode] = useState<Book100Mode>("low");
  const [bookTargetView, setBookTargetView] = useState<BookOddsTarget>(100);
  const [bookHistCollapseOpen, setBookHistCollapseOpen] = useState(false);
  const [lastSeasonOpen, setLastSeasonOpen] = useState(false);
  const [lastSeasonMode, setLastSeasonMode] = useState<Book100Mode>("low");
  const [lastSeasonTarget, setLastSeasonTarget] = useState<BookOddsTarget>(100);
  const [lastSeasonSelectedMd, setLastSeasonSelectedMd] = useState<string>("");
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditData, setAuditData] = useState<BookEngineAuditReport | null>(null);
  const [extraHistMarket, setExtraHistMarket] = useState<
    | "correct_score"
    | "win_o25"
    | "win_u25"
    | "win_o15"
    | "win_u15"
    | "dnb"
    | "odd_even"
    | "ht_1x2"
    | "ht_dc"
    | "ht_o05"
    | "ht_o15"
    | "high_half"
    | "team_score"
    | "home_o05"
    | "home_o15"
    | "away_o05"
    | "away_o15"
    | "exact_goals"
  >("correct_score");
  const [marketsOpen, setMarketsOpen] = useState(false);
  const [selectedMatchday, setSelectedMatchday] = useState<string>("");
  const [matchdayOpen, setMatchdayOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<ResultFilter>("all");

  const activeTab = useMemo(
    () => MARKET_TABS.find((t) => t.id === selectedMarket) ?? MARKET_TABS[0],
    [selectedMarket],
  );
  const activeTttTab = useMemo(
    () => TTT_SUB_TABS.find((t) => t.id === tttMethod) ?? TTT_SUB_TABS[0],
    [tttMethod],
  );
  const isOdds100 = selectedMarket === "ttt" && tttMethod === "odds100";
  const patternById = useMemo(() => {
    const map = new Map<PreMatchPatternId, VirtualPreMatchPattern>();
    if (patterns) {
      for (const p of patterns) map.set(p.id, p);
    }
    return map;
  }, [patterns]);

  const isRemoteCatalog = Boolean(matchdayCatalog && matchdayCatalog.length > 0 && onSelectMatchday);

  const userSelectedMdRef = useRef(false);

  // Build ordered list of up to 140 past matchdays / simultaneous KO waves (newest first)
  const matchdayOptions = useMemo(() => {
    if (isRemoteCatalog && matchdayCatalog) {
      const latestSeasonId = matchdayCatalog[0]?.seasonId || "";
      const currentSeasonCatalog = latestSeasonId
        ? matchdayCatalog.filter((d) => (d.seasonId || "") === latestSeasonId)
        : matchdayCatalog;
      return currentSeasonCatalog.map((d) => ({
        key: d.key,
        label: d.label,
        count: d.count,
        startTimeIso: d.startTimeIso,
        maxTs: Date.parse(d.startTimeIso) || 0,
        isKo: false,
        leagueHint: undefined as string | undefined,
      }));
    }
    const map = new Map<
      string,
      {
        key: string;
        label: string;
        count: number;
        startTimeIso?: string;
        minTs: number;
        maxTs: number;
        isKo: boolean;
        leagues: Set<string>;
      }
    >();
    for (const m of matches) {
      const key = m.matchdayKey || m.roundLabel || "";
      if (!key) continue;
      const isKo = key.startsWith("ko_");
      const koMs = isKo ? Number(key.slice(3)) : NaN;
      const ts =
        m.timestampIso && Number.isFinite(Date.parse(m.timestampIso))
          ? Date.parse(m.timestampIso)
          : Number.isFinite(koMs)
            ? koMs
            : 0;
      const lgName = m.leagueName || m.regionName || "";
      const prev = map.get(key);
      if (prev) {
        prev.count += 1;
        if (lgName) prev.leagues.add(lgName);
        if (ts > 0 && ts < prev.minTs) {
          prev.minTs = ts;
          prev.startTimeIso = m.timestampIso;
        }
        if (ts > prev.maxTs) {
          prev.maxTs = ts;
          if (!isKo) prev.startTimeIso = m.timestampIso;
        }
      } else {
        map.set(key, {
          key,
          label: m.roundLabel || key,
          count: 1,
          startTimeIso: Number.isFinite(koMs) && koMs > 0 ? new Date(koMs).toISOString() : m.timestampIso,
          minTs: ts > 0 ? ts : Infinity,
          maxTs: ts,
          isKo,
          leagues: new Set(lgName ? [lgName] : []),
        });
      }
    }
    return [...map.values()]
      .sort((a, b) => b.maxTs - a.maxTs)
      .slice(0, 34)
      .map((entry) => {
        const displayLabel =
          entry.isKo && entry.startTimeIso
            ? `KO ${formatShortTimeSec(entry.startTimeIso)}`
            : entry.label;
        return {
          key: entry.key,
          label: displayLabel,
          count: entry.count,
          startTimeIso: entry.startTimeIso,
          maxTs: entry.maxTs,
          isKo: entry.isKo,
          leagueHint: entry.isKo ? [...entry.leagues].join(" · ") : undefined,
        };
      });
  }, [isRemoteCatalog, matchdayCatalog, matches]);

  // Always select a valid matchday (defaults to the newest matchday)
  const activeMatchdayKey = useMemo(() => {
    if (matchdayOptions.length === 0) return "";
    if (isRemoteCatalog && activeMatchdayOverride && matchdayOptions.some((o) => o.key === activeMatchdayOverride)) {
      return activeMatchdayOverride;
    }
    if (selectedMatchday && matchdayOptions.some((o) => o.key === selectedMatchday)) {
      return selectedMatchday;
    }
    return matchdayOptions[0].key;
  }, [isRemoteCatalog, activeMatchdayOverride, matchdayOptions, selectedMatchday]);

  // Filter by selected matchday (no "All" option)
  const scopedMatches = useMemo(() => {
    if (isRemoteCatalog) return matches;
    if (!activeMatchdayKey) return matches;
    return matches.filter((m) => (m.matchdayKey || m.roundLabel || "") === activeMatchdayKey);
  }, [isRemoteCatalog, matches, activeMatchdayKey]);

  const resolveRoundTarget = (r: Book100RoundHistoryItem): BookOddsTarget =>
    r.targetOdds ||
    (r.totalOdds >= 100
      ? 100
      : r.totalOdds >= 50
        ? 50
        : r.totalOdds >= 20
          ? 20
          : r.totalOdds >= 10
            ? 10
            : r.totalOdds >= 5
              ? 5
              : r.totalOdds >= 2
                ? 2
                : 1.5);

  const hasBook100Hist = book100Rounds !== undefined;
  const matchdayKeySet = useMemo(
    () => new Set(matchdayOptions.map((o) => o.key)),
    [matchdayOptions],
  );

  // Only count/show Book rounds whose Matchday exists in the Matchday selector so counts align 1:1
  const alignedBook100Rounds = useMemo(() => {
    const raw = book100Rounds ?? [];
    if (matchdayKeySet.size === 0) return raw;
    return raw.filter((r) => matchdayKeySet.has(r.roundId));
  }, [book100Rounds, matchdayKeySet]);

  const bookStatsByTarget = useMemo(() => {
    const out: Record<
      BookOddsTarget,
      { count: number; won: number; lost: number; booked: number }
    > = {
      1.5: { count: 0, won: 0, lost: 0, booked: 0 },
      2: { count: 0, won: 0, lost: 0, booked: 0 },
      5: { count: 0, won: 0, lost: 0, booked: 0 },
      10: { count: 0, won: 0, lost: 0, booked: 0 },
      20: { count: 0, won: 0, lost: 0, booked: 0 },
      50: { count: 0, won: 0, lost: 0, booked: 0 },
      100: { count: 0, won: 0, lost: 0, booked: 0 },
    };
    for (const r of alignedBook100Rounds) {
      if ((r.mode || "low") !== book100ViewMode) continue;
      const t = resolveRoundTarget(r);
      const bucket = out[t];
      bucket.count += 1;
      if (r.status === "won") bucket.won += 1;
      else if (r.status === "lost") bucket.lost += 1;
      if (r.wasBooked) bucket.booked += 1;
    }
    return out;
  }, [alignedBook100Rounds, book100ViewMode]);

  const filteredBook100Rounds = useMemo(() => {
    return alignedBook100Rounds.filter(
      (r) =>
        (r.mode || "low") === book100ViewMode &&
        resolveRoundTarget(r) === bookTargetView,
    );
  }, [alignedBook100Rounds, book100ViewMode, bookTargetView]);

  const book100ByRoundId = useMemo(() => {
    const map = new Map<string, Book100RoundHistoryItem>();
    for (const r of filteredBook100Rounds) {
      map.set(r.roundId, r);
    }
    return map;
  }, [filteredBook100Rounds]);

  const activeBook100Round = useMemo(
    () => (activeMatchdayKey ? book100ByRoundId.get(activeMatchdayKey) ?? null : null),
    [book100ByRoundId, activeMatchdayKey],
  );

  // When Book view is active and user hasn't manually picked a matchday, jump to newest tracked matchday if latest lacks an archived slip
  useEffect(() => {
    if (!showBook100Hist || userSelectedMdRef.current) return;
    if (activeBook100Round) return;
    const firstTracked =
      filteredBook100Rounds.find((r) => matchdayKeySet.has(r.roundId)) ??
      alignedBook100Rounds.find((r) => (r.mode || "low") === book100ViewMode && matchdayKeySet.has(r.roundId));
    if (!firstTracked || firstTracked.roundId === activeMatchdayKey) return;
    setSelectedMatchday(firstTracked.roundId);
    onSelectMatchday?.(firstTracked.roundId);
  }, [
    showBook100Hist,
    activeBook100Round,
    filteredBook100Rounds,
    alignedBook100Rounds,
    book100ViewMode,
    matchdayKeySet,
    activeMatchdayKey,
    onSelectMatchday,
  ]);

  const book100SummaryStats = useMemo(() => {
    const list = filteredBook100Rounds;
    let won = 0;
    let lost = 0;
    let booked = 0;
    let totalLegs = 0;
    let hitLegs = 0;
    for (const r of list) {
      if (r.status === "won") won += 1;
      else if (r.status === "lost") lost += 1;
      if (r.wasBooked) booked += 1;
      totalLegs += r.settledLegsCount;
      hitLegs += r.hitsCount;
    }
    return {
      roundsCount: list.length,
      won,
      lost,
      booked,
      totalLegs,
      hitLegs,
      legHitPct: totalLegs > 0 ? Math.round((hitLegs / totalLegs) * 1000) / 10 : 0,
    };
  }, [filteredBook100Rounds]);

  // --- LAST SEASON (previous completed/prior season matchdays + slips) ---
  const lastSeasonTargetsOrdered: BookOddsTarget[] = [100, 50, 20, 10, 5, 2, 1.5];

  const lastSeasonInfo = useMemo(() => {
    const currentSeasonId =
      (isRemoteCatalog && matchdayCatalog?.[0]?.seasonId) || "";

    const rawRounds = book100Rounds ?? [];
    let catalog = lastSeasonMatchdays ?? [];
    let seasonId = catalog[0]?.seasonId || "";
    let isKoCycle = false;

    if (isRemoteCatalog) {
      if (catalog.length === 0 && currentSeasonId && rawRounds.length > 0) {
        const prevMap = new Map<string, { maxTs: number; rounds: Map<string, VirtualResultsMatchdaySummary> }>();
        for (const r of rawRounds) {
          const sId = String(r.roundId || "").split(":")[0] || "";
          if (!sId || sId === currentSeasonId || !r.roundId.includes(":")) continue;
          const ts = Date.parse(r.startTimeIso) || 0;
          let bucket = prevMap.get(sId);
          if (!bucket) {
            bucket = { maxTs: ts, rounds: new Map() };
            prevMap.set(sId, bucket);
          }
          if (ts > bucket.maxTs) bucket.maxTs = ts;
          if (!bucket.rounds.has(r.roundId)) {
            const rName = r.roundName || r.roundId.split(":")[1] || "";
            bucket.rounds.set(r.roundId, {
              key: r.roundId,
              seasonId: sId,
              roundName: rName,
              label: `MD ${rName}`,
              count: r.totalLegsCount,
              startTimeIso: r.startTimeIso,
            });
          }
        }
        const newestPrev = [...prevMap.entries()].sort((a, b) => b[1].maxTs - a[1].maxTs)[0];
        if (newestPrev) {
          seasonId = newestPrev[0];
          catalog = [...newestPrev[1].rounds.values()].sort((a, b) => {
            const na = parseInt(a.roundName, 10);
            const nb = parseInt(b.roundName, 10);
            if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
            return (Date.parse(a.startTimeIso) || 0) - (Date.parse(b.startTimeIso) || 0);
          });
        }
      }
    } else {
      // Bangbet (continuous KO waves): previous 34 waves right before the active 34 waves
      isKoCycle = true;
      const currentKeys = new Set(matchdayOptions.map((o) => o.key));
      const waveMap = new Map<string, { ts: number; summary: VirtualResultsMatchdaySummary }>();
      for (const m of matches) {
        const key = m.matchdayKey || m.roundLabel || "";
        if (!key || currentKeys.has(key)) continue;
        const koMs = key.startsWith("ko_") ? Number(key.slice(3)) : NaN;
        const ts =
          (m.timestampIso && Number.isFinite(Date.parse(m.timestampIso))
            ? Date.parse(m.timestampIso)
            : 0) || (Number.isFinite(koMs) ? koMs : 0);
        const existing = waveMap.get(key);
        if (existing) {
          existing.summary.count += 1;
          if (ts > existing.ts) existing.ts = ts;
        } else {
          const iso =
            Number.isFinite(koMs) && koMs > 0
              ? new Date(koMs).toISOString()
              : m.timestampIso || "";
          waveMap.set(key, {
            ts,
            summary: {
              key,
              seasonId: "",
              roundName: iso ? formatShortTimeSec(iso) : key,
              label: iso ? `KO ${formatShortTimeSec(iso)}` : m.roundLabel || key,
              count: 1,
              startTimeIso: iso,
            },
          });
        }
      }
      for (const r of rawRounds) {
        if (!r.roundId || currentKeys.has(r.roundId) || waveMap.has(r.roundId)) continue;
        const ts = Date.parse(r.startTimeIso) || 0;
        waveMap.set(r.roundId, {
          ts,
          summary: {
            key: r.roundId,
            seasonId: "",
            roundName: r.roundName || (r.startTimeIso ? formatShortTimeSec(r.startTimeIso) : r.roundId),
            label: r.startTimeIso ? `KO ${formatShortTimeSec(r.startTimeIso)}` : r.roundName || r.roundId,
            count: r.totalLegsCount,
            startTimeIso: r.startTimeIso || "",
          },
        });
      }
      catalog = [...waveMap.values()]
        .sort((a, b) => b.ts - a.ts)
        .slice(0, 34)
        .map((e) => e.summary);
    }

    const keySet = new Set(catalog.map((d) => d.key));
    const seasonRounds =
      keySet.size > 0
        ? rawRounds.filter((r) => keySet.has(r.roundId))
        : seasonId
          ? rawRounds.filter((r) => String(r.roundId || "").startsWith(`${seasonId}:`))
          : [];

    const statsByTarget: Record<
      BookOddsTarget,
      { count: number; won: number; lost: number; totalLegs: number; hitLegs: number }
    > = {
      100: { count: 0, won: 0, lost: 0, totalLegs: 0, hitLegs: 0 },
      50: { count: 0, won: 0, lost: 0, totalLegs: 0, hitLegs: 0 },
      20: { count: 0, won: 0, lost: 0, totalLegs: 0, hitLegs: 0 },
      10: { count: 0, won: 0, lost: 0, totalLegs: 0, hitLegs: 0 },
      5: { count: 0, won: 0, lost: 0, totalLegs: 0, hitLegs: 0 },
      2: { count: 0, won: 0, lost: 0, totalLegs: 0, hitLegs: 0 },
      1.5: { count: 0, won: 0, lost: 0, totalLegs: 0, hitLegs: 0 },
    };

    for (const r of seasonRounds) {
      if ((r.mode || "low") !== lastSeasonMode) continue;
      const t = resolveRoundTarget(r);
      const b = statsByTarget[t];
      b.count += 1;
      if (r.status === "won") b.won += 1;
      else if (r.status === "lost") b.lost += 1;
      b.totalLegs += r.settledLegsCount;
      b.hitLegs += r.hitsCount;
    }

    const activeRoundsByMd = new Map<string, Book100RoundHistoryItem>();
    for (const r of seasonRounds) {
      if ((r.mode || "low") !== lastSeasonMode) continue;
      if (resolveRoundTarget(r) !== lastSeasonTarget) continue;
      activeRoundsByMd.set(r.roundId, r);
    }

    return {
      seasonId,
      isKoCycle,
      catalog,
      seasonRounds,
      statsByTarget,
      activeRoundsByMd,
    };
  }, [isRemoteCatalog, matchdayCatalog, lastSeasonMatchdays, book100Rounds, lastSeasonMode, lastSeasonTarget, matchdayOptions, matches]);

  const hasLastSeason = lastSeasonInfo.catalog.length > 0;
  const activeLastSeasonStats = lastSeasonInfo.statsByTarget[lastSeasonTarget];
  const activeLastSeasonSlip = lastSeasonSelectedMd
    ? lastSeasonInfo.activeRoundsByMd.get(lastSeasonSelectedMd) ?? null
    : null;
  const activeLastSeasonDiag = useMemo(
    () => (activeLastSeasonSlip ? diagnoseSlip(activeLastSeasonSlip) : null),
    [activeLastSeasonSlip],
  );
  const activeBook100Diag = useMemo(
    () => (activeBook100Round ? diagnoseSlip(activeBook100Round) : null),
    [activeBook100Round],
  );

  const auditProvider: "pawa" | "bang" = bangCalibrated ? "bang" : "pawa";

  useEffect(() => {
    if (!auditOpen) return;
    let cancelled = false;
    setAuditLoading(true);
    setAuditError(null);
    fetch(`/api/book-engine/audit?provider=${auditProvider}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as BookEngineAuditReport;
      })
      .then((json) => {
        if (!cancelled) setAuditData(json);
      })
      .catch((err) => {
        if (!cancelled) setAuditError(err instanceof Error ? err.message : "Failed to load audit.");
      })
      .finally(() => {
        if (!cancelled) setAuditLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [auditOpen, auditProvider]);

  const bangSelectorOpts = useMemo<MarketSelectorOptions<ResultsHistoryItem> | undefined>(
    () =>
      bangCalibrated
        ? {
            bangProfile: true,
            getContext: (m) => ({
              leagueName: m.leagueName || m.regionName,
              odds1X2: m.preOdds1X2 ?? null,
              dc12: m.preOddsDc?.dc12 ?? null,
              over15: m.preOddsO15?.over ?? null,
              over25: m.preOddsO25?.over ?? null,
              over35: m.preOddsO35?.over ?? null,
              bttsYes: m.preOddsBtts?.yes ?? null,
            }),
          }
        : undefined,
    [bangCalibrated],
  );

  const bestCounts = useMemo(
    () => ({
      best: selectBestMarketPicks(scopedMatches, (m) => m.id, (m) => m.poissonModel, "best", undefined, bangSelectorOpts).length,
      top1: selectBestMarketPicks(scopedMatches, (m) => m.id, (m) => m.poissonModel, "top1", undefined, bangSelectorOpts).length,
      top2: selectBestMarketPicks(scopedMatches, (m) => m.id, (m) => m.poissonModel, "top2", undefined, bangSelectorOpts).length,
    }),
    [scopedMatches, bangSelectorOpts],
  );

  const odds100Count = useMemo(
    () =>
      selectBest100OddsPicks(
        scopedMatches,
        (m) => m.id,
        (m) => m.fullOddsBest100,
        (m) => m.poissonModel,
      ).length,
    [scopedMatches],
  );

  const tttCounts = useMemo<Record<TttSubTabId, number>>(
    () => ({
      odds100: odds100Count,
      mirrored: selectTttMethodPicks(scopedMatches, (m) => m.id, (m) => m.tttPicks, "mirrored", (m) => m.poissonModel).length,
      knn90: selectTttMethodPicks(scopedMatches, (m) => m.id, (m) => m.tttPicks, "knn90", (m) => m.poissonModel).length,
      fair: selectTttMethodPicks(scopedMatches, (m) => m.id, (m) => m.tttPicks, "fair", (m) => m.poissonModel).length,
      shape: selectTttMethodPicks(scopedMatches, (m) => m.id, (m) => m.tttPicks, "shape", (m) => m.poissonModel).length,
      context: selectTttMethodPicks(scopedMatches, (m) => m.id, (m) => m.tttPicks, "context", (m) => m.poissonModel).length,
      edge: selectTttMethodPicks(scopedMatches, (m) => m.id, (m) => m.tttPicks, "edge", (m) => m.poissonModel).length,
    }),
    [scopedMatches, odds100Count],
  );

  const tttTotalUnique = useMemo(() => {
    const ids = new Set<string>();
    for (const m of scopedMatches) {
      if (m.fullOddsBest100 || (m.tttPicks && Object.keys(m.tttPicks).length > 0)) ids.add(m.id);
    }
    return ids.size;
  }, [scopedMatches]);

  // Select Top 20 matches per market (or all non-CB matches for CAP, or deduplicated Top 2 × 12 for BEST, or TTT incl. 100% Odds)
  const ranked = useMemo(() => {
    if (selectedMarket === "ttt" && tttMethod === "odds100") {
      return selectBest100OddsPicks(
        scopedMatches,
        (m) => m.id,
        (m) => m.fullOddsBest100,
        (m) => m.poissonModel,
      ).map(({ item: m, pick, rank }) => {
        const sideMatch = pick.marketLabel.match(/\(([12])\)/);
        const result = evaluateMarketResult(
          m,
          pick.marketId,
          sideMatch ? (sideMatch[1] as "1" | "2") : undefined,
        );
        const ts = m.timestampIso ? Date.parse(m.timestampIso) || 0 : 0;
        const twinReason = [
          `${pick.twinCount}/${pick.twinCount} (100%) prior full-odds twins (avg ${pick.avgGoals.toFixed(2)}g)`,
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
          reason: twinReason,
          result,
          ts,
        };
      });
    }

    if (selectedMarket === "ttt") {
      return selectTttMethodPicks(
        scopedMatches,
        (m) => m.id,
        (m) => m.tttPicks,
        tttMethod as TttMethodId,
        (m) => m.poissonModel,
      ).map(({ item: m, pick, rank }) => {
        const sideMatch = pick.marketLabel.match(/\(([12])\)/);
        const result = evaluateMarketResult(
          m,
          pick.marketId,
          sideMatch ? (sideMatch[1] as "1" | "2") : undefined,
        );
        const ts = m.timestampIso ? Date.parse(m.timestampIso) || 0 : 0;
        const hits = pick.hitCount ?? pick.twinCount;
        const confluenceStr = pick.confluenceCount && pick.confluenceCount > 1 ? ` · Confluence ${pick.confluenceCount}/6 Methods` : "";
        const badgeExtra =
          (tttMethod === "edge" && typeof pick.edgePct === "number"
            ? `+${pick.edgePct.toFixed(0)}% edge`
            : `${hits}/${pick.twinCount}`) + (pick.confluenceCount && pick.confluenceCount > 1 ? ` (Conf ${pick.confluenceCount}/6)` : "");
        const tttReason = [
          `${hits}/${pick.twinCount} (${pick.hitRatePct.toFixed(0)}%) prior ${activeTttTab.label}${confluenceStr}`,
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
          reason: tttReason,
          result,
          ts,
        };
      });
    }

    if (selectedMarket === "best") {
      return selectBestMarketPicks(
        scopedMatches,
        (m) => m.id,
        (m) => m.poissonModel,
        bestFilter,
        undefined,
        bangSelectorOpts,
      ).map(({ item: m, marketId, rank }) => {
        const result = evaluateMarketResult(m, marketId);
        const ts = m.timestampIso ? Date.parse(m.timestampIso) || 0 : 0;
        const prob = getMarketWinProbPct(m.poissonModel, marketId) ?? 50;
        const mLabel = MARKET_LABEL_MAP[marketId] || marketId.toUpperCase();
        const reason = "";
        return {
          match: m,
          sourceMarket: marketId,
          marketLabel: mLabel,
          badgeText: `${mLabel} · ${prob.toFixed(0)}% prob`,
          rank,
          rowPattern: patternById.get(marketId) ?? null,
          probPct: prob,
          reason,
          result,
          ts,
        };
      });
    }

    return selectMarketMatches(
      scopedMatches,
      (m) => m.id,
      (m) => m.poissonModel,
      selectedMarket,
      24,
      bangSelectorOpts,
    ).map((m, idx) => {
      const rank = ((idx % 2) + 1) as 1 | 2;
      const result = evaluateMarketResult(m, selectedMarket);
      const ts = m.timestampIso ? Date.parse(m.timestampIso) || 0 : 0;
      const prob = getMarketWinProbPct(m.poissonModel, selectedMarket) ?? 50;
      const mLabel = MARKET_LABEL_MAP[selectedMarket] || activeTab.label;
      const reason = "";
      return {
        match: m,
        sourceMarket: selectedMarket,
        marketLabel: mLabel,
        badgeText: `${mLabel} · ${prob.toFixed(0)}% prob`,
        rank,
        rowPattern: patternById.get(selectedMarket) ?? null,
        probPct: prob,
        reason,
        result,
        ts,
      };
    });
  }, [scopedMatches, selectedMarket, bestFilter, bangSelectorOpts, tttMethod, activeTttTab.label, activeTab.label, patternById]);

  const stats = useMemo(() => {
    const total = ranked.length;
    if (total === 0) {
      return {
        total: 0,
        hits: 0,
        misses: 0,
        hitPct: 0,
        missPct: 0,
        top12Hits: 0,
        top12Total: 0,
        top12Pct: 0,
        avgGoals: 0,
        flipPct: 0,
      };
    }
    let hits = 0;
    let goals = 0;
    let flips = 0;
    for (const r of ranked) {
      if (r.result.hit) hits += 1;
      goals += r.match.ftHome + r.match.ftAway;
      if (r.match.isComeback || r.match.htFtCode === "1/2" || r.match.htFtCode === "2/1") {
        flips += 1;
      }
    }
    const top12 = ranked.slice(0, Math.min(20, total));
    const top12Hits = top12.filter((r) => r.result.hit).length;
    const misses = total - hits;
    return {
      total,
      hits,
      misses,
      hitPct: (hits / total) * 100,
      missPct: (misses / total) * 100,
      top12Hits,
      top12Total: top12.length,
      top12Pct: top12.length > 0 ? (top12Hits / top12.length) * 100 : 0,
      avgGoals: goals / total,
      flipPct: (flips / total) * 100,
    };
  }, [ranked]);

  const visible = useMemo(() => {
    if (filterMode === "hit") return ranked.filter((r) => r.result.hit);
    if (filterMode === "miss") return ranked.filter((r) => !r.result.hit);
    return ranked;
  }, [ranked, filterMode]);

  const activeMdOption = useMemo(
    () => matchdayOptions.find((o) => o.key === activeMatchdayKey) ?? null,
    [matchdayOptions, activeMatchdayKey],
  );

  const selectedMdLabel = activeMdOption?.label ?? "latest matchday";

  const [open, setOpen] = useState(false);

  return (
    <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 sm:p-5">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          if (next && hideSecondaryButtons && hasBook100Hist) {
            setShowBook100Hist(false);
            setBookHistCollapseOpen(false);
            setLastSeasonOpen(false);
            setAuditOpen(false);
            setMatchdayOpen(false);
            setMarketsOpen(false);
          }
          setOpen(next);
        }}
        className="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
        aria-expanded={open}
      >
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-bold text-[#EAECEF]">
            <History className="size-4 shrink-0 text-[#F0B90B]" />
            <span>{title}</span>
          </h2>
        </div>
        <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-[#2B3139] bg-[#0B0E11] text-[#848E9C]">
          {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </span>
      </button>

      {open ? (
        <>
          {/* Collapsible Market selector + collapsible Matchday selector + All/Hit/Miss filter */}
          <div className="mt-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {!hideSecondaryButtons ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMarketsOpen((v) => !v);
                        setMatchdayOpen(false);
                      }}
                      aria-expanded={marketsOpen}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 py-1 text-xs font-bold text-[#EAECEF] transition-colors hover:border-[#F0B90B]/50"
                    >
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#848E9C]">
                        Market
                      </span>
                      <span className="text-[#F0B90B]">
                        {selectedMarket === "ttt" ? `TTT · ${activeTttTab.label}` : activeTab.label}
                      </span>
                      <span className="text-[10px] font-normal text-[#848E9C]">
                        ({ranked.length})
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
                        setShowExtraHist(false);
                        setShowBook100Hist(false);
                        setSelectedMarket("ttt");
                        setMarketsOpen(false);
                        setMatchdayOpen(false);
                      }}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors ${
                        !showRngBrain && !showExtraHist && !showBook100Hist && selectedMarket === "ttt"
                          ? "border-[#38BDF8] bg-[#38BDF8] text-[#0B0E11]"
                          : "border-[#2B3139] bg-[#0B0E11] text-[#38BDF8] hover:border-[#38BDF8]/60"
                      }`}
                    >
                      <span>TTT</span>
                      <span className="font-mono text-[10px] opacity-80">({tttTotalUnique})</span>
                    </button>
                  </>
                ) : null}

                {hasBook100Hist ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowRngBrain(false);
                      setShowExtraHist(false);
                      setLastSeasonOpen(false);
                      if (hideSecondaryButtons || showBook100Hist) {
                        setBookHistCollapseOpen((v) => !v);
                      } else {
                        setShowBook100Hist(true);
                      }
                      setMarketsOpen(false);
                      setMatchdayOpen(false);
                    }}
                    aria-expanded={bookHistCollapseOpen}
                    title="Open Book multipliers (1.50–100) and Low/Big Odd switcher"
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors ${
                      bookHistCollapseOpen || showBook100Hist
                        ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                        : "border-[#0ECB81]/50 bg-[#0ECB81]/10 text-[#0ECB81] hover:bg-[#0ECB81]/20"
                    }`}
                  >
                    <Ticket className="size-3.5" />
                    <span>Book {formatBookTargetLabel(bookTargetView)}</span>
                    <span className="font-mono text-[10px] opacity-80">
                      ({filteredBook100Rounds.length})
                    </span>
                    {bookHistCollapseOpen ? (
                      <ChevronUp className="size-3.5" />
                    ) : (
                      <ChevronDown className="size-3.5" />
                    )}
                  </button>
                ) : null}

                {hasLastSeason ? (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !lastSeasonOpen;
                      setLastSeasonOpen(next);
                      if (next) {
                        setBookHistCollapseOpen(false);
                        setMatchdayOpen(false);
                        setMarketsOpen(false);
                      }
                    }}
                    aria-expanded={lastSeasonOpen}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors ${
                      lastSeasonOpen
                        ? "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
                        : "border-[#F0B90B]/45 bg-[#0B0E11] text-[#F0B90B] hover:border-[#F0B90B]/80 hover:bg-[#F0B90B]/10"
                    }`}
                  >
                    <History className="size-3.5" />
                    <span>Last Season</span>
                    <span className="font-mono text-[10px] opacity-80">
                      ({lastSeasonInfo.catalog.length})
                    </span>
                    {lastSeasonOpen ? (
                      <ChevronUp className="size-3.5" />
                    ) : (
                      <ChevronDown className="size-3.5" />
                    )}
                  </button>
                ) : null}

                {hasBook100Hist ? (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !auditOpen;
                      setAuditOpen(next);
                      if (next) {
                        setBookHistCollapseOpen(false);
                        setLastSeasonOpen(false);
                        setMatchdayOpen(false);
                        setMarketsOpen(false);
                      }
                    }}
                    aria-expanded={auditOpen}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors ${
                      auditOpen
                        ? "border-[#38BDF8] bg-[#38BDF8] text-[#0B0E11]"
                        : "border-[#38BDF8]/45 bg-[#0B0E11] text-[#38BDF8] hover:border-[#38BDF8]/80 hover:bg-[#38BDF8]/10"
                    }`}
                  >
                    <Activity className="size-3.5" />
                    <span>Engine Audit</span>
                    {auditOpen ? (
                      <ChevronUp className="size-3.5" />
                    ) : (
                      <ChevronDown className="size-3.5" />
                    )}
                  </button>
                ) : null}

                {!hideSecondaryButtons && rngBrain ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowExtraHist(false);
                      setShowBook100Hist(false);
                      setShowRngBrain((v) => !v);
                      setMarketsOpen(false);
                      setMatchdayOpen(false);
                    }}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors ${
                      showRngBrain
                        ? "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
                        : "border-[#2B3139] bg-[#0B0E11] text-[#F0B90B] hover:border-[#F0B90B]/60"
                    }`}
                  >
                    <Dices className="size-3.5" />
                    <span>RNG Brain</span>
                  </button>
                ) : null}

                {!hideSecondaryButtons && enableExtraMarkets ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowRngBrain(false);
                      setShowBook100Hist(false);
                      setShowExtraHist((v) => !v);
                      setMarketsOpen(false);
                      setMatchdayOpen(false);
                    }}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors ${
                      showExtraHist
                        ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                        : "border-[#0ECB81]/45 bg-[#0B0E11] text-[#0ECB81] hover:border-[#0ECB81]"
                    }`}
                  >
                    <span>More Markets</span>
                  </button>
                ) : null}

                {matchdayOptions.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMatchdayOpen((v) => !v);
                      setMarketsOpen(false);
                    }}
                    aria-expanded={matchdayOpen}
                    className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B]/50"
                  >
                    <span className="shrink-0 text-[10px] uppercase tracking-wider text-[#848E9C]">
                      {activeMdOption?.isKo ? "KO" : "MD"}
                    </span>
                    <span className="truncate tabular-nums text-[#F0B90B]">
                      {activeMdOption
                        ? activeMdOption.isKo
                          ? `${activeMdOption.label.replace(/^KO\s+/i, "")}${
                              activeMdOption.leagueHint
                                ? ` · ${activeMdOption.leagueHint}`
                                : ""
                            }`
                          : `${activeMdOption.label.replace(/^(MD|Rd)\s+/i, "")}${
                              activeMdOption.startTimeIso
                                ? ` · ${formatShortTime(activeMdOption.startTimeIso)}`
                                : ""
                            }`
                        : "—"}
                    </span>
                    <span className="shrink-0 text-[10px] font-normal text-[#848E9C]">
                      ({matchdayOptions.length} {activeMdOption?.isKo ? "KOs" : "MDs"})
                    </span>
                    {matchdayOptions.length > 1 ? (
                      matchdayOpen ? (
                        <ChevronUp className="size-3.5 text-[#848E9C]" />
                      ) : (
                        <ChevronDown className="size-3.5 text-[#848E9C]" />
                      )
                    ) : null}
                  </button>
                ) : null}

                {selectedMarket === "best" ? (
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
                          className={`cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-semibold tabular-nums transition-colors ${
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


              </div>

              {!showRngBrain && !showExtraHist && !showBook100Hist && !(hideSecondaryButtons && hasBook100Hist) && stats.total > 0 ? (
                <div className="flex items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-0.5">
                  {(
                    [
                      { id: "all", label: `All (${stats.total})` },
                      { id: "hit", label: `Hit (${stats.hits})` },
                      { id: "miss", label: `Miss (${stats.misses})` },
                    ] as const
                  ).map((opt) => {
                    const active = filterMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setFilterMode(opt.id);
                        }}
                        className={`cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-semibold tabular-nums transition-colors ${
                          active
                            ? opt.id === "hit"
                              ? "bg-[#0ECB81]/20 text-[#0ECB81]"
                              : opt.id === "miss"
                                ? "bg-[#F6465D]/20 text-[#F6465D]"
                                : "bg-[#2B3139] text-[#F0B90B]"
                            : "text-[#848E9C] hover:text-[#EAECEF]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {!showRngBrain && !showExtraHist && !showBook100Hist && selectedMarket === "ttt" ? (
              <div className="space-y-1.5 rounded-lg border border-[#38BDF8]/30 bg-[#0B0E11] p-2">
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
                        className={`cursor-pointer rounded-md border px-2.5 py-1 text-[10.5px] font-bold tabular-nums transition-colors ${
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
                        <span className="ml-1 font-mono text-[9.5px] opacity-80">({cnt})</span>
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
              <div className="flex flex-wrap gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2">
                {MARKET_TABS.filter((tab) => tab.id !== "ttt").map((tab) => {
                  const active = selectedMarket === tab.id;
                  const countForTab =
                    tab.id === "best"
                      ? bestCounts[bestFilter]
                      : selectMarketMatches(
                          scopedMatches,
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
                        setShowExtraHist(false);
                        setShowBook100Hist(false);
                        setSelectedMarket(tab.id);
                        setMarketsOpen(false);
                      }}
                      className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                        active
                          ? tab.id === "ttt"
                            ? "border-[#38BDF8] bg-[#38BDF8] text-[#0B0E11]"
                            : "border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]"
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
            ) : null}

            {matchdayOpen && matchdayOptions.length > 1 ? (
              <div className="max-h-64 overflow-y-auto rounded-lg border border-[#2B3139] bg-[#0B0E11] p-2">
                <div
                  className={`grid gap-1.5 ${
                    matchdayOptions.some((o) => o.isKo)
                      ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
                      : "grid-cols-3 sm:grid-cols-5"
                  }`}
                >
                  {matchdayOptions.map((md) => {
                    const active = activeMatchdayKey === md.key;
                    const mdTime = formatShortTime(md.startTimeIso);
                    const b100 = hasBook100Hist ? book100ByRoundId.get(md.key) : undefined;
                    return (
                      <button
                        key={md.key}
                        type="button"
                        onClick={() => {
                          userSelectedMdRef.current = true;
                          setSelectedMatchday(md.key);
                          setMatchdayOpen(false);
                          if (hideSecondaryButtons && hasBook100Hist) {
                            setShowBook100Hist(true);
                          }
                          onSelectMatchday?.(md.key);
                        }}
                        className={`flex cursor-pointer flex-col items-center justify-center rounded-md border px-2 py-1.5 font-mono transition-colors ${
                          active
                            ? "border-[#F0B90B]/70 bg-[#F0B90B]/15 text-[#F0B90B]"
                            : b100
                              ? "border-[#0ECB81]/40 bg-[#161A1E] text-[#EAECEF] hover:border-[#0ECB81]/70"
                              : "border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#F0B90B]/40"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-1 text-[11px] font-bold tabular-nums">
                          <span>{md.label}</span>
                          {md.isKo ? (
                            <span className="text-[9.5px] font-normal text-[#848E9C]">
                              {md.count}m
                            </span>
                          ) : null}
                        </div>
                        {md.isKo ? (
                          <div className="mt-0.5 flex w-full items-center justify-between gap-1 text-[9.5px]">
                            <span className="truncate text-left font-sans text-[#848E9C]">
                              {md.leagueHint || `${md.count}m`}
                            </span>
                            {b100 ? (
                              <span
                                className={`shrink-0 font-mono font-bold ${
                                  b100.status === "won"
                                    ? "text-[#0ECB81]"
                                    : b100.status === "lost"
                                      ? "text-[#F6465D]"
                                      : "text-[#F0B90B]"
                                }`}
                              >
                                {b100.status === "won"
                                  ? `${formatBookTargetLabel(bookTargetView)}x WIN`
                                  : b100.status === "lost"
                                    ? `${b100.hitsCount}/${b100.totalLegsCount}`
                                    : `${b100.totalLegsCount}L`}
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <div className="mt-0.5 flex w-full items-center justify-between gap-1 text-[9.5px] tabular-nums">
                            <span className="text-[#848E9C]">
                              {mdTime || `${md.count}g`}
                            </span>
                            {b100 ? (
                              <span
                                className={`shrink-0 font-mono font-bold ${
                                  b100.status === "won"
                                    ? "text-[#0ECB81]"
                                    : b100.status === "lost"
                                      ? "text-[#F6465D]"
                                      : "text-[#F0B90B]"
                                }`}
                              >
                                {b100.status === "won"
                                  ? `${formatBookTargetLabel(bookTargetView)}x WIN`
                                  : b100.status === "lost"
                                    ? `${b100.hitsCount}/${b100.totalLegsCount}`
                                    : `${b100.totalLegsCount}L`}
                              </span>
                            ) : null}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

      {hasBook100Hist && bookHistCollapseOpen ? (
        <div className="mt-2.5 space-y-2.5 rounded-xl border border-[#0ECB81]/40 bg-[#0B0E11] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B3139]/80 pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <Ticket className="size-3.5 text-[#0ECB81]" />
              <span className="text-xs font-bold text-[#EAECEF]">
                Book {formatBookTargetLabel(bookTargetView)} Multipliers
              </span>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                  book100ViewMode === "big"
                    ? "bg-[#F0B90B]/15 text-[#F0B90B]"
                    : "bg-[#0ECB81]/15 text-[#0ECB81]"
                }`}
              >
                {book100ViewMode === "big" ? "Big Odd" : "Low Odd"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-[#2B3139] bg-[#161A1E] p-0.5">
                <button
                  type="button"
                  onClick={() => setBook100ViewMode("low")}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    book100ViewMode === "low"
                      ? "bg-[#0ECB81] text-[#0B0E11] shadow-xs"
                      : "text-[#848E9C] hover:text-[#EAECEF]"
                  }`}
                >
                  Low Odd
                </button>
                <button
                  type="button"
                  onClick={() => setBook100ViewMode("big")}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    book100ViewMode === "big"
                      ? "bg-[#F0B90B] text-[#0B0E11] shadow-xs"
                      : "text-[#848E9C] hover:text-[#EAECEF]"
                  }`}
                >
                  Big Odd
                </button>
              </div>
              <button
                type="button"
                onClick={() => setBookHistCollapseOpen(false)}
                className="cursor-pointer text-[11px] text-[#848E9C] hover:text-[#EAECEF]"
              >
                Close
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7">
            {BOOK_ODDS_TARGETS.map((tgt) => {
              const st = bookStatsByTarget[tgt];
              const active = showBook100Hist && bookTargetView === tgt;
              const settled = st.won + st.lost;
              const winPct = settled > 0 ? ((st.won / settled) * 100).toFixed(1) : "0.0";
              return (
                <button
                  key={tgt}
                  type="button"
                  onClick={() => {
                    setBookTargetView(tgt);
                    setShowRngBrain(false);
                    setShowExtraHist(false);
                    setShowBook100Hist(true);
                    setBookHistCollapseOpen(false);
                  }}
                  className={`flex cursor-pointer flex-col items-start rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                    active
                      ? "border-[#0ECB81] bg-[#0ECB81]/15 text-[#EAECEF]"
                      : "border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:border-[#0ECB81]/60 hover:text-[#EAECEF]"
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="text-xs font-bold text-[#0ECB81]">Book {formatBookTargetLabel(tgt)}</span>
                    <span className="font-mono text-[10px] font-bold text-[#F0B90B]">
                      {st.won}/{settled}
                    </span>
                  </div>
                  <span className="mt-0.5 font-mono text-[10px] text-[#848E9C]">
                    {winPct}% · {st.count > settled ? `${settled}s/${st.count}r` : `${st.count}r`}
                    {st.booked > 0 ? ` · ${st.booked}b` : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {hasLastSeason && lastSeasonOpen ? (
        <div className="mt-2.5 space-y-3 rounded-xl border border-[#F0B90B]/40 bg-[#0B0E11] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B3139]/80 pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <History className="size-3.5 text-[#F0B90B]" />
              <span className="text-xs font-bold text-[#EAECEF]">
                Last Season {lastSeasonInfo.seasonId ? `· S${lastSeasonInfo.seasonId}` : ""}
              </span>
              <span className="font-mono text-[10px] text-[#848E9C]">
                ({lastSeasonInfo.catalog.length} {lastSeasonInfo.isKoCycle ? "rounds" : "matchdays"})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-[#2B3139] bg-[#161A1E] p-0.5">
                <button
                  type="button"
                  onClick={() => setLastSeasonMode("low")}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    lastSeasonMode === "low"
                      ? "bg-[#0ECB81] text-[#0B0E11] shadow-xs"
                      : "text-[#848E9C] hover:text-[#EAECEF]"
                  }`}
                >
                  Small Odd
                </button>
                <button
                  type="button"
                  onClick={() => setLastSeasonMode("big")}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    lastSeasonMode === "big"
                      ? "bg-[#F0B90B] text-[#0B0E11] shadow-xs"
                      : "text-[#848E9C] hover:text-[#EAECEF]"
                  }`}
                >
                  Big Odd
                </button>
              </div>
              <button
                type="button"
                onClick={() => setLastSeasonOpen(false)}
                className="cursor-pointer text-[11px] text-[#848E9C] hover:text-[#EAECEF]"
              >
                Close
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7">
            {lastSeasonTargetsOrdered.map((tgt) => {
              const st = lastSeasonInfo.statsByTarget[tgt];
              const settled = st.won + st.lost;
              const winPct = settled > 0 ? ((st.won / settled) * 100).toFixed(1) : "0.0";
              const active = lastSeasonTarget === tgt;
              return (
                <button
                  key={tgt}
                  type="button"
                  onClick={() => {
                    setLastSeasonTarget(tgt);
                    setLastSeasonSelectedMd("");
                  }}
                  className={`flex cursor-pointer flex-col items-start rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                    active
                      ? "border-[#F0B90B] bg-[#F0B90B]/15 text-[#EAECEF]"
                      : "border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:border-[#F0B90B]/60 hover:text-[#EAECEF]"
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="text-xs font-bold text-[#F0B90B]">
                      {formatBookTargetLabel(tgt)}
                    </span>
                    <span className="font-mono text-[10px] font-bold text-[#0ECB81]">
                      {st.won}/{settled}
                    </span>
                  </div>
                  <span className="mt-0.5 font-mono text-[10px] text-[#848E9C]">
                    {winPct}% · {st.count}r
                  </span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">
                {formatBookTargetLabel(lastSeasonTarget)} Slips Won
              </div>
              <div className="font-mono text-sm font-bold text-[#0ECB81]">
                {activeLastSeasonStats.won}{" "}
                <span className="text-[11px] font-normal text-[#848E9C]">
                  / {activeLastSeasonStats.won + activeLastSeasonStats.lost}
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">Win Rate</div>
              <div className="font-mono text-sm font-bold text-[#F0B90B]">
                {activeLastSeasonStats.won + activeLastSeasonStats.lost > 0
                  ? `${((activeLastSeasonStats.won / (activeLastSeasonStats.won + activeLastSeasonStats.lost)) * 100).toFixed(1)}%`
                  : "0.0%"}
              </div>
            </div>
            <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">Leg Hit Rate</div>
              <div className="font-mono text-sm font-bold text-[#EAECEF]">
                {activeLastSeasonStats.totalLegs > 0
                  ? `${((activeLastSeasonStats.hitLegs / activeLastSeasonStats.totalLegs) * 100).toFixed(1)}%`
                  : "0.0%"}{" "}
                <span className="text-[10.5px] font-normal text-[#848E9C]">
                  ({activeLastSeasonStats.hitLegs}/{activeLastSeasonStats.totalLegs})
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">
                {lastSeasonInfo.isKoCycle ? "Rounds" : "Matchdays"}
              </div>
              <div className="font-mono text-sm font-bold text-[#38BDF8]">
                {lastSeasonInfo.catalog.length}
              </div>
            </div>
          </div>

          <div className="grid max-h-60 grid-cols-3 gap-1.5 overflow-y-auto sm:grid-cols-5 lg:grid-cols-7">
            {lastSeasonInfo.catalog.map((md) => {
              const slip = lastSeasonInfo.activeRoundsByMd.get(md.key);
              const active = lastSeasonSelectedMd === md.key;
              return (
                <button
                  key={md.key}
                  type="button"
                  onClick={() =>
                    setLastSeasonSelectedMd((prev) => (prev === md.key ? "" : md.key))
                  }
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-md border px-2 py-1.5 font-mono transition-colors ${
                    active
                      ? "border-[#F0B90B] bg-[#F0B90B]/20 text-[#F0B90B]"
                      : slip?.status === "won"
                        ? "border-[#0ECB81]/50 bg-[#0ECB81]/10 text-[#0ECB81] hover:bg-[#0ECB81]/20"
                        : slip?.status === "lost"
                          ? "border-[#F6465D]/40 bg-[#F6465D]/10 text-[#F6465D] hover:bg-[#F6465D]/20"
                          : "border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:border-[#F0B90B]/50"
                  }`}
                >
                  <span className="text-[11px] font-bold tabular-nums">{md.label}</span>
                  <span className="text-[9.5px] opacity-90">
                    {slip
                      ? slip.status === "won"
                        ? `WIN @${slip.totalOdds.toFixed(1)}`
                        : slip.status === "lost"
                          ? `${slip.hitsCount}/${slip.totalLegsCount}`
                          : "WAIT"
                      : `${md.count}m`}
                  </span>
                </button>
              );
            })}
          </div>

          {activeLastSeasonSlip ? (
            <div className="space-y-2 rounded-lg border border-[#2B3139] bg-[#161A1E] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B3139]/80 pb-1.5 font-mono text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-[#EAECEF]">
                    {lastSeasonInfo.isKoCycle
                      ? `KO ${activeLastSeasonSlip.roundName}`
                      : `MD ${activeLastSeasonSlip.roundName}`}
                  </span>
                  <span className="font-bold text-[#F0B90B]">
                    @{activeLastSeasonSlip.totalOdds.toFixed(2)}
                  </span>
                  <span className="text-[10.5px] text-[#848E9C]">
                    {activeLastSeasonSlip.mode === "big" ? "Big Odd" : "Small Odd"}
                  </span>
                </div>
                <span
                  className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${
                    activeLastSeasonSlip.status === "won"
                      ? "border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]"
                      : activeLastSeasonSlip.status === "lost"
                        ? "border-[#F6465D]/50 bg-[#F6465D]/15 text-[#F6465D]"
                        : "border-[#2B3139] text-[#848E9C]"
                  }`}
                >
                  {activeLastSeasonSlip.status === "won"
                    ? "WON"
                    : activeLastSeasonSlip.status === "lost"
                      ? `LOST (${activeLastSeasonSlip.hitsCount}/${activeLastSeasonSlip.totalLegsCount})`
                      : "PENDING"}
                </span>
              </div>
              {activeLastSeasonDiag ? (
                <div className="rounded-md border border-[#F6465D]/40 bg-[#F6465D]/10 px-2.5 py-1.5 text-[11px] font-medium text-[#FCA5A5]">
                  {activeLastSeasonDiag.headline}
                </div>
              ) : null}
              <div className="grid gap-1.5 sm:grid-cols-2">
                {activeLastSeasonSlip.legs.map((leg, idx) => {
                  const legDiag = leg.status === "miss" ? diagnoseLostLeg(leg) : null;
                  return (
                    <div
                      key={`${leg.matchId}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded border border-[#2B3139] bg-[#0B0E11] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="truncate">
                          <span className="font-semibold text-[#EAECEF]">{leg.label}</span>
                          <span className="ml-1.5 text-[#848E9C]">{leg.fixture}</span>
                          {leg.ftHome !== undefined && leg.ftAway !== undefined ? (
                            <span className="ml-1.5 font-mono text-[10px] text-[#F0B90B]">
                              ({leg.ftHome}-{leg.ftAway})
                            </span>
                          ) : null}
                        </div>
                        {legDiag ? (
                          <div className="truncate text-[10px] text-[#FCA5A5]/90">
                            {legDiag.reason}
                            {legDiag.saferAlternative ? ` · Try ${legDiag.saferAlternative}` : ""}
                          </div>
                        ) : null}
                      </div>
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                          leg.status === "hit"
                            ? "border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#0ECB81]"
                            : leg.status === "miss"
                              ? "border-[#F6465D]/40 bg-[#F6465D]/10 text-[#F6465D]"
                              : "border-[#2B3139] text-[#848E9C]"
                        }`}
                      >
                        {leg.status === "hit" ? "HIT" : leg.status === "miss" ? "MISS" : "WAIT"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {hasBook100Hist && auditOpen ? (
        <div className="mt-2.5 space-y-3 rounded-xl border border-[#38BDF8]/40 bg-[#0B0E11] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B3139]/80 pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <Activity className="size-3.5 text-[#38BDF8]" />
              <span className="text-xs font-bold text-[#EAECEF]">
                Engine Audit · v11 ({auditProvider === "bang" ? "Bangbet" : "betPawa"})
              </span>
              {auditData ? (
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                    auditData.gateStatus === "PASS"
                      ? "border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]"
                      : auditData.gateStatus === "ROLLBACK_WARN"
                        ? "border-[#F6465D]/50 bg-[#F6465D]/15 text-[#F6465D]"
                        : "border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]"
                  }`}
                >
                  Gate: {auditData.gateStatus === "ROLLBACK_WARN" ? "TIGHTEN" : auditData.gateStatus}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setAuditOpen(false)}
              className="cursor-pointer text-[11px] text-[#848E9C] hover:text-[#EAECEF]"
            >
              Close
            </button>
          </div>

          {auditLoading ? (
            <div className="py-5 text-center text-xs text-[#848E9C]">
              Running walk-forward backtest on saved slips…
            </div>
          ) : auditError ? (
            <div className="rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 px-3 py-2 text-xs text-[#FCA5A5]">
              {auditError}
            </div>
          ) : auditData ? (
            <>
              <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-2 text-[11px] text-[#EAECEF]">
                <span className="font-semibold text-[#38BDF8]">Walk-Forward Gate:</span>{" "}
                {auditData.gateReason}{" "}
                <span className="text-[#848E9C]">
                  ({auditData.totalSettledSlips} settled · {auditData.trainSlips} train /{" "}
                  {auditData.testSlips} unseen)
                </span>
              </div>

              {(() => {
                const eligible = auditData.targets.filter((r) => r.total >= 20 && r.target <= 20);
                if (eligible.length === 0) return null;
                const byRoi = [...eligible].sort((a, b) => b.roiPct - a.roiPct);
                const top = byRoi[0];
                const worst = byRoi[byRoi.length - 1];
                return (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border border-[#0ECB81]/35 bg-[#0ECB81]/10 px-3 py-2 text-[11px]">
                      <span className="font-bold uppercase tracking-wider text-[#0ECB81]">
                        Focus Target:{" "}
                      </span>
                      <span className="font-mono font-bold text-[#EAECEF]">
                        {formatBookTargetLabel(top.target)}x {top.mode === "big" ? "Big" : "Small"}
                      </span>{" "}
                      <span className="font-mono text-[#0ECB81]">
                        ({top.roiPct >= 0 ? "+" : ""}{top.roiPct}% ROI · {top.winPct}% win)
                      </span>
                    </div>
                    <div className="rounded-lg border border-[#F6465D]/35 bg-[#F6465D]/10 px-3 py-2 text-[11px]">
                      <span className="font-bold uppercase tracking-wider text-[#F6465D]">
                        Avoid / Bleeder:{" "}
                      </span>
                      <span className="font-mono font-bold text-[#EAECEF]">
                        {formatBookTargetLabel(worst.target)}x {worst.mode === "big" ? "Big" : "Small"}
                      </span>{" "}
                      <span className="font-mono text-[#F6465D]">
                        ({worst.roiPct >= 0 ? "+" : ""}{worst.roiPct}% ROI · {worst.winPct}% win)
                      </span>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">Best Target</div>
                  <div className="font-mono text-xs font-bold text-[#0ECB81]">
                    {auditData.coreSummary.bestTargetLabel} ({auditData.coreSummary.bestWinPct}%)
                  </div>
                </div>
                <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">1-Leg Misses</div>
                  <div className="font-mono text-xs font-bold text-[#F0B90B]">
                    {auditData.coreSummary.nearMissPct}%{" "}
                    <span className="text-[10px] font-normal text-[#848E9C]">
                      ({auditData.coreSummary.nearMiss1LegTotal}/{auditData.coreSummary.lostSlipsTotal})
                    </span>
                  </div>
                </div>
                <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">Core Flat Δ</div>
                  <div
                    className={`font-mono text-xs font-bold ${
                      auditData.coreSummary.totalFlatDeltaUnits >= 0
                        ? "text-[#0ECB81]"
                        : "text-[#F6465D]"
                    }`}
                  >
                    {auditData.coreSummary.totalFlatDeltaUnits >= 0 ? "+" : ""}
                    {auditData.coreSummary.totalFlatDeltaUnits.toFixed(1)}u
                  </div>
                </div>
                <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">Max Drawdown</div>
                  <div className="font-mono text-xs font-bold text-[#F6465D]">
                    -{auditData.coreSummary.maxDrawdownUnits.toFixed(1)}u
                  </div>
                </div>
                <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">Max Loss Streak</div>
                  <div className="font-mono text-xs font-bold text-[#EAECEF]">
                    {auditData.coreSummary.maxLosingStreak} slips
                  </div>
                </div>
              </div>

              {auditData.targets.length > 0 ? (
                <div className="overflow-x-auto rounded-lg border border-[#2B3139] bg-[#161A1E]">
                  <table className="w-full min-w-[610px] border-collapse font-mono text-[10.5px]">
                    <thead>
                      <tr className="border-b border-[#2B3139] text-left text-[9.5px] uppercase tracking-wider text-[#848E9C]">
                        <th className="px-2.5 py-1.5">Target</th>
                        <th className="px-2 py-1.5">W/L</th>
                        <th className="px-2 py-1.5">Win%</th>
                        <th className="px-2 py-1.5">/34 (Need)</th>
                        <th className="px-2 py-1.5">Old 70%</th>
                        <th className="px-2 py-1.5">New 30%</th>
                        <th className="px-2 py-1.5">ROI%</th>
                        <th className="px-2 py-1.5">Max Strk</th>
                        <th className="px-2 py-1.5">Flat Δ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2B3139]/60">
                      {auditData.targets.map((row) => {
                        const winsPer34 = row.total > 0 ? (row.won / row.total) * 34 : 0;
                        const needPer34 = 34 / row.target;
                        return (
                          <tr key={`${row.mode}-${row.target}`} className="hover:bg-[#0B0E11]/50">
                            <td className="px-2.5 py-1.5 font-bold text-[#EAECEF]">
                              {formatBookTargetLabel(row.target)}x{" "}
                              <span className="font-normal text-[#848E9C]">
                                {row.mode === "big" ? "Big" : "Small"}
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-[#EAECEF]">
                              {row.won}/{row.total}
                            </td>
                            <td className="px-2 py-1.5 font-bold text-[#F0B90B]">{row.winPct}%</td>
                            <td
                              className={`px-2 py-1.5 font-bold ${
                                winsPer34 >= needPer34 ? "text-[#0ECB81]" : "text-[#F6465D]"
                              }`}
                            >
                              {winsPer34.toFixed(1)}{" "}
                              <span className="font-normal text-[#848E9C]">
                                ({needPer34.toFixed(1)})
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-[#848E9C]">{row.trainWinPct}%</td>
                            <td
                              className={`px-2 py-1.5 font-bold ${
                                row.testWinPct >= row.trainWinPct
                                  ? "text-[#0ECB81]"
                                  : "text-[#F6465D]"
                              }`}
                            >
                              {row.testTotal > 0 ? `${row.testWinPct}%` : "—"}
                            </td>
                            <td
                              className={`px-2 py-1.5 font-bold ${
                                row.roiPct >= 0 ? "text-[#0ECB81]" : "text-[#F6465D]"
                              }`}
                            >
                              {row.roiPct >= 0 ? "+" : ""}
                              {row.roiPct}%
                            </td>
                            <td className="px-2 py-1.5 text-[#848E9C]">{row.maxLosingStreak}</td>
                            <td
                              className={`px-2 py-1.5 ${
                                row.flatDeltaUnits >= 0 ? "text-[#0ECB81]" : "text-[#F6465D]"
                              }`}
                            >
                              {row.flatDeltaUnits >= 0 ? "+" : ""}
                              {row.flatDeltaUnits.toFixed(1)}u
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] p-2.5">
                  <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#0ECB81]">
                    Winning Markets (vs Implied)
                  </div>
                  <div className="space-y-1 text-[10.5px]">
                    {auditData.bestMarkets.length > 0 ? (
                      auditData.bestMarkets.map((m) => (
                        <div key={m.name} className="flex items-center justify-between gap-2 font-mono">
                          <span className="truncate text-[#EAECEF]">
                            {m.name} <span className="text-[#848E9C]">({m.n})</span>
                          </span>
                          <span className="shrink-0 font-bold text-[#0ECB81]">
                            {m.hitPct}% ({m.edgePct >= 0 ? "+" : ""}
                            {m.edgePct}%)
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="text-[#848E9C]">Need 25+ settled legs per market</div>
                    )}
                  </div>
                </div>
                <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] p-2.5">
                  <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#F6465D]">
                    Weak / Bleeding Markets
                  </div>
                  <div className="space-y-1 text-[10.5px]">
                    {auditData.weakMarkets.length > 0 ? (
                      auditData.weakMarkets.map((m) => (
                        <div key={m.name} className="flex items-center justify-between gap-2 font-mono">
                          <span className="truncate text-[#EAECEF]">
                            {m.name} <span className="text-[#848E9C]">({m.n})</span>
                          </span>
                          <span className="shrink-0 font-bold text-[#F6465D]">
                            {m.hitPct}% ({m.edgePct >= 0 ? "+" : ""}
                            {m.edgePct}%)
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="text-[#848E9C]">Need 25+ settled legs per market</div>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] p-2.5">
                  <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#0ECB81]">
                    Strongest Leagues (vs Implied)
                  </div>
                  <div className="space-y-1 text-[10.5px]">
                    {auditData.bestLeagues.length > 0 ? (
                      auditData.bestLeagues.map((lg) => (
                        <div key={lg.name} className="flex items-center justify-between gap-2 font-mono">
                          <span className="truncate text-[#EAECEF]">
                            {lg.name} <span className="text-[#848E9C]">({lg.n})</span>
                          </span>
                          <span className="shrink-0 font-bold text-[#0ECB81]">
                            {lg.hitPct}% ({lg.edgePct >= 0 ? "+" : ""}
                            {lg.edgePct}%)
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="text-[#848E9C]">Need 30+ settled legs per league</div>
                    )}
                  </div>
                </div>
                <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] p-2.5">
                  <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#F6465D]">
                    Weakest Leagues
                  </div>
                  <div className="space-y-1 text-[10.5px]">
                    {auditData.weakLeagues.length > 0 ? (
                      auditData.weakLeagues.map((lg) => (
                        <div key={lg.name} className="flex items-center justify-between gap-2 font-mono">
                          <span className="truncate text-[#EAECEF]">
                            {lg.name} <span className="text-[#848E9C]">({lg.n})</span>
                          </span>
                          <span className="shrink-0 font-bold text-[#F6465D]">
                            {lg.hitPct}% ({lg.edgePct >= 0 ? "+" : ""}
                            {lg.edgePct}%)
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="text-[#848E9C]">Need 30+ settled legs per league</div>
                    )}
                  </div>
                </div>
              </div>

              {auditData.saferSwaps.length > 0 ? (
                <div className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-2 text-[10.5px]">
                  <span className="font-bold uppercase tracking-wider text-[#F0B90B]">
                    Top Safer Swaps:{" "}
                  </span>
                  <span className="font-mono text-[#EAECEF]">
                    {auditData.saferSwaps.map((s) => `${s.pattern} (${s.count})`).join(" · ")}
                  </span>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {showRngBrain && rngBrain ? (
        <div className="mt-4">
          <RngBrainPanel
            brain={rngBrain}
            upcomingMatches={upcomingMatches}
            settledMatches={scopedMatches}
            settledLabel={selectedMdLabel}
            bangCalibrated={bangCalibrated}
          />
        </div>
      ) : showBook100Hist && hasBook100Hist ? (
        <div className="mt-4 space-y-3">

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">Tracked Rounds</div>
              <div className="font-mono text-sm font-bold text-[#EAECEF]">{book100SummaryStats.roundsCount}</div>
            </div>
            <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">{formatBookTargetLabel(bookTargetView)}+ Slips Won</div>
              <div className="font-mono text-sm font-bold text-[#0ECB81]">
                {book100SummaryStats.won} <span className="text-[11px] font-normal text-[#848E9C]">/ {book100SummaryStats.won + book100SummaryStats.lost}</span>
              </div>
            </div>
            <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">Leg Hit Rate</div>
              <div className="font-mono text-sm font-bold text-[#F0B90B]">
                {book100SummaryStats.legHitPct.toFixed(1)}%{" "}
                <span className="text-[10.5px] font-normal text-[#848E9C]">
                  ({book100SummaryStats.hitLegs}/{book100SummaryStats.totalLegs})
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#848E9C]">Booked Slips</div>
              <div className="font-mono text-sm font-bold text-[#38BDF8]">{book100SummaryStats.booked}</div>
            </div>
          </div>

          {activeBook100Round ? (
            <div className="space-y-3 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B3139] pb-2.5">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                    <span className="font-bold text-[#EAECEF]">{selectedMdLabel}</span>
                    <span className="font-bold text-[#F0B90B]">@{activeBook100Round.totalOdds.toFixed(2)}</span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                        activeBook100Round.mode === "big"
                          ? "border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]"
                          : "border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]"
                      }`}
                    >
                      {activeBook100Round.mode === "big" ? "Big Odd Slip" : "Low Odd Slip"}
                    </span>
                    <span className="text-[11px] text-[#848E9C]">
                      Win est. {activeBook100Round.winProbPct.toFixed(2)}%
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                        activeBook100Round.wasBooked
                          ? "border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]"
                          : activeBook100Round.source === "model"
                            ? "border-[#A78BFA]/45 bg-[#A78BFA]/10 text-[#C4B5FD]"
                            : "border-[#2B3139] bg-[#161A1E] text-[#848E9C]"
                      }`}
                    >
                      {activeBook100Round.wasBooked
                        ? `Booked${activeBook100Round.bookingCode ? ` · ${activeBook100Round.bookingCode}` : ""}`
                        : activeBook100Round.source === "model"
                          ? "Walk-Forward Model (Offline)"
                          : "Auto-Tracked (Not Booked)"}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 font-mono text-xs">
                  <span className="text-[11px] text-[#848E9C]">
                    {activeBook100Round.hitsCount}/{activeBook100Round.totalLegsCount} legs hit
                  </span>
                  <span
                    className={`rounded-md border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
                      activeBook100Round.status === "won"
                        ? "border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]"
                        : activeBook100Round.status === "lost"
                          ? "border-[#F6465D]/50 bg-[#F6465D]/15 text-[#F6465D]"
                          : "border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]"
                    }`}
                  >
                    {activeBook100Round.status === "won"
                      ? "SLIP WON"
                      : activeBook100Round.status === "lost"
                        ? "SLIP LOST"
                        : "PENDING"}
                  </span>
                </div>
              </div>

              {activeBook100Diag ? (
                <div className="rounded-md border border-[#F6465D]/40 bg-[#F6465D]/10 px-2.5 py-1.5 text-[11px] font-medium text-[#FCA5A5]">
                  {activeBook100Diag.headline}
                </div>
              ) : null}

              <div className="divide-y divide-[#2B3139]/60">
                {activeBook100Round.legs.map((leg, idx) => {
                  const legDiag = leg.status === "miss" ? diagnoseLostLeg(leg) : null;
                  return (
                    <div
                      key={`${leg.matchId}:${leg.marketId}:${leg.outcomeId}:${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-[#848E9C]">
                          <span className="font-semibold text-[#F0B90B]">{leg.leagueName}</span>
                          <span>·</span>
                          <span className="font-semibold text-[#EAECEF]">{leg.label}</span>
                          <span className="text-[#0ECB81]">@{leg.odds.toFixed(2)}</span>
                        </div>
                        <div className="mt-0.5 truncate font-semibold text-[#EAECEF]">{leg.fixture}</div>
                        {leg.actualDetail ? (
                          <div className="font-mono text-[10px] text-[#848E9C]">{leg.actualDetail}</div>
                        ) : null}
                        {legDiag ? (
                          <div className="mt-0.5 text-[10px] text-[#FCA5A5]">
                            {legDiag.reason}
                            {legDiag.saferAlternative ? ` · Try ${legDiag.saferAlternative}` : ""}
                          </div>
                        ) : null}
                      </div>
                      <span
                        className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                          leg.status === "hit"
                            ? "border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#0ECB81]"
                            : leg.status === "miss"
                              ? "border-[#F6465D]/40 bg-[#F6465D]/10 text-[#F6465D]"
                              : "border-[#2B3139] bg-[#161A1E] text-[#848E9C]"
                        }`}
                      >
                        {leg.status === "hit" ? "HIT" : leg.status === "miss" ? "MISS" : "WAIT"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-3 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-4 py-6 text-center text-xs text-[#848E9C]">
              <p>
                {selectedMdLabel} does not have a Book {formatBookTargetLabel(bookTargetView)} slip (pre-match odds were not archived or didn&apos;t reach {formatBookTargetLabel(bookTargetView)}x).
              </p>
              {filteredBook100Rounds.length > 0 ? (
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {filteredBook100Rounds.slice(0, 12).map((r) => {
                    const mdObj = matchdayOptions.find((o) => o.key === r.roundId);
                    const lbl = mdObj?.label || r.roundName || r.roundId;
                    return (
                      <button
                        key={r.roundId}
                        type="button"
                        onClick={() => {
                          userSelectedMdRef.current = true;
                          setSelectedMatchday(r.roundId);
                          onSelectMatchday?.(r.roundId);
                        }}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] font-bold transition-colors ${
                          r.status === "won"
                            ? "border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81] hover:bg-[#0ECB81]/25"
                            : r.status === "lost"
                              ? "border-[#F6465D]/40 bg-[#F6465D]/10 text-[#F6465D] hover:bg-[#F6465D]/20"
                              : "border-[#F0B90B]/40 bg-[#F0B90B]/10 text-[#F0B90B]"
                        }`}
                      >
                        <span>{lbl}</span>
                        <span>
                          {r.status === "won"
                            ? "WIN"
                            : r.status === "lost"
                              ? `${r.hitsCount}/${r.totalLegsCount}`
                              : "WAIT"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : hideSecondaryButtons && hasBook100Hist ? (
        bookHistCollapseOpen || lastSeasonOpen ? null : (
          <div className="mt-3 rounded-lg border border-dashed border-[#2B3139] bg-[#0B0E11] px-4 py-5 text-center text-xs text-[#848E9C]">
            Click <span className="font-semibold text-[#0ECB81]">Book {formatBookTargetLabel(bookTargetView)}</span> or pick a matchday above to view a bet slip.
          </div>
        )
      ) : showExtraHist && enableExtraMarkets ? (() => {
        const EXTRA_HIST_TABS = [
          { id: "correct_score", label: "Correct Score" },
          { id: "win_o25", label: "Win & O2.5" },
          { id: "win_u25", label: "Win & U2.5" },
          { id: "win_o15", label: "Win & O1.5" },
          { id: "win_u15", label: "Win & U1.5" },
          { id: "dnb", label: "DNB" },
          { id: "odd_even", label: "Odd/Even" },
          { id: "ht_1x2", label: "1H 1X2" },
          { id: "ht_dc", label: "1H DC" },
          { id: "ht_o05", label: "1H O0.5" },
          { id: "ht_o15", label: "1H O1.5" },
          { id: "high_half", label: "High Half" },
          { id: "team_score", label: "Team Score" },
          { id: "home_o05", label: "Home O0.5" },
          { id: "home_o15", label: "Home O1.5" },
          { id: "away_o05", label: "Away O0.5" },
          { id: "away_o15", label: "Away O1.5" },
          { id: "exact_goals", label: "Exact Goals" },
        ] as const;

        const poisP = (k: number, lam: number) => {
          const s = Math.max(0.05, lam);
          let f = 1;
          for (let i = 2; i <= k; i += 1) f *= i;
          return (Math.pow(s, k) * Math.exp(-s)) / f;
        };

        const evalRow = (m: ResultsHistoryItem) => {
          const pm = m.poissonModel;
          const lamH = pm?.lambdaHome ?? 1.4;
          const lamA = pm?.lambdaAway ?? 1.1;
          const htShare =
            pm && pm.lambdaTotal > 0 && m.preMatchTraits
              ? Math.max(0.3, Math.min(0.65, 1 - m.preMatchTraits.comb2H / pm.lambdaTotal))
              : 0.49;
          const tot = m.ftHome + m.ftAway;
          const h1 = m.htHome + m.htAway;
          const h2 = tot - h1;
          const isH = m.ftHome > m.ftAway;
          const isA = m.ftAway > m.ftHome;
          const isD = m.ftHome === m.ftAway;
          const fav1 = lamH >= lamA;

          switch (extraHistMarket) {
            case "correct_score": {
              let bestSc = "1:0";
              let bestP = -1;
              for (let h = 0; h <= 3; h += 1) {
                for (let a = 0; a <= 3; a += 1) {
                  const p = poisP(h, lamH) * poisP(a, lamA);
                  if (p > bestP) { bestP = p; bestSc = `${h}:${a}`; }
                }
              }
              if (bestP < 0.135) return null;
              const actual = m.ftHome <= 3 && m.ftAway <= 3 ? `${m.ftHome}:${m.ftAway}` : "Other (4+)";
              return { pick: `CS ${bestSc}`, actual: `CS ${actual}`, hit: actual === bestSc };
            }
            case "win_o25":
              if (!pm || pm.pOver25 < 50 || Math.max(pm.p1, pm.p2) < 46) return null;
              return { pick: `${fav1 ? "1" : "2"} & O2.5`, actual: `${m.ftResult} · ${tot}G`, hit: (fav1 ? isH : isA) && tot >= 3 };
            case "win_u25":
              if (!pm || pm.pUnder25 < 50 || Math.max(pm.p1, pm.p2) < 46) return null;
              return { pick: `${fav1 ? "1" : "2"} & U2.5`, actual: `${m.ftResult} · ${tot}G`, hit: (fav1 ? isH : isA) && tot <= 2 };
            case "win_o15":
              if (!pm || pm.pOver15 < 74 || Math.max(pm.p1, pm.p2) < 48) return null;
              return { pick: `${fav1 ? "1" : "2"} & O1.5`, actual: `${m.ftResult} · ${tot}G`, hit: (fav1 ? isH : isA) && tot >= 2 };
            case "win_u15":
              if (!pm || pm.pUnder15 < 28 || Math.max(pm.p1, pm.p2) < 42) return null;
              return { pick: `${fav1 ? "1" : "2"} & U1.5`, actual: `${m.ftResult} · ${tot}G`, hit: (fav1 ? isH : isA) && tot <= 1 };
            case "dnb": {
              const den = Math.max(1, (pm?.p1 ?? 40) + (pm?.p2 ?? 35));
              const pFav = Math.max(pm?.p1 ?? 40, pm?.p2 ?? 35) / den;
              if (pFav < 0.62) return null;
              return { pick: fav1 ? "DNB Home" : "DNB Away", actual: isD ? "Push (Draw)" : isH ? "Home Won" : "Away Won", hit: isD ? null : fav1 ? isH : isA };
            }
            case "odd_even": {
              const pOdd = 0.5 * (1 - Math.exp(-2 * (lamH + lamA)));
              if (Math.abs(pOdd - 0.5) < 0.012) return null;
              const pickOdd = pOdd >= 0.5;
              const isOdd = tot % 2 === 1;
              return { pick: pickOdd ? "Odd" : "Even", actual: `${tot} (${isOdd ? "Odd" : "Even"})`, hit: pickOdd === isOdd };
            }
            case "ht_1x2":
              if (Math.abs(lamH - lamA) < 0.35) return null;
              return { pick: fav1 ? "1H Home" : "1H Away", actual: `HT ${m.htHome}-${m.htAway}`, hit: fav1 ? m.htHome > m.htAway : m.htAway > m.htHome };
            case "ht_dc":
              if (Math.abs(lamH - lamA) < 0.25) return null;
              return { pick: fav1 ? "1H 1X" : "1H X2", actual: `HT ${m.htHome}-${m.htAway}`, hit: fav1 ? m.htHome >= m.htAway : m.htAway >= m.htHome };
            case "ht_o05":
              if ((lamH + lamA) * htShare < 1.15) return null;
              return { pick: "1H Over 0.5", actual: `1H ${h1}G`, hit: h1 >= 1 };
            case "ht_o15":
              if ((lamH + lamA) * htShare < 1.45) return null;
              return { pick: "1H Over 1.5", actual: `1H ${h1}G`, hit: h1 >= 2 };
            case "high_half": {
              if (Math.abs(htShare - 0.5) < 0.015) return null;
              const pick2 = htShare < 0.5;
              const actual = h1 > h2 ? "1st Half" : h2 > h1 ? "2nd Half" : "Equal";
              return { pick: pick2 ? "2nd Half" : "1st Half", actual, hit: pick2 ? h2 > h1 : h1 > h2 };
            }
            case "team_score": {
              const pB = (1 - Math.exp(-lamH)) * (1 - Math.exp(-lamA));
              if (pB > 0.46 && pB < 0.54) return null;
              const pickB = pB >= 0.54;
              const actual = m.ftHome === 0 && m.ftAway === 0 ? "None" : m.ftHome > 0 && m.ftAway > 0 ? "Both" : m.ftHome > 0 ? "Home Only" : "Away Only";
              return { pick: pickB ? "Both Score" : "Only 1 / None", actual, hit: pickB ? actual === "Both" : actual !== "Both" };
            }
            case "home_o05":
              if (lamH < 1.25) return null;
              return { pick: "Home O0.5", actual: `Home ${m.ftHome}G`, hit: m.ftHome >= 1 };
            case "home_o15":
              if (lamH < 1.65) return null;
              return { pick: "Home O1.5", actual: `Home ${m.ftHome}G`, hit: m.ftHome >= 2 };
            case "away_o05":
              if (lamA < 1.05) return null;
              return { pick: "Away O0.5", actual: `Away ${m.ftAway}G`, hit: m.ftAway >= 1 };
            case "away_o15":
              if (lamA < 1.45) return null;
              return { pick: "Away O1.5", actual: `Away ${m.ftAway}G`, hit: m.ftAway >= 2 };
            case "exact_goals": {
              const lamT = lamH + lamA;
              let bestG = 2;
              let bestP = -1;
              for (let g = 0; g <= 6; g += 1) {
                const p = poisP(g, lamT);
                if (p > bestP) { bestP = p; bestG = g; }
              }
              if (bestP < 0.25) return null;
              const actualG = tot >= 6 ? "6+" : String(tot);
              return { pick: `${bestG} Goals`, actual: `${actualG} Goals`, hit: actualG === String(bestG) };
            }
          }
        };

        const rows = scopedMatches
          .map((m) => ({ m, res: evalRow(m) }))
          .filter((x): x is { m: ResultsHistoryItem; res: NonNullable<ReturnType<typeof evalRow>> } => x.res !== null);
        const decided = rows.filter((r) => r.res.hit !== null);
        const hits = decided.filter((r) => r.res.hit === true).length;
        const pct = decided.length > 0 ? Math.round((hits / decided.length) * 1000) / 10 : 0;

        return (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap gap-1.5 rounded-lg border border-[#0ECB81]/30 bg-[#0B0E11] p-2">
              {EXTRA_HIST_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setExtraHistMarket(t.id)}
                  className={`cursor-pointer rounded-md border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    extraHistMarket === t.id
                      ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                      : "border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#0ECB81]/50"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2 font-mono text-[11px]">
              <span className="text-[#848E9C]">
                {selectedMdLabel} · <strong className="text-[#EAECEF]">{decided.length}</strong> settled matches
              </span>
              <span>
                Hits: <strong className="text-[#0ECB81]">{hits}</strong> / {decided.length}{" "}
                (<strong className="text-[#F0B90B]">{pct.toFixed(1)}%</strong>)
              </span>
            </div>

            <div className="divide-y divide-[#2B3139]/60 rounded-lg border border-[#2B3139] bg-[#0B0E11]">
              {rows.slice(0, 60).map(({ m, res }) => (
                <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono text-[10px] text-[#F0B90B]">
                      {m.regionName} {m.roundLabel ? `· ${m.roundLabel}` : ""}
                    </div>
                    <div className="font-semibold text-[#EAECEF]">
                      {m.homeTeam} vs {m.awayTeam}
                    </div>
                    <div className="font-mono text-[10px] text-[#848E9C]">
                      Pick: <span className="text-[#EAECEF]">{res.pick}</span> · Actual: {res.actual} · FT {m.ftHome}-{m.ftAway} (HT {m.htHome}-{m.htAway})
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                      res.hit === true
                        ? "bg-[#0ECB81]/15 text-[#0ECB81]"
                        : res.hit === false
                          ? "bg-[#F6465D]/15 text-[#F6465D]"
                          : "bg-[#2B3139] text-[#848E9C]"
                    }`}
                  >
                    {res.hit === true ? "HIT" : res.hit === false ? "MISS" : "PUSH"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
      })() : (
      <>
      {hasBook100Hist && activeBook100Round ? (
        <button
          type="button"
          onClick={() => {
            setShowRngBrain(false);
            setShowExtraHist(false);
            setShowBook100Hist(true);
            setMarketsOpen(false);
            setMatchdayOpen(false);
          }}
          className="mt-3.5 flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2 text-left transition-colors hover:border-[#0ECB81]/60"
        >
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <Ticket className="size-3.5 text-[#0ECB81]" />
            <span className="font-bold text-[#EAECEF]">Book {formatBookTargetLabel(bookTargetView)}</span>
            <span className="font-bold text-[#F0B90B]">@{activeBook100Round.totalOdds.toFixed(2)}</span>
            <span className="text-[#848E9C]">
              · {activeBook100Round.hitsCount}/{activeBook100Round.totalLegsCount} legs
            </span>
            <span className="text-[10px] text-[#848E9C]">
              · {activeBook100Round.wasBooked ? `Booked (${activeBook100Round.bookingCode || "Saved"})` : "Auto-Tracked"}
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[10.5px]">
            <span className="text-[#848E9C] underline">View slip</span>
            <span
              className={`rounded border px-2 py-0.5 font-bold uppercase ${
                activeBook100Round.status === "won"
                  ? "border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#0ECB81]"
                  : activeBook100Round.status === "lost"
                    ? "border-[#F6465D]/40 bg-[#F6465D]/10 text-[#F6465D]"
                    : "border-[#F0B90B]/40 bg-[#F0B90B]/10 text-[#F0B90B]"
              }`}
            >
              {activeBook100Round.status === "won"
                ? "WON"
                : activeBook100Round.status === "lost"
                  ? "LOST"
                  : "PENDING"}
            </span>
          </div>
        </button>
      ) : null}
      {/* Mobile Stacked Cards (full width, crisp alignment, zero awkward wrapping) */}
      <div className="mt-4 space-y-2.5 md:hidden">
        {loadingMatchday ? (
          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-4 py-8 text-center text-xs text-[#848E9C]">
            Loading {activeMdOption?.label ?? "matchday"} results…
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-4 py-8 text-center text-xs text-[#848E9C]">
            {matches.length === 0
              ? "Settled results are collecting automatically as rounds finish."
              : !scopedMatches.some((m) => Boolean(m.preOdds1X2)) &&
                  scopedMatches.length > 0
                ? `Pre-match odds were not saved before kickoff for ${selectedMdLabel}. New rounds are now captured automatically in the background.`
                : isOdds100
                  ? `No matches in ${selectedMdLabel} had >=3 prior full-odds twins at 100%.`
                  : selectedMarket === "ttt"
                    ? `No matches in ${selectedMdLabel} qualified under ${activeTttTab.label} yet.`
                    : `No matches found in ${selectedMdLabel} for ${activeTab.label}.`}
          </div>
        ) : (
          visible.map(({ match, sourceMarket, badgeText, rowPattern, probPct, reason, result }) => {
            const lossPct = probPct !== null ? Math.max(0, 100 - probPct) : null;
            const timeStr = match.matchdayKey?.startsWith("ko_")
              ? formatShortTimeSec(match.timestampIso)
              : formatShortTime(match.timestampIso);
            const mktOdds = getArchivedMarketOdds(match, sourceMarket);
            return (
              <div
                key={`${sourceMarket}:${match.id}`}
                className="space-y-2 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3 tabular-nums"
              >
                {/* Row 1: Region · MD · Time  <->  HIT/MISS badge */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[11px]">
                    {selectedMarket === "best" || selectedMarket === "ttt" ? (
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          isOdds100
                            ? "border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]"
                            : selectedMarket === "ttt"
                              ? "border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]"
                              : "border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]"
                        }`}
                      >
                        {badgeText}
                      </span>
                    ) : null}
                    <span className="font-bold text-[#F0B90B]">{match.regionName}</span>
                    {match.roundLabel ? (
                      <span className="text-[#848E9C]">{match.roundLabel}</span>
                    ) : null}
                    {timeStr ? (
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#848E9C]">
                        <Clock className="size-2.5" />
                        {timeStr}
                      </span>
                    ) : null}
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center justify-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                      result.hit
                        ? "border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#0ECB81]"
                        : "border-[#F6465D]/40 bg-[#F6465D]/10 text-[#F6465D]"
                    }`}
                  >
                    {result.hit ? "HIT" : "MISS"}
                  </span>
                </div>

                {/* Row 2: Teams + Dots  <->  Win % / Loss % (matches Trading Card) */}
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
                        probPct === null
                          ? "text-[#848E9C]"
                          : probPct >= 65
                            ? "text-[#0ECB81]"
                            : probPct >= 35
                              ? "text-[#F0B90B]"
                              : "text-[#EAECEF]"
                      }`}
                    >
                      {probPct !== null ? `${probPct.toFixed(1)}%` : "—"}
                    </span>
                    <span className="text-[11px] font-semibold text-[#F6465D]">
                      {lossPct !== null ? `${lossPct.toFixed(1)}%` : "—"}
                    </span>
                  </div>
                </div>

                {/* Row 3: Full-width Odds Grid (1X2 row + Market odds row underneath) */}
                {match.preOdds1X2 || mktOdds ? (
                  <div className="space-y-1.5 font-mono text-[11px]">
                    {match.preOdds1X2 ? (
                      <div className="grid grid-cols-[44px_1fr_1fr_1fr] items-center gap-1.5">
                        <span className="text-[9.5px] font-semibold uppercase tracking-wider text-[#6E7785]">
                          1X2
                        </span>
                        <div className="flex items-center justify-between rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1">
                          <span className="text-[10px] text-[#848E9C]">1</span>
                          <strong className="text-[#EAECEF]">{fmtOdd(match.preOdds1X2.home)}</strong>
                        </div>
                        <div className="flex items-center justify-between rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1">
                          <span className="text-[10px] text-[#848E9C]">X</span>
                          <strong className="text-[#EAECEF]">{fmtOdd(match.preOdds1X2.draw)}</strong>
                        </div>
                        <div className="flex items-center justify-between rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1">
                          <span className="text-[10px] text-[#848E9C]">2</span>
                          <strong className="text-[#EAECEF]">{fmtOdd(match.preOdds1X2.away)}</strong>
                        </div>
                      </div>
                    ) : null}
                    {mktOdds ? (
                      <div className="flex items-center gap-1.5">
                        <span className="w-[44px] shrink-0 text-[9.5px] font-semibold uppercase tracking-wider text-[#F0B90B]/90">
                          {mktOdds.label}
                        </span>
                        <div
                          className="grid flex-1 gap-1.5"
                          style={{
                            gridTemplateColumns: `repeat(${mktOdds.items.length}, minmax(0, 1fr))`,
                          }}
                        >
                          {mktOdds.items.map((item) => (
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

                {/* Row 4: Pre-match traits  +  FT/HT score & outcome */}
                <div className="space-y-1 border-t border-[#2B3139]/70 pt-1.5 text-[10.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#EAECEF]">
                      FT {match.ftHome}-{match.ftAway}{" "}
                      <span className="font-normal text-[#848E9C]">
                        · HT {match.htHome}-{match.htAway} · {match.htFtCode}
                      </span>
                    </span>
                    <span
                      className={`whitespace-nowrap font-semibold ${
                        result.hit ? "text-[#0ECB81]" : "text-[#F6465D]"
                      }`}
                    >
                      {result.label} · {result.detail}
                    </span>
                  </div>
                  <div className="text-[#848E9C]">{reason}</div>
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
              <th className="py-2 pr-3">Country · Match</th>
              <th className="px-2 py-2">Why it matched (pre-match)</th>
              <th className="whitespace-nowrap px-2 py-2 text-right">Win %</th>
              <th className="whitespace-nowrap px-2 py-2 text-right">Loss %</th>
              <th className="whitespace-nowrap py-2 pl-3 text-right">Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#2B3139]/60">
            {visible.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-[#848E9C]">
                  {matches.length === 0
                    ? "Settled results are collecting automatically as rounds finish."
                    : !scopedMatches.some((m) => Boolean(m.preOdds1X2)) &&
                        scopedMatches.length > 0
                      ? `Pre-match odds were not saved before kickoff for ${selectedMdLabel}. New rounds are now captured automatically in the background.`
                      : isOdds100
                        ? `No matches in ${selectedMdLabel} had >=3 prior full-odds twins at 100%.`
                        : selectedMarket === "ttt"
                          ? `No matches in ${selectedMdLabel} qualified under ${activeTttTab.label} yet.`
                          : `No matches found in ${selectedMdLabel} for ${activeTab.label}.`}
                </td>
              </tr>
            ) : (
              visible.map(({ match, sourceMarket, badgeText, rowPattern, probPct, reason, result }) => {
                const lossPct = probPct !== null ? Math.max(0, 100 - probPct) : null;
                const timeStr = match.matchdayKey?.startsWith("ko_")
                  ? formatShortTimeSec(match.timestampIso)
                  : formatShortTime(match.timestampIso);
                const mktOdds = getArchivedMarketOdds(match, sourceMarket);
                return (
                  <tr key={`${sourceMarket}:${match.id}`} className="align-middle transition-colors hover:bg-[#0B0E11]/70">
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                        {selectedMarket === "best" || selectedMarket === "ttt" ? (
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              isOdds100
                                ? "border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]"
                                : selectedMarket === "ttt"
                                  ? "border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]"
                                  : "border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]"
                            }`}
                          >
                            {badgeText}
                          </span>
                        ) : null}
                        <span className="font-bold text-[#F0B90B]">{match.regionName}</span>
                        {match.roundLabel ? (
                          <span className="text-[10px] text-[#848E9C]">{match.roundLabel}</span>
                        ) : null}
                        {timeStr ? (
                          <span className="inline-flex items-center gap-1 rounded bg-[#0B0E11] px-1.5 py-0.5 font-mono text-[10px] text-[#848E9C] tabular-nums">
                            <Clock className="size-2.5" />
                            {timeStr}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap font-semibold text-[#EAECEF]">
                        <span>{match.homeTeam} vs {match.awayTeam}</span>
                        <PatternMatchDots traits={match.preMatchTraits} pattern={rowPattern} />
                      </div>
                      <div className="mt-1 space-y-0.5 font-mono text-[10.5px] leading-tight tabular-nums">
                        {match.preOdds1X2 ? (
                          <div className="flex items-center gap-x-2.5 whitespace-nowrap text-[#848E9C]">
                            <span className="w-10 text-[9.5px] font-semibold uppercase tracking-wider text-[#6E7785]">
                              1X2
                            </span>
                            <span>
                              1 <strong className="text-[#EAECEF]">{fmtOdd(match.preOdds1X2.home)}</strong>
                            </span>
                            <span>
                              X <strong className="text-[#EAECEF]">{fmtOdd(match.preOdds1X2.draw)}</strong>
                            </span>
                            <span>
                              2 <strong className="text-[#EAECEF]">{fmtOdd(match.preOdds1X2.away)}</strong>
                            </span>
                          </div>
                        ) : null}
                        {mktOdds ? (
                          <div className="flex items-center gap-x-2.5 whitespace-nowrap text-[#848E9C]">
                            <span className="w-10 text-[9.5px] font-semibold uppercase tracking-wider text-[#F0B90B]/90">
                              {mktOdds.label}
                            </span>
                            {mktOdds.items.map((item) => (
                              <span key={item.k}>
                                {item.k} <strong className="text-[#F0B90B]">{fmtOdd(item.v)}</strong>
                              </span>
                            ))}
                          </div>
                        ) : null}
                        <div className="whitespace-nowrap text-[#848E9C]">
                          <span className={result.hit ? "font-semibold text-[#0ECB81]" : "text-[#F6465D]"}>
                            {result.label}
                          </span>{" "}
                          · {result.detail}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-[11px] text-[#848E9C]">
                      {reason}
                    </td>
                    <td
                      className={`whitespace-nowrap px-2 py-2.5 text-right font-mono text-sm font-bold ${
                        probPct === null
                          ? "text-[#848E9C]"
                          : probPct >= 65
                            ? "text-[#0ECB81]"
                            : probPct >= 35
                              ? "text-[#F0B90B]"
                              : "text-[#EAECEF]"
                      }`}
                    >
                      {probPct !== null ? `${probPct.toFixed(1)}%` : "—"}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right font-mono text-xs font-semibold text-[#F6465D]">
                      {lossPct !== null ? `${lossPct.toFixed(1)}%` : "—"}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pl-3 text-right">
                      <div className="flex flex-col items-end gap-0.5">
                        <span
                          className={`inline-flex items-center justify-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                            result.hit
                              ? "border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#0ECB81]"
                              : "border-[#F6465D]/40 bg-[#F6465D]/10 text-[#F6465D]"
                          }`}
                        >
                          {result.hit ? "HIT" : "MISS"}
                        </span>
                        <span className="font-mono text-[10.5px] font-bold text-[#EAECEF]">
                          FT {match.ftHome}-{match.ftAway}
                        </span>
                        <span className="font-mono text-[9.5px] text-[#848E9C]">
                          HT {match.htHome}-{match.htAway} · {match.htFtCode}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {visible.length > 0 ? (
        <div className="mt-3 text-[11px] text-[#848E9C]">
          {isOdds100
            ? `Showing ${visible.length} unique 100% Full-Odds Twin picks (>=3 prior exact full-odds matches) across ${BEST_INCLUDED_MARKETS.length} markets from ${scopedMatches.length} matches in ${selectedMdLabel} · duplicates omitted`
            : selectedMarket === "ttt"
              ? `Showing ${visible.length} ${activeTttTab.label} picks (${activeTttTab.shortDesc}) from ${scopedMatches.length} matches in ${selectedMdLabel}`
              : selectedMarket === "best"
                ? `Showing ${visible.length} unique ${bestFilter === "best" ? "BEST (Top 1 & Top 2)" : bestFilter === "top1" ? "Top 1" : "Top 2"} picks across ${BEST_INCLUDED_MARKETS.length} markets from ${scopedMatches.length} matches in ${selectedMdLabel} · duplicates omitted`
              : selectedMarket === "cap"
                ? `Showing ${visible.length} CAP matches (not in Top 20 CB) out of ${scopedMatches.length} in ${selectedMdLabel} · ranked by non-CB Win %`
                : selectedMarket === "1x2"
                  ? (() => {
                      const hCnt = visible.filter((r) => get1X2Pick(r.match.poissonModel)?.code === "1").length;
                      const aCnt = visible.filter((r) => get1X2Pick(r.match.poissonModel)?.code === "2").length;
                      return `Showing ${visible.length} 1X2 matches (${hCnt} Home · ${aCnt} Away) out of ${scopedMatches.length} in ${selectedMdLabel} · ranked by pre-match Win %`;
                    })()
                  : `Showing ${visible.length} ${activeTab.label} matches out of ${scopedMatches.length} in ${selectedMdLabel} · ranked by pre-match Win %`}
        </div>
      ) : null}
      </>
      )}
        </>
      ) : null}
    </section>
  );
}
