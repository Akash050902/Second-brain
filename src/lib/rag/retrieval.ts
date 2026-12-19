import "server-only";
import { getAIEmbeddingProvider } from "@/lib/ai/embeddings";
import {
  fetchHydratedPostsByIds,
  type LibraryPostCard,
} from "@/lib/library/queries";
import {
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";
import type { PostType } from "@/lib/types/database";

export type RetrievalMode = "hybrid" | "semantic" | "keyword";

export interface HybridRetrievalInput {
  query: string;
  limit?: number;
  categoryId?: string | null;
  postType?: PostType | null;
  sourcePlatform?: string | null;
  favouritesOnly?: boolean;
  authorHandle?: string | null;
  mode?: RetrievalMode;
  minSimilarity?: number;
}

export interface MatchedKnowledgeChunk {
  chunkId: string;
  sourceField: string;
  chunkIndex: number;
  content: string;
  similarity: number;
}

export interface HybridRetrievalMatch {
  post: LibraryPostCard;
  rrfScore: number;
  vectorRank: number | null;
  keywordRank: number | null;
  bestSimilarity: number | null;
  keywordScore: number | null;
  matchedFields: string[];
  matchedChunks: MatchedKnowledgeChunk[];
  snippet: string | null;
}

export interface RetrievalDiagnostics {
  modeUsed: RetrievalMode;
  vectorUsed: boolean;
  keywordUsed: boolean;
  vectorWarning: string | null;
  embeddingModelUsed: string | null;
  vectorMatchCount: number;
  keywordMatchCount: number;
  totalLibraryPosts: number;
  indexedPostsCount: number;
  unanalyzedPostsCount: number;
  unindexedAnalyzedCount: number;
  durationMs: number;
}

export interface HybridRetrievalResponse {
  query: string;
  matches: HybridRetrievalMatch[];
  diagnostics: RetrievalDiagnostics;
}

interface VectorRpcRow {
  chunk_id: string;
  post_id: string;
  source_field: string;
  chunk_index: number;
  content: string;
  metadata: Record<string, unknown>;
  similarity: number;
}

const RRF_K = 60;

function trimSnippet(text: string | null | undefined, maxLen = 220): string | null {
  if (!text) return null;
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function matchesMetadataFilters(
  post: LibraryPostCard,
  filters: {
    allowedCategoryIds: Set<string> | null;
    postType: PostType | null;
    sourcePlatform: string | null;
    favouritesOnly: boolean;
    authorHandle: string | null;
  }
): boolean {
  if (filters.postType && post.post_type !== filters.postType) return false;
  if (
    filters.sourcePlatform &&
    post.source_platform.toLowerCase() !== filters.sourcePlatform.toLowerCase()
  ) {
    return false;
  }
  if (filters.favouritesOnly && !post.is_favourite) return false;
  if (filters.authorHandle) {
    const target = filters.authorHandle.replace(/^@+/, "").toLowerCase();
    const actual = (post.author_handle ?? "").replace(/^@+/, "").toLowerCase();
    if (!actual.includes(target)) return false;
  }
  if (filters.allowedCategoryIds) {
    const hasCat = post.categories.some((c) =>
      filters.allowedCategoryIds!.has(c.id)
    );
    if (!hasCat) return false;
  }
  return true;
}

export async function retrieveHybridKnowledge(
  input: HybridRetrievalInput,
  scope?: ScopedDbContext
): Promise<HybridRetrievalResponse> {
  const startedAt = Date.now();
  const query = input.query.trim();
  const limit = Math.min(Math.max(1, input.limit ?? 12), 40);
  const mode: RetrievalMode = input.mode ?? "hybrid";
  const minSimilarity = input.minSimilarity ?? 0.3;
  const categoryId = input.categoryId?.trim() || null;
  const postType = input.postType ?? null;
  const sourcePlatform = input.sourcePlatform?.trim().toLowerCase() || null;
  const favouritesOnly = Boolean(input.favouritesOnly);
  const authorHandle = input.authorHandle?.trim() || null;

  const { supabase, userId } = await resolveScopedDb(scope);

  // Resolve allowed category IDs (parent + child subcategories) and library coverage diagnostics
  const [
    catsRes,
    totalPostsRes,
    analyzedRes,
    unanalyzedRes,
    indexedChunksRes,
  ] = await Promise.all([
    categoryId
      ? supabase
          .from("categories")
          .select("id, parent_id")
          .eq("user_id", userId)
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .in("status", ["analyzed", "organized"]),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .in("status", ["captured", "downloaded", "needs_detail"]),
    supabase
      .from("knowledge_chunks")
      .select("post_id")
      .eq("user_id", userId)
      .not("embedding", "is", null),
  ]);

  let allowedCategoryIds: Set<string> | null = null;
  if (categoryId) {
    const allCats = (catsRes.data ?? []) as Array<{
      id: string;
      parent_id: string | null;
    }>;
    const childIds = allCats
      .filter((c) => c.parent_id === categoryId)
      .map((c) => c.id);
    allowedCategoryIds = new Set([categoryId, ...childIds]);
  }

  const totalLibraryPosts = totalPostsRes.count ?? 0;
  const analyzedCount = analyzedRes.count ?? 0;
  const unanalyzedPostsCount = unanalyzedRes.count ?? 0;
  const indexedPostIdsSet = new Set(
    (indexedChunksRes.data ?? []).map((r) => r.post_id as string)
  );
  const indexedPostsCount = indexedPostIdsSet.size;
  const unindexedAnalyzedCount = Math.max(0, analyzedCount - indexedPostsCount);

  if (!query) {
    return {
      query: "",
      matches: [],
      diagnostics: {
        modeUsed: mode,
        vectorUsed: false,
        keywordUsed: false,
        vectorWarning: null,
        embeddingModelUsed: null,
        vectorMatchCount: 0,
        keywordMatchCount: 0,
        totalLibraryPosts,
        indexedPostsCount,
        unanalyzedPostsCount,
        unindexedAnalyzedCount,
        durationMs: Date.now() - startedAt,
      },
    };
  }

  // Run semantic vector retrieval + keyword FTS in parallel
  const runSemantic = async (): Promise<{
    rows: VectorRpcRow[];
    modelUsed: string | null;
    warning: string | null;
  }> => {
    if (mode === "keyword" || indexedPostsCount === 0) {
      return {
        rows: [],
        modelUsed: null,
        warning:
          mode !== "keyword" && indexedPostsCount === 0
            ? "No embedded knowledge chunks indexed yet; using keyword search."
            : null,
      };
    }

    try {
      const embedProvider = getAIEmbeddingProvider();
      const qEmbed = await embedProvider.embedQuery(query);
      const { data, error } = await supabase.rpc("match_knowledge_chunks", {
        query_embedding: qEmbed.embedding,
        match_count: 36,
        min_similarity: minSimilarity,
        filter_category_id: categoryId,
        filter_post_type: postType,
        filter_favourites_only: favouritesOnly,
        target_user_id: userId,
      });

      if (error) {
        return {
          rows: [],
          modelUsed: qEmbed.modelUsed,
          warning: `Vector search fallback (${error.message}).`,
        };
      }

      return {
        rows: (data ?? []) as VectorRpcRow[],
        modelUsed: qEmbed.modelUsed,
        warning: null,
      };
    } catch (err) {
      return {
        rows: [],
        modelUsed: null,
        warning:
          err instanceof Error
            ? `Vector search fallback (${err.message}).`
            : "Vector search unavailable; using keyword fallback.",
      };
    }
  };

  const runKeyword = async (): Promise<
    Array<{ postId: string; score: number }>
  > => {
    if (mode === "semantic") return [];

    const scoreMap = new Map<string, number>();

    const { data: ftsRows } = await supabase.rpc("search_library_posts", {
      query_text: query,
      max_results: 40,
      target_user_id: userId,
    });

    for (const row of (ftsRows ?? []) as Array<{
      post_id: string;
      rank: number;
    }>) {
      scoreMap.set(row.post_id, Math.max(0.01, Number(row.rank ?? 0.01)));
    }

    // Also include direct shortcode / author / caption / title substring matches
    const cleanToken = query.replace(/^@+/, "").slice(0, 64);
    if (cleanToken.length >= 2) {
      const safeToken = cleanToken.replace(/[,%()]/g, " ").trim();
      if (safeToken) {
        const [{ data: directPosts }, { data: directAnalysis }] =
          await Promise.all([
            supabase
              .from("posts")
              .select("id")
              .eq("user_id", userId)
              .or(
                `shortcode.ilike.%${safeToken}%,author_handle.ilike.%${safeToken}%,caption.ilike.%${safeToken}%`
              )
              .limit(25),
            supabase
              .from("analysis")
              .select("post_id")
              .eq("user_id", userId)
              .or(`title.ilike.%${safeToken}%,summary.ilike.%${safeToken}%`)
              .limit(25),
          ]);

        for (const r of directPosts ?? []) {
          const pid = r.id as string;
          if (!scoreMap.has(pid)) scoreMap.set(pid, 0.05);
        }
        for (const r of directAnalysis ?? []) {
          const pid = r.post_id as string;
          if (!scoreMap.has(pid)) scoreMap.set(pid, 0.05);
        }
      }
    }

    return Array.from(scoreMap.entries())
      .map(([postId, score]) => ({ postId, score }))
      .sort((a, b) => b.score - a.score);
  };

  const [vectorRes, keywordEntries] = await Promise.all([
    runSemantic(),
    runKeyword(),
  ]);

  // Aggregate chunks per post for vector ranking
  const chunksByPost = new Map<string, MatchedKnowledgeChunk[]>();
  const vectorPostBestSim = new Map<string, number>();
  const vectorRankedPostIds: string[] = [];

  for (const row of vectorRes.rows) {
    let list = chunksByPost.get(row.post_id);
    if (!list) {
      list = [];
      chunksByPost.set(row.post_id, list);
      vectorRankedPostIds.push(row.post_id);
    }
    if (list.length < 3) {
      list.push({
        chunkId: row.chunk_id,
        sourceField: row.source_field,
        chunkIndex: row.chunk_index,
        content: row.content,
        similarity: Number(row.similarity),
      });
    }
    const prev = vectorPostBestSim.get(row.post_id) ?? 0;
    if (row.similarity > prev) {
      vectorPostBestSim.set(row.post_id, Number(row.similarity));
    }
  }

  // Hydrate all candidate posts at once
  const candidateIds = Array.from(
    new Set([
      ...vectorRankedPostIds,
      ...keywordEntries.map((k) => k.postId),
    ])
  );

  const hydratedMap = await fetchHydratedPostsByIds(candidateIds, {
    supabase,
    userId,
  });

  // Filter candidate lists consistently by categoryId, postType, favouritesOnly, authorHandle
  const filterOpts = {
    allowedCategoryIds,
    postType,
    sourcePlatform,
    favouritesOnly,
    authorHandle,
  };

  const filteredVectorIds = vectorRankedPostIds.filter((id) => {
    const p = hydratedMap.get(id);
    return p ? matchesMetadataFilters(p, filterOpts) : false;
  });

  const filteredKeywordEntries = keywordEntries.filter((k) => {
    const p = hydratedMap.get(k.postId);
    return p ? matchesMetadataFilters(p, filterOpts) : false;
  });

  const vectorRankMap = new Map<string, number>();
  filteredVectorIds.forEach((id, idx) => vectorRankMap.set(id, idx + 1));

  const keywordRankMap = new Map<string, { rank: number; score: number }>();
  filteredKeywordEntries.forEach((entry, idx) =>
    keywordRankMap.set(entry.postId, { rank: idx + 1, score: entry.score })
  );

  const validCandidateIds = Array.from(
    new Set([
      ...filteredVectorIds,
      ...filteredKeywordEntries.map((k) => k.postId),
    ])
  );

  // Reciprocal Rank Fusion (RRF) scoring
  const fused: HybridRetrievalMatch[] = validCandidateIds
    .map((postId) => {
      const post = hydratedMap.get(postId)!;
      const vRank = vectorRankMap.get(postId) ?? null;
      const kwInfo = keywordRankMap.get(postId) ?? null;
      const kRank = kwInfo?.rank ?? null;

      let rrfScore = 0;
      if (vRank !== null) rrfScore += 1.25 / (RRF_K + vRank);
      if (kRank !== null) rrfScore += 1.0 / (RRF_K + kRank);
      // Small consensus boost when both semantic & keyword agree
      if (vRank !== null && kRank !== null) rrfScore += 0.004;

      const matchedChunks = chunksByPost.get(postId) ?? [];
      const matchedFields = Array.from(
        new Set(matchedChunks.map((c) => c.sourceField))
      );
      if (kRank !== null && matchedFields.length === 0) {
        matchedFields.push("keyword");
      }

      const snippet =
        trimSnippet(matchedChunks[0]?.content) ??
        trimSnippet(post.analysis?.summary) ??
        trimSnippet(post.analysis?.transcript) ??
        trimSnippet(post.caption);

      return {
        post,
        rrfScore: Number(rrfScore.toFixed(6)),
        vectorRank: vRank,
        keywordRank: kRank,
        bestSimilarity: vectorPostBestSim.get(postId) ?? null,
        keywordScore: kwInfo?.score ?? null,
        matchedFields,
        matchedChunks,
        snippet,
      };
    })
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, limit);

  return {
    query,
    matches: fused,
    diagnostics: {
      modeUsed: mode,
      vectorUsed: filteredVectorIds.length > 0 || (mode !== "keyword" && !vectorRes.warning && indexedPostsCount > 0),
      keywordUsed: mode !== "semantic",
      vectorWarning: vectorRes.warning,
      embeddingModelUsed: vectorRes.modelUsed,
      vectorMatchCount: filteredVectorIds.length,
      keywordMatchCount: filteredKeywordEntries.length,
      totalLibraryPosts,
      indexedPostsCount,
      unanalyzedPostsCount,
      unindexedAnalyzedCount,
      durationMs: Date.now() - startedAt,
    },
  };
}
