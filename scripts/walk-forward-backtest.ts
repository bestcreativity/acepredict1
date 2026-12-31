/**
 * Walk-forward backtest (2026-12-31).
 *
 * Replays stored settled waves in time order. For each wave, calibration
 * is built only from matches settled before that wave, the current solver
 * builds slips from pre-match odds, and slips are graded against the real
 * results. This measures honest win rates by target and how selectivity
 * (only playing strong slips) changes them. Poisson models here are
 * market-implied only (no team-history blend), so results are a
 * conservative floor for the live system.
 *
 * Run with: bun scripts/walk-forward-backtest.ts
 */
import fs from "node:fs";
import path from "node:path";
import {
  buildBook100FromArchivedSettled,
  buildBook10Over35FromArchivedSettled,
  buildBookCalibrationProfile,
  getBookTargetSolveOdds,
  gradeBook100Leg,
  type ArchivedSettledMatchInput,
  type BookOddsTarget,
  type SettledCalibrationMatchInput,
} from "../src/lib/bang-book100.ts";
import {
  buildPoissonFromLambdas,
  solveMarketLambdas,
} from "../server/spv-service.ts";

const root = fs.existsSync(path.join(process.cwd(), "data"))
  ? process.cwd()
  : path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const readJson = (p: string) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));

interface SlipResult {
  provider: string;
  target: number;
  variant?: string;
  totalOdds: number;
  predictedPct: number;
  won: boolean;
  legs: number;
}

function poissonFromOdds(
  odds1X2: { home: number; draw: number; away: number } | null,
  o25: { over: number; under: number } | null,
) {
  if (!odds1X2) return undefined;
  const inv = {
    home: 1 / odds1X2.home,
    draw: 1 / odds1X2.draw,
    away: 1 / odds1X2.away,
  };
  const sum = inv.home + inv.draw + inv.away;
  const probs = {
    home: (inv.home / sum) * 100,
    draw: (inv.draw / sum) * 100,
    away: (inv.away / sum) * 100,
  };
  const o25Pct = o25
    ? ((1 / o25.over) / (1 / o25.over + 1 / o25.under)) * 100
    : null;
  const lam = solveMarketLambdas(probs, o25Pct);
  return buildPoissonFromLambdas(lam.lamH, lam.lamA, 0.44, 0, 0);
}

const TARGETS: BookOddsTarget[] = [2, 3, 4, 5, 10];
const results: SlipResult[] = [];

function runWave(
  provider: "pawa" | "bang",
  roundId: string,
  roundName: string,
  startIso: string,
  inputs: ArchivedSettledMatchInput[],
  settledById: Map<string, { htHome: number; htAway: number; ftHome: number; ftAway: number; htFtCode?: string }>,
  calibrationMatches: SettledCalibrationMatchInput[],
) {
  if (inputs.length < 4) return;
  const calibration = buildBookCalibrationProfile(calibrationMatches, []);
  for (const target of TARGETS) {
    const plan = buildBook100FromArchivedSettled(roundId, roundName, startIso, inputs, {
      provider,
      mode: "low",
      targetOdds: getBookTargetSolveOdds(target),
      minOdds: target,
      calibration,
    });
    if (!plan || plan.totalOdds < target) continue;
    const legs = plan.legs.map((l) => gradeBook100Leg(l, settledById.get(l.matchId)));
    if (legs.some((l) => l.status === "pending")) continue;
    results.push({
      provider,
      target,
      totalOdds: plan.totalOdds,
      predictedPct: plan.winProbPct,
      won: legs.every((l) => l.status === "hit"),
      legs: legs.length,
    });
  }
  const o35 = buildBook10Over35FromArchivedSettled(roundId, roundName, startIso, inputs, {
    provider,
    minOdds: 10,
    calibration,
  });
  if (o35 && o35.totalOdds >= 10) {
    const legs = o35.legs.map((l) => gradeBook100Leg(l, settledById.get(l.matchId)));
    if (!legs.some((l) => l.status === "pending")) {
      results.push({
        provider,
        target: 10,
        variant: "over35",
        totalOdds: o35.totalOdds,
        predictedPct: o35.winProbPct,
        won: legs.every((l) => l.status === "hit"),
        legs: legs.length,
      });
    }
  }
}

