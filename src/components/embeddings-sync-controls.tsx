"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { DatabaseZap, RefreshCw } from "lucide-react";
import type { BatchEmbeddingSummary, EmbeddingStats } from "@/lib/rag/indexing";

export function EmbeddingsSyncControls({
  initialStats,
  part2SchemaReady,
}: {
  initialStats: EmbeddingStats | null;
  part2SchemaReady: boolean;
}) {
  const router = useRouter();
  const [stats, setStats] = useState<EmbeddingStats | null>(initialStats);
  const [busy, setBusy] = useState<"pending" | "reindex" | null>(null);
  const [lastSummary, setLastSummary] = useState<BatchEmbeddingSummary | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  async function runSync(forceReindex: boolean) {
    setBusy(forceReindex ? "reindex" : "pending");
    setError(null);
    try {
      const res = await fetch("/api/embeddings/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: 50, forceReindex }),
      });
      const json = (await res.json()) as {
        summary?: BatchEmbeddingSummary;
        stats?: EmbeddingStats;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Failed to sync embeddings.");
        return;
      }
      if (json.stats) setStats(json.stats);
      if (json.summary) setLastSummary(json.summary);
      router.refresh();
    } catch {
      setError("Network error while generating embeddings.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-zinc-100">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-900 text-white">
            <DatabaseZap className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">
              Part 2 — Vector Knowledge Index (Embeddings)
            </h2>
            <p className="text-xs text-zinc-500">
              Chunks summaries, descriptions, transcripts, OCR text, captions,
              and notes into <code className="font-mono">knowledge_chunks</code>{" "}
              ({stats?.activeProvider ?? "gemini"} ·{" "}
              <code className="font-mono">
                {stats?.activeModel ?? "gemini-embedding-001"}
              </code>
              ).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => runSync(false)}
            disabled={busy !== null || !part2SchemaReady}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
          >
            <DatabaseZap className="h-3.5 w-3.5" />
            <span>
              {busy === "pending"
                ? "Indexing..."
                : "Index Unembedded Posts"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => runSync(true)}
            disabled={busy !== null || !part2SchemaReady}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${
                busy === "reindex" ? "animate-spin" : ""
              }`}
            />
            <span>{busy === "reindex" ? "Re-indexing..." : "Re-index All"}</span>
          </button>
        </div>
      </div>

      {!part2SchemaReady ? (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Run{" "}
          <code className="font-mono">
            supabase/migrations/0002_part2_rag_and_chat.sql
          </code>{" "}
          in Supabase SQL Editor before generating embeddings.
        </p>
      ) : null}

      {stats ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
          <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
            <div className="text-[11px] text-zinc-500">Eligible Posts</div>
            <div className="text-lg font-semibold text-zinc-900 font-mono">
              {stats.eligiblePosts}
            </div>
          </div>
          <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
            <div className="text-[11px] text-zinc-500">Indexed Posts</div>
            <div className="text-lg font-semibold text-emerald-700 font-mono">
              {stats.indexedPosts}
            </div>
          </div>
          <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
            <div className="text-[11px] text-zinc-500">Pending Indexing</div>
            <div className="text-lg font-semibold text-amber-600 font-mono">
              {stats.pendingPosts}
            </div>
          </div>
          <div className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2.5">
            <div className="text-[11px] text-zinc-500">Vector Chunks</div>
            <div className="text-lg font-semibold text-zinc-900 font-mono">
              {stats.totalChunks}
            </div>
          </div>
        </div>
      ) : null}

      {lastSummary ? (
        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900">
          Processed {lastSummary.processed} post(s):{" "}
          <strong>{lastSummary.indexedPosts}</strong> indexed,{" "}
          <strong>{lastSummary.unchangedPosts}</strong> unchanged,{" "}
          <strong>{lastSummary.failedPosts}</strong> failed ·{" "}
          {lastSummary.chunksEmbedded} chunk(s) embedded,{" "}
          {lastSummary.chunksReused} reused
          {lastSummary.modelUsed ? ` (${lastSummary.modelUsed})` : ""}.
        </div>
      ) : null}

      {lastSummary && lastSummary.errors.length > 0 ? (
        <ul className="mt-3 space-y-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {lastSummary.errors.slice(0, 5).map((e) => (
            <li key={e.postId} className="font-mono">
              {e.postId}: {e.error}
            </li>
          ))}
        </ul>
      ) : null}

      {error ? (
        <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
