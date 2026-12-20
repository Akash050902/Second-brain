"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Search,
  X,
  Image as ImageIcon,
  Layers,
  Film,
  Sparkles,
  AlertCircle,
  Star,
  Play,
  Bookmark,
  ChevronRight,
  FolderTree,
  ArrowLeft,
  MessageSquareText,
  Globe,
  Link2,
  Plus,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { PostDetailDrawer } from "@/components/post-detail-drawer";
import { CategoriesManager } from "@/components/categories-manager";
import type {
  LibraryCategoryNode,
  LibraryCounts,
  LibraryPostCard,
} from "@/lib/library/queries";
import type {
  HybridRetrievalResponse,
  RetrievalDiagnostics,
  RetrievalMode,
} from "@/lib/rag/retrieval";
import type {
  AuthorRuleWithCategory,
  CategoryWithCount,
} from "@/lib/categories/service";

type ActiveFilter = {
  q: string;
  categoryId: string | null;
  postType: "image" | "carousel" | "reel" | null;
  sourcePlatform: string | null;
  view: "all" | "needs_analysis" | "failed" | "favourites";
};

function formatPlatformLabel(platform: string): string {
  switch (platform.toLowerCase()) {
    case "instagram":
      return "Instagram";
    case "youtube":
      return "YouTube";
    case "x":
      return "X (Twitter)";
    case "reddit":
      return "Reddit";
    case "linkedin":
      return "LinkedIn";
    case "web":
      return "Web";
    default:
      return platform;
  }
}

function shortPlatformBadge(platform: string): string {
  switch (platform.toLowerCase()) {
    case "instagram":
      return "IG";
    case "youtube":
      return "YT";
    case "x":
      return "X";
    case "reddit":
      return "Reddit";
    case "linkedin":
      return "LinkedIn";
    case "web":
      return "Web";
    default:
      return platform.toUpperCase();
  }
}

function StatusDot({ status }: { status: LibraryPostCard["status"] }) {
  const map: Record<LibraryPostCard["status"], string> = {
    captured: "bg-zinc-400",
    downloaded: "bg-blue-500",
    analyzed: "bg-emerald-500",
    organized: "bg-emerald-600",
    failed: "bg-red-500",
    needs_detail: "bg-amber-500",
  };
  return (
    <span className="inline-flex items-center gap-1.5 text-[10px] font-medium text-zinc-600">
      <span className={`h-1.5 w-1.5 rounded-full ${map[status]}`} />
      <span>{status}</span>
    </span>
  );
}

