import type {
  AdapterPageContext,
  DetailedPostPayload,
  DetailMediaItem,
  DiscoveredGridPost,
  PlatformAdapter,
  PostType,
} from "./types";

const INSTAGRAM_ORIGIN = "https://www.instagram.com";
const POST_LINK_SELECTOR =
  'main a[href*="/p/"], main a[href*="/reel/"], main a[href*="/reels/"], main a[href*="/tv/"], article a[href*="/p/"], article a[href*="/reel/"], a[href*="/p/"], a[href*="/reel/"]';

function extractShortcodeAndKind(href: string): {
  shortcode: string;
  pathKind: "p" | "reel" | "tv";
} | null {
  try {
    const url = new URL(href, INSTAGRAM_ORIGIN);
    const match = url.pathname.match(
      /^\/(?:[^/]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/
    );
    if (!match) return null;
    const rawKind = match[1];
    const shortcode = match[2];
    if (!shortcode) return null;
    const pathKind =
      rawKind === "reel" || rawKind === "reels"
        ? "reel"
        : rawKind === "tv"
        ? "tv"
        : "p";
    return { shortcode, pathKind };
  } catch {
    return null;
  }
}

function detectPostType(
  anchor: HTMLAnchorElement,
  pathKind: "p" | "reel" | "tv"
): PostType {
  if (pathKind === "reel" || pathKind === "tv") {
    return "reel";
  }

  const svgs = Array.from(anchor.querySelectorAll("svg"));
  for (const svg of svgs) {
    const label = (
      svg.getAttribute("aria-label") ||
      svg.querySelector("title")?.textContent ||
      ""
    ).toLowerCase();

    if (
      label.includes("reel") ||
      label.includes("video") ||
      label.includes("clip")
    ) {
      return "reel";
    }
    if (label.includes("carousel") || label.includes("sidecar")) {
      return "carousel";
    }
  }

  const labelledChild = anchor.querySelector("[aria-label]");
  const childLabel = (
    labelledChild?.getAttribute("aria-label") || ""
  ).toLowerCase();
  if (childLabel.includes("reel") || childLabel.includes("video")) {
    return "reel";
  }
  if (childLabel.includes("carousel")) {
    return "carousel";
  }

  return "image";
}

function extractThumbnailUrl(anchor: HTMLAnchorElement): string | null {
  const images = Array.from(anchor.querySelectorAll("img"));
  for (const img of images) {
    const src = img.currentSrc || img.getAttribute("src") || "";
    if (!src) continue;
    if (src.startsWith("http://") || src.startsWith("https://")) {
      return src;
    }
  }
  return null;
}

function detectCollectionName(): string | null {
  const pathname = window.location.pathname;
  const parts = pathname.split("/").filter(Boolean);
  const savedIdx = parts.indexOf("saved");
  if (savedIdx === -1) return null;

  const slug = parts[savedIdx + 1];
  if (!slug || slug === "all-posts" || slug === "audio") {
    return null;
  }

  const ignoredLabels = new Set([
    "saved",
    "all posts",
    "collections",
    "audio",
    "instagram",
    "edit collection",
  ]);

  const headingCandidates = Array.from(
    document.querySelectorAll(
      'main h1, main h2, main [role="heading"], header h1, header h2, header [role="heading"], section h1, section h2'
    )
  );
  for (const el of headingCandidates) {
    const text = el.textContent?.trim();
    if (
      text &&
      text.length > 0 &&
      text.length <= 120 &&
      !ignoredLabels.has(text.toLowerCase())
    ) {
      return text;
    }
  }

  // Try document.title (e.g. "Recipes • Instagram" or "Recipes | Instagram")
  const titlePart = document.title.split(/[•|]/)[0]?.trim();
  if (
    titlePart &&
    titlePart.length > 0 &&
    titlePart.length <= 120 &&
    !ignoredLabels.has(titlePart.toLowerCase()) &&
    !titlePart.startsWith("@")
  ) {
    return titlePart;
  }

  // Try cached collection ID lookup if URL contains a numeric collection ID
  const possibleId = parts[savedIdx + 2] ?? slug;
  if (possibleId && cachedCollectionsIndex?.idToName.has(possibleId)) {
    return cachedCollectionsIndex.idToName.get(possibleId) ?? null;
  }

  const decodedSlug = decodeURIComponent(slug).replace(/[-_]+/g, " ").trim();
  if (decodedSlug && !/^\d+$/.test(decodedSlug)) {
    return decodedSlug;
  }

  return null;
}

function checkLoginAndChallengeState(): {
  isLoggedIn: boolean;
  isBlockedOrRateLimited: boolean;
  blockReason: string | null;
} {
  const pathname = window.location.pathname.toLowerCase();
  if (
    pathname.startsWith("/accounts/login") ||
    pathname.startsWith("/accounts/onetap")
  ) {
    return {
      isLoggedIn: false,
      isBlockedOrRateLimited: false,
      blockReason: "Please log in to Instagram in this browser first.",
    };
  }

  if (pathname.startsWith("/challenge")) {
    return {
      isLoggedIn: true,
      isBlockedOrRateLimited: true,
      blockReason:
        "Instagram security challenge detected. Resolve it manually in the browser before syncing.",
    };
  }

  const bodyText = (document.body?.innerText || "").slice(0, 2000).toLowerCase();
  if (
    bodyText.includes("try again later") ||
    bodyText.includes("please wait a few minutes before you try again")
  ) {
    return {
      isLoggedIn: true,
      isBlockedOrRateLimited: true,
      blockReason:
        "Instagram rate-limit message detected. Sync stopped automatically to protect your account.",
    };
  }

  const hasLoginForm = Boolean(
    document.querySelector('form input[name="username"], form input[name="password"]')
  );
  if (hasLoginForm) {
    return {
      isLoggedIn: false,
      isBlockedOrRateLimited: false,
      blockReason: "Instagram login prompt detected. Sign in manually first.",
    };
  }

  return {
    isLoggedIn: true,
    isBlockedOrRateLimited: false,
    blockReason: null,
  };
}

// =============================================================================
// Pass 2 — Defensive Post Detail Extraction (Isolated in Instagram Adapter)
// =============================================================================

type JsonRecord = Record<string, unknown>;

function shortcodeToMediaId(shortcode: string): string | null {
  if (!shortcode || shortcode.length > 12) return null;
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let id = BigInt(0);
  const base = BigInt(64);
  for (const ch of shortcode) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) return null;
    id = id * base + BigInt(idx);
  }
  return id > BigInt(0) ? id.toString() : null;
}

