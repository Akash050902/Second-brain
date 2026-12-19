import "server-only";
import { getAIEmbeddingProvider } from "@/lib/ai/embeddings";
import { buildPostKnowledgeChunks } from "@/lib/rag/chunker";
import {
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";
import type { AnalysisRow, NoteRow, PostRow } from "@/lib/types/database";

export interface PostIndexResult {
  postId: string;
  status: "indexed" | "unchanged" | "skipped_empty" | "failed";
  chunksTotal: number;
  chunksEmbedded: number;
  chunksReused: number;
  chunksDeleted: number;
  modelUsed: string | null;
  inputTokens: number;
  estimatedCostUsd: number;
  error: string | null;
}

export interface BatchEmbeddingSummary {
  processed: number;
  indexedPosts: number;
  unchangedPosts: number;
  skippedPosts: number;
  failedPosts: number;
  chunksEmbedded: number;
  chunksReused: number;
  totalInputTokens: number;
  totalEstimatedCostUsd: number;
  modelUsed: string | null;
  errors: Array<{ postId: string; error: string }>;
}

export interface EmbeddingStats {
  eligiblePosts: number;
  indexedPosts: number;
  pendingPosts: number;
  totalChunks: number;
  modelsUsed: Array<{ model: string; chunks: number }>;
  activeProvider: string;
  activeModel: string;
}

export async function indexPostKnowledgeChunks(
  postId: string,
  options: { force?: boolean; scope?: ScopedDbContext } = {}
): Promise<PostIndexResult> {
  const { supabase, userId } = await resolveScopedDb(options.scope);
  const provider = getAIEmbeddingProvider();

  try {
    const [postRes, analysisRes, notesRes, catRes, existingRes] =
      await Promise.all([
        supabase
          .from("posts")
          .select(
            "id, shortcode, source_platform, url, author_handle, caption, post_type, saved_collection, notes, status"
          )
          .eq("id", postId)
          .eq("user_id", userId)
          .maybeSingle(),
        supabase
          .from("analysis")
          .select(
            "title, summary, full_description, transcript, on_screen_text, key_points, entities, topics, tags, content_type"
          )
          .eq("post_id", postId)
          .eq("user_id", userId)
          .maybeSingle(),
        supabase
          .from("notes")
          .select("author_type, content")
          .eq("post_id", postId)
          .eq("user_id", userId)
          .order("created_at", { ascending: true }),
        supabase
          .from("post_categories")
          .select("category:categories(name)")
          .eq("post_id", postId)
          .eq("user_id", userId),
        supabase
          .from("knowledge_chunks")
          .select("id, source_field, chunk_index, content_hash, embedding_model")
          .eq("post_id", postId)
          .eq("user_id", userId),
      ]);

    if (postRes.error || !postRes.data) {
      throw new Error(postRes.error?.message ?? "Post not found");
    }

    const post = postRes.data as Pick<
      PostRow,
      | "id"
      | "shortcode"
      | "source_platform"
      | "url"
      | "author_handle"
      | "caption"
      | "post_type"
      | "saved_collection"
      | "notes"
      | "status"
    >;
    const analysis = (analysisRes.data ?? null) as Pick<
      AnalysisRow,
      | "title"
      | "summary"
      | "full_description"
      | "transcript"
      | "on_screen_text"
      | "key_points"
      | "entities"
      | "topics"
      | "tags"
      | "content_type"
    > | null;
    const noteRows = (notesRes.data ?? []) as Array<
      Pick<NoteRow, "author_type" | "content">
    >;

    const categoryNames = Array.from(
      new Set(
        (catRes.data ?? [])
          .map((row) => {
            const cat = Array.isArray(row.category)
              ? row.category[0]
              : row.category;
            return (cat as { name?: string } | null)?.name ?? null;
          })
          .filter((n): n is string => Boolean(n))
      )
    );

    const drafts = buildPostKnowledgeChunks({
      post,
      analysis,
      noteRows,
      categoryNames,
      embeddingModel: provider.modelName,
    });

    const existingRows = (existingRes.data ?? []) as Array<{
      id: string;
      source_field: string;
      chunk_index: number;
      content_hash: string | null;
      embedding_model: string | null;
    }>;

    const existingByKey = new Map<
      string,
      (typeof existingRows)[number]
    >();
    for (const row of existingRows) {
      existingByKey.set(`${row.source_field}:${row.chunk_index}`, row);
    }

    if (drafts.length === 0) {
      if (existingRows.length > 0) {
        await supabase
          .from("knowledge_chunks")
          .delete()
          .in(
            "id",
            existingRows.map((r) => r.id)
          );
      }
      return {
        postId,
        status: "skipped_empty",
        chunksTotal: 0,
        chunksEmbedded: 0,
        chunksReused: 0,
        chunksDeleted: existingRows.length,
        modelUsed: null,
        inputTokens: 0,
        estimatedCostUsd: 0,
        error: null,
      };
    }

    const draftKeys = new Set(
      drafts.map((d) => `${d.source_field}:${d.chunk_index}`)
    );
    const staleIds = existingRows
      .filter((r) => !draftKeys.has(`${r.source_field}:${r.chunk_index}`))
      .map((r) => r.id);

    const toEmbed = options.force
      ? drafts
      : drafts.filter((d) => {
          const existing = existingByKey.get(
            `${d.source_field}:${d.chunk_index}`
          );
          if (!existing) return true;
          return (
            existing.content_hash !== d.content_hash ||
            existing.embedding_model !== provider.modelName
          );
        });

    let chunksDeleted = 0;
    if (staleIds.length > 0) {
      const { error: delErr } = await supabase
        .from("knowledge_chunks")
        .delete()
        .in("id", staleIds);
      if (delErr) {
        throw new Error(`Failed to remove stale chunks: ${delErr.message}`);
      }
      chunksDeleted = staleIds.length;
    }

    if (toEmbed.length === 0) {
      return {
        postId,
        status: "unchanged",
        chunksTotal: drafts.length,
        chunksEmbedded: 0,
        chunksReused: drafts.length,
        chunksDeleted,
        modelUsed: provider.modelName,
        inputTokens: 0,
        estimatedCostUsd: 0,
        error: null,
      };
    }

    // Batch embeddings in slices of 20 chunks per request
    const allVectors: number[][] = [];
    let totalInputTokens = 0;
    let totalCost = 0;
    let modelUsed = provider.modelName;

    for (let i = 0; i < toEmbed.length; i += 20) {
      const slice = toEmbed.slice(i, i + 20);
      const embedRes = await provider.embedDocuments(
        slice.map((d) => d.content)
      );
      allVectors.push(...embedRes.embeddings);
      modelUsed = embedRes.modelUsed;
      totalInputTokens += embedRes.inputTokens ?? 0;
      totalCost += embedRes.estimatedCostUsd ?? 0;
    }

    const upsertRows = toEmbed.map((d, idx) => ({
      user_id: userId,
      post_id: postId,
      source_field: d.source_field,
      chunk_index: d.chunk_index,
      content: d.content,
      embedding: JSON.stringify(allVectors[idx]),
      embedding_model: modelUsed,
      content_hash: d.content_hash,
      token_count: d.token_count,
      metadata: d.metadata,
    }));

    const { error: upsertErr } = await supabase
      .from("knowledge_chunks")
      .upsert(upsertRows, { onConflict: "post_id,source_field,chunk_index" });

    if (upsertErr) {
      throw new Error(`Failed to upsert knowledge chunks: ${upsertErr.message}`);
    }

    return {
      postId,
      status: "indexed",
      chunksTotal: drafts.length,
      chunksEmbedded: toEmbed.length,
      chunksReused: drafts.length - toEmbed.length,
      chunksDeleted,
      modelUsed,
      inputTokens: totalInputTokens,
      estimatedCostUsd: Number(totalCost.toFixed(6)),
      error: null,
    };
  } catch (err) {
    return {
      postId,
      status: "failed",
      chunksTotal: 0,
      chunksEmbedded: 0,
      chunksReused: 0,
      chunksDeleted: 0,
      modelUsed: null,
      inputTokens: 0,
      estimatedCostUsd: 0,
      error: err instanceof Error ? err.message : "Unknown embedding error",
    };
  }
}

export async function getEmbeddingStats(
  scope?: ScopedDbContext
): Promise<EmbeddingStats> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const provider = getAIEmbeddingProvider();

  const [eligibleRes, chunksRes] = await Promise.all([
    supabase
      .from("posts")
      .select("id")
      .eq("user_id", userId)
      .in("status", ["analyzed", "organized"]),
    supabase
      .from("knowledge_chunks")
      .select("post_id, embedding_model")
      .eq("user_id", userId)
      .not("embedding", "is", null),
  ]);

  const eligibleIds = new Set(
    (eligibleRes.data ?? []).map((r) => r.id as string)
  );
  const indexedIds = new Set<string>();
  const modelCountMap = new Map<string, number>();

  for (const row of chunksRes.data ?? []) {
    indexedIds.add(row.post_id as string);
    const m = (row.embedding_model as string | null) ?? "unknown";
    modelCountMap.set(m, (modelCountMap.get(m) ?? 0) + 1);
  }

  let pendingCount = 0;
  for (const id of eligibleIds) {
    if (!indexedIds.has(id)) pendingCount++;
  }

  return {
    eligiblePosts: eligibleIds.size,
    indexedPosts: indexedIds.size,
    pendingPosts: pendingCount,
    totalChunks: (chunksRes.data ?? []).length,
    modelsUsed: Array.from(modelCountMap.entries()).map(([model, chunks]) => ({
      model,
      chunks,
    })),
    activeProvider: provider.name,
    activeModel: provider.modelName,
  };
}

