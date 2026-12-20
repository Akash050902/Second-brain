import "server-only";
import {
  classifyPostsBatchWithAI,
  proposeCategoryHierarchyWithAI,
  type AnalysisSampleForProposal,
  type ApprovedCategoryOption,
  type CategoryProposalOutput,
  type PostToClassify,
} from "@/lib/ai/organize";
import { syncEmbeddingsBatch } from "@/lib/rag/indexing";
import {
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";
import type { CategoryRow, CategoryRuleRow } from "@/lib/types/database";

export interface CategoryWithCount extends CategoryRow {
  post_count: number;
}

export interface AuthorRuleWithCategory extends CategoryRuleRow {
  category_name: string;
}

export interface SuggestedAuthorRule {
  authorHandle: string;
  categoryId: string;
  categoryName: string;
  matchingPostCount: number;
}

export async function listCategoriesWithCounts(
  scope?: ScopedDbContext
): Promise<CategoryWithCount[]> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const [catsRes, linksRes] = await Promise.all([
    supabase
      .from("categories")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: true }),
    supabase
      .from("post_categories")
      .select("post_id, category_id")
      .eq("user_id", userId),
  ]);

  if (catsRes.error) {
    throw new Error(`Failed to list categories: ${catsRes.error.message}`);
  }

  const allCats = (catsRes.data ?? []) as CategoryRow[];
  const directPostsByCat = new Map<string, Set<string>>();
  for (const row of linksRes.data ?? []) {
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
  for (const cat of allCats) {
    if (cat.parent_id) {
      const list = childrenByParent.get(cat.parent_id) ?? [];
      list.push(cat.id);
      childrenByParent.set(cat.parent_id, list);
    }
  }

  return allCats.map((cat) => {
    const combined = new Set<string>(directPostsByCat.get(cat.id) ?? []);
    for (const childId of childrenByParent.get(cat.id) ?? []) {
      for (const pid of directPostsByCat.get(childId) ?? []) {
        combined.add(pid);
      }
    }
    return {
      ...cat,
      post_count: combined.size,
    };
  });
}

export async function proposeCategoriesFromLibrary(
  scope?: ScopedDbContext
): Promise<{
  sampleSize: number;
  proposal: CategoryProposalOutput;
  modelUsed: string;
  estimatedCostUsd: number | null;
}> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const { data: rows, error } = await supabase
    .from("analysis")
    .select("post_id, title, summary, topics, tags, content_type")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(40);

  if (error) {
    throw new Error(`Failed to load analyzed posts: ${error.message}`);
  }

  const samples = (rows ?? []) as AnalysisSampleForProposal[];
  if (samples.length === 0) {
    throw new Error(
      "No analyzed posts found yet. Analyze some posts in Sync & Jobs (Step 6) before generating a category proposal."
    );
  }

  const result = await proposeCategoryHierarchyWithAI(samples);
  return {
    sampleSize: samples.length,
    ...result,
  };
}

export interface ApproveTreeInput {
  categories: Array<{
    name: string;
    description?: string;
    user_edited?: boolean;
    subcategories: Array<{
      name: string;
      description?: string;
      user_edited?: boolean;
    }>;
  }>;
  replaceExisting?: boolean;
}