function isRecord(val: unknown): val is JsonRecord {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function pickBestCandidateUrl(candidates: unknown): string | null {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  let bestUrl: string | null = null;
  let bestScore = -1;

  for (const item of candidates) {
    if (!isRecord(item) || typeof item.url !== "string") continue;
    const width = typeof item.width === "number" ? item.width : 0;
    const height = typeof item.height === "number" ? item.height : 0;
    const score = width * height || width || 1;
    if (score > bestScore && item.url.startsWith("http")) {
      bestScore = score;
      bestUrl = item.url;
    }
  }
  return bestUrl;
}

function scoreMediaNode(node: JsonRecord): number {
  let score = 0;
  if ("image_versions2" in node || "display_url" in node) score += 2;
  if ("video_versions" in node || "video_url" in node) score += 2;
  if ("carousel_media" in node || "edge_sidecar_to_children" in node) score += 3;
  if ("caption" in node || "edge_media_to_caption" in node) score += 4;
  if (
    (isRecord(node.user) && typeof node.user.username === "string") ||
    (isRecord(node.owner) && typeof node.owner.username === "string")
  ) {
    score += 4;
  }
  return score;
}

function collectMediaNodesInJson(
  node: unknown,
  shortcode: string,
  out: JsonRecord[],
  depth = 0
): void {
  if (depth > 45 || node == null) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectMediaNodesInJson(item, shortcode, out, depth + 1);
    }
    return;
  }
  if (!isRecord(node)) return;

  const nodeCode =
    typeof node.code === "string"
      ? node.code
      : typeof node.shortcode === "string"
      ? node.shortcode
      : null;

  if (nodeCode === shortcode && scoreMediaNode(node) > 0) {
    out.push(node);
  }

  for (const value of Object.values(node)) {
    if (typeof value === "object" && value !== null) {
      collectMediaNodesInJson(value, shortcode, out, depth + 1);
    }
  }
}

function findMediaNodeInJson(
  node: unknown,
  shortcode: string
): JsonRecord | null {
  const candidates: JsonRecord[] = [];
  collectMediaNodesInJson(node, shortcode, candidates, 0);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => scoreMediaNode(b) - scoreMediaNode(a));
  return candidates[0] ?? null;
}

