import { primaryArtistKey, type Track } from "./types.ts";

// Fisher-Yates permutation followed by lightweight artist de-clustering so shuffle
// feels balanced (Spotify-style) while staying deterministic in the visible Up Next queue.
export function shuffleTracksSpaced(
  tracks: readonly Track[],
  anchorArtist?: string,
  rng: () => number = Math.random,
): Track[] {
  if (tracks.length <= 1) return [...tracks];

  const pool = [...tracks];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }

  const result: Track[] = [];
  let prevKey = anchorArtist ? primaryArtistKey(anchorArtist) : "";

  while (pool.length > 0) {
    let pickIdx = 0;
    if (prevKey) {
      const altIdx = pool.findIndex((t) => primaryArtistKey(t.artist) !== prevKey);
      if (altIdx >= 0) pickIdx = altIdx;
    }
    const [picked] = pool.splice(pickIdx, 1);
    if (!picked) break;
    result.push(picked);
    prevKey = primaryArtistKey(picked.artist);
  }

  return result;
}

export function clampManualQueueCount(
  queueLength: number,
  queueIndex: number,
  manualQueueCount: number,
): number {
  if (queueIndex < 0 || queueLength <= queueIndex + 1) return 0;
  const maxUpcoming = queueLength - queueIndex - 1;
  return Math.max(0, Math.min(maxUpcoming, Math.floor(manualQueueCount || 0)));
}

export function enableShuffleOnQueue(
  queue: readonly Track[],
  queueIndex: number,
  manualQueueCount: number,
  rng: () => number = Math.random,
): { queue: Track[]; unshuffledQueue: Track[]; manualQueueCount: number } {
  const safeManual = clampManualQueueCount(queue.length, queueIndex, manualQueueCount);
  if (queueIndex < 0 || queue.length <= 1) {
    return { queue: [...queue], unshuffledQueue: [...queue], manualQueueCount: safeManual };
  }

  const head = queue.slice(0, queueIndex + 1);
  const manual = queue.slice(queueIndex + 1, queueIndex + 1 + safeManual);
  const rest = queue.slice(queueIndex + 1 + safeManual);
  const anchorArtist = (manual[manual.length - 1] ?? head[head.length - 1])?.artist;
  const shuffledRest = shuffleTracksSpaced(rest, anchorArtist, rng);

  // Exclude manually queued tracks from the saved context snapshot so turning shuffle off never duplicates them
  return {
    queue: [...head, ...manual, ...shuffledRest],
    unshuffledQueue: [...head, ...rest],
    manualQueueCount: safeManual,
  };
}

export function disableShuffleOnQueue(
  queue: readonly Track[],
  queueIndex: number,
  manualQueueCount: number,
  unshuffledQueue: readonly Track[] | null | undefined,
): { queue: Track[]; manualQueueCount: number } {
  const safeManual = clampManualQueueCount(queue.length, queueIndex, manualQueueCount);
  if (queueIndex < 0 || !unshuffledQueue || unshuffledQueue.length === 0) {
    return { queue: [...queue], manualQueueCount: safeManual };
  }

  const head = queue.slice(0, queueIndex + 1);
  const manual = queue.slice(queueIndex + 1, queueIndex + 1 + safeManual);
  const rest = queue.slice(queueIndex + 1 + safeManual);
  if (rest.length <= 1) {
    return { queue: [...queue], manualQueueCount: safeManual };
  }

  const remainingById = new Map<string, Track>();
  for (const t of rest) {
    if (!remainingById.has(t.id)) remainingById.set(t.id, t);
  }

  const currentTrack = queue[queueIndex];
  const origCurIdx = currentTrack
    ? unshuffledQueue.findIndex((t) => t.id === currentTrack.id)
    : -1;

  const restored: Track[] = [];
  const takeFromOriginal = (start: number, end: number) => {
    for (let i = start; i < end; i++) {
      const cand = unshuffledQueue[i];
      if (!cand) continue;
      const match = remainingById.get(cand.id);
      if (match) {
        restored.push(match);
        remainingById.delete(cand.id);
      }
    }
  };

  if (origCurIdx >= 0) {
    takeFromOriginal(origCurIdx + 1, unshuffledQueue.length);
    takeFromOriginal(0, origCurIdx);
  } else {
    takeFromOriginal(0, unshuffledQueue.length);
  }

  // Keep any tracks appended while shuffled (such as Smart Radio tracks) after the context tracks
  for (const leftover of remainingById.values()) {
    restored.push(leftover);
  }

  return {
    queue: [...head, ...manual, ...restored],
    manualQueueCount: safeManual,
  };
}

export function insertManualQueueTrack(
  queue: readonly Track[],
  queueIndex: number,
  manualQueueCount: number,
  track: Track,
): { queue: Track[]; manualQueueCount: number } {
  const safeManual = clampManualQueueCount(queue.length, queueIndex, manualQueueCount);
  const manualStart = queueIndex + 1;
  const insertAt = manualStart + safeManual;

  // Avoid duplicate consecutive entries inside the manual "Next in queue" block
  for (let i = manualStart; i < insertAt; i++) {
    if (queue[i]?.id === track.id) {
      return { queue: [...queue], manualQueueCount: safeManual };
    }
  }

  const headAndManual = queue.slice(0, insertAt);
  // If the same song already sits later in the upcoming tail, promote it rather than playing it twice
  const tail = queue.slice(insertAt).filter((t) => t.id !== track.id);
  return {
    queue: [...headAndManual, track, ...tail],
    manualQueueCount: safeManual + 1,
  };
}
