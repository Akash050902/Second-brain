"use client";

import { useEffect } from "react";

/** Registers the lightweight PWA Service Worker in browser environments. */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const maybeCap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
      .Capacitor;
    if (maybeCap?.isNativePlatform?.()) {
      return;
    }
    if (!("serviceWorker" in navigator)) {
      return;
    }

    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Non-fatal in private browsing or restricted WebViews
    });
  }, []);

  return null;
}