function extractFromEmbeddedJsonNode(
  mediaNode: JsonRecord,
  fallbackUrl: string
): Partial<DetailedPostPayload> {
  // Author handle
  let authorHandle: string | null = null;
  if (isRecord(mediaNode.user) && typeof mediaNode.user.username === "string") {
    authorHandle = mediaNode.user.username;
  } else if (
    isRecord(mediaNode.owner) &&
    typeof mediaNode.owner.username === "string"
  ) {
    authorHandle = mediaNode.owner.username;
  } else if (
    isRecord(mediaNode.caption) &&
    isRecord(mediaNode.caption.user) &&
    typeof mediaNode.caption.user.username === "string"
  ) {
    authorHandle = mediaNode.caption.user.username;
  }

  // Caption
  let caption: string | null = null;
  if (isRecord(mediaNode.caption) && typeof mediaNode.caption.text === "string") {
    caption = mediaNode.caption.text;
  } else if (typeof mediaNode.caption === "string") {
    caption = mediaNode.caption;
  } else if (
    isRecord(mediaNode.edge_media_to_caption) &&
    Array.isArray(mediaNode.edge_media_to_caption.edges)
  ) {
    const firstEdge = mediaNode.edge_media_to_caption.edges[0];
    if (
      isRecord(firstEdge) &&
      isRecord(firstEdge.node) &&
      typeof firstEdge.node.text === "string"
    ) {
      caption = firstEdge.node.text;
    }
  }

  // Posted timestamp
  let postedAt: string | null = null;
  const rawTs =
    typeof mediaNode.taken_at === "number"
      ? mediaNode.taken_at
      : typeof mediaNode.taken_at_timestamp === "number"
      ? mediaNode.taken_at_timestamp
      : null;
  if (rawTs && rawTs > 0) {
    postedAt = new Date(rawTs * 1000).toISOString();
  }

  const media: DetailMediaItem[] = [];
  let postType: PostType = fallbackUrl.includes("/reel/") ? "reel" : "image";

  // Carousel (v1 REST-like `carousel_media`)
  if (Array.isArray(mediaNode.carousel_media) && mediaNode.carousel_media.length > 0) {
    postType = "carousel";
    mediaNode.carousel_media.forEach((slide, idx) => {
      if (!isRecord(slide)) return;
      const videoUrl = pickBestCandidateUrl(slide.video_versions);
      const imageUrl =
        isRecord(slide.image_versions2) &&
        pickBestCandidateUrl(slide.image_versions2.candidates);

      if (videoUrl) {
        media.push({ kind: "video", source_url: videoUrl, position: idx });
        if (imageUrl) {
          media.push({ kind: "thumbnail", source_url: imageUrl, position: idx });
        }
      } else if (imageUrl) {
        media.push({ kind: "image", source_url: imageUrl, position: idx });
      }
    });
  } else if (
    // Carousel (GraphQL-like `edge_sidecar_to_children`)
    isRecord(mediaNode.edge_sidecar_to_children) &&
    Array.isArray(mediaNode.edge_sidecar_to_children.edges) &&
    mediaNode.edge_sidecar_to_children.edges.length > 0
  ) {
    postType = "carousel";
    mediaNode.edge_sidecar_to_children.edges.forEach((edge, idx) => {
      if (!isRecord(edge) || !isRecord(edge.node)) return;
      const child = edge.node;
      const videoUrl =
        typeof child.video_url === "string"
          ? child.video_url
          : pickBestCandidateUrl(child.video_versions);
      const imageUrl =
        typeof child.display_url === "string"
          ? child.display_url
          : isRecord(child.image_versions2)
          ? pickBestCandidateUrl(child.image_versions2.candidates)
          : null;

      if (videoUrl) {
        media.push({ kind: "video", source_url: videoUrl, position: idx });
        if (imageUrl) {
          media.push({ kind: "thumbnail", source_url: imageUrl, position: idx });
        }
      } else if (imageUrl) {
        media.push({ kind: "image", source_url: imageUrl, position: idx });
      }
    });
  } else {
    // Single reel/video or single image
    const videoUrl =
      typeof mediaNode.video_url === "string"
        ? mediaNode.video_url
        : pickBestCandidateUrl(mediaNode.video_versions);

    const imageUrl =
      typeof mediaNode.display_url === "string"
        ? mediaNode.display_url
        : isRecord(mediaNode.image_versions2)
        ? pickBestCandidateUrl(mediaNode.image_versions2.candidates)
        : null;

    if (videoUrl || mediaNode.is_video === true || mediaNode.media_type === 2) {
      postType = "reel";
      if (videoUrl) {
        media.push({ kind: "video", source_url: videoUrl, position: 0 });
      }
      if (imageUrl) {
        media.push({ kind: "thumbnail", source_url: imageUrl, position: 0 });
      }
    } else if (imageUrl) {
      postType = "image";
      media.push({ kind: "image", source_url: imageUrl, position: 0 });
    }
  }

  return {
    post_type: postType,
    author_handle: authorHandle,
    caption,
    posted_at: postedAt,
    media,
  };
}

function getInstagramWebHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "x-ig-app-id": "936619743392459",
    "x-requested-with": "XMLHttpRequest",
  };
  try {
    const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    if (match?.[1]) {
      headers["x-csrftoken"] = decodeURIComponent(match[1]);
    }
  } catch {
    // ignore cookie read issues
  }
  return headers;
}

interface CollectionsIndex {
  fetchedAt: number;
  idToName: Map<string, string>;
  shortcodeToNames: Map<string, string[]>;
  feedsLoaded: boolean;
}

const COLLECTIONS_CACHE_TTL_MS = 5 * 60 * 1000;
let cachedCollectionsIndex: CollectionsIndex | null = null;
let collectionsListPromise: Promise<CollectionsIndex> | null = null;
let collectionsFeedsPromise: Promise<void> | null = null;

