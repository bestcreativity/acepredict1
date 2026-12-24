import { StrictMode, useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { getRouter } from "./router";
import { keepAdsBelowContent } from "./lib/ad-placement";
import "./styles.css";

// Automatically clean up any stale Workbox/dev service worker that could serve old cached bundles
if (typeof window !== "undefined" && !Capacitor.isNativePlatform()) {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        for (const r of regs) {
          const url = r.active?.scriptURL || r.installing?.scriptURL || r.waiting?.scriptURL || "";
          if (url.includes("pwa-sw.js") || url.includes("dev-sw")) {
            void r.unregister();
          }
        }
      })
      .catch(() => {});
  }
  if ("caches" in window) {
    caches
      .keys()
      .then((keys) => {
        for (const k of keys) {
          if (k.includes("workbox")) {
            void caches.delete(k);
          }
        }
      })
      .catch(() => {});
  }
}

const container = document.getElementById("root");

if (!container) {
  throw new Error("Root element was not found.");
}

const router = getRouter(false);

export function App() {
  const [showSplash, setShowSplash] = useState(Capacitor.isNativePlatform());
  const [closingSplash, setClosingSplash] = useState(false);

  useEffect(() => {
    const clearGuard = (window as unknown as { __aceClearBootGuard?: () => void })
      .__aceClearBootGuard;
    if (typeof clearGuard === "function") clearGuard();
  }, []);

  useEffect(() => {
    if (!showSplash) return;

    const closeTimer = window.setTimeout(() => setClosingSplash(true), 4700);
    const removeTimer = window.setTimeout(() => setShowSplash(false), 5000);

    return () => {
      window.clearTimeout(closeTimer);
      window.clearTimeout(removeTimer);
    };
  }, [showSplash]);

  return (
    <>
      <RouterProvider router={router} />
      {showSplash ? (
        <div
          className={`app-opening-splash${closingSplash ? " app-opening-splash--closing" : ""}`}
          role="status"
          aria-label="ACE Predict is opening"
        >
          <div className="app-opening-splash__glow" />
          <img
            className="app-opening-splash__icon"
            src="/ace-predict-launch.png"
            alt="ACE Predict"
          />
          <p className="app-opening-splash__message">
            <span>WE DONT GAMBLE,</span>
            <span>WE INVEST</span>
          </p>
        </div>
      ) : null}
    </>
  );
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

try {
  keepAdsBelowContent();
} catch {
  // Never let non-critical DOM positioning break app startup
}
