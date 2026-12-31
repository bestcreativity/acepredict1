import type {
  Book100Scoreboard,
  Book100ScoreboardRow,
} from "@/lib/book100-scoreboard";

function pct(v: number | null): string {
  return v === null ? "—" : `${v.toFixed(1)}%`;
}

function signedPct(v: number | null): string {
  if (v === null) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function roiClass(v: number | null): string {
  if (v === null) return "text-[#848E9C]";
  return v >= 0 ? "text-[#0ECB81]" : "text-[#F6465D]";
}

function Row({ row, bold = false }: { row: Book100ScoreboardRow; bold?: boolean }) {
  return (
    <tr className={`border-b border-[#2B3139]/60 ${bold ? "font-bold text-[#EAECEF]" : "text-[#C9D1D9]"}`}>
      <td className="px-2 py-1.5">{row.label}</td>
      <td className="px-2 py-1.5 text-right tabular-nums">
        {row.wins}/{row.fullyGraded}
      </td>
      <td className="px-2 py-1.5 text-right tabular-nums">{pct(row.predictedWinPct)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums">{pct(row.actualWinPct)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums">{pct(row.breakEvenPct)}</td>
      <td className={`px-2 py-1.5 text-right tabular-nums ${roiClass(row.roiPct)}`}>
        {signedPct(row.roiPct)}
      </td>
    </tr>
  );
}

/**
 * Phase 2 predicted-vs-actual scoreboard. Live slips (recorded before
 * kickoff) are the headline record; backtest reconstructions are shown
 * separately and never mixed in. Metrics count fully graded slips only.
 */
export function Book100ScoreboardPanel({
  scoreboard,
}: {
  scoreboard: Book100Scoreboard;
}) {
  const { live, backtest, coverage } = scoreboard;
  const currentAlgoRow =
    scoreboard.currentAlgoVersion !== null
      ? live.byAlgo.find((r) => r.key === `algo-${scoreboard.currentAlgoVersion}`)
      : undefined;
  return (
    <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] font-bold uppercase tracking-wider text-[#EAECEF]">
          Live Scoreboard · Predicted vs Actual
        </div>
        <div className="font-mono text-[10.5px] text-[#848E9C]">
          {coverage.liveSlips} live · {coverage.backtestSlips} backtest ·{" "}
          {coverage.fullyGradedPct.toFixed(0)}% fully graded
        </div>
      </div>
      <p className="mt-1 text-[11px] leading-relaxed text-[#848E9C]">
        Only slips recorded before kickoff count as live. Predicted is the win
        chance shown when the slip was made; actual is how often it won.
        Break-even is the win rate needed to profit at those odds.
      </p>

      {live.overall.fullyGraded === 0 ? (
        <div className="mt-3 rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-2.5 text-[12px] text-[#C9D1D9]">
          No fully graded live slips yet ({live.overall.pending} pending). The
          record starts filling as upcoming rounds settle.
        </div>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] font-mono text-[11.5px]">
            <thead>
              <tr className="border-b border-[#2B3139] text-left text-[10px] uppercase tracking-wider text-[#848E9C]">
                <th className="px-2 py-1.5 font-medium">Live slips</th>
                <th className="px-2 py-1.5 text-right font-medium">Won</th>
                <th className="px-2 py-1.5 text-right font-medium">Predicted</th>
                <th className="px-2 py-1.5 text-right font-medium">Actual</th>
                <th className="px-2 py-1.5 text-right font-medium">Break-even</th>
                <th className="px-2 py-1.5 text-right font-medium">ROI</th>
              </tr>
            </thead>
            <tbody>
              <Row row={live.overall} bold />
              {live.byTarget
                .filter((r) => r.slips > 0)
                .map((r) => (
                  <Row key={r.key} row={r} />
                ))}
              {live.byMode
                .filter((r) => r.slips > 0)
                .map((r) => (
                  <Row key={r.key} row={r} />
                ))}
              {currentAlgoRow && currentAlgoRow.fullyGraded > 0 ? (
                <Row row={{ ...currentAlgoRow, label: `${currentAlgoRow.label} (current)` }} />
              ) : null}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-2.5 font-mono text-[10.5px] text-[#848E9C]">
        Backtest (not live): {backtest.overall.wins}/{backtest.overall.fullyGraded} won ·
        predicted {pct(backtest.overall.predictedWinPct)} · actual{" "}
        {pct(backtest.overall.actualWinPct)} · ROI {signedPct(backtest.overall.roiPct)}
      </div>
    </div>
  );
}