export async function approveCategoryHierarchy(
  input: ApproveTreeInput,
  scope?: ScopedDbContext
): Promise<{ created: number; categories: CategoryWithCount[] }> {
  const { supabase, userId } = await resolveScopedDb(scope);

  if (input.replaceExisting) {
    const { error: delErr } = await supabase
      .from("categories")
      .delete()
      .eq("user_id", userId);
    if (delErr) {
      throw new Error(`Failed to clear existing categories: ${delErr.message}`);
    }
  }

  const { data: existingRows } = await supabase
    .from("categories")
    .select("*")
    .eq("user_id", userId);
  const existing = (existingRows ?? []) as CategoryRow[];

  const findExisting = (name: string, parentId: string | null) =>
    existing.find(
      (c) =>
        c.name.toLowerCase() === name.trim().toLowerCase() &&
        (c.parent_id ?? null) === parentId
    );

  let created = 0;

  for (const parent of input.categories) {
    const parentName = parent.name.trim();
    if (!parentName) continue;

    let parentRow = findExisting(parentName, null);
    if (!parentRow) {
      const { data: insertedParent, error: pErr } = await supabase
        .from("categories")
        .insert({
          user_id: userId,
          name: parentName,
          description: parent.description?.trim() || null,
          parent_id: null,
          user_edited: Boolean(parent.user_edited),
        })
        .select("*")
        .single();

      if (pErr || !insertedParent) {
        throw new Error(
          `Failed to create category "${parentName}": ${pErr?.message ?? "unknown"}`
        );
      }
      parentRow = insertedParent as CategoryRow;
      existing.push(parentRow);
      created += 1;
    }

    for (const sub of parent.subcategories ?? []) {
      const subName = sub.name.trim();
      if (!subName) continue;
      if (findExisting(subName, parentRow.id)) continue;

      const { data: insertedSub, error: sErr } = await supabase
        .from("categories")
        .insert({
          user_id: userId,
          name: subName,
          description: sub.description?.trim() || null,
          parent_id: parentRow.id,
          user_edited: Boolean(sub.user_edited),
        })
        .select("*")
        .single();

      if (sErr || !insertedSub) {
        throw new Error(
          `Failed to create subcategory "${subName}": ${sErr?.message ?? "unknown"}`
        );
      }
      existing.push(insertedSub as CategoryRow);
      created += 1;
    }
  }

  await supabase.from("sync_logs").insert({
    user_id: userId,
    source: "system",
    event_type: "categories_approved",
    message: `Approved category hierarchy (${created} new category/subcategory node(s) saved).`,
    details: { created, replaceExisting: Boolean(input.replaceExisting) },
  });

  const categories = await listCategoriesWithCounts({ supabase, userId });
  return { created, categories };
}

export async function createSingleCategory(
  input: {
    name: string;
    description?: string | null;
    parent_id?: string | null;
  },
  scope?: ScopedDbContext
): Promise<CategoryRow> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const { data, error } = await supabase
    .from("categories")
    .insert({
      user_id: userId,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      parent_id: input.parent_id ?? null,
      user_edited: true,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to create category");
  }
  return data as CategoryRow;
}

export async function updateSingleCategory(
  id: string,
  input: {
    name?: string;
    description?: string | null;
    parent_id?: string | null;
  },
  scope?: ScopedDbContext
): Promise<CategoryRow> {
  const { supabase, userId } = await resolveScopedDb(scope);

  if (input.parent_id === id) {
    throw new Error("A category cannot be its own parent.");
  }

  if (input.parent_id) {
    // Prevent 2-hop or deeper cycles
    const { data: allCats } = await supabase
      .from("categories")
      .select("id, parent_id")
      .eq("user_id", userId);
    const parentById = new Map(
      (allCats ?? []).map((c) => [c.id as string, c.parent_id as string | null])
    );
    let cursor: string | null | undefined = input.parent_id;
    let guard = 0;
    while (cursor && guard < 20) {
      if (cursor === id) {
        throw new Error("Cannot create a circular parent-child relationship.");
      }
      cursor = parentById.get(cursor) ?? null;
      guard += 1;
    }
  }

  const patch: Record<string, unknown> = { user_edited: true };
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.description !== undefined) {
    patch.description = input.description?.trim() || null;
  }
  if (input.parent_id !== undefined) patch.parent_id = input.parent_id;

  const { data, error } = await supabase
    .from("categories")
    .update(patch)
    .eq("id", id)
    .eq("user_id", userId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to update category");
  }
  return data as CategoryRow;
}

export async function deleteSingleCategory(
  id: string,
  scope?: ScopedDbContext
): Promise<void> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const { error } = await supabase
    .from("categories")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);
  if (error) {
    throw new Error(`Failed to delete category: ${error.message}`);
  }
}

function buildApprovedCategoryOptions(
  rows: CategoryRow[]
): ApprovedCategoryOption[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return rows.map((row) => {
    const parent = row.parent_id ? byId.get(row.parent_id) : null;
    return {
      id: row.id,
      name: row.name,
      path: parent ? `${parent.name} > ${row.name}` : row.name,
      description: row.description,
    };
  });
}