export function LibraryBrowser({
  initialPosts,
  initialCounts,
  initialCategories,
  initialFullCategories = [],
  initialRules = [],
  analyzedCount = 0,
  organizedCount = 0,
  initialCategoryId = null,
  initialManageCategories = false,
  userEmail = null,
  isAdmin = false,
}: {
  initialPosts: LibraryPostCard[];
  initialCounts: LibraryCounts;
  initialCategories: LibraryCategoryNode[];
  initialFullCategories?: CategoryWithCount[];
  initialRules?: AuthorRuleWithCategory[];
  analyzedCount?: number;
  organizedCount?: number;
  initialCategoryId?: string | null;
  initialManageCategories?: boolean;
  userEmail?: string | null;
  isAdmin?: boolean;
}) {
  const [posts, setPosts] = useState<LibraryPostCard[]>(initialPosts);
  const [counts, setCounts] = useState<LibraryCounts>(initialCounts);
  const [categories, setCategories] =
    useState<LibraryCategoryNode[]>(initialCategories);
  const [filter, setFilter] = useState<ActiveFilter>({
    q: "",
    categoryId: initialCategoryId,
    postType: null,
    sourcePlatform: null,
    view: "all",
  });
  const [showManageCategories, setShowManageCategories] = useState(
    initialManageCategories
  );
  const [showQuickSave, setShowQuickSave] = useState(false);
  const [quickSaveUrl, setQuickSaveUrl] = useState("");
  const [quickSaving, setQuickSaving] = useState(false);
  const [quickSaveNotice, setQuickSaveNotice] = useState<string | null>(null);
  const [searchMode, setSearchMode] = useState<RetrievalMode>("hybrid");
  const [retrievalMeta, setRetrievalMeta] = useState<
    Record<
      string,
      {
        snippet: string | null;
        bestSimilarity: number | null;
        matchedFields: string[];
      }
    >
  >({});
  const [retrievalDiagnostics, setRetrievalDiagnostics] =
    useState<RetrievalDiagnostics | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);

  const fetchFiltered = useCallback(
    async (nextFilter: ActiveFilter, modeOverride?: RetrievalMode) => {
      const effectiveMode = modeOverride ?? searchMode;
      const trimmedQuery = nextFilter.q.trim();
      const useHybridEndpoint =
        Boolean(trimmedQuery) &&
        effectiveMode !== "keyword" &&
        nextFilter.view !== "needs_analysis" &&
        nextFilter.view !== "failed";

      setLoading(true);
      try {
        if (useHybridEndpoint) {
          const res = await fetch("/api/retrieval/search", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              query: trimmedQuery,
              limit: 30,
              categoryId: nextFilter.categoryId,
              postType: nextFilter.postType,
              sourcePlatform: nextFilter.sourcePlatform,
              favouritesOnly: nextFilter.view === "favourites",
              mode: effectiveMode,
            }),
          });
          if (res.ok) {
            const json = (await res.json()) as HybridRetrievalResponse;
            setPosts(json.matches.map((m) => m.post));
            const nextMeta: Record<
              string,
              {
                snippet: string | null;
                bestSimilarity: number | null;
                matchedFields: string[];
              }
            > = {};
            for (const m of json.matches) {
              nextMeta[m.post.id] = {
                snippet: m.snippet,
                bestSimilarity: m.bestSimilarity,
                matchedFields: m.matchedFields,
              };
            }
            setRetrievalMeta(nextMeta);
            setRetrievalDiagnostics(json.diagnostics);
            return;
          }
        }

        const params = new URLSearchParams();
        if (trimmedQuery) params.set("q", trimmedQuery);
        if (nextFilter.categoryId) params.set("categoryId", nextFilter.categoryId);
        if (nextFilter.postType) params.set("postType", nextFilter.postType);
        if (nextFilter.sourcePlatform) {
          params.set("sourcePlatform", nextFilter.sourcePlatform);
        }
        if (nextFilter.view !== "all") params.set("view", nextFilter.view);

        const res = await fetch(`/api/library?${params.toString()}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const json = (await res.json()) as {
            posts: LibraryPostCard[];
            counts: LibraryCounts;
            categories: LibraryCategoryNode[];
          };
          setPosts(json.posts);
          setCounts(json.counts);
          setCategories(json.categories);
          setRetrievalMeta({});
          setRetrievalDiagnostics(null);
        }
      } finally {
        setLoading(false);
      }
    },
    [searchMode]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== filter.q) {
        const next = { ...filter, q: searchInput };
        setFilter(next);
        void fetchFiltered(next);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, filter, fetchFiltered]);

  function applyFilter(patch: Partial<ActiveFilter>) {
    const next: ActiveFilter = { ...filter, ...patch };
    setFilter(next);
    setShowManageCategories(false);
    void fetchFiltered(next);
  }

  function openCategory(categoryId: string | null) {
    const next: ActiveFilter = {
      ...filter,
      categoryId,
      view: "all",
    };
    setFilter(next);
    setShowManageCategories(false);
    void fetchFiltered(next);
  }

  async function handleQuickSaveUrl(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = quickSaveUrl.trim();
    if (!trimmed) return;
    setQuickSaving(true);
    setQuickSaveNotice(null);
    try {
      const res = await fetch("/api/ingest/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed, downloadMedia: true }),
      });
      const json = (await res.json()) as {
        ingest?: { inserted: number; skipped_duplicates: number };
        error?: string;
      };
      if (!res.ok || !json.ingest) {
        setQuickSaveNotice(json.error ?? "Failed to save URL.");
        return;
      }
      if (json.ingest.inserted > 0) {
        setQuickSaveUrl("");
        setQuickSaveNotice("Saved URL to your library! Run AI analysis in Sync & Jobs when ready.");
        void fetchFiltered(filter);
      } else {
        setQuickSaveNotice("That URL is already saved in your library.");
      }
    } catch {
      setQuickSaveNotice("Network error saving URL.");
    } finally {
      setQuickSaving(false);
    }
  }

  async function quickToggleFavourite(
    e: React.MouseEvent,
    post: LibraryPostCard
  ) {
    e.stopPropagation();
    const nextFav = !post.is_favourite;
    setPosts((prev) =>
      prev.map((p) => (p.id === post.id ? { ...p, is_favourite: nextFav } : p))
    );
    await fetch(`/api/posts/${post.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_favourite: nextFav }),
    });
    void fetchFiltered(filter);
  }

  const topCategories = categories.filter((c) => !c.parent_id);
  const childrenOf = (pid: string) =>
    categories.filter((c) => c.parent_id === pid);

  const selectedPost = posts.find((p) => p.id === selectedPostId) ?? null;

  const sidebarExtra = (
    <div className="space-y-5">
      {/* Library Views */}
      <div>
        <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
          Library
        </div>
        <div className="space-y-0.5">
          {[
            {
              key: "all" as const,
              label: "All Saves",
              count: counts.all,
              icon: Bookmark,
            },
            {
              key: "needs_analysis" as const,
              label: "Needs Analysis",
              count: counts.needsAnalysis,
              icon: Sparkles,
            },
            {
              key: "failed" as const,
              label: "Failed Posts",
              count: counts.failed,
              icon: AlertCircle,
            },
            {
              key: "favourites" as const,
              label: "Favourites",
              count: counts.favourites,
              icon: Star,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active =
              filter.view === item.key &&
              !filter.categoryId &&
              !filter.postType &&
              !filter.sourcePlatform;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() =>
                  applyFilter({
                    view: item.key,
                    categoryId: null,
                    postType: null,
                    sourcePlatform: null,
                  })
                }
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  active
                    ? "bg-zinc-100 text-zinc-900"
                    : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </span>
                <span className="font-mono text-[10px] text-zinc-500">
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Post Types */}
      <div>
        <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
          Post Types
        </div>
        <div className="space-y-0.5">
          {[
            {
              type: "image" as const,
              label: "Images",
              count: counts.images,
              icon: ImageIcon,
            },
            {
              type: "carousel" as const,
              label: "Carousels",
              count: counts.carousels,
              icon: Layers,
            },
            {
              type: "reel" as const,
              label: "Reels",
              count: counts.reels,
              icon: Film,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = filter.postType === item.type;
            return (
              <button
                key={item.type}
                type="button"
                onClick={() =>
                  applyFilter({
                    postType: active ? null : item.type,
                    view: "all",
                  })
                }
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  active
                    ? "bg-zinc-100 text-zinc-900"
                    : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </span>
                <span className="font-mono text-[10px] text-zinc-500">
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Platforms */}
      {counts.platforms.length > 0 ? (
        <div>
          <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Platforms
          </div>
          <div className="space-y-0.5">
            {counts.platforms.map((p) => {
              const active = filter.sourcePlatform === p.platform;
              return (
                <button
                  key={p.platform}
                  type="button"
                  onClick={() =>
                    applyFilter({
                      sourcePlatform: active ? null : p.platform,
                      view: "all",
                    })
                  }
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                    active
                      ? "bg-zinc-100 text-zinc-900"
                      : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Globe className="h-3.5 w-3.5" />
                    <span>{formatPlatformLabel(p.platform)}</span>
                  </span>
                  <span className="font-mono text-[10px] text-zinc-500">
                    {p.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Categories & Nested Subcategories */}
      <div>
        <div className="flex items-center justify-between px-2 pb-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Categories
          </span>
          <button
            type="button"
            onClick={() => setShowManageCategories((prev) => !prev)}
            className="text-[10px] text-zinc-500 hover:text-zinc-900 underline underline-offset-2 cursor-pointer"
          >
            {showManageCategories ? "View Posts" : "Manage"}
          </button>
        </div>
        {topCategories.length === 0 ? (
          <p className="px-2.5 py-1 text-[11px] text-zinc-400">
            No categories yet.
          </p>
        ) : (
          <div className="space-y-0.5">
            {topCategories.map((cat) => {
              const subs = childrenOf(cat.id);
              const active = filter.categoryId === cat.id;
              return (
                <div key={cat.id}>
                  <button
                    type="button"
                    onClick={() =>
                      applyFilter({
                        categoryId: active ? null : cat.id,
                        view: "all",
                      })
                    }
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                      active
                        ? "bg-zinc-100 text-zinc-900"
                        : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
                    }`}
                  >
                    <span className="truncate">{cat.name}</span>
                    <span className="font-mono text-[10px] text-zinc-500 ml-2">
                      {cat.post_count}
                    </span>
                  </button>
                  {subs.length > 0 ? (
                    <div className="pl-3 space-y-0.5 border-l border-zinc-100 ml-3">
                      {subs.map((sub) => {
                        const subActive = filter.categoryId === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() =>
                              applyFilter({
                                categoryId: subActive ? null : sub.id,
                                view: "all",
                              })
                            }
                            className={`flex w-full items-center justify-between rounded-lg px-2 py-1 text-[11px] transition cursor-pointer ${
                              subActive
                                ? "bg-zinc-100 font-medium text-zinc-900"
                                : "text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900"
                            }`}
                          >
                            <span className="flex items-center gap-1 truncate">
                              <ChevronRight className="h-2.5 w-2.5 shrink-0 text-zinc-400" />
                              <span className="truncate">{sub.name}</span>
                            </span>
                            <span className="font-mono text-[10px] text-zinc-400 ml-1">
                              {sub.post_count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  const activeCategoryObj = filter.categoryId
    ? categories.find((c) => c.id === filter.categoryId)
    : null;
  const activeParentObj = activeCategoryObj?.parent_id
    ? categories.find((c) => c.id === activeCategoryObj.parent_id) ?? null
    : null;
  const activeSubcategories = activeCategoryObj
    ? childrenOf(activeParentObj ? activeParentObj.id : activeCategoryObj.id)
    : [];

  return (
    <AppShell
      title={
        showManageCategories
          ? "Manage Categories & Rules"
          : activeCategoryObj
          ? activeCategoryObj.name
          : "All Saves & Categories"
      }
      subtitle={
        showManageCategories
          ? "Propose categories with AI, review & edit hierarchy, classify posts, and manage author rules"
          : activeCategoryObj
          ? `${posts.length} saved post(s) and reel(s) in ${activeCategoryObj.name}`
          : `${posts.length} item(s) shown · Browse by category, type, or full-text search`
      }
      sidebarExtra={sidebarExtra}
      fullWidth
      badgeText="Part 1 · Library"
      userEmail={userEmail}
      isAdmin={isAdmin}
    >
      <div className="space-y-5">
        {/* Unified Category Strip + Manage Toggle */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 rounded-2xl border border-zinc-200 bg-white p-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap pb-0.5 sm:pb-0">
            <button
              type="button"
              onClick={() => openCategory(null)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition cursor-pointer shrink-0 ${
                !showManageCategories && !filter.categoryId && filter.view === "all"
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
              }`}
            >
              <span>All Saves</span>
              <span
                className={`font-mono text-[10px] ${
                  !showManageCategories && !filter.categoryId && filter.view === "all"
                    ? "text-zinc-300"
                    : "text-zinc-400"
                }`}
              >
                {counts.all}
              </span>
            </button>

            {topCategories.map((cat) => {
              const isSelected =
                !showManageCategories &&
                (filter.categoryId === cat.id ||
                  activeParentObj?.id === cat.id);
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => openCategory(cat.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition cursor-pointer shrink-0 ${
                    isSelected
                      ? "bg-zinc-900 text-white"
                      : "bg-zinc-50 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900"
                  }`}
                >
                  <span>{cat.name}</span>
                  <span
                    className={`font-mono text-[10px] ${
                      isSelected ? "text-zinc-300" : "text-zinc-400"
                    }`}
                  >
                    {cat.post_count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowQuickSave((prev) => !prev);
                setQuickSaveNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition cursor-pointer shrink-0 ${
                showQuickSave
                  ? "border-zinc-900 bg-zinc-900 text-white"
                  : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Save URL</span>
            </button>

            <Link
              href={
                filter.categoryId
                  ? `/?category=${encodeURIComponent(filter.categoryId)}`
                  : "/"
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 transition shrink-0"
            >
              <MessageSquareText className="h-3.5 w-3.5" />
              <span>{activeCategoryObj ? `Ask AI in ${activeCategoryObj.name}` : "Ask AI"}</span>
            </Link>

            <button
              type="button"
              onClick={() => setShowManageCategories((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition cursor-pointer shrink-0 ${
                showManageCategories
                  ? "border-zinc-900 bg-zinc-900 text-white"
                  : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              {showManageCategories ? (
                <>
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back to Posts</span>
                </>
              ) : (
                <>
                  <FolderTree className="h-3.5 w-3.5" />
                  <span>Manage</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Mobile Quick View & Type Strip */}
        {!showManageCategories ? (
          <div className="md:hidden flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(
              [
                { label: "All", patch: { view: "all" as const, postType: null, sourcePlatform: null } },
                { label: "Favourites", patch: { view: "favourites" as const } },
                { label: "Reels", patch: { postType: "reel" as const } },
                { label: "Carousels", patch: { postType: "carousel" as const } },
                { label: "Images", patch: { postType: "image" as const } },
                { label: "Needs Analysis", patch: { view: "needs_analysis" as const } },
                { label: "Failed", patch: { view: "failed" as const } },
              ] as const
            ).map((chip) => {
              const active =
                (chip.label === "All" &&
                  filter.view === "all" &&
                  !filter.postType &&
                  !filter.sourcePlatform) ||
                (chip.label === "Favourites" && filter.view === "favourites") ||
                (chip.label === "Needs Analysis" &&
                  filter.view === "needs_analysis") ||
                (chip.label === "Failed" && filter.view === "failed") ||
                (chip.label === "Reels" && filter.postType === "reel") ||
                (chip.label === "Carousels" && filter.postType === "carousel") ||
                (chip.label === "Images" && filter.postType === "image");
              return (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => applyFilter(chip.patch)}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium shrink-0 border transition cursor-pointer ${
                    active
                      ? "border-zinc-900 bg-zinc-900 text-white"
                      : "border-zinc-200 bg-white text-zinc-600"
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        ) : null}

        {showQuickSave ? (
          <form
            onSubmit={handleQuickSaveUrl}
            className="rounded-2xl border border-zinc-200 bg-white p-3.5 sm:p-4 space-y-2.5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Link2 className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
                <input
                  type="url"
                  required
                  value={quickSaveUrl}
                  onChange={(e) => setQuickSaveUrl(e.target.value)}
                  placeholder="Paste YouTube, X, Reddit, LinkedIn, Instagram, or Web URL..."
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 pl-8 pr-3 py-2 text-base sm:text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={quickSaving || !quickSaveUrl.trim()}
                className="w-full sm:w-auto rounded-xl bg-zinc-900 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
              >
                {quickSaving ? "Saving..." : "Add to Library"}
              </button>
            </div>
            {quickSaveNotice ? (
              <p className="text-xs text-zinc-600">{quickSaveNotice}</p>
            ) : null}
          </form>
        ) : null}

        {showManageCategories ? (
          <CategoriesManager
            initialCategories={initialFullCategories}
            initialRules={initialRules}
            analyzedCount={analyzedCount}
            organizedCount={organizedCount}
            onSelectCategory={(categoryId) => openCategory(categoryId)}
            onChanged={() => fetchFiltered(filter)}
          />
        ) : (
          <>
            {/* Selected Category Header */}
            {activeCategoryObj ? (
              <div className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500 mb-1">
                      <button
                        type="button"
                        onClick={() => openCategory(null)}
                        className="hover:text-zinc-900 underline underline-offset-2 cursor-pointer"
                      >
                        All Saves
                      </button>
                      {activeParentObj ? (
                        <>
                          <span>/</span>
                          <button
                            type="button"
                            onClick={() => openCategory(activeParentObj.id)}
                            className="hover:text-zinc-900 underline underline-offset-2 cursor-pointer"
                          >
                            {activeParentObj.name}
                          </button>
                        </>
                      ) : null}
                      <span>/</span>
                      <span className="font-medium text-zinc-800">
                        {activeCategoryObj.name}
                      </span>
                    </div>
                    <h2 className="text-base font-semibold text-zinc-900">
                      {activeCategoryObj.name}
                    </h2>
                    {activeCategoryObj.description ? (
                      <p className="text-xs text-zinc-500 mt-0.5">
                        {activeCategoryObj.description}
                      </p>
                    ) : null}
                  </div>

                  {/* Inside-category type toggle (All / Reels / Carousels / Images) */}
                  <div className="inline-flex flex-wrap items-center rounded-xl border border-zinc-200 bg-zinc-50 p-1 gap-1 max-w-full overflow-x-auto">
                    {(
                      [
                        { value: null, label: "All Items" },
                        { value: "reel", label: "Reels" },
                        { value: "carousel", label: "Carousels" },
                        { value: "image", label: "Images" },
                      ] as const
                    ).map((tab) => {
                      const activeTab = filter.postType === tab.value;
                      return (
                        <button
                          key={tab.label}
                          type="button"
                          onClick={() => applyFilter({ postType: tab.value })}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                            activeTab
                              ? "bg-white text-zinc-900 shadow-xs"
                              : "text-zinc-600 hover:text-zinc-900"
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {activeSubcategories.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-zinc-100">
                    <span className="text-[11px] text-zinc-400 mr-1">
                      Subcategories:
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        openCategory(
                          activeParentObj ? activeParentObj.id : activeCategoryObj.id
                        )
                      }
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                        !activeParentObj
                          ? "bg-zinc-900 text-white"
                          : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                      }`}
                    >
                      All in {activeParentObj ? activeParentObj.name : activeCategoryObj.name}
                    </button>
                    {activeSubcategories.map((sub) => {
                      const subSelected = filter.categoryId === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => openCategory(sub.id)}
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                            subSelected
                              ? "bg-zinc-900 text-white"
                              : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                          }`}
                        >
                          {sub.name} ({sub.post_count})
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}
        {/* Search & Active Filter Bar */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search titles, captions, summaries, transcripts, on-screen text, tags..."
              className="w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-9 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
            />
            {searchInput ? (
              <button
                type="button"
                onClick={() => {
                  setSearchInput("");
                  applyFilter({ q: "" });
                }}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          <div className="inline-flex items-center rounded-xl border border-zinc-200 bg-white p-1 gap-1 shrink-0">
            {(
              [
                { value: "hybrid", label: "Hybrid AI" },
                { value: "keyword", label: "Keyword" },
              ] as const
            ).map((opt) => {
              const activeMode = searchMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setSearchMode(opt.value);
                    if (filter.q.trim()) {
                      void fetchFiltered(filter, opt.value);
                    }
                  }}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                    activeMode
                      ? "bg-zinc-900 text-white"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {activeCategoryObj ||
          filter.postType ||
          filter.sourcePlatform ||
          filter.view !== "all" ? (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                applyFilter({
                  q: "",
                  categoryId: null,
                  postType: null,
                  sourcePlatform: null,
                  view: "all",
                });
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              <span>Clear Filters</span>
            </button>
          ) : null}
        </div>

        {/* Active Filter Indicator */}
        {activeCategoryObj ||
        filter.postType ||
        filter.sourcePlatform ||
        filter.view !== "all" ||
        filter.q ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600">
            <span>Showing:</span>
            {filter.view !== "all" ? (
              <span className="rounded-full bg-zinc-900 px-2.5 py-0.5 text-[11px] font-medium text-white">
                {filter.view.replace("_", " ")}
              </span>
            ) : null}
            {filter.sourcePlatform ? (
              <span className="rounded-full bg-zinc-900 px-2.5 py-0.5 text-[11px] font-medium text-white">
                platform: {formatPlatformLabel(filter.sourcePlatform)}
              </span>
            ) : null}
            {filter.postType ? (
              <span className="rounded-full bg-zinc-200 px-2.5 py-0.5 text-[11px] font-medium text-zinc-800">
                type: {filter.postType}
              </span>
            ) : null}
            {activeCategoryObj ? (
              <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-medium text-indigo-800">
                category: {activeCategoryObj.name}
              </span>
            ) : null}
            {filter.q ? (
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] text-emerald-800">
                &ldquo;{filter.q}&rdquo;
              </span>
            ) : null}
            {retrievalDiagnostics ? (
              <span className="text-[11px] text-zinc-500">
                · {retrievalDiagnostics.vectorMatchCount} semantic +{" "}
                {retrievalDiagnostics.keywordMatchCount} keyword match(es) (
                {retrievalDiagnostics.durationMs} ms)
                {retrievalDiagnostics.vectorWarning
                  ? ` · ${retrievalDiagnostics.vectorWarning}`
                  : ""}
              </span>
            ) : null}
          </div>
        ) : null}

        {/* Responsive Post Card Grid */}
        {loading && posts.length === 0 ? (
          <div className="py-16 text-center text-xs text-zinc-500">
            Searching library...
          </div>
        ) : posts.length === 0 ? (
          <div className="rounded-2xl border border-zinc-200 bg-white py-16 px-6 text-center">
            <p className="text-sm font-medium text-zinc-900">
              No saved posts match your current filter
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Try clearing filters, or sync/import posts from{" "}
              <Link href="/import" className="underline text-zinc-900">
                Import
              </Link>{" "}
              or the Chrome extension.
            </p>
          </div>
        ) : (
          <div
            className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 transition-opacity ${
              loading ? "opacity-60" : "opacity-100"
            }`}
          >
            {posts.map((post) => {
              const titleText =
                post.analysis?.title ??
                (post.caption ? post.caption.slice(0, 72) : null) ??
                post.shortcode ??
                "Untitled Post";
              const primaryCategory = post.categories[0]?.name ?? null;

              return (
                <article
                  key={post.id}
                  onClick={() => setSelectedPostId(post.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedPostId(post.id);
                    }
                  }}
                  className="group flex flex-col rounded-2xl border border-zinc-200 bg-white overflow-hidden transition hover:border-zinc-300 hover:shadow-sm cursor-pointer focus:outline-none focus:ring-2 focus:ring-zinc-900"
                >
                  {/* Card Media Preview */}
                  <div className="relative aspect-[4/3] w-full bg-zinc-100 overflow-hidden">
                    {post.thumbnail_media_id ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/media/${post.thumbnail_media_id}`}
                        alt={titleText}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center text-zinc-300">
                        {post.post_type === "reel" ? (
                          <Film className="h-8 w-8" />
                        ) : (
                          <ImageIcon className="h-8 w-8" />
                        )}
                      </div>
                    )}

                    {/* Top-left type indicator: Reel Play / Carousel Slide Count */}
                    <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                      {post.post_type === "reel" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                          <Play className="h-2.5 w-2.5 fill-white" />
                          <span>Reel</span>
                        </span>
                      ) : null}
                      {post.post_type === "carousel" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                          <Layers className="h-2.5 w-2.5" />
                          <span>
                            {post.slide_count > 1
                              ? `${post.slide_count} slides`
                              : "Carousel"}
                          </span>
                        </span>
                      ) : null}
                    </div>

                    {/* Top-right Favourite button */}
                    <button
                      type="button"
                      onClick={(e) => quickToggleFavourite(e, post)}
                      aria-label="Toggle favourite"
                      className={`absolute top-2.5 right-2.5 rounded-full p-1.5 backdrop-blur-sm transition cursor-pointer ${
                        post.is_favourite
                          ? "bg-amber-400/90 text-white"
                          : "bg-black/45 text-white/80 opacity-0 group-hover:opacity-100 hover:bg-black/65"
                      }`}
                    >
                      <Star
                        className={`h-3.5 w-3.5 ${
                          post.is_favourite ? "fill-white" : ""
                        }`}
                      />
                    </button>
                  </div>

                  {/* Card Body */}
                  <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-900 leading-snug line-clamp-2">
                        {titleText}
                      </h3>
                      <div className="mt-1 flex items-center justify-between gap-2 text-xs text-zinc-500">
                        <span className="truncate font-medium text-zinc-700">
                          {post.author_handle
                            ? `@${post.author_handle}`
                            : post.shortcode ?? "instagram"}
                        </span>
                        {post.saved_collection && primaryCategory ? (
                          <span className="truncate text-[10px] text-indigo-600 shrink-0 max-w-[110px]">
                            {post.saved_collection}
                          </span>
                        ) : null}
                      </div>
                      {retrievalMeta[post.id]?.snippet ? (
                        <p className="mt-2 rounded-lg bg-zinc-50 border border-zinc-100 px-2.5 py-1.5 text-[11px] text-zinc-600 line-clamp-2">
                          {retrievalMeta[post.id]!.matchedFields.length > 0 ? (
                            <span className="font-mono text-[10px] text-indigo-700 mr-1">
                              [{retrievalMeta[post.id]!.matchedFields.join("+")}
                              {retrievalMeta[post.id]!.bestSimilarity !== null
                                ? ` · ${Math.round(
                                    retrievalMeta[post.id]!.bestSimilarity! * 100
                                  )}%`
                                : ""}
                              ]
                            </span>
                          ) : null}
                          {retrievalMeta[post.id]!.snippet}
                        </p>
                      ) : post.caption?.trim() || post.analysis?.summary?.trim() ? (
                        <p className="mt-1.5 text-[11px] text-zinc-600 leading-relaxed line-clamp-2">
                          {post.caption?.trim() || post.analysis?.summary?.trim()}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-100">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-white shrink-0">
                          {shortPlatformBadge(post.source_platform)}
                        </span>
                        {primaryCategory && post.categories[0] ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openCategory(post.categories[0]!.id);
                            }}
                            className="truncate rounded-md bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-700 hover:bg-zinc-200 cursor-pointer"
                          >
                            {primaryCategory}
                          </button>
                        ) : post.saved_collection ? (
                          <span className="truncate rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700">
                            {post.saved_collection}
                          </span>
                        ) : (
                          <span className="text-[10px] text-zinc-400">
                            {post.post_type ?? "post"}
                          </span>
                        )}
                      </div>
                      <StatusDot status={post.status} />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
          </>
        )}
      </div>

      <PostDetailDrawer
        key={selectedPost?.id ?? "closed"}
        post={selectedPost}
        allCategories={categories}
        onClose={() => setSelectedPostId(null)}
        onUpdated={() => fetchFiltered(filter)}
      />
    </AppShell>
  );
}
