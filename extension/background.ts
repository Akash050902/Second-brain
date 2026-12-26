import type {
  AdapterPageContext,
  DetailedPostPayload,
  DiscoveredGridPost,
  Pass1StepResult,
  SinglePostCaptureResult,
} from "./adapters/types";

export interface ExtensionConfig {
  appUrl: string;
  pairingToken: string;
}

export type SyncStatus =
  | "idle"
  | "running"
  | "stopping"
  | "completed"
  | "stopped"
  | "error";

export interface SyncProgressState {
  status: SyncStatus;
  discoveredCount: number;
  detailedCount: number;
  failedCount: number;
  pendingCount: number;
  insertedCount: number;
  skippedDuplicatesCount: number;
  mediaDownloadedCount: number;
  mediaFailedCount: number;
  reachedEnd: boolean;
  collectionName: string | null;
  statusMessage: string;
  lastError: string | null;
  failedBatches: DiscoveredGridPost[][];
  failedDetails: DetailedPostPayload[];
  updatedAt: string;
}

const DEFAULT_APP_URL = "http://localhost:3000";
const BATCH_SIZE = 12;
const BASE_SCROLL_DELAY_MS = 1300;
const JITTER_MS = 350;
const LOADING_WAIT_MS = 1400;
const END_CONFIRM_THRESHOLD = 3;
const PASS2_CONCURRENCY = 6;
const PASS2_UPLOAD_CHUNK = 12;
const PASS2_BATCH_DELAY_MS = 250;
const PASS2_BATCH_JITTER_MS = 150;

const DEFAULT_STATE: SyncProgressState = {
  status: "idle",
  discoveredCount: 0,
  detailedCount: 0,
  failedCount: 0,
  pendingCount: 0,
  insertedCount: 0,
  skippedDuplicatesCount: 0,
  mediaDownloadedCount: 0,
  mediaFailedCount: 0,
  reachedEnd: false,
  collectionName: null,
  statusMessage: "Ready. Open your Instagram Saved page to begin.",
  lastError: null,
  failedBatches: [],
  failedDetails: [],
  updatedAt: new Date().toISOString(),
};

let stopRequested = false;
let syncLoopActive = false;
let navigationActive = false;
const sleepWaiters = new Set<() => void>();

function wakeAllSleepWaiters(): void {
  for (const wake of sleepWaiters) {
    wake();
  }
  sleepWaiters.clear();
}

function sleep(ms: number): Promise<void> {
  if (stopRequested) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sleepWaiters.delete(finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    sleepWaiters.add(finish);
  });
}

function jitteredDelay(base = BASE_SCROLL_DELAY_MS): number {
  return base + Math.floor(Math.random() * JITTER_MS);
}

function normalizeAppUrl(raw: string | undefined): string {
  const trimmed = (raw || DEFAULT_APP_URL).trim().replace(/\/+$/, "");
  return trimmed || DEFAULT_APP_URL;
}

async function getConfig(): Promise<ExtensionConfig> {
  const stored = await chrome.storage.local.get(["appUrl", "pairingToken"]);
  return {
    appUrl: normalizeAppUrl(stored.appUrl as string | undefined),
    pairingToken: ((stored.pairingToken as string | undefined) || "").trim(),
  };
}

async function saveConfig(config: Partial<ExtensionConfig>): Promise<ExtensionConfig> {
  const current = await getConfig();
  const next: ExtensionConfig = {
    appUrl: config.appUrl !== undefined ? normalizeAppUrl(config.appUrl) : current.appUrl,
    pairingToken:
      config.pairingToken !== undefined
        ? config.pairingToken.trim()
        : current.pairingToken,
  };
  await chrome.storage.local.set(next);
  return next;
}

async function getSyncState(): Promise<SyncProgressState> {
  const stored = await chrome.storage.local.get("syncState");
  const state = stored.syncState as SyncProgressState | undefined;
  if (!state) return { ...DEFAULT_STATE };
  return {
    ...DEFAULT_STATE,
    ...state,
    failedBatches: Array.isArray(state.failedBatches) ? state.failedBatches : [],
    failedDetails: Array.isArray(state.failedDetails) ? state.failedDetails : [],
  };
}

async function setSyncState(
  updater: Partial<SyncProgressState> | ((prev: SyncProgressState) => SyncProgressState)
): Promise<SyncProgressState> {
  const prev = await getSyncState();
  const next: SyncProgressState =
    typeof updater === "function"
      ? updater(prev)
      : {
          ...prev,
          ...updater,
          updatedAt: new Date().toISOString(),
        };
  next.updatedAt = new Date().toISOString();
  await chrome.storage.local.set({ syncState: next });
  return next;
}

async function findActiveInstagramTab(): Promise<chrome.tabs.Tab | null> {
  const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const active = activeTabs[0];
  if (active?.id && active.url && /^https:\/\/(www\.)?instagram\.com\//i.test(active.url)) {
    return active;
  }

  const igTabs = await chrome.tabs.query({
    url: ["https://www.instagram.com/*", "https://instagram.com/*"],
  });
  return igTabs.find((t) => typeof t.id === "number") ?? null;
}

async function ensureContentScriptAndGetContext(
  tabId: number
): Promise<AdapterPageContext | null> {
  try {
    return (await chrome.tabs.sendMessage(tabId, {
      type: "GET_PAGE_CONTEXT",
    })) as AdapterPageContext;
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["dist/content.js"],
      });
      return (await chrome.tabs.sendMessage(tabId, {
        type: "GET_PAGE_CONTEXT",
      })) as AdapterPageContext;
    } catch {
      return null;
    }
  }
}

