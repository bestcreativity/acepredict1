import type {
  Book100Mode,
  Book100RoundHistoryItem,
  Book100RoundLegResult,
  BookCalibrationProfile,
  BookOddsTarget,
} from "./bang-book100";

export type RoundQualityGrade = "A" | "B" | "C" | "SKIP";

export interface RoundQualityAssessment {
  score: number; // 0..100
  grade: RoundQualityGrade;
  action: "PLAY" | "SKIP";
  evPct: number;
  drawRisk: "low" | "medium" | "high";
  reasons: string[];
}

export interface LostLegDiagnostic {
  matchId: string;
  fixture: string;
  label: string;
  score: string;
  reason: string;
  saferAlternative: string | null;
}

export interface LostSlipDiagnostic {
  isNearMiss: boolean;
  missedCount: number;
  headline: string;
  legs: LostLegDiagnostic[];
}

export interface AuditTargetRow {
  mode: Book100Mode;
  target: BookOddsTarget;
  total: number;
  won: number;
  lost: number;
  winPct: number;
  roiPct: number;
  trainWinPct: number;
  testWinPct: number;
  testTotal: number;
  maxLosingStreak: number;
  maxDrawdownUnits: number;
  flatDeltaUnits: number;
  nearMiss1Leg: number;
}

export interface AuditEdgeItem {
  name: string;
  n: number;
  hitPct: number;
  impliedPct: number;
  edgePct: number;
}

export interface BookEngineAuditReport {
  provider: "pawa" | "bang";
  generatedAt: string;
  totalSettledSlips: number;
  trainSlips: number;
  testSlips: number;
  gateStatus: "PASS" | "SHADOW" | "ROLLBACK_WARN";
  gateReason: string;
  coreSummary: {
    bestTargetLabel: string;
    bestWinPct: number;
    nearMiss1LegTotal: number;
    lostSlipsTotal: number;
    nearMissPct: number;
    scoreDrawDc12Misses: number;
    drawHomeMisses: number;
    totalFlatDeltaUnits: number;
    maxDrawdownUnits: number;
    maxLosingStreak: number;
  };
  targets: AuditTargetRow[];
  bestMarkets: AuditEdgeItem[];
  weakMarkets: AuditEdgeItem[];
  bestLeagues: AuditEdgeItem[];
  weakLeagues: AuditEdgeItem[];
  saferSwaps: Array<{ pattern: string; count: number }>;
}

const ORDERED_TARGETS: BookOddsTarget[] = [2, 3, 4, 5, 10, 20, 50, 100];

function resolveTarget(r: Book100RoundHistoryItem): BookOddsTarget {
  if (r.targetOdds && ORDERED_TARGETS.includes(r.targetOdds)) return r.targetOdds;
  if (r.totalOdds >= 100) return 100;
  if (r.totalOdds >= 50) return 50;
  if (r.totalOdds >= 20) return 20;
  if (r.totalOdds >= 10) return 10;
  if (r.totalOdds >= 5) return 5;
  if (r.totalOdds >= 4) return 4;
  if (r.totalOdds >= 3) return 3;
  return 2;
}

function normalizeMarketName(leg: Book100RoundLegResult): string {
  const mid = String(leg.marketId || "");
  const oid = String(leg.outcomeId || "");
  const spec = String(leg.specifiers || "");
  const lineMatch = spec.match(/(?:^|&)total=([^&]+)/);
  const line = lineMatch ? decodeURIComponent(lineMatch[1]) : "";
  if (mid === "1") return oid === "1" ? "Home (1)" : oid === "2" ? "Draw (X)" : "Away (2)";
  if (mid === "10") return oid === "9" ? "DC 1X" : oid === "10" ? "DC 12" : "DC X2";
  if (mid === "18") return `${oid === "12" ? "Over" : "Under"} ${line}`;
  if (mid === "19") return `Home ${oid === "12" ? "O" : "U"}${line}`;
  if (mid === "20") return `Away ${oid === "12" ? "O" : "U"}${line}`;
  if (mid === "29") return oid === "74" ? "GG (Yes)" : "NG (No)";
  if (mid === "16") return "Asian Hcp";
  if (mid === "66") return "1H Hcp";
  if (mid === "63") return "1H DC";
  if (mid === "60") return "1H 1X2";
  if (mid === "37") return `Win & O/U ${line}`;
  if (mid === "30") return "Team Score";
  if (mid === "47") return "HT/FT";
  return String(leg.label || mid).split("·")[0].trim();
}

