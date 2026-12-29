import type { IncomingMessage, ServerResponse } from "node:http";
import { createApiApp } from "../server/api-app.ts";

const app = createApiApp();

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  const url = req.url || "/";
  if (url !== "/api" && !url.startsWith("/api/") && !url.startsWith("/api?")) {
    req.url = `/api${url.startsWith("/") ? url : `/${url}`}`;
  }
  (app as unknown as (request: IncomingMessage, response: ServerResponse) => void)(req, res);
}
