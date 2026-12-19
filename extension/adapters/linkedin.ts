import type { DetailMediaItem, SinglePostCaptureResult } from "./types";

function simpleHash(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function extractCurrentLinkedInPost(): SinglePostCaptureResult {
  const path = window.location.pathname;
  const isPostOrArticle =
    path.includes("/posts/") ||
    path.includes("/feed/update/") ||
    path.includes("/pulse/");

  const postContainer =
    document.querySelector(".feed-shared-update-v2") ??
    document.querySelector('[data-urn*="urn:li:activity:"]') ??
    document.querySelector("article") ??
    document.querySelector("main");

  if (!postContainer) {
    return {
      supported: false,
      source_platform: "linkedin",
      url: window.location.href,
      error: "No visible LinkedIn post or article found on this tab.",
    };
  }

  const urnAttr =
    postContainer.getAttribute("data-urn") ||
    window.location.href;
  const actMatch =
    urnAttr.match(/urn:li:activity:(\d+)/i) ??
    window.location.pathname.match(/-(\d{15,22})(?:\/|$)/);

  const canonicalUrl = actMatch?.[1]
    ? `https://www.linkedin.com/feed/update/urn:li:activity:${actMatch[1]}/`
    : (window.location.href.split("?")[0] ?? window.location.href);

  const shortcode = actMatch?.[1]
    ? `li_${actMatch[1]}`
    : `li_${simpleHash(canonicalUrl)}`;

  const authorEl = postContainer.querySelector(
    '.update-components-actor__title span[aria-hidden="true"], .feed-shared-actor__name, h1'
  );
  const authorHandle = authorEl?.textContent?.trim() || null;

  const textEl = postContainer.querySelector(
    ".feed-shared-update-v2__description, .update-components-text, .reader-article-content, article"
  );
  const caption = textEl?.textContent?.trim().slice(0, 14_000) || null;

  if (!caption && !isPostOrArticle) {
    return {
      supported: false,
      source_platform: "linkedin",
      url: window.location.href,
      error: "Open a LinkedIn post or article (/posts/..., /feed/update/..., /pulse/...) to save it.",
    };
  }

  const imgs = Array.from(
    postContainer.querySelectorAll<HTMLImageElement>(
      ".update-components-image__image, .feed-shared-image__image"
    )
  );
  const media: DetailMediaItem[] = [];
  const seen = new Set<string>();
  for (const img of imgs) {
    if (!img.src || !img.src.startsWith("http") || seen.has(img.src)) continue;
    seen.add(img.src);
    media.push({ kind: "image", source_url: img.src, position: media.length });
  }

  const hasVideo = Boolean(postContainer.querySelector("video"));
  const postType = hasVideo
    ? "reel"
    : media.length > 1
    ? "carousel"
    : media.length === 1
    ? "image"
    : null;

  return {
    supported: true,
    source_platform: "linkedin",
    shortcode,
    url: canonicalUrl,
    post_type: postType,
    author_handle: authorHandle,
    caption,
    saved_collection: "LinkedIn",
    thumbnail_url: media[0]?.source_url ?? null,
    media: media.length > 0 ? media : undefined,
    metadata: {
      linkedin_activity_id: actMatch?.[1] ?? null,
      platform_item_type: path.includes("/pulse/")
        ? "linkedin_article"
        : "linkedin_post",
      capture_mode: "extension_single_tab",
    },
  };
}