interface IngestApiResponse {
  total: number;
  inserted: number;
  skipped_duplicates: number;
  failed: number;
  inserted_shortcodes?: string[];
  error?: string;
}

async function sendBatchToIngest(
  config: ExtensionConfig,
  posts: DiscoveredGridPost[]
): Promise<{
  ok: boolean;
  status: number;
  inserted: number;
  skippedDuplicates: number;
  failed: number;
  insertedShortcodes: string[];
  fatalAuthError?: boolean;
  error?: string;
}> {
  if (posts.length === 0) {
    return {
      ok: true,
      status: 200,
      inserted: 0,
      skippedDuplicates: 0,
      failed: 0,
      insertedShortcodes: [],
    };
  }

  try {
    const response = await fetch(`${config.appUrl}/api/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.pairingToken}`,
      },
      body: JSON.stringify({ posts }),
    });

    if (response.status === 401) {
      return {
        ok: false,
        status: 401,
        inserted: 0,
        skippedDuplicates: 0,
        failed: posts.length,
        insertedShortcodes: [],
        fatalAuthError: true,
        error: "Pairing token is invalid or revoked. Generate a new token in Settings.",
      };
    }

    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("Retry-After") || "5");
      await sleep(Math.min(Math.max(retryAfter, 2), 30) * 1000);
      const retryRes = await fetch(`${config.appUrl}/api/ingest`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.pairingToken}`,
        },
        body: JSON.stringify({ posts }),
      });
      if (!retryRes.ok) {
        const body = (await retryRes.json().catch(() => ({}))) as { error?: string };
        return {
          ok: false,
          status: retryRes.status,
          inserted: 0,
          skippedDuplicates: 0,
          failed: posts.length,
          insertedShortcodes: [],
          error: body.error || `Rate limited (HTTP ${retryRes.status})`,
        };
      }
      const data = (await retryRes.json()) as IngestApiResponse;
      return {
        ok: true,
        status: retryRes.status,
        inserted: data.inserted ?? 0,
        skippedDuplicates: data.skipped_duplicates ?? 0,
        failed: data.failed ?? 0,
        insertedShortcodes: data.inserted_shortcodes ?? [],
      };
    }

    const data = (await response.json().catch(() => ({}))) as Partial<IngestApiResponse>;
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        inserted: 0,
        skippedDuplicates: 0,
        failed: posts.length,
        insertedShortcodes: [],
        error: data.error || `Ingestion failed (HTTP ${response.status})`,
      };
    }

    return {
      ok: true,
      status: response.status,
      inserted: data.inserted ?? 0,
      skippedDuplicates: data.skipped_duplicates ?? 0,
      failed: data.failed ?? 0,
      insertedShortcodes: data.inserted_shortcodes ?? [],
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      inserted: 0,
      skippedDuplicates: 0,
      failed: posts.length,
      insertedShortcodes: [],
      error:
        err instanceof Error
          ? `Could not reach ${config.appUrl}: ${err.message}`
          : "Network error reaching ingestion API.",
    };
  }
}

interface PendingDetailPost {
  id: string;
  shortcode: string;
  url: string;
  post_type: string | null;
  status: string;
}

interface IngestDetailsResponse {
  total: number;
  updated: number;
  marked_failed: number;
  media_downloaded: number;
  media_failed: number;
  not_found: number;
  error?: string;
}

async function sendDetailsBatchToIngest(
  config: ExtensionConfig,
  details: DetailedPostPayload[]
): Promise<{
  ok: boolean;
  fatalAuthError?: boolean;
  updated: number;
  markedFailed: number;
  mediaDownloaded: number;
  mediaFailed: number;
  error?: string;
}> {
  if (details.length === 0) {
    return {
      ok: true,
      updated: 0,
      markedFailed: 0,
      mediaDownloaded: 0,
      mediaFailed: 0,
    };
  }

  try {
    const response = await fetch(`${config.appUrl}/api/ingest/details`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.pairingToken}`,
      },
      body: JSON.stringify({
        details: details.map((detail) => ({
          shortcode: detail.shortcode,
          url: detail.url,
          accessible: detail.accessible,
          error: detail.error ?? null,
          post_type: detail.post_type ?? null,
          author_handle: detail.author_handle ?? null,
          caption: detail.caption ?? null,
          saved_collection: detail.saved_collection ?? null,
          posted_at: detail.posted_at ?? null,
          media: detail.media ?? [],
          metadata: detail.metadata ?? {},
          download_media: true,
        })),
      }),
    });

    if (response.status === 401) {
      return {
        ok: false,
        fatalAuthError: true,
        updated: 0,
        markedFailed: 0,
        mediaDownloaded: 0,
        mediaFailed: 0,
        error: "Pairing token is invalid or revoked.",
      };
    }

    const data = (await response.json().catch(() => ({}))) as Partial<IngestDetailsResponse>;
    if (!response.ok) {
      return {
        ok: false,
        updated: 0,
        markedFailed: 0,
        mediaDownloaded: 0,
        mediaFailed: 0,
        error: data.error || `Detail upload failed (HTTP ${response.status})`,
      };
    }

    return {
      ok: true,
      updated: data.updated ?? 0,
      markedFailed: data.marked_failed ?? 0,
      mediaDownloaded: data.media_downloaded ?? 0,
      mediaFailed: data.media_failed ?? 0,
    };
  } catch (err) {
    return {
      ok: false,
      updated: 0,
      markedFailed: 0,
      mediaDownloaded: 0,
      mediaFailed: 0,
      error:
        err instanceof Error
          ? `Could not reach ${config.appUrl}: ${err.message}`
          : "Network error uploading details.",
    };
  }
}

