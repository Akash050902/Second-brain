import type { AdapterPageContext } from "./adapters/types";
import type { SyncProgressState } from "./background";

const statusBadge = document.getElementById("status-badge") as HTMLSpanElement;
const pairingForm = document.getElementById("pairing-form") as HTMLFormElement;
const pairingSummary = document.getElementById("pairing-summary") as HTMLDivElement;
const togglePairingBtn = document.getElementById("toggle-pairing-btn") as HTMLButtonElement;
const appUrlInput = document.getElementById("app-url") as HTMLInputElement;
const pairingTokenInput = document.getElementById("pairing-token") as HTMLInputElement;

const openSavedBtn = document.getElementById("open-saved-btn") as HTMLButtonElement;
const pageContextText = document.getElementById("page-context-text") as HTMLParagraphElement;
const collectionPill = document.getElementById("collection-pill") as HTMLSpanElement;

const platformPill = document.getElementById("platform-pill") as HTMLSpanElement;
const quickSaveHint = document.getElementById("quick-save-hint") as HTMLParagraphElement;
const quickCollectionInput = document.getElementById("quick-collection-input") as HTMLInputElement;
const saveCurrentBtn = document.getElementById("save-current-btn") as HTMLButtonElement;
const quickSaveResult = document.getElementById("quick-save-result") as HTMLParagraphElement;

const metricDiscovered = document.getElementById("metric-discovered") as HTMLElement;
const metricDetailed = document.getElementById("metric-detailed") as HTMLElement;
const metricFailed = document.getElementById("metric-failed") as HTMLElement;
const metricPending = document.getElementById("metric-pending") as HTMLElement;

const ingestSummary = document.getElementById("ingest-summary") as HTMLParagraphElement;
const statusMessage = document.getElementById("status-message") as HTMLParagraphElement;
const errorBox = document.getElementById("error-box") as HTMLParagraphElement;

const startBtn = document.getElementById("start-btn") as HTMLButtonElement;
const stopBtn = document.getElementById("stop-btn") as HTMLButtonElement;
const retryBtn = document.getElementById("retry-btn") as HTMLButtonElement;
const viewLibraryBtn = document.getElementById("view-library-btn") as HTMLButtonElement;
const resetBtn = document.getElementById("reset-btn") as HTMLButtonElement;

let currentAppUrl = "http://localhost:3000";
let hasToken = false;
let pairingExpanded = true;

function sendBg<T>(message: Record<string, unknown>): Promise<T> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response: T) => {
      resolve(response);
    });
  });
}

function renderConfig(cfg: {
  appUrl: string;
  hasToken: boolean;
  tokenPreview: string | null;
}) {
  currentAppUrl = cfg.appUrl;
  hasToken = cfg.hasToken;
  appUrlInput.value = cfg.appUrl;

  if (cfg.hasToken && !pairingExpanded) {
    pairingForm.classList.add("hidden");
    pairingSummary.classList.remove("hidden");
    pairingSummary.textContent = `Paired with ${cfg.appUrl} (${cfg.tokenPreview ?? "token saved"})`;
    togglePairingBtn.textContent = "Edit";
  } else {
    pairingForm.classList.remove("hidden");
    pairingSummary.classList.add("hidden");
    togglePairingBtn.textContent = cfg.hasToken ? "Hide" : "";
  }
}

function renderContext(ctx: AdapterPageContext | null) {
  if (!ctx) {
    pageContextText.textContent =
      "No Instagram tab detected. Click 'Open Saved' to open your Instagram Saved page.";
    return;
  }
  if (!ctx.supportedHost) {
    pageContextText.textContent =
      "Active tab is not on instagram.com. Click 'Open Saved' to navigate there.";
    return;
  }
  if (ctx.isBlockedOrRateLimited) {
    pageContextText.textContent =
      ctx.blockReason ?? "Instagram security or rate-limit prompt detected.";
    return;
  }
  if (!ctx.isLoggedIn) {
    pageContextText.textContent =
      ctx.blockReason ?? "Log in to Instagram in this browser first.";
    return;
  }
  if (!ctx.isOnSavedPage) {
    pageContextText.textContent =
      "On Instagram. Open Saved page for new posts, or click Sync Saved Posts to fetch pending details.";
    return;
  }

  pageContextText.textContent = ctx.collectionName
    ? `Ready on Saved collection: "${ctx.collectionName}"`
    : "Ready on Instagram Saved (All Posts).";
}