export function diagnoseLostLeg(leg: Book100RoundLegResult): LostLegDiagnostic | null {
  if (leg.status !== "miss") return null;
  const hasScore = leg.ftHome !== undefined && leg.ftAway !== undefined;
  const fh = leg.ftHome ?? 0;
  const fa = leg.ftAway ?? 0;
  const tot = fh + fa;
  const score = hasScore ? `${fh}-${fa}` : "—";
  const mName = normalizeMarketName(leg);

  let reason = `${mName} missed`;
  let saferAlternative: string | null = null;

  if (hasScore) {
    if (mName === "DC 12" && fh === fa && tot >= 2) {
      reason = `Score draw (${score}) killed DC 12`;
      saferAlternative = "Over 1.5";
    } else if (mName === "DC 12" && fh === 0 && fa === 0) {
      reason = "Goalless 0-0 killed DC 12";
      saferAlternative = "Under 3.5";
    } else if (mName === "Home (1)" && fh === fa) {
      reason = `Draw (${score}) killed Home (1)`;
      saferAlternative = "DC 1X";
    } else if (mName === "Away (2)" && fh === fa) {
      reason = `Draw (${score}) killed Away (2)`;
      saferAlternative = "DC X2";
    } else if (mName === "Home (1)" && fa > fh) {
      reason = `Away upset (${score}) killed Home (1)`;
    } else if (mName === "Away (2)" && fh > fa) {
      reason = `Home upset (${score}) killed Away (2)`;
    } else if (mName === "Over 3.5" && tot === 3) {
      reason = `Missed by 1 goal (${score})`;
      saferAlternative = "Over 2.5";
    } else if (mName === "Over 3.5" && tot === 2) {
      reason = `Only 2 goals (${score})`;
      saferAlternative = "Over 1.5";
    } else if (mName === "Over 2.5" && tot === 2) {
      reason = `Missed by 1 goal (${score})`;
      saferAlternative = "Over 1.5";
    } else if (mName === "Under 3.5" && tot === 4) {
      reason = `Missed by 1 goal (${score})`;
      saferAlternative = "Under 4.5";
    } else if (mName === "Under 2.5" && tot === 3) {
      reason = `Missed by 1 goal (${score})`;
      saferAlternative = "Under 3.5";
    } else if (mName === "GG (Yes)" && tot >= 2) {
      reason = `Clean sheet (${score}) killed GG`;
      saferAlternative = "Over 1.5";
    } else if (mName === "NG (No)" && fh > 0 && fa > 0) {
      reason = `Both teams scored (${score})`;
    }
  }

  return {
    matchId: leg.matchId,
    fixture: leg.fixture,
    label: leg.label,
    score,
    reason,
    saferAlternative,
  };
}

export function diagnoseSlip(slip: Book100RoundHistoryItem): LostSlipDiagnostic | null {
  if (slip.status !== "lost") return null;
  const missedLegs = slip.legs
    .map((l) => diagnoseLostLeg(l))
    .filter((x): x is LostLegDiagnostic => x !== null);
  const missedCount = missedLegs.length || slip.missesCount || 0;
  const isNearMiss = missedCount === 1;
  let headline = `${missedCount} legs missed`;
  if (isNearMiss && missedLegs[0]) {
    const ml = missedLegs[0];
    headline = ml.saferAlternative
      ? `1-leg miss · ${ml.reason} → ${ml.saferAlternative} would have hit`
      : `1-leg miss · ${ml.reason}`;
  } else if (missedLegs[0]) {
    headline = `${missedCount} legs missed · First: ${missedLegs[0].reason}`;
  }
  return {
    isNearMiss,
    missedCount,
    headline,
    legs: missedLegs,
  };
}