async function sendDetailToIngest(
  config: ExtensionConfig,
  detail: DetailedPostPayload
) {
  return sendDetailsBatchToIngest(config, [detail]);
}

async function fetchAndUploadDetailsConcurrent(
  tabId: number,
  config: ExtensionConfig,
  targets: Array<{ shortcode: string; url: string }>,
  options: { trackRemaining?: boolean; labelPrefix?: string } = {}
): Promise<"ok" | "halted"> {
  let remaining = targets.length;

  for (let u = 0; u < targets.length; u += PASS2_UPLOAD_CHUNK) {
    if (stopRequested) return "ok";

    const uploadGroup = targets.slice(u, u + PASS2_UPLOAD_CHUNK);
    const groupDetails: DetailedPostPayload[] = [];

    for (let i = 0; i < uploadGroup.length; i += PASS2_CONCURRENCY) {
      if (stopRequested) break;

      const chunk = uploadGroup.slice(i, i + PASS2_CONCURRENCY);
      await setSyncState((prev) => ({
        ...prev,
        ...(options.trackRemaining ? { pendingCount: remaining } : {}),
        statusMessage: `${options.labelPrefix ?? "Capturing"} ${chunk.length} post(s) simultaneously (${prev.detailedCount} detailed)...`,
      }));

      const fetchedDetails = await Promise.all(
        chunk.map(async (target): Promise<DetailedPostPayload> => {
          try {
            return (await chrome.tabs.sendMessage(tabId, {
              type: "PASS2_FETCH_DETAIL",
              url: target.url,
              shortcode: target.shortcode,
            })) as DetailedPostPayload;
          } catch {
            return {
              shortcode: target.shortcode,
              url: target.url,
              accessible: false,
              error: "Tab communication lost during detail capture.",
            };
          }
        })
      );

      const blocked = fetchedDetails.find((d) => d.rateLimited || d.authBlocked);
      if (blocked) {
        const cleanPrefix = [
          ...groupDetails,
          ...fetchedDetails.filter((d) => !d.rateLimited && !d.authBlocked),
        ];
        if (cleanPrefix.length > 0) {
          await sendDetailsBatchToIngest(config, cleanPrefix);
        }
        await setSyncState({
          status: "error",
          ...(options.trackRemaining ? { pendingCount: remaining } : {}),
          lastError: blocked.error ?? "Instagram interrupted detail capture.",
          statusMessage: "Sync halted safely to protect your account.",
        });
        return "halted";
      }

      groupDetails.push(...fetchedDetails);

      if (!stopRequested && i + PASS2_CONCURRENCY < uploadGroup.length) {
        await sleep(
          PASS2_BATCH_DELAY_MS + Math.floor(Math.random() * PASS2_BATCH_JITTER_MS)
        );
      }
    }

    if (groupDetails.length === 0) {
      continue;
    }

    const uploadRes = await sendDetailsBatchToIngest(config, groupDetails);
    remaining = Math.max(0, remaining - groupDetails.length);

    if (uploadRes.fatalAuthError) {
      await setSyncState({
        status: "error",
        ...(options.trackRemaining ? { pendingCount: remaining } : {}),
        lastError: uploadRes.error ?? "Invalid pairing token.",
        statusMessage: "Sync stopped: invalid pairing token.",
      });
      return "halted";
    }

    if (!uploadRes.ok) {
      await setSyncState((prev) => ({
        ...prev,
        ...(options.trackRemaining ? { pendingCount: remaining } : {}),
        failedCount: prev.failedCount + groupDetails.length,
        failedDetails: [...prev.failedDetails, ...groupDetails],
        lastError: uploadRes.error ?? prev.lastError,
      }));
    } else {
      await setSyncState((prev) => ({
        ...prev,
        ...(options.trackRemaining ? { pendingCount: remaining } : {}),
        detailedCount: prev.detailedCount + uploadRes.updated,
        failedCount: prev.failedCount + uploadRes.markedFailed,
        mediaDownloadedCount:
          prev.mediaDownloadedCount + uploadRes.mediaDownloaded,
        mediaFailedCount: prev.mediaFailedCount + uploadRes.mediaFailed,
        statusMessage: `${options.labelPrefix ?? "Captured"} ${prev.detailedCount + uploadRes.updated} post(s) detailed...`,
      }));
    }

    if (!stopRequested && u + PASS2_UPLOAD_CHUNK < targets.length) {
      await sleep(
        PASS2_BATCH_DELAY_MS + Math.floor(Math.random() * PASS2_BATCH_JITTER_MS)
      );
    }
  }

  return "ok";
}

