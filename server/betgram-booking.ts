import {
  fetchFullEventMarkets,
  getSportyBetEventPool,
  postSportyBetShare,
  teamSimilarity,
  type SportyBetEvent,
  type SportyBetMarket,
  type SportyBetOutcome,
} from "./sportybet-service.ts";
import type { BetgramMatchSummary } from "./betgram-service.ts";
import type { BetgramComboLeg, BetgramComboTicket, BetgramMatchModel } from "./betgram-trainer.ts";

export interface BetgramBookedLeg {
  homeTeam: string;
  awayTeam: string;
  league: string;
  country: string;
  market: string;
  selection: string;
  betgramOdds: number;
  bookedOdds: number;
  modelProbPct: number;
  lossPct: number;
  eventId: string;
  sportyMarketDesc: string;
  sportyOutcomeDesc: string;
}

export interface BetgramBook5OddsResponse {
  ok: boolean;
  shareCode: string;
  shareUrl: string;
  bookedAt: string;
  targetOdds: number;
  totalOdds: number;
  betgramTotalOdds: number;
  fairOdds: number;
  combinedWinPct: number;
  combinedLossPct: number;
  expectedValuePct: number;
  bookedLegs: BetgramBookedLeg[];
  unmatchedLegs: Array<{ fixture: string; market: string; selection: string; reason: string }>;
  nativeBetgramNote: string;
}

function isMarketActive(m: SportyBetMarket): boolean {
  return m.status == null || m.status === 0;
}

function findActiveOutcomeById(m: SportyBetMarket, id: string): SportyBetOutcome | null {
  return (
    (m.outcomes ?? []).find(
      (o) => String(o.id) === id && (o.isActive == null || o.isActive === 1),
    ) ?? null
  );
}

function findActiveOutcomeByDesc(
  m: SportyBetMarket,
  predicate: (desc: string) => boolean,
): SportyBetOutcome | null {
  return (
    (m.outcomes ?? []).find(
      (o) => (o.isActive == null || o.isActive === 1) && predicate(o.desc.toLowerCase()),
    ) ?? null
  );
}

