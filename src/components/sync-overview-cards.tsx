"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ExternalLink, RotateCcw } from "lucide-react";

export interface PipelineCounts {
  total: number;
  captured: number;
  downloaded: number;
  analyzed: number;
  organized: number;
  failed: number;
  needsDetail: number;
}

export interface FailedPostItem {
  id: string;
  shortcode: string | null;
  url: string;
  post_type: string | null;
  error: string | null;
  updated_at: string;
}

export function SyncOverviewCards({
  counts,
  failedPosts,
}: {
  counts: PipelineCounts;
  failedPosts: FailedPostItem[];
}) {
  const router = useRouter();
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function retryPost(postId: string) {
    setRetryingId(postId);
    setMessage(null);
    try {
      const res = await fetch("/api/jobs/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId, concurrency: 1 }),
      });
      const json = (await res.json()) as {
        succeeded?: number;
        failed?: number;
        error?: string;
      };
      if (!res.ok) {
        setMessage(json.error ?? "Retry failed.");
        return;
      }
      setMessage(
        `Retried post (${json.succeeded ?? 0} succeeded, ${json.failed ?? 0} failed).`
      );
      router.refresh();
    } finally {
      setRetryingId(null);
    }
  }

  const cards = [
    { label: "Total Posts", value: counts.total, tone: "text-zinc-900" },
    { label: "Captured", value: counts.captured, tone: "text-zinc-700" },
    { label: "Downloaded", value: counts.downloaded, tone: "text-blue-700" },
    { label: "Analysed", value: counts.analyzed, tone: "text-emerald-700" },
    { label: "Organised", value: counts.organized, tone: "text-emerald-800" },
    { label: "Failed", value: counts.failed, tone: "text-red-600" },
    { label: "Needs Detail", value: counts.needsDetail, tone: "text-amber-600" },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {cards.map((c) => (
          <div
            key={c.label}
            className="rounded-xl border border-zinc-200 bg-white px-4 py-3"
          >
            <div className="text-[11px] text-zinc-500">{c.label}</div>
            <div className={`mt-0.5 text-xl font-semibold font-mono ${c.tone}`}>
              {c.value}
            </div>
          </div>
        ))}
      </div>

      {message ? (
        <div className="rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs text-zinc-800">
          {message}
        </div>
      ) : null}

      {failedPosts.length > 0 ? (
        <div className="rounded-xl border border-red-200 bg-white overflow-hidden">
          <div className="flex items-center gap-2 px-5 py-3.5 border-b border-red-100 bg-red-50/60">
            <AlertTriangle className="h-4 w-4 text-red-600" />
            <h3 className="text-xs font-semibold text-red-900">
              Failed Posts ({failedPosts.length})
            </h3>
          </div>
          <ul className="divide-y divide-zinc-100">
            {failedPosts.map((fp) => (
              <li
                key={fp.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-medium text-zinc-900">
                      {fp.shortcode ?? fp.id}
                    </span>
                    <span className="text-zinc-400">{fp.post_type ?? "post"}</span>
                    <a
                      href={fp.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 text-zinc-500 hover:text-zinc-900"
                    >
                      <span>Open</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <div className="text-red-700 mt-0.5">
                    {fp.error ?? "Unknown error"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => retryPost(fp.id)}
                  disabled={retryingId !== null}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{retryingId === fp.id ? "Retrying..." : "Retry Post"}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