async function getCollectionsIndex(): Promise<CollectionsIndex> {
  const now = Date.now();
  if (
    cachedCollectionsIndex &&
    now - cachedCollectionsIndex.fetchedAt < COLLECTIONS_CACHE_TTL_MS
  ) {
    return cachedCollectionsIndex;
  }

  if (collectionsListPromise) {
    return collectionsListPromise;
  }

  collectionsListPromise = (async () => {
    const idToName = new Map<string, string>();
    const shortcodeToNames = new Map<string, string[]>();

    const urls = [
      `${INSTAGRAM_ORIGIN}/api/v1/collections/list/?collection_types=${encodeURIComponent(
        JSON.stringify(["ALL_MEDIA_AUTO_COLLECTION", "MEDIA", "AUDIO_AUTO_COLLECTION"])
      )}`,
      `${INSTAGRAM_ORIGIN}/api/v1/collections/list/`,
    ];

    for (const url of urls) {
      try {
        const res = await fetch(url, {
          method: "GET",
          credentials: "include",
          headers: getInstagramWebHeaders(),
        });
        if (!res.ok) continue;
        const json = (await res.json().catch(() => null)) as {
          items?: Array<Record<string, unknown>>;
        } | null;
        if (!Array.isArray(json?.items)) continue;

        for (const item of json.items) {
          const cid =
            typeof item.collection_id === "string" || typeof item.collection_id === "number"
              ? String(item.collection_id)
              : null;
          const cname =
            typeof item.collection_name === "string" ? item.collection_name.trim() : "";
          const ctype =
            typeof item.collection_type === "string" ? item.collection_type : "";

          if (!cid || !cname) continue;
          if (
            ctype === "ALL_MEDIA_AUTO_COLLECTION" ||
            ctype === "AUDIO_AUTO_COLLECTION" ||
            cname.toLowerCase() === "all posts"
          ) {
            continue;
          }
          idToName.set(cid, cname);
        }

        if (idToName.size > 0 || json.items.length > 0) {
          break;
        }
      } catch {
        // try next URL
      }
    }

    const index: CollectionsIndex = {
      fetchedAt: Date.now(),
      idToName,
      shortcodeToNames,
      feedsLoaded: idToName.size === 0,
    };
    cachedCollectionsIndex = index;
    return index;
  })().finally(() => {
    collectionsListPromise = null;
  });

  return collectionsListPromise;
}

async function ensureCollectionFeedsLoaded(index: CollectionsIndex): Promise<void> {
  if (index.feedsLoaded || index.idToName.size === 0) return;
  if (collectionsFeedsPromise) {
    await collectionsFeedsPromise;
    return;
  }

  collectionsFeedsPromise = (async () => {
    const entries = Array.from(index.idToName.entries());
    const concurrency = 3;

    for (let i = 0; i < entries.length; i += concurrency) {
      const slice = entries.slice(i, i + concurrency);
      await Promise.all(
        slice.map(async ([collectionId, collectionName]) => {
          let maxId: string | null = null;
          for (let page = 0; page < 10; page += 1) {
            const qs = maxId ? `?max_id=${encodeURIComponent(maxId)}` : "";
            try {
              const res = await fetch(
                `${INSTAGRAM_ORIGIN}/api/v1/feed/collection/${encodeURIComponent(collectionId)}/posts/${qs}`,
                {
                  method: "GET",
                  credentials: "include",
                  headers: getInstagramWebHeaders(),
                }
              );
              if (!res.ok) break;
              const json = (await res.json().catch(() => null)) as {
                items?: Array<Record<string, unknown>>;
                more_available?: boolean;
                next_max_id?: string | number;
              } | null;

              const items = Array.isArray(json?.items) ? json.items : [];
              for (const entry of items) {
                const mediaObj = isRecord(entry.media) ? entry.media : entry;
                const code =
                  typeof mediaObj.code === "string"
                    ? mediaObj.code
                    : typeof mediaObj.shortcode === "string"
                    ? mediaObj.shortcode
                    : null;
                if (!code) continue;
                const existing = index.shortcodeToNames.get(code) ?? [];
                if (!existing.includes(collectionName)) {
                  existing.push(collectionName);
                  index.shortcodeToNames.set(code, existing);
                }
              }

              if (!json?.more_available || !json?.next_max_id) break;
              maxId = String(json.next_max_id);
            } catch {
              break;
            }
          }
        })
      );
    }

    index.feedsLoaded = true;
  })().finally(() => {
    collectionsFeedsPromise = null;
  });

  await collectionsFeedsPromise;
}

function extractRawCollectionIds(mediaNode: JsonRecord): string[] {
  const raw = mediaNode.saved_collection_ids ?? mediaNode.collection_ids;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((v) => (typeof v === "string" || typeof v === "number" ? String(v) : ""))
    .filter(Boolean);
}

async function resolveSavedCollectionName(
  shortcode: string,
  rawIds: string[]
): Promise<string | null> {
  const domCollection = detectCollectionName();
  const index = await getCollectionsIndex();

  if (rawIds.length > 0 && index.idToName.size > 0) {
    const names = rawIds
      .map((id) => index.idToName.get(id))
      .filter((name): name is string => Boolean(name));
    if (names.length > 0) {
      return Array.from(new Set(names)).join(", ");
    }
  }

  // If media_info_api didn't include saved_collection_ids, look up membership across user collections once
  if (!index.feedsLoaded && index.idToName.size > 0) {
    await ensureCollectionFeedsLoaded(index);
  }

  const fromFeed = index.shortcodeToNames.get(shortcode);
  if (fromFeed && fromFeed.length > 0) {
    return fromFeed.join(", ");
  }

  return domCollection;
}

