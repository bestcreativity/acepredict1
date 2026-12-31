import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const BangLabWorkspace = lazy(() =>
  import("@/components/trading/BangLabWorkspace").then((m) => ({
    default: m.BangLabWorkspace,
  })),
);

function BangLabRoute() {
  return (
    <Suspense fallback={null}>
      <BangLabWorkspace />
    </Suspense>
  );
}

export const Route = createFileRoute("/bang-lab")({
  head: () => ({
    meta: [
      { title: "BANG LAB — Fast V-Football | ACE TRADING" },
      {
        name: "description",
        content:
          "Fast ~3.7-minute virtual football rounds across 8 leagues with live kickoff countdowns, full market calibration, and fair Win/Loss probabilities.",
      },
    ],
  }),
  component: BangLabRoute,
});
