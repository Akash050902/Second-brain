import "server-only";
import {
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";
import type {
  AnalysisRow,
  AssignedBy,
  MediaRow,
  PostRow,
} from "@/lib/types/database";

export interface LibraryCategoryNode {
  id: string;
  name: string;
  description: string | null;
  parent_id: string | null;
  post_count: number;
}

export interface LibraryCounts {
  all: number;
  images: number;
  carousels: number;
  reels: number;
  needsAnalysis: number;
  failed: number;
  favourites: number;
  captured: number;
  downloaded: number;
  analyzed: number;
  organized: number;
  needsDetail: number;
  platforms: Array<{ platform: string; count: number }>;
}

export interface LibraryPostCard {
  id: string;
  shortcode: string | null;
  source_platform: string;
  url: string;
  author_handle: string | null;
  caption: string | null;
  post_type: PostRow["post_type"];
  posted_at: string | null;
  saved_collection: string | null;
  status: PostRow["status"];
  error: string | null;
  notes: string | null;
  is_favourite: boolean;
  created_at: string;
  thumbnail_media_id: string | null;
  slide_count: number;
  has_video: boolean;
  media_items: Array<
    Pick<
      MediaRow,
      "id" | "kind" | "source_url" | "storage_path" | "mime_type" | "position" | "processing_status" | "error"
    >
  >;
  analysis: Pick<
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
    | "model_used"
    | "processing_cost"
  > | null;
  categories: Array<{
    id: string;
    name: string;
    parent_id: string | null;
    assigned_by: AssignedBy;
  }>;
}

export interface LibraryQueryFilters {
  q?: string;
  categoryId?: string;
  postType?: "image" | "carousel" | "reel";
  sourcePlatform?: string;
  view?: "all" | "needs_analysis" | "failed" | "favourites";
  limit?: number;
}

const POST_HYDRATION_SELECT =
  "id, shortcode, source_platform, url, author_handle, caption, post_type, posted_at, saved_collection, status, error, notes, is_favourite, created_at, media(id, kind, source_url, storage_path, mime_type, position, processing_status, error), analysis(title, summary, full_description, transcript, on_screen_text, key_points, entities, topics, tags, content_type, model_used, processing_cost), post_categories(category_id, assigned_by, category:categories(id, name, parent_id))";

function mapRawPostToLibraryCard(row: Record<string, unknown>): LibraryPostCard {
  const mediaList = ((row.media ?? []) as LibraryPostCard["media_items"]).sort(
    (a, b) => a.position - b.position
  );

  const storedVisual = mediaList.find(
    (m) => Boolean(m.storage_path) && m.kind !== "video"
  );
  const slideCount = mediaList.filter((m) => m.kind === "image").length;
  const hasVideo = mediaList.some((m) => m.kind === "video");

  const analysisRaw = Array.isArray(row.analysis)
    ? row.analysis[0] ?? null
    : row.analysis ?? null;

  const rawPostCats = (row.post_categories ?? []) as Array<{
    category_id: string;
    assigned_by: AssignedBy;
    category:
      | { id: string; name: string; parent_id: string | null }
      | { id: string; name: string; parent_id: string | null }[]
      | null;
  }>;

  const postCategories = rawPostCats
    .map((pc) => {
      const c = Array.isArray(pc.category) ? pc.category[0] : pc.category;
      if (!c) return null;
      return {
        id: c.id,
        name: c.name,
        parent_id: c.parent_id,
        assigned_by: pc.assigned_by,
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  return {
    id: row.id as string,
    shortcode: (row.shortcode as string | null) ?? null,
    source_platform: row.source_platform as string,
    url: row.url as string,
    author_handle: (row.author_handle as string | null) ?? null,
    caption: (row.caption as string | null) ?? null,
    post_type: row.post_type as PostRow["post_type"],
    posted_at: (row.posted_at as string | null) ?? null,
    saved_collection: (row.saved_collection as string | null) ?? null,
    status: row.status as PostRow["status"],
    error: (row.error as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    is_favourite: Boolean(row.is_favourite),
    created_at: row.created_at as string,
    thumbnail_media_id: storedVisual?.id ?? null,
    slide_count: slideCount,
    has_video: hasVideo,
    media_items: mediaList,
    analysis: analysisRaw as LibraryPostCard["analysis"],
    categories: postCategories,
  };
}

export async function fetchHydratedPostsByIds(
  postIds: string[],
  scope?: ScopedDbContext
): Promise<Map<string, LibraryPostCard>> {
  const result = new Map<string, LibraryPostCard>();
  if (postIds.length === 0) return result;

  const { supabase, userId } = await resolveScopedDb(scope);
  const { data, error } = await supabase
    .from("posts")
    .select(POST_HYDRATION_SELECT)
    .eq("user_id", userId)
    .in("id", postIds);

  if (error) {
    throw new Error(`Failed to hydrate posts: ${error.message}`);
  }

  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    const card = mapRawPostToLibraryCard(row);
    result.set(card.id, card);
  }
  return result;
}

export async function fetchLibraryOverview(
  filters: LibraryQueryFilters = {},
  scope?: ScopedDbContext
): Promise<{
  posts: LibraryPostCard[];
  counts: LibraryCounts;
  categories: LibraryCategoryNode[];
}> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const limit = Math.min(Math.max(1, filters.limit ?? 120), 500);
  const queryText = filters.q?.trim() ?? "";

  // 1. Fetch sidebar counts and categories in parallel
  const [
    allCountRes,
    imgCountRes,
    carCountRes,
    reelCountRes,
    capturedCountRes,
    downloadedCountRes,
    analyzedCountRes,
    organizedCountRes,
    failedCountRes,
    needsDetailCountRes,
    favCountRes,
    catsRes,
    catLinksRes,
    platformsRes,
  ] = await Promise.all([
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("post_type", "image"),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("post_type", "carousel"),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("post_type", "reel"),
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
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("is_favourite", true),
    supabase
      .from("categories")
      .select("id, name, description, parent_id")
      .eq("user_id", userId)
      .order("created_at", { ascending: true }),
    supabase
      .from("post_categories")
      .select("post_id, category_id")
      .eq("user_id", userId),
    supabase.from("posts").select("source_platform").eq("user_id", userId),
  ]);

  const rawCategories = (catsRes.data ?? []) as Array<{
    id: string;
    name: string;
    description: string | null;
    parent_id: string | null;
  }>;

  const directPostsByCat = new Map<string, Set<string>>();
  for (const row of catLinksRes.data ?? []) {
    const cid = row.category_id as string;
    const pid = row.post_id as string;
    let set = directPostsByCat.get(cid);
    if (!set) {
      set = new Set<string>();
      directPostsByCat.set(cid, set);
    }
    set.add(pid);
  }

  const childrenByParent = new Map<string, string[]>();
  for (const c of rawCategories) {
    if (c.parent_id) {
      const list = childrenByParent.get(c.parent_id) ?? [];
      list.push(c.id);
      childrenByParent.set(c.parent_id, list);
    }
  }

  const categories: LibraryCategoryNode[] = rawCategories.map((c) => {
    const combined = new Set<string>(directPostsByCat.get(c.id) ?? []);
    for (const childId of childrenByParent.get(c.id) ?? []) {
      for (const pid of directPostsByCat.get(childId) ?? []) {
        combined.add(pid);
      }
    }
    return {
      ...c,
      post_count: combined.size,
    };
  });

  const captured = capturedCountRes.count ?? 0;
  const downloaded = downloadedCountRes.count ?? 0;
  const needsDetail = needsDetailCountRes.count ?? 0;

  const platformCountMap = new Map<string, number>();
  for (const row of platformsRes.data ?? []) {
    const plat = ((row.source_platform as string | null) ?? "instagram").toLowerCase();
    platformCountMap.set(plat, (platformCountMap.get(plat) ?? 0) + 1);
  }
  const platforms = Array.from(platformCountMap.entries())
    .map(([platform, count]) => ({ platform, count }))
    .sort((a, b) => b.count - a.count);

  const counts: LibraryCounts = {
    all: allCountRes.count ?? 0,
    images: imgCountRes.count ?? 0,
    carousels: carCountRes.count ?? 0,
    reels: reelCountRes.count ?? 0,
    needsAnalysis: captured + downloaded + needsDetail,
    failed: failedCountRes.count ?? 0,
    favourites: favCountRes.count ?? 0,
    captured,
    downloaded,
    analyzed: analyzedCountRes.count ?? 0,
    organized: organizedCountRes.count ?? 0,
    needsDetail,
    platforms,
  };

  // 2. Resolve ID filters from PostgreSQL FTS and/or category selection
  let constrainedPostIds: string[] | null = null;
  const rankOrder = new Map<string, number>();

  if (queryText) {
    const { data: ftsRows, error: ftsErr } = await supabase.rpc(
      "search_library_posts",
      {
        query_text: queryText,
        max_results: 200,
        target_user_id: userId,
      }
    );

    if (ftsErr) {
      throw new Error(`Full-text search failed: ${ftsErr.message}`);
    }

    const ftsIds = (ftsRows ?? []).map((r: { post_id: string }, idx: number) => {
      rankOrder.set(r.post_id, idx);
      return r.post_id;
    });

    // Also include exact shortcode or handle substring match if user typed a shortcode/handle
    const cleanToken = queryText.replace(/^@+/, "");
    const { data: directMatches } = await supabase
      .from("posts")
      .select("id")
      .eq("user_id", userId)
      .or(
        `shortcode.ilike.%${cleanToken}%,author_handle.ilike.%${cleanToken}%`
      )
      .limit(50);

    const merged = Array.from(
      new Set([
        ...ftsIds,
        ...(directMatches ?? []).map((m) => m.id as string),
      ])
    );
    constrainedPostIds = merged;
  }

  if (filters.categoryId) {
    // Include child subcategory posts when filtering by a parent category
    const childIds = rawCategories
      .filter((c) => c.parent_id === filters.categoryId)
      .map((c) => c.id);
    const targetCategoryIds = [filters.categoryId, ...childIds];

    const { data: catPostRows, error: catFilterErr } = await supabase
      .from("post_categories")
      .select("post_id")
      .eq("user_id", userId)
      .in("category_id", targetCategoryIds);

    if (catFilterErr) {
      throw new Error(`Category filter failed: ${catFilterErr.message}`);
    }

    const catPostIdSet = new Set(
      (catPostRows ?? []).map((r) => r.post_id as string)
    );

    if (constrainedPostIds === null) {
      constrainedPostIds = Array.from(catPostIdSet);
    } else {
      constrainedPostIds = constrainedPostIds.filter((id) =>
        catPostIdSet.has(id)
      );
    }
  }

  if (constrainedPostIds !== null && constrainedPostIds.length === 0) {
    return { posts: [], counts, categories };
  }

  // 3. Query filtered posts with relations
  let postsQuery = supabase
    .from("posts")
    .select(POST_HYDRATION_SELECT)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (constrainedPostIds !== null) {
    postsQuery = postsQuery.in("id", constrainedPostIds);
  }
  if (filters.postType) {
    postsQuery = postsQuery.eq("post_type", filters.postType);
  }
  if (filters.sourcePlatform) {
    postsQuery = postsQuery.eq("source_platform", filters.sourcePlatform);
  }
  if (filters.view === "needs_analysis") {
    postsQuery = postsQuery.in("status", [
      "captured",
      "downloaded",
      "needs_detail",
    ]);
  } else if (filters.view === "failed") {
    postsQuery = postsQuery.eq("status", "failed");
  } else if (filters.view === "favourites") {
    postsQuery = postsQuery.eq("is_favourite", true);
  }

  const { data: rawPosts, error: postsErr } = await postsQuery;
  if (postsErr) {
    throw new Error(`Failed to fetch library posts: ${postsErr.message}`);
  }

  const mapped: LibraryPostCard[] = (
    (rawPosts ?? []) as Array<Record<string, unknown>>
  ).map(mapRawPostToLibraryCard);

  if (queryText && rankOrder.size > 0) {
    mapped.sort((a, b) => {
      const ra = rankOrder.get(a.id) ?? 99999;
      const rb = rankOrder.get(b.id) ?? 99999;
      return ra - rb;
    });
  }

  return { posts: mapped, counts, categories };
}
