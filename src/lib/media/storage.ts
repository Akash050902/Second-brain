import "server-only";
import {
  createSupabaseAdminClient,
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";
import type { MediaRow } from "@/lib/types/database";

const MEDIA_BUCKET = "media";
const MAX_MEDIA_BYTES = 80 * 1024 * 1024; // 80 MB safety cap per file
const DOWNLOAD_TIMEOUT_MS = 25_000;

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

function inferExtension(mimeType: string | null, sourceUrl: string, kind: MediaRow["kind"]): string {
  if (mimeType) {
    const baseMime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
    if (MIME_TO_EXT[baseMime]) {
      return MIME_TO_EXT[baseMime];
    }
  }

  try {
    const pathname = new URL(sourceUrl).pathname.toLowerCase();
    const match = pathname.match(/\.([a-z0-9]{2,5})$/);
    if (match?.[1] && ["jpg", "jpeg", "png", "webp", "gif", "mp4", "mov", "webm"].includes(match[1])) {
      return match[1] === "jpeg" ? "jpg" : match[1];
    }
  } catch {
    // ignore invalid URL parse
  }

  return kind === "video" ? "mp4" : "jpg";
}

function isAllowedRemoteUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    // Basic SSRF guard: block localhost / loopback / link-local IPs
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.startsWith("169.254.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function classifyDownloadFailure(status: number, contentType: string | null): string {
  if (status === 403 || status === 401) {
    return `Media URL expired or access denied (HTTP ${status})`;
  }
  if (status === 404 || status === 410) {
    return `Media URL unavailable or expired (HTTP ${status})`;
  }
  if (status >= 400) {
    return `Media download failed (HTTP ${status})`;
  }
  if (contentType && contentType.toLowerCase().includes("text/html")) {
    return "Media URL returned HTML instead of an image/video (likely expired or login-gated)";
  }
  return "Media download failed";
}

export interface MediaDownloadSummary {
  attempted: number;
  downloaded: number;
  failed: number;
}

export async function downloadAndStoreMediaForPost(
  postId: string,
  scope?: ScopedDbContext
): Promise<MediaDownloadSummary> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const storageClient = createSupabaseAdminClient();

  const { data: rows, error } = await supabase
    .from("media")
    .select("*")
    .eq("post_id", postId)
    .eq("user_id", userId)
    .in("processing_status", ["pending", "failed"])
    .order("position", { ascending: true });

  if (error) {
    throw new Error(`Failed to fetch media rows: ${error.message}`);
  }

  const mediaRows = (rows ?? []) as MediaRow[];
  if (mediaRows.length === 0) {
    return { attempted: 0, downloaded: 0, failed: 0 };
  }

  let downloaded = 0;
  let failed = 0;

  for (const item of mediaRows) {
    if (!item.source_url || !isAllowedRemoteUrl(item.source_url)) {
      failed += 1;
      await supabase
        .from("media")
        .update({
          processing_status: "failed",
          error: "Missing or disallowed source URL",
        })
        .eq("id", item.id);
      continue;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);

    try {
      const response = await fetch(item.source_url, {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
      });

      const contentType = response.headers.get("content-type");
      if (!response.ok || (contentType && contentType.toLowerCase().includes("text/html"))) {
        failed += 1;
        await supabase
          .from("media")
          .update({
            processing_status: "failed",
            error: classifyDownloadFailure(response.status, contentType),
          })
          .eq("id", item.id);
        continue;
      }

      const contentLength = Number(response.headers.get("content-length") ?? "0");
      if (Number.isFinite(contentLength) && contentLength > MAX_MEDIA_BYTES) {
        failed += 1;
        await supabase
          .from("media")
          .update({
            processing_status: "failed",
            error: `Media exceeds maximum allowed size (${MAX_MEDIA_BYTES} bytes)`,
          })
          .eq("id", item.id);
        continue;
      }

      const arrayBuffer = await response.arrayBuffer();
      if (arrayBuffer.byteLength === 0) {
        failed += 1;
        await supabase
          .from("media")
          .update({
            processing_status: "failed",
            error: "Downloaded media file was empty (0 bytes)",
          })
          .eq("id", item.id);
        continue;
      }

      if (arrayBuffer.byteLength > MAX_MEDIA_BYTES) {
        failed += 1;
        await supabase
          .from("media")
          .update({
            processing_status: "failed",
            error: `Media exceeds maximum allowed size (${MAX_MEDIA_BYTES} bytes)`,
          })
          .eq("id", item.id);
        continue;
      }

      const normalizedMime =
        contentType?.split(";")[0]?.trim() ||
        item.mime_type ||
        (item.kind === "video" ? "video/mp4" : "image/jpeg");

      const ext = inferExtension(normalizedMime, item.source_url, item.kind);
      const storagePath = `${userId}/posts/${postId}/${item.kind}-${item.position}-${item.id.slice(0, 8)}.${ext}`;

      const { error: uploadError } = await storageClient.storage
        .from(MEDIA_BUCKET)
        .upload(storagePath, Buffer.from(arrayBuffer), {
          contentType: normalizedMime,
          upsert: true,
        });

      if (uploadError) {
        failed += 1;
        await supabase
          .from("media")
          .update({
            processing_status: "failed",
            error: `Storage upload failed: ${uploadError.message}`,
          })
          .eq("id", item.id);
        continue;
      }

      downloaded += 1;
      await supabase
        .from("media")
        .update({
          storage_path: storagePath,
          mime_type: normalizedMime,
          file_size: arrayBuffer.byteLength,
          processing_status: "downloaded",
          error: null,
        })
        .eq("id", item.id);
    } catch (err) {
      failed += 1;
      const isAbort = err instanceof Error && err.name === "AbortError";
      await supabase
        .from("media")
        .update({
          processing_status: "failed",
          error: isAbort
            ? "Media download timed out"
            : err instanceof Error
            ? err.message
            : "Unknown download error",
        })
        .eq("id", item.id);
    } finally {
      clearTimeout(timer);
    }
  }

  // Update post status to 'downloaded' if at least one media asset is stored and post isn't already further along
  const { data: postRow } = await supabase
    .from("posts")
    .select("status")
    .eq("id", postId)
    .maybeSingle();

  const currentStatus = postRow?.status as string | undefined;
  if (
    downloaded > 0 &&
    currentStatus &&
    (currentStatus === "captured" || currentStatus === "needs_detail")
  ) {
    await supabase
      .from("posts")
      .update({ status: "downloaded" })
      .eq("id", postId);
  }

  return {
    attempted: mediaRows.length,
    downloaded,
    failed,
  };
}

