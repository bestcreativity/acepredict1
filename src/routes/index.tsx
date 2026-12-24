import { createFileRoute } from "@tanstack/react-router";
import { VirtualDeskWorkspace } from "@/components/trading/VirtualDeskWorkspace";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "VIRTUAL LAB — Live HT/FT & Pattern Desk | ACE TRADING" },
      {
        name: "description",
        content:
          "Live virtual football labs with persistent HT/FT history, fair Win/Loss probabilities, and kickoff countdowns.",
      },
    ],
  }),
  component: VirtualDeskWorkspace,
});
