import "server-only";
import type { IngestPostInput } from "@/lib/ingest/schema";
import { ingestPostsBatch, type IngestResult } from "@/lib/ingest/service";
import { downloadAndStoreMediaForPost } from "@/lib/media/storage";
import {
  parsePlatformUrl,
  type ParsedPlatformUrl,
} from "@/lib/platforms/url-parser";
import {
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";

function stripHtmlTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractMetaContent(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(
      `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
      "i"
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
      "i"
    ),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]?.trim()) return decodeHtmlEntities(m[1].trim());
  }
  return null;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 7000
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "SecondBrainKnowledgeLibrary/1.0",
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveYouTubePost(
  parsed: ParsedPlatformUrl
): Promise<IngestPostInput> {
  const videoId = parsed.metadata.youtube_video_id as string | undefined;
  const oembed = await fetchJsonWithTimeout<{
    title?: string;
    author_name?: string;
    author_url?: string;
    thumbnail_url?: string;
  }>(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(
      parsed.canonicalUrl
    )}&format=json`
  );

  const thumbUrl =
    oembed?.thumbnail_url ??
    (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null);

  let authorHandle = oembed?.author_name ?? null;
  if (oembed?.author_url) {
    const handleMatch = oembed.author_url.match(/\/@([A-Za-z0-9_.-]+)/);
    if (handleMatch?.[1]) authorHandle = handleMatch[1];
  }

  return {
    shortcode: parsed.shortcode,
    source_platform: "youtube",
    url: parsed.canonicalUrl,
    post_type: "reel",
    author_handle: authorHandle,
    caption: oembed?.title ?? null,
    saved_collection: parsed.savedCollection,
    thumbnail_url: thumbUrl,
    media: thumbUrl
      ? [{ kind: "thumbnail", source_url: thumbUrl, position: 0 }]
      : undefined,
    status: oembed?.title ? "captured" : "needs_detail",
    metadata: {
      ...parsed.metadata,
      oembed_title: oembed?.title ?? null,
      author_name: oembed?.author_name ?? null,
      author_url: oembed?.author_url ?? null,
    },
  };
}

async function resolveXPost(
  parsed: ParsedPlatformUrl
): Promise<IngestPostInput> {
  const oembed = await fetchJsonWithTimeout<{
    author_name?: string;
    author_url?: string;
    html?: string;
  }>(
    `https://publish.twitter.com/oembed?omit_script=true&url=${encodeURIComponent(
      parsed.canonicalUrl
    )}`
  );

  let authorHandle = parsed.authorHandle;
  if (!authorHandle && oembed?.author_url) {
    const m = oembed.author_url.match(/\/([A-Za-z0-9_]+)$/);
    if (m?.[1]) authorHandle = m[1];
  }

  const text = oembed?.html ? stripHtmlTags(oembed.html) : null;

  return {
    shortcode: parsed.shortcode,
    source_platform: "x",
    url: parsed.canonicalUrl,
    post_type: null,
    author_handle: authorHandle,
    caption: text || null,
    saved_collection: parsed.savedCollection,
    status: text ? "captured" : "needs_detail",
    metadata: {
      ...parsed.metadata,
      author_name: oembed?.author_name ?? null,
    },
  };
}

async function resolveRedditPost(
  parsed: ParsedPlatformUrl
): Promise<IngestPostInput> {
  const redditPostId = parsed.metadata.reddit_post_id as string | undefined;
  const jsonUrl = redditPostId
    ? `https://www.reddit.com/comments/${redditPostId}.json?raw_json=1`
    : `${parsed.canonicalUrl.replace(/\/$/, "")}.json?raw_json=1`;

  const data = await fetchJsonWithTimeout<
    Array<{
      data?: {
        children?: Array<{
          data?: {
            title?: string;
            selftext?: string;
            author?: string;
            subreddit?: string;
            created_utc?: number;
            url?: string;
            thumbnail?: string;
            is_video?: boolean;
            is_gallery?: boolean;
            post_hint?: string;
          };
        }>;
      };
    }>
  >(jsonUrl);

  const postData = data?.[0]?.data?.children?.[0]?.data;
  if (!postData) {
    return {
      shortcode: parsed.shortcode,
      source_platform: "reddit",
      url: parsed.canonicalUrl,
      post_type: null,
      author_handle: null,
      caption: null,
      saved_collection: parsed.savedCollection,
      status: "needs_detail",
      metadata: parsed.metadata,
    };
  }

  const captionParts = [
    postData.title ? postData.title.trim() : null,
    postData.selftext ? postData.selftext.trim() : null,
  ].filter(Boolean);
  const caption = captionParts.join("\n\n").slice(0, 14_000) || null;

  const isImg =
    postData.post_hint === "image" &&
    typeof postData.url === "string" &&
    /^https?:\/\//.test(postData.url);
  const thumb =
    typeof postData.thumbnail === "string" &&
    postData.thumbnail.startsWith("http")
      ? postData.thumbnail
      : null;

  const postType = postData.is_video
    ? "reel"
    : postData.is_gallery
    ? "carousel"
    : isImg
    ? "image"
    : null;

  return {
    shortcode: parsed.shortcode,
    source_platform: "reddit",
    url: parsed.canonicalUrl,
    post_type: postType,
    author_handle: postData.author ?? null,
    caption,
    posted_at: postData.created_utc
      ? new Date(postData.created_utc * 1000).toISOString()
      : null,
    saved_collection: postData.subreddit
      ? `r/${postData.subreddit}`
      : parsed.savedCollection,
    thumbnail_url: isImg ? postData.url! : thumb,
    media: isImg
      ? [{ kind: "image", source_url: postData.url!, position: 0 }]
      : thumb
      ? [{ kind: "thumbnail", source_url: thumb, position: 0 }]
      : undefined,
    status: caption ? "captured" : "needs_detail",
    metadata: {
      ...parsed.metadata,
      subreddit: postData.subreddit ?? parsed.metadata.subreddit ?? null,
      reddit_title: postData.title ?? null,
    },
  };
}

async function resolveOpenGraphPost(
  parsed: ParsedPlatformUrl
): Promise<IngestPostInput> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  let title: string | null = null;
  let description: string | null = null;
  let image: string | null = null;

  try {
    const res = await fetch(parsed.canonicalUrl, {
      headers: {
        "User-Agent": "SecondBrainKnowledgeLibrary/1.0",
        Accept: "text/html,application/xhtml+xml",
      },
      signal: controller.signal,
    });
    if (res.ok) {
      const html = (await res.text()).slice(0, 120_000);
      title =
        extractMetaContent(html, "og:title") ??
        extractMetaContent(html, "twitter:title");
      description =
        extractMetaContent(html, "og:description") ??
        extractMetaContent(html, "description");
      const rawImg =
        extractMetaContent(html, "og:image") ??
        extractMetaContent(html, "twitter:image");
      if (rawImg && /^https?:\/\//i.test(rawImg)) {
        image = rawImg;
      }
    }
  } catch {
    // Expected for auth-walled platforms (e.g. LinkedIn 999); handled gracefully
  } finally {
    clearTimeout(timer);
  }

  const caption = [title, description].filter(Boolean).join("\n\n") || null;

  return {
    shortcode: parsed.shortcode,
    source_platform: parsed.platform,
    url: parsed.canonicalUrl,
    post_type: image ? "image" : null,
    author_handle: parsed.authorHandle,
    caption,
    saved_collection: parsed.savedCollection,
    thumbnail_url: image,
    media: image
      ? [{ kind: "thumbnail", source_url: image, position: 0 }]
      : undefined,
    status: caption ? "captured" : "needs_detail",
    metadata: {
      ...parsed.metadata,
      og_title: title,
    },
  };
}

