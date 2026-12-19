"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ExternalLink,
  RefreshCw,
  Image as ImageIcon,
  Layers,
  Film,
  Database,
  Tags,
  UserCheck,
  X,
} from "lucide-react";
import type { AssignedBy, MediaRow, PostRow } from "@/lib/types/database";
import type { SuggestedAuthorRule } from "@/lib/categories/service";

export type PostMediaSummary = Pick<
  MediaRow,
  "id" | "kind" | "position" | "processing_status" | "storage_path" | "error"
>;

export interface CategoryOption {
  id: string;
  name: string;
  parent_id: string | null;
}

export interface PostCategoryLink {
  category_id: string;
  assigned_by: AssignedBy;
  category: CategoryOption | CategoryOption[] | null;
}

export type MinimalPost = Pick<
  PostRow,
  | "id"
  | "shortcode"
  | "source_platform"
  | "url"
  | "author_handle"
  | "caption"
  | "post_type"
  | "saved_collection"
  | "status"
  | "error"
  | "posted_at"
  | "created_at"
> & {
  media?: PostMediaSummary[];
  analysis?:
    | { title: string | null; content_type: string | null }
    | { title: string | null; content_type: string | null }[]
    | null;
  post_categories?: PostCategoryLink[];
};

function TypeBadge({ postType }: { postType: MinimalPost["post_type"] }) {
  if (postType === "carousel") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
        <Layers className="h-3 w-3" />
        carousel
      </span>
    );
  }
  if (postType === "reel") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-purple-50 px-2 py-0.5 text-[11px] font-medium text-purple-700">
        <Film className="h-3 w-3" />
        reel
      </span>
    );
  }
  if (postType === "image") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
        <ImageIcon className="h-3 w-3" />
        image
      </span>
    );
  }
  return <span className="text-xs text-zinc-400">—</span>;
}