export async function syncPendingMediaBatch(
  limit = 20,
  scope?: ScopedDbContext
): Promise<{
  postsProcessed: number;
  attempted: number;
  downloaded: number;
  failed: number;
}> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const safeLimit = Math.min(Math.max(1, limit), 100);

  const { data: pendingRows, error } = await supabase
    .from("media")
    .select("post_id")
    .eq("user_id", userId)
    .in("processing_status", ["pending", "failed"])
    .limit(safeLimit * 3);

  if (error) {
    throw new Error(`Failed to query pending media: ${error.message}`);
  }

  const distinctPostIds = Array.from(
    new Set((pendingRows ?? []).map((r) => r.post_id as string))
  ).slice(0, safeLimit);

  let totalAttempted = 0;
  let totalDownloaded = 0;
  let totalFailed = 0;

  for (const postId of distinctPostIds) {
    const res = await downloadAndStoreMediaForPost(postId, {
      supabase,
      userId,
    });
    totalAttempted += res.attempted;
    totalDownloaded += res.downloaded;
    totalFailed += res.failed;
  }

  await supabase.from("sync_logs").insert({
    user_id: userId,
    source: "system",
    event_type: "media_sync",
    message: `Media sync processed ${distinctPostIds.length} post(s): ${totalDownloaded} downloaded, ${totalFailed} failed.`,
    details: {
      postsProcessed: distinctPostIds.length,
      attempted: totalAttempted,
      downloaded: totalDownloaded,
      failed: totalFailed,
    },
  });

  return {
    postsProcessed: distinctPostIds.length,
    attempted: totalAttempted,
    downloaded: totalDownloaded,
    failed: totalFailed,
  };
}

export interface MediaStatusCounts {
  pending: number;
  downloaded: number;
  failed: number;
  cleaned: number;
}

