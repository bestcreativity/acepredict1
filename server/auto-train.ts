/**
 * Background self-training (2026-12-31).
 *
 * The model retrains automatically every time a new round settles:
 * calibration residuals are rebuilt from the full settled sample
 * (past matches only, shrinkage applied) and cached until the next
 * round lands, so scans stay fast and every new result immediately
 * improves the next slip. Training state is persisted to KV when
 * configured. Nothing here is shown in the interface.
 */
import {
  buildBookCalibrationProfile,
  type BookCalibrationProfile,
  type SettledCalibrationMatchInput,
  type SettledExtraCalibrationLegInput,
} from "../src/lib/bang-book100.ts";
import { isRemoteKvConfigured, remoteKvSetJson } from "./runtime-storage.ts";

export interface AutoTrainState {
  provider: "pawa" | "bang";
  sampleMatches: number;
  extraLegs: number;
  latestSettledMs: number;
  trainedAtMs: number;
  trainCount: number;
}

interface CacheEntry {
  key: string;
  calibration: BookCalibrationProfile;
  state: AutoTrainState;
}

const cache = new Map<string, CacheEntry>();

export function autoTrainCalibration(
  provider: "pawa" | "bang",
  settled: SettledCalibrationMatchInput[],
  extraLegs: SettledExtraCalibrationLegInput[],
): { calibration: BookCalibrationProfile; state: AutoTrainState; retrained: boolean } {
  let latestSettledMs = 0;
  for (const m of settled) {
    const ts = m.estimateStartTime || Date.parse(m.capturedAtIso ?? "") || 0;
    if (ts > latestSettledMs) latestSettledMs = ts;
  }
  const key = `${settled.length}|${extraLegs.length}|${latestSettledMs}`;
  const hit = cache.get(provider);
  if (hit && hit.key === key) {
    return { calibration: hit.calibration, state: hit.state, retrained: false };
  }

  const calibration = buildBookCalibrationProfile(settled, extraLegs);
  const state: AutoTrainState = {
    provider,
    sampleMatches: settled.length,
    extraLegs: extraLegs.length,
    latestSettledMs,
    trainedAtMs: Date.now(),
    trainCount: (hit?.state.trainCount ?? 0) + 1,
  };
  cache.set(provider, { key, calibration, state });

  if (isRemoteKvConfigured()) {
    void remoteKvSetJson(`acepredict:auto-train:${provider}:v1`, state).catch(
      () => undefined,
    );
  }
  return { calibration, state, retrained: true };
}
