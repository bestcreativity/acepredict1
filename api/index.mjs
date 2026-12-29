// @ts-nocheck
import { createApiApp } from "./_server.mjs";

let cachedApp = null;
let initError = null;

function getApp() {
  if (cachedApp) return cachedApp;
  if (initError) throw initError;
  try {
    cachedApp = createApiApp();
    return cachedApp;
  } catch (error) {
    initError = error instanceof Error ? error : new Error(String(error));
    throw initError;
  }
}

export default function handler(req, res) {
  const url = req.url || "/";
  if (url !== "/api" && !url.startsWith("/api/") && !url.startsWith("/api?")) {
    req.url = `/api${url.startsWith("/") ? url : `/${url}`}`;
  }
  try {
    const app = getApp();
    return app(req, res);
  } catch (error) {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(
        JSON.stringify({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
}
