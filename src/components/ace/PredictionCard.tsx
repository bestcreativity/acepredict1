import { useEffect, useState } from "react";
import { CalendarClock, Clock, Lock, PlayCircle, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { unlock, type Prediction } from "@/lib/ace";
import { canUseNativeAdMob, describeAdMobError, playAdMobRewardedAd } from "@/lib/admob";
import { playRewardedAd } from "@/lib/rewarded-ad";
import { VideoAdModal } from "./VideoAdModal";

const PENDING_AD_KEY = "ace:pending-ad";

function ConfidenceBadge({ value }: { value: number }) {
  const strong = value >= 80;
  return (
    <span
      className={
        "rounded-full px-2.5 py-1 text-[11px] font-semibold tracking-wide " +
        (strong
          ? "bg-neon/15 text-neon ring-1 ring-neon/40"
          : "bg-muted text-muted-foreground ring-1 ring-border")
      }
    >
      {value}% CONFIDENCE
    </span>
  );
}

export function PredictionCard({
  prediction,
  unlocked,
  onUnlocked,
}: {
  prediction: Prediction;
  unlocked: boolean;
  onUnlocked: (id: string) => void;
}) {
  const [openingAd, setOpeningAd] = useState(false);
  const [playingAd, setPlayingAd] = useState(false);
  const [showVideoModal, setShowVideoModal] = useState(false);
  const locked = !unlocked;

  useEffect(() => {
    function completePendingAd() {
      try {
        const raw = window.localStorage.getItem(PENDING_AD_KEY);
        if (!raw) return;
        const pending = JSON.parse(raw) as { id: string; openedAt: number };
        if (pending.id !== prediction.id || Date.now() - pending.openedAt < 750) return;
        window.localStorage.removeItem(PENDING_AD_KEY);
        unlock(prediction.id);
        onUnlocked(prediction.id);
        setOpeningAd(false);
        toast.success("Pick unlocked! 🎉");
      } catch {
        window.localStorage.removeItem(PENDING_AD_KEY);
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === "visible") completePendingAd();
    }

    completePendingAd();
    window.addEventListener("focus", completePendingAd);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", completePendingAd);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [onUnlocked, prediction.id]);

  function completeUnlock() {
    unlock(prediction.id);
    onUnlocked(prediction.id);
    toast.success("Pick unlocked! 🎉");
  }

  function openAdLink() {
    if (prediction.adUrl) {
      setOpeningAd(true);
      window.localStorage.setItem(
        PENDING_AD_KEY,
        JSON.stringify({ id: prediction.id, openedAt: Date.now() }),
      );

      const adWindow = window.open(prediction.adUrl, "_blank");
      if (adWindow) {
        adWindow.opener = null;
      } else {
        window.location.assign(prediction.adUrl);
      }
      return;
    }

    // If no external direct ad url is configured, show the built-in video ad modal
    setShowVideoModal(true);
  }

  async function watchAd() {
    if (openingAd || playingAd) return;
    setPlayingAd(true);

    try {
      // 1. Try Native AdMob if running inside the Android APK
      if (canUseNativeAdMob()) {
        try {
          const success = await playAdMobRewardedAd();
          if (success) {
            completeUnlock();
            return;
          }
        } catch (error) {
          console.warn("Native AdMob error:", error);
          const errorMsg = describeAdMobError(error);
          // Only show error if not fallback-able
          if (!prediction.adZoneId && !prediction.adUrl) {
            // Show fallback video ad modal
            setShowVideoModal(true);
            return;
          }
          toast.error(`AdMob note: ${errorMsg}`);
        }
      }

      // 2. Try Monetag Rewarded Zone if configured
      if (prediction.adZoneId) {
        try {
          await playRewardedAd(prediction.adZoneId);
          completeUnlock();
          return;
        } catch (zoneErr) {
          console.warn("Rewarded zone failed:", zoneErr);
        }
      }

      // 3. Try external ad URL or fallback video modal
      if (prediction.adUrl) {
        openAdLink();
      } else {
        setShowVideoModal(true);
      }
    } finally {
      setPlayingAd(false);
    }
  }

  if (!prediction.published) {
    return (
      <article className="surface-card flex min-h-44 flex-col items-center justify-center gap-3 p-5 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-gold/10 ring-1 ring-gold/30">
          <CalendarClock className="size-6 text-gold" />
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            Prediction {prediction.slot}
          </p>
          <h3 className="mt-1 font-display text-lg font-semibold">Game Coming Soon</h3>
          <p className="mt-1 text-xs text-muted-foreground">A new premium pick will appear here.</p>
        </div>
      </article>
    );
  }

  return (
    <article className="surface-card relative min-w-0 overflow-hidden p-3.5 shadow-[0_20px_40px_-30px_rgba(0,0,0,0.9)] sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2 sm:items-center sm:gap-3">
        <div className="min-w-0 flex-1 text-[11px] uppercase tracking-[0.12em] text-muted-foreground sm:tracking-[0.14em]">
          <span>{prediction.league}</span>
        </div>
        <span className="flex shrink-0 items-center gap-1 rounded-full bg-gold/15 px-2.5 py-1 text-[11px] font-bold text-gold ring-1 ring-gold/40">
          <Sparkles className="size-3" /> PREMIUM
        </span>
      </div>

      <div className={locked ? "mt-3 select-none blur-[7px]" : "mt-3"}>
        <h3 className="break-words font-display text-base font-semibold leading-tight sm:text-lg">
          {prediction.teamA} <span className="text-muted-foreground">vs</span> {prediction.teamB}
        </h3>
        <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Clock className="size-3.5" /> Kickoff {prediction.kickoff}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/60 px-3 py-2.5 sm:gap-3">
          <span className="min-w-0 break-words font-display text-sm font-semibold text-neon">
            {prediction.tip} @ {prediction.odds}
          </span>
          <ConfidenceBadge value={prediction.confidence} />
        </div>

        {prediction.slipImage ? (
          <img
            src={prediction.slipImage}
            alt={`Trading slip for ${prediction.teamA} vs ${prediction.teamB}`}
            loading="lazy"
            className="mt-3 max-h-44 w-full rounded-lg object-cover"
          />
        ) : null}
      </div>

      {locked ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/55 px-4 text-center backdrop-blur-[2px]">
          <div className="flex size-11 items-center justify-center rounded-full bg-gold/15 ring-1 ring-gold/50">
            <Lock className="size-5 text-gold" />
          </div>
          <p className="text-xs text-muted-foreground">Premium pick locked</p>
          <Button
            variant="hero"
            size="sm"
            className="h-auto max-w-full whitespace-normal py-2 text-center leading-tight cursor-pointer"
            onClick={watchAd}
            disabled={openingAd || playingAd}
          >
            <PlayCircle className="size-4" />
            {playingAd
              ? "STARTING VIDEO AD…"
              : openingAd
                ? "RETURN AFTER WATCHING"
                : "WATCH AD TO UNLOCK PICK"}
          </Button>
        </div>
      ) : null}

      <VideoAdModal
        open={showVideoModal}
        onOpenChange={setShowVideoModal}
        onRewardEarned={completeUnlock}
        title={`Unlock ${prediction.teamA} vs ${prediction.teamB}`}
      />
    </article>
  );
}
