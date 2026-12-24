import { createFileRoute } from "@tanstack/react-router";
import { BangLabWorkspace } from "@/components/trading/BangLabWorkspace";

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
  component: BangLabWorkspace,
});
