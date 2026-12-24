import { createFileRoute } from "@tanstack/react-router";
import { SpvLabWorkspace } from "@/components/trading/SpvLabWorkspace";

export const Route = createFileRoute("/spv-lab")({
  head: () => ({
    meta: [
      { title: "SPV LAB — S Virtual Football | ACE TRADING" },
      {
        name: "description",
        content:
          "Live S Virtual Football rounds, persistent HT/FT history collector, fair Win/Loss probabilities, and direct Kiron game launcher links.",
      },
    ],
  }),
  component: SpvLabWorkspace,
});