function parseMetaFallback(
  doc: Document,
  postUrl: string
): Partial<DetailedPostPayload> {
  const getMeta = (prop: string) =>
    doc
      .querySelector(`meta[property="${prop}"], meta[name="${prop}"]`)
      ?.getAttribute("content")
      ?.trim() || null;

  const ogTitle = getMeta("og:title") ?? getMeta("twitter:title") ?? (doc.title?.trim() || null);
  const ogDesc = getMeta("og:description") ?? getMeta("description");
  const ogImage = getMeta("og:image");
  const ogVideo = getMeta("og:video") ?? getMeta("og:video:secure_url");

  let authorHandle: string | null = null;
  let caption: string | null = null;

  // Common Instagram og:title formats:
  // 1) "username on Instagram: \"caption...\"" or "Display Name on Instagram: \"caption...\""
  // 2) "Display Name (@username) • Instagram reel/photo"
  if (ogTitle) {
    const titleMatch = ogTitle.match(/^(.+?)\s+on Instagram(?::\s*"([\s\S]*)")?$/);
    if (titleMatch) {
      const who = titleMatch[1]?.trim() ?? "";
      const handleInParens = who.match(/\(@([A-Za-z0-9._]+)\)/);
      if (handleInParens?.[1]) {
        authorHandle = handleInParens[1];
      } else if (/^@?[A-Za-z0-9._]+$/.test(who)) {
        authorHandle = who.replace(/^@+/, "");
      }
      if (titleMatch[2]) {
        caption = titleMatch[2];
      }
    } else {
      const parenMatch = ogTitle.match(/\(@([A-Za-z0-9._]+)\)\s*[•·-]\s*Instagram/i);
      if (parenMatch?.[1]) {
        authorHandle = parenMatch[1];
      }
    }
  }

  // Common og:description format: "123 likes, 4 comments - username on Month DD, YYYY: \"caption\""
  if (ogDesc) {
    const descMatch = ogDesc.match(
      /-\s*([A-Za-z0-9._]+)\s+on\s+[^:]+:\s*"([\s\S]*)"\.?$/
    );
    if (descMatch) {
      authorHandle = authorHandle ?? (descMatch[1] || null);
      caption = descMatch[2] ?? caption;
    } else if (!caption && !/^instagram$/i.test(ogDesc)) {
      caption = ogDesc;
    }
  }

  const media: DetailMediaItem[] = [];
  if (ogVideo && ogVideo.startsWith("http")) {
    media.push({ kind: "video", source_url: ogVideo, position: 0 });
    if (ogImage && ogImage.startsWith("http")) {
      media.push({ kind: "thumbnail", source_url: ogImage, position: 0 });
    }
  } else if (ogImage && ogImage.startsWith("http")) {
    media.push({ kind: "image", source_url: ogImage, position: 0 });
  }

  const postType: PostType = ogVideo || postUrl.includes("/reel/") ? "reel" : "image";

  return {
    post_type: postType,
    author_handle: authorHandle,
    caption,
    media,
  };
}

const RESERVED_IG_ROUTES = new Set([
  "explore",
  "reels",
  "direct",
  "saved",
  "accounts",
  "stories",
  "p",
  "reel",
  "tv",
  "create",
  "notifications",
  "about",
  "legal",
  "privacy",
  "terms",
  "nametag",
  "session",
  "challenge",
]);

function extractProfileUsernameFromHref(href: string): string | null {
  const m = href.match(/^\/([A-Za-z0-9._]+)\/?(?:\?.*)?$/);
  if (!m?.[1]) return null;
  if (RESERVED_IG_ROUTES.has(m[1].toLowerCase())) return null;
  return m[1];
}

export function findProfileUsernameOnDom(): string | null {
  const navLinks = Array.from(
    document.querySelectorAll<HTMLAnchorElement>(
      'nav a[href^="/"], [role="navigation"] a[href^="/"], a[href^="/"]'
    )
  );

  for (const a of navLinks) {
    const href = a.getAttribute("href") || "";
    const username = extractProfileUsernameFromHref(href);
    if (!username) continue;

    const inNav = Boolean(a.closest('nav, [role="navigation"]'));
    const text = (a.textContent || "").trim().toLowerCase();
    const aria = (a.getAttribute("aria-label") || "").trim().toLowerCase();
    const hasProfileImg = Boolean(
      a.querySelector('img[alt*="profile" i], img[draggable="false"]')
    );
    const hasProfileLabel = Boolean(a.querySelector('[aria-label*="profile" i]'));

    if (
      inNav ||
      text === "profile" ||
      aria === "profile" ||
      hasProfileImg ||
      hasProfileLabel
    ) {
      return username;
    }
  }

  return null;
}

