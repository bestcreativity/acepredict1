import { createFileRoute } from "@tanstack/react-router";
import { BjaLabWorkspace } from "@/components/trading/BjaLabWorkspace";

export const Route = createFileRoute("/bja-lab")({
  head: () => ({
    meta: [
      { title: "BJA LAB — eSoccer & eBasketball H2H | ACE TRADING" },
      {
        name: "description",
        content:
          "Live fast ~4-minute EA Sports FC eSoccer H2H GG League and NBA2K eBasketball H2H GG League with real open prices, fair Win/Loss probabilities, and saved results.",
      },
    ],
  }),
  component: BjaLabWorkspace,
});
