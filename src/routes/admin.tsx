import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const AdminPage = lazy(() =>
  import("@/components/admin/AdminPage").then((m) => ({ default: m.AdminPage })),
);

function AdminRoute() {
  return (
    <Suspense fallback={null}>
      <AdminPage />
    </Suspense>
  );
}

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Manage Signals — ACE TRADING Admin" },
      { name: "description", content: "Internal admin console for managing ACE TRADING slots." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminRoute,
});