export async function resolvePlatformUrlToIngestItem(
  rawUrl: string,
  overrides?: {
    savedCollection?: string | null;
    customNotes?: string | null;
  }
): Promise<IngestPostInput> {
  const parsed = parsePlatformUrl(rawUrl);
  if (!parsed) {
    throw new Error(`Invalid HTTP/HTTPS URL: ${rawUrl}`);
  }

  let resolved: IngestPostInput;
  if (parsed.platform === "youtube") {
    resolved = await resolveYouTubePost(parsed);
  } else if (parsed.platform === "x") {
    resolved = await resolveXPost(parsed);
  } else if (parsed.platform === "reddit") {
    resolved = await resolveRedditPost(parsed);
  } else {
    resolved = await resolveOpenGraphPost(parsed);
  }

  if (overrides?.savedCollection?.trim()) {
    resolved.saved_collection = overrides.savedCollection.trim();
  }
  if (overrides?.customNotes?.trim()) {
    resolved.metadata = {
      ...(resolved.metadata ?? {}),
      user_quick_note: overrides.customNotes.trim(),
    };
  }

  return resolved;
}

export async function resolveAndIngestUrls(
  params: {
    urls: string[];
    savedCollection?: string | null;
    notes?: string | null;
    downloadMedia?: boolean;
  },
  scope?: ScopedDbContext
): Promise<{
  ingest: IngestResult;
  mediaStored: number;
  mediaFailed: number;
}> {
  const scopedDb = await resolveScopedDb(scope);
  const { supabase, userId } = scopedDb;

  const uniqueUrls = Array.from(
    new Set(params.urls.map((u) => u.trim()).filter(Boolean))
  ).slice(0, 25);

  const items: IngestPostInput[] = [];
  for (const url of uniqueUrls) {
    items.push(
      await resolvePlatformUrlToIngestItem(url, {
        savedCollection: params.savedCollection,
        customNotes: params.notes,
      })
    );
  }

  const ingest = await ingestPostsBatch(items, "import", scopedDb);

  if (params.notes?.trim() && ingest.inserted_shortcodes.length > 0) {
    await supabase
      .from("posts")
      .update({ notes: params.notes.trim() })
      .eq("user_id", userId)
      .in("shortcode", ingest.inserted_shortcodes);
  }

  let mediaStored = 0;
  let mediaFailed = 0;
  if (params.downloadMedia !== false && ingest.inserted_shortcodes.length > 0) {
    const { data: rows } = await supabase
      .from("posts")
      .select("id")
      .eq("user_id", userId)
      .in("shortcode", ingest.inserted_shortcodes);

    for (const row of rows ?? []) {
      const mRes = await downloadAndStoreMediaForPost(
        row.id as string,
        scopedDb
      ).catch(() => null);
      if (mRes) {
        mediaStored += mRes.downloaded;
        mediaFailed += mRes.failed;
      }
    }
  }

  return { ingest, mediaStored, mediaFailed };
}