// --- Bangbet: waves by kickoff time ---
{
  const settled = readJson("data/bang-virtual-history.json").settled as any[];
  const sorted = [...settled].sort((a, b) => a.estimateStartTime - b.estimateStartTime);
  const waves = new Map<number, any[]>();
  for (const m of sorted) {
    const arr = waves.get(m.estimateStartTime) ?? [];
    arr.push(m);
    waves.set(m.estimateStartTime, arr);
  }
  const settledById = new Map(sorted.map((m) => [m.eventId, m]));
  const calibrationMatches: SettledCalibrationMatchInput[] = [];
  let waveIdx = 0;
  for (const [startMs, matches] of [...waves.entries()].sort((a, b) => a[0] - b[0])) {
    waveIdx += 1;
    // Require some calibration history first.
    if (calibrationMatches.length >= 400) {
      const inputs: ArchivedSettledMatchInput[] = matches
        .filter((m) => m.preOdds1X2)
        .map((m) => ({
          eventId: m.eventId,
          leagueId: m.leagueId,
          leagueName: m.leagueName,
          homeTeam: m.homeTeam,
          awayTeam: m.awayTeam,
          estimateStartTime: m.estimateStartTime,
          capturedAtIso: m.capturedAtIso,
          poissonModel: poissonFromOdds(m.preOdds1X2, m.preOddsOu25),
          preOdds1X2: m.preOdds1X2,
          preOddsDc: m.preOddsDc,
          preOddsO15: m.preOddsO15,
          preOddsOu25: m.preOddsOu25,
          preOddsO35: m.preOddsO35,
          preOddsBtts: m.preOddsBtts,
          preOddsHtFt: m.preOddsHtFt,
        }));
      runWave(
        "bang",
        `ko_${startMs}`,
        new Date(startMs).toISOString().slice(11, 19),
        new Date(startMs).toISOString(),
        inputs,
        settledById,
        calibrationMatches,
      );
    }
    for (const m of matches) {
      calibrationMatches.push({
        leagueName: m.leagueName,
        ftHome: m.ftHome,
        ftAway: m.ftAway,
        htHome: m.htHome,
        htAway: m.htAway,
        estimateStartTime: m.estimateStartTime,
        capturedAtIso: m.capturedAtIso,
        preOdds1X2: m.preOdds1X2,
        preOddsDc: m.preOddsDc,
        preOddsO15: m.preOddsO15,
        preOddsOu25: m.preOddsOu25,
        preOddsO35: m.preOddsO35,
        preOddsBtts: m.preOddsBtts,
        preOddsHtFt: m.preOddsHtFt,
      });
    }
  }
  console.log(`Bangbet waves processed: ${waveIdx}`);
}

