import { createFileRoute } from "@tanstack/react-router";
import { VirtualDeskWorkspace } from "@/components/trading/VirtualDeskWorkspace";

export const Route = createFileRoute("/virtual-desk")({
  component: VirtualDeskWorkspace,
});
