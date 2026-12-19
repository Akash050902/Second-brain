"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  HardDrive,
  DollarSign,
  Download,
  ShieldCheck,
  Trash2,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import type { SettingsOverviewStats } from "@/lib/settings/overview";

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
  const val = bytes / Math.pow(1024, idx);
  return `${val.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

export function SettingsConsole({
  initialOverview,
}: {
  initialOverview: SettingsOverviewStats;
}) {
  const router = useRouter();
  const [geminiStatus, setGeminiStatus] = useState<{
    ok: boolean;
    model: string;
    latencyMs: number;
    error: string | null;
  } | null>(null);
  const [checkingGemini, setCheckingGemini] = useState(false);

  const [confirmationText, setConfirmationText] = useState("");
  const [revokeTokens, setRevokeTokens] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteResult, setDeleteResult] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleGeminiCheck() {
    setCheckingGemini(true);
    setGeminiStatus(null);
    try {
      const res = await fetch("/api/settings/gemini-check", { method: "POST" });
      const json = (await res.json()) as {
        ok: boolean;
        model: string;
        latencyMs: number;
        error: string | null;
      };
      setGeminiStatus(json);
    } catch {
      setGeminiStatus({
        ok: false,
        model: "unknown",
        latencyMs: 0,
        error: "Network error checking Gemini API.",
      });
    } finally {
      setCheckingGemini(false);
    }
  }

  async function handleDeleteAll(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setDeleting(true);
    setDeleteError(null);
    setDeleteResult(null);

    try {
      const res = await fetch("/api/settings/reset-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmation: confirmationText,
          revokePairingTokens: revokeTokens,
        }),
      });
      const json = (await res.json()) as {
        deleted?: boolean;
        removedStorageFiles?: number;
        error?: string;
      };
      if (!res.ok) {
        setDeleteError(json.error ?? "Failed to delete user data.");
        return;
      }
      setConfirmationText("");
      setDeleteResult(
        `All library data deleted (${json.removedStorageFiles ?? 0} stored media file(s) removed).`
      );
      router.refresh();
    } catch {
      setDeleteError("Network error while deleting user data.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Gemini API Connectivity Check */}
      <div className="rounded-xl border border-zinc-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">
                Gemini API Connectivity
              </h2>
              <p className="text-xs text-zinc-500">
                Verify server-side multimodal AI access without exposing keys to
                the browser.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleGeminiCheck}
            disabled={checkingGemini}
            className="rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
          >
            {checkingGemini ? "Checking..." : "Test Gemini Connection"}
          </button>
        </div>

        {geminiStatus ? (
          <div
            className={`mt-4 flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
              geminiStatus.ok
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-red-200 bg-red-50 text-red-700"
            }`}
          >
            {geminiStatus.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
            )}
            <span>
              {geminiStatus.ok
                ? `Connected to ${geminiStatus.model} (${geminiStatus.latencyMs} ms).`
                : `${geminiStatus.model}: ${geminiStatus.error}`}
            </span>
          </div>
        ) : null}
      </div>

      {/* Storage Usage & Processing Cost Overview */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-xl border border-zinc-200 bg-white p-6 space-y-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-4 w-4 text-zinc-700" />
            <h2 className="text-sm font-semibold text-zinc-900">
              Storage Usage (Supabase)
            </h2>
          </div>
          <div className="text-2xl font-semibold font-mono text-zinc-900">
            {formatBytes(initialOverview.storage.totalBytes)}
          </div>
          <div className="text-xs text-zinc-500 space-y-1">
            <div>
              {initialOverview.storage.totalFiles} stored file(s):{" "}
              {initialOverview.storage.imagesCount} images ·{" "}
              {initialOverview.storage.thumbnailsCount} thumbnails ·{" "}
              {initialOverview.storage.videosCount} pending videos
            </div>
            <div>
              {initialOverview.storage.cleanedVideosCount} temporary Reel
              video(s) cleaned after analysis
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-6 space-y-3">
          <div className="flex items-center gap-2.5">
            <DollarSign className="h-4 w-4 text-zinc-700" />
            <h2 className="text-sm font-semibold text-zinc-900">
              Processing Cost Overview (Estimated)
            </h2>
          </div>
          <div className="text-2xl font-semibold font-mono text-zinc-900">
            ${initialOverview.costs.totalEstimatedCostUsd.toFixed(6)}
          </div>
          <div className="text-xs text-zinc-500 space-y-1">
            <div>
              {initialOverview.costs.analyzedPosts} analyzed post(s) ·{" "}
              {initialOverview.costs.totalInputTokens.toLocaleString()} in /{" "}
              {initialOverview.costs.totalOutputTokens.toLocaleString()} out
              tokens
            </div>
            {initialOverview.costs.byModel.length > 0 ? (
              <div className="flex flex-wrap gap-2 pt-1">
                {initialOverview.costs.byModel.map((m) => (
                  <span
                    key={m.model}
                    className="rounded bg-zinc-100 px-2 py-0.5 font-mono text-[10px] text-zinc-700"
                  >
                    {m.model}: {m.count} (${m.estimatedCostUsd.toFixed(5)})
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Data Export */}
      <div className="rounded-xl border border-zinc-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">
              Export Your Knowledge Library
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Download all saved posts, AI summaries, transcripts, categories,
              notes, and source URLs in portable formats.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href="/api/export?format=json"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export JSON</span>
            </a>
            <a
              href="/api/export?format=csv"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </a>
          </div>
        </div>
      </div>

      {/* Privacy Policy & AI Data Transmission Disclosure */}
      <div className="rounded-xl border border-zinc-200 bg-white p-6 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-zinc-700" />
          <h2 className="text-sm font-semibold text-zinc-900">
            Privacy Policy &amp; AI Data Transmission
          </h2>
        </div>
        <ul className="list-disc pl-5 space-y-1.5 text-xs text-zinc-600 leading-relaxed">
          <li>
            <strong>Private Single-User Storage:</strong> All database tables are
            protected with Supabase Row Level Security (anonymous access revoked)
            and an HMAC-signed password gate. Media files reside in a private
            Storage bucket served only to your authenticated session.
          </li>
          <li>
            <strong>Read-Only Companion Extension:</strong> The Chrome extension
            never collects or stores your Instagram password, never performs likes,
            saves, comments, or account actions, and communicates exclusively with
            your configured app URL using a revocable SHA-256-hashed pairing
            token.
          </li>
          <li>
            <strong>What Is Sent to the AI Provider:</strong> When you trigger
            analysis or category proposal, post captions, stored images/carousel
            slides, or temporary Reel video files are transmitted server-side to
            your configured AI provider (Google Gemini API or OpenRouter) to
            generate structured titles, summaries, transcripts, and categories.
            Temporary Reel videos are deleted from Supabase Storage after
            analysis completes.
          </li>
        </ul>
      </div>

      {/* Destructive Delete All User Data */}
      <div className="rounded-xl border border-red-200 bg-white p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Trash2 className="h-4 w-4 text-red-600" />
          <h2 className="text-sm font-semibold text-red-900">
            Danger Zone — Delete All User Data
          </h2>
        </div>
        <p className="text-xs text-zinc-600">
          Permanently deletes all saved posts, stored media files in Supabase
          Storage, AI analyses, categories, author rules, jobs, and sync logs.
          This action cannot be undone.
        </p>

        <form onSubmit={handleDeleteAll} className="space-y-3 max-w-md">
          <div>
            <label
              htmlFor="delete-confirm"
              className="block text-xs font-medium text-zinc-700 mb-1"
            >
              Type <code className="font-mono text-red-700">DELETE ALL MY DATA</code>{" "}
              to confirm
            </label>
            <input
              id="delete-confirm"
              type="text"
              value={confirmationText}
              onChange={(e) => setConfirmationText(e.target.value)}
              placeholder="DELETE ALL MY DATA"
              className="w-full rounded-lg border border-red-200 px-3 py-2 text-xs text-zinc-900 focus:border-red-600 focus:outline-none"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-zinc-600 cursor-pointer">
            <input
              type="checkbox"
              checked={revokeTokens}
              onChange={(e) => setRevokeTokens(e.target.checked)}
            />
            <span>Also delete all extension pairing tokens</span>
          </label>

          {deleteError ? (
            <p className="text-xs text-red-700">{deleteError}</p>
          ) : null}
          {deleteResult ? (
            <p className="text-xs text-emerald-700">{deleteResult}</p>
          ) : null}

          <div>
            <button
              type="submit"
              disabled={
                deleting || confirmationText.trim() !== "DELETE ALL MY DATA"
              }
              className="rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 cursor-pointer disabled:opacity-50"
            >
              {deleting ? "Deleting..." : "Delete All User Data"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
