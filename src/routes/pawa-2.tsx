import { createFileRoute } from "@tanstack/react-router";
import { Pawa2Workspace } from "@/components/trading/Pawa2Workspace";

export const Route = createFileRoute("/pawa-2")({
  head: () => ({
    meta: [
      { title: "PAWA 2 — Virtual League | ACE TRADING" },
      {
        name: "description",
        content:
          "Live status, feed access check, and Kiron Virtual League lobby links for game 127243.",
      },
    ],
  }),
  component: Pawa2Workspace,
});