export async function syncEmbeddingsBatch(
  options: {
    limit?: number;
    forceReindex?: boolean;
    postId?: string;
  } = {},
  scope?: ScopedDbContext
): Promise<BatchEmbeddingSummary> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const limit = Math.min(Math.max(1, options.limit ?? 25), 100);

  let targetPostIds: string[] = [];

  if (options.postId) {
    targetPostIds = [options.postId];
  } else {
    const { data: eligiblePosts, error: postErr } = await supabase
      .from("posts")
      .select("id")
      .eq("user_id", userId)
      .in("status", ["analyzed", "organized"])
      .order("updated_at", { ascending: false })
      .limit(500);

    if (postErr) {
      throw new Error(`Failed to query eligible posts: ${postErr.message}`);
    }

    const allEligibleIds = (eligiblePosts ?? []).map((p) => p.id as string);

    if (options.forceReindex) {
      targetPostIds = allEligibleIds.slice(0, limit);
    } else {
      const { data: indexedRows } = await supabase
        .from("knowledge_chunks")
        .select("post_id")
        .eq("user_id", userId)
        .not("embedding", "is", null);

      const indexedSet = new Set(
        (indexedRows ?? []).map((r) => r.post_id as string)
      );
      targetPostIds = allEligibleIds
        .filter((id) => !indexedSet.has(id))
        .slice(0, limit);
    }
  }

  const results: PostIndexResult[] = [];
  const concurrency = 3;
  for (let i = 0; i < targetPostIds.length; i += concurrency) {
    const slice = targetPostIds.slice(i, i + concurrency);
    const batch = await Promise.all(
      slice.map((pid) =>
        indexPostKnowledgeChunks(pid, {
          force: options.forceReindex,
          scope: { supabase, userId },
        })
      )
    );
    results.push(...batch);
  }

  const summary: BatchEmbeddingSummary = {
    processed: results.length,
    indexedPosts: results.filter((r) => r.status === "indexed").length,
    unchangedPosts: results.filter((r) => r.status === "unchanged").length,
    skippedPosts: results.filter((r) => r.status === "skipped_empty").length,
    failedPosts: results.filter((r) => r.status === "failed").length,
    chunksEmbedded: results.reduce((s, r) => s + r.chunksEmbedded, 0),
    chunksReused: results.reduce((s, r) => s + r.chunksReused, 0),
    totalInputTokens: results.reduce((s, r) => s + r.inputTokens, 0),
    totalEstimatedCostUsd: Number(
      results.reduce((s, r) => s + r.estimatedCostUsd, 0).toFixed(6)
    ),
    modelUsed: results.find((r) => r.modelUsed)?.modelUsed ?? null,
    errors: results
      .filter((r) => r.status === "failed" && r.error)
      .map((r) => ({ postId: r.postId, error: r.error! })),
  };

  if (summary.processed > 0) {
    await supabase.from("sync_logs").insert({
      user_id: userId,
      source: "worker",
      event_type: "embeddings_sync",
      message: `Embeddings sync: ${summary.indexedPosts} indexed, ${summary.unchangedPosts} unchanged, ${summary.failedPosts} failed (${summary.chunksEmbedded} chunk(s) embedded).`,
      details: {
        ...summary,
        errors: summary.errors.slice(0, 10),
      },
    });
  }

  return summary;
}
