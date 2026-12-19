"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Send,
  Plus,
  Trash2,
  MessageSquareText,
  ExternalLink,
  BookmarkPlus,
  FolderOpen,
  Sparkles,
  Download,
  ArrowRight,
  Star,
  AlertCircle,
  CheckCircle2,
  Eye,
  Bookmark,
  FolderTree,
  Link2,
  Upload,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { PostDetailDrawer } from "@/components/post-detail-drawer";
import type {
  LibraryCategoryNode,
  LibraryCounts,
  LibraryPostCard,
} from "@/lib/library/queries";
import type { EmbeddingStats } from "@/lib/rag/indexing";
import type {
  ChatMessageRow,
  ChatScopeFilters,
  ChatSessionRow,
  PostType,
  SuggestedNextStep,
} from "@/lib/types/database";

const STARTER_PROMPTS = [
  {
    title: "Synthesise key workflows",
    prompt: "What are the best workflows or tools I saved recently?",
  },
  {
    title: "Compare saved creators & tools",
    prompt: "Compare the top tools and approaches mentioned across my saved reels.",
  },
  {
    title: "Build an action checklist",
    prompt:
      "Turn my saved posts about automation or productivity into a step-by-step checklist.",
  },
  {
    title: "Find specific takeaways",
    prompt: "Which saved reels talk about browser automation or scraping?",
  },
];

function renderInlineFormatting(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\d+\])/g);
  return tokens.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-zinc-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[12px] text-zinc-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^\[\d+\]$/.test(part)) {
      return (
        <span
          key={idx}
          className="inline-flex items-center rounded bg-indigo-50 border border-indigo-200 px-1 py-0.2 font-mono text-[11px] font-medium text-indigo-700 mx-0.5"
        >
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function FormattedAnswer({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];
  let listOrdered = false;

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    const Tag = listOrdered ? "ol" : "ul";
    blocks.push(
      <Tag
        key={`${keyPrefix}-list`}
        className={`space-y-1.5 pl-5 ${
          listOrdered ? "list-decimal" : "list-disc"
        } text-sm text-zinc-800 leading-relaxed`}
      >
        {listItems.map((item, i) => (
          <li key={i}>{renderInlineFormatting(item)}</li>
        ))}
      </Tag>
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`b-${idx}`);
      return;
    }

    const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
    if (headingMatch) {
      flushList(`b-${idx}`);
      blocks.push(
        <h4
          key={`h-${idx}`}
          className="text-sm font-semibold text-zinc-900 pt-2 first:pt-0"
        >
          {renderInlineFormatting(headingMatch[1]!)}
        </h4>
      );
      return;
    }

    const ulMatch = line.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (listItems.length > 0 && listOrdered) flushList(`b-${idx}`);
      listOrdered = false;
      listItems.push(ulMatch[1]!);
      return;
    }

    const olMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (olMatch) {
      if (listItems.length > 0 && !listOrdered) flushList(`b-${idx}`);
      listOrdered = true;
      listItems.push(olMatch[1]!);
      return;
    }

    flushList(`b-${idx}`);
    blocks.push(
      <p key={`p-${idx}`} className="text-sm text-zinc-800 leading-relaxed">
        {renderInlineFormatting(line)}
      </p>
    );
  });

  flushList("end");
  return <div className="space-y-2.5">{blocks}</div>;
}

function ActionChipIcon({
  actionType,
}: {
  actionType?: SuggestedNextStep["action_type"];
}) {
  if (actionType === "save_ai_note") {
    return <BookmarkPlus className="h-3.5 w-3.5 shrink-0" />;
  }
  if (actionType === "open_category_filter") {
    return <FolderOpen className="h-3.5 w-3.5 shrink-0" />;
  }
  if (actionType === "queue_unanalyzed_posts") {
    return <Sparkles className="h-3.5 w-3.5 shrink-0" />;
  }
  if (actionType === "export_cited_posts") {
    return <Download className="h-3.5 w-3.5 shrink-0" />;
  }
  return <ArrowRight className="h-3.5 w-3.5 shrink-0" />;
}

