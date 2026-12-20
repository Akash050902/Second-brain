"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Search,
  ExternalLink,
  FileText,
  Mic,
  ScanText,
  Tag,
  User,
  Folder,
  Film,
  Image as ImageIcon,
  Layers,
  X,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  ArrowRight,
} from "lucide-react";
import type { LibraryCategoryNode, LibraryPostCard } from "@/lib/library/queries";

type FilterMode = "all" | "with_transcript" | "with_ocr" | "reels" | "organized";

export function TranscribedViewer({
  initialPosts,
  categories,
}: {
  initialPosts: LibraryPostCard[];
  categories: LibraryCategoryNode[];
}) {
  const transcribedPosts = useMemo(
    () => initialPosts.filter((p) => p.analysis !== null),
    [initialPosts]
  );

  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<FilterMode>("all");
  const [categoryId, setCategoryId] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<string | null>(
    transcribedPosts[0]?.id ?? null
  );
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const stats = useMemo(() => {
    const withTranscript = transcribedPosts.filter(
      (p) => Boolean(p.analysis?.transcript?.trim())
    ).length;
    const withOcr = transcribedPosts.filter(
      (p) => Boolean(p.analysis?.on_screen_text?.trim())
    ).length;
    const organized = transcribedPosts.filter(
      (p) => p.categories.length > 0 || p.status === "organized"
    ).length;
    return {
      total: transcribedPosts.length,
      withTranscript,
      withOcr,
      organized,
    };
  }, [transcribedPosts]);

  const filteredPosts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return transcribedPosts.filter((post) => {
      if (mode === "with_transcript" && !post.analysis?.transcript?.trim()) {
        return false;
      }
      if (mode === "with_ocr" && !post.analysis?.on_screen_text?.trim()) {
        return false;
      }
      if (mode === "reels" && post.post_type !== "reel") {
        return false;
      }
      if (
        mode === "organized" &&
        post.categories.length === 0 &&
        post.status !== "organized"
      ) {
        return false;
      }
      if (
        categoryId !== "all" &&
        !post.categories.some((c) => c.id === categoryId)
      ) {
        return false;
      }
      if (!q) return true;

      const haystack = [
        post.analysis?.title ?? "",
        post.analysis?.summary ?? "",
        post.analysis?.transcript ?? "",
        post.analysis?.on_screen_text ?? "",
        post.caption ?? "",
        post.author_handle ?? "",
        post.saved_collection ?? "",
        ...post.categories.map((c) => c.name),
        ...(post.analysis?.tags ?? []),
        ...(post.analysis?.topics ?? []),
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [transcribedPosts, mode, categoryId, query]);

  const selectedIndex = useMemo(() => {
    if (filteredPosts.length === 0) return -1;
    const idx = filteredPosts.findIndex((p) => p.id === selectedId);
    return idx >= 0 ? idx : 0;
  }, [filteredPosts, selectedId]);

  const activePost =
    selectedIndex >= 0 ? filteredPosts[selectedIndex] ?? null : null;

  function openPost(postId: string) {
    setSelectedId(postId);
    setMobileDetailOpen(true);
  }

  function stepPost(delta: -1 | 1) {
    if (filteredPosts.length === 0) return;
    const nextIdx =
      (selectedIndex + delta + filteredPosts.length) % filteredPosts.length;
    setSelectedId(filteredPosts[nextIdx]!.id);
  }

  if (transcribedPosts.length === 0) {
    return (
      <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-700">
          <FileText className="h-6 w-6" />
        </div>
        <div className="space-y-1.5 max-w-md mx-auto">
          <h2 className="text-base font-semibold text-zinc-900">
            No transcribed posts yet
          </h2>
          <p className="text-xs text-zinc-500 leading-relaxed">
            Sync your saved posts or run the automated AI pipeline on the Sync
            screen. Every extracted title, speech transcript, OCR text, caption,
            author, and category will appear here in this reader layout.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <Link
            href="/sync"
            className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Open Sync & Automation</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Compact Stats Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3">
          <div className="text-[11px] font-medium text-zinc-500">
            Transcribed Posts
          </div>
          <div className="mt-0.5 text-xl font-semibold text-zinc-900 font-mono">
            {stats.total}
          </div>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3">
          <div className="text-[11px] font-medium text-zinc-500">
            With Speech Transcript
          </div>
          <div className="mt-0.5 text-xl font-semibold text-indigo-700 font-mono">
            {stats.withTranscript}
          </div>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3">
          <div className="text-[11px] font-medium text-zinc-500">
            With On-Screen OCR
          </div>
          <div className="mt-0.5 text-xl font-semibold text-sky-700 font-mono">
            {stats.withOcr}
          </div>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3">
          <div className="text-[11px] font-medium text-zinc-500">
            Categorized by AI
          </div>
          <div className="mt-0.5 text-xl font-semibold text-emerald-700 font-mono">
            {stats.organized}
          </div>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search transcripts, captions, @authors, categories, OCR..."
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 pl-9 pr-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:border-zinc-400 focus:outline-none"
            />
          </div>

          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            aria-label="Filter by category"
            className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-medium text-zinc-800 focus:bg-white focus:outline-none"
          >
            <option value="all">All Categories ({stats.total})</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.parent_id ? `↳ ${cat.name}` : cat.name} ({cat.post_count})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: `All (${stats.total})` },
              { id: "with_transcript", label: `Transcript (${stats.withTranscript})` },
              { id: "with_ocr", label: `On-Screen Text (${stats.withOcr})` },
              { id: "reels", label: "Reels" },
              { id: "organized", label: `Categorized (${stats.organized})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMode(tab.id)}
              className={`rounded-full px-3 py-1 text-[11px] font-medium transition cursor-pointer ${
                mode === tab.id
                  ? "bg-zinc-900 text-white"
                  : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Dedicated Master-Detail Split Layout */}
      {filteredPosts.length === 0 ? (
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-xs text-zinc-500">
          No transcribed posts match the current search or filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Master List */}
          <div className="lg:col-span-5 rounded-2xl border border-zinc-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-100 bg-zinc-50/70">
              <span className="text-xs font-semibold text-zinc-800">
                Showing {filteredPosts.length} post
                {filteredPosts.length === 1 ? "" : "s"}
              </span>
              <span className="text-[11px] text-zinc-500 lg:hidden">
                Tap a post to read transcript
              </span>
            </div>

            <div className="divide-y divide-zinc-100 lg:max-h-[calc(100vh-280px)] lg:overflow-y-auto">
              {filteredPosts.map((post) => {
                const isSelected = activePost?.id === post.id;
                const title =
                  post.analysis?.title?.trim() ||
                  post.caption?.slice(0, 60) ||
                  post.shortcode ||
                  "Untitled Post";
                const snippet =
                  post.analysis?.transcript?.trim() ||
                  post.caption?.trim() ||
                  post.analysis?.summary?.trim() ||
                  "";

                return (
                  <button
                    key={post.id}
                    type="button"
                    onClick={() => openPost(post.id)}
                    className={`w-full text-left p-3.5 transition flex gap-3 cursor-pointer ${
                      isSelected
                        ? "bg-indigo-50/70 lg:border-l-4 lg:border-l-zinc-900"
                        : "hover:bg-zinc-50"
                    }`}
                  >
                    {/* Compact Thumbnail */}
                    <div className="h-16 w-16 rounded-xl bg-zinc-100 overflow-hidden shrink-0 flex items-center justify-center text-zinc-400">
                      {post.thumbnail_media_id ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`/api/media/${post.thumbnail_media_id}`}
                          alt={title}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : post.post_type === "reel" ? (
                        <Film className="h-5 w-5" />
                      ) : post.post_type === "carousel" ? (
                        <Layers className="h-5 w-5" />
                      ) : (
                        <ImageIcon className="h-5 w-5" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {post.author_handle ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-700 truncate">
                            @{post.author_handle}
                          </span>
                        ) : null}
                        {post.categories[0] ? (
                          <span className="rounded-md bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 truncate max-w-[140px]">
                            {post.categories[0].name}
                          </span>
                        ) : post.saved_collection ? (
                          <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 truncate max-w-[140px]">
                            {post.saved_collection}
                          </span>
                        ) : null}
                      </div>

                      <div className="text-xs font-semibold text-zinc-900 line-clamp-1">
                        {title}
                      </div>

                      {snippet ? (
                        <p className="text-[11px] text-zinc-600 line-clamp-2 leading-relaxed">
                          {snippet}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px]">
                        <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-zinc-600 uppercase">
                          {post.post_type ?? "post"}
                        </span>
                        {post.analysis?.transcript?.trim() ? (
                          <span className="inline-flex items-center gap-0.5 rounded bg-indigo-100/70 px-1.5 py-0.5 text-indigo-800 font-medium">
                            <Mic className="h-2.5 w-2.5" />
                            <span>Transcript</span>
                          </span>
                        ) : null}
                        {post.analysis?.on_screen_text?.trim() ? (
                          <span className="inline-flex items-center gap-0.5 rounded bg-sky-100/70 px-1.5 py-0.5 text-sky-800 font-medium">
                            <ScanText className="h-2.5 w-2.5" />
                            <span>OCR</span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Detail Reader (Desktop sticky pane) */}
          {activePost ? (
            <div className="hidden lg:block lg:col-span-7 lg:sticky lg:top-20">
              <TranscribedDetailCard
                post={activePost}
                index={selectedIndex}
                total={filteredPosts.length}
                onPrev={() => stepPost(-1)}
                onNext={() => stepPost(1)}
              />
            </div>
          ) : null}
        </div>
      )}

      {/* Mobile Full-Screen Reader Overlay */}
      {mobileDetailOpen && activePost ? (
        <div className="fixed inset-0 z-50 lg:hidden flex flex-col bg-zinc-50">
          <div className="flex items-center justify-between border-b border-zinc-200 bg-white px-4 py-3 pt-safe">
            <button
              type="button"
              onClick={() => setMobileDetailOpen(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-700"
            >
              <X className="h-3.5 w-3.5" />
              <span>Back to list</span>
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => stepPost(-1)}
                aria-label="Previous post"
                className="rounded-lg border border-zinc-200 p-1.5 text-zinc-700"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="font-mono text-[11px] text-zinc-500 px-1">
                {selectedIndex + 1}/{filteredPosts.length}
              </span>
              <button
                type="button"
                onClick={() => stepPost(1)}
                aria-label="Next post"
                className="rounded-lg border border-zinc-200 p-1.5 text-zinc-700"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-3.5 pb-10">
            <TranscribedDetailCard
              post={activePost}
              index={selectedIndex}
              total={filteredPosts.length}
              onPrev={() => stepPost(-1)}
              onNext={() => stepPost(1)}
              hideDesktopPager
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TranscribedDetailCard({
  post,
  index,
  total,
  onPrev,
  onNext,
  hideDesktopPager = false,
}: {
  post: LibraryPostCard;
  index: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  hideDesktopPager?: boolean;
}) {
  const analysis = post.analysis;
  const title =
    analysis?.title?.trim() ||
    post.caption?.slice(0, 80) ||
    post.shortcode ||
    "Untitled Post";

  return (
    <div className="rounded-2xl border border-zinc-200 bg-white overflow-hidden shadow-xs">
      {/* Top Meta Header */}
      <div className="border-b border-zinc-100 px-5 py-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-white">
                {post.post_type ?? "post"}
              </span>
              {analysis?.content_type ? (
                <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11px] font-medium text-zinc-700">
                  {analysis.content_type}
                </span>
              ) : null}
              {post.categories.map((cat) => (
                <Link
                  key={cat.id}
                  href={`/library?category=${encodeURIComponent(cat.id)}`}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                >
                  <Folder className="h-3 w-3" />
                  <span>{cat.name}</span>
                </Link>
              ))}
              {post.saved_collection ? (
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700">
                  Saved in: {post.saved_collection}
                </span>
              ) : null}
            </div>

            <h2 className="text-base sm:text-lg font-semibold text-zinc-900 leading-snug">
              {title}
            </h2>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
              <span className="inline-flex items-center gap-1 font-medium text-zinc-800">
                <User className="h-3.5 w-3.5 text-zinc-400" />
                {post.author_handle ? `@${post.author_handle}` : "Unknown author"}
              </span>
              {post.shortcode ? (
                <span className="font-mono text-[11px]">{post.shortcode}</span>
              ) : null}
              {analysis?.model_used ? (
                <span className="font-mono text-[11px]">
                  {analysis.model_used}
                </span>
              ) : null}
              {analysis?.processing_cost != null ? (
                <span className="font-mono text-[11px]">
                  est. ${Number(analysis.processing_cost).toFixed(6)}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!hideDesktopPager ? (
              <div className="hidden lg:flex items-center gap-1 mr-1">
                <button
                  type="button"
                  onClick={onPrev}
                  aria-label="Previous transcribed post"
                  className="rounded-lg border border-zinc-200 p-1.5 text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="font-mono text-[11px] text-zinc-500 px-1">
                  {index + 1}/{total}
                </span>
                <button
                  type="button"
                  onClick={onNext}
                  aria-label="Next transcribed post"
                  className="rounded-lg border border-zinc-200 p-1.5 text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            ) : null}

            <a
              href={post.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <span>Original</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </div>

      {/* Body Sections */}
      <div className="p-5 space-y-4 text-xs">
        {post.thumbnail_media_id ? (
          <div className="rounded-xl border border-zinc-200 bg-zinc-100 overflow-hidden max-h-64 flex items-center justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/media/${post.thumbnail_media_id}`}
              alt={title}
              className="max-h-64 w-auto object-contain"
            />
          </div>
        ) : null}

        {/* AI Spoken Transcript */}
        {analysis?.transcript?.trim() ? (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-indigo-950">
              <Mic className="h-3.5 w-3.5 text-indigo-600" />
              <span>AI Spoken Transcript</span>
            </div>
            <p className="text-zinc-800 whitespace-pre-wrap leading-relaxed">
              {analysis.transcript}
            </p>
          </div>
        ) : null}

        {/* Original Caption */}
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 space-y-1.5">
          <div className="font-semibold text-zinc-800">Original Caption</div>
          {post.caption?.trim() ? (
            <p className="text-zinc-700 whitespace-pre-wrap leading-relaxed">
              {post.caption}
            </p>
          ) : (
            <p className="text-zinc-400 italic">No caption captured.</p>
          )}
        </div>

        {/* On-Screen Text (OCR) */}
        {analysis?.on_screen_text?.trim() ? (
          <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-sky-950">
              <ScanText className="h-3.5 w-3.5 text-sky-600" />
              <span>On-Screen Text (OCR)</span>
            </div>
            <p className="text-zinc-800 whitespace-pre-wrap leading-relaxed">
              {analysis.on_screen_text}
            </p>
          </div>
        ) : null}

        {/* AI Summary & Full Explanation */}
        {analysis?.summary ? (
          <div className="space-y-1.5">
            <div className="font-semibold text-zinc-900">AI Summary</div>
            <p className="text-zinc-700 leading-relaxed">{analysis.summary}</p>
          </div>
        ) : null}

        {Array.isArray(analysis?.key_points) && analysis.key_points.length > 0 ? (
          <div className="space-y-1.5">
            <div className="font-semibold text-zinc-900">Key Points</div>
            <ul className="list-disc pl-4 space-y-1 text-zinc-700">
              {analysis.key_points.map((kp, i) => (
                <li key={i}>{kp}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Topics & Tags */}
        {(Array.isArray(analysis?.topics) && analysis.topics.length > 0) ||
        (Array.isArray(analysis?.tags) && analysis.tags.length > 0) ? (
          <div className="pt-2 border-t border-zinc-100 flex flex-wrap gap-1.5">
            {(analysis?.topics ?? []).map((topic) => (
              <span
                key={`t-${topic}`}
                className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-white"
              >
                {topic}
              </span>
            ))}
            {(analysis?.tags ?? []).map((tag) => (
              <span
                key={`tag-${tag}`}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[10px] text-zinc-600"
              >
                <Tag className="h-2.5 w-2.5 text-zinc-400" />
                <span>#{tag}</span>
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
