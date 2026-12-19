import type { DetailMediaItem, SinglePostCaptureResult } from "./types";

export function extractCurrentXPost(): SinglePostCaptureResult {
  const urlMatch = window.location.pathname.match(
    /^\/([A-Za-z0-9_]+)\/status\/(\d+)/
  );
  const tweetId = urlMatch?.[2] ?? null;
  const urlHandle =
    urlMatch?.[1] && urlMatch[1].toLowerCase() !== "i" ? urlMatch[1] : null;

  const article =
    document.querySelector('article[data-testid="tweet"]') ??
    document.querySelector("article");

  if (!tweetId && !article) {
    return {
      supported: false,
      source_platform: "x",
      url: window.location.href,
      error: "Open an X/Twitter post (/status/<id>) to save it.",
    };
  }

  let resolvedTweetId = tweetId;
  let resolvedHandle = urlHandle;
  let canonicalUrl = window.location.href.split("?")[0] ?? window.location.href;

  if (!resolvedTweetId && article) {
    const statusLink = article.querySelector<HTMLAnchorElement>(
      'a[href*="/status/"]'
    );
    const href = statusLink?.getAttribute("href") || "";
    const m = href.match(/\/([A-Za-z0-9_]+)\/status\/(\d+)/);
    if (m?.[2]) {
      resolvedTweetId = m[2];
      resolvedHandle = m[1] !== "i" ? m[1] : null;
      canonicalUrl = `https://x.com/${m[1]}/status/${m[2]}`;
    }
  }

  if (!resolvedTweetId) {
    return {
      supported: false,
      source_platform: "x",
      url: window.location.href,
      error: "Could not detect an X status ID on this page.",
    };
  }

  if (!resolvedHandle && article) {
    const userAnchor = article.querySelector<HTMLAnchorElement>(
      '[data-testid="User-Name"] a[href^="/"]'
    );
    const h = userAnchor?.getAttribute("href")?.replace(/^\/+/, "").split("/")[0];
    if (h) resolvedHandle = h;
  }

  const textEl = article?.querySelector('[data-testid="tweetText"]');
  const caption = textEl?.textContent?.trim() || null;

  const timeEl = article?.querySelector<HTMLTimeElement>("time[datetime]");
  const postedAt = timeEl?.getAttribute("datetime") || null;

  const imgEls = article
    ? Array.from(
        article.querySelectorAll<HTMLImageElement>(
          '[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media"]'
        )
      )
    : [];

  const seenUrls = new Set<string>();
  const media: DetailMediaItem[] = [];
  for (const img of imgEls) {
    const src = img.src;
    if (!src || seenUrls.has(src)) continue;
    seenUrls.add(src);
    media.push({ kind: "image", source_url: src, position: media.length });
  }

  const hasVideo = Boolean(
    article?.querySelector('[data-testid="videoPlayer"], video')
  );
  const postType = hasVideo
    ? "reel"
    : media.length > 1
    ? "carousel"
    : media.length === 1
    ? "image"
    : null;

  return {
    supported: true,
    source_platform: "x",
    shortcode: `x_${resolvedTweetId}`,
    url: canonicalUrl,
    post_type: postType,
    author_handle: resolvedHandle,
    caption,
    posted_at: postedAt,
    saved_collection: "X Bookmarks",
    thumbnail_url: media[0]?.source_url ?? null,
    media: media.length > 0 ? media : undefined,
    metadata: {
      tweet_id: resolvedTweetId,
      platform_item_type: "tweet",
      capture_mode: "extension_single_tab",
    },
  };
}