async function runPass1Sync(): Promise<void> {
  if (syncLoopActive) return;
  syncLoopActive = true;
  stopRequested = false;

  try {
    const config = await getConfig();
    if (!config.pairingToken) {
      await setSyncState({
        status: "error",
        lastError: "Missing pairing token. Paste your pairing token first.",
        statusMessage: "Pairing token required before syncing.",
      });
      return;
    }

    const tab = await findActiveInstagramTab();
    if (!tab?.id) {
      await setSyncState({
        status: "error",
        lastError: "No open instagram.com tab found.",
        statusMessage: "Open instagram.com and navigate to your Saved page.",
      });
      return;
    }

    const initialContext = await ensureContentScriptAndGetContext(tab.id);
    if (!initialContext) {
      await setSyncState({
        status: "error",
        lastError: "Could not connect to the Instagram tab. Reload the tab and try again.",
        statusMessage: "Unable to read Instagram tab.",
      });
      return;
    }

    if (!initialContext.isLoggedIn || initialContext.isBlockedOrRateLimited) {
      await setSyncState({
        status: "error",
        lastError:
          initialContext.blockReason ||
          "Instagram login or verification required in the browser.",
        statusMessage: "Login or verification required on Instagram.",
      });
      return;
    }

    if (!initialContext.isOnSavedPage) {
      // If user is on instagram.com (not Saved page) and posts already need Pass 2 details, run Pass 2 directly.
      const checkRes = await fetch(
        `${config.appUrl}/api/ingest/pending-details?limit=1`,
        { headers: { Authorization: `Bearer ${config.pairingToken}` } }
      ).catch(() => null);

      const checkJson = checkRes?.ok
        ? ((await checkRes.json().catch(() => ({}))) as { posts?: PendingDetailPost[] })
        : null;

      if (checkJson?.posts && checkJson.posts.length > 0) {
        await runPass2DetailsInternal(false);
        return;
      }

      await setSyncState({
        status: "error",
        lastError:
          "Please open your Instagram Saved page (e.g. instagram.com/your_username/saved/) before syncing.",
        statusMessage: "Navigate to your Instagram Saved page first.",
      });
      return;
    }

    const seenShortcodes = new Set<string>();
    const detailedInSession = new Set<string>();
    const knownPendingShortcodes = new Set<string>();

    // Preload any posts already in DB missing Pass 2 details so duplicates encountered on scroll still get enriched
    try {
      const preRes = await fetch(
        `${config.appUrl}/api/ingest/pending-details?limit=100`,
        { headers: { Authorization: `Bearer ${config.pairingToken}` } }
      );
      if (preRes.ok) {
        const preJson = (await preRes.json()) as { posts?: PendingDetailPost[] };
        for (const p of preJson.posts ?? []) {
          if (p.shortcode) knownPendingShortcodes.add(p.shortcode);
        }
      }
    } catch {
      // non-fatal
    }

    let pendingBuffer: DiscoveredGridPost[] = [];
    let consecutiveNoNew = 0;
    let lastScrollHeight = 0;
    let reachedEnd = false;

    async function enrichBatchInline(
      batchPosts: DiscoveredGridPost[],
      insertedShortcodes: string[]
    ): Promise<"ok" | "halted"> {
      const insertedSet = new Set(insertedShortcodes);
      const targets = batchPosts.filter(
        (p) =>
          !detailedInSession.has(p.shortcode) &&
          (insertedSet.has(p.shortcode) || knownPendingShortcodes.has(p.shortcode))
      );

      if (targets.length === 0) return "ok";

      for (const t of targets) {
        detailedInSession.add(t.shortcode);
        knownPendingShortcodes.delete(t.shortcode);
      }

      return fetchAndUploadDetailsConcurrent(tab!.id!, config, targets, {
        trackRemaining: false,
        labelPrefix: "Pass 2 (inline):",
      });
    }

    await setSyncState({
      status: "running",
      discoveredCount: 0,
      detailedCount: 0,
      failedCount: 0,
      pendingCount: 0,
      insertedCount: 0,
      skippedDuplicatesCount: 0,
      mediaDownloadedCount: 0,
      mediaFailedCount: 0,
      reachedEnd: false,
      collectionName: initialContext.collectionName,
      statusMessage: initialContext.collectionName
        ? `Pass 1: Reading saved collection "${initialContext.collectionName}"...`
        : "Pass 1: Reading Instagram Saved grid...",
      lastError: null,
      failedBatches: [],
      failedDetails: [],
    });

    while (!stopRequested) {
      let step: Pass1StepResult;
      try {
        step = (await chrome.tabs.sendMessage(tab.id, {
          type: "PASS1_EXTRACT_AND_SCROLL",
          scroll: true,
        })) as Pass1StepResult;
      } catch {
        await setSyncState({
          status: "error",
          lastError: "Lost connection to the Instagram tab during sync.",
          statusMessage: "Tab closed or navigated away during sync.",
        });
        return;
      }

      if (step.context.isBlockedOrRateLimited || !step.context.isLoggedIn) {
        if (pendingBuffer.length > 0 && !stopRequested) {
          const flushRes = await sendBatchToIngest(config, pendingBuffer);
          await setSyncState((prev) => ({
            ...prev,
            pendingCount: Math.max(0, prev.pendingCount - pendingBuffer.length),
            insertedCount: prev.insertedCount + flushRes.inserted,
            skippedDuplicatesCount:
              prev.skippedDuplicatesCount + flushRes.skippedDuplicates,
            failedCount:
              prev.failedCount + (flushRes.ok ? flushRes.failed : pendingBuffer.length),
            failedBatches: flushRes.ok
              ? prev.failedBatches
              : [...prev.failedBatches, pendingBuffer],
          }));
          pendingBuffer = [];
        }

        await setSyncState({
          status: "error",
          lastError:
            step.context.blockReason ||
            "Instagram interrupted access or logged out.",
          statusMessage: "Sync halted safely due to Instagram access prompt.",
        });
        return;
      }

      if (!step.context.isOnSavedPage) {
        await setSyncState({
          status: "stopped",
          lastError: "Navigated away from the Instagram Saved page.",
          statusMessage: "Sync stopped because tab left the Saved page.",
          reachedEnd: false,
        });
        return;
      }

      let newlyDiscoveredInStep = 0;
      for (const post of step.posts) {
        if (!seenShortcodes.has(post.shortcode)) {
          seenShortcodes.add(post.shortcode);
          pendingBuffer.push(post);
          newlyDiscoveredInStep += 1;
        }
      }

      await setSyncState((prev) => ({
        ...prev,
        discoveredCount: seenShortcodes.size,
        pendingCount: pendingBuffer.length,
        collectionName: step.context.collectionName ?? prev.collectionName,
        statusMessage: `Pass 1: Scanning grid... ${seenShortcodes.size} post(s) discovered.`,
      }));

      while (pendingBuffer.length >= BATCH_SIZE && !stopRequested) {
        const batch = pendingBuffer.slice(0, BATCH_SIZE);
        pendingBuffer = pendingBuffer.slice(BATCH_SIZE);

        const res = await sendBatchToIngest(config, batch);
        if (res.fatalAuthError) {
          await setSyncState((prev) => ({
            ...prev,
            status: "error",
            pendingCount: pendingBuffer.length,
            failedCount: prev.failedCount + batch.length,
            failedBatches: [...prev.failedBatches, batch],
            lastError: res.error ?? "Authentication failed",
            statusMessage: "Sync stopped: invalid pairing token.",
          }));
          return;
        }

        await setSyncState((prev) => ({
          ...prev,
          pendingCount: pendingBuffer.length,
          insertedCount: prev.insertedCount + res.inserted,
          skippedDuplicatesCount:
            prev.skippedDuplicatesCount + res.skippedDuplicates,
          failedCount: prev.failedCount + (res.ok ? res.failed : batch.length),
          failedBatches: res.ok
            ? prev.failedBatches
            : [...prev.failedBatches, batch],
          lastError: res.ok ? prev.lastError : res.error ?? prev.lastError,
        }));

        if (res.ok && !stopRequested) {
          const inlineStatus = await enrichBatchInline(batch, res.insertedShortcodes);
          if (inlineStatus === "halted") return;
        }
      }

      if (stopRequested) break;

      if (step.isLoading) {
        consecutiveNoNew = 0;
        await sleep(LOADING_WAIT_MS);
        continue;
      }

      const heightUnchanged = step.scrollHeight === lastScrollHeight;
      lastScrollHeight = step.scrollHeight;

      if (newlyDiscoveredInStep === 0 && step.atBottom && heightUnchanged) {
        consecutiveNoNew += 1;
      } else if (newlyDiscoveredInStep > 0 || !heightUnchanged) {
        consecutiveNoNew = 0;
      } else {
        consecutiveNoNew += 1;
      }

      if (consecutiveNoNew >= END_CONFIRM_THRESHOLD) {
        reachedEnd = true;
        break;
      }

      await sleep(jitteredDelay());
    }

    if (pendingBuffer.length > 0 && !stopRequested) {
      const batch = pendingBuffer;
      pendingBuffer = [];
      const res = await sendBatchToIngest(config, batch);

      if (res.fatalAuthError) {
        await setSyncState((prev) => ({
          ...prev,
          status: "error",
          pendingCount: 0,
          failedCount: prev.failedCount + batch.length,
          failedBatches: [...prev.failedBatches, batch],
          lastError: res.error ?? "Authentication failed",
          statusMessage: "Sync stopped: invalid pairing token.",
        }));
        return;
      }

      await setSyncState((prev) => ({
        ...prev,
        pendingCount: 0,
        insertedCount: prev.insertedCount + res.inserted,
        skippedDuplicatesCount:
          prev.skippedDuplicatesCount + res.skippedDuplicates,
        failedCount: prev.failedCount + (res.ok ? res.failed : batch.length),
        failedBatches: res.ok
          ? prev.failedBatches
          : [...prev.failedBatches, batch],
        lastError: res.ok ? prev.lastError : res.error ?? prev.lastError,
      }));

      if (res.ok && !stopRequested) {
        const inlineStatus = await enrichBatchInline(batch, res.insertedShortcodes);
        if (inlineStatus === "halted") return;
      }
    }

    if (stopRequested) {
      await setSyncState((prev) => ({
        ...prev,
        status: "stopped",
        reachedEnd: false,
        pendingCount: 0,
        statusMessage: `Pass 1 stopped by user. Discovered ${prev.discoveredCount} post(s) (end of collection not verified).`,
      }));
      return;
    }

    await setSyncState((prev) => ({
      ...prev,
      reachedEnd,
      pendingCount: 0,
      statusMessage: `Pass 1 finished (${prev.discoveredCount} discovered). Starting Pass 2 for authors, captions & media...`,
    }));

    // Automatically chain Pass 2 so clicking "Sync Saved Posts" captures authors, captions, and media too.
    await runPass2DetailsInternal(true);
  } finally {
    syncLoopActive = false;
    stopRequested = false;
  }
}

