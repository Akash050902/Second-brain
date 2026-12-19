"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  AlertCircle,
  Link2,
  Bookmark,
  MessageSquareText,
  Loader2,
} from "lucide-react";

function extractFirstHttpUrl(
  rawUrl?: string | null,
  rawText?: string | null
): string {
  for (const candidate of [rawUrl, rawText]) {
    if (!candidate) continue;
    const match = candidate.match(/https?:\/\/[^\s"'<>]+/i);
    if (match?.[0]) {
      return match[0].replace(/[),.;!?]+$/, "");
    }
  }
  return "";
}

export function ShareReceiver({
  initialUrl,
  initialText,
  initialTitle,
}: {
  initialUrl?: string | null;
  initialText?: string | null;
  initialTitle?: string | null;
}) {
  const extracted = useMemo(
    () => extractFirstHttpUrl(initialUrl, initialText),
    [initialUrl, initialText]
  );

  const [url, setUrl] = useState(extracted);
  const [collection, setCollection] = useState("");
  const [notes, setNotes] = useState(
    !extracted && initialText
      ? initialText
      : initialTitle && !initialTitle.includes("http")
        ? initialTitle
        : ""
  );
  const [saving, setSaving] = useState(false);
  const [savedInfo, setSavedInfo] = useState<{
    duplicate?: boolean;
    mediaStored?: number;
    queuedAnalysis?: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const autoSubmittedRef = useRef(false);

  async function saveUrl(targetUrl: string, customNotes?: string) {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setError("No valid http(s) URL was detected in the shared content.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/ingest/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: trimmed,
          saved_collection: collection.trim() || undefined,
          notes: (customNotes ?? notes).trim() || undefined,
          downloadMedia: true,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        duplicate?: boolean;
        mediaStored?: number;
        queuedAnalysis?: boolean;
      };
      if (!res.ok) {
        setError(json.error ?? "Failed to save shared link.");
        return;
      }
      setSavedInfo({
        duplicate: json.duplicate,
        mediaStored: json.mediaStored,
        queuedAnalysis: json.queuedAnalysis,
      });
    } catch {
      setError("Network error while saving shared link.");
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (extracted && !autoSubmittedRef.current) {
      autoSubmittedRef.current = true;
      void saveUrl(extracted, notes);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extracted]);

  return (
    <div className="max-w-lg mx-auto space-y-5">
      <div className="rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-xs space-y-4">
        {saving && !savedInfo ? (
          <div className="flex items-center gap-3 py-2 text-sm text-zinc-700">
            <Loader2 className="h-5 w-5 animate-spin text-zinc-900 shrink-0" />
            <div>
              <div className="font-semibold text-zinc-900">
                Saving to Second Brain...
              </div>
              <div className="text-xs text-zinc-500 break-all">{url}</div>
            </div>
          </div>
        ) : savedInfo ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-xs text-emerald-900">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-semibold">
                  {savedInfo.duplicate
                    ? "Already in All Saves — updated"
                    : "Saved to Second Brain"}
                </div>
                <div className="text-emerald-800 break-all">{url}</div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Link
                href="/"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-3 py-2.5 text-xs font-medium text-white hover:bg-zinc-800"
              >
                <MessageSquareText className="h-3.5 w-3.5" />
                <span>Ask AI</span>
              </Link>
              <Link
                href="/library"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
              >
                <Bookmark className="h-3.5 w-3.5" />
                <span>All Saves</span>
              </Link>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        ) : null}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSavedInfo(null);
            void saveUrl(url);
          }}
          className="space-y-3 pt-1"
        >
          <div>
            <label
              htmlFor="share-url"
              className="block text-xs font-medium text-zinc-700 mb-1"
            >
              Shared URL
            </label>
            <div className="relative">
              <Link2 className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
              <input
                id="share-url"
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://www.instagram.com/reel/..."
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 pl-9 pr-3 py-2.5 text-base sm:text-sm text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="share-collection"
              className="block text-xs font-medium text-zinc-700 mb-1"
            >
              Collection / Folder{" "}
              <span className="text-zinc-400 font-normal">(optional)</span>
            </label>
            <input
              id="share-collection"
              type="text"
              value={collection}
              onChange={(e) => setCollection(e.target.value)}
              placeholder="e.g. AI Tools, Recipes, Design"
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-base sm:text-sm text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="share-notes"
              className="block text-xs font-medium text-zinc-700 mb-1"
            >
              Note <span className="text-zinc-400 font-normal">(optional)</span>
            </label>
            <textarea
              id="share-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Why did you save this?"
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-base sm:text-sm text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={saving || !url.trim()}
            className="w-full rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
          >
            {saving
              ? "Saving..."
              : savedInfo
                ? "Save Again with Updated Note / Collection"
                : "Save to Second Brain"}
          </button>
        </form>
      </div>
    </div>
  );
}
