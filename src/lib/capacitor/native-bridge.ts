"use client";

import { useSyncExternalStore } from "react";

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

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    SecondBrainNative?: SecondBrainNativePlugin;
  };
}

function getCapacitor(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  return (
    (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor ?? null
  );
}

export function isCapacitorNativeApp(): boolean {
  const cap = getCapacitor();
  if (!cap) return false;
  try {
    return Boolean(cap.isNativePlatform?.());
  } catch {
    return false;
  }
}

const emptySubscribe = () => () => {};

export function useIsCapacitorNativeApp(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => isCapacitorNativeApp(),
    () => false
  );
}

export function getCapacitorPlatform(): "android" | "ios" | "web" {
  const cap = getCapacitor();
  const plat = cap?.getPlatform?.();
  if (plat === "android" || plat === "ios") return plat;
  return "web";
}

export async function launchNativeInstagramSync(options?: {
  pairingToken?: string;
}): Promise<InstagramSyncBridgeResult | null> {
  const cap = getCapacitor();
  const plugin = cap?.Plugins?.SecondBrainNative;
  if (!plugin?.openInstagramSync) {
    return null;
  }

  const serverOrigin =
    typeof window !== "undefined" ? window.location.origin : "";
  const nativeRes = await plugin.openInstagramSync({
    serverOrigin,
    pairingToken: options?.pairingToken,
  });

  const posts = Array.isArray(nativeRes.posts) ? nativeRes.posts : [];
  if (posts.length === 0) {
    return nativeRes;
  }

  // Send captured posts through the authenticated user session in chunks of 50
  let totalInserted = 0;
  let totalDuplicates = 0;
  let totalFailed = 0;

  for (let i = 0; i < posts.length; i += 50) {
    const slice = posts.slice(i, i + 50);
    const res = await fetch("/api/ingest/mobile-sync", {
      method: "POST",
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
        skipped_duplicates: totalDuplicates,
        failed: totalFailed + slice.length,
        message: errJson.error ?? "Failed to ingest captured posts.",
      };
    }
    const json = (await res.json()) as {
      inserted?: number;
      skipped_duplicates?: number;
      failed?: number;
    };
    totalInserted += json.inserted ?? 0;
    totalDuplicates += json.skipped_duplicates ?? 0;
    totalFailed += json.failed ?? 0;
  }

  return {
    discovered: posts.length,
    inserted: totalInserted,
    skipped_duplicates: totalDuplicates,
    failed: totalFailed,
    message: `Synced ${totalInserted} new saved post(s) (${totalDuplicates} already in library).`,
  };
}
