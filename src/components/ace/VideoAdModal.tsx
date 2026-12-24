import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { CheckCircle2, Play, Sparkles, Volume2, VolumeX } from "lucide-react";

interface VideoAdModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRewardEarned: () => void;
  title?: string;
}

const TOTAL_MS = 1600;

export function VideoAdModal({
  open,
  onOpenChange,
  onRewardEarned,
  title = "Sponsored Video Ad",
}: VideoAdModalProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [rewardEarned, setRewardEarned] = useState(false);
  const [muted, setMuted] = useState(true);
  const onRewardRef = useRef(onRewardEarned);
  const onOpenChangeRef = useRef(onOpenChange);
  const completedRef = useRef(false);

  onRewardRef.current = onRewardEarned;
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => {
    if (!open) {
      setElapsedMs(0);
      setRewardEarned(false);
      completedRef.current = false;
      return;
    }

    setElapsedMs(0);
    setRewardEarned(false);
    completedRef.current = false;

    const startedAt = Date.now();
    let finishTimer: number | null = null;

    const tick = window.setInterval(() => {
      const elapsed = Math.min(TOTAL_MS, Date.now() - startedAt);
      setElapsedMs(elapsed);

      if (elapsed >= TOTAL_MS && !completedRef.current) {
        completedRef.current = true;
        window.clearInterval(tick);
        setRewardEarned(true);
        finishTimer = window.setTimeout(() => {
          onRewardRef.current();
          onOpenChangeRef.current(false);
        }, 180);
      }
    }, 50);

    return () => {
      window.clearInterval(tick);
      if (finishTimer) window.clearTimeout(finishTimer);
    };
  }, [open]);

  const progressPercent = Math.min(100, (elapsedMs / TOTAL_MS) * 100);
  const secondsLeft = Math.max(0, (TOTAL_MS - elapsedMs) / 1000).toFixed(1);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm overflow-hidden border-border bg-card p-0 text-foreground shadow-2xl">
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">
          Short sponsored unlock playing for 1.6 seconds before opening your VIP prediction.
        </DialogDescription>

        {/* Top Header */}
        <div className="flex items-center justify-between border-b border-border bg-secondary/40 px-4 py-2.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Sponsored Unlock
          </span>
          <button
            type="button"
            onClick={() => setMuted(!muted)}
            className="flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
            <span>{muted ? "Unmute" : "Muted"}</span>
          </button>
        </div>

        {/* Video Player Display */}
        <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-background">
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-emerald-950/50 via-background to-slate-950 p-6 text-center">
            <div className="relative mb-3 flex size-14 items-center justify-center rounded-xl border border-primary/40 bg-primary/15">
              <Play className="ml-1 size-7 text-primary" />
              <Sparkles className="absolute -right-1 -top-1 size-4 text-gold" />
            </div>
            <h4 className="font-display text-base font-bold text-foreground">
              ACE TRADING VIP UNLOCK
            </h4>
            <p className="mt-1 max-w-[240px] text-xs text-muted-foreground">
              Opening high-conviction pick & Correct Score
            </p>
          </div>

          {/* Countdown Overlay */}
          <div className="absolute right-3 top-3 rounded-md border border-border bg-background/90 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-foreground">
            {rewardEarned ? (
              <span className="flex items-center gap-1 text-emerald-400">
                <CheckCircle2 className="size-3.5" /> Unlocked
              </span>
            ) : (
              `Opening in ${secondsLeft}s`
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="h-1.5 w-full bg-secondary">
          <div
            className="h-full bg-gradient-to-r from-gold to-primary transition-[width] duration-75 ease-linear"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* Bottom Status */}
        <div className="bg-card px-4 py-3 text-center">
          <p className="text-xs text-muted-foreground">
            {rewardEarned
              ? "Opening VIP prediction now…"
              : "Loading sponsored unlock… prediction opens automatically."}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
