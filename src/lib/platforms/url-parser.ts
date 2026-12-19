import crypto from "node:crypto";
import { extractInstagramShortcode } from "@/lib/ingest/schema";

export type SupportedPlatform =
  | "instagram"
  | "youtube"
  | "x"
  | "reddit"
  | "linkedin"
  | "web";

export interface ParsedPlatformUrl {
  platform: SupportedPlatform;
  shortcode: string;
  canonicalUrl: string;
  authorHandle: string | null;
  postType: "image" | "carousel" | "reel" | null;
  savedCollection: string | null;
  metadata: Record<string, unknown>;
}

export const PLATFORM_LABELS: Record<SupportedPlatform, string> = {
  instagram: "Instagram",
  youtube: "YouTube",
  x: "X (Twitter)",
  reddit: "Reddit",
  linkedin: "LinkedIn",
  web: "Web",
};

function shortHash(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex").slice(0, 14);
}

function safeIdToken(prefix: string, raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 48);
  return `${prefix}_${cleaned || shortHash(raw)}`;
}

export function extractYouTubeVideoId(parsed: URL): string | null {
  const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
  if (host === "youtu.be") {
    const id = parsed.pathname.split("/").filter(Boolean)[0];
    return id && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : null;
  }
  if (
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com"
  ) {
    const v = parsed.searchParams.get("v");
    if (v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) return v;
    const m = parsed.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{6,20})/);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function parsePlatformUrl(rawUrl: string): ParsedPlatformUrl | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const host = parsed.hostname.replace(/^www\./, "").toLowerCase();

  // 1. Instagram
  if (host === "instagram.com" || host === "m.instagram.com") {
    const sc = extractInstagramShortcode(parsed.toString());
    const isReel = /^\/(?:reel|reels)\//i.test(parsed.pathname);
    return {
      platform: "instagram",
      shortcode: sc ?? safeIdToken("ig", parsed.pathname),
      canonicalUrl: parsed.toString().split("?")[0] ?? parsed.toString(),
      authorHandle: null,
      postType: isReel ? "reel" : null,
      savedCollection: null,
      metadata: { source_url_host: host },
    };
  }

  // 2. YouTube
  const ytId = extractYouTubeVideoId(parsed);
  if (ytId) {
    const isShort = /^\/shorts\//i.test(parsed.pathname);
    return {
      platform: "youtube",
      shortcode: safeIdToken("yt", ytId),
      canonicalUrl: isShort
        ? `https://www.youtube.com/shorts/${ytId}`
        : `https://www.youtube.com/watch?v=${ytId}`,
      authorHandle: null,
      postType: "reel",
      savedCollection: isShort ? "YouTube Shorts" : "YouTube",
      metadata: {
        youtube_video_id: ytId,
        platform_item_type: isShort ? "youtube_short" : "youtube_video",
      },
    };
  }

  // 3. X / Twitter
  if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") {
    const statusMatch = parsed.pathname.match(
      /^\/([A-Za-z0-9_]+)\/status\/(\d+)/
    );
    const tweetId = statusMatch?.[2];
    const handle =
      statusMatch?.[1] && statusMatch[1].toLowerCase() !== "i"
        ? statusMatch[1]
        : null;
    return {
      platform: "x",
      shortcode: tweetId
        ? safeIdToken("x", tweetId)
        : safeIdToken("x", shortHash(parsed.toString())),
      canonicalUrl:
        tweetId && handle
          ? `https://x.com/${handle}/status/${tweetId}`
          : parsed.toString().split("?")[0] ?? parsed.toString(),
      authorHandle: handle,
      postType: null,
      savedCollection: "X Bookmarks",
      metadata: {
        tweet_id: tweetId ?? null,
        platform_item_type: "tweet",
      },
    };
  }

  // 4. Reddit
  if (host === "reddit.com" || host === "old.reddit.com" || host === "redd.it") {
    const commentMatch = parsed.pathname.match(
      /^\/r\/([A-Za-z0-9_]+)\/comments\/([A-Za-z0-9]+)/i
    );
    const shortMatch =
      host === "redd.it"
        ? parsed.pathname.match(/^\/([A-Za-z0-9]+)/)
        : null;
    const subreddit = commentMatch?.[1] ?? null;
    const postId = commentMatch?.[2] ?? shortMatch?.[1] ?? null;

    return {
      platform: "reddit",
      shortcode: postId
        ? safeIdToken("rd", postId)
        : safeIdToken("rd", shortHash(parsed.toString())),
      canonicalUrl: parsed.toString().split("?")[0] ?? parsed.toString(),
      authorHandle: null,
      postType: null,
      savedCollection: subreddit ? `r/${subreddit}` : "Reddit",
      metadata: {
        reddit_post_id: postId,
        subreddit,
        platform_item_type: "reddit_post",
      },
    };
  }

  // 5. LinkedIn
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    const activityMatch = parsed.pathname.match(/urn:li:activity:(\d+)/i) ??
      parsed.pathname.match(/-(\d{15,22})(?:\/|$)/);
    const postId = activityMatch?.[1] ?? null;
    const canonicalUrl = parsed.toString().split("?")[0] ?? parsed.toString();

    return {
      platform: "linkedin",
      shortcode: postId
        ? safeIdToken("li", postId)
        : safeIdToken("li", shortHash(canonicalUrl)),
      canonicalUrl,
      authorHandle: null,
      postType: null,
      savedCollection: "LinkedIn",
      metadata: {
        linkedin_activity_id: postId,
        platform_item_type: parsed.pathname.includes("/pulse/")
          ? "linkedin_article"
          : "linkedin_post",
      },
    };
  }

  // 6. Generic Web / Article
  const canonicalUrl = parsed.toString();
  return {
    platform: "web",
    shortcode: safeIdToken("web", shortHash(canonicalUrl)),
    canonicalUrl,
    authorHandle: host,
    postType: null,
    savedCollection: host,
    metadata: {
      source_url_host: host,
      platform_item_type: "web_page",
    },
  };
}
