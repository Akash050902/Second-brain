import { ProtectedPage } from "@/components/protected-page";
import { FoundationStatus } from "@/components/foundation-status";
import { MediaSyncControls, type MediaCounts } from "@/components/media-sync-controls";
import { EmbeddingsSyncControls } from "@/components/embeddings-sync-controls";
import {
  AnalysisWorkerPanel,
  type AnalysisPreviewItem,
  type JobCounts,
  type RecentJobItem,
} from "@/components/analysis-worker-panel";
import {
  SyncOverviewCards,
  type FailedPostItem,
  type PipelineCounts,
} from "@/components/sync-overview-cards";
import { MigrationRequiredPanel } from "@/components/migration-required-panel";
import { claimLegacyDataIfFirstUser } from "@/lib/auth/session";
import { getEnvStatus } from "@/lib/env";
import { getEmbeddingStats } from "@/lib/rag/indexing";
import { readMultiUserMigrationSql } from "@/lib/supabase/migration-hint";
import {
  checkDatabaseHealth,
  resolveScopedDb,
} from "@/lib/supabase/server";
import type { SyncLogRow } from "@/lib/types/database";

async function SyncContent() {
  const scoped = await resolveScopedDb();
  const { supabase, userId } = scoped;
  const env = getEnvStatus();
  const database = await checkDatabaseHealth(supabase);

  if (!database.multiUserSchemaReady) {
    const sql = await readMultiUserMigrationSql();
    return (
      <div className="space-y-6">
        <MigrationRequiredPanel
          sql={sql}
          errorDetail={database.multiUserError}
        />
        <FoundationStatus initial={{ env, database }} />
      </div>
    );
  }

  await claimLegacyDataIfFirstUser(userId);

  const [
    embeddingStats,
    logsRes,
    pendingMediaRes,
    downloadedMediaRes,
    failedMediaRes,
    cleanedMediaRes,
    pendingJobsRes,
    runningJobsRes,
    completedJobsRes,
    failedJobsRes,
    recentJobsRes,
    analysesRes,
    totalPostsRes,
    capturedPostsRes,
    downloadedPostsRes,
    analyzedPostsRes,
    organizedPostsRes,
    failedPostsCountRes,
    needsDetailPostsRes,
    failedPostsListRes,
  ] = await Promise.all([
    getEmbeddingStats(scoped).catch(() => null),
    supabase
      .from("sync_logs")
      .select("id, source, event_type, message, details, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(25),
    supabase
      .from("media")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("processing_status", "pending"),
    supabase
      .from("media")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("processing_status", "downloaded"),
    supabase
      .from("media")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("processing_status", "failed"),
    supabase
      .from("media")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("processing_status", "cleaned"),
    supabase
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "pending"),
    supabase
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "running"),
    supabase
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "completed"),
    supabase
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "failed"),
    supabase
      .from("jobs")
      .select("id, post_id, type, status, attempts, last_error, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(25),
    supabase
      .from("analysis")
      .select(
        "id, post_id, title, summary, content_type, model_used, input_tokens, output_tokens, processing_cost, processing_duration_ms, transcript, on_screen_text, key_points, tags, post:posts(shortcode, url, post_type, author_handle)"
      )
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(20),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "captured"),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "downloaded"),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "analyzed"),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "organized"),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "failed"),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "needs_detail"),
    supabase
      .from("posts")
      .select("id, shortcode, url, post_type, error, updated_at")
      .eq("user_id", userId)
      .eq("status", "failed")
      .order("updated_at", { ascending: false })
      .limit(30),
  ]);

  const logs = (logsRes.data ?? []) as SyncLogRow[];
  const mediaCounts: MediaCounts = {
    pending: pendingMediaRes.count ?? 0,
    downloaded: downloadedMediaRes.count ?? 0,
    failed: failedMediaRes.count ?? 0,
    cleaned: cleanedMediaRes.count ?? 0,
  };
  const jobCounts: JobCounts = {
    pending: pendingJobsRes.count ?? 0,
    running: runningJobsRes.count ?? 0,
    completed: completedJobsRes.count ?? 0,
    failed: failedJobsRes.count ?? 0,
  };

  const pipelineCounts: PipelineCounts = {
    total: totalPostsRes.count ?? 0,
    captured: capturedPostsRes.count ?? 0,
    downloaded: downloadedPostsRes.count ?? 0,
    analyzed: analyzedPostsRes.count ?? 0,
    organized: organizedPostsRes.count ?? 0,
    failed: failedPostsCountRes.count ?? 0,
    needsDetail: needsDetailPostsRes.count ?? 0,
  };

  const analyses = (analysesRes.data ?? []).map((row) => ({
    ...row,
    post: Array.isArray(row.post) ? row.post[0] ?? null : row.post ?? null,
  })) as AnalysisPreviewItem[];

  const totalEstimatedCostUsd = Number(
    analyses
      .reduce((sum, a) => sum + Number(a.processing_cost ?? 0), 0)
      .toFixed(6)
  );

  const eligibleCount =
    pipelineCounts.captured +
    pipelineCounts.downloaded +
    pipelineCounts.needsDetail;

  return (
    <div className="space-y-6">
      <SyncOverviewCards
        counts={pipelineCounts}
        failedPosts={(failedPostsListRes.data ?? []) as FailedPostItem[]}
      />

      <AnalysisWorkerPanel
        initialCounts={jobCounts}
        initialTotalEstimatedCostUsd={totalEstimatedCostUsd}
        initialJobs={(recentJobsRes.data ?? []) as RecentJobItem[]}
        initialAnalyses={analyses}
        eligibleCount={eligibleCount}
      />

      <MediaSyncControls initialCounts={mediaCounts} />

      <EmbeddingsSyncControls
        initialStats={embeddingStats}
        part2SchemaReady={database.part2SchemaReady}
      />

      <div className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-100">
          <h2 className="text-sm font-semibold text-zinc-900">
            Recent Sync Activity
          </h2>
          <p className="text-xs text-zinc-500">
            Ingestion batches, media archival, classification, and worker logs
            recorded in <code className="font-mono">sync_logs</code>.
          </p>
        </div>

        {logs.length === 0 ? (
          <p className="px-5 py-8 text-xs text-zinc-500 text-center">
            No sync events recorded yet.
          </p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {logs.map((log) => (
              <li
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
              >
                <div className="min-w-0">
                  <span className="inline-flex items-center rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-700 mr-2">
                    {log.source}
                  </span>
                  <span className="text-zinc-900 font-medium">{log.message}</span>
                </div>
                <span className="text-[11px] text-zinc-400 whitespace-nowrap">
                  {new Date(log.created_at).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <FoundationStatus initial={{ env, database }} />
    </div>
  );
}

export default function SyncPage() {
  return (
    <ProtectedPage
      title="Sync & Background Jobs"
      subtitle="Pipeline status counts, AI worker controls, retries & recent activity"
    >
      <SyncContent />
    </ProtectedPage>
  );
}