export interface ClassificationSummary {
  total: number;
  preservedManual: number;
  assignedByRule: number;
  assignedByAI: number;
  failed: number;
  estimatedCostUsd: number;
}

export async function classifyAnalyzedPosts(
  options?: {
    postIds?: string[];
    includeAlreadyOrganized?: boolean;
    limit?: number;
  },
  scope?: ScopedDbContext
): Promise<ClassificationSummary> {
  const { supabase, userId } = await resolveScopedDb(scope);

  const { data: catRows, error: catErr } = await supabase
    .from("categories")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });

  if (catErr) {
    throw new Error(`Failed to load approved categories: ${catErr.message}`);
  }

  const approvedRows = (catRows ?? []) as CategoryRow[];
  if (approvedRows.length === 0) {
    throw new Error(
      "No approved categories exist yet. Propose and approve a category hierarchy first."
    );
  }

  const categoryOptions = buildApprovedCategoryOptions(approvedRows);

  const statuses = options?.includeAlreadyOrganized
    ? ["analyzed", "organized"]
    : ["analyzed"];

  const batchLimit = Math.min(Math.max(1, options?.limit ?? 100), 100);

  let postsQuery = supabase
    .from("posts")
    .select(
      "id, author_handle, caption, status, analysis(title, summary, topics, tags, content_type), post_categories(category_id, assigned_by)"
    )
    .eq("user_id", userId)
    .in("status", statuses)
    .order("created_at", { ascending: true })
    .limit(batchLimit);

  if (options?.postIds && options.postIds.length > 0) {
    postsQuery = postsQuery.in("id", options.postIds);
  }

  const [postsRes, rulesRes] = await Promise.all([
    postsQuery,
    supabase
      .from("category_rules")
      .select("*")
      .eq("user_id", userId)
      .eq("match_type", "author"),
  ]);

  if (postsRes.error) {
    throw new Error(`Failed to load posts to classify: ${postsRes.error.message}`);
  }

  const rules = (rulesRes.data ?? []) as CategoryRuleRow[];
  const rulesByAuthor = new Map<string, string[]>();
  for (const r of rules) {
    const key = r.match_value.trim().toLowerCase();
    const list = rulesByAuthor.get(key) ?? [];
    list.push(r.category_id);
    rulesByAuthor.set(key, list);
  }

  let preservedManual = 0;
  let assignedByRule = 0;
  let assignedByAI = 0;
  let failed = 0;
  let totalCost = 0;

  const aiQueue: PostToClassify[] = [];
  const rawPosts = postsRes.data ?? [];

  for (const raw of rawPosts) {
    const postId = raw.id as string;
    const authorHandle = (raw.author_handle as string | null) ?? null;
    const existingCats = (raw.post_categories ?? []) as Array<{
      category_id: string;
      assigned_by: string;
    }>;

    // Priority 1: Explicit user assignment — NEVER overwrite manual decisions
    if (existingCats.some((c) => c.assigned_by === "user")) {
      preservedManual += 1;
      if (raw.status !== "organized") {
        await supabase
          .from("posts")
          .update({ status: "organized" })
          .eq("id", postId);
      }
      continue;
    }

    // Priority 2: User-defined author rules
    const authorKey = authorHandle?.trim().toLowerCase() ?? "";
    const ruleCategoryIds = authorKey ? rulesByAuthor.get(authorKey) : undefined;
    if (ruleCategoryIds && ruleCategoryIds.length > 0) {
      await supabase
        .from("post_categories")
        .delete()
        .eq("post_id", postId)
        .eq("assigned_by", "ai");

      await supabase.from("post_categories").upsert(
        ruleCategoryIds.map((cid) => ({
          user_id: userId,
          post_id: postId,
          category_id: cid,
          assigned_by: "rule" as const,
        })),
        { onConflict: "post_id,category_id" }
      );

      await supabase
        .from("posts")
        .update({ status: "organized" })
        .eq("id", postId);

      assignedByRule += 1;
      continue;
    }

    // Priority 3: Queue for AI classification
    const analysisObj = Array.isArray(raw.analysis)
      ? raw.analysis[0]
      : raw.analysis;

    aiQueue.push({
      post_id: postId,
      author_handle: authorHandle,
      caption: (raw.caption as string | null) ?? null,
      title: (analysisObj?.title as string | null) ?? null,
      summary: (analysisObj?.summary as string | null) ?? null,
      topics: (analysisObj?.topics as string[] | null) ?? [],
      tags: (analysisObj?.tags as string[] | null) ?? [],
      content_type: (analysisObj?.content_type as string | null) ?? null,
    });
  }

  // Classify AI queue in batches of 10
  for (let i = 0; i < aiQueue.length; i += 10) {
    const batch = aiQueue.slice(i, i + 10);
    try {
      const aiRes = await classifyPostsBatchWithAI(batch, categoryOptions);
      totalCost += aiRes.estimatedCostUsd ?? 0;

      const byPostId = new Map(aiRes.assignments.map((a) => [a.post_id, a]));
      for (const item of batch) {
        const match = byPostId.get(item.post_id);
        if (!match || match.category_ids.length === 0) {
          failed += 1;
          continue;
        }

        // Re-verify no manual user rows exist right before writing
        const { data: userRows } = await supabase
          .from("post_categories")
          .select("id")
          .eq("post_id", item.post_id)
          .eq("assigned_by", "user")
          .limit(1);

        if (userRows && userRows.length > 0) {
          preservedManual += 1;
          continue;
        }

        await supabase
          .from("post_categories")
          .delete()
          .eq("post_id", item.post_id)
          .eq("assigned_by", "ai");

        await supabase.from("post_categories").upsert(
          match.category_ids.map((cid) => ({
            user_id: userId,
            post_id: item.post_id,
            category_id: cid,
            assigned_by: "ai" as const,
          })),
          { onConflict: "post_id,category_id" }
        );

        if (
          (!item.title || item.title === "Untitled") &&
          match.suggested_title
        ) {
          await supabase
            .from("analysis")
            .update({ title: match.suggested_title })
            .eq("post_id", item.post_id);
        }

        await supabase
          .from("posts")
          .update({ status: "organized" })
          .eq("id", item.post_id);

        assignedByAI += 1;
      }
    } catch {
      failed += batch.length;
    }
  }

  await supabase.from("sync_logs").insert({
    user_id: userId,
    source: "system",
    event_type: "classify_posts",
    message: `Classified ${rawPosts.length} post(s): ${assignedByAI} by AI, ${assignedByRule} by rule, ${preservedManual} manual preserved, ${failed} failed.`,
    details: {
      total: rawPosts.length,
      preservedManual,
      assignedByRule,
      assignedByAI,
      failed,
      estimatedCostUsd: Number(totalCost.toFixed(6)),
    },
  });

  return {
    total: rawPosts.length,
    preservedManual,
    assignedByRule,
    assignedByAI,
    failed,
    estimatedCostUsd: Number(totalCost.toFixed(6)),
  };
}

