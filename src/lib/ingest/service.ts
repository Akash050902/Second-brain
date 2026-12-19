import "server-only";
import crypto from "node:crypto";
import {
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";
import { type IngestPostInput } from "@/lib/ingest/schema";
import { parsePlatformUrl } from "@/lib/platforms/url-parser";
import type { MediaKind, PostRow } from "@/lib/types/database";

export interface IngestItemError {
  index: number;
  url: string;
  reason: string;
}

export interface IngestResult {
  total: number;
  inserted: number;
  updated_existing?: number;
  skipped_duplicates: number;
  failed: number;
  errors: IngestItemError[];
  inserted_shortcodes: string[];
}

function computeContentHash(input: {
  shortcode: string;
  url: string;
  caption?: string | null;
  author_handle?: string | null;
}): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        input.shortcode,
        input.url,
        input.caption ?? "",
        input.author_handle ?? "",
      ]),
      "utf8"
    )
    .digest("hex");
}

function normalizeHandle(handle: string | null | undefined): string | null {
  if (!handle) return null;
  const cleaned = handle.trim().replace(/^@+/, "");
  return cleaned.length > 0 ? cleaned : null;
}

export async function ingestPostsBatch(
  items: IngestPostInput[],
  source: "extension" | "import" | "system" = "extension",
  scope?: ScopedDbContext
): Promise<IngestResult> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const errors: IngestItemError[] = [];

  interface PreparedPost {
    shortcode: string;
    row: {
      user_id: string;
      shortcode: string;
      source_platform: string;
      url: string;
      author_handle: string | null;
      caption: string | null;
      post_type: "image" | "carousel" | "reel" | null;
      posted_at: string | null;
      saved_collection: string | null;
      status: "captured" | "needs_detail" | "failed";
      error: string | null;
      content_hash: string;
      metadata: Record<string, unknown>;
    };
    mediaItems: Array<{
      kind: MediaKind;
      source_url: string;
      mime_type: string | null;
      position: number;
    }>;
  }

  const prepared: PreparedPost[] = [];
  const seenInBatch = new Set<string>();
  let skippedDuplicates = 0;

  items.forEach((item, index) => {
    const parsedPlatform = parsePlatformUrl(item.url);
    const resolvedShortcode =
      item.shortcode ?? parsedPlatform?.shortcode ?? null;
    const resolvedPlatform = (
      item.source_platform && item.source_platform !== "instagram"
        ? item.source_platform
        : parsedPlatform?.platform ?? item.source_platform ?? "instagram"
    ).toLowerCase();

    if (!resolvedShortcode) {
      errors.push({
        index,
        url: item.url,
        reason: "Missing shortcode and could not extract shortcode from URL.",
      });
      return;
    }

    if (seenInBatch.has(resolvedShortcode)) {
      skippedDuplicates += 1;
      return;
    }
    seenInBatch.add(resolvedShortcode);

    const authorHandle = normalizeHandle(item.author_handle);
    const postedAtIso = item.posted_at
      ? new Date(item.posted_at).toISOString()
      : null;

    const mediaItems: PreparedPost["mediaItems"] = [];
    if (item.media && item.media.length > 0) {
      item.media.forEach((m, idx) => {
        mediaItems.push({
          kind: m.kind,
          source_url: m.source_url,
          mime_type: m.mime_type ?? null,
          position: m.position ?? idx,
        });
      });
    } else if (item.thumbnail_url) {
      mediaItems.push({
        kind: "thumbnail",
        source_url: item.thumbnail_url,
        mime_type: null,
        position: 0,
      });
    }

    prepared.push({
      shortcode: resolvedShortcode,
      row: {
        user_id: userId,
        shortcode: resolvedShortcode,
        source_platform: resolvedPlatform,
        url: item.url,
        author_handle: authorHandle,
        caption: item.caption ?? null,
        post_type: item.post_type ?? null,
        posted_at: postedAtIso,
        saved_collection: item.saved_collection ?? null,
        status: item.status,
        error: item.error ?? null,
        content_hash: computeContentHash({
          shortcode: resolvedShortcode,
          url: item.url,
          caption: item.caption,
          author_handle: authorHandle,
        }),
        metadata: item.metadata ?? {},
      },
      mediaItems,
    });
  });

  if (prepared.length === 0) {
    return {
      total: items.length,
      inserted: 0,
      skipped_duplicates: skippedDuplicates,
      failed: errors.length,
      errors,
      inserted_shortcodes: [],
    };
  }

  // Deduplicate against existing database records by shortcode
  const candidateShortcodes = prepared.map((p) => p.shortcode);
  const { data: existingRows, error: lookupError } = await supabase
    .from("posts")
    .select(
      "id, shortcode, author_handle, caption, posted_at, post_type, saved_collection, status"
    )
    .eq("user_id", userId)
    .in("shortcode", candidateShortcodes);

  if (lookupError) {
    throw new Error(`Failed to check existing posts: ${lookupError.message}`);
  }

  const existingByShortcode = new Map<
    string,
    {
      id: string;
      author_handle: string | null;
      caption: string | null;
      posted_at: string | null;
      post_type: PostRow["post_type"];
      saved_collection: string | null;
      status: PostRow["status"];
    }
  >();
  for (const r of existingRows ?? []) {
    if (typeof r.shortcode === "string" && r.shortcode.length > 0) {
      existingByShortcode.set(r.shortcode, {
        id: r.id as string,
        author_handle: (r.author_handle as string | null) ?? null,
        caption: (r.caption as string | null) ?? null,
        posted_at: (r.posted_at as string | null) ?? null,
        post_type: (r.post_type as PostRow["post_type"]) ?? null,
        saved_collection: (r.saved_collection as string | null) ?? null,
        status: r.status as PostRow["status"],
      });
    }
  }

  const metadataUpdates: Array<{
    id: string;
    patch: Record<string, unknown>;
  }> = [];

  const toInsert = prepared.filter((p) => {
    const existing = existingByShortcode.get(p.shortcode);
    if (existing) {
      const patch: Record<string, unknown> = {};
      if (!existing.saved_collection && p.row.saved_collection) {
        patch.saved_collection = p.row.saved_collection;
      }
      if (!existing.author_handle && p.row.author_handle) {
        patch.author_handle = p.row.author_handle;
      }
      if (
        (!existing.caption || existing.caption.trim().length === 0) &&
        p.row.caption &&
        p.row.caption.trim().length > 0
      ) {
        patch.caption = p.row.caption;
      }
      if (!existing.posted_at && p.row.posted_at) {
        patch.posted_at = p.row.posted_at;
      }
      if (!existing.post_type && p.row.post_type) {
        patch.post_type = p.row.post_type;
      }
      if (
        existing.status === "needs_detail" &&
        (p.row.author_handle || p.row.caption)
      ) {
        patch.status = "captured";
      }

      if (Object.keys(patch).length > 0) {
        metadataUpdates.push({ id: existing.id, patch });
      }
      skippedDuplicates += 1;
      return false;
    }
    return true;
  });

  let updatedExistingCount = 0;
  for (const upd of metadataUpdates) {
    const { error: updErr } = await supabase
      .from("posts")
      .update(upd.patch)
      .eq("user_id", userId)
      .eq("id", upd.id);
    if (!updErr) {
      updatedExistingCount += 1;
    }
  }

  let insertedRows: Array<Pick<PostRow, "id" | "shortcode">> = [];

  if (toInsert.length > 0) {
    const { data: upsertData, error: insertError } = await supabase
      .from("posts")
      .upsert(
        toInsert.map((p) => p.row),
        { onConflict: "user_id,shortcode", ignoreDuplicates: true }
      )
      .select("id, shortcode");

    if (insertError) {
      throw new Error(`Failed to insert posts: ${insertError.message}`);
    }

    insertedRows = (upsertData ?? []) as Array<Pick<PostRow, "id" | "shortcode">>;

    // Account for any concurrent race duplicates ignored by ON CONFLICT DO NOTHING
    const insertedCount = insertedRows.length;
    if (insertedCount < toInsert.length) {
      skippedDuplicates += toInsert.length - insertedCount;
    }

    // Insert associated media rows for newly inserted posts
    const postIdByShortcode = new Map<string, string>();
    for (const r of insertedRows) {
      if (r.shortcode) {
        postIdByShortcode.set(r.shortcode, r.id);
      }
    }

    const mediaToInsert: Array<{
      user_id: string;
      post_id: string;
      kind: MediaKind;
      source_url: string;
      mime_type: string | null;
      position: number;
      processing_status: "pending";
    }> = [];

    for (const p of toInsert) {
      const postId = postIdByShortcode.get(p.shortcode);
      if (!postId || p.mediaItems.length === 0) continue;
      for (const m of p.mediaItems) {
        mediaToInsert.push({
          user_id: userId,
          post_id: postId,
          kind: m.kind,
          source_url: m.source_url,
          mime_type: m.mime_type,
          position: m.position,
          processing_status: "pending",
        });
      }
    }

    if (mediaToInsert.length > 0) {
      const { error: mediaError } = await supabase
        .from("media")
        .insert(mediaToInsert);

      if (mediaError) {
        // Compensating rollback so partial posts without media are not left behind
        const insertedIds = insertedRows.map((r) => r.id);
        await supabase
          .from("posts")
          .delete()
          .eq("user_id", userId)
          .in("id", insertedIds);
        throw new Error(`Failed to insert media rows: ${mediaError.message}`);
      }
    }
  }

  // Record sync activity log (best-effort)
  await supabase.from("sync_logs").insert({
    user_id: userId,
    source,
    event_type: "ingest_batch",
    message: `Ingested ${insertedRows.length} new post(s), updated ${updatedExistingCount} existing, skipped ${skippedDuplicates} duplicate(s), ${errors.length} failed.`,
    details: {
      total: items.length,
      inserted: insertedRows.length,
      updated_existing: updatedExistingCount,
      skipped_duplicates: skippedDuplicates,
      failed: errors.length,
    },
  });

  return {
    total: items.length,
    inserted: insertedRows.length,
    updated_existing: updatedExistingCount,
    skipped_duplicates: skippedDuplicates,
    failed: errors.length,
    errors,
    inserted_shortcodes: insertedRows
      .map((r) => r.shortcode)
      .filter((s): s is string => Boolean(s)),
  };
}