export async function resolveMyInstagramSavedUrl(): Promise<string | null> {
  const origin = window.location.origin || INSTAGRAM_ORIGIN;
  const pathname = window.location.pathname || "/";
  if (
    /^\/[^/]+\/saved(?:\/|$)/i.test(pathname) &&
    !/^\/saved(?:\/|$)/i.test(pathname)
  ) {
    return window.location.href;
  }

  const savedTabLink = Array.from(
    document.querySelectorAll<HTMLAnchorElement>('a[href*="/saved"]')
  ).find((a) => {
    const h = a.getAttribute("href") || "";
    return /^\/[^/]+\/saved(\/.*)?$/i.test(h) && !/^\/saved/i.test(h);
  });
  if (savedTabLink) {
    const href = savedTabLink.getAttribute("href")!;
    return new URL(href, origin).toString();
  }

  const domUsername = findProfileUsernameOnDom();
  if (domUsername) {
    return `${origin}/${encodeURIComponent(domUsername)}/saved/`;
  }

  const headers: Record<string, string> = {
    "x-ig-app-id": "936619743392459",
    "x-requested-with": "XMLHttpRequest",
  };
  const csrfMatch = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  if (csrfMatch?.[1]) {
    headers["x-csrftoken"] = decodeURIComponent(csrfMatch[1]);
  }

  let username: string | null = null;
  const uidMatch = document.cookie.match(/(?:^|;\s*)ds_user_id=([^;]+)/);
  const uid = uidMatch?.[1] ? decodeURIComponent(uidMatch[1]) : "";
  if (uid) {
    try {
      const r = await fetch(
        `${origin}/api/v1/users/${encodeURIComponent(uid)}/info/`,
        { credentials: "include", headers }
      );
      if (r.ok) {
        const j = (await r.json()) as { user?: { username?: string } };
        if (j?.user?.username) username = String(j.user.username);
      }
    } catch {
      // ignore and try next fallback
    }
  }

  if (!username) {
    try {
      const r = await fetch(`${origin}/api/v1/accounts/current_user/?edit=true`, {
        credentials: "include",
        headers,
      });
      if (r.ok) {
        const j = (await r.json()) as {
          form_data?: { username?: string };
          user?: { username?: string };
        };
        username = j?.form_data?.username ?? j?.user?.username ?? null;
      }
    } catch {
      // ignore
    }
  }

  if (!username) {
    try {
      const vm = document.body.innerHTML.match(
        /"viewer"\s*:\s*\{[^}]*"username"\s*:\s*"([A-Za-z0-9._]+)"/
      );
      if (vm?.[1] && vm[1].toLowerCase() !== "saved") {
        username = vm[1];
      }
    } catch {
      // ignore
    }
  }

  if (username && username.toLowerCase() !== "saved") {
    return `${origin}/${encodeURIComponent(username)}/saved/`;
  }

  return null;
}

