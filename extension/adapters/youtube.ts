import type { SinglePostCaptureResult } from "./types";

function extractVideoId(urlStr: string): { id: string; isShort: boolean } | null {
  try {
    const u = new URL(urlStr);
    const v = u.searchParams.get("v");
    if (v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) {
      return { id: v, isShort: false };
    }
    const shortMatch = u.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{6,20})/);
    if (shortMatch?.[1]) {
      return { id: shortMatch[1], isShort: true };
    }
    const liveMatch = u.pathname.match(/^\/live\/([A-Za-z0-9_-]{6,20})/);
    if (liveMatch?.[1]) {
      return { id: liveMatch[1], isShort: false };
    }
    return null;
  } catch {
    return null;
  }
}

export function extractCurrentYouTubePost(): SinglePostCaptureResult {
  const parsed = extractVideoId(window.location.href);
  if (!parsed) {
    return {
      supported: false,
      source_platform: "youtube",
      url: window.location.href,
      error: "Open a YouTube video or Short (/watch?v=... or /shorts/...) to save it.",
    };
  }

  const titleEl =
    document.querySelector("h1.ytd-watch-metadata yt-formatted-string") ??
    document.querySelector("h1.ytd-video-primary-info-renderer") ??
    document.querySelector('meta[property="og:title"]');

  const title = (
    titleEl instanceof HTMLMetaElement
      ? titleEl.content
      : titleEl?.textContent || document.title.replace(/\s*-\s*YouTube$/i, "")
  ).trim();

  const channelLink = document.querySelector<HTMLAnchorElement>(
    "ytd-channel-name a, #owner a[href*='/@'], #owner a[href*='/channel/']"
  );
  const channelHref = channelLink?.getAttribute("href") || "";
  const handleMatch = channelHref.match(/\/@([A-Za-z0-9_.-]+)/);
  const authorHandle =
    handleMatch?.[1] || channelLink?.textContent?.trim() || null;

  const descEl = document.querySelector(
    "#description-inline-expander yt-attributed-string, #description yt-formatted-string"
  );
  const description = descEl?.textContent?.trim() || "";

  // Read transcript lines if user already opened YouTube's transcript panel
  const transcriptSegments = Array.from(
    document.querySelectorAll("ytd-transcript-segment-renderer .segment-text")
  )
    .map((el) => el.textContent?.trim())
    .filter((t): t is string => Boolean(t));

  const transcriptText =
    transcriptSegments.length > 0
      ? `\n\nTranscript:\n${transcriptSegments.join(" ")}`
      : "";

  const caption = [title, description].filter(Boolean).join("\n\n") + transcriptText;
  const thumbUrl = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
  const canonicalUrl = parsed.isShort
    ? `https://www.youtube.com/shorts/${parsed.id}`
    : `https://www.youtube.com/watch?v=${parsed.id}`;

  return {
    supported: true,
    source_platform: "youtube",
    shortcode: `yt_${parsed.id}`,
    url: canonicalUrl,
    post_type: "reel",
    author_handle: authorHandle,
    caption: caption.slice(0, 14_000) || null,
    saved_collection: parsed.isShort ? "YouTube Shorts" : "YouTube",
    thumbnail_url: thumbUrl,
    media: [{ kind: "thumbnail", source_url: thumbUrl, position: 0 }],
    metadata: {
      youtube_video_id: parsed.id,
      platform_item_type: parsed.isShort ? "youtube_short" : "youtube_video",
      capture_mode: "extension_single_tab",
    },
  };
}
