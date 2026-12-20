"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  Play,
  RotateCcw,
  AlertCircle,
  DollarSign,
  Square,
  Smartphone,
  Wand2,
  FileText,
  FolderKanban,
  ArrowRight,
  CheckCircle2,
} from "lucide-react";
import {
  launchNativeInstagramSync,
  useIsCapacitorNativeApp,
} from "@/lib/capacitor/native-bridge";
import {
  runAutomatedSyncPipeline,
  type AutoPipelineProgress,
} from "@/lib/sync/run-auto-pipeline";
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

export function AnalysisWorkerPanel({
  initialCounts,
  initialTotalEstimatedCostUsd,
  initialJobs,
  initialAnalysesCount,
  analyzedUnorganizedCount,
  organizedCount,
  eligibleCount,
}: {
  initialCounts: JobCounts;
  initialTotalEstimatedCostUsd: number;
  initialJobs: RecentJobItem[];
  initialAnalysesCount: number;
  analyzedUnorganizedCount: number;
  organizedCount: number;
  eligibleCount: number;
}) {
  const router = useRouter();
  const stopRef = useRef(false);
  const [counts, setCounts] = useState<JobCounts>(initialCounts);
  const [totalCost, setTotalCost] = useState<number>(initialTotalEstimatedCostUsd);
  const [jobs, setJobs] = useState<RecentJobItem[]>(initialJobs);
  const [analysesCount, setAnalysesCount] = useState<number>(initialAnalysesCount);
  const [unorganizedCount, setUnorganizedCount] = useState<number>(
    analyzedUnorganizedCount
  );
  const [organizedTotal, setOrganizedTotal] = useState<number>(organizedCount);
  const [eligibleTotal, setEligibleTotal] = useState<number>(eligibleCount);

  const [concurrency, setConcurrency] = useState<number>(1);
  const [autoRunAfterSync, setAutoRunAfterSync] = useState<boolean>(true);
  const [busy, setBusy] = useState<
    "automate" | "sample" | "worker" | "retry" | string | null
  >(null);
  const [progressNote, setProgressNote] = useState<string | null>(null);
  const [autoProgress, setAutoProgress] = useState<AutoPipelineProgress | null>(
    null
  );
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
        analyses: Array<{ id: string }>;
      };
      setCounts(json.counts);
      setTotalCost(json.totalEstimatedCostUsd);
      setJobs(json.jobs);
      setAnalysesCount(json.analyses.length);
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

  async function handleRunAutomatedPipeline(options?: { retryFailed?: boolean }) {
    stopRef.current = false;
    setBusy("automate");
    setError(null);
    setProgressNote(null);

    try {
      const finalState = await runAutomatedSyncPipeline({
        concurrency,
        maxJobsPerBatch: 4,
        retryFailed: Boolean(options?.retryFailed),
        shouldStop: () => stopRef.current,
        onProgress: (snap) => {
          setAutoProgress(snap);
          if (snap.counts) {
            setEligibleTotal(snap.counts.eligiblePosts);
            setUnorganizedCount(snap.counts.analyzedPosts);
            setOrganizedTotal(snap.counts.organizedPosts);
            setCounts((prev) => ({
              ...prev,
              pending: snap.counts!.pendingJobs,
              running: snap.counts!.runningJobs,
              failed: snap.counts!.failedPosts,
            }));
          }
        },
      });
      setAutoProgress(finalState);
      await refreshJobsState();
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Automated pipeline failed.";
      setError(msg);
      setAutoProgress((prev) =>
        prev ? { ...prev, phase: "error", message: msg } : null
      );
    } finally {
      setBusy(null);
    }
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
  const totalNeedsPipeline =
    eligibleTotal + counts.pending + unorganizedCount;

  return (
    <div className="space-y-6">
      {isNativeApp ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 sm:p-5 space-y-3">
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
                  Sync your Instagram Saved posts in-app — captions, authors,
                  AI transcripts, and categories are generated automatically.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={nativeSyncing || busy !== null}
              onClick={async () => {
                setNativeSyncing(true);
                setError(null);
                setNativeSyncMsg("Opening Instagram WebView...");
                try {
                  const res = await launchNativeInstagramSync({
                    onProgress: (msg) => setNativeSyncMsg(msg),
                  });
                  if (res?.message) {
                    setNativeSyncMsg(res.message);
                  }
                  await refreshJobsState();
                  router.refresh();

                  if (
                    autoRunAfterSync &&
                    !res?.cancelled &&
                    ((res?.inserted ?? 0) > 0 ||
                      (res?.updated_existing ?? 0) > 0 ||
                      eligibleTotal > 0 ||
                      unorganizedCount > 0)
                  ) {
                    setNativeSyncing(false);
                    await handleRunAutomatedPipeline();
                    return;
                  }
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

          <label className="inline-flex items-center gap-2 text-xs text-indigo-950 cursor-pointer">
            <input
              type="checkbox"
              checked={autoRunAfterSync}
              onChange={(e) => setAutoRunAfterSync(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-indigo-300 text-zinc-900"
            />
            <span>
              Automatically transcribe &amp; AI-categorize posts immediately after
              sync
            </span>
          </label>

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
            You can still run full AI automation below.
          </div>
        </div>
      )}

      {/* Automated End-to-End Pipeline Status & Controls */}
      <div className="rounded-xl border border-zinc-200 bg-white p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-zinc-100">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-900 text-white shrink-0">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">
                Automated AI Transcription &amp; Categorization
              </h2>
              <p className="text-xs text-zinc-500">
                Automatically transcribes reels/images/captions and organizes posts
                into AI categories.{" "}
                <span className="font-medium text-zinc-700">
                  {eligibleTotal} awaiting analysis · {unorganizedCount} awaiting
                  category assignment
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
                title="1 recommended for OpenRouter to prevent concurrent in-flight credit locks"
                className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-800"
              >
                <option value={1}>1 (OpenRouter safe)</option>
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
                <span>Stop Automation</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleRunAutomatedPipeline({ retryFailed: false })}
                  disabled={totalNeedsPipeline === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  <span>Auto-Transcribe &amp; Categorize All</span>
                </button>

                {counts.failed > 0 ? (
                  <button
                    type="button"
                    onClick={() =>
                      handleRunAutomatedPipeline({ retryFailed: true })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Retry Failed &amp; Automate</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={handleRunSample20}
                  disabled={eligibleTotal === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Run First 20</span>
                </button>

                <button
                  type="button"
                  onClick={handleRunPendingWorker}
                  disabled={counts.pending === 0 && counts.running === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
                >
                  <span>Process Pending</span>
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

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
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

        {autoProgress ? (
          <div
            className={`rounded-xl border px-4 py-3 text-xs space-y-2 ${
              autoProgress.phase === "done"
                ? "border-emerald-200 bg-emerald-50/70 text-emerald-950"
                : autoProgress.phase === "error"
                ? "border-red-200 bg-red-50 text-red-800"
                : "border-indigo-200 bg-indigo-50/70 text-indigo-950"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                {autoProgress.phase === "done" ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <Sparkles className="h-4 w-4 text-indigo-600 animate-pulse" />
                )}
                <span>{autoProgress.message}</span>
              </div>
              <span className="font-mono text-[11px] opacity-80">
                {autoProgress.transcribedSucceeded} transcribed ·{" "}
                {autoProgress.organizedCount} categorized · est. $
                {autoProgress.estimatedCostUsd.toFixed(5)}
              </span>
            </div>
            {autoProgress.phase === "done" ? (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Link
                  href="/transcribed"
                  className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-zinc-800"
                >
                  <FileText className="h-3 w-3" />
                  <span>View Transcribed Posts</span>
                  <ArrowRight className="h-3 w-3" />
                </Link>
                <Link
                  href="/library"
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-[11px] font-medium text-zinc-800 hover:bg-zinc-50"
                >
                  <FolderKanban className="h-3 w-3" />
                  <span>Browse Organized Categories</span>
                </Link>
              </div>
            ) : null}
          </div>
        ) : null}

        {progressNote ? (
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-900">
            {progressNote}
          </div>
        ) : null}

        {lastRun ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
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
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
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

      {/* Separate Transcribed Posts Layout Callout */}
      <div className="rounded-xl border border-zinc-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700 shrink-0">
            <FileText className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-zinc-900">
              Transcribed &amp; Organized Posts Reader
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              {analysesCount > 0 || organizedTotal > 0
                ? `${Math.max(analysesCount, organizedTotal)} transcribed/analyzed post(s) ready in the dedicated split-pane reader (showing AI transcripts, captions, @authors, and categories).`
                : "Once posts finish transcribing, inspect transcripts, captions, authors, and categories in the dedicated reader layout."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/transcribed"
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Open Transcribed View</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <Link
            href="/library"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
          >
            <FolderKanban className="h-3.5 w-3.5" />
            <span>All Saves &amp; Categories</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