export async function getMediaCounts(
  scope?: ScopedDbContext
): Promise<MediaStatusCounts> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const [pendingRes, downloadedRes, failedRes, cleanedRes] = await Promise.all([
    supabase
      .from("media")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("processing_status", "pending"),
    supabase
      .from("media")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("processing_status", "downloaded"),
    supabase
      .from("media")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("processing_status", "failed"),
    supabase
      .from("media")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("processing_status", "cleaned"),
  ]);

  return {
    pending: pendingRes.count ?? 0,
    downloaded: downloadedRes.count ?? 0,
    failed: failedRes.count ?? 0,
    cleaned: cleanedRes.count ?? 0,
  };
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await worker(items[idx] as T);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export async function cleanupMediaStorage(
  scope?: ScopedDbContext
): Promise<{
  cleanedTemporaryVideos: number;
  removedOrphanedFiles: number;
  checkedFolders: number;
}> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const storageClient = createSupabaseAdminClient();
  let cleanedTemporaryVideos = 0;
  let removedOrphanedFiles = 0;

  // 1. Delete temporary videos for posts already analyzed or organized
  const { data: analyzedVideos, error: videoQueryErr } = await supabase
    .from("media")
    .select("id, storage_path, post:posts!inner(status)")
    .eq("user_id", userId)
    .eq("kind", "video")
    .eq("processing_status", "downloaded")
    .not("storage_path", "is", null);

  if (videoQueryErr) {
    throw new Error(`Failed to query temporary videos: ${videoQueryErr.message}`);
  }

  const videosToClean = (analyzedVideos ?? []).filter((row) => {
    const post = Array.isArray(row.post) ? row.post[0] : row.post;
    return post && (post.status === "analyzed" || post.status === "organized");
  });

  if (videosToClean.length > 0) {
    const paths = videosToClean
      .map((r) => r.storage_path as string)
      .filter(Boolean);
    if (paths.length > 0) {
      for (let i = 0; i < paths.length; i += 100) {
        const chunk = paths.slice(i, i + 100);
        const { error: removeErr } = await storageClient.storage
          .from(MEDIA_BUCKET)
          .remove(chunk);
        if (removeErr) {
          throw new Error(`Failed to delete temporary video files: ${removeErr.message}`);
        }
      }
    }
    const ids = videosToClean.map((r) => r.id as string);
    const { error: updateErr } = await supabase
      .from("media")
      .update({ processing_status: "cleaned", storage_path: null })
      .eq("user_id", userId)
      .in("id", ids);
    if (updateErr) {
      throw new Error(`Failed to update cleaned video records: ${updateErr.message}`);
    }
    cleanedTemporaryVideos = ids.length;
  }

  // 2. Remove orphaned files strictly under this user's `${userId}/posts/` prefix
  const { data: knownMedia, error: knownErr } = await supabase
    .from("media")
    .select("storage_path")
    .eq("user_id", userId)
    .not("storage_path", "is", null);

  if (knownErr) {
    throw new Error(`Failed to query known media paths: ${knownErr.message}`);
  }

  const knownSet = new Set(
    (knownMedia ?? []).map((m) => m.storage_path as string).filter(Boolean)
  );

  const userPostsPrefix = `${userId}/posts`;
  const folderNames: string[] = [];
  const orphanPaths: string[] = [];
  let offset = 0;
  const pageSize = 1000;

  while (true) {
    const { data: entries, error: listErr } = await storageClient.storage
      .from(MEDIA_BUCKET)
      .list(userPostsPrefix, { limit: pageSize, offset });

    if (listErr) {
      throw new Error(`Failed to list storage folders: ${listErr.message}`);
    }
    if (!entries || entries.length === 0) break;

    for (const entry of entries) {
      if (!entry.name || entry.name === ".emptyFolderPlaceholder") continue;
      if (entry.id) {
        const directPath = `${userPostsPrefix}/${entry.name}`;
        if (!knownSet.has(directPath)) {
          orphanPaths.push(directPath);
        }
      } else {
        folderNames.push(entry.name);
      }
    }

    if (entries.length < pageSize) break;
    offset += pageSize;
  }

  if (folderNames.length > 0) {
    const folderOrphans = await runWithConcurrency(
      folderNames,
      15,
      async (folderName) => {
        const { data: files, error: fileListErr } = await storageClient.storage
          .from(MEDIA_BUCKET)
          .list(`${userPostsPrefix}/${folderName}`, { limit: 200 });
        if (fileListErr) {
          throw new Error(
            `Failed to list files in ${userPostsPrefix}/${folderName}: ${fileListErr.message}`
          );
        }
        const found: string[] = [];
        for (const file of files ?? []) {
          if (!file.name || file.name === ".emptyFolderPlaceholder") continue;
          const fullPath = `${userPostsPrefix}/${folderName}/${file.name}`;
          if (!knownSet.has(fullPath)) {
            found.push(fullPath);
          }
        }
        return found;
      }
    );

    for (const list of folderOrphans) {
      orphanPaths.push(...list);
    }
  }

  if (orphanPaths.length > 0) {
    for (let i = 0; i < orphanPaths.length; i += 100) {
      const chunk = orphanPaths.slice(i, i + 100);
      const { error: orphanRemoveErr } = await storageClient.storage
        .from(MEDIA_BUCKET)
        .remove(chunk);
      if (orphanRemoveErr) {
        throw new Error(
          `Failed to delete orphaned storage files: ${orphanRemoveErr.message}`
        );
      }
    }
    removedOrphanedFiles = orphanPaths.length;
  }

  await supabase.from("sync_logs").insert({
    user_id: userId,
    source: "system",
    event_type: "media_cleanup",
    message: `Storage cleanup checked ${folderNames.length} folder(s): removed ${cleanedTemporaryVideos} temporary video(s) and ${removedOrphanedFiles} orphaned file(s).`,
    details: {
      checkedFolders: folderNames.length,
      cleanedTemporaryVideos,
      removedOrphanedFiles,
    },
  });

  return {
    cleanedTemporaryVideos,
    removedOrphanedFiles,
    checkedFolders: folderNames.length,
  };
}

export async function createSignedMediaUrl(
  storagePath: string,
  expiresInSeconds = 300
): Promise<string> {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase.storage
    .from(MEDIA_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message ?? "Failed to create signed URL");
  }

  return data.signedUrl;
}