export function AssistantWorkspace({
  initialSessions,
  initialActiveSession,
  initialMessages,
  categories,
  libraryCounts,
  embeddingStats,
  part2SchemaReady,
  multiUserSchemaReady = true,
  userEmail = null,
  isAdmin = false,
  initialCategoryId = null,
}: {
  initialSessions: ChatSessionRow[];
  initialActiveSession: ChatSessionRow | null;
  initialMessages: ChatMessageRow[];
  categories: LibraryCategoryNode[];
  libraryCounts: LibraryCounts;
  embeddingStats: EmbeddingStats | null;
  part2SchemaReady: boolean;
  multiUserSchemaReady?: boolean;
  userEmail?: string | null;
  isAdmin?: boolean;
  initialCategoryId?: string | null;
}) {
  const router = useRouter();
  const [sessions, setSessions] = useState<ChatSessionRow[]>(initialSessions);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    initialActiveSession?.id ?? null
  );
  const [messages, setMessages] = useState<ChatMessageRow[]>(initialMessages);
  const [scope, setScope] = useState<ChatScopeFilters>(
    initialActiveSession?.scope_filters ??
      (initialCategoryId ? { categoryId: initialCategoryId } : {})
  );
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingSession, setLoadingSession] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});

  // Drawer preview state for inspecting any cited post
  const [drawerPost, setDrawerPost] = useState<LibraryPostCard | null>(null);
  const [loadingPostId, setLoadingPostId] = useState<string | null>(null);

  // Quick-save URL trigger state for onboarding / adding directly from Ask AI
  const [showQuickSave, setShowQuickSave] = useState(false);
  const [quickSaveUrl, setQuickSaveUrl] = useState("");
  const [quickSaving, setQuickSaving] = useState(false);
  const [quickSaveNotice, setQuickSaveNotice] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const totalSaves = libraryCounts.all;
  const totalCategories = categories.length;
  const hasCategorizedSaves = categories.some((c) => c.post_count > 0);
  const missingSaves = totalSaves === 0;
  const missingCategories =
    totalSaves > 0 && (totalCategories === 0 || !hasCategorizedSaves);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const tempSeqRef = useRef(0);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, sending]);

  function startNewChat() {
    setActiveSessionId(null);
    setMessages([]);
    setError(null);
    setActionFeedback({});
  }

  async function selectSession(sessionId: string) {
    setLoadingSession(true);
    setError(null);
    setActionFeedback({});
    try {
      const res = await fetch(`/api/chat/sessions/${sessionId}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setError(json.error ?? "Failed to load conversation.");
        return;
      }
      const json = (await res.json()) as {
        session: ChatSessionRow;
        messages: ChatMessageRow[];
      };
      setActiveSessionId(json.session.id);
      setMessages(json.messages);
      setScope(json.session.scope_filters ?? {});
    } finally {
      setLoadingSession(false);
    }
  }

  async function handleDeleteSession(
    e: React.MouseEvent,
    sessionId: string
  ) {
    e.stopPropagation();
    const res = await fetch(`/api/chat/sessions/${sessionId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeSessionId === sessionId) {
        startNewChat();
      }
    }
  }

  async function sendQuestion(promptOverride?: string) {
    const text = (promptOverride ?? input).trim();
    if (!text || sending || !part2SchemaReady) return;

    setSending(true);
    setError(null);
    if (!promptOverride) setInput("");

    // Optimistic preview user message
    tempSeqRef.current += 1;
    const tempId = `optimistic-${tempSeqRef.current}`;
    const optimisticUser: ChatMessageRow = {
      id: tempId,
      session_id: activeSessionId ?? "pending",
      role: "user",
      content: text,
      citations: [],
      suggested_next_steps: [],
      retrieval_metadata: {},
      model_used: null,
      input_tokens: null,
      output_tokens: null,
      processing_cost: null,
      processing_duration_ms: null,
      created_at: "",
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const res = await fetch("/api/chat/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: activeSessionId,
          message: text,
          scopeFilters: scope,
        }),
      });
      const json = (await res.json()) as {
        session?: ChatSessionRow;
        userMessage?: ChatMessageRow;
        assistantMessage?: ChatMessageRow;
        error?: string;
      };

      if (!res.ok || !json.session || !json.userMessage || !json.assistantMessage) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        if (!promptOverride) setInput(text);
        setError(json.error ?? "Assistant failed to generate a response.");
        return;
      }

      setActiveSessionId(json.session.id);
      setSessions((prev) => {
        const filtered = prev.filter((s) => s.id !== json.session!.id);
        return [json.session!, ...filtered];
      });
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempId),
        json.userMessage!,
        json.assistantMessage!,
      ]);
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      if (!promptOverride) setInput(text);
      setError("Network error while contacting the Second Brain assistant.");
    } finally {
      setSending(false);
    }
  }

  async function handleNextStepClick(
    msg: ChatMessageRow,
    step: SuggestedNextStep
  ) {
    if (step.kind === "prompt") {
      await sendQuestion(step.prompt || step.label);
      return;
    }

    const key = `${msg.id}:${step.id}`;
    setActionBusyKey(key);
    setActionFeedback((prev) => {
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });

    try {
      const payload = step.action_payload ?? {};
      let body: Record<string, unknown> | null = null;

      if (step.action_type === "save_ai_note") {
        const postId =
          (payload.postId as string | undefined) ?? msg.citations[0]?.post_id;
        if (!postId) {
          setActionFeedback((prev) => ({
            ...prev,
            [key]: { ok: false, text: "No cited post available for note." },
          }));
          return;
        }
        body = {
          action_type: "save_ai_note",
          postId,
          messageId: msg.id,
        };
      } else if (step.action_type === "open_category_filter") {
        const categoryId = payload.categoryId as string | undefined;
        if (!categoryId) return;
        body = {
          action_type: "open_category_filter",
          categoryId,
        };
      } else if (step.action_type === "queue_unanalyzed_posts") {
        body = {
          action_type: "queue_unanalyzed_posts",
          limit: Number(payload.limit ?? 20),
        };
      } else if (step.action_type === "export_cited_posts") {
        const postIds =
          (payload.postIds as string[] | undefined) ??
          msg.citations.map((c) => c.post_id);
        body = {
          action_type: "export_cited_posts",
          postIds,
          format: (payload.format as "csv" | "json" | undefined) ?? "csv",
        };
      }

      if (!body) return;

      const res = await fetch("/api/chat/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        message?: string;
        redirectUrl?: string;
        downloadUrl?: string;
        error?: string;
      };

      if (!res.ok || !json.ok) {
        setActionFeedback((prev) => ({
          ...prev,
          [key]: { ok: false, text: json.error ?? "Action failed." },
        }));
        return;
      }

      setActionFeedback((prev) => ({
        ...prev,
        [key]: { ok: true, text: json.message ?? "Completed." },
      }));

      if (json.downloadUrl) {
        window.location.assign(json.downloadUrl);
      } else if (json.redirectUrl) {
        router.push(json.redirectUrl);
      }
    } catch {
      setActionFeedback((prev) => ({
        ...prev,
        [key]: { ok: false, text: "Network error running action." },
      }));
    } finally {
      setActionBusyKey(null);
    }
  }

  async function inspectPostInDrawer(postId: string) {
    setLoadingPostId(postId);
    try {
      const res = await fetch(`/api/posts/${postId}?hydrated=1`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as { post?: LibraryPostCard };
        if (json.post) setDrawerPost(json.post);
      }
    } finally {
      setLoadingPostId(null);
    }
  }

  async function handleQuickSaveUrl(e: React.FormEvent) {
    e.preventDefault();
    const url = quickSaveUrl.trim();
    if (!url || quickSaving) return;

    setQuickSaving(true);
    setQuickSaveNotice(null);
    try {
      const res = await fetch("/api/ingest/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const json = (await res.json()) as {
        error?: string;
        duplicate?: boolean;
        queuedAnalysis?: boolean;
      };
      if (!res.ok) {
        setQuickSaveNotice({
          ok: false,
          text: json.error ?? "Failed to save URL.",
        });
        return;
      }
      setQuickSaveUrl("");
      setQuickSaveNotice({
        ok: true,
        text: json.duplicate
          ? "Already in All Saves — updated existing item."
          : json.queuedAnalysis
            ? "Saved to All Saves and queued for AI analysis."
            : "Saved to All Saves.",
      });
      router.refresh();
    } catch {
      setQuickSaveNotice({
        ok: false,
        text: "Network error while saving URL.",
      });
    } finally {
      setQuickSaving(false);
    }
  }

  const topCategories = categories.filter((c) => !c.parent_id);
  const childrenOf = (pid: string) =>
    categories.filter((c) => c.parent_id === pid);

  const sessionSidebar = (
    <div className="space-y-3">
      <div className="flex items-center justify-between px-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
          Conversations
        </span>
        <button
          type="button"
          onClick={startNewChat}
          className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2 py-1 text-[10px] font-medium text-white hover:bg-zinc-800 cursor-pointer"
        >
          <Plus className="h-3 w-3" />
          <span>New</span>
        </button>
      </div>

      {sessions.length === 0 ? (
        <p className="px-2.5 py-1 text-[11px] text-zinc-400">
          No conversations yet.
        </p>
      ) : (
        <div className="space-y-0.5 max-h-80 overflow-y-auto">
          {sessions.map((s) => {
            const active = activeSessionId === s.id;
            return (
              <div
                key={s.id}
                onClick={() => selectSession(s.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void selectSession(s.id);
                  }
                }}
                className={`group flex items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition cursor-pointer ${
                  active
                    ? "bg-zinc-100 font-medium text-zinc-900"
                    : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
                }`}
              >
                <span className="truncate">{s.title}</span>
                <button
                  type="button"
                  onClick={(e) => handleDeleteSession(e, s.id)}
                  aria-label="Delete conversation"
                  className="opacity-0 group-hover:opacity-100 rounded p-0.5 text-zinc-400 hover:text-red-600 cursor-pointer shrink-0"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <AppShell
      title="Personal AI Assistant"
      subtitle="Ask questions, synthesise across your saved knowledge, and follow capability-aware next steps"
      sidebarExtra={sessionSidebar}
      fullWidth
      badgeText="Primary · Ask AI"
      userEmail={userEmail}
      isAdmin={isAdmin}
    >
      <div className="flex flex-col gap-4 max-w-4xl mx-auto">
        {!multiUserSchemaReady ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            Multi-user database isolation migration is not applied yet. Run{" "}
            <code className="font-mono">
              supabase/migrations/0003_multi_user_auth_and_rls.sql
            </code>{" "}
            in Supabase SQL Editor so each account gets its own isolated database and RLS policies.
          </div>
        ) : null}
        {!part2SchemaReady ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            Part 2 database migration is not ready yet. Run{" "}
            <code className="font-mono">
              supabase/migrations/0002_part2_rag_and_chat.sql
            </code>{" "}
            in Supabase SQL Editor and check{" "}
            <Link href="/sync" className="underline font-medium">
              Sync &amp; Jobs
            </Link>
            .
          </div>
        ) : null}

        {/* Scope & Coverage Bar */}
        <div className="flex flex-col gap-2.5 rounded-2xl border border-zinc-200 bg-white px-3.5 sm:px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden sm:inline text-[11px] font-medium text-zinc-500">
              Scope:
            </span>
            <select
              value={scope.categoryId ?? ""}
              onChange={(e) =>
                setScope((prev) => ({
                  ...prev,
                  categoryId: e.target.value || null,
                }))
              }
              aria-label="Filter assistant by category"
              className="flex-1 sm:flex-initial min-w-[130px] rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 sm:py-1 text-xs text-zinc-800"
            >
              <option value="">All Categories</option>
              {topCategories.map((cat) => (
                <optgroup key={cat.id} label={cat.name}>
                  <option value={cat.id}>
                    {cat.name} ({cat.post_count})
                  </option>
                  {childrenOf(cat.id).map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      ↳ {sub.name} ({sub.post_count})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>

            <select
              value={scope.sourcePlatform ?? ""}
              onChange={(e) =>
                setScope((prev) => ({
                  ...prev,
                  sourcePlatform: e.target.value || null,
                }))
              }
              aria-label="Filter assistant by platform"
              className="flex-1 sm:flex-initial min-w-[115px] rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 sm:py-1 text-xs text-zinc-800"
            >
              <option value="">All Platforms</option>
              <option value="instagram">Instagram</option>
              <option value="youtube">YouTube</option>
              <option value="x">X (Twitter)</option>
              <option value="reddit">Reddit</option>
              <option value="linkedin">LinkedIn</option>
              <option value="web">Web</option>
            </select>

            <select
              value={scope.postType ?? ""}
              onChange={(e) =>
                setScope((prev) => ({
                  ...prev,
                  postType: (e.target.value as PostType) || null,
                }))
              }
              aria-label="Filter assistant by post type"
              className="flex-1 sm:flex-initial min-w-[100px] rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 sm:py-1 text-xs text-zinc-800"
            >
              <option value="">All Types</option>
              <option value="reel">Reels</option>
              <option value="carousel">Carousels</option>
              <option value="image">Images</option>
            </select>

            <button
              type="button"
              onClick={() =>
                setScope((prev) => ({
                  ...prev,
                  favouritesOnly: !prev.favouritesOnly,
                }))
              }
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 sm:py-1 text-xs font-medium transition cursor-pointer ${
                scope.favouritesOnly
                  ? "border-amber-300 bg-amber-50 text-amber-800"
                  : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:text-zinc-900"
              }`}
            >
              <Star
                className={`h-3 w-3 ${
                  scope.favouritesOnly ? "fill-amber-500 text-amber-500" : ""
                }`}
              />
              <span>Favourites</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 pt-1 border-t border-zinc-100">
            {embeddingStats ? (
              <div className="flex items-center gap-2">
                <span>
                  <strong className="font-mono text-zinc-800">
                    {embeddingStats.indexedPosts}
                  </strong>
                  /{embeddingStats.eligiblePosts} indexed
                </span>
                {embeddingStats.pendingPosts > 0 ? (
                  <Link
                    href="/sync"
                    className="text-indigo-600 hover:underline font-medium"
                  >
                    Index pending →
                  </Link>
                ) : null}
              </div>
            ) : (
              <span />
            )}
            <div className="flex flex-wrap items-center gap-2">
              {messages.length > 0 ? (
                <button
                  type="button"
                  onClick={startNewChat}
                  className="md:hidden inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
                >
                  <Plus className="h-3 w-3" />
                  <span>New Chat</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setShowQuickSave((prev) => !prev);
                  setQuickSaveNotice(null);
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                  showQuickSave
                    ? "border-zinc-900 bg-zinc-900 text-white"
                    : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100"
                }`}
              >
                <Plus className="h-3 w-3" />
                <span>Save URL</span>
              </button>
              <Link
                href="/library"
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition"
              >
                <Bookmark className="h-3 w-3" />
                <span>All Saves ({totalSaves})</span>
              </Link>
            </div>
          </div>
        </div>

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
                {quickSaving ? "Saving..." : "Add to All Saves"}
              </button>
            </div>
            {quickSaveNotice ? (
              <p
                className={`text-xs ${
                  quickSaveNotice.ok ? "text-emerald-700" : "text-red-600"
                }`}
              >
                {quickSaveNotice.text}
              </p>
            ) : null}
          </form>
        ) : null}

        {/* Trigger when user has NOT added anything to All Saves & Categories */}
        {missingSaves && messages.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-950">
            <div className="space-y-0.5">
              <div className="font-semibold">
                All Saves &amp; Categories is empty
              </div>
              <p className="text-amber-800">
                Add saved links, posts, or categories so the AI can retrieve from your personal library.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowQuickSave(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Save a URL</span>
              </button>
              <Link
                href="/library"
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100/70"
              >
                <Bookmark className="h-3.5 w-3.5" />
                <span>Open All Saves &amp; Categories</span>
              </Link>
            </div>
          </div>
        ) : null}

        {missingCategories ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-zinc-900">
                {totalCategories === 0
                  ? "No categories created yet"
                  : "Saved items are not categorised yet"}
              </div>
              <p className="text-zinc-600">
                {totalCategories === 0
                  ? `You have ${totalSaves} saved item${totalSaves === 1 ? "" : "s"}, but haven't added any categories yet.`
                  : `You have ${totalSaves} saved item${totalSaves === 1 ? "" : "s"} across ${totalCategories} categories, with none assigned yet.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/library?manage=1"
                className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
              >
                <FolderTree className="h-3.5 w-3.5" />
                <span>Set Up Categories</span>
              </Link>
              <Link
                href="/library"
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
              >
                <Bookmark className="h-3.5 w-3.5" />
                <span>Browse All Saves</span>
              </Link>
            </div>
          </div>
        ) : null}

        {/* Conversation Body */}
        <div className="rounded-2xl border border-zinc-200 bg-white p-3.5 sm:p-6 min-h-[calc(100dvh-17rem)] sm:min-h-[440px] flex flex-col justify-between space-y-5 sm:space-y-6">
          {loadingSession ? (
            <div className="py-20 text-center text-xs text-zinc-500">
              Loading conversation...
            </div>
          ) : messages.length === 0 ? (
            <div className="py-8 space-y-6">
              <div className="text-center max-w-lg mx-auto space-y-2">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-900 text-white">
                  <MessageSquareText className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-zinc-900">
                  Ask Your Saved Library
                </h2>
                <p className="text-xs text-zinc-500 leading-relaxed">
                  Answers are grounded primarily in your saved posts, videos,
                  carousels, threads, transcripts, OCR text, and notes — with
                  direct source links and capability-aware next steps.
                </p>
              </div>

              {missingSaves ? (
                <div className="mx-auto max-w-xl rounded-2xl border border-dashed border-zinc-300 bg-zinc-50/80 p-5 text-center space-y-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-zinc-900">
                      Nothing in All Saves &amp; Categories yet
                    </h3>
                    <p className="text-xs text-zinc-600 leading-relaxed">
                      Before the AI can search or synthesise your personal knowledge,
                      add at least one saved post, video, link, or category to your library.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowQuickSave(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Save a URL Now</span>
                    </button>
                    <Link
                      href="/library"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-100"
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                      <span>Go to All Saves &amp; Categories</span>
                    </Link>
                    <Link
                      href="/library?manage=1"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-100"
                    >
                      <FolderTree className="h-3.5 w-3.5" />
                      <span>Set Up Categories</span>
                    </Link>
                    <Link
                      href="/import"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-100"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>Import Export</span>
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {STARTER_PROMPTS.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => sendQuestion(item.prompt)}
                      disabled={sending || !part2SchemaReady}
                      className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 text-left transition hover:border-zinc-300 hover:bg-zinc-100/70 cursor-pointer disabled:opacity-50"
                    >
                      <div className="text-xs font-semibold text-zinc-900">
                        {item.title}
                      </div>
                      <div className="mt-1 text-xs text-zinc-600 line-clamp-2">
                        {item.prompt}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {messages.map((msg) => {
                if (msg.role === "user") {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl bg-zinc-900 px-4 py-2.5 text-sm text-white">
                        {msg.content}
                      </div>
                    </div>
                  );
                }

                const coverageNote =
                  typeof msg.retrieval_metadata?.coverage_note === "string"
                    ? msg.retrieval_metadata.coverage_note
                    : "";

                return (
                  <div key={msg.id} className="space-y-3">
                    <div className="rounded-2xl border border-zinc-200 bg-zinc-50/60 p-4 sm:p-5 space-y-4">
                      <FormattedAnswer content={msg.content} />

                      {coverageNote ? (
                        <div className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-[11px] text-zinc-600">
                          <span className="font-semibold text-zinc-800">
                            Library coverage:{" "}
                          </span>
                          {coverageNote}
                        </div>
                      ) : null}

                      {/* Citations */}
                      {Array.isArray(msg.citations) &&
                      msg.citations.length > 0 ? (
                        <div className="pt-3 border-t border-zinc-200/80 space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                            Cited Saved Posts ({msg.citations.length})
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            {msg.citations.map((cit, idx) => (
                              <div
                                key={cit.post_id}
                                className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-3 text-xs space-y-2"
                              >
                                <div className="space-y-1">
                                  <div className="flex items-start justify-between gap-2">
                                    <span className="font-semibold text-zinc-900 leading-snug">
                                      <span className="font-mono text-indigo-600 mr-1.5">
                                        [{idx + 1}]
                                      </span>
                                      {cit.title ?? cit.shortcode ?? "Saved Post"}
                                    </span>
                                    {cit.post_type ? (
                                      <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] text-zinc-600 shrink-0">
                                        {cit.post_type}
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="text-[11px] text-zinc-500">
                                    {cit.author_handle
                                      ? `@${cit.author_handle}`
                                      : "instagram"}
                                    {cit.source_fields.length > 0
                                      ? ` · ${cit.source_fields.join(", ")}`
                                      : ""}
                                  </div>
                                  {cit.snippet ? (
                                    <p className="text-[11px] text-zinc-600 line-clamp-2">
                                      {cit.snippet}
                                    </p>
                                  ) : null}
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-zinc-100">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      inspectPostInDrawer(cit.post_id)
                                    }
                                    disabled={loadingPostId === cit.post_id}
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-800 hover:text-zinc-950 cursor-pointer"
                                  >
                                    <Eye className="h-3 w-3" />
                                    <span>
                                      {loadingPostId === cit.post_id
                                        ? "Opening..."
                                        : "Inspect Post"}
                                    </span>
                                  </button>
                                  <a
                                    href={cit.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-900"
                                  >
                                    <span>Open Source</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}

                      {/* Capability-Aware Suggested Next Steps */}
                      {Array.isArray(msg.suggested_next_steps) &&
                      msg.suggested_next_steps.length > 0 ? (
                        <div className="pt-3 border-t border-zinc-200/80 space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                            Suggested Next Steps
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {msg.suggested_next_steps.map((step) => {
                              const key = `${msg.id}:${step.id}`;
                              const isBusy = actionBusyKey === key;
                              const isAction = step.kind === "action";
                              return (
                                <button
                                  key={step.id}
                                  type="button"
                                  disabled={sending || isBusy}
                                  onClick={() =>
                                    handleNextStepClick(msg, step)
                                  }
                                  title={step.reason ?? step.prompt ?? step.label}
                                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-50 ${
                                    isAction
                                      ? "border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                                      : "border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-100"
                                  }`}
                                >
                                  <ActionChipIcon
                                    actionType={step.action_type}
                                  />
                                  <span>
                                    {isBusy ? "Running..." : step.label}
                                  </span>
                                </button>
                              );
                            })}
                          </div>

                          {msg.suggested_next_steps.map((step) => {
                            const key = `${msg.id}:${step.id}`;
                            const fb = actionFeedback[key];
                            if (!fb) return null;
                            return (
                              <div
                                key={`${key}-fb`}
                                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs ${
                                  fb.ok
                                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                    : "border-red-200 bg-red-50 text-red-700"
                                }`}
                              >
                                {fb.ok ? (
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                ) : (
                                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                )}
                                <span>{fb.text}</span>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}

                      {/* Telemetry */}
                      {msg.model_used ? (
                        <div className="text-[10px] font-mono text-zinc-400">
                          {msg.model_used}
                          {msg.processing_duration_ms != null
                            ? ` · ${(msg.processing_duration_ms / 1000).toFixed(1)}s`
                            : ""}
                          {msg.input_tokens != null && msg.output_tokens != null
                            ? ` · ${msg.input_tokens} in / ${msg.output_tokens} out`
                            : ""}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}

              {sending ? (
                <div className="rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-xs text-zinc-500">
                  Searching your saved library &amp; synthesising answer...
                </div>
              ) : null}
              <div ref={bottomRef} />
            </div>
          )}

          {error ? (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          ) : null}

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendQuestion();
            }}
            className="flex items-end gap-2 pt-3 border-t border-zinc-100"
          >
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendQuestion();
                }
              }}
              placeholder={
                missingSaves
                  ? "Save a post, video, or link first, or ask about what you can do here..."
                  : "Ask anything based on your saved posts, videos, threads & notes..."
              }
              disabled={sending || !part2SchemaReady}
              className="flex-1 resize-none rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-base sm:text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || !input.trim() || !part2SchemaReady}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-4 py-3 sm:py-2.5 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50 shrink-0"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{sending ? "Thinking..." : "Ask"}</span>
            </button>
          </form>
        </div>
      </div>

      <PostDetailDrawer
        key={drawerPost?.id ?? "closed"}
        post={drawerPost}
        allCategories={categories}
        onClose={() => setDrawerPost(null)}
        onUpdated={() => {
          if (drawerPost) {
            void inspectPostInDrawer(drawerPost.id);
          }
        }}
      />
    </AppShell>
  );
}