async function runPass2DetailsSync(): Promise<void> {
  if (syncLoopActive) return;
  syncLoopActive = true;
  stopRequested = false;

  try {
    await runPass2DetailsInternal(false);
  } finally {
    syncLoopActive = false;
    stopRequested = false;
  }
}

async function runPass2DetailsInternal(fromPass1: boolean): Promise<void> {
  const config = await getConfig();
  if (!config.pairingToken) {
    await setSyncState({
      status: "error",
      lastError: "Missing pairing token. Paste your pairing token first.",
      statusMessage: "Pairing token required before syncing details.",
    });
    return;
  }

  const tab = await findActiveInstagramTab();
  if (!tab?.id) {
    await setSyncState({
      status: "error",
      lastError: "No open instagram.com tab found. Open instagram.com in Chrome first.",
      statusMessage: "Open instagram.com before running Pass 2.",
    });
    return;
  }

  const context = await ensureContentScriptAndGetContext(tab.id);
  if (!context || !context.isLoggedIn || context.isBlockedOrRateLimited) {
    await setSyncState({
      status: "error",
      lastError:
        context?.blockReason ||
        "Could not access logged-in Instagram tab. Sign in manually first.",
      statusMessage: "Instagram login or verification required.",
    });
    return;
  }

  await setSyncState({
    status: "running",
    lastError: null,
    statusMessage: "Pass 2: Fetching posts needing captions & media...",
  });

  const attemptedShortcodes = new Set<string>();
  let anyProcessed = false;

  while (!stopRequested) {
    const pendingRes = await fetch(
      `${config.appUrl}/api/ingest/pending-details?limit=50`,
      {
        headers: {
          Authorization: `Bearer ${config.pairingToken}`,
        },
      }
    );

    if (pendingRes.status === 401) {
      await setSyncState({
        status: "error",
        lastError: "Pairing token is invalid or revoked.",
        statusMessage: "Pass 2 stopped: invalid pairing token.",
      });
      return;
    }

    if (!pendingRes.ok) {
      await setSyncState({
        status: "error",
        lastError: `Failed to fetch pending posts (HTTP ${pendingRes.status}).`,
        statusMessage: "Could not load posts needing detail.",
      });
      return;
    }

    const pendingJson = (await pendingRes.json()) as {
      posts?: PendingDetailPost[];
    };
    const queue = (pendingJson.posts ?? []).filter(
      (p) => Boolean(p.shortcode) && !attemptedShortcodes.has(p.shortcode)
    );

    if (queue.length === 0) {
      if (!anyProcessed) {
        await setSyncState((prev) => ({
          ...prev,
          status: prev.failedBatches.length > 0 ? "error" : "completed",
          pendingCount: 0,
          statusMessage: fromPass1
            ? `Sync finished: ${prev.discoveredCount} discovered (${prev.insertedCount} new, ${prev.skippedDuplicatesCount} duplicates). All posts already detailed.`
            : "Pass 2: No posts currently need detail capture.",
        }));
        return;
      }
      break;
    }

    anyProcessed = true;
    for (const item of queue) {
      attemptedShortcodes.add(item.shortcode);
    }

    const batchStatus = await fetchAndUploadDetailsConcurrent(tab.id, config, queue, {
      trackRemaining: true,
      labelPrefix: "Pass 2:",
    });
    if (batchStatus === "halted") return;
  }

  await setSyncState((prev) => ({
    ...prev,
    status: stopRequested
      ? "stopped"
      : prev.failedBatches.length > 0 || prev.failedDetails.length > 0
      ? "error"
      : "completed",
    pendingCount: 0,
    statusMessage: stopRequested
      ? `Pass 2 stopped by user. ${prev.detailedCount} post(s) detailed.`
      : `Pass 2 finished: ${prev.detailedCount} detailed, ${prev.mediaDownloadedCount} media stored (${prev.mediaFailedCount} media failed).`,
  }));
}

