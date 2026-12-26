"use strict";
(() => {
  // extension/app-bridge.ts
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) {
      return;
    }
    const data = event.data;
    if (!data || typeof data.type !== "string") return;
    if (data.type === "SECOND_BRAIN_PING") {
      window.postMessage(
        {
          type: "SECOND_BRAIN_PONG",
          version: chrome.runtime.getManifest().version
        },
        window.location.origin
      );
      return;
    }
    if (data.type === "SECOND_BRAIN_OPEN_IG_SYNC") {
      chrome.runtime.sendMessage(
        {
          type: "OPEN_SAVED_AND_START_SYNC",
          appUrl: window.location.origin
        },
        (response) => {
          const lastError = chrome.runtime.lastError?.message;
          window.postMessage(
            {
              type: "SECOND_BRAIN_IG_SYNC_ACK",
              ok: !lastError && Boolean(response?.ok),
              error: lastError ?? response?.error ?? null
            },
            window.location.origin
          );
        }
      );
    }
  });
})();
