import { type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Clock, Cpu, Globe, Layers, Radio, Shield, Zap } from "lucide-react";
import { PWAInstallButton } from "@/components/pwa/PWAInstallControls";

export type AppNavRoute =
  | "virtual-desk"
  | "pawa-2"
  | "spv-lab"
  | "spv-lab-1"
  | "bja-lab"
  | "bang-lab"
  | "betgram";

interface TradingHeaderProps {
  activeRoute: AppNavRoute;
  primaryAction?: ReactNode;
}

const NAV_ITEMS: Array<{
  id: AppNavRoute;
  to:
    | "/virtual-desk"
    | "/pawa-2"
    | "/spv-lab"
    | "/spv-lab-1"
    | "/bja-lab"
    | "/bang-lab"
    | "/betgram";
  label: string;
  mobileLabel: string;
}> = [
  { id: "virtual-desk", to: "/virtual-desk", label: "VIRTUAL LAB", mobileLabel: "Virtual" },
  { id: "pawa-2", to: "/pawa-2", label: "PAWA 2", mobileLabel: "Pawa 2" },
  { id: "spv-lab", to: "/spv-lab", label: "SPV LAB", mobileLabel: "SPV" },
  { id: "spv-lab-1", to: "/spv-lab-1", label: "SPV LAB-1", mobileLabel: "SPV-1" },
  { id: "bja-lab", to: "/bja-lab", label: "BJA LAB", mobileLabel: "BJA" },
  { id: "bang-lab", to: "/bang-lab", label: "BANG LAB", mobileLabel: "Bang" },
  { id: "betgram", to: "/betgram", label: "BG LIVE", mobileLabel: "BG" },
];

export function TradingHeader({ activeRoute, primaryAction }: TradingHeaderProps) {
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-[#2B3139] bg-[#0B0E11]/95 backdrop-blur-md">
        <div className="mx-auto flex h-[52px] max-w-[1480px] items-center justify-between gap-4 px-3.5 sm:px-6 lg:h-auto lg:py-2.5">
          {/* Zone 1: Wordmark */}
          <Link
            to="/virtual-desk"
            className="group flex shrink-0 items-center gap-2 whitespace-nowrap"
          >
            <span className="inline-flex size-7 items-center justify-center rounded bg-[#F0B90B] text-[#0B0E11] shadow-xs">
              <svg
                viewBox="0 0 24 24"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 17V9" />
                <path d="M12 19V5" />
                <path d="M19 15V7" />
              </svg>
            </span>
            <span className="flex items-baseline gap-2">
              <span className="font-display text-base font-bold tracking-tight text-[#EAECEF]">
                ACE TRADING
              </span>
              <span className="hidden font-mono text-[10px] font-semibold tracking-wider text-[#F0B90B] sm:inline">
                LIVE LABS
              </span>
            </span>
          </Link>

          {/* Zone 2: Desktop Single-line Navigation */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-6 text-[11px] font-semibold tracking-wide lg:flex"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = item.id === activeRoute;
              return (
                <Link
                  key={item.id}
                  to={item.to}
                  className={`relative shrink-0 whitespace-nowrap py-2 transition-colors ${
                    isActive
                      ? "text-[#EAECEF]"
                      : "text-[#848E9C] hover:text-[#EAECEF]"
                  }`}
                >
                  <span>{item.label}</span>
                  {isActive ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-[11px] h-[2px] bg-[#F0B90B]"
                    />
                  ) : null}
                </Link>
              );
            })}
          </nav>

          {/* Zone 3: Primary Action */}
          <div className="flex shrink-0 items-center gap-2">
            <div className="lg:hidden">
              <PWAInstallButton variant="compact" />
            </div>
            {primaryAction}
          </div>
        </div>
      </header>

      {/* Fixed Smartphone Bottom Tab Bar */}
      <nav
        aria-label="Mobile bottom navigation"
        className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-[#2B3139] bg-[#0B0E11]/95 backdrop-blur-md lg:hidden"
      >
        <div className="flex h-[60px] items-stretch overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const isActive = item.id === activeRoute;
            const Icon =
              item.id === "virtual-desk"
                ? Clock
                : item.id === "pawa-2"
                  ? Shield
                  : item.id === "spv-lab"
                    ? Cpu
                    : item.id === "spv-lab-1"
                      ? Layers
                      : item.id === "bja-lab"
                        ? Radio
                        : item.id === "bang-lab"
                          ? Zap
                          : Globe;
            return (
              <Link
                key={item.id}
                to={item.to}
                className={`relative flex min-w-[54px] flex-1 shrink-0 flex-col items-center justify-center gap-1 transition-colors ${
                  isActive
                    ? "text-[#F0B90B]"
                    : "text-[#848E9C] hover:text-[#EAECEF]"
                }`}
              >
                {isActive ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-5 top-0 h-[2px] rounded-b bg-[#F0B90B]"
                  />
                ) : null}
                <Icon className="size-5" />
                <span className="font-mono text-[10px] font-semibold tracking-tight">
                  {item.mobileLabel}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