async function retryFailedBatches(): Promise<SyncProgressState> {
  const config = await getConfig();
  const state = await getSyncState();

  if (!config.pairingToken) {
    return setSyncState({
      status: "error",
      lastError: "Missing pairing token.",
      statusMessage: "Enter a pairing token before retrying failed items.",
    });
  }

  if (state.failedBatches.length === 0 && state.failedDetails.length === 0) {
    return setSyncState({
      statusMessage: "No failed items to retry.",
    });
  }

  const remainingFailedBatches: DiscoveredGridPost[][] = [];
  const remainingFailedDetails: DetailedPostPayload[] = [];
  let recoveredInserted = 0;
  let recoveredSkipped = 0;
  let recoveredDetailed = 0;
  let recoveredMediaDl = 0;
  let recoveredMediaFail = 0;
  let stillFailedCount = 0;
  let lastError: string | null = null;

  await setSyncState({
    status: "running",
    statusMessage: "Retrying failed Pass 1 & Pass 2 items...",
  });

  for (const batch of state.failedBatches) {
    const res = await sendBatchToIngest(config, batch);
    if (res.ok) {
      recoveredInserted += res.inserted;
      recoveredSkipped += res.skippedDuplicates;
    } else {
      remainingFailedBatches.push(batch);
      stillFailedCount += batch.length;
      lastError = res.error ?? "Retry failed";
      if (res.fatalAuthError) break;
    }
  }

  for (const detail of state.failedDetails) {
    const res = await sendDetailToIngest(config, detail);
    if (res.ok) {
      recoveredDetailed += res.updated;
      recoveredMediaDl += res.mediaDownloaded;
      recoveredMediaFail += res.mediaFailed;
    } else {
      remainingFailedDetails.push(detail);
      stillFailedCount += 1;
      lastError = res.error ?? "Detail retry failed";
      if (res.fatalAuthError) break;
    }
  }

  return setSyncState((prev) => ({
    ...prev,
    status:
      remainingFailedBatches.length > 0 || remainingFailedDetails.length > 0
        ? "error"
        : "completed",
    insertedCount: prev.insertedCount + recoveredInserted,
    skippedDuplicatesCount: prev.skippedDuplicatesCount + recoveredSkipped,
    detailedCount: prev.detailedCount + recoveredDetailed,
    mediaDownloadedCount: prev.mediaDownloadedCount + recoveredMediaDl,
    mediaFailedCount: prev.mediaFailedCount + recoveredMediaFail,
    failedCount: stillFailedCount,
    failedBatches: remainingFailedBatches,
    failedDetails: remainingFailedDetails,
    lastError,
    statusMessage:
      stillFailedCount === 0
        ? "All failed items retried successfully."
        : `${stillFailedCount} item(s) still failed.`,
  }));
}