// --- betPawa: waves by settled start time (66 matches each) ---
{
  const archive = readJson("data/virtual-odds-archive.json") as Record<string, any>;
  const snaps = Object.values(archive).filter((s) => s.settled && s.odds1X2);
  const waves = new Map<string, any[]>();
  for (const s of snaps) {
    const key = s.settled.startTimeIso;
    const arr = waves.get(key) ?? [];
    arr.push(s);
    waves.set(key, arr);
  }
  const settledById = new Map(snaps.map((s) => [s.id, s.settled]));
  const calibrationMatches: SettledCalibrationMatchInput[] = [];
  for (const [startIso, matches] of [...waves.entries()].sort()) {
    if (calibrationMatches.length >= 400) {
      const inputs: ArchivedSettledMatchInput[] = matches.map((s) => {
        const [homeTeam, awayTeam] = String(s.fixture || " vs ").split(" vs ");
        return {
          eventId: s.id,
          leagueId: s.leagueName,
          leagueName: s.leagueName,
          homeTeam: homeTeam || "Home",
          awayTeam: awayTeam || "Away",
          estimateStartTime: Date.parse(startIso) || 0,
          capturedAtIso: startIso,
          poissonModel: poissonFromOdds(s.odds1X2, s.o25),
          preOdds1X2: s.odds1X2,
          preOddsDc: s.dc,
          preOddsO15: s.o15,
          preOddsOu25: s.o25,
          preOddsO35: s.o35,
          preOddsBtts: s.btts,
          preOddsHtFt: s.htFt,
        };
      });
      runWave("pawa", startIso, matches[0].roundName || "", startIso, inputs, settledById, calibrationMatches);
    }
    for (const s of matches) {
      calibrationMatches.push({
        leagueName: s.leagueName,
        ftHome: s.settled.ftHome,
        ftAway: s.settled.ftAway,
        htHome: s.settled.htHome,
        htAway: s.settled.htAway,
        estimateStartTime: Date.parse(startIso) || 0,
        capturedAtIso: startIso,
        preOdds1X2: s.odds1X2,
        preOddsDc: s.dc,
        preOddsO15: s.o15,
        preOddsOu25: s.o25,
        preOddsO35: s.o35,
        preOddsBtts: s.btts,
        preOddsHtFt: s.htFt,
      });
    }
  }
  console.log(`betPawa waves processed: ${waves.size}`);
}

function summarize(label: string, slips: SlipResult[]) {
  if (slips.length === 0) {
    console.log(`${label}: no slips`);
    return;
  }
  const wins = slips.filter((s) => s.won).length;
  const predicted = slips.reduce((a, s) => a + s.predictedPct, 0) / slips.length;
  const roi =
    (slips.reduce((a, s) => a + (s.won ? s.totalOdds - 1 : -1), 0) / slips.length) * 100;
  console.log(
    `${label}: ${wins}/${slips.length} won (${((wins / slips.length) * 100).toFixed(1)}%), predicted ${predicted.toFixed(1)}%, ROI ${roi >= 0 ? "+" : ""}${roi.toFixed(1)}%`,
  );
}

console.log("\n=== Walk-forward results (low mode) ===");
for (const provider of ["bang", "pawa"]) {
  for (const target of TARGETS) {
    summarize(
      `${provider} Book ${target}`,
      results.filter((r) => r.provider === provider && r.target === target && !r.variant),
    );
  }
  summarize(
    `${provider} Book 10 Over 3.5`,
    results.filter((r) => r.provider === provider && r.variant === "over35"),
  );
}

console.log("\n=== Selectivity: only slips whose predicted % beats break-even ===");
for (const target of TARGETS) {
  const slips = results.filter((r) => r.target === target && !r.variant);
  const strong = slips.filter((r) => r.predictedPct >= 100 / r.totalOdds);
  const topHalf = [...slips]
    .sort((a, b) => b.predictedPct - a.predictedPct)
    .slice(0, Math.floor(slips.length / 2));
  summarize(`Book ${target} all`, slips);
  summarize(`Book ${target} predicted>=break-even (${strong.length} kept)`, strong);
  summarize(`Book ${target} top-half predicted`, topHalf);
}

console.log("\n=== Selectivity by predicted/break-even ratio ===");
for (const [lo, hi] of [[0, 0.9], [0.9, 0.95], [0.95, 1.0], [1.0, 9]] as const) {
  const slips = results.filter((r) => {
    const ratio = r.predictedPct / (100 / r.totalOdds);
    return ratio >= lo && ratio < hi;
  });
  summarize(`ratio ${lo}-${hi}`, slips);
}
console.log("\n=== By leg count (Book 2-10) ===");
for (const legs of [1, 2, 3, 4, 5]) {
  summarize(`legs=${legs}`, results.filter((r) => r.legs === legs && !r.variant));
}
