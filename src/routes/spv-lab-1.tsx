import { createFileRoute } from "@tanstack/react-router";
import { SpvLab1Workspace } from "@/components/trading/SpvLab1Workspace";

export const Route = createFileRoute("/spv-lab-1")({
  head: () => ({
    meta: [
      { title: "SPV LAB-1 — Virtual eComp & eSoccer | ACE TRADING" },
      {
        name: "description",
        content:
          "Live SportyBet Virtual eComp and eSoccer rounds with kickoff countdowns, persistent HT/FT collector, and fair Win/Loss probabilities.",
      },
    ],
  }),
  component: SpvLab1Workspace,
});