function StatusBadge({ status }: { status: MinimalPost["status"] }) {
  const styles: Record<MinimalPost["status"], string> = {
    captured: "bg-zinc-100 text-zinc-700",
    downloaded: "bg-blue-50 text-blue-700",
    analyzed: "bg-emerald-50 text-emerald-700",
    organized: "bg-emerald-100 text-emerald-800",
    failed: "bg-red-50 text-red-700",
    needs_detail: "bg-amber-50 text-amber-700",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${styles[status]}`}
    >
      {status}
    </span>
  );
}

function pickPreviewMediaId(media: PostMediaSummary[] | undefined): string | null {
  if (!media || media.length === 0) return null;
  const stored = media.filter(
    (m) => Boolean(m.storage_path) && m.kind !== "video"
  );
  if (stored.length === 0) return null;
  const sorted = [...stored].sort((a, b) => a.position - b.position);
  return sorted[0]?.id ?? null;
}

export function PostsTable({
  initialPosts,
  initialTotal,
  initialCategories = [],
}: {
  initialPosts: MinimalPost[];
  initialTotal: number;
  initialCategories?: CategoryOption[];
}) {
  const [posts, setPosts] = useState<MinimalPost[]>(initialPosts);
  const [total, setTotal] = useState<number>(initialTotal);
  const [categories, setCategories] =
    useState<CategoryOption[]>(initialCategories);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Manual category editing state
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [savingCats, setSavingCats] = useState(false);

  // 3-post author rule offer banner
  const [suggestedRule, setSuggestedRule] =
    useState<SuggestedAuthorRule | null>(null);
  const [creatingRule, setCreatingRule] = useState(false);
  const [ruleBanner, setRuleBanner] = useState<string | null>(null);

  async function refresh() {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch("/api/posts?limit=100", { cache: "no-store" });
      const json = (await res.json()) as {
        posts?: MinimalPost[];
        total?: number;
        categories?: CategoryOption[];
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Failed to load posts.");
        return;
      }
      setPosts(json.posts ?? []);
      setTotal(json.total ?? 0);
      if (json.categories) setCategories(json.categories);
    } catch {
      setError("Network error while refreshing posts.");
    } finally {
      setRefreshing(false);
    }
  }

  function openCategoryEditor(post: MinimalPost) {
    setEditingPostId(post.id);
    setSelectedCategoryIds(
      (post.post_categories ?? []).map((pc) => pc.category_id)
    );
  }

  async function savePostCategories(postId: string) {
    setSavingCats(true);
    setError(null);
    try {
      const res = await fetch(`/api/posts/${postId}/categories`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryIds: selectedCategoryIds }),
      });
      const json = (await res.json()) as {
        suggestedAuthorRule?: SuggestedAuthorRule | null;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Failed to update post categories.");
        return;
      }
      if (json.suggestedAuthorRule) {
        setSuggestedRule(json.suggestedAuthorRule);
      }
      setEditingPostId(null);
      await refresh();
    } catch {
      setError("Network error while saving categories.");
    } finally {
      setSavingCats(false);
    }
  }

  async function confirmAuthorRule() {
    if (!suggestedRule) return;
    setCreatingRule(true);
    setError(null);
    try {
      const res = await fetch("/api/category-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorHandle: suggestedRule.authorHandle,
          categoryId: suggestedRule.categoryId,
        }),
      });
      const json = (await res.json()) as {
        appliedToPosts?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Failed to create author rule.");
        return;
      }
      setRuleBanner(
        `Created rule: @${suggestedRule.authorHandle} → ${suggestedRule.categoryName} (${json.appliedToPosts ?? 0} existing post(s) organized).`
      );
      setSuggestedRule(null);
      await refresh();
    } catch {
      setError("Network error creating author rule.");
    } finally {
      setCreatingRule(false);
    }
  }

  const editingPost = posts.find((p) => p.id === editingPostId) ?? null;

  return (
    <div className="space-y-4">
      {suggestedRule ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-indigo-950">
            <UserCheck className="h-4 w-4 text-indigo-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">
                Always organise @{suggestedRule.authorHandle}&apos;s posts under{" "}
                &ldquo;{suggestedRule.categoryName}&rdquo;?
              </div>
              <div className="text-indigo-700 mt-0.5">
                You&apos;ve manually assigned {suggestedRule.matchingPostCount}{" "}
                posts from this author to this category.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={confirmAuthorRule}
              disabled={creatingRule}
              className="rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-800 cursor-pointer disabled:opacity-50"
            >
              {creatingRule ? "Saving Rule..." : "Confirm Rule"}
            </button>
            <button
              type="button"
              onClick={() => setSuggestedRule(null)}
              className="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs text-indigo-700 hover:bg-indigo-100 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      {ruleBanner ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 flex items-center justify-between">
          <span>{ruleBanner}</span>
          <button
            type="button"
            onClick={() => setRuleBanner(null)}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      <div className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-zinc-100">
          <div className="flex items-center gap-2.5">
            <Database className="h-4 w-4 text-zinc-600" />
            <h2 className="text-sm font-semibold text-zinc-900">
              Ingested Posts
            </h2>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[11px] text-zinc-700">
              {total}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/categories"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <Tags className="h-3.5 w-3.5" />
              <span>Manage Categories</span>
            </Link>
            <button
              type="button"
              onClick={refresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {error ? (
          <div className="px-5 py-3 bg-red-50 text-xs text-red-700 border-b border-red-100">
            {error}
          </div>
        ) : null}

        {posts.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-zinc-900">
              No saved posts ingested yet
            </p>
            <p className="mt-1 text-xs text-zinc-500 max-w-md mx-auto">
              Generate a pairing token in{" "}
              <Link
                href="/settings"
                className="font-medium text-zinc-900 underline underline-offset-2"
              >
                Settings
              </Link>{" "}
              and sync via the Chrome extension.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  <th className="px-4 py-2.5">Preview</th>
                  <th className="px-4 py-2.5">Shortcode / AI Title</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Author</th>
                  <th className="px-4 py-2.5">Categories</th>
                  <th className="px-4 py-2.5">Media</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 text-xs">
                {posts.map((post) => {
                  const mediaList = post.media ?? [];
                  const previewId = pickPreviewMediaId(mediaList);
                  const storedCount = mediaList.filter(
                    (m) =>
                      m.processing_status === "downloaded" ||
                      m.processing_status === "analyzed"
                  ).length;
                  const failedMedia = mediaList.filter(
                    (m) => m.processing_status === "failed"
                  );
                  const analysisItem = Array.isArray(post.analysis)
                    ? post.analysis[0]
                    : post.analysis;
                  const postCats = post.post_categories ?? [];

                  return (
                    <tr key={post.id} className="hover:bg-zinc-50/60">
                      <td className="px-4 py-2.5">
                        {previewId ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/media/${previewId}`}
                            alt={post.shortcode ?? "Saved post thumbnail"}
                            className="h-10 w-10 rounded-md object-cover border border-zinc-200 bg-zinc-100"
                          />
                        ) : (
                          <div className="h-10 w-10 rounded-md border border-zinc-200 bg-zinc-100 flex items-center justify-center text-zinc-400">
                            <ImageIcon className="h-4 w-4" />
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 max-w-[220px]">
                        {analysisItem?.title ? (
                          <div
                            className="font-medium text-zinc-900 truncate"
                            title={analysisItem.title}
                          >
                            {analysisItem.title}
                          </div>
                        ) : null}
                        <div className="font-mono text-[11px] text-zinc-500">
                          {post.shortcode ?? "—"}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <TypeBadge postType={post.post_type} />
                      </td>
                      <td className="px-4 py-3 text-zinc-700 whitespace-nowrap">
                        {post.author_handle ? `@${post.author_handle}` : "—"}
                      </td>
                      <td className="px-4 py-3 min-w-[180px]">
                        <div className="flex flex-wrap items-center gap-1">
                          {postCats.map((pc) => {
                            const catObj = Array.isArray(pc.category)
                              ? pc.category[0]
                              : pc.category;
                            return (
                              <span
                                key={pc.category_id}
                                title={`Assigned by ${pc.assigned_by}`}
                                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                                  pc.assigned_by === "user"
                                    ? "bg-zinc-900 text-white"
                                    : pc.assigned_by === "rule"
                                    ? "bg-indigo-100 text-indigo-800"
                                    : "bg-zinc-100 text-zinc-700"
                                }`}
                              >
                                {catObj?.name ?? "Category"}
                              </span>
                            );
                          })}
                          {categories.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => openCategoryEditor(post)}
                              className="inline-flex items-center rounded border border-zinc-200 px-1.5 py-0.5 text-[10px] text-zinc-600 hover:bg-zinc-100 cursor-pointer"
                            >
                              {postCats.length > 0 ? "Edit" : "+ Assign"}
                            </button>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {mediaList.length === 0 ? (
                          <span className="text-zinc-400">—</span>
                        ) : (
                          <div className="flex flex-col">
                            <span className="font-mono text-[11px] text-zinc-700">
                              {storedCount}/{mediaList.length} stored
                            </span>
                            {failedMedia.length > 0 ? (
                              <span
                                className="text-[10px] text-red-600 truncate max-w-[140px]"
                                title={failedMedia[0]?.error ?? "Download failed"}
                              >
                                {failedMedia[0]?.error ?? "Download failed"}
                              </span>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex flex-col gap-0.5">
                          <StatusBadge status={post.status} />
                          {post.error ? (
                            <span
                              className="text-[10px] text-red-600 truncate max-w-[140px]"
                              title={post.error}
                            >
                              {post.error}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <a
                          href={post.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-zinc-600 hover:text-zinc-900"
                        >
                          <span>Open</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Category Assignment Modal */}
      {editingPost ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-lg space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-zinc-900">
                  Assign Categories (Manual)
                </h3>
                <p className="text-xs text-zinc-500">
                  {editingPost.shortcode ?? editingPost.id} · Manual choices are
                  never overwritten by AI.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPostId(null)}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-64 overflow-y-auto space-y-1.5 border border-zinc-200 rounded-lg p-3">
              {categories.map((cat) => {
                const parent = cat.parent_id
                  ? categories.find((c) => c.id === cat.parent_id)
                  : null;
                const checked = selectedCategoryIds.includes(cat.id);
                return (
                  <label
                    key={cat.id}
                    className="flex items-center gap-2 text-xs text-zinc-800 py-1 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedCategoryIds((prev) =>
                          checked
                            ? prev.filter((id) => id !== cat.id)
                            : [...prev, cat.id]
                        )
                      }
                    />
                    <span>
                      {parent ? (
                        <span className="text-zinc-400">{parent.name} › </span>
                      ) : null}
                      {cat.name}
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPostId(null)}
                className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => savePostCategories(editingPost.id)}
                disabled={savingCats}
                className="rounded-lg bg-zinc-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
              >
                {savingCats ? "Saving..." : "Save Manual Categories"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
