import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Repeat } from "lucide-react";
import {
  BOOK_ODDS_TARGETS,
  formatBookTargetLabel,
  type Book100RoundHistoryItem,
  type BookOddsTarget,
} from "@/lib/bang-book100";

/**
 * Rollover section (2027-01-02): first section, above Trading Card.
 * Roll winnings round after round with protections: bank half of each
 * win, max rolls, target stop, loss ends the chain (never chase).
 * Rollover results live here only, not in Results History.
 */
export function RolloverSection({
  book100Rounds,
  providerLabel,
}: {
  book100Rounds?: Book100RoundHistoryItem[];
  providerLabel: string;
}) {
  const [open, setOpen] = useState(true);
  const [target, setTarget] = useState<BookOddsTarget>(2);
  const [startStake, setStartStake] = useState(1000);
  const [maxRolls, setMaxRolls] = useState(5);
  const [targetAmount, setTargetAmount] = useState(50000);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(`ace-rollover-${providerLabel}`);
      if (raw) {
        const saved = JSON.parse(raw) as {
          target?: BookOddsTarget;
          startStake?: number;
          maxRolls?: number;
          targetAmount?: number;
          startedAtMs?: number | null;
        };
        if (saved.target && BOOK_ODDS_TARGETS.includes(saved.target)) setTarget(saved.target);
        if (saved.startStake) setStartStake(saved.startStake);
        if (saved.maxRolls) setMaxRolls(saved.maxRolls);
        if (saved.targetAmount) setTargetAmount(saved.targetAmount);
        if (saved.startedAtMs) setStartedAtMs(saved.startedAtMs);
      }
    } catch {
      /* ignore */
    }
  }, [providerLabel]);

  useEffect(() => {
    try {
      localStorage.setItem(
        `ace-rollover-${providerLabel}`,
        JSON.stringify({ target, startStake, maxRolls, targetAmount, startedAtMs }),
      );
    } catch {
      /* ignore */
    }
  }, [providerLabel, target, startStake, maxRolls, targetAmount, startedAtMs]);

  const chain = useMemo(() => {
    if (!startedAtMs) return { steps: [] as Array<{
      roundName: string; stake: number; odds: number; status: string; banked: number; nextStake: number;
    }>, bankedTotal: 0, currentStake: startStake, state: "idle" as string };
    const slips = (book100Rounds ?? [])
      .filter(
        (r) =>
          r.variant !== "over35" &&
          (r.targetOdds ?? 0) === target &&
          (Date.parse(r.startTimeIso) || 0) >= startedAtMs,
      )
      .sort((a, b) => (Date.parse(a.startTimeIso) || 0) - (Date.parse(b.startTimeIso) || 0));
    const steps: Array<{ roundName: string; stake: number; odds: number; status: string; banked: number; nextStake: number }> = [];
    let stake = startStake;
    let bankedTotal = 0;
    let state = "running";
    for (const slip of slips) {
      if (steps.length >= maxRolls) { state = "max-rolls"; break; }
      if (slip.status === "won") {
        const payout = Math.round(stake * slip.totalOdds);
        const banked = Math.round(payout / 2);
        bankedTotal += banked;
        const nextStake = payout - banked;
        steps.push({ roundName: slip.roundName, stake, odds: slip.totalOdds, status: "won", banked, nextStake });
        stake = nextStake;
        if (bankedTotal + stake >= targetAmount) { state = "target-hit"; break; }
        if (steps.length >= maxRolls) { state = "max-rolls"; break; }
      } else if (slip.status === "lost") {
        steps.push({ roundName: slip.roundName, stake, odds: slip.totalOdds, status: "lost", banked: 0, nextStake: 0 });
        stake = 0;
        state = "lost";
        break;
      } else {
        steps.push({ roundName: slip.roundName, stake, odds: slip.totalOdds, status: "pending", banked: 0, nextStake: stake });
        state = "waiting";
        break;
      }
    }
    return { steps, bankedTotal, currentStake: stake, state };
  }, [book100Rounds, startedAtMs, target, startStake, maxRolls, targetAmount]);

  const fmt = (n: number) => `₦${n.toLocaleString()}`;

  return (
    <section className="rounded-xl border border-[#2B3139] bg-[#161A1E] p-4 sm:p-5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
      >
        <span className="flex items-center gap-2">
          <Repeat className="size-4 text-[#0ECB81]" />
          <span className="text-sm font-bold text-[#EAECEF]">Rollover</span>
          {startedAtMs ? (
            <span className="rounded bg-[#0ECB81]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0ECB81]">
              {chain.state === "running" || chain.state === "waiting"
                ? `Roll ${chain.steps.length + 1} · ${fmt(chain.currentStake)}`
                : chain.state}
            </span>
          ) : null}
        </span>
        {open ? <ChevronUp className="size-4 text-[#848E9C]" /> : <ChevronDown className="size-4 text-[#848E9C]" />}
      </button>

      {open ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {BOOK_ODDS_TARGETS.map((tgt) => (
              <button
                key={tgt}
                type="button"
                onClick={() => setTarget(tgt)}
                className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-bold ${
                  target === tgt
                    ? "border-[#0ECB81] bg-[#0ECB81] text-[#0B0E11]"
                    : "border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]"
                }`}
              >
                Book {formatBookTargetLabel(tgt)}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <label className="text-[11px] text-[#848E9C]">
              Start stake
              <input type="number" value={startStake} min={100} step={100}
                onChange={(e) => setStartStake(Math.max(100, Number(e.target.value) || 100))}
                className="mt-1 w-full rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2 py-1.5 text-xs text-[#EAECEF]" />
            </label>
            <label className="text-[11px] text-[#848E9C]">
              Max rolls
              <input type="number" value={maxRolls} min={1} max={10}
                onChange={(e) => setMaxRolls(Math.min(10, Math.max(1, Number(e.target.value) || 5)))}
                className="mt-1 w-full rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2 py-1.5 text-xs text-[#EAECEF]" />
            </label>
            <label className="text-[11px] text-[#848E9C]">
              Target stop
              <input type="number" value={targetAmount} min={1000} step={1000}
                onChange={(e) => setTargetAmount(Math.max(1000, Number(e.target.value) || 50000))}
                className="mt-1 w-full rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2 py-1.5 text-xs text-[#EAECEF]" />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!startedAtMs || chain.state === "lost" || chain.state === "max-rolls" || chain.state === "target-hit" ? (
              <button type="button" onClick={() => setStartedAtMs(Date.now())}
                className="cursor-pointer rounded-lg bg-[#0ECB81] px-4 py-2 text-xs font-bold text-[#0B0E11] hover:bg-[#25E096]">
                Start Rollover
              </button>
            ) : (
              <button type="button" onClick={() => setStartedAtMs(null)}
                className="cursor-pointer rounded-lg border border-[#F6465D]/60 px-4 py-2 text-xs font-bold text-[#F6465D] hover:bg-[#F6465D] hover:text-[#0B0E11]">
                Stop &amp; Bank {fmt(chain.bankedTotal + chain.currentStake)}
              </button>
            )}
            <span className="text-[11px] text-[#848E9C]">
              Bank half of every win · loss ends the chain · never chase
            </span>
          </div>

          {startedAtMs ? (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-[#848E9C]">
                Rollover results · banked {fmt(chain.bankedTotal)} · current {fmt(chain.currentStake)}
              </div>
              {chain.steps.length === 0 ? (
                <div className="text-xs text-[#848E9C]">Waiting for the next Book {formatBookTargetLabel(target)} round…</div>
              ) : (
                chain.steps.map((step, i) => (
                  <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2 text-xs">
                    <span className="text-[#EAECEF]">Roll {i + 1} · {step.roundName} · {fmt(step.stake)} @ {step.odds.toFixed(2)}</span>
                    <span className={`font-mono font-bold ${step.status === "won" ? "text-[#0ECB81]" : step.status === "lost" ? "text-[#F6465D]" : "text-[#F0B90B]"}`}>
                      {step.status.toUpperCase()}{step.status === "won" ? ` · banked ${fmt(step.banked)}` : ""}
                    </span>
                  </div>
                ))
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
