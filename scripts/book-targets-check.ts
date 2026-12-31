/**
 * Book target checks (2026-12-31): Book 1.5 removed, Book 3 and Book 4
 * added, Book 10 Over 3.5 leg count chosen by win probability (not forced
 * to 3 legs).
 *
 * Run with: bun scripts/book-targets-check.ts
 */
import {
  BOOK_ODDS_TARGETS,
  buildBook10Over35WavePlan,
  getBookTargetSolveOdds,
  resolveBookOddsTarget,
} from "../src/lib/bang-book100.ts";
import type { VirtualUpcomingMatch } from "../src/lib/virtual-api.ts";

function assert(cond: boolean, label: string): void {
  if (!cond) throw new Error(`FAIL: ${label}`);
  console.log(`ok - ${label}`);
}

assert(
  JSON.stringify(BOOK_ODDS_TARGETS) === JSON.stringify([2, 3, 4, 5, 10, 20, 50, 100]),
  `targets are 2,3,4,5,10,20,50,100 (${BOOK_ODDS_TARGETS.join(",")})`,
);
assert(!(BOOK_ODDS_TARGETS as number[]).includes(1.5), "Book 1.5 removed");
assert(getBookTargetSolveOdds(3) === 3.03, "Book 3 solve odds tight");
assert(getBookTargetSolveOdds(4) === 4.04, "Book 4 solve odds tight");
assert(resolveBookOddsTarget(3.4) === 3, "resolve 3.4 -> Book 3");
assert(resolveBookOddsTarget(4.6) === 4, "resolve 4.6 -> Book 4");
assert(resolveBookOddsTarget(1.8) === 2, "resolve 1.8 -> Book 2 (no 1.5)");

// Synthetic wave where Over 3.5 @1.80 (52%) needs 4 legs to reach 10x:
// a forced 3-leg cap would find nothing (1.8^3 = 5.83 < 10).
function fakeMatch(i: number): VirtualUpcomingMatch {
  return {
    id: `m${i}`,
    seasonId: "s1",
    roundId: "r1",
    roundName: "01",
    roundStartIso: "2026-12-31T12:00:00.000Z",
    roundEndIso: "2026-12-31T12:05:00.000Z",
    matchStartIso: "2026-12-31T12:00:00.000Z",
    matchdayUrl: "",
    leagueId: "l1",
    leagueName: "Test League",
    regionName: "Test",
    homeTeam: `Home ${i}`,
    awayTeam: `Away ${i}`,
    fixture: `Home ${i} vs Away ${i}`,
    odds1X2: { home: 2.0, draw: 3.4, away: 3.6 },
    probs1X2: { home: 50, draw: 29, away: 21 },
    doubleChance: null,
    btts: null,
    totals: [
      { line: "3.5", over: 1.8, under: 2.0, overProbPct: 52.6 },
    ],
    poissonModel: { pOver35: 52 } as VirtualUpcomingMatch["poissonModel"],
  } as VirtualUpcomingMatch;
}

const wave = Array.from({ length: 10 }, (_, i) => fakeMatch(i));
const plan = buildBook10Over35WavePlan(wave, { provider: "pawa", minOdds: 10 });
assert(plan !== null, "Over 3.5 plan found without 3-leg force");
assert(
  plan !== null && plan.legs.length === 4,
  `Over 3.5 chose 4 legs (${plan?.legs.length})`,
);
assert(
  plan !== null && plan.totalOdds >= 10 && plan.totalOdds < 11,
  `Over 3.5 odds tight @${plan?.totalOdds}`,
);

console.log("Book target checks passed.");