export const instagramAdapter: PlatformAdapter = {
  platform: "instagram",

  getPageContext(): AdapterPageContext {
    const currentUrl = window.location.href;
    const hostname = window.location.hostname.toLowerCase();
    const supportedHost =
      hostname === "www.instagram.com" || hostname === "instagram.com";

    if (!supportedHost) {
      return {
        supportedHost: false,
        isOnSavedPage: false,
        isLoggedIn: false,
        isBlockedOrRateLimited: false,
        blockReason: "Active tab is not instagram.com.",
        collectionName: null,
        savedPageUrl: `${INSTAGRAM_ORIGIN}/saved/`,
        currentUrl,
      };
    }

    const authCheck = checkLoginAndChallengeState();
    const pathname = window.location.pathname.toLowerCase();
    const isOnSavedPage =
      /^\/[^/]+\/saved(?:\/|$)/.test(pathname) &&
      !/^\/saved(?:\/|$)/.test(pathname);

    return {
      supportedHost: true,
      isOnSavedPage,
      isLoggedIn: authCheck.isLoggedIn,
      isBlockedOrRateLimited: authCheck.isBlockedOrRateLimited,
      blockReason: authCheck.blockReason,
      collectionName: isOnSavedPage ? detectCollectionName() : null,
      savedPageUrl: `${INSTAGRAM_ORIGIN}/saved/`,
      currentUrl,
    };
  },

  extractVisibleGridPosts(): DiscoveredGridPost[] {
    const collectionName = detectCollectionName();
    const capturedAt = new Date().toISOString();
    const anchors = Array.from(
      document.querySelectorAll<HTMLAnchorElement>(POST_LINK_SELECTOR)
    );

    const seenOnDom = new Set<string>();
    const results: DiscoveredGridPost[] = [];

    for (const anchor of anchors) {
      const href = anchor.getAttribute("href");
      if (!href) continue;

      const parsed = extractShortcodeAndKind(href);
      if (!parsed || seenOnDom.has(parsed.shortcode)) continue;

      const thumbnailUrl = extractThumbnailUrl(anchor);
      if (!thumbnailUrl && anchor.querySelectorAll("img, video").length === 0) {
        continue;
      }

      seenOnDom.add(parsed.shortcode);
      const canonicalKind = parsed.pathKind === "reel" ? "reel" : "p";
      const canonicalUrl = `${INSTAGRAM_ORIGIN}/${canonicalKind}/${parsed.shortcode}/`;

      results.push({
        shortcode: parsed.shortcode,
        source_platform: "instagram",
        url: canonicalUrl,
        post_type: detectPostType(anchor, parsed.pathKind),
        thumbnail_url: thumbnailUrl,
        saved_collection: collectionName,
        status: "captured",
        metadata: {
          captured_at: capturedAt,
          capture_pass: 1,
          source_adapter: "instagram_dom_pass1",
        },
      });
    }

    return results;
  },

  isGridLoading(): boolean {
    const spinner = document.querySelector(
      'main [role="progressbar"], main svg[aria-label*="Loading" i], svg[aria-label*="Loading" i]'
    );
    return Boolean(spinner);
  },

  scrollForMore(): { previousHeight: number; atBottom: boolean } {
    const doc = document.documentElement;
    const previousHeight = doc.scrollHeight;
    const step = Math.max(Math.round(window.innerHeight * 0.85), 600);
    window.scrollBy({ top: step, behavior: "smooth" });

    const currentBottom = window.scrollY + window.innerHeight;
    const atBottom = currentBottom >= previousHeight - 80;
    return { previousHeight, atBottom };
  },

  async fetchPostDetail(
    postUrl: string,
    shortcode: string
  ): Promise<DetailedPostPayload> {
    try {
      const targetUrl = postUrl.startsWith("http")
        ? postUrl
        : `${INSTAGRAM_ORIGIN}/p/${shortcode}/`;

      // Fast path: try direct media info JSON first (~5 KB vs 200+ KB HTML)
      const directMediaId = shortcodeToMediaId(shortcode);
      if (directMediaId) {
        try {
          const fastRes = await fetch(
            `${INSTAGRAM_ORIGIN}/api/v1/media/${directMediaId}/info/`,
            {
              method: "GET",
              credentials: "include",
              headers: getInstagramWebHeaders(),
            }
          );

          if (fastRes.status === 429) {
            return {
              shortcode,
              url: targetUrl,
              accessible: false,
              rateLimited: true,
              error: "Instagram rate limit (HTTP 429) encountered during Pass 2.",
            };
          }

          if (fastRes.ok) {
            const fastJson = (await fastRes.json().catch(() => null)) as {
              items?: unknown[];
            } | null;
            const firstItem = fastJson?.items?.[0];
            if (isRecord(firstItem)) {
              const apiDetail = extractFromEmbeddedJsonNode(firstItem, targetUrl);
              if (apiDetail.author_handle || (apiDetail.media && apiDetail.media.length > 0)) {
                const rawCollectionIds = extractRawCollectionIds(firstItem);
                const savedCollection = await resolveSavedCollectionName(
                  shortcode,
                  rawCollectionIds
                );
                return {
                  shortcode,
                  url: targetUrl,
                  accessible: true,
                  post_type: apiDetail.post_type ?? null,
                  author_handle: apiDetail.author_handle ?? null,
                  caption: apiDetail.caption ?? null,
                  saved_collection: savedCollection,
                  posted_at: apiDetail.posted_at ?? null,
                  media: apiDetail.media ?? [],
                  metadata: {
                    extraction_source: "media_info_api",
                  },
                };
              }
            }
          }
        } catch {
          // Fall through cleanly to HTML/fallback extraction
        }
      }

      const response = await fetch(targetUrl, {
        method: "GET",
        credentials: "include",
        redirect: "follow",
      });

      if (response.status === 429) {
        return {
          shortcode,
          url: targetUrl,
          accessible: false,
          rateLimited: true,
          error: "Instagram rate limit (HTTP 429) encountered during Pass 2.",
        };
      }

      if (response.status === 404 || response.status === 410) {
        return {
          shortcode,
          url: targetUrl,
          accessible: false,
          error: `Post unavailable or deleted (HTTP ${response.status}).`,
        };
      }

      const finalUrl = response.url.toLowerCase();
      if (
        finalUrl.includes("/accounts/login") ||
        finalUrl.includes("/challenge")
      ) {
        return {
          shortcode,
          url: targetUrl,
          accessible: false,
          authBlocked: true,
          error: "Instagram login or challenge interrupted Pass 2.",
        };
      }

      if (!response.ok) {
        return {
          shortcode,
          url: targetUrl,
          accessible: false,
          error: `Failed to fetch post page (HTTP ${response.status}).`,
        };
      }

      const html = await response.text();
      const lowerHtml = html.toLowerCase();
      if (
        lowerHtml.includes("sorry, this page isn't available") ||
        lowerHtml.includes("the link you followed may be broken") ||
        lowerHtml.includes("page not found")
      ) {
        return {
          shortcode,
          url: targetUrl,
          accessible: false,
          error: "Post is deleted, private, or unavailable.",
        };
      }

      const doc = new DOMParser().parseFromString(html, "text/html");

      // 1. Inspect embedded JSON scripts for rich carousel/video/caption/timestamp data
      let jsonDetail: Partial<DetailedPostPayload> | null = null;
      let bestNodeScore = -1;
      const scripts = Array.from(
        doc.querySelectorAll('script[type="application/json"], script:not([src])')
      );
      for (const script of scripts) {
        const text = script.textContent?.trim();
        if (!text || !text.includes(shortcode)) continue;
        if (!text.startsWith("{") && !text.startsWith("[")) continue;
        try {
          const parsed = JSON.parse(text) as unknown;
          const mediaNode = findMediaNodeInJson(parsed, shortcode);
          if (mediaNode) {
            const nodeScore = scoreMediaNode(mediaNode);
            if (nodeScore > bestNodeScore) {
              bestNodeScore = nodeScore;
              jsonDetail = extractFromEmbeddedJsonNode(mediaNode, targetUrl);
            }
          }
        } catch {
          // ignore malformed or non-JSON script blocks
        }
      }

      let extractionSource = jsonDetail ? "embedded_json" : "meta_tags";

      // 2. Fallback to same-origin media info endpoint (HTML media_id or decoded shortcode)
      if (!jsonDetail || !jsonDetail.author_handle || jsonDetail.caption == null) {
        const iosMeta = doc
          .querySelector('meta[property="al:ios:url"], meta[property="al:android:url"]')
          ?.getAttribute("content");
        const iosIdMatch = iosMeta?.match(/id=(\d+)/);
        const htmlIdMatch =
          iosIdMatch ??
          html.match(/"media_id"\s*:\s*"(\d+)"/) ??
          html.match(/"pk"\s*:\s*"?(\d{15,25})"?/);
        const mediaId = htmlIdMatch?.[1] ?? shortcodeToMediaId(shortcode);

        if (mediaId) {
          try {
            const infoRes = await fetch(
              `${INSTAGRAM_ORIGIN}/api/v1/media/${mediaId}/info/`,
              {
                method: "GET",
                credentials: "include",
                headers: getInstagramWebHeaders(),
              }
            );
            if (infoRes.ok) {
              const infoJson = (await infoRes.json()) as { items?: unknown[] };
              const firstItem = infoJson.items?.[0];
              if (isRecord(firstItem)) {
                const apiDetail = extractFromEmbeddedJsonNode(firstItem, targetUrl);
                jsonDetail = {
                  ...jsonDetail,
                  ...apiDetail,
                  author_handle: apiDetail.author_handle ?? jsonDetail?.author_handle ?? null,
                  caption: apiDetail.caption ?? jsonDetail?.caption ?? null,
                  media:
                    apiDetail.media && apiDetail.media.length > 0
                      ? apiDetail.media
                      : jsonDetail?.media,
                };
                extractionSource = "media_info_api";
              }
            }
          } catch {
            // fallback gracefully
          }
        }
      }

      // 3. Fallback to same-origin ?__a=1&__d=dis JSON if author/caption still missing
      if (!jsonDetail || !jsonDetail.author_handle) {
        try {
          const a1Res = await fetch(
            `${INSTAGRAM_ORIGIN}/p/${shortcode}/?__a=1&__d=dis`,
            {
              method: "GET",
              credentials: "include",
              headers: getInstagramWebHeaders(),
            }
          );
          if (a1Res.ok) {
            const a1Json = (await a1Res.json()) as {
              items?: unknown[];
              graphql?: { shortcode_media?: unknown };
            };
            const node = a1Json.items?.[0] ?? a1Json.graphql?.shortcode_media;
            if (isRecord(node)) {
              const a1Detail = extractFromEmbeddedJsonNode(node, targetUrl);
              jsonDetail = {
                ...jsonDetail,
                ...a1Detail,
                author_handle: a1Detail.author_handle ?? jsonDetail?.author_handle ?? null,
                caption: a1Detail.caption ?? jsonDetail?.caption ?? null,
                media:
                  a1Detail.media && a1Detail.media.length > 0
                    ? a1Detail.media
                    : jsonDetail?.media,
              };
              extractionSource = "graphql_a1";
            }
          }
        } catch {
          // fallback gracefully to meta tags
        }
      }

      // 4. Fallback to OpenGraph / meta tags
      const metaDetail = parseMetaFallback(doc, targetUrl);

      const media =
        jsonDetail?.media && jsonDetail.media.length > 0
          ? jsonDetail.media
          : metaDetail.media ?? [];

      const savedCollection = await resolveSavedCollectionName(shortcode, []);

      return {
        shortcode,
        url: targetUrl,
        accessible: true,
        post_type: jsonDetail?.post_type ?? metaDetail.post_type ?? null,
        author_handle:
          jsonDetail?.author_handle ?? metaDetail.author_handle ?? null,
        caption: jsonDetail?.caption ?? metaDetail.caption ?? null,
        saved_collection: savedCollection,
        posted_at: jsonDetail?.posted_at ?? null,
        media,
        metadata: {
          extraction_source: extractionSource,
        },
      };
    } catch (err) {
      return {
        shortcode,
        url: postUrl,
        accessible: false,
        error:
          err instanceof Error
            ? `Detail fetch failed: ${err.message}`
            : "Unknown error fetching post details",
      };
    }
  },
};