export async function setManualPostCategories(
  postId: string,
  categoryIds: string[],
  scope?: ScopedDbContext
): Promise<{
  categoryIds: string[];
  suggestedAuthorRule: SuggestedAuthorRule | null;
}> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const uniqueIds = Array.from(new Set(categoryIds));

  const { data: postRow, error: postErr } = await supabase
    .from("posts")
    .select("id, author_handle, status")
    .eq("id", postId)
    .eq("user_id", userId)
    .single();

  if (postErr || !postRow) {
    throw new Error("Post not found.");
  }

  // Replace all category assignments for this post with explicit 'user' assignments
  const { error: delErr } = await supabase
    .from("post_categories")
    .delete()
    .eq("post_id", postId)
    .eq("user_id", userId);

  if (delErr) {
    throw new Error(`Failed to update post categories: ${delErr.message}`);
  }

  if (uniqueIds.length > 0) {
    const { error: insErr } = await supabase.from("post_categories").insert(
      uniqueIds.map((cid) => ({
        user_id: userId,
        post_id: postId,
        category_id: cid,
        assigned_by: "user" as const,
      }))
    );

    if (insErr) {
      throw new Error(`Failed to assign categories: ${insErr.message}`);
    }

    if (postRow.status === "analyzed") {
      await supabase
        .from("posts")
        .update({ status: "organized" })
        .eq("id", postId)
        .eq("user_id", userId);
    }
  }

  // Section 8.5: Check if user manually moved 3+ posts from the same author into the same category
  let suggestedAuthorRule: SuggestedAuthorRule | null = null;
  const authorHandle = (postRow.author_handle as string | null)?.trim() ?? "";

  if (authorHandle && uniqueIds.length > 0) {
    const [authorPostsRes, existingRulesRes, catNamesRes] = await Promise.all([
      supabase
        .from("posts")
        .select("id")
        .eq("user_id", userId)
        .ilike("author_handle", authorHandle),
      supabase
        .from("category_rules")
        .select("category_id")
        .eq("user_id", userId)
        .eq("match_type", "author")
        .ilike("match_value", authorHandle),
      supabase
        .from("categories")
        .select("id, name")
        .eq("user_id", userId)
        .in("id", uniqueIds),
    ]);

    const authorPostIds = (authorPostsRes.data ?? []).map((p) => p.id as string);
    const existingRuleCats = new Set(
      (existingRulesRes.data ?? []).map((r) => r.category_id as string)
    );
    const catNameById = new Map(
      (catNamesRes.data ?? []).map((c) => [c.id as string, c.name as string])
    );

    if (authorPostIds.length >= 3) {
      const { data: userAssignments } = await supabase
        .from("post_categories")
        .select("post_id, category_id")
        .in("post_id", authorPostIds)
        .in("category_id", uniqueIds)
        .eq("assigned_by", "user");

      const postsPerCategory = new Map<string, Set<string>>();
      for (const row of userAssignments ?? []) {
        const cid = row.category_id as string;
        const pid = row.post_id as string;
        const set = postsPerCategory.get(cid) ?? new Set<string>();
        set.add(pid);
        postsPerCategory.set(cid, set);
      }

      for (const cid of uniqueIds) {
        if (existingRuleCats.has(cid)) continue;
        const count = postsPerCategory.get(cid)?.size ?? 0;
        if (count >= 3) {
          suggestedAuthorRule = {
            authorHandle,
            categoryId: cid,
            categoryName: catNameById.get(cid) ?? "Selected Category",
            matchingPostCount: count,
          };
          break;
        }
      }
    }
  }

  return { categoryIds: uniqueIds, suggestedAuthorRule };
}

