"use strict";
(() => {
  // extension/adapters/instagram.ts
  var INSTAGRAM_ORIGIN = "https://www.instagram.com";
  var POST_LINK_SELECTOR = 'main a[href*="/p/"], main a[href*="/reel/"], main a[href*="/reels/"], main a[href*="/tv/"], article a[href*="/p/"], article a[href*="/reel/"], a[href*="/p/"], a[href*="/reel/"]';
  function extractShortcodeAndKind(href) {
    try {
      const url = new URL(href, INSTAGRAM_ORIGIN);
      const match = url.pathname.match(
        /^\/(?:[^/]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/
      );
      if (!match) return null;
      const rawKind = match[1];
      const shortcode = match[2];
      if (!shortcode) return null;
      const pathKind = rawKind === "reel" || rawKind === "reels" ? "reel" : rawKind === "tv" ? "tv" : "p";
      return { shortcode, pathKind };
    } catch {
      return null;
    }
  }
  function detectPostType(anchor, pathKind) {
    if (pathKind === "reel" || pathKind === "tv") {
      return "reel";
    }
    const svgs = Array.from(anchor.querySelectorAll("svg"));
    for (const svg of svgs) {
      const label = (svg.getAttribute("aria-label") || svg.querySelector("title")?.textContent || "").toLowerCase();
      if (label.includes("reel") || label.includes("video") || label.includes("clip")) {
        return "reel";
      }
      if (label.includes("carousel") || label.includes("sidecar")) {
        return "carousel";
      }
    }
    const labelledChild = anchor.querySelector("[aria-label]");
    const childLabel = (labelledChild?.getAttribute("aria-label") || "").toLowerCase();
    if (childLabel.includes("reel") || childLabel.includes("video")) {
      return "reel";
    }
    if (childLabel.includes("carousel")) {
      return "carousel";
    }
    return "image";
  }
  function extractThumbnailUrl(anchor) {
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
  function detectCollectionName() {
    const pathname = window.location.pathname;
    const parts = pathname.split("/").filter(Boolean);
    const savedIdx = parts.indexOf("saved");
    if (savedIdx === -1) return null;
    const slug = parts[savedIdx + 1];
    if (!slug || slug === "all-posts" || slug === "audio") {
      return null;
    }
    const ignoredLabels = /* @__PURE__ */ new Set([
      "saved",
      "all posts",
      "collections",
      "audio",
      "instagram",
      "edit collection"
    ]);
    const headingCandidates = Array.from(
      document.querySelectorAll(
        'main h1, main h2, main [role="heading"], header h1, header h2, header [role="heading"], section h1, section h2'
      )
    );
    for (const el of headingCandidates) {
      const text = el.textContent?.trim();
      if (text && text.length > 0 && text.length <= 120 && !ignoredLabels.has(text.toLowerCase())) {
        return text;
      }
    }
    const titlePart = document.title.split(/[•|]/)[0]?.trim();
    if (titlePart && titlePart.length > 0 && titlePart.length <= 120 && !ignoredLabels.has(titlePart.toLowerCase()) && !titlePart.startsWith("@")) {
      return titlePart;
    }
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
  function checkLoginAndChallengeState() {
    const pathname = window.location.pathname.toLowerCase();
    if (pathname.startsWith("/accounts/login") || pathname.startsWith("/accounts/onetap")) {
      return {
        isLoggedIn: false,
        isBlockedOrRateLimited: false,
        blockReason: "Please log in to Instagram in this browser first."
      };
    }
    if (pathname.startsWith("/challenge")) {
      return {
        isLoggedIn: true,
        isBlockedOrRateLimited: true,
        blockReason: "Instagram security challenge detected. Resolve it manually in the browser before syncing."
      };
    }
    const bodyText = (document.body?.innerText || "").slice(0, 2e3).toLowerCase();
    if (bodyText.includes("try again later") || bodyText.includes("please wait a few minutes before you try again")) {
      return {
        isLoggedIn: true,
        isBlockedOrRateLimited: true,
        blockReason: "Instagram rate-limit message detected. Sync stopped automatically to protect your account."
      };
    }
    const hasLoginForm = Boolean(
      document.querySelector('form input[name="username"], form input[name="password"]')
    );
    if (hasLoginForm) {
      return {
        isLoggedIn: false,
        isBlockedOrRateLimited: false,
        blockReason: "Instagram login prompt detected. Sign in manually first."
      };
    }
    return {
      isLoggedIn: true,
      isBlockedOrRateLimited: false,
      blockReason: null
    };
  }
  function shortcodeToMediaId(shortcode) {
    if (!shortcode || shortcode.length > 12) return null;
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let id = BigInt(0);
    const base = BigInt(64);
    for (const ch of shortcode) {
      const idx = alphabet.indexOf(ch);
      if (idx === -1) return null;
      id = id * base + BigInt(idx);
    }
    return id > BigInt(0) ? id.toString() : null;
  }
  function isRecord(val) {
    return typeof val === "object" && val !== null && !Array.isArray(val);
  }
  function pickBestCandidateUrl(candidates) {
    if (!Array.isArray(candidates) || candidates.length === 0) return null;
    let bestUrl = null;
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
  function scoreMediaNode(node) {
    let score = 0;
    if ("image_versions2" in node || "display_url" in node) score += 2;
    if ("video_versions" in node || "video_url" in node) score += 2;
    if ("carousel_media" in node || "edge_sidecar_to_children" in node) score += 3;
    if ("caption" in node || "edge_media_to_caption" in node) score += 4;
    if (isRecord(node.user) && typeof node.user.username === "string" || isRecord(node.owner) && typeof node.owner.username === "string") {
      score += 4;
    }
    return score;
  }
  function collectMediaNodesInJson(node, shortcode, out, depth = 0) {
    if (depth > 45 || node == null) return;
    if (Array.isArray(node)) {
      for (const item of node) {
        collectMediaNodesInJson(item, shortcode, out, depth + 1);
      }
      return;
    }
    if (!isRecord(node)) return;
    const nodeCode = typeof node.code === "string" ? node.code : typeof node.shortcode === "string" ? node.shortcode : null;
    if (nodeCode === shortcode && scoreMediaNode(node) > 0) {
      out.push(node);
    }
    for (const value of Object.values(node)) {
      if (typeof value === "object" && value !== null) {
        collectMediaNodesInJson(value, shortcode, out, depth + 1);
      }
    }
  }
  function findMediaNodeInJson(node, shortcode) {
    const candidates = [];
    collectMediaNodesInJson(node, shortcode, candidates, 0);
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => scoreMediaNode(b) - scoreMediaNode(a));
    return candidates[0] ?? null;
  }
  function extractFromEmbeddedJsonNode(mediaNode, fallbackUrl) {
    let authorHandle = null;
    if (isRecord(mediaNode.user) && typeof mediaNode.user.username === "string") {
      authorHandle = mediaNode.user.username;
    } else if (isRecord(mediaNode.owner) && typeof mediaNode.owner.username === "string") {
      authorHandle = mediaNode.owner.username;
    } else if (isRecord(mediaNode.caption) && isRecord(mediaNode.caption.user) && typeof mediaNode.caption.user.username === "string") {
      authorHandle = mediaNode.caption.user.username;
    }
    let caption = null;
    if (isRecord(mediaNode.caption) && typeof mediaNode.caption.text === "string") {
      caption = mediaNode.caption.text;
    } else if (typeof mediaNode.caption === "string") {
      caption = mediaNode.caption;
    } else if (isRecord(mediaNode.edge_media_to_caption) && Array.isArray(mediaNode.edge_media_to_caption.edges)) {
      const firstEdge = mediaNode.edge_media_to_caption.edges[0];
      if (isRecord(firstEdge) && isRecord(firstEdge.node) && typeof firstEdge.node.text === "string") {
        caption = firstEdge.node.text;
      }
    }
    let postedAt = null;
    const rawTs = typeof mediaNode.taken_at === "number" ? mediaNode.taken_at : typeof mediaNode.taken_at_timestamp === "number" ? mediaNode.taken_at_timestamp : null;
    if (rawTs && rawTs > 0) {
      postedAt = new Date(rawTs * 1e3).toISOString();
    }
    const media = [];
    let postType = fallbackUrl.includes("/reel/") ? "reel" : "image";
    if (Array.isArray(mediaNode.carousel_media) && mediaNode.carousel_media.length > 0) {
      postType = "carousel";
      mediaNode.carousel_media.forEach((slide, idx) => {
        if (!isRecord(slide)) return;
        const videoUrl = pickBestCandidateUrl(slide.video_versions);
        const imageUrl = isRecord(slide.image_versions2) && pickBestCandidateUrl(slide.image_versions2.candidates);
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
      isRecord(mediaNode.edge_sidecar_to_children) && Array.isArray(mediaNode.edge_sidecar_to_children.edges) && mediaNode.edge_sidecar_to_children.edges.length > 0
    ) {
      postType = "carousel";
      mediaNode.edge_sidecar_to_children.edges.forEach((edge, idx) => {
        if (!isRecord(edge) || !isRecord(edge.node)) return;
        const child = edge.node;
        const videoUrl = typeof child.video_url === "string" ? child.video_url : pickBestCandidateUrl(child.video_versions);
        const imageUrl = typeof child.display_url === "string" ? child.display_url : isRecord(child.image_versions2) ? pickBestCandidateUrl(child.image_versions2.candidates) : null;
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
      const videoUrl = typeof mediaNode.video_url === "string" ? mediaNode.video_url : pickBestCandidateUrl(mediaNode.video_versions);
      const imageUrl = typeof mediaNode.display_url === "string" ? mediaNode.display_url : isRecord(mediaNode.image_versions2) ? pickBestCandidateUrl(mediaNode.image_versions2.candidates) : null;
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
      media
    };
  }
  function getInstagramWebHeaders() {
    const headers = {
      "x-ig-app-id": "936619743392459",
      "x-requested-with": "XMLHttpRequest"
    };
    try {
      const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
      if (match?.[1]) {
        headers["x-csrftoken"] = decodeURIComponent(match[1]);
      }
    } catch {
    }
    return headers;
  }
  var COLLECTIONS_CACHE_TTL_MS = 5 * 60 * 1e3;
  var cachedCollectionsIndex = null;
  var collectionsListPromise = null;
  var collectionsFeedsPromise = null;
  async function getCollectionsIndex() {
    const now = Date.now();
    if (cachedCollectionsIndex && now - cachedCollectionsIndex.fetchedAt < COLLECTIONS_CACHE_TTL_MS) {
      return cachedCollectionsIndex;
    }
    if (collectionsListPromise) {
      return collectionsListPromise;
    }
    collectionsListPromise = (async () => {
      const idToName = /* @__PURE__ */ new Map();
      const shortcodeToNames = /* @__PURE__ */ new Map();
      const urls = [
        `${INSTAGRAM_ORIGIN}/api/v1/collections/list/?collection_types=${encodeURIComponent(
          JSON.stringify(["ALL_MEDIA_AUTO_COLLECTION", "MEDIA", "AUDIO_AUTO_COLLECTION"])
        )}`,
        `${INSTAGRAM_ORIGIN}/api/v1/collections/list/`
      ];
      for (const url of urls) {
        try {
          const res = await fetch(url, {
            method: "GET",
            credentials: "include",
            headers: getInstagramWebHeaders()
          });
          if (!res.ok) continue;
          const json = await res.json().catch(() => null);
          if (!Array.isArray(json?.items)) continue;
          for (const item of json.items) {
            const cid = typeof item.collection_id === "string" || typeof item.collection_id === "number" ? String(item.collection_id) : null;
            const cname = typeof item.collection_name === "string" ? item.collection_name.trim() : "";
            const ctype = typeof item.collection_type === "string" ? item.collection_type : "";
            if (!cid || !cname) continue;
            if (ctype === "ALL_MEDIA_AUTO_COLLECTION" || ctype === "AUDIO_AUTO_COLLECTION" || cname.toLowerCase() === "all posts") {
              continue;
            }
            idToName.set(cid, cname);
          }
          if (idToName.size > 0 || json.items.length > 0) {
            break;
          }
        } catch {
        }
      }
      const index = {
        fetchedAt: Date.now(),
        idToName,
        shortcodeToNames,
        feedsLoaded: idToName.size === 0
      };
      cachedCollectionsIndex = index;
      return index;
    })().finally(() => {
      collectionsListPromise = null;
    });
    return collectionsListPromise;
  }
  async function ensureCollectionFeedsLoaded(index) {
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
            let maxId = null;
            for (let page = 0; page < 10; page += 1) {
              const qs = maxId ? `?max_id=${encodeURIComponent(maxId)}` : "";
              try {
                const res = await fetch(
                  `${INSTAGRAM_ORIGIN}/api/v1/feed/collection/${encodeURIComponent(collectionId)}/posts/${qs}`,
                  {
                    method: "GET",
                    credentials: "include",
                    headers: getInstagramWebHeaders()
                  }
                );
                if (!res.ok) break;
                const json = await res.json().catch(() => null);
                const items = Array.isArray(json?.items) ? json.items : [];
                for (const entry of items) {
                  const mediaObj = isRecord(entry.media) ? entry.media : entry;
                  const code = typeof mediaObj.code === "string" ? mediaObj.code : typeof mediaObj.shortcode === "string" ? mediaObj.shortcode : null;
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
  function extractRawCollectionIds(mediaNode) {
    const raw = mediaNode.saved_collection_ids ?? mediaNode.collection_ids;
    if (!Array.isArray(raw)) return [];
    return raw.map((v) => typeof v === "string" || typeof v === "number" ? String(v) : "").filter(Boolean);
  }
  async function resolveSavedCollectionName(shortcode, rawIds) {
    const domCollection = detectCollectionName();
    const index = await getCollectionsIndex();
    if (rawIds.length > 0 && index.idToName.size > 0) {
      const names = rawIds.map((id) => index.idToName.get(id)).filter((name) => Boolean(name));
      if (names.length > 0) {
        return Array.from(new Set(names)).join(", ");
      }
    }
    if (!index.feedsLoaded && index.idToName.size > 0) {
      await ensureCollectionFeedsLoaded(index);
    }
    const fromFeed = index.shortcodeToNames.get(shortcode);
    if (fromFeed && fromFeed.length > 0) {
      return fromFeed.join(", ");
    }
    return domCollection;
  }
  function parseMetaFallback(doc, postUrl) {
    const getMeta = (prop) => doc.querySelector(`meta[property="${prop}"], meta[name="${prop}"]`)?.getAttribute("content")?.trim() || null;
    const ogTitle = getMeta("og:title") ?? getMeta("twitter:title") ?? (doc.title?.trim() || null);
    const ogDesc = getMeta("og:description") ?? getMeta("description");
    const ogImage = getMeta("og:image");
    const ogVideo = getMeta("og:video") ?? getMeta("og:video:secure_url");
    let authorHandle = null;
    let caption = null;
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
    const media = [];
    if (ogVideo && ogVideo.startsWith("http")) {
      media.push({ kind: "video", source_url: ogVideo, position: 0 });
      if (ogImage && ogImage.startsWith("http")) {
        media.push({ kind: "thumbnail", source_url: ogImage, position: 0 });
      }
    } else if (ogImage && ogImage.startsWith("http")) {
      media.push({ kind: "image", source_url: ogImage, position: 0 });
    }
    const postType = ogVideo || postUrl.includes("/reel/") ? "reel" : "image";
    return {
      post_type: postType,
      author_handle: authorHandle,
      caption,
      media
    };
  }
  var RESERVED_IG_ROUTES = /* @__PURE__ */ new Set([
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
    "challenge"
  ]);
  function extractProfileUsernameFromHref(href) {
    const m = href.match(/^\/([A-Za-z0-9._]+)\/?(?:\?.*)?$/);
    if (!m?.[1]) return null;
    if (RESERVED_IG_ROUTES.has(m[1].toLowerCase())) return null;
    return m[1];
  }
  function findProfileUsernameOnDom() {
    const navLinks = Array.from(
      document.querySelectorAll(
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
      if (inNav || text === "profile" || aria === "profile" || hasProfileImg || hasProfileLabel) {
        return username;
      }
    }
    return null;
  }
  async function resolveMyInstagramSavedUrl() {
    const origin = window.location.origin || INSTAGRAM_ORIGIN;
    const pathname = window.location.pathname || "/";
    if (/^\/[^/]+\/saved(?:\/|$)/i.test(pathname) && !/^\/saved(?:\/|$)/i.test(pathname)) {
      return window.location.href;
    }
    const savedTabLink = Array.from(
      document.querySelectorAll('a[href*="/saved"]')
    ).find((a) => {
      const h = a.getAttribute("href") || "";
      return /^\/[^/]+\/saved(\/.*)?$/i.test(h) && !/^\/saved/i.test(h);
    });
    if (savedTabLink) {
      const href = savedTabLink.getAttribute("href");
      return new URL(href, origin).toString();
    }
    const domUsername = findProfileUsernameOnDom();
    if (domUsername) {
      return `${origin}/${encodeURIComponent(domUsername)}/saved/`;
    }
    const headers = {
      "x-ig-app-id": "936619743392459",
      "x-requested-with": "XMLHttpRequest"
    };
    const csrfMatch = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    if (csrfMatch?.[1]) {
      headers["x-csrftoken"] = decodeURIComponent(csrfMatch[1]);
    }
    let username = null;
    const uidMatch = document.cookie.match(/(?:^|;\s*)ds_user_id=([^;]+)/);
    const uid = uidMatch?.[1] ? decodeURIComponent(uidMatch[1]) : "";
    if (uid) {
      try {
        const r = await fetch(
          `${origin}/api/v1/users/${encodeURIComponent(uid)}/info/`,
          { credentials: "include", headers }
        );
        if (r.ok) {
          const j = await r.json();
          if (j?.user?.username) username = String(j.user.username);
        }
      } catch {
      }
    }
    if (!username) {
      try {
        const r = await fetch(`${origin}/api/v1/accounts/current_user/?edit=true`, {
          credentials: "include",
          headers
        });
        if (r.ok) {
          const j = await r.json();
          username = j?.form_data?.username ?? j?.user?.username ?? null;
        }
      } catch {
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
      }
    }
    if (username && username.toLowerCase() !== "saved") {
      return `${origin}/${encodeURIComponent(username)}/saved/`;
    }
    return null;
  }
  var instagramAdapter = {
    platform: "instagram",
    getPageContext() {
      const currentUrl = window.location.href;
      const hostname = window.location.hostname.toLowerCase();
      const supportedHost = hostname === "www.instagram.com" || hostname === "instagram.com";
      if (!supportedHost) {
        return {
          supportedHost: false,
          isOnSavedPage: false,
          isLoggedIn: false,
          isBlockedOrRateLimited: false,
          blockReason: "Active tab is not instagram.com.",
          collectionName: null,
          savedPageUrl: `${INSTAGRAM_ORIGIN}/saved/`,
          currentUrl
        };
      }
      const authCheck = checkLoginAndChallengeState();
      const pathname = window.location.pathname.toLowerCase();
      const isOnSavedPage = /^\/[^/]+\/saved(?:\/|$)/.test(pathname) && !/^\/saved(?:\/|$)/.test(pathname);
      return {
        supportedHost: true,
        isOnSavedPage,
        isLoggedIn: authCheck.isLoggedIn,
        isBlockedOrRateLimited: authCheck.isBlockedOrRateLimited,
        blockReason: authCheck.blockReason,
        collectionName: isOnSavedPage ? detectCollectionName() : null,
        savedPageUrl: `${INSTAGRAM_ORIGIN}/saved/`,
        currentUrl
      };
    },
    extractVisibleGridPosts() {
      const collectionName = detectCollectionName();
      const capturedAt = (/* @__PURE__ */ new Date()).toISOString();
      const anchors = Array.from(
        document.querySelectorAll(POST_LINK_SELECTOR)
      );
      const seenOnDom = /* @__PURE__ */ new Set();
      const results = [];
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
            source_adapter: "instagram_dom_pass1"
          }
        });
      }
      return results;
    },
    isGridLoading() {
      const spinner = document.querySelector(
        'main [role="progressbar"], main svg[aria-label*="Loading" i], svg[aria-label*="Loading" i]'
      );
      return Boolean(spinner);
    },
    scrollForMore() {
      const doc = document.documentElement;
      const previousHeight = doc.scrollHeight;
      const step = Math.max(Math.round(window.innerHeight * 0.85), 600);
      window.scrollBy({ top: step, behavior: "smooth" });
      const currentBottom = window.scrollY + window.innerHeight;
      const atBottom = currentBottom >= previousHeight - 80;
      return { previousHeight, atBottom };
    },
    async fetchPostDetail(postUrl, shortcode) {
      try {
        const targetUrl = postUrl.startsWith("http") ? postUrl : `${INSTAGRAM_ORIGIN}/p/${shortcode}/`;
        const directMediaId = shortcodeToMediaId(shortcode);
        if (directMediaId) {
          try {
            const fastRes = await fetch(
              `${INSTAGRAM_ORIGIN}/api/v1/media/${directMediaId}/info/`,
              {
                method: "GET",
                credentials: "include",
                headers: getInstagramWebHeaders()
              }
            );
            if (fastRes.status === 429) {
              return {
                shortcode,
                url: targetUrl,
                accessible: false,
                rateLimited: true,
                error: "Instagram rate limit (HTTP 429) encountered during Pass 2."
              };
            }
            if (fastRes.ok) {
              const fastJson = await fastRes.json().catch(() => null);
              const firstItem = fastJson?.items?.[0];
              if (isRecord(firstItem)) {
                const apiDetail = extractFromEmbeddedJsonNode(firstItem, targetUrl);
                if (apiDetail.author_handle || apiDetail.media && apiDetail.media.length > 0) {
                  const rawCollectionIds = extractRawCollectionIds(firstItem);
                  const savedCollection2 = await resolveSavedCollectionName(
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
                    saved_collection: savedCollection2,
                    posted_at: apiDetail.posted_at ?? null,
                    media: apiDetail.media ?? [],
                    metadata: {
                      extraction_source: "media_info_api"
                    }
                  };
                }
              }
            }
          } catch {
          }
        }
        const response = await fetch(targetUrl, {
          method: "GET",
          credentials: "include",
          redirect: "follow"
        });
        if (response.status === 429) {
          return {
            shortcode,
            url: targetUrl,
            accessible: false,
            rateLimited: true,
            error: "Instagram rate limit (HTTP 429) encountered during Pass 2."
          };
        }
        if (response.status === 404 || response.status === 410) {
          return {
            shortcode,
            url: targetUrl,
            accessible: false,
            error: `Post unavailable or deleted (HTTP ${response.status}).`
          };
        }
        const finalUrl = response.url.toLowerCase();
        if (finalUrl.includes("/accounts/login") || finalUrl.includes("/challenge")) {
          return {
            shortcode,
            url: targetUrl,
            accessible: false,
            authBlocked: true,
            error: "Instagram login or challenge interrupted Pass 2."
          };
        }
        if (!response.ok) {
          return {
            shortcode,
            url: targetUrl,
            accessible: false,
            error: `Failed to fetch post page (HTTP ${response.status}).`
          };
        }
        const html = await response.text();
        const lowerHtml = html.toLowerCase();
        if (lowerHtml.includes("sorry, this page isn't available") || lowerHtml.includes("the link you followed may be broken") || lowerHtml.includes("page not found")) {
          return {
            shortcode,
            url: targetUrl,
            accessible: false,
            error: "Post is deleted, private, or unavailable."
          };
        }
        const doc = new DOMParser().parseFromString(html, "text/html");
        let jsonDetail = null;
        let bestNodeScore = -1;
        const scripts = Array.from(
          doc.querySelectorAll('script[type="application/json"], script:not([src])')
        );
        for (const script of scripts) {
          const text = script.textContent?.trim();
          if (!text || !text.includes(shortcode)) continue;
          if (!text.startsWith("{") && !text.startsWith("[")) continue;
          try {
            const parsed = JSON.parse(text);
            const mediaNode = findMediaNodeInJson(parsed, shortcode);
            if (mediaNode) {
              const nodeScore = scoreMediaNode(mediaNode);
              if (nodeScore > bestNodeScore) {
                bestNodeScore = nodeScore;
                jsonDetail = extractFromEmbeddedJsonNode(mediaNode, targetUrl);
              }
            }
          } catch {
          }
        }
        let extractionSource = jsonDetail ? "embedded_json" : "meta_tags";
        if (!jsonDetail || !jsonDetail.author_handle || jsonDetail.caption == null) {
          const iosMeta = doc.querySelector('meta[property="al:ios:url"], meta[property="al:android:url"]')?.getAttribute("content");
          const iosIdMatch = iosMeta?.match(/id=(\d+)/);
          const htmlIdMatch = iosIdMatch ?? html.match(/"media_id"\s*:\s*"(\d+)"/) ?? html.match(/"pk"\s*:\s*"?(\d{15,25})"?/);
          const mediaId = htmlIdMatch?.[1] ?? shortcodeToMediaId(shortcode);
          if (mediaId) {
            try {
              const infoRes = await fetch(
                `${INSTAGRAM_ORIGIN}/api/v1/media/${mediaId}/info/`,
                {
                  method: "GET",
                  credentials: "include",
                  headers: getInstagramWebHeaders()
                }
              );
              if (infoRes.ok) {
                const infoJson = await infoRes.json();
                const firstItem = infoJson.items?.[0];
                if (isRecord(firstItem)) {
                  const apiDetail = extractFromEmbeddedJsonNode(firstItem, targetUrl);
                  jsonDetail = {
                    ...jsonDetail,
                    ...apiDetail,
                    author_handle: apiDetail.author_handle ?? jsonDetail?.author_handle ?? null,
                    caption: apiDetail.caption ?? jsonDetail?.caption ?? null,
                    media: apiDetail.media && apiDetail.media.length > 0 ? apiDetail.media : jsonDetail?.media
                  };
                  extractionSource = "media_info_api";
                }
              }
            } catch {
            }
          }
        }
        if (!jsonDetail || !jsonDetail.author_handle) {
          try {
            const a1Res = await fetch(
              `${INSTAGRAM_ORIGIN}/p/${shortcode}/?__a=1&__d=dis`,
              {
                method: "GET",
                credentials: "include",
                headers: getInstagramWebHeaders()
              }
            );
            if (a1Res.ok) {
              const a1Json = await a1Res.json();
              const node = a1Json.items?.[0] ?? a1Json.graphql?.shortcode_media;
              if (isRecord(node)) {
                const a1Detail = extractFromEmbeddedJsonNode(node, targetUrl);
                jsonDetail = {
                  ...jsonDetail,
                  ...a1Detail,
                  author_handle: a1Detail.author_handle ?? jsonDetail?.author_handle ?? null,
                  caption: a1Detail.caption ?? jsonDetail?.caption ?? null,
                  media: a1Detail.media && a1Detail.media.length > 0 ? a1Detail.media : jsonDetail?.media
                };
                extractionSource = "graphql_a1";
              }
            }
          } catch {
          }
        }
        const metaDetail = parseMetaFallback(doc, targetUrl);
        const media = jsonDetail?.media && jsonDetail.media.length > 0 ? jsonDetail.media : metaDetail.media ?? [];
        const savedCollection = await resolveSavedCollectionName(shortcode, []);
        return {
          shortcode,
          url: targetUrl,
          accessible: true,
          post_type: jsonDetail?.post_type ?? metaDetail.post_type ?? null,
          author_handle: jsonDetail?.author_handle ?? metaDetail.author_handle ?? null,
          caption: jsonDetail?.caption ?? metaDetail.caption ?? null,
          saved_collection: savedCollection,
          posted_at: jsonDetail?.posted_at ?? null,
          media,
          metadata: {
            extraction_source: extractionSource
          }
        };
      } catch (err) {
        return {
          shortcode,
          url: postUrl,
          accessible: false,
          error: err instanceof Error ? `Detail fetch failed: ${err.message}` : "Unknown error fetching post details"
        };
      }
    }
  };

  // extension/adapters/linkedin.ts
  function simpleHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }
  function extractCurrentLinkedInPost() {
    const path = window.location.pathname;
    const isPostOrArticle = path.includes("/posts/") || path.includes("/feed/update/") || path.includes("/pulse/");
    const postContainer = document.querySelector(".feed-shared-update-v2") ?? document.querySelector('[data-urn*="urn:li:activity:"]') ?? document.querySelector("article") ?? document.querySelector("main");
    if (!postContainer) {
      return {
        supported: false,
        source_platform: "linkedin",
        url: window.location.href,
        error: "No visible LinkedIn post or article found on this tab."
      };
    }
    const urnAttr = postContainer.getAttribute("data-urn") || window.location.href;
    const actMatch = urnAttr.match(/urn:li:activity:(\d+)/i) ?? window.location.pathname.match(/-(\d{15,22})(?:\/|$)/);
    const canonicalUrl = actMatch?.[1] ? `https://www.linkedin.com/feed/update/urn:li:activity:${actMatch[1]}/` : window.location.href.split("?")[0] ?? window.location.href;
    const shortcode = actMatch?.[1] ? `li_${actMatch[1]}` : `li_${simpleHash(canonicalUrl)}`;
    const authorEl = postContainer.querySelector(
      '.update-components-actor__title span[aria-hidden="true"], .feed-shared-actor__name, h1'
    );
    const authorHandle = authorEl?.textContent?.trim() || null;
    const textEl = postContainer.querySelector(
      ".feed-shared-update-v2__description, .update-components-text, .reader-article-content, article"
    );
    const caption = textEl?.textContent?.trim().slice(0, 14e3) || null;
    if (!caption && !isPostOrArticle) {
      return {
        supported: false,
        source_platform: "linkedin",
        url: window.location.href,
        error: "Open a LinkedIn post or article (/posts/..., /feed/update/..., /pulse/...) to save it."
      };
    }
    const imgs = Array.from(
      postContainer.querySelectorAll(
        ".update-components-image__image, .feed-shared-image__image"
      )
    );
    const media = [];
    const seen = /* @__PURE__ */ new Set();
    for (const img of imgs) {
      if (!img.src || !img.src.startsWith("http") || seen.has(img.src)) continue;
      seen.add(img.src);
      media.push({ kind: "image", source_url: img.src, position: media.length });
    }
    const hasVideo = Boolean(postContainer.querySelector("video"));
    const postType = hasVideo ? "reel" : media.length > 1 ? "carousel" : media.length === 1 ? "image" : null;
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
      media: media.length > 0 ? media : void 0,
      metadata: {
        linkedin_activity_id: actMatch?.[1] ?? null,
        platform_item_type: path.includes("/pulse/") ? "linkedin_article" : "linkedin_post",
        capture_mode: "extension_single_tab"
      }
    };
  }

  // extension/adapters/reddit.ts
  function extractCurrentRedditPost() {
    const match = window.location.pathname.match(
      /^\/r\/([A-Za-z0-9_]+)\/comments\/([A-Za-z0-9]+)/i
    );
    const shreddit = document.querySelector("shreddit-post");
    const postId = match?.[2] ?? shreddit?.getAttribute("id")?.replace(/^t3_/i, "") ?? null;
    if (!postId) {
      return {
        supported: false,
        source_platform: "reddit",
        url: window.location.href,
        error: "Open a Reddit post (/r/.../comments/<id>/...) to save it."
      };
    }
    const subreddit = match?.[1] ?? shreddit?.getAttribute("subreddit-prefixed-name")?.replace(/^r\//i, "") ?? null;
    const title = shreddit?.getAttribute("post-title")?.trim() ?? document.querySelector("h1")?.textContent?.trim() ?? document.title.replace(/\s*:\s*r\/.+$/i, "").trim();
    const bodyEl = document.querySelector('[slot="text-body"]') ?? document.querySelector('[data-click-id="text"]');
    const bodyText = bodyEl?.textContent?.trim() || "";
    const authorRaw = shreddit?.getAttribute("author") ?? document.querySelector('a[href*="/user/"]')?.textContent?.replace(/^u\//i, "").trim() ?? null;
    const timeEl = document.querySelector(
      "shreddit-post faceplate-timeago, time[datetime]"
    );
    const postedAt = shreddit?.getAttribute("created-timestamp") ?? timeEl?.getAttribute("datetime") ?? null;
    const mediaImg = document.querySelector(
      'shreddit-post img[src*="i.redd.it"], shreddit-post img[src*="preview.redd.it"]'
    );
    const imgUrl = mediaImg?.src || null;
    const caption = [title, bodyText].filter(Boolean).join("\n\n").slice(0, 14e3) || null;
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
      media: imgUrl ? [{ kind: "image", source_url: imgUrl, position: 0 }] : void 0,
      metadata: {
        reddit_post_id: postId,
        subreddit,
        platform_item_type: "reddit_post",
        capture_mode: "extension_single_tab"
      }
    };
  }

  // extension/adapters/x.ts
  function extractCurrentXPost() {
    const urlMatch = window.location.pathname.match(
      /^\/([A-Za-z0-9_]+)\/status\/(\d+)/
    );
    const tweetId = urlMatch?.[2] ?? null;
    const urlHandle = urlMatch?.[1] && urlMatch[1].toLowerCase() !== "i" ? urlMatch[1] : null;
    const article = document.querySelector('article[data-testid="tweet"]') ?? document.querySelector("article");
    if (!tweetId && !article) {
      return {
        supported: false,
        source_platform: "x",
        url: window.location.href,
        error: "Open an X/Twitter post (/status/<id>) to save it."
      };
    }
    let resolvedTweetId = tweetId;
    let resolvedHandle = urlHandle;
    let canonicalUrl = window.location.href.split("?")[0] ?? window.location.href;
    if (!resolvedTweetId && article) {
      const statusLink = article.querySelector(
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
        error: "Could not detect an X status ID on this page."
      };
    }
    if (!resolvedHandle && article) {
      const userAnchor = article.querySelector(
        '[data-testid="User-Name"] a[href^="/"]'
      );
      const h = userAnchor?.getAttribute("href")?.replace(/^\/+/, "").split("/")[0];
      if (h) resolvedHandle = h;
    }
    const textEl = article?.querySelector('[data-testid="tweetText"]');
    const caption = textEl?.textContent?.trim() || null;
    const timeEl = article?.querySelector("time[datetime]");
    const postedAt = timeEl?.getAttribute("datetime") || null;
    const imgEls = article ? Array.from(
      article.querySelectorAll(
        '[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media"]'
      )
    ) : [];
    const seenUrls = /* @__PURE__ */ new Set();
    const media = [];
    for (const img of imgEls) {
      const src = img.src;
      if (!src || seenUrls.has(src)) continue;
      seenUrls.add(src);
      media.push({ kind: "image", source_url: src, position: media.length });
    }
    const hasVideo = Boolean(
      article?.querySelector('[data-testid="videoPlayer"], video')
    );
    const postType = hasVideo ? "reel" : media.length > 1 ? "carousel" : media.length === 1 ? "image" : null;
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
      media: media.length > 0 ? media : void 0,
      metadata: {
        tweet_id: resolvedTweetId,
        platform_item_type: "tweet",
        capture_mode: "extension_single_tab"
      }
    };
  }

  // extension/adapters/youtube.ts
  function extractVideoId(urlStr) {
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
  function extractCurrentYouTubePost() {
    const parsed = extractVideoId(window.location.href);
    if (!parsed) {
      return {
        supported: false,
        source_platform: "youtube",
        url: window.location.href,
        error: "Open a YouTube video or Short (/watch?v=... or /shorts/...) to save it."
      };
    }
    const titleEl = document.querySelector("h1.ytd-watch-metadata yt-formatted-string") ?? document.querySelector("h1.ytd-video-primary-info-renderer") ?? document.querySelector('meta[property="og:title"]');
    const title = (titleEl instanceof HTMLMetaElement ? titleEl.content : titleEl?.textContent || document.title.replace(/\s*-\s*YouTube$/i, "")).trim();
    const channelLink = document.querySelector(
      "ytd-channel-name a, #owner a[href*='/@'], #owner a[href*='/channel/']"
    );
    const channelHref = channelLink?.getAttribute("href") || "";
    const handleMatch = channelHref.match(/\/@([A-Za-z0-9_.-]+)/);
    const authorHandle = handleMatch?.[1] || channelLink?.textContent?.trim() || null;
    const descEl = document.querySelector(
      "#description-inline-expander yt-attributed-string, #description yt-formatted-string"
    );
    const description = descEl?.textContent?.trim() || "";
    const transcriptSegments = Array.from(
      document.querySelectorAll("ytd-transcript-segment-renderer .segment-text")
    ).map((el) => el.textContent?.trim()).filter((t) => Boolean(t));
    const transcriptText = transcriptSegments.length > 0 ? `

Transcript:
${transcriptSegments.join(" ")}` : "";
    const caption = [title, description].filter(Boolean).join("\n\n") + transcriptText;
    const thumbUrl = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
    const canonicalUrl = parsed.isShort ? `https://www.youtube.com/shorts/${parsed.id}` : `https://www.youtube.com/watch?v=${parsed.id}`;
    return {
      supported: true,
      source_platform: "youtube",
      shortcode: `yt_${parsed.id}`,
      url: canonicalUrl,
      post_type: "reel",
      author_handle: authorHandle,
      caption: caption.slice(0, 14e3) || null,
      saved_collection: parsed.isShort ? "YouTube Shorts" : "YouTube",
      thumbnail_url: thumbUrl,
      media: [{ kind: "thumbnail", source_url: thumbUrl, position: 0 }],
      metadata: {
        youtube_video_id: parsed.id,
        platform_item_type: parsed.isShort ? "youtube_short" : "youtube_video",
        capture_mode: "extension_single_tab"
      }
    };
  }

  // extension/content.ts
  function detectHostPlatform() {
    const host = window.location.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "instagram.com" || host === "m.instagram.com") return "instagram";
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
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
  async function captureCurrentTabPost() {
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
          error: "Open an Instagram post or reel, or use Sync Saved Posts on /saved/."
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
        error: detail.accessible ? null : detail.error ?? "Post inaccessible"
      };
    }
    return {
      supported: false,
      source_platform: "web",
      url: window.location.href,
      error: "Open YouTube, X, Reddit, LinkedIn, or Instagram to save a post."
    };
  }
  chrome.runtime.onMessage.addListener(
    (message, _sender, sendResponse) => {
      if (message.type === "GET_PAGE_CONTEXT") {
        sendResponse(instagramAdapter.getPageContext());
        return false;
      }
      if (message.type === "RESOLVE_SAVED_URL") {
        void resolveMyInstagramSavedUrl().then((savedUrl) => sendResponse({ savedUrl })).catch(() => sendResponse({ savedUrl: null }));
        return true;
      }
      if (message.type === "CAPTURE_CURRENT_POST") {
        void captureCurrentTabPost().then((res) => sendResponse(res)).catch(
          (err) => sendResponse({
            supported: false,
            source_platform: detectHostPlatform(),
            url: window.location.href,
            error: err instanceof Error ? err.message : "Failed to capture post."
          })
        );
        return true;
      }
      if (message.type === "PASS1_EXTRACT_AND_SCROLL") {
        const context = instagramAdapter.getPageContext();
        if (!context.supportedHost || !context.isLoggedIn || context.isBlockedOrRateLimited || !context.isOnSavedPage) {
          const result2 = {
            context,
            posts: [],
            isLoading: false,
            scrollHeight: document.documentElement.scrollHeight,
            atBottom: false
          };
          sendResponse(result2);
          return false;
        }
        const posts = instagramAdapter.extractVisibleGridPosts();
        const isLoading = instagramAdapter.isGridLoading();
        const scrollInfo = message.scroll ? instagramAdapter.scrollForMore() : {
          previousHeight: document.documentElement.scrollHeight,
          atBottom: false
        };
        const result = {
          context,
          posts,
          isLoading,
          scrollHeight: scrollInfo.previousHeight,
          atBottom: scrollInfo.atBottom
        };
        sendResponse(result);
        return false;
      }
      if (message.type === "PASS2_FETCH_DETAIL") {
        void instagramAdapter.fetchPostDetail(message.url, message.shortcode).then((detail) => sendResponse(detail)).catch(
          (err) => sendResponse({
            shortcode: message.shortcode,
            url: message.url,
            accessible: false,
            error: err instanceof Error ? err.message : "Detail fetch error"
          })
        );
        return true;
      }
      return false;
    }
  );
})();
