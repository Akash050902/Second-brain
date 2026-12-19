import type { SinglePostCaptureResult } from "./types";

export function extractCurrentRedditPost(): SinglePostCaptureResult {
  const match = window.location.pathname.match(
    /^\/r\/([A-Za-z0-9_]+)\/comments\/([A-Za-z0-9]+)/i
  );

  const shreddit = document.querySelector("shreddit-post");
  const postId =
    match?.[2] ??
    shreddit?.getAttribute("id")?.replace(/^t3_/i, "") ??
    null;

  if (!postId) {
    return {
      supported: false,
      source_platform: "reddit",
      url: window.location.href,
      error: "Open a Reddit post (/r/.../comments/<id>/...) to save it.",
    };
  }

  const subreddit =
    match?.[1] ??
    shreddit?.getAttribute("subreddit-prefixed-name")?.replace(/^r\//i, "") ??
    null;

  const title =
    shreddit?.getAttribute("post-title")?.trim() ??
    document.querySelector("h1")?.textContent?.trim() ??
    document.title.replace(/\s*:\s*r\/.+$/i, "").trim();

  const bodyEl =
    document.querySelector('[slot="text-body"]') ??
    document.querySelector('[data-click-id="text"]');
  const bodyText = bodyEl?.textContent?.trim() || "";

  const authorRaw =
    shreddit?.getAttribute("author") ??
    document
      .querySelector<HTMLAnchorElement>('a[href*="/user/"]')
      ?.textContent?.replace(/^u\//i, "")
      .trim() ??
    null;

  const timeEl = document.querySelector<HTMLElement>(
    "shreddit-post faceplate-timeago, time[datetime]"
  );
  const postedAt =
    shreddit?.getAttribute("created-timestamp") ??
    timeEl?.getAttribute("datetime") ??
    null;

  const mediaImg = document.querySelector<HTMLImageElement>(
    'shreddit-post img[src*="i.redd.it"], shreddit-post img[src*="preview.redd.it"]'
  );
  const imgUrl = mediaImg?.src || null;

  const caption = [title, bodyText].filter(Boolean).join("\n\n").slice(0, 14_000) || null;
  const canonicalUrl = window.location.href.split("?")[0] ?? window.location.href;

  return {
    supported: true,
    source_platform: "reddit",
    shortcode: `rd_${postId}`,
    url: canonicalUrl,
    post_type: imgUrl ? "image" : null,
    author_handle: authorRaw,
    caption,
    posted_at: postedAt,
    saved_collection: subreddit ? `r/${subreddit}` : "Reddit",
    thumbnail_url: imgUrl,
    media: imgUrl
      ? [{ kind: "image", source_url: imgUrl, position: 0 }]
      : undefined,
    metadata: {
      reddit_post_id: postId,
      subreddit,
      platform_item_type: "reddit_post",
      capture_mode: "extension_single_tab",
    },
  };
}
