"use client";

import { useEffect, useState } from "react";
import {
  X,
  ExternalLink,
  Star,
  ChevronLeft,
  ChevronRight,
  Save,
  RotateCcw,
  UserCheck,
  Film,
  Image as ImageIcon,
} from "lucide-react";
import type {
  LibraryCategoryNode,
  LibraryPostCard,
} from "@/lib/library/queries";
import type { SuggestedAuthorRule } from "@/lib/categories/service";

export function PostDetailDrawer({
  post,
  allCategories,
  onClose,
  onUpdated,
}: {
  post: LibraryPostCard | null;
  allCategories: LibraryCategoryNode[];
  onClose: () => void;
  onUpdated: () => Promise<void> | void;
}) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [notes, setNotes] = useState(post?.notes ?? "");
  const [isFavourite, setIsFavourite] = useState(post?.is_favourite ?? false);
  const [selectedCatIds, setSelectedCatIds] = useState<string[]>(
    post?.categories.map((c) => c.id) ?? []
  );
  const [savingNotes, setSavingNotes] = useState(false);
  const [savingCats, setSavingCats] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [suggestedRule, setSuggestedRule] =
    useState<SuggestedAuthorRule | null>(null);

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    if (post) {
      window.addEventListener("keydown", handleKey);
      return () => window.removeEventListener("keydown", handleKey);
    }
  }, [post, onClose]);

  if (!post) return null;

  const storedVideos = post.media_items.filter(
    (m) => m.kind === "video" && Boolean(m.storage_path)
  );
  const cleanedVideo = post.media_items.find(
    (m) => m.kind === "video" && m.processing_status === "cleaned"
  );
  const storedImages = post.media_items.filter(
    (m) => (m.kind === "image" || m.kind === "thumbnail") && Boolean(m.storage_path)
  );
  const activeSlide =
    storedImages[Math.min(slideIndex, Math.max(storedImages.length - 1, 0))] ??
    null;

  async function toggleFavourite() {
    if (!post) return;
    const next = !isFavourite;
    setIsFavourite(next);
    setError(null);
    try {
      const res = await fetch(`/api/posts/${post.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_favourite: next }),
      });
      if (!res.ok) {
        setIsFavourite(!next);
        setError("Failed to update favourite.");
        return;
      }
      await onUpdated();
    } catch {
      setIsFavourite(!next);
      setError("Network error updating favourite.");
    }
  }

  async function handleSaveNotes() {
    if (!post) return;
    setSavingNotes(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/posts/${post.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: notes.trim() ? notes : null }),
      });
      if (!res.ok) {
        setError("Failed to save notes.");
        return;
      }
      setFeedback("Notes saved.");
      await onUpdated();
    } catch {
      setError("Network error saving notes.");
    } finally {
      setSavingNotes(false);
    }
  }

  async function handleSaveCategories() {
    if (!post) return;
    setSavingCats(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/posts/${post.id}/categories`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryIds: selectedCatIds }),
      });
      const json = (await res.json()) as {
        suggestedAuthorRule?: SuggestedAuthorRule | null;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Failed to update categories.");
        return;
      }
      if (json.suggestedAuthorRule) {
        setSuggestedRule(json.suggestedAuthorRule);
      }
      setFeedback("Manual categories saved.");
      await onUpdated();
    } catch {
      setError("Network error saving categories.");
    } finally {
      setSavingCats(false);
    }
  }

  async function handleConfirmAuthorRule() {
    if (!suggestedRule) return;
    setSavingCats(true);
    try {
      const res = await fetch("/api/category-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorHandle: suggestedRule.authorHandle,
          categoryId: suggestedRule.categoryId,
        }),
      });
      if (res.ok) {
        setFeedback(
          `Rule created: @${suggestedRule.authorHandle} → ${suggestedRule.categoryName}.`
        );
        setSuggestedRule(null);
        await onUpdated();
      }
    } finally {
      setSavingCats(false);
    }
  }

  async function handleRetryPost() {
    if (!post) return;
    setRetrying(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/jobs/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId: post.id, concurrency: 1 }),
      });
      const json = (await res.json()) as {
        succeeded?: number;
        failed?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Retry failed.");
        return;
      }
      setFeedback(
        `Analysis retry completed (${json.succeeded ?? 0} succeeded, ${
          json.failed ?? 0
        } failed).`
      );
      await onUpdated();
    } catch {
      setError("Network error retrying analysis.");
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-zinc-950/40 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside className="relative z-10 flex h-full w-full sm:max-w-2xl flex-col bg-white shadow-2xl border-l border-zinc-200">
        {/* Drawer Header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-zinc-200 px-4 sm:px-6 py-3.5 sm:py-4 pt-safe">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-zinc-900 px-2 py-0.5 font-mono text-[10px] font-medium uppercase text-white">
                {post.source_platform}
              </span>
              <span className="rounded-md bg-zinc-100 px-2 py-0.5 font-mono text-[11px] text-zinc-700">
                {post.post_type ?? "post"}
              </span>
              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700">
                {post.status}
              </span>
              {post.analysis?.content_type ? (
                <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                  {post.analysis.content_type}
                </span>
              ) : null}
            </div>
            <h2 className="mt-1.5 text-base font-semibold text-zinc-900 leading-snug">
              {post.analysis?.title ?? post.shortcode ?? "Saved Post"}
            </h2>
            <div className="mt-0.5 text-xs text-zinc-500">
              {post.author_handle ? `@${post.author_handle}` : "Unknown author"}
              {post.saved_collection ? ` · ${post.saved_collection}` : ""}
              {post.posted_at
                ? ` · Posted ${new Date(post.posted_at).toLocaleDateString()}`
                : ""}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleFavourite}
              aria-label="Toggle favourite"
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition ${
                isFavourite
                  ? "border-amber-300 bg-amber-50 text-amber-700"
                  : "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50"
              }`}
            >
              <Star
                className={`h-3.5 w-3.5 ${isFavourite ? "fill-amber-400 text-amber-500" : ""}`}
              />
              <span>{isFavourite ? "Favourited" : "Favourite"}</span>
            </button>

            <a
              href={post.url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 inline-flex items-center gap-1"
            >
              <span>
                {post.source_platform === "instagram" ? "Instagram" : "Original"}
              </span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close detail drawer"
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 pb-safe space-y-6 text-sm">
          {feedback ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900">
              {feedback}
            </div>
          ) : null}

          {error || post.error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex items-center justify-between gap-3">
              <span>{error ?? post.error}</span>
              <button
                type="button"
                onClick={handleRetryPost}
                disabled={retrying}
                className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{retrying ? "Retrying..." : "Retry Analysis"}</span>
              </button>
            </div>
          ) : null}

          {/* Original Media Viewer */}
          <section className="rounded-xl border border-zinc-200 bg-zinc-950/5 overflow-hidden">
            {storedVideos.length > 0 ? (
              <div className="bg-black">
                <video
                  controls
                  playsInline
                  poster={
                    activeSlide ? `/api/media/${activeSlide.id}` : undefined
                  }
                  src={`/api/media/${storedVideos[0]!.id}`}
                  className="w-full max-h-[380px] mx-auto"
                />
              </div>
            ) : activeSlide ? (
              <div className="relative bg-zinc-900 flex items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/media/${activeSlide.id}`}
                  alt={post.analysis?.title ?? post.shortcode ?? "Media"}
                  className="max-h-[380px] w-auto object-contain"
                />

                {storedImages.length > 1 ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setSlideIndex((i) =>
                          i === 0 ? storedImages.length - 1 : i - 1
                        )
                      }
                      aria-label="Previous slide"
                      className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-1.5 text-white hover:bg-black/80 cursor-pointer"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSlideIndex((i) => (i + 1) % storedImages.length)
                      }
                      aria-label="Next slide"
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-1.5 text-white hover:bg-black/80 cursor-pointer"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                    <span className="absolute bottom-3 right-3 rounded-full bg-black/70 px-2.5 py-0.5 font-mono text-[11px] text-white">
                      {slideIndex + 1} / {storedImages.length}
                    </span>
                  </>
                ) : null}
              </div>
            ) : (
              <div className="py-10 flex flex-col items-center justify-center text-zinc-400 text-xs gap-1.5">
                {post.post_type === "reel" ? (
                  <Film className="h-6 w-6" />
                ) : (
                  <ImageIcon className="h-6 w-6" />
                )}
                <span>No media cached in Storage yet.</span>
                <a
                  href={post.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-zinc-700 underline underline-offset-2"
                >
                  Open original on Instagram
                </a>
              </div>
            )}

            {cleanedVideo ? (
              <div className="border-t border-zinc-200 bg-zinc-50 px-3.5 py-2 text-[11px] text-zinc-500">
                Temporary Reel video deleted after AI analysis; extracted
                transcript and visual summary are preserved below.
              </div>
            ) : null}
          </section>

          {/* AI Summary & Knowledge Extraction */}
          {post.analysis ? (
            <section className="space-y-4">
              {post.analysis.summary ? (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                    AI Summary
                  </h3>
                  <p className="text-sm text-zinc-800 leading-relaxed">
                    {post.analysis.summary}
                  </p>
                </div>
              ) : null}

              {post.analysis.full_description ? (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                    Full Description
                  </h3>
                  <p className="text-xs text-zinc-700 leading-relaxed whitespace-pre-line">
                    {post.analysis.full_description}
                  </p>
                </div>
              ) : null}

              {post.analysis.key_points &&
              post.analysis.key_points.length > 0 ? (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                    Key Points
                  </h3>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-zinc-700">
                    {post.analysis.key_points.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {post.analysis.transcript ? (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-1">
                    Spoken Transcript
                  </h3>
                  <p className="text-xs text-zinc-700 leading-relaxed whitespace-pre-line">
                    {post.analysis.transcript}
                  </p>
                </div>
              ) : null}

              {post.analysis.on_screen_text ? (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-1">
                    On-Screen Text (OCR)
                  </h3>
                  <p className="text-xs text-zinc-700 leading-relaxed whitespace-pre-line">
                    {post.analysis.on_screen_text}
                  </p>
                </div>
              ) : null}

              {post.analysis.entities && post.analysis.entities.length > 0 ? (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                    Entities
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {post.analysis.entities.map((ent, idx) => (
                      <span
                        key={idx}
                        className="rounded-md bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-700"
                      >
                        {typeof ent === "string" ? ent : JSON.stringify(ent)}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              {(post.analysis.topics?.length ?? 0) > 0 ||
              (post.analysis.tags?.length ?? 0) > 0 ? (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                    Topics &amp; Tags
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {(post.analysis.topics ?? []).map((t) => (
                      <span
                        key={`topic-${t}`}
                        className="rounded-full bg-zinc-900 px-2.5 py-0.5 text-[11px] font-medium text-white"
                      >
                        {t}
                      </span>
                    ))}
                    {(post.analysis.tags ?? []).map((tag) => (
                      <span
                        key={`tag-${tag}`}
                        className="rounded-full border border-zinc-200 bg-white px-2 py-0.5 text-[11px] text-zinc-600"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>
          ) : (
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 flex items-center justify-between gap-3 text-xs text-zinc-600">
              <span>This post has not been analyzed by AI yet.</span>
              <button
                type="button"
                onClick={handleRetryPost}
                disabled={retrying}
                className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
              >
                {retrying ? "Analyzing..." : "Analyze Now"}
              </button>
            </div>
          )}

          {/* Original Caption */}
          {post.caption ? (
            <section>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                Original Caption
              </h3>
              <p className="rounded-xl border border-zinc-200 bg-white p-3.5 text-xs text-zinc-700 leading-relaxed whitespace-pre-line">
                {post.caption}
              </p>
            </section>
          ) : null}

          {/* Categories & 3-post Author Rule Prompt */}
          <section className="rounded-xl border border-zinc-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Categories (Manual Override)
              </h3>
              <button
                type="button"
                onClick={handleSaveCategories}
                disabled={savingCats || allCategories.length === 0}
                className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
              >
                <Save className="h-3 w-3" />
                <span>{savingCats ? "Saving..." : "Save Categories"}</span>
              </button>
            </div>

            {suggestedRule ? (
              <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950 space-y-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  <UserCheck className="h-3.5 w-3.5 text-indigo-700" />
                  <span>
                    Always organise @{suggestedRule.authorHandle}&apos;s posts
                    under &ldquo;{suggestedRule.categoryName}&rdquo;?
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleConfirmAuthorRule}
                    className="rounded-md bg-indigo-700 px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer"
                  >
                    Confirm Rule
                  </button>
                  <button
                    type="button"
                    onClick={() => setSuggestedRule(null)}
                    className="rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-[11px] text-indigo-700 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ) : null}

            {allCategories.length === 0 ? (
              <p className="text-xs text-zinc-500">
                No approved categories yet. Visit Categories to propose &amp;
                approve your hierarchy.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto">
                {allCategories.map((cat) => {
                  const parent = cat.parent_id
                    ? allCategories.find((c) => c.id === cat.parent_id)
                    : null;
                  const checked = selectedCatIds.includes(cat.id);
                  return (
                    <label
                      key={cat.id}
                      className="flex items-center gap-2 text-xs text-zinc-800 py-0.5 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedCatIds((prev) =>
                            checked
                              ? prev.filter((id) => id !== cat.id)
                              : [...prev, cat.id]
                          )
                        }
                      />
                      <span className="truncate">
                        {parent ? (
                          <span className="text-zinc-400">{parent.name} › </span>
                        ) : null}
                        {cat.name}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </section>

          {/* User Notes */}
          <section className="rounded-xl border border-zinc-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Personal Notes
              </h3>
              <button
                type="button"
                onClick={handleSaveNotes}
                disabled={savingNotes}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-3 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
              >
                <Save className="h-3 w-3" />
                <span>{savingNotes ? "Saving..." : "Save Notes"}</span>
              </button>
            </div>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="Write your own notes, takeaways, or reminders..."
              className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
            />
          </section>
        </div>
      </aside>
    </div>
  );
}
