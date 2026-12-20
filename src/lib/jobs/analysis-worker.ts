import "server-only";
import { getAIAnalysisProvider } from "@/lib/ai/provider";
import type {
  MediaAssetInput,
  PostAnalysisContext,
  ProviderAnalysisResult,
} from "@/lib/ai/types";
import { downloadAndStoreMediaForPost } from "@/lib/media/storage";
import { indexPostKnowledgeChunks } from "@/lib/rag/indexing";
import {
  createSupabaseAdminClient,
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";
import type { JobRow, MediaRow, PostRow } from "@/lib/types/database";

const CURRENT_ANALYSIS_VERSION = 1;
const MEDIA_BUCKET = "media";

export interface WorkerRunItemResult {
  jobId: string;
  postId: string;
  shortcode: string | null;
  status: "completed" | "failed";
  stage: "caption" | "image" | "carousel" | "video" | "skipped_idempotent" | "none";
  modelUsed: string | null;
  title: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  durationMs: number;
  error: string | null;
}

export interface WorkerRunSummary {
  processed: number;
  succeeded: number;
  failed: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalEstimatedCostUsd: number;
  results: WorkerRunItemResult[];
}

function isCaptionRichEnoughForStage1(
  post: PostRow,
  images: MediaRow[],
  videos: MediaRow[]
): boolean {
  const caption = (post.caption ?? "").trim();
  if (!caption) return false;

  // If no visual or video media is available at all, use caption-only
  if (images.length === 0 && videos.length === 0) {
    return true;
  }

  // Only skip vision for single-image posts when caption is already rich & self-contained
  if (post.post_type === "reel" || images.length > 1) {
    return false;
  }

  const wordCount = caption.split(/\s+/).filter(Boolean).length;
  return caption.length >= 200 && wordCount >= 30;
}

async function downloadStorageBuffer(
  storagePath: string
): Promise<Buffer | null> {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase.storage
    .from(MEDIA_BUCKET)
    .download(storagePath);

  if (error || !data) {
    return null;
  }
  const ab = await data.arrayBuffer();
  return Buffer.from(ab);
}

async function cleanupAnalyzedVideoFromStorage(
  postId: string,
  videoRows: MediaRow[]
): Promise<void> {
  const supabase = createSupabaseAdminClient();
  const paths = videoRows
    .map((m) => m.storage_path)
    .filter((p): p is string => Boolean(p));

  if (paths.length > 0) {
    await supabase.storage.from(MEDIA_BUCKET).remove(paths);
  }

  const ids = videoRows.map((m) => m.id);
  if (ids.length > 0) {
    await supabase
      .from("media")
      .update({ processing_status: "cleaned", storage_path: null })
      .in("id", ids)
      .eq("post_id", postId);
  }
}

async function processSingleJob(
  job: JobRow & { user_id?: string | null }
): Promise<WorkerRunItemResult> {
  const supabase = createSupabaseAdminClient();
  const postId = job.post_id;
  const startedMs = Date.now();

  if (!postId) {
    const errMsg = "Job has no post_id";
    await supabase
      .from("jobs")
      .update({
        status: "failed",
        last_error: errMsg,
        completed_at: new Date().toISOString(),
      })
      .eq("id", job.id);

    return {
      jobId: job.id,
      postId: "",
      shortcode: null,
      status: "failed",
      stage: "none",
      modelUsed: null,
      title: null,
      inputTokens: null,
      outputTokens: null,
      estimatedCostUsd: null,
      durationMs: Date.now() - startedMs,
      error: errMsg,
    };
  }

  try {
    const { data: postData, error: postErr } = await supabase
      .from("posts")
      .select("*")
      .eq("id", postId)
      .single();

    if (postErr || !postData) {
      throw new Error(postErr?.message ?? "Post not found");
    }
    const post = postData as PostRow & { user_id?: string | null };
    const ownerUserId = job.user_id ?? post.user_id ?? null;
    const ownerScope: ScopedDbContext | undefined = ownerUserId
      ? { supabase, userId: ownerUserId }
      : undefined;
    const force = Boolean(job.payload?.force);

    // Idempotency check: skip re-calling AI if analysis already exists unless forced
    if (!force) {
      const { data: existingAnalysis } = await supabase
        .from("analysis")
        .select("id, title, model_used, analysis_version")
        .eq("post_id", postId)
        .maybeSingle();

      if (
        existingAnalysis &&
        (existingAnalysis.analysis_version as number) >= CURRENT_ANALYSIS_VERSION
      ) {
        if (post.status !== "organized" && post.status !== "analyzed") {
          await supabase
            .from("posts")
            .update({ status: "analyzed", error: null })
            .eq("id", postId);
        }
        await supabase
          .from("jobs")
          .update({
            status: "completed",
            last_error: null,
            completed_at: new Date().toISOString(),
          })
          .eq("id", job.id);

        return {
          jobId: job.id,
          postId,
          shortcode: post.shortcode,
          status: "completed",
          stage: "skipped_idempotent",
          modelUsed: (existingAnalysis.model_used as string | null) ?? null,
          title: (existingAnalysis.title as string | null) ?? null,
          inputTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: 0,
          durationMs: Date.now() - startedMs,
          error: null,
        };
      }
    }

    // Ensure pending media is downloaded if source_url exists
    const { data: initialMedia } = await supabase
      .from("media")
      .select("*")
      .eq("post_id", postId)
      .order("position", { ascending: true });

    const mediaRowsBefore = (initialMedia ?? []) as MediaRow[];
    if (mediaRowsBefore.some((m) => m.processing_status === "pending")) {
      await downloadAndStoreMediaForPost(postId, ownerScope);
    }

    const { data: freshMedia } = await supabase
      .from("media")
      .select("*")
      .eq("post_id", postId)
      .order("position", { ascending: true });

    const mediaRows = (freshMedia ?? []) as MediaRow[];
    const storedVideos = mediaRows.filter(
      (m) => m.kind === "video" && Boolean(m.storage_path)
    );
    const storedImages = mediaRows.filter(
      (m) => m.kind === "image" && Boolean(m.storage_path)
    );
    const storedThumbnails = mediaRows.filter(
      (m) => m.kind === "thumbnail" && Boolean(m.storage_path)
    );

    const ctx: PostAnalysisContext = {
      sourcePlatform: post.source_platform,
      shortcode: post.shortcode,
      url: post.url,
      authorHandle: post.author_handle,
      caption: post.caption,
      savedCollection: post.saved_collection,
      postType: post.post_type,
    };

    const provider = getAIAnalysisProvider();
    let aiResult: ProviderAnalysisResult;
    let stage: WorkerRunItemResult["stage"];
    const hasCaption = Boolean(post.caption?.trim());

    if (
      isCaptionRichEnoughForStage1(
        post,
        storedImages.length > 0 ? storedImages : storedThumbnails,
        storedVideos
      )
    ) {
      stage = "caption";
      aiResult = await provider.analyzeCaption(ctx);
    } else if (storedVideos.length > 0) {
      const videoRow = storedVideos[0]!;
      const videoBuf = await downloadStorageBuffer(videoRow.storage_path!);
      let thumbInput: MediaAssetInput | null = null;
      if (storedThumbnails[0]?.storage_path) {
        const thumbBuf = await downloadStorageBuffer(
          storedThumbnails[0].storage_path
        );
        if (thumbBuf) {
          thumbInput = {
            buffer: thumbBuf,
            mimeType: storedThumbnails[0].mime_type ?? "image/jpeg",
            position: 0,
          };
        }
      }

      if (videoBuf) {
        try {
          stage = "video";
          aiResult = await provider.analyzeVideo(
            ctx,
            {
              buffer: videoBuf,
              mimeType: videoRow.mime_type ?? "video/mp4",
              position: videoRow.position,
            },
            thumbInput
          );
        } catch (videoErr) {
          if (thumbInput) {
            try {
              stage = "image";
              aiResult = await provider.analyzeImage(ctx, thumbInput);
            } catch {
              if (!hasCaption) throw videoErr;
              stage = "caption";
              aiResult = await provider.analyzeCaption(ctx);
            }
          } else if (hasCaption) {
            stage = "caption";
            aiResult = await provider.analyzeCaption(ctx);
          } else {
            throw videoErr;
          }
        }
      } else if (thumbInput) {
        try {
          stage = "image";
          aiResult = await provider.analyzeImage(ctx, thumbInput);
        } catch (thumbErr) {
          if (!hasCaption) throw thumbErr;
          stage = "caption";
          aiResult = await provider.analyzeCaption(ctx);
        }
      } else if (hasCaption) {
        stage = "caption";
        aiResult = await provider.analyzeCaption(ctx);
      } else {
        throw new Error(
          "Stored video could not be read and no caption/thumbnail is available."
        );
      }
    } else if (storedImages.length > 1) {
      const slides: MediaAssetInput[] = [];
      for (const imgRow of storedImages) {
        const buf = await downloadStorageBuffer(imgRow.storage_path!);
        if (buf) {
          slides.push({
            buffer: buf,
            mimeType: imgRow.mime_type ?? "image/jpeg",
            position: imgRow.position,
          });
        }
      }
      if (slides.length > 1) {
        try {
          stage = "carousel";
          aiResult = await provider.analyzeCarousel(ctx, slides);
        } catch (carouselErr) {
          try {
            stage = "image";
            aiResult = await provider.analyzeImage(ctx, slides[0]!);
          } catch {
            if (!hasCaption) throw carouselErr;
            stage = "caption";
            aiResult = await provider.analyzeCaption(ctx);
          }
        }
      } else if (slides.length === 1) {
        try {
          stage = "image";
          aiResult = await provider.analyzeImage(ctx, slides[0]!);
        } catch (imgErr) {
          if (!hasCaption) throw imgErr;
          stage = "caption";
          aiResult = await provider.analyzeCaption(ctx);
        }
      } else if (hasCaption) {
        stage = "caption";
        aiResult = await provider.analyzeCaption(ctx);
      } else {
        throw new Error("Carousel images could not be downloaded from storage.");
      }
    } else if (storedImages.length === 1 || storedThumbnails.length > 0) {
      const imgRow = storedImages[0] ?? storedThumbnails[0]!;
      const buf = await downloadStorageBuffer(imgRow.storage_path!);
      if (buf) {
        try {
          stage = "image";
          aiResult = await provider.analyzeImage(ctx, {
            buffer: buf,
            mimeType: imgRow.mime_type ?? "image/jpeg",
            position: imgRow.position,
          });
        } catch (imgErr) {
          if (!hasCaption) throw imgErr;
          stage = "caption";
          aiResult = await provider.analyzeCaption(ctx);
        }
      } else if (hasCaption) {
        stage = "caption";
        aiResult = await provider.analyzeCaption(ctx);
      } else {
        throw new Error("Image could not be read from storage and caption is empty.");
      }
    } else if (hasCaption) {
      stage = "caption";
      aiResult = await provider.analyzeCaption(ctx);
    } else {
      throw new Error(
        "Post has neither caption nor stored media. Run Pass 2 detail capture first."
      );
    }

    // Persist analysis idempotently
    const { error: upsertErr } = await supabase.from("analysis").upsert(
      {
        ...(ownerUserId ? { user_id: ownerUserId } : {}),
        post_id: postId,
        title: aiResult.output.title,
        summary: aiResult.output.summary,
        full_description: aiResult.output.full_description,
        transcript: aiResult.output.transcript || null,
        on_screen_text: aiResult.output.on_screen_text || null,
        key_points: aiResult.output.key_points,
        entities: aiResult.output.entities,
        topics: aiResult.output.topics,
        tags: aiResult.output.tags,
        content_type: aiResult.output.content_type,
        model_used: aiResult.modelUsed,
        analysis_version: CURRENT_ANALYSIS_VERSION,
        input_tokens: aiResult.inputTokens,
        output_tokens: aiResult.outputTokens,
        processing_cost: aiResult.estimatedCostUsd,
        processing_duration_ms: aiResult.durationMs,
      },
      { onConflict: "post_id" }
    );

    if (upsertErr) {
      throw new Error(`Failed to save analysis: ${upsertErr.message}`);
    }

    // Mark non-video media as analyzed and clean up temporary reel video files
    if (storedVideos.length > 0) {
      await cleanupAnalyzedVideoFromStorage(postId, storedVideos);
    }

    const retainedIds = [...storedImages, ...storedThumbnails].map((m) => m.id);
    if (retainedIds.length > 0) {
      await supabase
        .from("media")
        .update({ processing_status: "analyzed" })
        .in("id", retainedIds);
    }

    // Preserve 'organized' if already categorized in later steps
    const nextPostStatus = post.status === "organized" ? "organized" : "analyzed";
    await supabase
      .from("posts")
      .update({ status: nextPostStatus, error: null })
      .eq("id", postId);

    // Best-effort Part 2 vector indexing for newly analyzed posts
    await indexPostKnowledgeChunks(
      postId,
      ownerScope ? { scope: ownerScope } : undefined
    ).catch(() => null);

    await supabase
      .from("jobs")
      .update({
        status: "completed",
        last_error: null,
        completed_at: new Date().toISOString(),
      })
      .eq("id", job.id);

    return {
      jobId: job.id,
      postId,
      shortcode: post.shortcode,
      status: "completed",
      stage,
      modelUsed: aiResult.modelUsed,
      title: aiResult.output.title,
      inputTokens: aiResult.inputTokens,
      outputTokens: aiResult.outputTokens,
      estimatedCostUsd: aiResult.estimatedCostUsd,
      durationMs: aiResult.durationMs,
      error: null,
    };
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : "Unknown analysis worker error";

    await supabase
      .from("jobs")
      .update({
        status: "failed",
        last_error: errorMessage,
        completed_at: new Date().toISOString(),
      })
      .eq("id", job.id);

    await supabase
      .from("posts")
      .update({
        status: "failed",
        error: errorMessage,
      })
      .eq("id", postId);

    return {
      jobId: job.id,
      postId,
      shortcode: null,
      status: "failed",
      stage: "none",
      modelUsed: null,
      title: null,
      inputTokens: null,
      outputTokens: null,
      estimatedCostUsd: null,
      durationMs: Date.now() - startedMs,
      error: errorMessage,
    };
  }
}

export async function enqueueAnalysisJobs(
  postIds: string[],
  options?: { force?: boolean; scope?: ScopedDbContext }
): Promise<{ enqueued: number; skipped: number }> {
  if (postIds.length === 0) return { enqueued: 0, skipped: 0 };
  const { supabase, userId } = await resolveScopedDb(options?.scope);
  const force = Boolean(options?.force);

  let eligibleIds = Array.from(new Set(postIds));
  if (!force) {
    const { data: existingAnalyses } = await supabase
      .from("analysis")
      .select("post_id")
      .eq("user_id", userId)
      .in("post_id", eligibleIds);
    const analyzedSet = new Set(
      (existingAnalyses ?? []).map((a) => a.post_id as string)
    );
    eligibleIds = eligibleIds.filter((id) => !analyzedSet.has(id));
  }

  const { data: activeJobs } = await supabase
    .from("jobs")
    .select("post_id")
    .eq("user_id", userId)
    .eq("type", "analyze_post")
    .in("status", ["pending", "running"])
    .in("post_id", eligibleIds);

  const activeSet = new Set(
    (activeJobs ?? []).map((j) => j.post_id as string).filter(Boolean)
  );

  const toInsert = eligibleIds
    .filter((id) => !activeSet.has(id))
    .map((id) => ({
      user_id: userId,
      post_id: id,
      type: "analyze_post",
      status: "pending" as const,
      attempts: 0,
      max_attempts: 3,
      payload: force ? { force: true } : {},
    }));

  if (toInsert.length === 0) {
    return { enqueued: 0, skipped: postIds.length };
  }

  const { data: inserted, error } = await supabase
    .from("jobs")
    .insert(toInsert)
    .select("id");

  if (error) {
    throw new Error(`Failed to enqueue analysis jobs: ${error.message}`);
  }

  const enqueued = inserted?.length ?? 0;
  return { enqueued, skipped: postIds.length - enqueued };
}

export async function enqueueSamplePosts(
  limit = 20,
  scope?: ScopedDbContext
): Promise<{ selected: number; enqueued: number; postIds: string[] }> {
  const scoped = await resolveScopedDb(scope);
  const { supabase, userId } = scoped;
  const safeLimit = Math.min(Math.max(1, limit), 50);

  // Pick eligible unanalyzed posts (preferring downloaded/captured before needs_detail)
  const { data: candidates, error } = await supabase
    .from("posts")
    .select("id, status, caption, created_at")
    .eq("user_id", userId)
    .in("status", ["downloaded", "captured", "needs_detail"])
    .order("created_at", { ascending: true })
    .limit(safeLimit * 3);

  if (error) {
    throw new Error(`Failed to select sample posts: ${error.message}`);
  }

  const rankWeight = (status: string) =>
    status === "downloaded" ? 0 : status === "captured" ? 1 : 2;

  const sorted = [...(candidates ?? [])].sort(
    (a, b) => rankWeight(a.status as string) - rankWeight(b.status as string)
  );

  const candidateIds = sorted.map((c) => c.id as string);
  if (candidateIds.length === 0) {
    return { selected: 0, enqueued: 0, postIds: [] };
  }

  const { data: alreadyAnalyzed } = await supabase
    .from("analysis")
    .select("post_id")
    .eq("user_id", userId)
    .in("post_id", candidateIds);

  const analyzedSet = new Set(
    (alreadyAnalyzed ?? []).map((a) => a.post_id as string)
  );

  const selectedIds = candidateIds
    .filter((id) => !analyzedSet.has(id))
    .slice(0, safeLimit);

  const { enqueued } = await enqueueAnalysisJobs(selectedIds, { scope: scoped });
  return { selected: selectedIds.length, enqueued, postIds: selectedIds };
}

export async function enqueueAllEligiblePosts(options?: {
  retryFailed?: boolean;
  limit?: number;
  scope?: ScopedDbContext;
}): Promise<{ eligibleCount: number; enqueued: number; retried: number }> {
  const scoped = await resolveScopedDb(options?.scope);
  const { supabase, userId } = scoped;
  await recoverStaleRunningJobs(2, scoped);

  let retried = 0;
  if (options?.retryFailed) {
    const retryRes = await retryFailedAnalysisJobs(undefined, scoped);
    retried = retryRes.retried;
  }

  const safeLimit = Math.min(Math.max(1, options?.limit ?? 300), 500);
  const statuses = options?.retryFailed
    ? ["downloaded", "captured", "needs_detail", "failed"]
    : ["downloaded", "captured", "needs_detail"];

  const { data: candidates, error } = await supabase
    .from("posts")
    .select("id, status, created_at")
    .eq("user_id", userId)
    .in("status", statuses)
    .order("created_at", { ascending: true })
    .limit(safeLimit);

  if (error) {
    throw new Error(`Failed to load eligible posts: ${error.message}`);
  }

  const candidateIds = (candidates ?? []).map((p) => p.id as string);
  if (candidateIds.length === 0) {
    return { eligibleCount: 0, enqueued: 0, retried };
  }

  const { enqueued } = await enqueueAnalysisJobs(candidateIds, {
    force: Boolean(options?.retryFailed),
    scope: scoped,
  });

  return {
    eligibleCount: candidateIds.length,
    enqueued,
    retried,
  };
}

export async function retryFailedAnalysisJobs(
  postId?: string,
  scope?: ScopedDbContext
): Promise<{ retried: number }> {
  const scoped = await resolveScopedDb(scope);
  const { supabase, userId } = scoped;
  await recoverStaleRunningJobs(2, scoped);

  if (postId) {
    // Re-queue failed job if one exists, or enqueue fresh job
    const { data: failedJob } = await supabase
      .from("jobs")
      .select("id")
      .eq("user_id", userId)
      .eq("post_id", postId)
      .eq("type", "analyze_post")
      .eq("status", "failed")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (failedJob?.id) {
      await supabase
        .from("jobs")
        .update({
          status: "pending",
          last_error: null,
          started_at: null,
          completed_at: null,
        })
        .eq("id", failedJob.id)
        .eq("user_id", userId);
      return { retried: 1 };
    }

    const { enqueued } = await enqueueAnalysisJobs([postId], {
      force: true,
      scope: scoped,
    });
    return { retried: enqueued };
  }

  const { data: failedJobs, error } = await supabase
    .from("jobs")
    .select("id, post_id")
    .eq("user_id", userId)
    .eq("type", "analyze_post")
    .eq("status", "failed")
    .order("created_at", { ascending: true })
    .limit(50);

  if (error) {
    throw new Error(`Failed to fetch failed jobs: ${error.message}`);
  }

  if (!failedJobs || failedJobs.length === 0) {
    return { retried: 0 };
  }

  const ids = failedJobs.map((j) => j.id as string);
  await supabase
    .from("jobs")
    .update({
      status: "pending",
      last_error: null,
      started_at: null,
      completed_at: null,
    })
    .eq("user_id", userId)
    .in("id", ids);

  return { retried: ids.length };
}

export async function recoverStaleRunningJobs(
  staleMinutes = 2,
  scope?: ScopedDbContext
): Promise<number> {
  const supabase = scope?.supabase ?? createSupabaseAdminClient();
  const cutoffIso = new Date(Date.now() - staleMinutes * 60_000).toISOString();

  let query = supabase
    .from("jobs")
    .update({
      status: "pending",
      started_at: null,
      last_error: "Recovered from stale running state (previous request timed out or stopped).",
    })
    .eq("type", "analyze_post")
    .eq("status", "running")
    .lt("started_at", cutoffIso);

  if (scope?.userId) {
    query = query.eq("user_id", scope.userId);
  }

  const { data: stale } = await query.select("id");

  return stale?.length ?? 0;
}

export async function processPendingAnalysisJobs(options?: {
  concurrency?: number;
  maxJobs?: number;
  postIdsFilter?: string[];
  userId?: string;
}): Promise<WorkerRunSummary> {
  const supabase = createSupabaseAdminClient();
  await recoverStaleRunningJobs(2, options?.userId ? { supabase, userId: options.userId } : undefined);
  const concurrency = Math.min(Math.max(1, options?.concurrency ?? 2), 3);
  const maxJobs = Math.min(Math.max(1, options?.maxJobs ?? 20), 50);

  let query = supabase
    .from("jobs")
    .select("*")
    .eq("type", "analyze_post")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(maxJobs);

  if (options?.userId) {
    query = query.eq("user_id", options.userId);
  }
  if (options?.postIdsFilter && options.postIdsFilter.length > 0) {
    query = query.in("post_id", options.postIdsFilter);
  }

  const { data: pendingJobs, error } = await query;
  if (error) {
    throw new Error(`Failed to load pending jobs: ${error.message}`);
  }

  const queue = (pendingJobs ?? []) as JobRow[];
  const results: WorkerRunItemResult[] = [];

  async function claimAndProcessNext(): Promise<void> {
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) break;

      // Optimistic claim so parallel workers don't double-process the same job
      const { data: claimed, error: claimErr } = await supabase
        .from("jobs")
        .update({
          status: "running",
          started_at: new Date().toISOString(),
          attempts: (next.attempts ?? 0) + 1,
        })
        .eq("id", next.id)
        .eq("status", "pending")
        .select("*")
        .maybeSingle();

      if (claimErr || !claimed) {
        continue;
      }

      const itemResult = await processSingleJob(claimed as JobRow);
      results.push(itemResult);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(queue.length, 1)) }, () =>
    claimAndProcessNext()
  );
  await Promise.all(workers);

  const succeeded = results.filter((r) => r.status === "completed").length;
  const failed = results.filter((r) => r.status === "failed").length;
  const totalInputTokens = results.reduce(
    (sum, r) => sum + (r.inputTokens ?? 0),
    0
  );
  const totalOutputTokens = results.reduce(
    (sum, r) => sum + (r.outputTokens ?? 0),
    0
  );
  const totalEstimatedCostUsd = Number(
    results
      .reduce((sum, r) => sum + (r.estimatedCostUsd ?? 0), 0)
      .toFixed(6)
  );

  if (results.length > 0 && options?.userId) {
    await supabase.from("sync_logs").insert({
      user_id: options.userId,
      source: "worker",
      event_type: "analysis_run",
      message: `Analyzed ${results.length} post(s): ${succeeded} succeeded, ${failed} failed (est. $${totalEstimatedCostUsd.toFixed(6)}).`,
      details: {
        processed: results.length,
        succeeded,
        failed,
        totalInputTokens,
        totalOutputTokens,
        totalEstimatedCostUsd,
      },
    });
  }

  return {
    processed: results.length,
    succeeded,
    failed,
    totalInputTokens,
    totalOutputTokens,
    totalEstimatedCostUsd,
    results,
  };
}