function parseTotalLine(specifier?: string): number | null {
  if (!specifier) return null;
  const m = specifier.match(/total=([0-9]+(?:\.[0-9]+)?)/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function matchSportyEvent(
  homeTeam: string,
  awayTeam: string,
  events: SportyBetEvent[],
): SportyBetEvent | null {
  let best: SportyBetEvent | null = null;
  let bestScore = 0;
  for (const ev of events) {
    const sh = teamSimilarity(homeTeam, ev.homeTeamName);
    const sa = teamSimilarity(awayTeam, ev.awayTeamName);
    if (sh < 0.52 || sa < 0.52) continue;
    const score = (sh + sa) / 2;
    if (score > bestScore) {
      bestScore = score;
      best = ev;
    }
  }
  return bestScore >= 0.6 ? best : null;
}

function mapLegToSporty(
  market: string,
  selection: string,
  fallbackOdds: number,
  event: SportyBetEvent,
  markets: SportyBetMarket[],
): {
  eventId: string;
  marketId: string;
  outcomeId: string;
  specifier: string;
  marketDesc: string;
  outcomeDesc: string;
  odds: number;
} | null {
  const mkt = market.toLowerCase();
  const sel = selection.trim().toLowerCase();

  if (mkt === "1x2") {
    const m1 = markets.find((m) => String(m.id) === "1" && isMarketActive(m));
    if (!m1) return null;
    const outId = sel === "2" || sel.includes("away") ? "3" : sel === "x" || sel.includes("draw") ? "2" : "1";
    const out = findActiveOutcomeById(m1, outId);
    if (!out) return null;
    return {
      eventId: event.eventId,
      marketId: "1",
      outcomeId: out.id,
      specifier: m1.specifier ?? "",
      marketDesc: m1.desc,
      outcomeDesc: out.desc,
      odds: Number(out.odds) || fallbackOdds,
    };
  }

  if (mkt.includes("double chance")) {
    const m10 = markets.find((m) => String(m.id) === "10" && isMarketActive(m));
    if (!m10) return null;
    const outId = sel === "12" ? "10" : sel === "x2" ? "11" : "9";
    const out = findActiveOutcomeById(m10, outId);
    if (!out) return null;
    return {
      eventId: event.eventId,
      marketId: "10",
      outcomeId: out.id,
      specifier: m10.specifier ?? "",
      marketDesc: m10.desc,
      outcomeDesc: out.desc,
      odds: Number(out.odds) || fallbackOdds,
    };
  }

  if (mkt.includes("o/u 2.5") || mkt.includes("over/under 2.5")) {
    const m18 = markets.find(
      (m) => String(m.id) === "18" && isMarketActive(m) && parseTotalLine(m.specifier) === 2.5,
    );
    if (!m18) return null;
    const isUnder = sel.includes("under");
    const out = findActiveOutcomeByDesc(m18, (d) => (isUnder ? d.includes("under") : d.includes("over")));
    if (!out) return null;
    return {
      eventId: event.eventId,
      marketId: "18",
      outcomeId: out.id,
      specifier: m18.specifier ?? "total=2.5",
      marketDesc: m18.desc,
      outcomeDesc: out.desc,
      odds: Number(out.odds) || fallbackOdds,
    };
  }

  if (mkt.includes("gg")) {
    const m29 = markets.find((m) => String(m.id) === "29" && isMarketActive(m));
    if (!m29) return null;
    const outId = sel === "ng" || sel === "no" ? "76" : "74";
    const out = findActiveOutcomeById(m29, outId);
    if (!out) return null;
    return {
      eventId: event.eventId,
      marketId: "29",
      outcomeId: out.id,
      specifier: m29.specifier ?? "",
      marketDesc: m29.desc,
      outcomeDesc: out.desc,
      odds: Number(out.odds) || fallbackOdds,
    };
  }

  if (mkt.includes("1h o/u 0.5") || mkt.includes("1st half")) {
    const m68 = markets.find(
      (m) => String(m.id) === "68" && isMarketActive(m) && parseTotalLine(m.specifier) === 0.5,
    );
    if (!m68) return null;
    const isUnder = sel.includes("under");
    const out = findActiveOutcomeByDesc(m68, (d) => (isUnder ? d.includes("under") : d.includes("over")));
    if (!out) return null;
    return {
      eventId: event.eventId,
      marketId: "68",
      outcomeId: out.id,
      specifier: m68.specifier ?? "total=0.5",
      marketDesc: m68.desc,
      outcomeDesc: out.desc,
      odds: Number(out.odds) || fallbackOdds,
    };
  }

  return null;
}

function buildRankedBackupLegs(
  matches: Array<BetgramMatchSummary & { model?: BetgramMatchModel }>,
  existingIds: Set<string>,
): BetgramComboLeg[] {
  const backups: BetgramComboLeg[] = [];
  for (const m of matches) {
    if (existingIds.has(m.id)) continue;
    const md = m.model;
    if (!md || !md.trained) continue;
    const opts: Array<{ market: string; selection: string; odds: number | null; probPct: number }> = [
      { market: "1X2", selection: "1", odds: m.odds1x2.home, probPct: md.pHome },
      { market: "1X2", selection: "2", odds: m.odds1x2.away, probPct: md.pAway },
      { market: "Double Chance", selection: "1X", odds: m.oddsDc.dc1x, probPct: md.p1X },
      { market: "Double Chance", selection: "X2", odds: m.oddsDc.dcX2, probPct: md.pX2 },
      { market: "O/U 2.5", selection: "Over 2.5", odds: m.oddsOu25.over, probPct: md.pOver25 },
      { market: "O/U 2.5", selection: "Under 2.5", odds: m.oddsOu25.under, probPct: md.pUnder25 },
      { market: "GG/NG", selection: "GG", odds: m.oddsGg.gg, probPct: md.pGG },
      { market: "1H O/U 0.5", selection: "Over 0.5", odds: m.oddsHtOu05.over, probPct: md.pHtO05 },
    ];
    const best = opts
      .filter(
        (o): o is { market: string; selection: string; odds: number; probPct: number } =>
          typeof o.odds === "number" && o.odds >= 1.22 && o.odds <= 2.1 && o.probPct >= 50,
      )
      .map((o) => ({
        ...o,
        evPct: Number((((o.probPct / 100) * o.odds - 1) * 100).toFixed(1)),
      }))
      .sort((a, b) => (b.probPct + Math.max(-8, b.evPct) * 0.5) - (a.probPct + Math.max(-8, a.evPct) * 0.5))[0];
    if (!best) continue;
    backups.push({
      matchId: m.id,
      eventUrl: m.eventUrl,
      country: m.country,
      league: m.league,
      dayLabel: m.dayLabel,
      kickoffTime: m.kickoffTime,
      kickoffIso: m.kickoffIso,
      homeTeam: m.homeTeam,
      awayTeam: m.awayTeam,
      market: best.market,
      selection: best.selection,
      odds: best.odds,
      modelProbPct: best.probPct,
      lossPct: Number((100 - best.probPct).toFixed(1)),
      edgePct: null,
      evPct: best.evPct,
      homeMatches: md.homeMatches,
      awayMatches: md.awayMatches,
    });
  }
  return backups.sort((a, b) => b.modelProbPct - a.modelProbPct);
}

export async function bookBetgram5OddsCombo(
  combo: BetgramComboTicket,
  allMatches: Array<BetgramMatchSummary & { model?: BetgramMatchModel }> = [],
): Promise<BetgramBook5OddsResponse> {
  if (!combo.legs.length) {
    throw new Error("No trained legs available to book right now.");
  }

  const eventPoolMap = await getSportyBetEventPool();
  const events = Array.from(eventPoolMap.values());
  if (events.length === 0) {
    throw new Error("Live ticket feed is temporarily busy. Try again in a few seconds.");
  }

  const targetOdds = combo.targetOdds || 5.0;
  const minTarget = targetOdds * 0.92; // 4.60x for 5.00x
  const maxTarget = targetOdds * 1.25; // 6.25x for 5.00x

  const bookedLegs: BetgramBookedLeg[] = [];
  const unmatchedLegs: Array<{ fixture: string; market: string; selection: string; reason: string }> = [];
  const selections: Array<{ eventId: string; marketId: string; outcomeId: string; specifier: string }> = [];
  const usedEventIds = new Set<string>();
  const usedMatchIds = new Set(combo.legs.map((l) => l.matchId));

  const tryAddLeg = async (leg: BetgramComboLeg, recordSkip: boolean): Promise<boolean> => {
    const fixture = `${leg.homeTeam} vs ${leg.awayTeam}`;
    const event = matchSportyEvent(leg.homeTeam, leg.awayTeam, events);
    if (!event || usedEventIds.has(event.eventId)) {
      if (recordSkip) {
        unmatchedLegs.push({
          fixture,
          market: leg.market,
          selection: leg.selection,
          reason: "Fixture not yet listed on S exchange feed.",
        });
      }
      return false;
    }

    let markets: SportyBetMarket[] = event.markets ?? [];
    let mapped = mapLegToSporty(leg.market, leg.selection, leg.odds, event, markets);
    if (!mapped) {
      try {
        const full = await fetchFullEventMarkets(event.eventId);
        if (full.length > 0) {
          markets = full;
          mapped = mapLegToSporty(leg.market, leg.selection, leg.odds, event, markets);
        }
      } catch {
        // Ignore single fetch error
      }
    }

    if (!mapped) {
      if (recordSkip) {
        unmatchedLegs.push({
          fixture,
          market: leg.market,
          selection: leg.selection,
          reason: `${leg.market} (${leg.selection}) not open yet.`,
        });
      }
      return false;
    }

    const currentTotal = bookedLegs.reduce((acc, l) => acc * l.bookedOdds, 1);
    // Avoid massively overshooting target odds when adding backup legs
    if (!recordSkip && currentTotal * mapped.odds > maxTarget && currentTotal >= minTarget * 0.8) {
      return false;
    }

    usedEventIds.add(event.eventId);
    selections.push({
      eventId: mapped.eventId,
      marketId: mapped.marketId,
      outcomeId: mapped.outcomeId,
      specifier: mapped.specifier,
    });
    bookedLegs.push({
      homeTeam: leg.homeTeam,
      awayTeam: leg.awayTeam,
      league: leg.league,
      country: leg.country,
      market: leg.market,
      selection: leg.selection,
      betgramOdds: leg.odds,
      bookedOdds: Number(mapped.odds.toFixed(2)),
      modelProbPct: leg.modelProbPct,
      lossPct: leg.lossPct,
      eventId: mapped.eventId,
      sportyMarketDesc: mapped.marketDesc,
      sportyOutcomeDesc: mapped.outcomeDesc,
    });
    return true;
  };

  // First try all primary legs from the trained ticket
  for (const leg of combo.legs) {
    await tryAddLeg(leg, true);
  }

  // If SportyBet odds dropped or a leg was unmatched, top up using ranked trained backups so actual booked code lands near ~5.00x
  let runningOdds = bookedLegs.reduce((acc, l) => acc * l.bookedOdds, 1);
  if (runningOdds < minTarget && allMatches.length > 0 && bookedLegs.length < 7) {
    const backups = buildRankedBackupLegs(allMatches, usedMatchIds);
    for (const backup of backups) {
      if (runningOdds >= minTarget || bookedLegs.length >= 7) break;
      const added = await tryAddLeg(backup, false);
      if (added) {
        runningOdds = bookedLegs.reduce((acc, l) => acc * l.bookedOdds, 1);
      }
    }
  }

  if (selections.length === 0) {
    throw new Error(
      "None of the selected upcoming matches are open on the live code feed yet. Try switching to Highlights.",
    );
  }

  const shareJson = await postSportyBetShare(selections);
  const shareCode = shareJson?.data?.shareCode || shareJson?.shareCode || "";
  const rawShareUrl =
    shareJson?.data?.shareURL ||
    (shareCode ? `https://www.sportybet.com/ng/?shareCode=${shareCode}` : "");
  const shareUrl = String(rawShareUrl).replace(/^http:\/\//i, "https://");

  if (!shareCode) {
    const msg = shareJson?.message || "Share code service did not return a code. Please try again.";
    throw new Error(String(msg));
  }

  const totalOdds = Number(bookedLegs.reduce((acc, l) => acc * l.bookedOdds, 1).toFixed(2));
  const jointProb = bookedLegs.reduce((acc, l) => acc * (l.modelProbPct / 100), 1);
  const combinedWinPct = Number((jointProb * 100).toFixed(1));
  const combinedLossPct = Number((100 - combinedWinPct).toFixed(1));
  const fairOdds = Number((1 / Math.max(0.001, jointProb)).toFixed(2));
  const expectedValuePct = Number(((jointProb * totalOdds - 1) * 100).toFixed(1));

  return {
    ok: true,
    shareCode,
    shareUrl,
    bookedAt: new Date().toISOString(),
    targetOdds,
    totalOdds,
    betgramTotalOdds: combo.totalOdds,
    fairOdds,
    combinedWinPct,
    combinedLossPct,
    expectedValuePct,
    bookedLegs,
    unmatchedLegs,
    nativeBetgramNote:
      "betgram.ng requires an authenticated login session to mint native codes, so this live share code is created on S (same picks) while you can copy/open them on betgram.ng.",
  };
}
