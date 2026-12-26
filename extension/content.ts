import {
  instagramAdapter,
  resolveMyInstagramSavedUrl,
} from "./adapters/instagram";
import { extractCurrentLinkedInPost } from "./adapters/linkedin";
import { extractCurrentRedditPost } from "./adapters/reddit";
import type { Pass1StepResult, SinglePostCaptureResult } from "./adapters/types";
import { extractCurrentXPost } from "./adapters/x";
import { extractCurrentYouTubePost } from "./adapters/youtube";

type ContentRequest =
  | { type: "GET_PAGE_CONTEXT" }
  | { type: "RESOLVE_SAVED_URL" }
  | { type: "PASS1_EXTRACT_AND_SCROLL"; scroll: boolean }
  | { type: "PASS2_FETCH_DETAIL"; url: string; shortcode: string }
  | { type: "CAPTURE_CURRENT_POST" };

function detectHostPlatform(): string {
  const host = window.location.hostname.replace(/^www\./, "").toLowerCase();
  if (host === "instagram.com" || host === "m.instagram.com") return "instagram";
  if (
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtu.be"
  ) {
    return "youtube";
  }
  if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") {
    return "x";
  }
  if (host === "reddit.com" || host === "old.reddit.com") return "reddit";
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    return "linkedin";
  }
  return "web";
}

async function captureCurrentTabPost(): Promise<SinglePostCaptureResult> {
  const platform = detectHostPlatform();
  if (platform === "youtube") return extractCurrentYouTubePost();
  if (platform === "x") return extractCurrentXPost();
  if (platform === "reddit") return extractCurrentRedditPost();
  if (platform === "linkedin") return extractCurrentLinkedInPost();

  if (platform === "instagram") {
    const match = window.location.pathname.match(
      /^\/(?:[^/]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/
    );
    if (!match?.[2]) {
      return {
        supported: false,
        source_platform: "instagram",
        url: window.location.href,
        error: "Open an Instagram post or reel, or use Sync Saved Posts on /saved/.",
      };
    }
    const shortcode = match[2];
    const detail = await instagramAdapter.fetchPostDetail(
      window.location.href,
      shortcode
    );
    return {
      supported: detail.accessible,
      source_platform: "instagram",
      shortcode,
      url: detail.url,
      post_type: detail.post_type ?? null,
      author_handle: detail.author_handle ?? null,
      caption: detail.caption ?? null,
      posted_at: detail.posted_at ?? null,
      saved_collection: detail.saved_collection ?? null,
      thumbnail_url: detail.media?.[0]?.source_url ?? null,
      media: detail.media,
      metadata: detail.metadata,
      error: detail.accessible ? null : detail.error ?? "Post inaccessible",
    };
  }

  return {
    supported: false,
    source_platform: "web",
    url: window.location.href,
    error: "Open YouTube, X, Reddit, LinkedIn, or Instagram to save a post.",
  };
}

chrome.runtime.onMessage.addListener(
  (
    message: ContentRequest,
    _sender,
    sendResponse: (response: unknown) => void
  ) => {
    if (message.type === "GET_PAGE_CONTEXT") {
      sendResponse(instagramAdapter.getPageContext());
      return false;
    }

    if (message.type === "RESOLVE_SAVED_URL") {
      void resolveMyInstagramSavedUrl()
        .then((savedUrl) => sendResponse({ savedUrl }))
        .catch(() => sendResponse({ savedUrl: null }));
      return true;
    }

    if (message.type === "CAPTURE_CURRENT_POST") {
      void captureCurrentTabPost()
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            supported: false,
            source_platform: detectHostPlatform(),
            url: window.location.href,
            error:
              err instanceof Error ? err.message : "Failed to capture post.",
          })
        );
      return true;
    }

    if (message.type === "PASS1_EXTRACT_AND_SCROLL") {
      const context = instagramAdapter.getPageContext();
      if (
        !context.supportedHost ||
        !context.isLoggedIn ||
        context.isBlockedOrRateLimited ||
        !context.isOnSavedPage
      ) {
        const result: Pass1StepResult = {
          context,
          posts: [],
          isLoading: false,
          scrollHeight: document.documentElement.scrollHeight,
          atBottom: false,
        };
        sendResponse(result);
        return false;
      }

      const posts = instagramAdapter.extractVisibleGridPosts();
      const isLoading = instagramAdapter.isGridLoading();
      const scrollInfo = message.scroll
        ? instagramAdapter.scrollForMore()
        : {
            previousHeight: document.documentElement.scrollHeight,
            atBottom: false,
          };

      const result: Pass1StepResult = {
        context,
        posts,
        isLoading,
        scrollHeight: scrollInfo.previousHeight,
        atBottom: scrollInfo.atBottom,
      };
      sendResponse(result);
      return false;
    }

    if (message.type === "PASS2_FETCH_DETAIL") {
      void instagramAdapter
        .fetchPostDetail(message.url, message.shortcode)
        .then((detail) => sendResponse(detail))
        .catch((err) =>
          sendResponse({
            shortcode: message.shortcode,
            url: message.url,
            accessible: false,
            error: err instanceof Error ? err.message : "Detail fetch error",
          })
        );
      return true;
    }

    return false;
  }
);