export function evaluateRoundQuality(params: {
  legsCount: number;
  totalOdds: number;
  winProbPct: number;
  targetOdds: number;
  marketKeys: string[];
  leagueNames?: string[];
  provider?: "pawa" | "bang";
  calibration?: BookCalibrationProfile;
}): RoundQualityAssessment {
  const {
    legsCount,
    totalOdds,
    winProbPct,
    targetOdds,
    marketKeys,
    leagueNames,
    provider,
    calibration,
  } = params;
  const reasons: string[] = [];

  const evPct = ((winProbPct / 100) * totalOdds - 1) * 100;
  const drawPct = calibration?.recentWindow?.drawPct ?? 24;
  const drawRisk: "low" | "medium" | "high" =
    drawPct >= 30 ? "high" : drawPct >= 26 ? "medium" : "low";

  // Start from balanced baseline
  let score = 55;

  // EV contribution
  if (evPct >= 6) {
    score += 20;
    reasons.push(`Strong model EV (+${evPct.toFixed(1)}%)`);
  } else if (evPct >= 0) {
    score += 10;
    reasons.push(`Positive EV (+${evPct.toFixed(1)}%)`);
  } else if (evPct >= -6) {
    score -= 8;
  } else {
    score -= 22;
    reasons.push(`Negative EV (${evPct.toFixed(1)}%)`);
  }

  // Leg-count compactness relative to target
  const idealMaxLegs =
    targetOdds <= 2.2 ? 2 : targetOdds <= 6 ? 3 : targetOdds <= 12 ? 4 : targetOdds <= 25 ? 5 : 6;
  if (legsCount <= idealMaxLegs) {
    score += 12;
  } else {
    const excess = legsCount - idealMaxLegs;
    score -= excess * 8;
    reasons.push(`High leg count (${legsCount} legs for ${targetOdds}x)`);
  }

  // Market concentration check
  const mktCount = new Map<string, number>();
  for (const mk of marketKeys) {
    mktCount.set(mk, (mktCount.get(mk) ?? 0) + 1);
  }
  const maxSame = Math.max(0, ...mktCount.values());
  if (maxSame >= 3 && targetOdds <= 10) {
    score -= 10;
    reasons.push(`Market concentrated (${maxSame} legs in 1 market)`);
  }

  // Draw regime warning
  const dc12Count = mktCount.get("dc12") ?? 0;
  if (drawRisk === "high" && dc12Count >= 1) {
    score -= 16;
    reasons.push(`High draw wave (${drawPct.toFixed(0)}%) with DC 12`);
  } else if (drawRisk === "low") {
    score += 5;
  }

  // Empirical weak-league & weak-market guard on <= 12x slips
  if (targetOdds <= 12) {
    const u35Count = mktCount.get("under35") ?? 0;
    if (provider === "pawa" && u35Count >= 1) {
      score -= 8 * u35Count;
      reasons.push("Contains negative-edge Under 3.5 on betPawa");
    }
    if (leagueNames && leagueNames.length > 0) {
      let weakLgHits = 0;
      for (const lg of leagueNames) {
        const lower = lg.toLowerCase();
        if (provider === "pawa" && lower.includes("german")) weakLgHits += 1;
        else if (provider === "bang" && lower.includes("champions")) weakLgHits += 1;
      }
      if (weakLgHits > 0) {
        score -= weakLgHits * 7;
        reasons.push(`Includes bleeder league (${weakLgHits}x)`);
      }
    }
  }

  // Anchor probability floor for small targets
  if (targetOdds <= 2.2 && winProbPct >= 54) {
    score += 10;
    reasons.push(`High hit probability (${winProbPct.toFixed(1)}%)`);
  } else if (targetOdds <= 2.2 && winProbPct < 42) {
    score -= 15;
    reasons.push(`Low hit probability (${winProbPct.toFixed(1)}%)`);
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const grade: RoundQualityGrade =
    clamped >= 72 ? "A" : clamped >= 56 ? "B" : clamped >= 40 ? "C" : "SKIP";

  return {
    score: clamped,
    grade,
    action: grade === "SKIP" ? "SKIP" : "PLAY",
    evPct: Math.round(evPct * 10) / 10,
    drawRisk,
    reasons: reasons.slice(0, 3),
  };
}

export function buildEngineAuditReport(
  provider: "pawa" | "bang",
  allRounds: Book100RoundHistoryItem[],
): BookEngineAuditReport {
  const settled = allRounds
    .filter(
      (r) =>
        r.variant !== "over35" &&
        (r.status === "won" || r.status === "lost") &&
        r.legs.length > 0,
    )
    .sort((a, b) => (Date.parse(a.startTimeIso) || 0) - (Date.parse(b.startTimeIso) || 0));

  const splitIdx = Math.floor(settled.length * 0.7);
  const trainSet = settled.slice(0, splitIdx);
  const testSet = settled.slice(splitIdx);

  const byKey = new Map<string, Book100RoundHistoryItem[]>();
  const marketAcc = new Map<string, { n: number; hit: number; imp: number }>();
  const leagueAcc = new Map<string, { n: number; hit: number; imp: number }>();
  const swapAcc = new Map<string, number>();

  let nearMiss1LegTotal = 0;
  let lostSlipsTotal = 0;
  let scoreDrawDc12Misses = 0;
  let drawHomeMisses = 0;

  for (const r of settled) {
    const mode: Book100Mode = r.mode === "big" ? "big" : "low";
    const t = resolveTarget(r);
    const k = `${mode}|${t}`;
    const arr = byKey.get(k) ?? [];
    arr.push(r);
    byKey.set(k, arr);

    if (r.status === "lost") {
      lostSlipsTotal += 1;
      const diag = diagnoseSlip(r);
      if (diag?.isNearMiss) nearMiss1LegTotal += 1;
      for (const dl of diag?.legs ?? []) {
        if (/Score draw.*DC 12/i.test(dl.reason)) scoreDrawDc12Misses += 1;
        if (/Draw.*Home \(1\)/i.test(dl.reason)) drawHomeMisses += 1;
        if (dl.saferAlternative) {
          const m = `${dl.label.split(" ")[0]} → ${dl.saferAlternative}`;
          swapAcc.set(m, (swapAcc.get(m) ?? 0) + 1);
        }
      }
    }

    for (const l of r.legs) {
      if (l.status !== "hit" && l.status !== "miss") continue;
      const imp = l.odds > 1.01 ? 1 / l.odds : 0;
      const mKey = normalizeMarketName(l);
      const ma = marketAcc.get(mKey) ?? { n: 0, hit: 0, imp: 0 };
      ma.n += 1;
      if (l.status === "hit") ma.hit += 1;
      ma.imp += imp;
      marketAcc.set(mKey, ma);

      const lg = (l.leagueName || "Other").trim();
      const la = leagueAcc.get(lg) ?? { n: 0, hit: 0, imp: 0 };
      la.n += 1;
      if (l.status === "hit") la.hit += 1;
      la.imp += imp;
      leagueAcc.set(lg, la);
    }
  }

  const targets: AuditTargetRow[] = [];
  let bestTargetLabel = "—";
  let bestWinPct = 0;

  for (const mode of ["low", "big"] as Book100Mode[]) {
    for (const target of ORDERED_TARGETS) {
      const list = byKey.get(`${mode}|${target}`) ?? [];
      if (list.length === 0) continue;

      const tSplit = Math.floor(list.length * 0.7);
      const train = list.slice(0, tSplit);
      const test = list.slice(tSplit);

      let won = 0;
      let lost = 0;
      let curStreak = 0;
      let maxLosingStreak = 0;
      let bankroll = 0;
      let peak = 0;
      let maxDrawdownUnits = 0;
      let nearMiss1Leg = 0;

      for (const r of list) {
        if (r.status === "won") {
          won += 1;
          bankroll += (r.totalOdds || target) - 1;
          curStreak = 0;
        } else {
          lost += 1;
          bankroll -= 1;
          curStreak += 1;
          if (curStreak > maxLosingStreak) maxLosingStreak = curStreak;
          if (r.missesCount === 1) nearMiss1Leg += 1;
        }
        if (bankroll > peak) peak = bankroll;
        const dd = peak - bankroll;
        if (dd > maxDrawdownUnits) maxDrawdownUnits = dd;
      }

      const total = won + lost;
      const winPct = total > 0 ? Math.round((won / total) * 1000) / 10 : 0;
      const roiPct = total > 0 ? Math.round((bankroll / total) * 1000) / 10 : 0;
      const trainWon = train.filter((x) => x.status === "won").length;
      const testWon = test.filter((x) => x.status === "won").length;
      const trainWinPct = train.length > 0 ? Math.round((trainWon / train.length) * 1000) / 10 : 0;
      const testWinPct = test.length > 0 ? Math.round((testWon / test.length) * 1000) / 10 : 0;

      if (total >= 10 && winPct > bestWinPct) {
        bestWinPct = winPct;
        bestTargetLabel = `${target}x ${mode === "big" ? "Big" : "Small"}`;
      }

      targets.push({
        mode,
        target,
        total,
        won,
        lost,
        winPct,
        roiPct,
        trainWinPct,
        testWinPct,
        testTotal: test.length,
        maxLosingStreak,
        maxDrawdownUnits: Math.round(maxDrawdownUnits * 10) / 10,
        flatDeltaUnits: Math.round(bankroll * 10) / 10,
        nearMiss1Leg,
      });
    }
  }

  // Champion (older 70%) vs Challenger (newest 30%) gate on core targets (2x–5x)
  const coreTrain = trainSet.filter((r) => resolveTarget(r) <= 5);
  const coreTest = testSet.filter((r) => resolveTarget(r) <= 5);
  const coreTrainWin = coreTrain.length > 0 ? coreTrain.filter((r) => r.status === "won").length / coreTrain.length : 0;
  const coreTestWin = coreTest.length > 0 ? coreTest.filter((r) => r.status === "won").length / coreTest.length : 0;

  let gateStatus: "PASS" | "SHADOW" | "ROLLBACK_WARN" = "SHADOW";
  let gateReason = `Need more unseen core slips (have ${coreTest.length}/20)`;
  if (coreTest.length >= 20 && coreTrain.length >= 20) {
    const diffPts = (coreTestWin - coreTrainWin) * 100;
    if (diffPts >= -2.5) {
      gateStatus = "PASS";
      gateReason = `Unseen 30% core win ${(coreTestWin * 100).toFixed(1)}% vs baseline ${(coreTrainWin * 100).toFixed(1)}% (${diffPts >= 0 ? "+" : ""}${diffPts.toFixed(1)} pts)`;
    } else {
      gateStatus = "ROLLBACK_WARN";
      gateReason = `Unseen 30% core dipped ${diffPts.toFixed(1)} pts (${(coreTestWin * 100).toFixed(1)}% vs ${(coreTrainWin * 100).toFixed(1)}%) — tighten filter`;
    }
  }

  // Core flat-bankroll simulation (2x–5x low-odd anchor track)
  const coreLow = settled.filter((r) => r.mode === "low" && resolveTarget(r) <= 5);
  let coreBankroll = 0;
  let corePeak = 0;
  let coreMaxDd = 0;
  let coreCurStreak = 0;
  let coreMaxStreak = 0;
  for (const r of coreLow) {
    if (r.status === "won") {
      coreBankroll += (r.totalOdds || resolveTarget(r)) - 1;
      coreCurStreak = 0;
    } else {
      coreBankroll -= 1;
      coreCurStreak += 1;
      if (coreCurStreak > coreMaxStreak) coreMaxStreak = coreCurStreak;
    }
    if (coreBankroll > corePeak) corePeak = coreBankroll;
    if (corePeak - coreBankroll > coreMaxDd) coreMaxDd = corePeak - coreBankroll;
  }

  const toEdgeItems = (
    acc: Map<string, { n: number; hit: number; imp: number }>,
    minN: number,
  ): AuditEdgeItem[] =>
    [...acc.entries()]
      .filter(([, v]) => v.n >= minN)
      .map(([name, v]) => {
        const hp = (v.hit / v.n) * 100;
        const ip = (v.imp / v.n) * 100;
        return {
          name,
          n: v.n,
          hitPct: Math.round(hp * 10) / 10,
          impliedPct: Math.round(ip * 10) / 10,
          edgePct: Math.round((hp - ip) * 10) / 10,
        };
      });

  const marketItems = toEdgeItems(marketAcc, 25).sort((a, b) => b.edgePct - a.edgePct);
  const leagueItems = toEdgeItems(leagueAcc, 30).sort((a, b) => b.edgePct - a.edgePct);

  return {
    provider,
    generatedAt: new Date().toISOString(),
    totalSettledSlips: settled.length,
    trainSlips: trainSet.length,
    testSlips: testSet.length,
    gateStatus,
    gateReason,
    coreSummary: {
      bestTargetLabel,
      bestWinPct,
      nearMiss1LegTotal,
      lostSlipsTotal,
      nearMissPct:
        lostSlipsTotal > 0 ? Math.round((nearMiss1LegTotal / lostSlipsTotal) * 1000) / 10 : 0,
      scoreDrawDc12Misses,
      drawHomeMisses,
      totalFlatDeltaUnits: Math.round(coreBankroll * 10) / 10,
      maxDrawdownUnits: Math.round(coreMaxDd * 10) / 10,
      maxLosingStreak: coreMaxStreak,
    },
    targets,
    bestMarkets: marketItems.slice(0, 5),
    weakMarkets: [...marketItems].reverse().slice(0, 5),
    bestLeagues: leagueItems.slice(0, 4),
    weakLeagues: [...leagueItems].reverse().slice(0, 4),
    saferSwaps: [...swapAcc.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([pattern, count]) => ({ pattern, count })),
  };
}
