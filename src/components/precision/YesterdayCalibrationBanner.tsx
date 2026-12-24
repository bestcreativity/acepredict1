import { useState } from "react";
import { ChevronDown, ChevronUp, Sparkles } from "lucide-react";
import type { YesterdayCalibrationSummary } from "@/lib/matches-api";

interface YesterdayCalibrationBannerProps {
  calibration: YesterdayCalibrationSummary | null;
}

export function YesterdayCalibrationBanner({
  calibration,
}: YesterdayCalibrationBannerProps) {
  const [expanded, setExpanded] = useState(false);

  if (!calibration || calibration.settledMatches < 3) return null;

  const categories = Object.values(calibration.categoryStats).sort(
    (a, b) => b.weightMultiplier - a.weightMultiplier,
  );

  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex flex-col justify-between gap-3 px-4 py-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 items-center gap-2.5">
          <Sparkles className="size-4 shrink-0 text-primary" />
          <span className="text-xs font-semibold text-foreground">
            Yesterday Result
          </span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 self-start whitespace-nowrap rounded-md border border-border bg-secondary/60 px-3 text-xs font-medium text-foreground transition-colors hover:bg-secondary sm:self-center"
        >
          <span>{expanded ? "Hide Yesterday Proof" : "View Yesterday Proof"}</span>
          {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </button>
      </div>

      {expanded ? (
        <div className="space-y-4 border-t border-border bg-secondary/20 p-4">
          {calibration.lossLessons && calibration.lossLessons.totalLosses > 0 ? (
            <div className="rounded-md border border-border bg-card p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
                <span className="font-semibold text-foreground">
                  Yesterday Loss Audit → Today&apos;s Corrections
                </span>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {calibration.lossLessons.totalLosses} misses:{" "}
                  <span className="text-amber-400">
                    {calibration.lossLessons.drawMisses} Draws
                  </span>{" "}
                  · {calibration.lossLessons.sideUpsets} Upsets ·{" "}
                  {calibration.lossLessons.goalLineMisses} Goal-Line
                </span>
              </div>
              {calibration.lossLessons.topLessons.length > 0 ? (
                <ul className="mt-2 space-y-1 text-[11px] text-muted-foreground">
                  {calibration.lossLessons.topLessons.map((lesson, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary" />
                      <span>{lesson}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {/* 4-Market Yesterday Accuracy & ROI Grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {categories.map((cat) => {
              const boostPct = Math.round((cat.weightMultiplier - 1) * 100);
              const catRoiSign = cat.simulatedRoiPct > 0 ? "+" : "";
              return (
                <div
                  key={cat.category}
                  className="rounded-md border border-border bg-card p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-medium text-foreground">{cat.category}</span>
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        boostPct > 0
                          ? "text-emerald-400"
                          : boostPct < 0
                            ? "text-amber-400"
                            : "text-muted-foreground"
                      }`}
                    >
                      {boostPct > 0 ? `+${boostPct}%` : `${boostPct}%`} wt
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground">
                    {cat.hitRatePct}%{" "}
                    <span className="text-[11px] font-normal text-muted-foreground">
                      ({cat.wins}/{cat.settled})
                    </span>
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                    ROI {catRoiSign}
                    {cat.simulatedRoiPct}% · Base {cat.expectedRatePct}%
                  </p>
                </div>
              );
            })}
          </div>

          {/* Sample Settled Matches from Yesterday */}
          {calibration.recentProof.length > 0 ? (
            <div className="overflow-x-auto rounded-md border border-border bg-card">
              <table className="w-full text-left font-mono text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-border bg-secondary/35 text-[11px] font-normal text-muted-foreground">
                    <th className="px-3 py-2 font-sans font-normal">Yesterday Match</th>
                    <th className="px-3 py-2 font-sans font-normal">League</th>
                    <th className="px-3 py-2 font-sans font-normal">Model Pick</th>
                    <th className="px-3 py-2 text-center font-normal">Pred CS</th>
                    <th className="px-3 py-2 text-center font-normal">Actual FT</th>
                    <th className="px-3 py-2 text-right font-sans font-normal">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {calibration.recentProof.map((row) => (
                    <tr key={row.id}>
                      <td className="px-3 py-2 font-sans font-medium text-foreground">
                        {row.fixture}
                      </td>
                      <td className="max-w-[140px] truncate px-3 py-2 font-sans text-[11px] text-muted-foreground">
                        {row.leagueName}
                      </td>
                      <td className="px-3 py-2 font-sans text-[11px] text-primary">
                        {row.predictedPick}
                      </td>
                      <td className="px-3 py-2 text-center text-muted-foreground">
                        {row.predictedScore}
                      </td>
                      <td className="px-3 py-2 text-center font-semibold text-foreground">
                        {row.actualScore}
                        {row.htScore ? (
                          <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                            (HT {row.htScore})
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right font-sans text-[11px] font-semibold">
                        {row.hit ? (
                          <span className="text-emerald-400">Hit</span>
                        ) : (
                          <span className="text-rose-400">Miss</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
