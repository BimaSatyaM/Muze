import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  DEFAULT_AUDIO_QUALITY,
  clampManualQueueCount,
  disableShuffleOnQueue,
  enableShuffleOnQueue,
  insertManualQueueTrack,
  normalizeAudioQuality,
  normalizeSeasonalTheme,
  primaryArtistKey,
  requiresYtMusicAccount,
  resolveActiveSeason,
  selectTasteSeeds,
  shuffleTracksSpaced,
  upgradeThumbnailUrl,
  type ActiveSeason,
  type AudioQuality,
  type Playlist,
  type SeasonalTheme,
  type Track,
  type YtMusicAccountProfile,
  type YtMusicLibrarySync,
} from "@muze/core";

export { resolveActiveSeason, type ActiveSeason, type AudioQuality, type SeasonalTheme };

export type RepeatMode = "off" | "all" | "one";
export type ThemeMode = "dark" | "light";
export type PaletteFamily = "terracotta" | "periwinkle" | "sage" | "frost";
export type FullscreenBgMode = "video" | "cover";
export type QueueContextKind =
  | "playlist"
  | "remote-playlist"
  | "album"
  | "artist"
  | "liked"
  | "mix";

export interface QueueContext {
  name: string;
  kind?: QueueContextKind;
  playlistId?: string;
  remotePlaylistId?: string;
  albumId?: string;
  artistId?: string;
  subtitle?: string;
  thumbnailUrl?: string;
  to?: string;
}

export interface RecentCollection {
  id: string;
  kind: "playlist" | "remote-playlist" | "album" | "artist" | "liked";
  title: string;
  subtitle?: string;
  thumbnailUrl: string;
  to: string;
  playlistId?: string;
  remotePlaylistId?: string;
  albumId?: string;
}

export interface ForYouSnapshot {
  seeds: string[];
  exclude: string[];
  updatedAt: number;
  refreshCount?: number;
}

interface PlayerState {
  queue: Track[];
  queueIndex: number;
  manualQueueCount: number;
  unshuffledQueue: Track[] | null;
  queueContext: QueueContext | null;
  currentTrack: Track | null;
  isPlaying: boolean;
  isLoading: boolean;
  error: string | null;
  volume: number;
  shuffle: boolean;
  repeat: RepeatMode;
  autoplay: boolean;
  nowPlayingOpen: boolean;
  fullscreenLyricsOpen: boolean;
  immersiveFullscreenOpen: boolean;
  accountModalOpen: boolean;

  likedTracks: Track[];
  recentlyPlayed: Track[];
  recentCollections: RecentCollection[];
  playlists: Playlist[];
  recentSearches: string[];
  trackPlayCounts: Record<string, number>;
  artistPlayCounts: Record<string, number>;
  forYouSnapshot: ForYouSnapshot | null;
  palette: PaletteFamily;
  theme: ThemeMode;
  seasonalTheme: SeasonalTheme;
  reduceGlass: boolean;
  fullscreenBgMode: FullscreenBgMode;
  audioQuality: AudioQuality;
  discordRpcEnabled: boolean;
  ytMusicSignedIn: boolean;
  ytMusicAccount: YtMusicAccountProfile | null;
  ytMusicLastSyncedAt: number | null;
  spicyLyricsKey: string;
  lastSeenVersion: string | null;
  hideChangelogOnLaunch: boolean;
  whatsNewOpen: boolean;

