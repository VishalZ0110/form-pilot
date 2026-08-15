// Messaging helper for content scripts to talk to the background service worker.
// Content scripts run in the page origin, so they cannot access the extension's
// IndexedDB directly — they message background for file blobs/settings.

import type { StoredFile } from "../types";

export async function requestFileBlob(label: string): Promise<StoredFile | null> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: "GET_FILE_BLOB", label }, (resp) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        if (resp && resp.type === "FILE_BLOB") resolve(resp.file ?? null);
        else resolve(null);
      });
    } catch {
      resolve(null);
    }
  });
}
