import { createFileRoute } from "@tanstack/react-router";
import { BetgramWorkspace } from "@/components/trading/BetgramWorkspace";

export const Route = createFileRoute("/betgram")({
  head: () => ({
    meta: [
      { title: "BG Live Feed — betgram.ng Markets | ACE TRADING" },
      {
        name: "description",
        content:
          "Live football prices, league directory, fair Win/Loss probabilities, and virtual status from betgram.ng.",
      },
    ],
  }),
  component: BetgramWorkspace,
});
