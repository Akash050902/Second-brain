"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Upload,
  FileJson,
  X,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Link2,
  Smartphone,
  Sparkles,
  Square,
  FileText,
  ArrowRight,
  RefreshCw,
} from "lucide-react";
import {
  launchNativeInstagramSync,
  useIsCapacitorNativeApp,
} from "@/lib/capacitor/native-bridge";
import {
  runAutomatedSyncPipeline,
  type AutoPipelineProgress,
} from "@/lib/sync/run-auto-pipeline";
import type { ImportSummary } from "@/lib/import/service";

export function ImportUploader() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const router = useRouter();
  const isNativeApp = useIsCapacitorNativeApp();
  const [nativeSyncing, setNativeSyncing] = useState(false);
  const [nativeSyncMsg, setNativeSyncMsg] = useState<string | null>(null);
  const [extensionVersion, setExtensionVersion] = useState<string | null>(null);
  const [extensionSyncing, setExtensionSyncing] = useState(false);
  const [extensionSyncMsg, setExtensionSyncMsg] = useState<string | null>(null);
  const stopAutoRef = useRef(false);
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoProgress, setAutoProgress] = useState<AutoPipelineProgress | null>(
    null
  );
  const [autoError, setAutoError] = useState<string | null>(null);

  useEffect(() => {
    if (isNativeApp) return;

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) {
        return;
      }
      const data = event.data as { type?: string; version?: string } | null;
      if (data?.type === "SECOND_BRAIN_PONG") {
        setExtensionVersion(data.version ?? "installed");
      }
    }

    window.addEventListener("message", onMessage);
    window.postMessage({ type: "SECOND_BRAIN_PING" }, window.location.origin);
    return () => window.removeEventListener("message", onMessage);
  }, [isNativeApp]);

  async function handleExtensionInstagramSync() {
    if (extensionSyncing) return;
    setExtensionSyncing(true);
    setExtensionSyncMsg("Connecting to Second Brain extension...");

    try {
      const ack = await new Promise<{ ok: boolean; error?: string | null } | null>(
        (resolve) => {
          let done = false;
          const finish = (
            val: { ok: boolean; error?: string | null } | null
          ) => {
            if (done) return;
            done = true;
            window.removeEventListener("message", onAck);
            clearTimeout(timer);
            resolve(val);
          };

          function onAck(event: MessageEvent) {
            if (
              event.source !== window ||
              event.origin !== window.location.origin
            ) {
              return;
            }
            const data = event.data as {
              type?: string;
              ok?: boolean;
              error?: string | null;
            } | null;
            if (data?.type === "SECOND_BRAIN_IG_SYNC_ACK") {
              finish({ ok: Boolean(data.ok), error: data.error ?? null });
            }
          }

          const timer = setTimeout(() => finish(null), 500);
          window.addEventListener("message", onAck);
          window.postMessage(
            { type: "SECOND_BRAIN_OPEN_IG_SYNC" },
            window.location.origin
          );
        }
      );

      if (ack?.ok) {
        setExtensionSyncMsg(
          "Opened Instagram Saved and started extension sync automatically."
        );
      } else if (ack) {
        setExtensionSyncMsg(
          ack.error || "Extension could not start Instagram sync."
        );
      } else {
        window.open(
          "https://www.instagram.com/",
          "_blank",
          "noopener,noreferrer"
        );
        setExtensionSyncMsg(
          "Opened Instagram. Install or reload the Second Brain Chrome extension and pair it in Settings so it can navigate to your Saved tab and auto-sync."
        );
      }
    } finally {
      setExtensionSyncing(false);
    }
  }

  async function triggerAutoPipeline() {
    if (autoRunning) return;
    stopAutoRef.current = false;
    setAutoRunning(true);
    setAutoError(null);
    try {
      const result = await runAutomatedSyncPipeline({
        concurrency: 1,
        maxJobsPerBatch: 4,
        shouldStop: () => stopAutoRef.current,
        onProgress: (snap) => setAutoProgress(snap),
      });
      setAutoProgress(result);
      router.refresh();
    } catch (err) {
      setAutoError(
        err instanceof Error
          ? err.message
          : "Automated transcription & categorization failed."
      );
    } finally {
      setAutoRunning(false);
    }
  }

  // Quick Save URLs state
  const [urlsText, setUrlsText] = useState("");
  const [quickCollection, setQuickCollection] = useState("");
  const [savingUrls, setSavingUrls] = useState(false);
  const [urlResultMsg, setUrlResultMsg] = useState<string | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);

  function addFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    const incoming = Array.from(fileList);
    setFiles((prev) => {
      const existingNames = new Set(prev.map((f) => `${f.name}:${f.size}`));
      const unique = incoming.filter(
        (f) => !existingNames.has(`${f.name}:${f.size}`)
      );
      return [...prev, ...unique].slice(0, 10);
    });
  }

  function removeFile(index: number) {
    setFiles((prev) => prev.filter((_, idx) => idx !== index));
  }

  function resetAll() {
    setFiles([]);
    setError(null);
    setSummary(null);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  async function handleImport() {
    if (files.length === 0) {
      setError("Select at least one Instagram JSON export file first.");
      return;
    }

    setUploading(true);
    setError(null);
    setSummary(null);

    try {
      const formData = new FormData();
      for (const file of files) {
        formData.append("files", file);
      }

      const res = await fetch("/api/import", {
        method: "POST",
        body: formData,
      });

      const json = (await res.json()) as ImportSummary & { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Import failed.");
        return;
      }

      setSummary(json);
      if (json.imported > 0) {
        void triggerAutoPipeline();
      }
    } catch {
      setError("Network error while uploading export file(s).");
    } finally {
      setUploading(false);
    }
  }

  async function handleQuickSaveUrls(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const urls = urlsText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (urls.length === 0) {
      setUrlError("Paste one or more http(s) URLs first.");
      return;
    }

    setSavingUrls(true);
    setUrlError(null);
    setUrlResultMsg(null);
    try {
      const res = await fetch("/api/ingest/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          urls,
          saved_collection: quickCollection.trim() || null,
          downloadMedia: true,
        }),
      });
      const json = (await res.json()) as {
        ingest?: { inserted: number; skipped_duplicates: number; failed: number };
        mediaStored?: number;
        error?: string;
      };
      if (!res.ok || !json.ingest) {
        setUrlError(json.error ?? "Failed to save URL(s).");
        return;
      }
      setUrlResultMsg(
        `Saved ${json.ingest.inserted} new item(s), ${json.ingest.skipped_duplicates} duplicate(s) skipped, ${json.mediaStored ?? 0} thumbnail/media stored.`
      );
      if (json.ingest.inserted > 0) {
        setUrlsText("");
        void triggerAutoPipeline();
      }
    } catch {
      setUrlError("Network error while saving URL(s).");
    } finally {
      setSavingUrls(false);
    }
  }

  return (
    <div className="space-y-6">
      {isNativeApp ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-900 text-white shrink-0">
                <Smartphone className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-zinc-900">
                  In-App Instagram Saved Sync
                </h2>
                <p className="text-xs text-zinc-600">
                  Sign into Instagram inside the native WebView to sync your
                  Saved posts directly on mobile.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={nativeSyncing}
              onClick={async () => {
                setNativeSyncing(true);
                setNativeSyncMsg("Opening Instagram WebView...");
                try {
                  const res = await launchNativeInstagramSync({
                    onProgress: (msg) => setNativeSyncMsg(msg),
                  });
                  if (res?.message) {
                    setNativeSyncMsg(res.message);
                  }
                  if (
                    !res?.cancelled &&
                    ((res?.inserted ?? 0) > 0 ||
                      (res?.updated_existing ?? 0) > 0)
                  ) {
                    router.refresh();
                    void triggerAutoPipeline();
                  }
                } catch (err) {
                  setNativeSyncMsg(
                    err instanceof Error ? err.message : "Mobile sync failed."
                  );
                } finally {
                  setNativeSyncing(false);
                }
              }}
              className="w-full sm:w-auto rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
            >
              {nativeSyncing ? "Syncing..." : "Open Instagram WebView Sync"}
            </button>
          </div>
          {nativeSyncMsg ? (
            <p className="text-xs text-indigo-900">{nativeSyncMsg}</p>
          ) : null}
        </div>
      ) : (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-900 text-white shrink-0">
                <RefreshCw className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-900">
                    Instagram Saved Sync
                  </h2>
                  {extensionVersion ? (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                      Extension v{extensionVersion} ready
                    </span>
                  ) : null}
                </div>
                <p className="text-xs text-zinc-600">
                  Redirects to your Instagram Saved section and triggers the
                  Second Brain Chrome extension sync automatically.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={extensionSyncing}
              onClick={handleExtensionInstagramSync}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${extensionSyncing ? "animate-spin" : ""}`}
              />
              <span>
                {extensionSyncing ? "Opening & Syncing..." : "Sync Instagram Saved"}
              </span>
            </button>
          </div>
          {extensionSyncMsg ? (
            <p className="text-xs text-indigo-900">{extensionSyncMsg}</p>
          ) : null}
        </div>
      )}

      {autoProgress || autoError ? (
        <div
          className={`rounded-xl border p-4 text-xs space-y-2.5 ${
            autoError || autoProgress?.phase === "error"
              ? "border-red-200 bg-red-50 text-red-800"
              : autoProgress?.phase === "done"
              ? "border-emerald-200 bg-emerald-50/70 text-emerald-950"
              : "border-indigo-200 bg-indigo-50/70 text-indigo-950"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              {autoProgress?.phase === "done" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : (
                <Sparkles
                  className={`h-4 w-4 ${
                    autoRunning ? "animate-pulse text-indigo-600" : ""
                  }`}
                />
              )}
              <span>
                {autoError ?? autoProgress?.message ?? "Automating pipeline..."}
              </span>
            </div>

            {autoRunning ? (
              <button
                type="button"
                onClick={() => {
                  stopAutoRef.current = true;
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700 cursor-pointer"
              >
                <Square className="h-3 w-3" />
                <span>Stop</span>
              </button>
            ) : autoProgress?.phase === "done" ? (
              <Link
                href="/transcribed"
                className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-zinc-800"
              >
                <FileText className="h-3 w-3" />
                <span>View Transcribed Posts</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            ) : null}
          </div>

          {autoProgress ? (
            <div className="font-mono text-[11px] opacity-80">
              {autoProgress.transcribedSucceeded} transcribed ·{" "}
              {autoProgress.organizedCount} categorized
              {autoProgress.categoriesCreated > 0
                ? ` · ${autoProgress.categoriesCreated} categories created`
                : ""}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Quick Save Links Across Platforms */}
      <div className="rounded-xl border border-zinc-200 bg-white p-4 sm:p-6">
        <div className="pb-4 border-b border-zinc-100">
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-zinc-700" />
            <h2 className="text-sm font-semibold text-zinc-900">
              Quick Save URLs (YouTube, X, Reddit, LinkedIn, Instagram, Web)
            </h2>
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            Paste one or more URLs (one per line). Public metadata &amp; thumbnails
            are fetched automatically via official oEmbed / JSON endpoints where
            available; private or auth-walled posts are saved as{" "}
            <code className="font-mono">needs_detail</code> (or use the Chrome
            extension directly from the open tab).
          </p>
        </div>

        <form onSubmit={handleQuickSaveUrls} className="mt-4 space-y-3">
          <textarea
            rows={3}
            value={urlsText}
            onChange={(e) => setUrlsText(e.target.value)}
            placeholder={
              "https://www.youtube.com/watch?v=...\nhttps://x.com/user/status/...\nhttps://www.reddit.com/r/.../comments/...\nhttps://www.linkedin.com/posts/..."
            }
            className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-base sm:text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none"
          />

          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3">
            <input
              type="text"
              value={quickCollection}
              onChange={(e) => setQuickCollection(e.target.value)}
              placeholder="Optional collection tag (e.g. AI Research)"
              className="w-full sm:flex-1 sm:min-w-[200px] rounded-lg border border-zinc-200 bg-white px-3 py-2 sm:py-1.5 text-base sm:text-xs text-zinc-900 placeholder:text-zinc-400"
            />
            <button
              type="submit"
              disabled={savingUrls || !urlsText.trim()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2.5 sm:py-1.5 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>{savingUrls ? "Saving..." : "Save URLs to Library"}</span>
            </button>
          </div>

          {urlResultMsg ? (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {urlResultMsg}
            </p>
          ) : null}
          {urlError ? (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {urlError}
            </p>
          ) : null}
        </form>
      </div>

      <div className="rounded-xl border border-zinc-200 bg-white p-6">
        <div className="pb-4 border-b border-zinc-100">
          <h2 className="text-sm font-semibold text-zinc-900">
            Upload Official Platform Data Exports
          </h2>
          <p className="mt-1 text-xs text-zinc-500">
            Supports <strong>Instagram</strong> (<code className="font-mono">saved_posts.json</code> /{" "}
            <code className="font-mono">saved_collections.json</code>),{" "}
            <strong>YouTube Takeout</strong> (<code className="font-mono">.csv</code> playlists &amp;{" "}
            <code className="font-mono">.json</code> history),{" "}
            <strong>Reddit</strong> (<code className="font-mono">saved_posts.csv</code>),{" "}
            <strong>X / Twitter Archive</strong> (<code className="font-mono">bookmarks.js</code> /{" "}
            <code className="font-mono">like.js</code>),{" "}
            <strong>LinkedIn</strong> (<code className="font-mono">Saved Items.csv</code> /{" "}
            <code className="font-mono">Shares.csv</code>), or plain{" "}
            <code className="font-mono">.txt</code> URL lists.
          </p>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            addFiles(e.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          className={`mt-4 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition cursor-pointer ${
            dragging
              ? "border-zinc-900 bg-zinc-50"
              : "border-zinc-200 hover:border-zinc-400 hover:bg-zinc-50/50"
          }`}
        >
          <Upload className="h-6 w-6 text-zinc-400 mb-2" />
          <p className="text-sm font-medium text-zinc-800">
            Drop export files here, or click to browse
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            Supports <code className="font-mono">.json</code>,{" "}
            <code className="font-mono">.csv</code>,{" "}
            <code className="font-mono">.js</code>, and{" "}
            <code className="font-mono">.txt</code> up to 10 MB each (max 10 files)
          </p>
          <input
            ref={inputRef}
            type="file"
            accept=".json,.csv,.js,.txt,application/json,text/csv,text/plain"
            multiple
            onChange={(e) => addFiles(e.target.files)}
            className="hidden"
          />
        </div>

        {files.length > 0 ? (
          <div className="mt-4 space-y-2">
            <div className="text-xs font-medium text-zinc-700">
              Selected Files ({files.length})
            </div>
            <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200">
              {files.map((file, idx) => (
                <li
                  key={`${file.name}-${idx}`}
                  className="flex items-center justify-between px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <FileJson className="h-4 w-4 text-zinc-500 shrink-0" />
                    <span className="font-mono text-zinc-800 truncate">
                      {file.name}
                    </span>
                    <span className="text-zinc-400 shrink-0">
                      ({(file.size / 1024).toFixed(1)} KB)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeFile(idx)}
                    aria-label={`Remove ${file.name}`}
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Parsing / Import Error</div>
              <div className="mt-0.5">{error}</div>
            </div>
          </div>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleImport}
            disabled={uploading || files.length === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{uploading ? "Importing..." : "Import Saved Posts"}</span>
          </button>

          {files.length > 0 || summary || error ? (
            <button
              type="button"
              onClick={resetAll}
              disabled={uploading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Clear &amp; Retry</span>
            </button>
          ) : null}
        </div>
      </div>

      {summary ? (
        <div className="rounded-xl border border-zinc-200 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <h3 className="text-sm font-semibold text-zinc-900">
                Import Summary
              </h3>
            </div>
            <Link
              href="/library"
              className="text-xs font-medium text-zinc-900 underline underline-offset-2"
            >
              View in Library →
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
              <div className="text-[11px] text-zinc-500">Imported</div>
              <div className="text-lg font-semibold text-emerald-700 font-mono">
                {summary.imported}
              </div>
            </div>
            <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
              <div className="text-[11px] text-zinc-500">Needs Detail</div>
              <div className="text-lg font-semibold text-amber-600 font-mono">
                {summary.needs_detail_count}
              </div>
            </div>
            <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
              <div className="text-[11px] text-zinc-500">Duplicated</div>
              <div className="text-lg font-semibold text-zinc-700 font-mono">
                {summary.duplicated}
              </div>
            </div>
            <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
              <div className="text-[11px] text-zinc-500">Skipped</div>
              <div className="text-lg font-semibold text-zinc-500 font-mono">
                {summary.skipped}
              </div>
            </div>
            <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
              <div className="text-[11px] text-zinc-500">Failed</div>
              <div className="text-lg font-semibold text-red-600 font-mono">
                {summary.failed}
              </div>
            </div>
          </div>

          {summary.issues.length > 0 ? (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-zinc-700">
                Parsing Notes &amp; Record Issues ({summary.issues.length})
              </div>
              <div className="max-h-52 overflow-y-auto rounded-lg border border-zinc-200 divide-y divide-zinc-100">
                {summary.issues.map((issue, idx) => (
                  <div
                    key={idx}
                    className="flex items-start justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 font-mono text-[10px] mr-2 ${
                          issue.kind === "failed"
                            ? "bg-red-50 text-red-700"
                            : "bg-zinc-100 text-zinc-600"
                        }`}
                      >
                        {issue.kind}
                      </span>
                      <span className="text-zinc-800">{issue.reason}</span>
                    </div>
                    <span className="font-mono text-[10px] text-zinc-400 whitespace-nowrap">
                      {issue.sourceFile} #{issue.recordIndex + 1}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
