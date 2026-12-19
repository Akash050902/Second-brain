"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  Play,
  RotateCcw,
  AlertCircle,
  ExternalLink,
  DollarSign,
  Square,
  Smartphone,
} from "lucide-react";
import {
  launchNativeInstagramSync,
  useIsCapacitorNativeApp,
} from "@/lib/capacitor/native-bridge";
import type { WorkerRunSummary } from "@/lib/jobs/analysis-worker";

export interface JobCounts {
  pending: number;
  running: number;
  completed: number;
  failed: number;
}

export interface RecentJobItem {
  id: string;
  post_id: string | null;
  type: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
}

export interface AnalysisPreviewItem {
  id: string;
  post_id: string;
  title: string | null;
  summary: string | null;
  content_type: string | null;
  model_used: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  processing_cost: number | null;
  processing_duration_ms: number | null;
  transcript: string | null;
  on_screen_text: string | null;
  key_points: string[];
  tags: string[];
  post: {
    shortcode: string | null;
    url: string;
    post_type: string | null;
    author_handle: string | null;
  } | null;
}

export function AnalysisWorkerPanel({
  initialCounts,
  initialTotalEstimatedCostUsd,
  initialJobs,
  initialAnalyses,
  eligibleCount,
}: {
  initialCounts: JobCounts;
  initialTotalEstimatedCostUsd: number;
  initialJobs: RecentJobItem[];
  initialAnalyses: AnalysisPreviewItem[];
  eligibleCount: number;
}) {
  const router = useRouter();
  const stopRef = useRef(false);
  const [counts, setCounts] = useState<JobCounts>(initialCounts);
  const [totalCost, setTotalCost] = useState<number>(initialTotalEstimatedCostUsd);
  const [jobs, setJobs] = useState<RecentJobItem[]>(initialJobs);
  const [analyses, setAnalyses] = useState<AnalysisPreviewItem[]>(initialAnalyses);
  const [concurrency, setConcurrency] = useState<number>(2);
  const [busy, setBusy] = useState<"sample" | "worker" | "retry" | string | null>(null);
  const [progressNote, setProgressNote] = useState<string | null>(null);
  const [nativeSyncMsg, setNativeSyncMsg] = useState<string | null>(null);
  const [nativeSyncing, setNativeSyncing] = useState(false);
  const [lastRun, setLastRun] = useState<WorkerRunSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isNativeApp = useIsCapacitorNativeApp();

  async function refreshJobsState(): Promise<JobCounts | null> {
    const res = await fetch("/api/jobs", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as {
        counts: JobCounts;
        totalEstimatedCostUsd: number;
        jobs: RecentJobItem[];
        analyses: AnalysisPreviewItem[];
      };
      setCounts(json.counts);
      setTotalCost(json.totalEstimatedCostUsd);
      setJobs(json.jobs);
      setAnalyses(json.analyses);
      return json.counts;
    }
    return null;
  }

  async function drainPendingInBatches() {
    const aggregate: WorkerRunSummary = {
      processed: 0,
      succeeded: 0,
      failed: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalEstimatedCostUsd: 0,
      results: [],
    };

    for (let batchIdx = 0; batchIdx < 25; batchIdx++) {
      if (stopRef.current) {
        setProgressNote("Stopped by user after current batch.");
        break;
      }

      const res = await fetch("/api/worker/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxJobs: concurrency, concurrency }),
      });

      const json = (await res.json()) as WorkerRunSummary & { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Worker batch failed.");
        break;
      }

      if (json.processed === 0) {
        break;
      }

      aggregate.processed += json.processed;
      aggregate.succeeded += json.succeeded;
      aggregate.failed += json.failed;
      aggregate.totalInputTokens += json.totalInputTokens;
      aggregate.totalOutputTokens += json.totalOutputTokens;
      aggregate.totalEstimatedCostUsd = Number(
        (aggregate.totalEstimatedCostUsd + json.totalEstimatedCostUsd).toFixed(6)
      );
      aggregate.results.push(...json.results);

      setLastRun({ ...aggregate });
      const freshCounts = await refreshJobsState();
      setProgressNote(
        `Processed ${aggregate.processed} (${aggregate.succeeded} succeeded, ${aggregate.failed} failed)...`
      );

      if (freshCounts && freshCounts.pending === 0) {
        break;
      }
    }

    router.refresh();
  }

  async function handleRunSample20() {
    stopRef.current = false;
    setBusy("sample");
    setError(null);
    setProgressNote("Queuing up to 20 eligible posts...");

    try {
      const enqueueRes = await fetch("/api/analysis/run-sample", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: 20, concurrency, enqueueOnly: true }),
      });
      const enqueueJson = (await enqueueRes.json()) as {
        selected?: number;
        enqueued?: number;
        error?: string;
      };

      if (!enqueueRes.ok) {
        setError(enqueueJson.error ?? "Failed to queue sample posts.");
        return;
      }

      await refreshJobsState();
      setProgressNote(
        `Queued ${enqueueJson.selected ?? 0} sample post(s). Analyzing ${concurrency} at a time...`
      );
      await drainPendingInBatches();
    } catch {
      setError("Network error while running sample analysis.");
    } finally {
      setBusy(null);
      setProgressNote(null);
    }
  }

  async function handleRunPendingWorker() {
    stopRef.current = false;
    setBusy("worker");
    setError(null);
    setProgressNote(`Processing pending queue (${concurrency} at a time)...`);
    try {
      await drainPendingInBatches();
    } catch {
      setError("Network error while running analysis worker.");
    } finally {
      setBusy(null);
      setProgressNote(null);
    }
  }

  async function handleRetry(postId?: string) {
    stopRef.current = false;
    setBusy(postId ?? "retry");
    setError(null);
    setProgressNote("Retrying failed job(s)...");
    try {
      const res = await fetch("/api/jobs/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId, concurrency }),
      });
      const json = (await res.json()) as WorkerRunSummary & { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Retry failed.");
        return;
      }
      setLastRun(json);
      await refreshJobsState();
      router.refresh();
    } catch {
      setError("Network error while retrying failed jobs.");
    } finally {
      setBusy(null);
      setProgressNote(null);
    }
  }

  const failedJobs = jobs.filter((j) => j.status === "failed");

  return (
    <div className="space-y-6">
      {isNativeApp ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 sm:p-5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-900 text-white shrink-0">
                <Smartphone className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-zinc-900">
                  Mobile In-App Instagram Sync
                </h2>
                <p className="text-xs text-zinc-600">
                  Open Instagram inside the native WebView to capture your Saved
                  posts directly.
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
                    setProgressNote(res.message);
                  }
                  await refreshJobsState();
                  router.refresh();
                } catch (err) {
                  const msg =
                    err instanceof Error ? err.message : "Mobile sync failed.";
                  setNativeSyncMsg(msg);
                  setError(msg);
                } finally {
                  setNativeSyncing(false);
                }
              }}
              className="w-full sm:w-auto rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
            >
              {nativeSyncing ? "Syncing..." : "Sync Instagram Saves"}
            </button>
          </div>
          {nativeSyncMsg ? (
            <p className="text-xs font-medium text-indigo-900">
              {nativeSyncMsg}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-xs text-zinc-600 flex items-start gap-2.5">
          <Smartphone className="h-4 w-4 text-zinc-500 shrink-0 mt-0.5" />
          <div>
            <span className="font-medium text-zinc-800">
              Mobile In-App Instagram Sync:
            </span>{" "}
            Available inside the compiled Capacitor Android APK (this session is
            running in browser / PWA mode without the native Capacitor bridge).
          </div>
        </div>
      )}

      <div className="rounded-xl border border-zinc-200 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-zinc-100">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-900 text-white">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">
                Multimodal Analysis Worker (Gemini)
              </h2>
              <p className="text-xs text-zinc-500">
                Cost-ordered processing: caption-only → image/carousel → reel video.{" "}
                <span className="font-medium text-zinc-700">
                  {eligibleCount} unanalyzed eligible post(s)
                </span>
                .
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 mr-1">
              <span>Concurrency</span>
              <select
                value={concurrency}
                onChange={(e) => setConcurrency(Number(e.target.value))}
                disabled={busy !== null}
                className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-800"
              >
                <option value={1}>1</option>
                <option value={2}>2</option>
                <option value={3}>3</option>
              </select>
            </label>

            {busy !== null ? (
              <button
                type="button"
                onClick={() => {
                  stopRef.current = true;
                  setProgressNote("Stopping after current batch...");
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-red-700 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Stop</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleRunSample20}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Run on First 20 Posts</span>
                </button>

                <button
                  type="button"
                  onClick={handleRunPendingWorker}
                  disabled={counts.pending === 0 && counts.running === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
                >
                  <span>Process Pending Queue</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRetry()}
                  disabled={counts.failed === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Retry Failed Jobs</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-4">
          <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
            <div className="text-[11px] text-zinc-500">Pending Jobs</div>
            <div className="text-lg font-semibold text-zinc-900 font-mono">
              {counts.pending}
            </div>
          </div>
          <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
            <div className="text-[11px] text-zinc-500">Running</div>
            <div className="text-lg font-semibold text-blue-700 font-mono">
              {counts.running}
            </div>
          </div>
          <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
            <div className="text-[11px] text-zinc-500">Completed</div>
            <div className="text-lg font-semibold text-emerald-700 font-mono">
              {counts.completed}
            </div>
          </div>
          <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
            <div className="text-[11px] text-zinc-500">Failed</div>
            <div className="text-lg font-semibold text-red-600 font-mono">
              {counts.failed}
            </div>
          </div>
          <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
            <div className="flex items-center gap-1 text-[11px] text-zinc-500">
              <DollarSign className="h-3 w-3" />
              <span>Total Cost (Est.)</span>
            </div>
            <div className="text-lg font-semibold text-zinc-900 font-mono">
              ${totalCost.toFixed(5)}
            </div>
          </div>
        </div>

        {progressNote ? (
          <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-900">
            {progressNote}
          </div>
        ) : null}

        {lastRun ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
            <div className="font-semibold">
              Run Progress: {lastRun.succeeded} succeeded · {lastRun.failed} failed
              (out of {lastRun.processed} processed)
            </div>
            <div className="mt-1 font-mono text-[11px] text-emerald-800">
              Tokens: {lastRun.totalInputTokens.toLocaleString()} in /{" "}
              {lastRun.totalOutputTokens.toLocaleString()} out · Estimated cost: $
              {lastRun.totalEstimatedCostUsd.toFixed(6)} (based on configurable
              pricing)
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        ) : null}
      </div>

      {failedJobs.length > 0 ? (
        <div className="rounded-xl border border-red-200 bg-white overflow-hidden">
          <div className="px-5 py-3.5 border-b border-red-100 bg-red-50/50">
            <h3 className="text-xs font-semibold text-red-900">
              Failed Analysis Jobs ({failedJobs.length})
            </h3>
          </div>
          <ul className="divide-y divide-zinc-100">
            {failedJobs.map((job) => (
              <li
                key={job.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono text-[11px] text-zinc-700">
                    Post {job.post_id ?? "unknown"} · Attempts: {job.attempts}
                  </div>
                  <div className="text-red-700 mt-0.5">
                    {job.last_error ?? "Unknown error"}
                  </div>
                </div>
                {job.post_id ? (
                  <button
                    type="button"
                    onClick={() => handleRetry(job.post_id!)}
                    disabled={busy !== null}
                    className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
                  >
                    Retry Post
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-100">
          <h3 className="text-sm font-semibold text-zinc-900">
            Analyzed Output Quality Inspector ({analyses.length})
          </h3>
          <p className="text-xs text-zinc-500">
            Inspect extracted titles, summaries, transcripts, OCR text, tags, and
            estimated per-post costs.
          </p>
        </div>

        {analyses.length === 0 ? (
          <p className="px-5 py-8 text-xs text-zinc-500 text-center">
            No posts analyzed yet. Click &ldquo;Run on First 20 Posts&rdquo; above
            to inspect Gemini outputs.
          </p>
        ) : (
          <div className="divide-y divide-zinc-100">
            {analyses.map((item) => (
              <div key={item.id} className="p-5 space-y-2 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-zinc-900">
                        {item.title ?? "Untitled"}
                      </span>
                      {item.content_type ? (
                        <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-700">
                          {item.content_type}
                        </span>
                      ) : null}
                      {item.post?.post_type ? (
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700">
                          {item.post.post_type}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                      {item.post?.shortcode ?? item.post_id}
                      {item.post?.author_handle
                        ? ` · @${item.post.author_handle}`
                        : ""}
                      {item.model_used ? ` · ${item.model_used}` : ""}
                      {item.processing_cost != null
                        ? ` · est. $${Number(item.processing_cost).toFixed(6)}`
                        : ""}
                      {item.processing_duration_ms != null
                        ? ` · ${(item.processing_duration_ms / 1000).toFixed(1)}s`
                        : ""}
                    </div>
                  </div>
                  {item.post?.url ? (
                    <a
                      href={item.post.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-zinc-600 hover:text-zinc-900"
                    >
                      <span>Original</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : null}
                </div>

                {item.summary ? (
                  <p className="text-zinc-700 leading-relaxed">{item.summary}</p>
                ) : null}

                {item.transcript ? (
                  <div className="rounded-lg bg-zinc-50 border border-zinc-100 p-2.5">
                    <span className="font-semibold text-zinc-700">
                      Transcript:{" "}
                    </span>
                    <span className="text-zinc-600">{item.transcript}</span>
                  </div>
                ) : null}

                {item.on_screen_text ? (
                  <div className="rounded-lg bg-zinc-50 border border-zinc-100 p-2.5">
                    <span className="font-semibold text-zinc-700">
                      On-screen text:{" "}
                    </span>
                    <span className="text-zinc-600">{item.on_screen_text}</span>
                  </div>
                ) : null}

                {Array.isArray(item.tags) && item.tags.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {item.tags.slice(0, 10).map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[10px] text-zinc-600"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
