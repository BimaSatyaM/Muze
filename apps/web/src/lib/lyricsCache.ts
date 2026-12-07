import type { LyricsData } from "@muze/core";

const DB_NAME = "muze-cache";
const DB_VERSION = 1;
const STORE = "lyrics";
const SCHEMA_VERSION = 2;
const TTL_WORD_MS = 14 * 24 * 60 * 60 * 1000;
const TTL_FALLBACK_MS = 45 * 60 * 1000;

interface CachedLyricsEntry {
  trackId: string;
  data: LyricsData;
  cachedAt: number;
  schemaVersion?: number;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "trackId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedLyrics(
  trackId: string,
  preferSpicy: boolean,
): Promise<LyricsData | null> {
  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(trackId);
      req.onsuccess = () => {
        const entry = req.result as CachedLyricsEntry | undefined;
        if (!entry) {
          resolve(null);
          return;
        }
        // Re-fetch pre-v2 fallback entries so songs previously stuck on line/plain upgrade to word sync
        if (entry.data.syncType !== "word" && entry.schemaVersion !== SCHEMA_VERSION) {
          resolve(null);
          return;
        }
        const ttl = entry.data.syncType === "word" ? TTL_WORD_MS : TTL_FALLBACK_MS;
        if (Date.now() - entry.cachedAt > ttl) {
          resolve(null);
          return;
        }
        // Let a user-provided Spicy Lyrics key upgrade non-Spicy cached lyrics
        if (preferSpicy && entry.data.provider !== "spicylyrics") {
          resolve(null);
          return;
        }
        resolve(entry.data);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedLyrics(trackId: string, data: LyricsData): Promise<void> {
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({
        trackId,
        data,
        cachedAt: Date.now(),
        schemaVersion: SCHEMA_VERSION,
      } satisfies CachedLyricsEntry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearLyricsCache(): Promise<void> {
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
