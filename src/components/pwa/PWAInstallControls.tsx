import { useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Check, Copy, Download, Smartphone, WifiOff, X } from "lucide-react";
import { usePWAInstall } from "@/lib/usePWAInstall";
import { useOnlineStatus } from "@/lib/useOnlineStatus";

interface PWAInstallButtonProps {
  variant?: "compact" | "drawer";
}

export function PWAInstallButton({ variant = "compact" }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Hide inside native shell or when already launched from Home Screen in standalone mode
  if (isInstalled || Capacitor.isNativePlatform()) {
    return null;
  }

  const appUrl =
    typeof window !== "undefined" ? `${window.location.origin}/dropping-odds` : "";

  const handleCopyUrl = async () => {
    if (!appUrl) return;
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleTrigger = async () => {
    if (isInstallable) {
      const ok = await install();
      if (!ok) setShowGuide(true);
      return;
    }
    setShowGuide(true);
  };

  const buttonNode =
    variant === "drawer" ? (
      <button
        type="button"
        onClick={() => void handleTrigger()}
        className="flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#F0B90B]/35 bg-[#F0B90B]/10 px-3.5 py-2.5 text-left transition-colors hover:bg-[#F0B90B]/15"
      >
        <div className="flex items-center gap-3">
          <span className="inline-flex size-9 items-center justify-center rounded-lg border border-[#F0B90B]/40 bg-[#F0B90B]/15 text-[#F0B90B]">
            {isInstallable ? (
              <Download className="size-4" />
            ) : (
              <Smartphone className="size-4" />
            )}
          </span>
          <div>
            <div className="font-mono text-xs font-bold tracking-wide text-[#F0B90B]">
              {isInstallable ? "Install App on Phone" : "Add to Phone Home Screen"}
            </div>
            <div className="text-[11px] text-[#848E9C]">
              Open anytime like a native app without your laptop
            </div>
          </div>
        </div>
      </button>
    ) : (
      <button
        type="button"
        onClick={() => void handleTrigger()}
        title={isInstallable ? "Install ACE TRADING App" : "Save app to your phone"}
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded border border-[#2B3139] bg-[#161A1E] px-2.5 font-mono text-[11px] font-semibold text-[#EAECEF] transition-colors hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
      >
        {isInstallable ? (
          <Download className="size-3.5 text-[#F0B90B]" />
        ) : (
          <Smartphone className="size-3.5 text-[#F0B90B]" />
        )}
        <span className="hidden sm:inline">
          {isInstallable ? "Install App" : "Phone App"}
        </span>
      </button>
    );

  return (
    <>
      {buttonNode}

      {showGuide ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Install ACE TRADING on your phone"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-xs sm:items-center"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#2B3139] bg-[#161A1E] p-5 text-[#EAECEF] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex size-9 items-center justify-center rounded-lg bg-[#F0B90B]/15 text-[#F0B90B]">
                  <Smartphone className="size-5" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-[#EAECEF]">
                    Save ACE TRADING to Phone
                  </h3>
                  <p className="text-[11px] text-[#848E9C]">
                    Free 24/7 phone access, even with laptop off
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install guide"
                className="inline-flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-lg border border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]"
              >
                <X className="size-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3.5 text-xs text-[#EAECEF]">
                <li>
                  1. Open this app link in <strong>Safari</strong> on your iPhone.
                </li>
                <li>
                  2. Tap the <strong>Share</strong> icon in the bottom toolbar.
                </li>
                <li>
                  3. Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-2 rounded-lg border border-[#2B3139] bg-[#0B0E11] p-3.5 text-xs text-[#EAECEF]">
                <li>
                  1. Open your published app link in <strong>Chrome</strong> on your phone.
                </li>
                <li>
                  2. Tap the <strong>⋮ Menu</strong> in the top-right corner.
                </li>
                <li>
                  3. Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.
                </li>
              </ol>
            )}

            {appUrl ? (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
                <span className="truncate font-mono text-[11px] text-[#848E9C]">
                  {appUrl}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl()}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-[#2B3139] bg-[#161A1E] px-2 py-1 font-mono text-[11px] font-semibold text-[#F0B90B] hover:border-[#F0B90B]"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="size-3 text-[#0ECB81]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" />
                      <span>Copy Link</span>
                    </>
                  )}
                </button>
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 min-h-[44px] w-full cursor-pointer rounded-lg bg-[#F0B90B] py-2 font-mono text-xs font-bold text-[#0B0E11] hover:bg-[#FCD535]"
            >
              Done
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-[70px] left-3.5 z-50 flex items-center gap-2 rounded-lg border border-[#F0B90B]/40 bg-[#161A1E] px-3 py-2 font-mono text-xs font-semibold text-[#F0B90B] shadow-xl lg:bottom-4"
    >
      <WifiOff className="size-3.5" />
      <span>Offline Mode — Cached shell loaded</span>
    </div>
  );
}
