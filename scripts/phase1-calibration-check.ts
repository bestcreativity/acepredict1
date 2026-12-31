/**
 * Phase 1 calibration checks (2026-12-31).
 *
 * Run with: bun scripts/phase1-calibration-check.ts
 * (or any TS runner; no test framework is configured in this repo yet.)
 *
 * These guard the two changes that fixed the measured overconfidence in
 * stored live slips: capped/shrunk displayed slip win probability, and
 * heavily-shrunk market calibration residuals.
 */
import {
  buildBookCalibrationProfile,
  calibrateSlipWinProbPct,
  type SettledCalibrationMatchInput,
} from "../src/lib/bang-book100.ts";

function assert(cond: boolean, label: string): void {
  if (!cond) throw new Error(`FAIL: ${label}`);
  console.log(`ok - ${label}`);
}

// Displayed probability must never claim more than a 2% edge over break-even.
const low = calibrateSlipWinProbPct(0.729, 1.56, 2);
assert(low <= (100 / 1.56) * 1.02 + 0.01, `odds 1.56 display capped (got ${low}%)`);

const high = calibrateSlipWinProbPct(0.152, 10.64, 4);
assert(high <= (100 / 10.64) * 1.02 + 0.01, `odds 10.64 display capped (got ${high}%)`);

const hundred = calibrateSlipWinProbPct(0.022, 105.83, 5);
assert(
  hundred <= (100 / 105.83) * 1.02 + 0.01,
  `odds 105.83 display capped (got ${hundred}%)`,
);

// More legs => more shrink for the same raw probability and odds.
const twoLegs = calibrateSlipWinProbPct(0.25, 3.0, 2);
const sixLegs = calibrateSlipWinProbPct(0.25, 3.0, 6);
assert(sixLegs < twoLegs, `leg shrink increases with legs (${twoLegs}% -> ${sixLegs}%)`);

// Invalid inputs stay safe.
assert(calibrateSlipWinProbPct(0, 2, 2) === 0, "zero raw probability stays zero");
assert(calibrateSlipWinProbPct(0.5, 1, 2) === 50, "invalid odds falls back to raw");

// Calibration residuals: same pattern, small vs large sample. The small
// sample must be shrunk much closer to zero than the large sample, and no
// residual may exceed the +/-5pp cap.
function synthetic(n: number): SettledCalibrationMatchInput[] {
  return Array.from({ length: n }, (_, i) => ({
    leagueName: "Test League",
    // Home wins 60% at fair ~47% so the residual is positive but does
    // not saturate the cap at either sample size.
    ftHome: i % 5 < 3 ? 2 : 0,
    ftAway: i % 5 < 3 ? 0 : 2,
    htHome: 1,
    htAway: 0,
    estimateStartTime: 1_800_000_000_000 - i * 60_000,
    preOdds1X2: { home: 2.0, draw: 3.5, away: 3.5 },
    preOddsDc: { dc1X: 1.3, dc12: 1.25, dcX2: 1.8 },
    preOddsO15: { over: 1.3, under: 3.4 },
    preOddsOu25: { over: 1.9, under: 1.9 },
    preOddsO35: { over: 3.4, under: 1.3 },
    preOddsBtts: { yes: 1.9, no: 1.9 },
  }));
}

const small = buildBookCalibrationProfile(synthetic(20), []);
const large = buildBookCalibrationProfile(synthetic(2000), []);
const smallHome = small.byMarket.home?.residual ?? 0;
const largeHome = large.byMarket.home?.residual ?? 0;
assert(large.sampleMatches === 2000, "calibration uses the full settled sample");
assert(
  Math.abs(smallHome) < Math.abs(largeHome),
  `small-sample residual shrunk harder (${smallHome} vs ${largeHome})`,
);
assert(
  Object.values(large.byMarket).every(
    (stat) => !stat || Math.abs(stat.residual) <= 0.05,
  ),
  "all market residuals within +/-5pp cap",
);

console.log("Phase 1 calibration checks passed.");
