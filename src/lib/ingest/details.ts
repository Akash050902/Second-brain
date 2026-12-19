import "server-only";
import crypto from "node:crypto";
import { z } from "zod";
import {
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";
import {
  extractInstagramShortcode,
  ingestMediaItemSchema,
} from "@/lib/ingest/schema";
import { downloadAndStoreMediaForPost } from "@/lib/media/storage";

export const ingestDetailItemSchema = z.object({
  shortcode: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  url: z
    .string()
    .trim()
    .url()
    .refine(
      (val) => val.startsWith("http://") || val.startsWith("https://"),
      "URL must use http or https protocol"
    ),
  accessible: z.boolean().default(true),
  error: z.string().max(1000).optional().nullable(),
  post_type: z.enum(["image", "carousel", "reel"]).optional().nullable(),
  author_handle: z.string().trim().max(100).optional().nullable(),
  caption: z.string().max(15000).optional().nullable(),
  saved_collection: z.string().trim().max(200).optional().nullable(),
  posted_at: z
    .string()
    .trim()
    .refine((val) => !Number.isNaN(Date.parse(val)), "Invalid posted_at date")
    .optional()
    .nullable(),
  media: z.array(ingestMediaItemSchema).max(30).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  download_media: z.boolean().default(true),
});

export const ingestDetailsPayloadSchema = z.union([
  z.object({
    details: z.array(ingestDetailItemSchema).min(1).max(25),
  }),
  ingestDetailItemSchema,
]);

export type IngestDetailInput = z.infer<typeof ingestDetailItemSchema>;

export interface DetailProcessResult {
  total: number;
  updated: number;
  marked_failed: number;
  media_downloaded: number;
  media_failed: number;
  not_found: number;
  deferred_post_ids: string[];
}

function normalizeHandle(handle: string | null | undefined): string | null {
  if (!handle) return null;
  const cleaned = handle.trim().replace(/^@+/, "");
  return cleaned.length > 0 ? cleaned : null;
}

interface ExistingPostSnapshot {
  id: string;
  shortcode: string;
  url: string;
  author_handle: string | null;
  caption: string | null;
  saved_collection: string | null;
  post_type: "image" | "carousel" | "reel" | null;
  posted_at: string | null;
  status: string;
  metadata: Record<string, unknown> | null;
}

export async function processPass2Details(
  items: IngestDetailInput[],
  options: { deferMediaDownload?: boolean; scope?: ScopedDbContext } = {}
): Promise<DetailProcessResult> {
  const { supabase, userId } = await resolveScopedDb(options.scope);
  let updated = 0;
  let markedFailed = 0;
  let mediaDownloaded = 0;
  let mediaFailed = 0;
  let notFound = 0;
  const deferredPostIds: string[] = [];

  const resolvedItems: Array<{ shortcode: string; item: IngestDetailInput }> = [];
  for (const item of items) {
    const shortcode = item.shortcode ?? extractInstagramShortcode(item.url);
    if (!shortcode) {
      markedFailed += 1;
      continue;
    }
    resolvedItems.push({ shortcode, item });
  }

  if (resolvedItems.length === 0) {
    return {
      total: items.length,
      updated: 0,
      marked_failed: markedFailed,
      media_downloaded: 0,
      media_failed: 0,
      not_found: 0,
      deferred_post_ids: [],
    };
  }

  // 1. Single batch lookup for all shortcodes
  const uniqueShortcodes = Array.from(
    new Set(resolvedItems.map((r) => r.shortcode))
  );
  const { data: existingRows, error: lookupErr } = await supabase
    .from("posts")
    .select(
      "id, shortcode, url, author_handle, caption, saved_collection, post_type, posted_at, status, metadata"
    )
    .eq("user_id", userId)
    .in("shortcode", uniqueShortcodes);

  if (lookupErr) {
    throw new Error(`Failed to lookup posts for Pass 2: ${lookupErr.message}`);
  }

  const byShortcode = new Map<string, ExistingPostSnapshot>();
  for (const row of (existingRows ?? []) as ExistingPostSnapshot[]) {
    if (row.shortcode) {
      byShortcode.set(row.shortcode, row);
    }
  }

  const nowIso = new Date().toISOString();
  const updateTasks: Array<Promise<{ ok: boolean; accessible: boolean; postId: string }>> = [];
  const mediaTargets: Array<{ postId: string; media: NonNullable<IngestDetailInput["media"]> }> = [];
  const downloadCandidatePostIds: string[] = [];

  for (const { shortcode, item } of resolvedItems) {
    const existingPost = byShortcode.get(shortcode);
    if (!existingPost) {
      notFound += 1;
      continue;
    }

    const postId = existingPost.id;
    const prevMetadata = existingPost.metadata ?? {};

    if (!item.accessible) {
      updateTasks.push(
        Promise.resolve(
          supabase
            .from("posts")
            .update({
              status: "failed",
              error: item.error || "Post is deleted, private, or unavailable.",
              metadata: {
                ...prevMetadata,
                ...(item.metadata ?? {}),
                capture_pass: 2,
                detailed_at: nowIso,
                accessible: false,
              },
            })
            .eq("id", postId)
        ).then(({ error }) => ({ ok: !error, accessible: false, postId }))
      );
      continue;
    }

    const nextAuthor =
      normalizeHandle(item.author_handle) ?? existingPost.author_handle;
    const nextCaption =
      item.caption !== undefined ? item.caption : existingPost.caption;
    const nextCollection =
      item.saved_collection && item.saved_collection.trim().length > 0
        ? item.saved_collection.trim()
        : existingPost.saved_collection;
    const nextPostType = item.post_type ?? existingPost.post_type;
    const nextPostedAt = item.posted_at
      ? new Date(item.posted_at).toISOString()
      : existingPost.posted_at;

    const contentHash = crypto
      .createHash("sha256")
      .update(
        JSON.stringify([
          shortcode,
          existingPost.url,
          nextCaption ?? "",
          nextAuthor ?? "",
        ]),
        "utf8"
      )
      .digest("hex");

    const nextStatus =
      existingPost.status === "needs_detail" ? "captured" : existingPost.status;

    updateTasks.push(
      Promise.resolve(
        supabase
          .from("posts")
          .update({
            author_handle: nextAuthor,
            caption: nextCaption,
            saved_collection: nextCollection,
            post_type: nextPostType,
            posted_at: nextPostedAt,
            status: nextStatus,
            error: null,
            content_hash: contentHash,
            metadata: {
              ...prevMetadata,
              ...(item.metadata ?? {}),
              capture_pass: 2,
              detailed_at: nowIso,
              accessible: true,
            },
          })
          .eq("id", postId)
      ).then(({ error }) => ({ ok: !error, accessible: true, postId }))
    );

    if (item.media && item.media.length > 0) {
      mediaTargets.push({ postId, media: item.media });
    }
    if (item.download_media) {
      downloadCandidatePostIds.push(postId);
    }
  }

  // 2. Execute all post updates concurrently
  const updateResults = await Promise.all(updateTasks);
  const updatedPostIds = new Set<string>();
  for (const r of updateResults) {
    if (!r.accessible || !r.ok) {
      markedFailed += 1;
    } else {
      updated += 1;
      updatedPostIds.add(r.postId);
    }
  }

  // 3. Batch replace un-downloaded media across all updated posts
  const activeMediaTargets = mediaTargets.filter((m) =>
    updatedPostIds.has(m.postId)
  );
  if (activeMediaTargets.length > 0) {
    const mediaPostIds = activeMediaTargets.map((m) => m.postId);

    await supabase
      .from("media")
      .delete()
      .eq("user_id", userId)
      .in("post_id", mediaPostIds)
      .in("processing_status", ["pending", "failed"]);

    const { data: remainingMedia } = await supabase
      .from("media")
      .select("post_id, kind, position")
      .eq("user_id", userId)
      .in("post_id", mediaPostIds);

    const existingKeys = new Set(
      (remainingMedia ?? []).map(
        (m) => `${m.post_id as string}:${m.kind as string}:${m.position as number}`
      )
    );

    const rowsToInsert: Array<{
      user_id: string;
      post_id: string;
      kind: "image" | "video" | "thumbnail";
      source_url: string;
      mime_type: string | null;
      position: number;
      processing_status: "pending";
    }> = [];

    for (const target of activeMediaTargets) {
      target.media.forEach((m, idx) => {
        const position = m.position ?? idx;
        const key = `${target.postId}:${m.kind}:${position}`;
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          rowsToInsert.push({
            user_id: userId,
            post_id: target.postId,
            kind: m.kind,
            source_url: m.source_url,
            mime_type: m.mime_type ?? null,
            position,
            processing_status: "pending",
          });
        }
      });
    }

    if (rowsToInsert.length > 0) {
      await supabase.from("media").insert(rowsToInsert);
    }
  }

  for (const postId of downloadCandidatePostIds) {
    if (!updatedPostIds.has(postId)) continue;
    if (options.deferMediaDownload) {
      deferredPostIds.push(postId);
    } else {
      const dlSummary = await downloadAndStoreMediaForPost(postId, {
        supabase,
        userId,
      });
      mediaDownloaded += dlSummary.downloaded;
      mediaFailed += dlSummary.failed;
    }
  }

  await supabase.from("sync_logs").insert({
    user_id: userId,
    source: "extension",
    event_type: "ingest_details",
    message: options.deferMediaDownload
      ? `Pass 2 detailed ${updated} post(s) (${markedFailed} unavailable/failed); ${deferredPostIds.length} media download(s) queued.`
      : `Pass 2 detailed ${updated} post(s) (${markedFailed} unavailable/failed), media: ${mediaDownloaded} downloaded, ${mediaFailed} failed.`,
    details: {
      total: items.length,
      updated,
      markedFailed,
      mediaDownloaded,
      mediaFailed,
      deferredMediaCount: deferredPostIds.length,
      notFound,
    },
  });

  return {
    total: items.length,
    updated,
    marked_failed: markedFailed,
    media_downloaded: mediaDownloaded,
    media_failed: mediaFailed,
    not_found: notFound,
    deferred_post_ids: deferredPostIds,
  };
}