async function detectActiveTabPlatform(): Promise<{
  platform: string;
  url: string;
  title: string;
  supportedForQuickSave: boolean;
} | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab?.url) return null;
  let host = "";
  try {
    host = new URL(tab.url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }

  let platform = "web";
  if (host === "instagram.com" || host === "m.instagram.com") platform = "instagram";
  else if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
    platform = "youtube";
  } else if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") {
    platform = "x";
  } else if (host === "reddit.com" || host === "old.reddit.com") {
    platform = "reddit";
  } else if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    platform = "linkedin";
  }

  return {
    platform,
    url: tab.url,
    title: tab.title || tab.url,
    supportedForQuickSave: platform !== "web",
  };
}

async function saveCurrentActiveTabPost(collectionOverride?: string): Promise<{
  ok: boolean;
  message: string;
}> {
  const config = await getConfig();
  if (!config.pairingToken) {
    return {
      ok: false,
      message: "Save your Pairing Token above first.",
    };
  }

  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab?.id || !tab.url) {
    return { ok: false, message: "No active browser tab found." };
  }

  let capture: SinglePostCaptureResult | null = null;
  try {
    capture = (await chrome.tabs.sendMessage(tab.id, {
      type: "CAPTURE_CURRENT_POST",
    })) as SinglePostCaptureResult;
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["dist/content.js"],
      });
      capture = (await chrome.tabs.sendMessage(tab.id, {
        type: "CAPTURE_CURRENT_POST",
      })) as SinglePostCaptureResult;
    } catch {
      capture = null;
    }
  }

  if (!capture || !capture.supported) {
    return {
      ok: false,
      message:
        capture?.error ||
        "Open a post on YouTube, X, Reddit, LinkedIn, or Instagram to capture it.",
    };
  }

  const payload = {
    posts: [
      {
        shortcode: capture.shortcode,
        source_platform: capture.source_platform,
        url: capture.url,
        post_type: capture.post_type ?? null,
        author_handle: capture.author_handle ?? null,
        caption: capture.caption ?? null,
        posted_at: capture.posted_at ?? null,
        saved_collection:
          collectionOverride?.trim() || capture.saved_collection || null,
        thumbnail_url: capture.thumbnail_url ?? null,
        media: capture.media,
        status: "captured",
        metadata: capture.metadata ?? {},
      },
    ],
  };

  const res = await fetch(`${config.appUrl}/api/ingest`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.pairingToken}`,
    },
    body: JSON.stringify(payload),
  });

  const json = (await res.json().catch(() => ({}))) as IngestApiResponse;
  if (!res.ok) {
    return {
      ok: false,
      message: json.error || `Ingest failed (HTTP ${res.status})`,
    };
  }

  if ((json.inserted ?? 0) > 0) {
    return {
      ok: true,
      message: `Saved ${capture.source_platform} post to Second Brain!`,
    };
  }
  if ((json.skipped_duplicates ?? 0) > 0) {
    return {
      ok: true,
      message: `Already in your Second Brain (${capture.source_platform} duplicate skipped).`,
    };
  }
  return { ok: false, message: "Post could not be ingested." };
}

async function waitForTabComplete(
  tabId: number,
  timeoutMs = 15000
): Promise<void> {
  if (stopRequested) return;
  const existing = await chrome.tabs.get(tabId).catch(() => null);
  if (existing?.status === "complete") return;

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      sleepWaiters.delete(finish);
      resolve();
    };
    const onUpdated = (
      updatedId: number,
      changeInfo: { status?: string }
    ) => {
      if (updatedId === tabId && changeInfo.status === "complete") {
        finish();
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    sleepWaiters.add(finish);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function resolveSavedUrlOnTab(tabId: number): Promise<string | null> {
  try {
    await ensureContentScriptAndGetContext(tabId);
    const res = (await chrome.tabs.sendMessage(tabId, {
      type: "RESOLVE_SAVED_URL",
    })) as { savedUrl?: string | null } | undefined;
    return res?.savedUrl ?? null;
  } catch {
    return null;
  }
}

async function navigateTabToMySaved(): Promise<{
  tabId: number;
  resolved: boolean;
} | null> {
  const existingTab = await findActiveInstagramTab();
  const tab = existingTab?.id
    ? await chrome.tabs.update(existingTab.id, { active: true })
    : await chrome.tabs.create({
        url: "https://www.instagram.com/",
        active: true,
      });

  if (!tab?.id) return null;

  if (typeof tab.windowId === "number") {
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }

  await waitForTabComplete(tab.id);
  await sleep(1000);

  let savedUrl: string | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (stopRequested) return { tabId: tab.id, resolved: false };
    savedUrl = await resolveSavedUrlOnTab(tab.id);
    if (savedUrl) break;
    await sleep(600);
  }

  if (!savedUrl || stopRequested) {
    return { tabId: tab.id, resolved: false };
  }

  const currentTab = await chrome.tabs.get(tab.id).catch(() => null);
  if (
    !currentTab?.url ||
    currentTab.url.replace(/\/+$/, "") !== savedUrl.replace(/\/+$/, "")
  ) {
    await chrome.tabs.update(tab.id, { url: savedUrl, active: true });
    await waitForTabComplete(tab.id);
    await sleep(1200);
  }

  return { tabId: tab.id, resolved: true };
}

async function openSavedAndStartSync(): Promise<void> {
  if (syncLoopActive || navigationActive) return;
  navigationActive = true;
  stopRequested = false;

  try {
    await setSyncState({
      status: "running",
      lastError: null,
      statusMessage: "Opening your Instagram Saved tab...",
    });

    const nav = await navigateTabToMySaved();
    if (stopRequested) {
      await setSyncState({
        status: "stopped",
        statusMessage: "Sync stopped by user.",
      });
      return;
    }

    if (!nav) {
      await setSyncState({
        status: "error",
        lastError: "Could not open an Instagram tab.",
        statusMessage: "Failed to open Instagram.",
      });
      return;
    }

    if (!nav.resolved) {
      await setSyncState({
        status: "error",
        lastError:
          "Could not detect your Instagram username. Log into Instagram, open your profile → Saved tab, and click Sync again.",
        statusMessage: "Please log into Instagram and open your Saved tab.",
      });
      return;
    }

    for (let attempt = 0; attempt < 6; attempt++) {
      if (stopRequested) {
        await setSyncState({
          status: "stopped",
          statusMessage: "Sync stopped by user.",
        });
        return;
      }
      const context = await ensureContentScriptAndGetContext(nav.tabId);
      if (
        context &&
        (!context.isLoggedIn ||
          context.isBlockedOrRateLimited ||
          context.isOnSavedPage)
      ) {
        break;
      }
      await sleep(600);
    }

    if (stopRequested) {
      await setSyncState({
        status: "stopped",
        statusMessage: "Sync stopped by user.",
      });
      return;
    }

    navigationActive = false;
    await runPass1Sync();
  } finally {
    navigationActive = false;
  }
}

type PopupMessage =
  | { type: "GET_CONFIG" }
  | { type: "SAVE_CONFIG"; appUrl?: string; pairingToken?: string }
  | { type: "GET_SYNC_STATUS" }
  | { type: "SAVE_CURRENT_TAB_POST"; collection?: string }
  | { type: "OPEN_SAVED_PAGE" }
  | { type: "OPEN_SAVED_AND_START_SYNC"; appUrl?: string }
  | { type: "START_SYNC" }
  | { type: "START_PASS2" }
  | { type: "STOP_SYNC" }
  | { type: "RETRY_FAILED" }
  | { type: "RESET_PROGRESS" };

chrome.runtime.onMessage.addListener(
  (
    message: PopupMessage,
    _sender,
    sendResponse: (response: unknown) => void
  ) => {
    void (async () => {
      try {
        switch (message.type) {
          case "GET_CONFIG": {
            const config = await getConfig();
            sendResponse({
              appUrl: config.appUrl,
              hasToken: Boolean(config.pairingToken),
              tokenPreview: config.pairingToken
                ? `${config.pairingToken.slice(0, 12)}...${config.pairingToken.slice(-4)}`
                : null,
            });
            break;
          }
          case "SAVE_CONFIG": {
            const saved = await saveConfig({
              appUrl: message.appUrl,
              pairingToken: message.pairingToken,
            });
            sendResponse({
              ok: true,
              appUrl: saved.appUrl,
              hasToken: Boolean(saved.pairingToken),
              tokenPreview: saved.pairingToken
                ? `${saved.pairingToken.slice(0, 12)}...${saved.pairingToken.slice(-4)}`
                : null,
            });
            break;
          }
          case "GET_SYNC_STATUS": {
            const state = await getSyncState();
            const [tab, activeTabInfo] = await Promise.all([
              findActiveInstagramTab(),
              detectActiveTabPlatform(),
            ]);
            const context = tab?.id
              ? await ensureContentScriptAndGetContext(tab.id)
              : null;
            sendResponse({ state, pageContext: context, activeTabInfo });
            break;
          }
          case "SAVE_CURRENT_TAB_POST": {
            const result = await saveCurrentActiveTabPost(message.collection);
            sendResponse(result);
            break;
          }
          case "OPEN_SAVED_PAGE": {
            void navigateTabToMySaved();
            sendResponse({ ok: true });
            break;
          }
          case "OPEN_SAVED_AND_START_SYNC": {
            if (message.appUrl) {
              const currentConfig = await getConfig();
              if (
                currentConfig.appUrl === DEFAULT_APP_URL &&
                normalizeAppUrl(message.appUrl) !== DEFAULT_APP_URL
              ) {
                await saveConfig({ appUrl: message.appUrl });
              }
            }
            void openSavedAndStartSync();
            sendResponse({ ok: true });
            break;
          }
          case "START_SYNC": {
            void runPass1Sync();
            const state = await getSyncState();
            sendResponse({ ok: true, state });
            break;
          }
          case "START_PASS2": {
            void runPass2DetailsSync();
            const state = await getSyncState();
            sendResponse({ ok: true, state });
            break;
          }
          case "STOP_SYNC": {
            stopRequested = true;
            wakeAllSleepWaiters();
            if (!syncLoopActive && !navigationActive) {
              const state = await setSyncState((prev) => ({
                ...prev,
                status: "stopped",
                statusMessage: "Sync stopped.",
              }));
              sendResponse({ ok: true, state });
              break;
            }
            const state = await setSyncState((prev) => ({
              ...prev,
              status: prev.status === "running" ? "stopping" : prev.status,
              statusMessage: "Stopping sync immediately...",
            }));
            sendResponse({ ok: true, state });
            break;
          }
          case "RETRY_FAILED": {
            const state = await retryFailedBatches();
            sendResponse({ ok: true, state });
            break;
          }
          case "RESET_PROGRESS": {
            if (!syncLoopActive) {
              const state = await setSyncState({ ...DEFAULT_STATE });
              sendResponse({ ok: true, state });
            } else {
              sendResponse({ ok: false, error: "Stop active sync before resetting." });
            }
            break;
          }
        }
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Extension error",
        });
      }
    })();
    return true;
  }
);
