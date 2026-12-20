"use client";

import { useEffect, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";

export interface CapturedMobilePost {
  shortcode?: string;
  source_platform?: string;
  url: string;
  post_type?: "image" | "carousel" | "reel" | null;
  author_handle?: string | null;
  caption?: string | null;
  saved_collection?: string | null;
  thumbnail_url?: string | null;
  status?: "captured" | "needs_detail" | "failed";
  media?: Array<{
    kind: "image" | "video" | "thumbnail";
    source_url: string;
    mime_type?: string | null;
    position?: number;
  }>;
  metadata?: Record<string, unknown>;
}

export interface InstagramSyncBridgeResult {
  started?: boolean;
  discovered?: number;
  inserted?: number;
  updated_existing?: number;
  skipped_duplicates?: number;
  failed?: number;
  cancelled?: boolean;
  message?: string;
  posts?: CapturedMobilePost[];
}

interface SecondBrainNativePlugin {
  openInstagramSync?: (options: {
    serverOrigin: string;
    pairingToken?: string;
  }) => Promise<InstagramSyncBridgeResult>;
  getPlatformInfo?: () => Promise<{ platform: string; native: boolean }>;
}

interface CapacitorWindowGlobal {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      SecondBrainNative?: SecondBrainNativePlugin;
    };
  };
  androidBridge?: unknown;
  webkit?: {
    messageHandlers?: {
      bridge?: unknown;
    };
  };
}

const RegisteredSecondBrainNative = registerPlugin<SecondBrainNativePlugin>(
  "SecondBrainNative"
);

function getWindowGlobal(): CapacitorWindowGlobal | null {
  if (typeof window === "undefined") return null;
  return window as unknown as CapacitorWindowGlobal;
}

export function isCapacitorNativeApp(): boolean {
  const win = getWindowGlobal();
  if (!win) return false;

  try {
    if (Capacitor.isNativePlatform()) {
      return true;
    }
  } catch {
    // ignore and check global bridge directly
  }

  try {
    if (win.Capacitor?.isNativePlatform?.()) {
      return true;
    }
  } catch {
    // ignore
  }

  // Fallback: detect raw WebView native bridge objects injected before or after hydration
  return Boolean(win.androidBridge || win.webkit?.messageHandlers?.bridge);
}

export function useIsCapacitorNativeApp(): boolean {
  const [isNative, setIsNative] = useState(false);

  useEffect(() => {
    const syncState = () => {
      setIsNative(isCapacitorNativeApp());
    };

    syncState();
    document.addEventListener("deviceready", syncState);
    const t1 = window.setTimeout(syncState, 150);
    const t2 = window.setTimeout(syncState, 600);

    return () => {
      document.removeEventListener("deviceready", syncState);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  return isNative;
}

export function getCapacitorPlatform(): "android" | "ios" | "web" {
  try {
    const plat = Capacitor.getPlatform();
    if (plat === "android" || plat === "ios") return plat;
  } catch {
    // ignore
  }
  const win = getWindowGlobal();
  if (win?.androidBridge) return "android";
  if (win?.webkit?.messageHandlers?.bridge) return "ios";
  return "web";
}

function getNativePlugin(): SecondBrainNativePlugin | null {
  const win = getWindowGlobal();
  if (win?.Capacitor?.Plugins?.SecondBrainNative?.openInstagramSync) {
    return win.Capacitor.Plugins.SecondBrainNative;
  }
  if (isCapacitorNativeApp() && RegisteredSecondBrainNative?.openInstagramSync) {
    return RegisteredSecondBrainNative;
  }
  return null;
}

export async function launchNativeInstagramSync(options?: {
  pairingToken?: string;
  onProgress?: (status: string) => void;
}): Promise<InstagramSyncBridgeResult | null> {
  const plugin = getNativePlugin();
  if (!plugin?.openInstagramSync) {
    return {
      cancelled: true,
      discovered: 0,
      message:
        "Native Capacitor plugin (SecondBrainNative) is not available in this WebView.",
    };
  }

  const serverOrigin =
    typeof window !== "undefined" ? window.location.origin : "";
  let nativeRes: InstagramSyncBridgeResult;
  try {
    nativeRes = await plugin.openInstagramSync({
      serverOrigin,
      pairingToken: options?.pairingToken,
    });
  } catch (err) {
    return {
      cancelled: false,
      discovered: 0,
      failed: 1,
      message:
        err instanceof Error
          ? err.message
          : "Native Instagram sync returned an error.",
    };
  }

  const posts = Array.isArray(nativeRes.posts) ? nativeRes.posts : [];
  if (posts.length === 0) {
    if (nativeRes.message) {
      fetch("/api/ingest/mobile-sync", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ diagOnly: true, message: nativeRes.message }),
      }).catch(() => {});
    }
    return nativeRes;
  }

  // Send captured posts through the authenticated user session in chunks of 50
  let totalInserted = 0;
  let totalUpdated = 0;
  let totalDuplicates = 0;
  let totalFailed = 0;
  const totalBatches = Math.ceil(posts.length / 50);

  for (let i = 0; i < posts.length; i += 50) {
    const batchNum = Math.floor(i / 50) + 1;
    options?.onProgress?.(
      `Saving ${posts.length} captured item(s) (batch ${batchNum}/${totalBatches})...`
    );
    const slice = posts.slice(i, i + 50);
    const res = await fetch("/api/ingest/mobile-sync", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ posts: slice }),
    });
    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as {
        error?: string;
      };
      return {
        ...nativeRes,
        discovered: posts.length,
        inserted: totalInserted,
        updated_existing: totalUpdated,
        skipped_duplicates: totalDuplicates,
        failed: totalFailed + slice.length,
        message:
          errJson.error ??
          `Failed to ingest captured posts (HTTP ${res.status}).`,
      };
    }
    const json = (await res.json()) as {
      inserted?: number;
      updated_existing?: number;
      skipped_duplicates?: number;
      failed?: number;
    };
    totalInserted += json.inserted ?? 0;
    totalUpdated += json.updated_existing ?? 0;
    totalDuplicates += json.skipped_duplicates ?? 0;
    totalFailed += json.failed ?? 0;
  }

  return {
    ...nativeRes,
    discovered: posts.length,
    inserted: totalInserted,
    updated_existing: totalUpdated,
    skipped_duplicates: totalDuplicates,
    failed: totalFailed,
    message: `Synced ${totalInserted} new item(s)${totalUpdated ? `, updated ${totalUpdated} existing` : ""} (${totalDuplicates} already saved${totalFailed ? `, ${totalFailed} failed` : ""}).`,
  };
}