  playTrack: (track: Track, queue?: Track[], context?: QueueContext | null) => void;
  playQueue: (tracks: Track[], options?: { shuffle?: boolean; context?: QueueContext | null }) => void;
  playQueueIndex: (index: number) => void;
  addToQueue: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  moveQueueItem: (fromIndex: number, toIndex: number) => void;
  clearUpcomingQueue: () => void;
  appendRadioTracks: (seedTrackId: string, tracks: Track[]) => void;
  pruneUpcomingTracks: (trackIds: string[]) => void;
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  nextTrack: () => void;
  prevTrack: () => void;
  setVolume: (volume: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setAutoplay: (autoplay: boolean) => void;
  setNowPlayingOpen: (open: boolean) => void;
  toggleNowPlaying: () => void;
  setFullscreenLyricsOpen: (open: boolean) => void;
  toggleFullscreenLyrics: () => void;
  setImmersiveFullscreenOpen: (open: boolean) => void;
  toggleImmersiveFullscreen: () => void;
  setAccountModalOpen: (open: boolean) => void;
  toggleLike: (track: Track) => void;
  createPlaylist: (name: string) => string;
  importPlaylist: (name: string, tracks: Track[], coverUrl?: string) => string;
  updatePlaylist: (id: string, patch: { name?: string; coverUrl?: string | null }) => void;
  deletePlaylist: (id: string) => void;
  addTrackToPlaylist: (playlistId: string, track: Track) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  addRecentSearch: (query: string) => void;
  removeRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
  clearRecentlyPlayed: () => void;
  refreshForYouSnapshot: (force?: boolean, extraExcludeIds?: readonly string[]) => void;
  setPalette: (palette: PaletteFamily) => void;
  setTheme: (theme: ThemeMode) => void;
  setSeasonalTheme: (seasonalTheme: SeasonalTheme) => void;
  setReduceGlass: (reduce: boolean) => void;
  setFullscreenBgMode: (mode: FullscreenBgMode) => void;
  setAudioQuality: (quality: AudioQuality) => void;
  setDiscordRpcEnabled: (enabled: boolean) => void;
  setYtMusicAuth: (signedIn: boolean, account?: YtMusicAccountProfile | null) => void;
  mergeYtMusicLibrary: (sync: YtMusicLibrarySync) => { addedLikes: number; syncedPlaylists: number };
  setSpicyLyricsKey: (key: string) => void;
  setHideChangelogOnLaunch: (hide: boolean) => void;
  setWhatsNewOpen: (open: boolean) => void;
  markVersionSeen: (version: string) => void;
}

function makePlaylistId(): string {
  return `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeTrack(track: Track): Track {
  const hd = upgradeThumbnailUrl(track.thumbnailUrl);
  return hd === track.thumbnailUrl ? track : { ...track, thumbnailUrl: hd };
}

function collectionFromContext(
  context: QueueContext | null | undefined,
  fallbackThumb: string,
): RecentCollection | null {
  if (!context || !context.name) return null;
  const thumb = upgradeThumbnailUrl(context.thumbnailUrl || fallbackThumb);

  if (context.remotePlaylistId) {
    return {
      id: `remote-playlist:${context.remotePlaylistId}`,
      kind: "remote-playlist",
      title: context.name,
      ...(context.subtitle ? { subtitle: context.subtitle } : {}),
      thumbnailUrl: thumb,
      to: context.to ?? `/playlist/${encodeURIComponent(context.remotePlaylistId)}`,
      remotePlaylistId: context.remotePlaylistId,
    };
  }
  if (context.playlistId) {
    return {
      id: `playlist:${context.playlistId}`,
      kind: "playlist",
      title: context.name,
      ...(context.subtitle ? { subtitle: context.subtitle } : {}),
      thumbnailUrl: thumb,
      to: context.to ?? `/library?playlist=${encodeURIComponent(context.playlistId)}`,
      playlistId: context.playlistId,
    };
  }
  if (context.albumId) {
    return {
      id: `album:${context.albumId}`,
      kind: "album",
      title: context.name,
      ...(context.subtitle ? { subtitle: context.subtitle } : {}),
      thumbnailUrl: thumb,
      to: context.to ?? `/album/${encodeURIComponent(context.albumId)}`,
      albumId: context.albumId,
    };
  }
  if (context.kind === "liked") {
    return {
      id: "liked",
      kind: "liked",
      title: "Liked songs",
      thumbnailUrl: "",
      to: context.to ?? "/library?tab=liked",
    };
  }
  return null;
}

const FOR_YOU_REFRESH_MS = 30 * 60 * 1000;
const MAX_TRACK_COUNTS = 150;
const MAX_ARTIST_COUNTS = 100;

function bumpBoundedCount(
  counts: Readonly<Record<string, number>>,
  key: string,
  maxEntries: number,
  delta = 1,
): Record<string, number> {
  if (!key) return { ...counts };
  const next: Record<string, number> = { ...counts, [key]: (counts[key] ?? 0) + delta };
  const keys = Object.keys(next);
  if (keys.length <= maxEntries) return next;
  const trimmed = keys
    .sort((a, b) => (next[b] ?? 0) - (next[a] ?? 0))
    .slice(0, maxEntries);
  const out: Record<string, number> = {};
  for (const k of trimmed) {
    out[k] = next[k]!;
  }
  return out;
}

function recordTastePlay(
  trackPlayCounts: Readonly<Record<string, number>>,
  artistPlayCounts: Readonly<Record<string, number>>,
  track: Track,
): { trackPlayCounts: Record<string, number>; artistPlayCounts: Record<string, number> } {
  const nextTracks = track.sourceId
    ? bumpBoundedCount(trackPlayCounts, track.sourceId, MAX_TRACK_COUNTS)
    : { ...trackPlayCounts };
  const artistKey = primaryArtistKey(track.artist);
  const nextArtists = artistKey
    ? bumpBoundedCount(artistPlayCounts, artistKey, MAX_ARTIST_COUNTS)
    : { ...artistPlayCounts };
  return { trackPlayCounts: nextTracks, artistPlayCounts: nextArtists };
}

function computeForYouSnapshot(
  input: {
    recentlyPlayed: readonly Track[];
    likedTracks: readonly Track[];
    playlists: readonly Playlist[];
    trackPlayCounts: Readonly<Record<string, number>>;
    artistPlayCounts: Readonly<Record<string, number>>;
  },
  options?: { extraExcludeIds?: readonly string[]; refreshCount?: number },
): ForYouSnapshot | null {
  const playlistTracks = input.playlists.flatMap((p) => p.tracks);
  const topPool = selectTasteSeeds(
    {
      recentlyPlayed: input.recentlyPlayed,
      likedTracks: input.likedTracks,
      playlistTracks,
      trackPlayCounts: input.trackPlayCounts,
      artistPlayCounts: input.artistPlayCounts,
    },
    8,
  );
  if (topPool.length === 0) return null;

  const step = options?.refreshCount ?? 0;
  let seeds: string[];
  if (step > 0 && topPool.length > 5) {
    const anchors = topPool.slice(0, 3);
    const rotating = topPool.slice(3);
    const picked: string[] = [];
    for (let i = 0; i < Math.min(2, rotating.length); i++) {
      picked.push(rotating[(step + i) % rotating.length]!);
    }
    seeds = [...anchors, ...picked];
  } else if (step > 0 && topPool.length > 1) {
    const offset = step % topPool.length;
    seeds = [...topPool.slice(offset), ...topPool.slice(0, offset)].slice(0, 5);
  } else {
    seeds = topPool.slice(0, 5);
  }

  const exclude = Array.from(
    new Set([
      ...seeds,
      ...(options?.extraExcludeIds ?? []).slice(0, 8).filter(Boolean),
      ...input.recentlyPlayed
        .slice(0, 10)
        .map((t) => t.sourceId)
        .filter(Boolean),
    ]),
  ).slice(0, 24);
  return { seeds, exclude, updatedAt: Date.now(), refreshCount: step };
}

function syncBrowserFullscreen(open: boolean): void {
  const tauri = (
    globalThis as typeof globalThis & {
      __TAURI_INTERNALS__?: {
        invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
      };
    }
  ).__TAURI_INTERNALS__;
  if (typeof tauri?.invoke === "function") {
    void tauri.invoke("plugin:window|set_fullscreen", { label: "main", value: open }).catch(() => {});
    return;
  }
  if (typeof document === "undefined") return;
  if (open) {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    }
  } else if (document.fullscreenElement) {
    void document.exitFullscreen?.().catch(() => {});
  }
}

// shortcut: localStorage holds Phase 1 local library (~5MB cap); upgrade to IndexedDB when playlists grow and offline caching starts
export const usePlayerStore = create<PlayerState>()(
  persist(
    (set, get) => ({
      queue: [],
      queueIndex: -1,
      manualQueueCount: 0,
      unshuffledQueue: null,
      queueContext: null,
      currentTrack: null,
      isPlaying: false,
      isLoading: false,
      error: null,
      volume: 0.75,
      shuffle: false,
      repeat: "off",
      autoplay: true,
      nowPlayingOpen: false,
      fullscreenLyricsOpen: false,
      immersiveFullscreenOpen: false,
      accountModalOpen: false,

      likedTracks: [],
      recentlyPlayed: [],
      recentCollections: [],
      playlists: [],
      recentSearches: [],
      trackPlayCounts: {},
      artistPlayCounts: {},
      forYouSnapshot: null,
      palette: "frost",
      theme: "dark",
      seasonalTheme: "off",
      reduceGlass: false,
      fullscreenBgMode: "video",
      audioQuality: DEFAULT_AUDIO_QUALITY,
      discordRpcEnabled: true,
      ytMusicSignedIn: false,
      ytMusicAccount: null,
      ytMusicLastSyncedAt: null,
      spicyLyricsKey: "",
      lastSeenVersion: null,
      hideChangelogOnLaunch: false,
      whatsNewOpen: false,

      playTrack: (rawTrack, queue, context) => {
        const track = normalizeTrack(rawTrack);
        const state = get();
        const baseQueue = (queue && queue.length > 0 ? queue : [track]).map(normalizeTrack);
        let nextQueue = baseQueue;
        let idx = Math.max(
          0,
          baseQueue.findIndex((t) => t.id === track.id),
        );
        let unshuffledQueue: Track[] | null = null;

        // When shuffle is already active, put the chosen song first and deterministically shuffle the rest
        if (state.shuffle && baseQueue.length > 2) {
          const rest = baseQueue.filter((_, i) => i !== idx);
          nextQueue = [track, ...shuffleTracksSpaced(rest, track.artist)];
          idx = 0;
          unshuffledQueue = baseQueue;
        }

        const recent = [
          track,
          ...state.recentlyPlayed.filter((t) => t.id !== track.id),
        ].slice(0, 50);
        const collection = collectionFromContext(context, track.thumbnailUrl);
        const recentCollections = collection
          ? [collection, ...state.recentCollections.filter((c) => c.id !== collection.id)].slice(0, 12)
          : state.recentCollections;
        const { trackPlayCounts, artistPlayCounts } = recordTastePlay(
          state.trackPlayCounts,
          state.artistPlayCounts,
          track,
        );
        const forYouSnapshot =
          state.forYouSnapshot && state.forYouSnapshot.seeds.length > 0
            ? state.forYouSnapshot
            : computeForYouSnapshot({
                recentlyPlayed: recent,
                likedTracks: state.likedTracks,
                playlists: state.playlists,
                trackPlayCounts,
                artistPlayCounts,
              });

        set({
          queue: nextQueue,
          queueIndex: idx,
          manualQueueCount: 0,
          unshuffledQueue,
          queueContext: context ?? null,
          currentTrack: track,
          isPlaying: true,
          isLoading: true,
          error: null,
          recentlyPlayed: recent,
          recentCollections,
          trackPlayCounts,
          artistPlayCounts,
          forYouSnapshot,
        });
      },

      playQueue: (tracks, options) => {
        if (tracks.length === 0) return;
        const shouldShuffle = options?.shuffle ?? get().shuffle;
        const idx = shouldShuffle ? Math.floor(Math.random() * tracks.length) : 0;
        const startTrack = tracks[idx];
        if (!startTrack) return;
        set({ shuffle: shouldShuffle });
        get().playTrack(startTrack, tracks, options?.context ?? null);
      },

      playQueueIndex: (index) => {
        const state = get();
        const target = state.queue[index];
        if (!target) return;
        const safeManual = clampManualQueueCount(
          state.queue.length,
          state.queueIndex,
          state.manualQueueCount,
        );
        const nextManual =
          index > state.queueIndex ? Math.max(0, safeManual - (index - state.queueIndex)) : 0;
        const recent = [
          target,
          ...state.recentlyPlayed.filter((t) => t.id !== target.id),
        ].slice(0, 50);
        const { trackPlayCounts, artistPlayCounts } = recordTastePlay(
          state.trackPlayCounts,
          state.artistPlayCounts,
          target,
        );
        set({
          queueIndex: index,
          manualQueueCount: nextManual,
          currentTrack: target,
          isPlaying: true,
          isLoading: true,
          error: null,
          recentlyPlayed: recent,
          trackPlayCounts,
          artistPlayCounts,
        });
      },

      addToQueue: (rawTrack) =>
        set((s) => {
          const track = normalizeTrack(rawTrack);
          if (!s.currentTrack) {
            const recent = [track, ...s.recentlyPlayed.filter((t) => t.id !== track.id)].slice(0, 50);
            const { trackPlayCounts, artistPlayCounts } = recordTastePlay(
              s.trackPlayCounts,
              s.artistPlayCounts,
              track,
            );
            const forYouSnapshot =
              s.forYouSnapshot && s.forYouSnapshot.seeds.length > 0
                ? s.forYouSnapshot
                : computeForYouSnapshot({
                    recentlyPlayed: recent,
                    likedTracks: s.likedTracks,
                    playlists: s.playlists,
                    trackPlayCounts,
                    artistPlayCounts,
                  });
            return {
              queue: [track],
              queueIndex: 0,
              manualQueueCount: 0,
              unshuffledQueue: null,
              currentTrack: track,
              isPlaying: true,
              isLoading: true,
              error: null,
              recentlyPlayed: recent,
              trackPlayCounts,
              artistPlayCounts,
              forYouSnapshot,
            };
          }
          const inserted = insertManualQueueTrack(
            s.queue,
            s.queueIndex,
            s.manualQueueCount,
            track,
          );
          return {
            queue: inserted.queue,
            manualQueueCount: inserted.manualQueueCount,
          };
        }),

      removeFromQueue: (index) =>
        set((s) => {
          if (index < 0 || index >= s.queue.length) return s;
          const safeManual = clampManualQueueCount(
            s.queue.length,
            s.queueIndex,
            s.manualQueueCount,
          );
          const nextQueue = s.queue.filter((_, idx) => idx !== index);
          const removedFromManual = index > s.queueIndex && index <= s.queueIndex + safeManual;
          const nextManual = removedFromManual ? Math.max(0, safeManual - 1) : safeManual;

          if (index < s.queueIndex) {
            return {
              queue: nextQueue,
              queueIndex: s.queueIndex - 1,
              manualQueueCount: nextManual,
            };
          }
          if (index === s.queueIndex) {
            if (nextQueue.length === 0) {
              return {
                queue: [],
                queueIndex: -1,
                manualQueueCount: 0,
                unshuffledQueue: null,
                queueContext: null,
                currentTrack: null,
                isPlaying: false,
                isLoading: false,
              };
            }
            const nextIdx = Math.min(index, nextQueue.length - 1);
            const nextTrack = nextQueue[nextIdx];
            const consumedManual = nextIdx === index && safeManual > 0;
            return {
              queue: nextQueue,
              queueIndex: nextIdx,
              manualQueueCount: consumedManual ? Math.max(0, safeManual - 1) : 0,
              currentTrack: nextTrack,
              isPlaying: true,
              isLoading: true,
              error: null,
            };
          }
          return { queue: nextQueue, manualQueueCount: nextManual };
        }),

      moveQueueItem: (fromIndex, toIndex) =>
        set((s) => {
          const len = s.queue.length;
          if (fromIndex < 0 || fromIndex >= len || toIndex < 0 || toIndex >= len || fromIndex === toIndex) {
            return s;
          }
          const safeManual = clampManualQueueCount(len, s.queueIndex, s.manualQueueCount);
          const manualEnd = s.queueIndex + safeManual;
          const nextQueue = [...s.queue];
          const [moved] = nextQueue.splice(fromIndex, 1);
          nextQueue.splice(toIndex, 0, moved);

          let nextQueueIndex = s.queueIndex;
          if (s.queueIndex === fromIndex) {
            nextQueueIndex = toIndex;
          } else if (fromIndex < s.queueIndex && toIndex >= s.queueIndex) {
            nextQueueIndex = s.queueIndex - 1;
          } else if (fromIndex > s.queueIndex && toIndex <= s.queueIndex) {
            nextQueueIndex = s.queueIndex + 1;
          }

          let nextManual = safeManual;
          const fromInManual = fromIndex > s.queueIndex && fromIndex <= manualEnd;
          const toInManual = toIndex > s.queueIndex && toIndex <= manualEnd;
          if (fromInManual && !toInManual) {
            nextManual = Math.max(0, safeManual - 1);
          } else if (!fromInManual && toInManual) {
            nextManual = safeManual + 1;
          }

          return {
            queue: nextQueue,
            queueIndex: nextQueueIndex,
            manualQueueCount: clampManualQueueCount(nextQueue.length, nextQueueIndex, nextManual),
          };
        }),

      clearUpcomingQueue: () =>
        set((s) => ({
          queue: s.queueIndex >= 0 ? s.queue.slice(0, s.queueIndex + 1) : [],
          manualQueueCount: 0,
          unshuffledQueue: null,
        })),

      appendRadioTracks: (seedTrackId, tracks) =>
        set((s) => {
          if (s.currentTrack?.id !== seedTrackId || tracks.length === 0) return s;
          const seen = new Set(s.queue.map((t) => t.id));
          const additions = tracks.map(normalizeTrack).filter((t) => !seen.has(t.id));
          if (additions.length === 0) return s;
          return { queue: [...s.queue, ...additions] };
        }),

      pruneUpcomingTracks: (trackIds) =>
        set((s) => {
          if (s.queueIndex < 0 || trackIds.length === 0) return s;
          const drop = new Set(trackIds);
          const safeManual = clampManualQueueCount(
            s.queue.length,
            s.queueIndex,
            s.manualQueueCount,
          );
          const protectedEnd = s.queueIndex + 1 + safeManual;
          const head = s.queue.slice(0, protectedEnd);
          const tail = s.queue.slice(protectedEnd).filter((t) => !drop.has(t.id));
          if (tail.length === s.queue.length - head.length) return s;
          return { queue: [...head, ...tail] };
        }),

      togglePlay: () => {
        if (!get().currentTrack) return;
        set((s) => ({ isPlaying: !s.isPlaying, error: s.isPlaying ? s.error : null }));
      },

      setPlaying: (isPlaying) => set({ isPlaying }),
      setLoading: (isLoading) => set({ isLoading }),
      setError: (error) => set({ error, isLoading: false, isPlaying: false }),

      nextTrack: () => {
        const { queue, queueIndex, manualQueueCount, shuffle, repeat, currentTrack } = get();
        if (queue.length === 0) return;

        const safeManual = clampManualQueueCount(queue.length, queueIndex, manualQueueCount);
        let nextQueue = queue;
        let nextIdx = queueIndex + 1;
        let nextManual = Math.max(0, safeManual - 1);

        if (nextIdx >= queue.length) {
          if (repeat === "all") {
            nextIdx = 0;
            nextManual = 0;
            if (shuffle && queue.length > 1) {
              nextQueue = shuffleTracksSpaced(queue, currentTrack?.artist);
            }
          } else {
            set({ isPlaying: false });
            return;
          }
        }

        const next = nextQueue[nextIdx];
        if (!next) return;
        const state = get();
        const recent = [
          next,
          ...state.recentlyPlayed.filter((t) => t.id !== next.id),
        ].slice(0, 50);
        const { trackPlayCounts, artistPlayCounts } = recordTastePlay(
          state.trackPlayCounts,
          state.artistPlayCounts,
          next,
        );
        set({
          queue: nextQueue,
          queueIndex: nextIdx,
          manualQueueCount: nextManual,
          currentTrack: next,
          isPlaying: true,
          isLoading: true,
          error: null,
          recentlyPlayed: recent,
          trackPlayCounts,
          artistPlayCounts,
        });
      },

      prevTrack: () => {
        const { queue, queueIndex } = get();
        if (queue.length === 0) return;
        const prevIdx = queueIndex > 0 ? queueIndex - 1 : queue.length - 1;
        const prev = queue[prevIdx];
        if (!prev) return;
        set({
          queueIndex: prevIdx,
          manualQueueCount: 0,
          currentTrack: prev,
          isPlaying: true,
          isLoading: true,
          error: null,
        });
      },

      setVolume: (volume) => set({ volume: Math.min(1, Math.max(0, volume)) }),
      toggleShuffle: () =>
        set((s) => {
          if (!s.shuffle) {
            const shuffled = enableShuffleOnQueue(s.queue, s.queueIndex, s.manualQueueCount);
            return {
              shuffle: true,
              queue: shuffled.queue,
              unshuffledQueue: shuffled.unshuffledQueue,
              manualQueueCount: shuffled.manualQueueCount,
            };
          }
          const restored = disableShuffleOnQueue(
            s.queue,
            s.queueIndex,
            s.manualQueueCount,
            s.unshuffledQueue,
          );
          return {
            shuffle: false,
            queue: restored.queue,
            unshuffledQueue: null,
            manualQueueCount: restored.manualQueueCount,
          };
        }),
      cycleRepeat: () =>
        set((s) => ({
          repeat: s.repeat === "off" ? "all" : s.repeat === "all" ? "one" : "off",
        })),
      setAutoplay: (autoplay) => set({ autoplay }),
      setNowPlayingOpen: (nowPlayingOpen) => set({ nowPlayingOpen }),
      toggleNowPlaying: () => set((s) => ({ nowPlayingOpen: !s.nowPlayingOpen })),
      setFullscreenLyricsOpen: (fullscreenLyricsOpen) => set({ fullscreenLyricsOpen }),
      toggleFullscreenLyrics: () => set((s) => ({ fullscreenLyricsOpen: !s.fullscreenLyricsOpen })),
      setImmersiveFullscreenOpen: (immersiveFullscreenOpen) => {
        syncBrowserFullscreen(immersiveFullscreenOpen);
        set({ immersiveFullscreenOpen });
      },
      toggleImmersiveFullscreen: () => {
        const next = !get().immersiveFullscreenOpen;
        syncBrowserFullscreen(next);
        set({ immersiveFullscreenOpen: next });
      },
      setAccountModalOpen: (accountModalOpen) => set({ accountModalOpen }),

      toggleLike: (rawTrack) =>
        set((s) => {
          const track = normalizeTrack(rawTrack);
          const exists = s.likedTracks.some((t) => t.id === track.id);
          const likedTracks = exists
            ? s.likedTracks.filter((t) => t.id !== track.id)
            : [track, ...s.likedTracks];
          const forYouSnapshot =
            s.forYouSnapshot && s.forYouSnapshot.seeds.length > 0
              ? s.forYouSnapshot
              : computeForYouSnapshot({
                  recentlyPlayed: s.recentlyPlayed,
                  likedTracks,
                  playlists: s.playlists,
                  trackPlayCounts: s.trackPlayCounts,
                  artistPlayCounts: s.artistPlayCounts,
                });
          return { likedTracks, forYouSnapshot };
        }),

      createPlaylist: (name) => {
        const trimmed = name.trim();
        const id = makePlaylistId();
        const now = Date.now();
        set((s) => ({
          playlists: [
            { id, name: trimmed || "Untitled playlist", tracks: [], createdAt: now, updatedAt: now },
            ...s.playlists,
          ],
        }));
        return id;
      },

      importPlaylist: (name, rawTracks, coverUrl) => {
        const trimmed = name.trim();
        const id = makePlaylistId();
        const now = Date.now();
        const seen = new Set<string>();
        const tracks: Track[] = [];
        for (const raw of rawTracks) {
          const normalized = normalizeTrack(raw);
          if (!normalized.sourceId || seen.has(normalized.id)) continue;
          seen.add(normalized.id);
          tracks.push(normalized);
        }
        set((s) => {
          const playlists = [
            {
              id,
              name: trimmed || "Imported playlist",
              ...(coverUrl?.trim() ? { coverUrl: coverUrl.trim() } : {}),
              tracks,
              createdAt: now,
              updatedAt: now,
            },
            ...s.playlists,
          ];
          // Lightly warm artist affinity from imported playlists so Trending For You and radio adapt immediately
          let nextArtistCounts = s.artistPlayCounts;
          const seenArtists = new Set<string>();
          for (const track of tracks) {
            const key = primaryArtistKey(track.artist);
            if (!key || seenArtists.has(key)) continue;
            seenArtists.add(key);
            nextArtistCounts = bumpBoundedCount(nextArtistCounts, key, MAX_ARTIST_COUNTS, 1);
            if (seenArtists.size >= 30) break;
          }
          const forYouSnapshot =
            s.forYouSnapshot && s.forYouSnapshot.seeds.length > 0
              ? s.forYouSnapshot
              : computeForYouSnapshot({
                  recentlyPlayed: s.recentlyPlayed,
                  likedTracks: s.likedTracks,
                  playlists,
                  trackPlayCounts: s.trackPlayCounts,
                  artistPlayCounts: nextArtistCounts,
                });
          return { playlists, artistPlayCounts: nextArtistCounts, forYouSnapshot };
        });
        return id;
      },

      deletePlaylist: (id) =>
        set((s) => ({
          playlists: s.playlists.filter((p) => p.id !== id),
          recentCollections: s.recentCollections.filter((c) => c.playlistId !== id),
          queueContext: s.queueContext?.playlistId === id ? null : s.queueContext,
        })),

      updatePlaylist: (id, patch) =>
        set((s) => {
          let updatedPlaylist: Playlist | undefined;
          const playlists = s.playlists.map((p) => {
            if (p.id !== id) return p;
            const nextName = patch.name !== undefined ? patch.name.trim() || p.name : p.name;
            const nextCoverUrl =
              patch.coverUrl === undefined
                ? p.coverUrl
                : patch.coverUrl === null
                  ? undefined
                  : patch.coverUrl;
            updatedPlaylist = {
              ...p,
              name: nextName,
              coverUrl: nextCoverUrl,
              updatedAt: Date.now(),
            };
            return updatedPlaylist;
          });
          if (!updatedPlaylist || s.queueContext?.playlistId !== id) {
            return { playlists };
          }
          const nextThumb = updatedPlaylist.coverUrl || updatedPlaylist.tracks[0]?.thumbnailUrl;
          return {
            playlists,
            queueContext: {
              ...s.queueContext,
              name: updatedPlaylist.name,
              ...(nextThumb ? { thumbnailUrl: nextThumb } : { thumbnailUrl: undefined }),
            },
          };
        }),

      addTrackToPlaylist: (playlistId, rawTrack) =>
        set((s) => {
          const track = normalizeTrack(rawTrack);
          return {
            playlists: s.playlists.map((p) => {
              if (p.id !== playlistId) return p;
              if (p.tracks.some((t) => t.id === track.id)) return p;
              return { ...p, tracks: [...p.tracks, track], updatedAt: Date.now() };
            }),
          };
        }),

      removeTrackFromPlaylist: (playlistId, trackId) =>
        set((s) => ({
          playlists: s.playlists.map((p) => {
            if (p.id !== playlistId) return p;
            return {
              ...p,
              tracks: p.tracks.filter((t) => t.id !== trackId),
              updatedAt: Date.now(),
            };
          }),
        })),

      addRecentSearch: (query) => {
        const trimmed = query.trim();
        if (!trimmed) return;
        set((s) => ({
          recentSearches: [
            trimmed,
            ...s.recentSearches.filter((q) => q.toLowerCase() !== trimmed.toLowerCase()),
          ].slice(0, 8),
        }));
      },

      removeRecentSearch: (query) =>
        set((s) => ({
          recentSearches: s.recentSearches.filter((q) => q !== query),
        })),

      clearRecentSearches: () => set({ recentSearches: [] }),
      clearRecentlyPlayed: () => set({ recentlyPlayed: [] }),

      refreshForYouSnapshot: (force = false, extraExcludeIds) => {
        const s = get();
        if (!force && s.isPlaying && s.queueContext?.name === "Trending for you") {
          return;
        }
        if (
          !force &&
          s.forYouSnapshot &&
          s.forYouSnapshot.seeds.length > 0 &&
          Date.now() - s.forYouSnapshot.updatedAt < FOR_YOU_REFRESH_MS
        ) {
          return;
        }
        const nextCount = force ? (s.forYouSnapshot?.refreshCount ?? 0) + 1 : 0;
        const next = computeForYouSnapshot(
          {
            recentlyPlayed: s.recentlyPlayed,
            likedTracks: s.likedTracks,
            playlists: s.playlists,
            trackPlayCounts: s.trackPlayCounts,
            artistPlayCounts: s.artistPlayCounts,
          },
          { extraExcludeIds, refreshCount: nextCount },
        );
        if (next) {
          set({ forYouSnapshot: next });
        }
      },

      setPalette: (palette) => set({ palette }),
      setTheme: (theme) => set({ theme }),
      setSeasonalTheme: (seasonalTheme) => {
        const active = resolveActiveSeason(seasonalTheme);
        set({
          seasonalTheme,
          palette: active === "summer" ? "terracotta" : "frost",
          theme: "dark",
        });
      },
      setReduceGlass: (reduceGlass) => set({ reduceGlass }),
      setFullscreenBgMode: (fullscreenBgMode) => set({ fullscreenBgMode }),
      setAudioQuality: (audioQuality) => {
        const next = normalizeAudioQuality(audioQuality);
        if (!get().ytMusicSignedIn && requiresYtMusicAccount(next)) return;
        set({ audioQuality: next });
      },
      setDiscordRpcEnabled: (discordRpcEnabled) => set({ discordRpcEnabled }),
      setHideChangelogOnLaunch: (hideChangelogOnLaunch) => set({ hideChangelogOnLaunch }),
      setWhatsNewOpen: (whatsNewOpen) => set({ whatsNewOpen }),
      markVersionSeen: (lastSeenVersion) => set({ lastSeenVersion }),
      setYtMusicAuth: (signedIn, account) =>
        set((s) => ({
          ytMusicSignedIn: signedIn,
          ytMusicAccount: signedIn ? (account !== undefined ? account : s.ytMusicAccount) : null,
          ...(!signedIn && requiresYtMusicAccount(s.audioQuality)
            ? { audioQuality: DEFAULT_AUDIO_QUALITY }
            : {}),
          ...(!signedIn ? { ytMusicLastSyncedAt: null } : {}),
        })),
      mergeYtMusicLibrary: (sync) => {
        let addedLikes = 0;
        const syncedPlaylists = sync.playlists.length;
        set((s) => {
          const seenLikeIds = new Set(s.likedTracks.map((t) => t.id));
          const incomingLikes: Track[] = [];
          for (const raw of sync.likedTracks) {
            const track = normalizeTrack(raw);
            if (!seenLikeIds.has(track.id)) {
              seenLikeIds.add(track.id);
              incomingLikes.push(track);
            }
          }
          addedLikes = incomingLikes.length;
          const likedTracks =
            addedLikes > 0 ? [...s.likedTracks, ...incomingLikes] : s.likedTracks;

          const now = Date.now();
          const existingById = new Map(s.playlists.map((p) => [p.id, p]));
          const incomingById = new Map<string, Playlist>();
          for (const pl of sync.playlists) {
            const localId = `ytm-${pl.id}`;
            const prev = existingById.get(localId);
            const tracks = pl.tracks.map(normalizeTrack);
            const cover = pl.coverUrl
              ? upgradeThumbnailUrl(pl.coverUrl)
              : tracks[0]?.thumbnailUrl;
            incomingById.set(localId, {
              id: localId,
              name: pl.name,
              ...(cover ? { coverUrl: cover } : {}),
              tracks,
              createdAt: prev?.createdAt ?? now,
              updatedAt: now,
            });
          }

          const updatedExisting = s.playlists.map((p) => incomingById.get(p.id) ?? p);
          const brandNew = Array.from(incomingById.values()).filter(
            (p) => !existingById.has(p.id),
          );
          const playlists =
            brandNew.length > 0 ? [...updatedExisting, ...brandNew] : updatedExisting;

          let trackPlayCounts = { ...s.trackPlayCounts };
          let artistPlayCounts = { ...s.artistPlayCounts };
          for (const track of [
            ...incomingLikes,
            ...brandNew.flatMap((p) => p.tracks),
          ]) {
            if (!track.sourceId || trackPlayCounts[track.sourceId]) continue;
            const bumped = recordTastePlay(trackPlayCounts, artistPlayCounts, track);
            trackPlayCounts = bumped.trackPlayCounts;
            artistPlayCounts = bumped.artistPlayCounts;
          }

          const forYouSnapshot =
            addedLikes > 0 || brandNew.length > 0 || !s.forYouSnapshot
              ? (computeForYouSnapshot({
                  recentlyPlayed: s.recentlyPlayed,
                  likedTracks,
                  playlists,
                  trackPlayCounts,
                  artistPlayCounts,
                }) ?? s.forYouSnapshot)
              : s.forYouSnapshot;

          return {
            ytMusicSignedIn: true,
            ytMusicAccount: sync.account ?? s.ytMusicAccount,
            ytMusicLastSyncedAt: now,
            likedTracks,
            playlists,
            trackPlayCounts,
            artistPlayCounts,
            forYouSnapshot,
          };
        });
        return { addedLikes, syncedPlaylists };
      },
      setSpicyLyricsKey: (spicyLyricsKey) => set({ spicyLyricsKey: spicyLyricsKey.trim() }),
    }),
    {
      name: "muze-storage",
      merge: (persistedState, currentState) => {
        const saved = (persistedState ?? {}) as Partial<PlayerState>;
        const likedTracks = Array.isArray(saved.likedTracks)
          ? saved.likedTracks.map(normalizeTrack)
          : currentState.likedTracks;
        const recentlyPlayed = Array.isArray(saved.recentlyPlayed)
          ? saved.recentlyPlayed.map(normalizeTrack)
          : currentState.recentlyPlayed;
        const playlists = Array.isArray(saved.playlists)
          ? saved.playlists.map((p) => ({
              ...p,
              tracks: Array.isArray(p.tracks) ? p.tracks.map(normalizeTrack) : [],
            }))
          : currentState.playlists;
        const recentCollections = Array.isArray(saved.recentCollections)
          ? saved.recentCollections
              .filter((c): c is RecentCollection => Boolean(c && c.id && c.title && c.to))
              .map((c) => ({
                ...c,
                thumbnailUrl: c.thumbnailUrl ? upgradeThumbnailUrl(c.thumbnailUrl) : "",
              }))
          : currentState.recentCollections;

        const savedQueue = Array.isArray(saved.queue) ? saved.queue.map(normalizeTrack) : [];
        const savedIndex = typeof saved.queueIndex === "number" ? saved.queueIndex : -1;
        const restoredTrack = saved.currentTrack
          ? normalizeTrack(saved.currentTrack)
          : (recentlyPlayed[0] ?? null);

        let queue: Track[] = [];
        let queueIndex = -1;
        let queueContext: QueueContext | null = null;
        if (restoredTrack) {
          if (savedQueue[savedIndex]?.id === restoredTrack.id) {
            queue = savedQueue;
            queueIndex = savedIndex;
            queueContext = saved.queueContext ?? null;
          } else {
            const foundIdx = savedQueue.findIndex((t) => t.id === restoredTrack.id);
            if (foundIdx >= 0) {
              queue = savedQueue;
              queueIndex = foundIdx;
              queueContext = saved.queueContext ?? null;
            } else {
              queue = [restoredTrack];
              queueIndex = 0;
              queueContext = null;
            }
          }
        }

        const ytMusicSignedIn = Boolean(saved.ytMusicSignedIn);
        const ytMusicAccount =
          ytMusicSignedIn &&
          saved.ytMusicAccount &&
          typeof saved.ytMusicAccount.name === "string"
            ? saved.ytMusicAccount
            : null;
        const ytMusicLastSyncedAt =
          ytMusicSignedIn && typeof saved.ytMusicLastSyncedAt === "number"
            ? saved.ytMusicLastSyncedAt
            : null;
        const normalizedQuality = normalizeAudioQuality(saved.audioQuality);
        const audioQuality =
          !ytMusicSignedIn && requiresYtMusicAccount(normalizedQuality)
            ? DEFAULT_AUDIO_QUALITY
            : normalizedQuality;
        const seasonalTheme = normalizeSeasonalTheme(
          saved.seasonalTheme,
          currentState.seasonalTheme,
        );

        let trackPlayCounts =
          saved.trackPlayCounts && typeof saved.trackPlayCounts === "object"
            ? { ...saved.trackPlayCounts }
            : {};
        let artistPlayCounts =
          saved.artistPlayCounts && typeof saved.artistPlayCounts === "object"
            ? { ...saved.artistPlayCounts }
            : {};

        // Backfill initial affinity profile from existing library & history on first upgrade
        if (
          Object.keys(trackPlayCounts).length === 0 &&
          Object.keys(artistPlayCounts).length === 0
        ) {
          for (const track of [
            ...likedTracks,
            ...playlists.flatMap((p) => p.tracks),
            ...recentlyPlayed,
          ]) {
            const bumped = recordTastePlay(trackPlayCounts, artistPlayCounts, track);
            trackPlayCounts = bumped.trackPlayCounts;
            artistPlayCounts = bumped.artistPlayCounts;
          }
        }

        const savedSnap = saved.forYouSnapshot;
        const hasFreshSnap =
          savedSnap &&
          Array.isArray(savedSnap.seeds) &&
          savedSnap.seeds.length > 0 &&
          typeof savedSnap.updatedAt === "number" &&
          Date.now() - savedSnap.updatedAt < FOR_YOU_REFRESH_MS;

        const forYouSnapshot = hasFreshSnap
          ? {
              seeds: savedSnap.seeds,
              exclude: Array.isArray(savedSnap.exclude) ? savedSnap.exclude : savedSnap.seeds,
              updatedAt: savedSnap.updatedAt,
              ...(typeof savedSnap.refreshCount === "number"
                ? { refreshCount: savedSnap.refreshCount }
                : {}),
            }
          : computeForYouSnapshot({
              recentlyPlayed,
              likedTracks,
              playlists,
              trackPlayCounts,
              artistPlayCounts,
            });

        return {
          ...currentState,
          ...saved,
          seasonalTheme,
          discordRpcEnabled: saved.discordRpcEnabled !== false,
          ytMusicSignedIn,
          ytMusicAccount,
          ytMusicLastSyncedAt,
          audioQuality,
          currentTrack: restoredTrack,
          queue,
          queueIndex,
          manualQueueCount: clampManualQueueCount(
            queue.length,
            queueIndex,
            typeof saved.manualQueueCount === "number" ? saved.manualQueueCount : 0,
          ),
          unshuffledQueue: null,
          queueContext,
          isPlaying: false,
          isLoading: false,
          error: null,
          accountModalOpen: false,
          whatsNewOpen: false,
          lastSeenVersion:
            typeof saved.lastSeenVersion === "string" && saved.lastSeenVersion.trim()
              ? saved.lastSeenVersion.trim()
              : null,
          hideChangelogOnLaunch: saved.hideChangelogOnLaunch === true,
          likedTracks,
          recentlyPlayed,
          recentCollections,
          playlists,
          trackPlayCounts,
          artistPlayCounts,
          forYouSnapshot,
        };
      },
      partialize: (state) => {
        const start = state.queueIndex >= 0 ? Math.max(0, state.queueIndex - 10) : 0;
        const persistedQueue = state.queue.slice(start, start + 50);
        const persistedQueueIndex = state.queueIndex >= 0 ? state.queueIndex - start : -1;
        return {
          autoplay: state.autoplay,
          nowPlayingOpen: state.nowPlayingOpen,
          currentTrack: state.currentTrack,
          queue: persistedQueue,
          queueIndex: persistedQueueIndex,
          manualQueueCount: clampManualQueueCount(
            persistedQueue.length,
            persistedQueueIndex,
            state.manualQueueCount,
          ),
          queueContext: state.queueContext,
          shuffle: state.shuffle,
          repeat: state.repeat,
          likedTracks: state.likedTracks,
          recentlyPlayed: state.recentlyPlayed,
          recentCollections: state.recentCollections,
          playlists: state.playlists,
          recentSearches: state.recentSearches,
          trackPlayCounts: state.trackPlayCounts,
          artistPlayCounts: state.artistPlayCounts,
          forYouSnapshot: state.forYouSnapshot,
          palette: state.palette,
          theme: state.theme,
          seasonalTheme: state.seasonalTheme,
          reduceGlass: state.reduceGlass,
          fullscreenBgMode: state.fullscreenBgMode,
          audioQuality: state.audioQuality,
          discordRpcEnabled: state.discordRpcEnabled,
          ytMusicSignedIn: state.ytMusicSignedIn,
          ytMusicAccount: state.ytMusicAccount,
          ytMusicLastSyncedAt: state.ytMusicLastSyncedAt,
          spicyLyricsKey: state.spicyLyricsKey,
          lastSeenVersion: state.lastSeenVersion,
          hideChangelogOnLaunch: state.hideChangelogOnLaunch,
          volume: state.volume,
        };
      },
    },
  ),
);