function renderSyncState(state: SyncProgressState) {
  statusBadge.textContent = state.status;
  statusBadge.className = `badge badge-${state.status}`;

  metricDiscovered.textContent = String(state.discoveredCount);
  metricDetailed.textContent = String(state.detailedCount);
  metricFailed.textContent = String(state.failedCount);
  metricPending.textContent = String(state.pendingCount);

  if (state.collectionName) {
    collectionPill.textContent = state.collectionName;
    collectionPill.classList.remove("hidden");
  } else {
    collectionPill.classList.add("hidden");
  }

  const parts: string[] = [];
  if (state.insertedCount > 0 || state.skippedDuplicatesCount > 0) {
    parts.push(`${state.insertedCount} new · ${state.skippedDuplicatesCount} dupes`);
  }
  if (state.mediaDownloadedCount > 0 || state.mediaFailedCount > 0) {
    parts.push(`${state.mediaDownloadedCount} media stored · ${state.mediaFailedCount} failed`);
  }
  ingestSummary.textContent = parts.join(" | ");

  statusMessage.textContent = state.statusMessage;

  if (state.lastError) {
    errorBox.textContent = state.lastError;
    errorBox.classList.remove("hidden");
  } else {
    errorBox.classList.add("hidden");
  }

  const isRunning = state.status === "running" || state.status === "stopping";
  startBtn.classList.toggle("hidden", isRunning);
  startBtn.disabled = !hasToken || isRunning;

  stopBtn.classList.toggle("hidden", !isRunning);
  stopBtn.disabled = state.status === "stopping";

  const hasFailed =
    (state.failedBatches.length > 0 || state.failedDetails.length > 0) &&
    !isRunning;
  retryBtn.classList.toggle("hidden", !hasFailed);
  resetBtn.disabled = isRunning;
}

function renderActiveTabInfo(
  info: {
    platform: string;
    url: string;
    title: string;
    supportedForQuickSave: boolean;
  } | null
) {
  if (!info) {
    platformPill.textContent = "none";
    saveCurrentBtn.disabled = !hasToken;
    return;
  }
  platformPill.textContent = info.platform.toUpperCase();
  if (info.supportedForQuickSave) {
    quickSaveHint.textContent = `Ready on ${info.platform}: ${info.title.slice(0, 58)}`;
    saveCurrentBtn.disabled = !hasToken;
  } else {
    quickSaveHint.textContent =
      "Open a post on YouTube, X, Reddit, LinkedIn, or Instagram to quick-save.";
    saveCurrentBtn.disabled = true;
  }
}

async function refreshAll() {
  const cfg = await sendBg<{
    appUrl: string;
    hasToken: boolean;
    tokenPreview: string | null;
  }>({ type: "GET_CONFIG" });

  if (cfg.hasToken && pairingTokenInput.value === "") {
    pairingExpanded = false;
  }
  renderConfig(cfg);

  const statusRes = await sendBg<{
    state: SyncProgressState;
    pageContext: AdapterPageContext | null;
    activeTabInfo?: {
      platform: string;
      url: string;
      title: string;
      supportedForQuickSave: boolean;
    } | null;
  }>({ type: "GET_SYNC_STATUS" });

  if (statusRes?.state) {
    renderSyncState(statusRes.state);
  }
  renderContext(statusRes?.pageContext ?? null);
  renderActiveTabInfo(statusRes?.activeTabInfo ?? null);
}

togglePairingBtn.addEventListener("click", async () => {
  pairingExpanded = !pairingExpanded;
  const cfg = await sendBg<{
    appUrl: string;
    hasToken: boolean;
    tokenPreview: string | null;
  }>({ type: "GET_CONFIG" });
  renderConfig(cfg);
});

pairingForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload: Record<string, unknown> = {
    type: "SAVE_CONFIG",
    appUrl: appUrlInput.value,
  };
  if (pairingTokenInput.value.trim()) {
    payload.pairingToken = pairingTokenInput.value.trim();
  }

  const res = await sendBg<{
    appUrl: string;
    hasToken: boolean;
    tokenPreview: string | null;
  }>(payload);

  pairingTokenInput.value = "";
  pairingExpanded = !res.hasToken;
  renderConfig(res);
  await refreshAll();
});

saveCurrentBtn.addEventListener("click", async () => {
  saveCurrentBtn.disabled = true;
  quickSaveResult.classList.add("hidden");
  const res = await sendBg<{ ok: boolean; message: string }>({
    type: "SAVE_CURRENT_TAB_POST",
    collection: quickCollectionInput.value.trim() || undefined,
  });
  quickSaveResult.textContent = res.message;
  quickSaveResult.classList.remove("hidden");
  quickSaveResult.style.color = res.ok ? "#15803d" : "#b91c1c";
  saveCurrentBtn.disabled = false;
});

openSavedBtn.addEventListener("click", async () => {
  await sendBg({ type: "OPEN_SAVED_PAGE" });
  setTimeout(() => void refreshAll(), 600);
});

startBtn.addEventListener("click", async () => {
  await sendBg({ type: "START_SYNC" });
  await refreshAll();
});

stopBtn.addEventListener("click", async () => {
  await sendBg({ type: "STOP_SYNC" });
  await refreshAll();
});

retryBtn.addEventListener("click", async () => {
  await sendBg({ type: "RETRY_FAILED" });
  await refreshAll();
});

resetBtn.addEventListener("click", async () => {
  await sendBg({ type: "RESET_PROGRESS" });
  await refreshAll();
});

viewLibraryBtn.addEventListener("click", () => {
  chrome.tabs.create({ url: `${currentAppUrl}/`, active: true });
});

void refreshAll();
setInterval(() => {
  void sendBg<{
    state: SyncProgressState;
    pageContext: AdapterPageContext | null;
    activeTabInfo?: {
      platform: string;
      url: string;
      title: string;
      supportedForQuickSave: boolean;
    } | null;
  }>({ type: "GET_SYNC_STATUS" }).then((res) => {
    if (res?.state) renderSyncState(res.state);
    renderContext(res?.pageContext ?? null);
    renderActiveTabInfo(res?.activeTabInfo ?? null);
  });
}, 1500);
