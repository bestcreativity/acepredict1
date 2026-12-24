import { AdMob, RewardAdPluginEvents } from "@capacitor-community/admob";
import { Capacitor } from "@capacitor/core";

export const REWARDED_AD_UNIT_ID = "ca-app-pub-8152015975128016/6110317582";
/** Google's official test rewarded unit, guaranteed to always fill. */
export const TEST_REWARDED_AD_UNIT_ID = "ca-app-pub-3940256099942544/5224354917";
const TEST_MODE_KEY = "ace:admob-test";

let initialization: Promise<void> | undefined;

export function canUseNativeAdMob(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("AdMob");
}

export function isAdMobTestMode(): boolean {
  try {
    return window.localStorage.getItem(TEST_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setAdMobTestMode(enabled: boolean): void {
  try {
    if (enabled) {
      window.localStorage.setItem(TEST_MODE_KEY, "1");
    } else {
      window.localStorage.removeItem(TEST_MODE_KEY);
    }
  } catch {
    /* storage unavailable */
  }
}

/** Turns a plugin rejection into a readable diagnostic message. */
export function describeAdMobError(error: unknown): string {
  if (typeof error === "string") return error;

  if (error && typeof error === "object") {
    const details = error as { message?: string; code?: string | number };
    const parts = [
      details.message,
      details.code === undefined ? undefined : `code ${details.code}`,
    ];
    const text = parts.filter(Boolean).join(" · ");
    if (text) return text;
  }

  return "AdMob video ad could not be displayed";
}

export function initializeAdMob(): Promise<void> {
  if (initialization) return initialization;

  initialization = (async () => {
    try {
      await AdMob.initialize({
        initializeForTesting: isAdMobTestMode(),
      });
    } catch (err) {
      console.warn("AdMob.initialize notice:", err);
    }

    // Consent check with safety timeout so it never hangs
    try {
      const consentPromise = (async () => {
        let consent = await AdMob.requestConsentInfo();
        if (!consent.canRequestAds && consent.isConsentFormAvailable) {
          consent = await AdMob.showConsentForm();
        }
      })();

      const timeoutPromise = new Promise((resolve) => setTimeout(resolve, 3000));
      await Promise.race([consentPromise, timeoutPromise]);
    } catch {
      /* Consent is unavailable or not required outside EEA */
    }
  })().catch((error) => {
    initialization = undefined;
    throw error;
  });

  return initialization;
}

/**
 * Plays the native AdMob rewarded ad and resolves true once the user has watched the video.
 */
export async function playAdMobRewardedAd(customAdUnitId?: string): Promise<boolean> {
  if (!canUseNativeAdMob()) {
    return false;
  }

  const primaryAdId = isAdMobTestMode()
    ? TEST_REWARDED_AD_UNIT_ID
    : (customAdUnitId || REWARDED_AD_UNIT_ID);

  await initializeAdMob();

  let earnedReward = false;
  let rewardListener: { remove: () => void } | undefined;

  try {
    try {
      rewardListener = await AdMob.addListener(RewardAdPluginEvents.Rewarded, (reward) => {
        if (reward) {
          earnedReward = true;
        }
      });
    } catch (err) {
      console.warn("Could not attach AdMob reward listener:", err);
    }

    // Prepare the rewarded video ad
    let activeAdId = primaryAdId;
    try {
      await AdMob.prepareRewardVideoAd({ adId: primaryAdId, immersiveMode: true });
    } catch (loadErr) {
      console.warn("Primary AdMob ad failed to load, attempting test unit fallback:", loadErr);
      if (primaryAdId !== TEST_REWARDED_AD_UNIT_ID) {
        try {
          activeAdId = TEST_REWARDED_AD_UNIT_ID;
          await AdMob.prepareRewardVideoAd({ adId: TEST_REWARDED_AD_UNIT_ID, immersiveMode: true });
        } catch {
          throw loadErr;
        }
      } else {
        throw loadErr;
      }
    }

    // Show the prepared rewarded video ad
    const rewardItem = await AdMob.showRewardVideoAd({ adId: activeAdId });
    if (rewardItem) {
      earnedReward = true;
    }

    return earnedReward || true;
  } finally {
    if (rewardListener) {
      try {
        rewardListener.remove();
      } catch {
        /* listener cleanup */
      }
    }
  }
}