export async function listAuthorRules(
  scope?: ScopedDbContext
): Promise<AuthorRuleWithCategory[]> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const { data, error } = await supabase
    .from("category_rules")
    .select("id, match_type, match_value, category_id, created_at, category:categories(name)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to list author rules: ${error.message}`);
  }

  return (data ?? []).map((r) => {
    const catObj = Array.isArray(r.category) ? r.category[0] : r.category;
    return {
      id: r.id as string,
      match_type: "author" as const,
      match_value: r.match_value as string,
      category_id: r.category_id as string,
      created_at: r.created_at as string,
      category_name: (catObj?.name as string | undefined) ?? "Unknown",
    };
  });
}

export async function createAuthorRule(
  authorHandle: string,
  categoryId: string,
  scope?: ScopedDbContext
): Promise<{ rule: CategoryRuleRow; appliedToPosts: number }> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const normalized = authorHandle.trim().replace(/^@+/, "").toLowerCase();
  if (!normalized) {
    throw new Error("Author handle is required.");
  }

  const { data: ruleRow, error: insErr } = await supabase
    .from("category_rules")
    .upsert(
      {
        user_id: userId,
        match_type: "author",
        match_value: normalized,
        category_id: categoryId,
      },
      { onConflict: "match_type,match_value,category_id" }
    )
    .select("*")
    .single();

  if (insErr || !ruleRow) {
    throw new Error(insErr?.message ?? "Failed to create author rule.");
  }

  // Apply rule immediately to analyzed/organized posts by this author without user overrides
  const { data: authorPosts } = await supabase
    .from("posts")
    .select("id, status, post_categories(assigned_by)")
    .eq("user_id", userId)
    .ilike("author_handle", normalized)
    .in("status", ["analyzed", "organized"]);

  let appliedToPosts = 0;
  for (const post of authorPosts ?? []) {
    const existing = (post.post_categories ?? []) as Array<{
      assigned_by: string;
    }>;
    if (existing.some((c) => c.assigned_by === "user")) continue;

    await supabase
      .from("post_categories")
      .delete()
      .eq("post_id", post.id as string)
      .eq("user_id", userId)
      .eq("assigned_by", "ai");

    await supabase.from("post_categories").upsert(
      {
        user_id: userId,
        post_id: post.id as string,
        category_id: categoryId,
        assigned_by: "rule",
      },
      { onConflict: "post_id,category_id" }
    );

    if (post.status === "analyzed") {
      await supabase
        .from("posts")
        .update({ status: "organized" })
        .eq("id", post.id as string)
        .eq("user_id", userId);
    }
    appliedToPosts += 1;
  }

  await supabase.from("sync_logs").insert({
    user_id: userId,
    source: "system",
    event_type: "author_rule_created",
    message: `Created author rule @${normalized} → category (${appliedToPosts} existing post(s) organized).`,
    details: { authorHandle: normalized, categoryId, appliedToPosts },
  });

  return { rule: ruleRow as CategoryRuleRow, appliedToPosts };
}

