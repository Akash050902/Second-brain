"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { HardDriveDownload, Trash2 } from "lucide-react";

export interface MediaCounts {
  pending: number;
  downloaded: number;
  failed: number;
  cleaned: number;
}

export function MediaSyncControls({ initialCounts }: { initialCounts: MediaCounts }) {
  const router = useRouter();
  const [counts, setCounts] = useState<MediaCounts>(initialCounts);
  const [busy, setBusy] = useState<"sync" | "cleanup" | null>(null);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSyncMedia() {
    setBusy("sync");
    setError(null);
    setResultMsg(null);
    try {
      const res = await fetch("/api/media/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: 30 }),
      });
      const json = (await res.json()) as {
        postsProcessed?: number;
        downloaded?: number;
        failed?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Media sync failed.");
        return;
      }
      setResultMsg(
        `Processed ${json.postsProcessed ?? 0} post(s): ${json.downloaded ?? 0} downloaded, ${json.failed ?? 0} failed.`
      );
      setCounts((prev) => ({
        ...prev,
        downloaded: prev.downloaded + (json.downloaded ?? 0),
        pending: Math.max(0, prev.pending - (json.downloaded ?? 0)),
      }));
      router.refresh();
    } catch {
      setError("Network error while syncing media.");
    } finally {
      setBusy(null);
    }
  }

  async function handleCleanup() {
    setBusy("cleanup");
    setError(null);
    setResultMsg(null);
    try {
      const res = await fetch("/api/media/cleanup", { method: "POST" });
      const json = (await res.json()) as {
        cleanedTemporaryVideos?: number;
        removedOrphanedFiles?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Cleanup failed.");
        return;
      }
      setResultMsg(
        `Cleanup finished: ${json.cleanedTemporaryVideos ?? 0} temporary video(s) cleaned, ${json.removedOrphanedFiles ?? 0} orphaned file(s) removed.`
      );
      router.refresh();
    } catch {
      setError("Network error during storage cleanup.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-zinc-100">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900">
            Media Storage Pipeline
          </h2>
          <p className="text-xs text-zinc-500">
            Archive pending/failed media URLs into private Supabase Storage and clean up temporary/orphaned files.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleSyncMedia}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
          >
            <HardDriveDownload className="h-3.5 w-3.5" />
            <span>
              {busy === "sync" ? "Downloading..." : "Download Pending Media"}
            </span>
          </button>

          <button
            type="button"
            onClick={handleCleanup}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>
              {busy === "cleanup" ? "Cleaning..." : "Run Storage Cleanup"}
            </span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
        <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
          <div className="text-[11px] text-zinc-500">Pending</div>
          <div className="text-lg font-semibold text-zinc-900 font-mono">
            {counts.pending}
          </div>
        </div>
        <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
          <div className="text-[11px] text-zinc-500">Downloaded</div>
          <div className="text-lg font-semibold text-emerald-700 font-mono">
            {counts.downloaded}
          </div>
        </div>
        <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
          <div className="text-[11px] text-zinc-500">Failed / Expired</div>
          <div className="text-lg font-semibold text-red-600 font-mono">
            {counts.failed}
          </div>
        </div>
        <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
          <div className="text-[11px] text-zinc-500">Cleaned Temp</div>
          <div className="text-lg font-semibold text-zinc-700 font-mono">
            {counts.cleaned}
          </div>
        </div>
      </div>

      {resultMsg ? (
        <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {resultMsg}
        </p>
      ) : null}

      {error ? (
        <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