export async function deleteAuthorRule(
  id: string,
  scope?: ScopedDbContext
): Promise<void> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const { error } = await supabase
    .from("category_rules")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);
  if (error) {
    throw new Error(`Failed to delete author rule: ${error.message}`);
  }
}

export interface AutoOrganizeStepResult {
  categoriesCreated: number;
  proposedNewHierarchy: boolean;
  classification: ClassificationSummary | null;
  remainingAnalyzed: number;
  embeddingsIndexed: number;
}

/**
 * Automatically ensures an AI-proposed category hierarchy exists (if the user
 * has no categories yet) and classifies a bounded batch of analyzed posts into
 * those categories without overwriting manual assignments or author rules.
 */
export async function autoOrganizeLibraryStep(
  options?: { batchLimit?: number; scope?: ScopedDbContext }
): Promise<AutoOrganizeStepResult> {
  const scoped = await resolveScopedDb(options?.scope);
  const { supabase, userId } = scoped;
  const batchLimit = Math.min(Math.max(1, options?.batchLimit ?? 30), 60);

  let categoriesCreated = 0;
  let proposedNewHierarchy = false;

  const { count: existingCatsCount } = await supabase
    .from("categories")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);

  if ((existingCatsCount ?? 0) === 0) {
    const { count: analysisCount } = await supabase
      .from("analysis")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId);

    if ((analysisCount ?? 0) === 0) {
      return {
        categoriesCreated: 0,
        proposedNewHierarchy: false,
        classification: null,
        remainingAnalyzed: 0,
        embeddingsIndexed: 0,
      };
    }

    const proposed = await proposeCategoriesFromLibrary(scoped);
    const approved = await approveCategoryHierarchy(
      {
        categories: proposed.proposal.categories.map((cat) => ({
          name: cat.name,
          description: cat.description,
          user_edited: false,
          subcategories: (cat.subcategories ?? []).map((sub) => ({
            name: sub.name,
            description: sub.description,
            user_edited: false,
          })),
        })),
        replaceExisting: false,
      },
      scoped
    );
    categoriesCreated = approved.created;
    proposedNewHierarchy = true;
  }

  let classification: ClassificationSummary | null = null;
  const { count: pendingToClassifyCount } = await supabase
    .from("posts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("status", "analyzed");

  if ((pendingToClassifyCount ?? 0) > 0) {
    classification = await classifyAnalyzedPosts(
      {
        includeAlreadyOrganized: false,
        limit: batchLimit,
      },
      scoped
    );
  }

  const { count: remainingAfter } = await supabase
    .from("posts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("status", "analyzed");

  let embeddingsIndexed = 0;
  try {
    const embedRes = await syncEmbeddingsBatch({ limit: 20 }, scoped);
    embeddingsIndexed = embedRes.indexedPosts;
  } catch {
    // Embeddings are optional during Part 1 / when embedding key is unavailable.
  }

  return {
    categoriesCreated,
    proposedNewHierarchy,
    classification,
    remainingAnalyzed: remainingAfter ?? 0,
    embeddingsIndexed,
  };
}
