import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Playlist, Track } from "@muze/core";

export type RepeatMode = "off" | "all" | "one";
export type ThemeMode = "dark" | "light";
export type PaletteFamily = "terracotta" | "periwinkle" | "sage";

interface PlayerState {
  queue: Track[];
  queueIndex: number;
  currentTrack: Track | null;
  isPlaying: boolean;
  isLoading: boolean;
  error: string | null;
  volume: number;
  shuffle: boolean;
  repeat: RepeatMode;
  fullscreenLyricsOpen: boolean;

  likedTracks: Track[];
  recentlyPlayed: Track[];
  playlists: Playlist[];
  recentSearches: string[];
  palette: PaletteFamily;
  theme: ThemeMode;
  reduceGlass: boolean;
  spicyLyricsKey: string;

  playTrack: (track: Track, queue?: Track[]) => void;
  playQueue: (tracks: Track[], options?: { shuffle?: boolean }) => void;
  playQueueIndex: (index: number) => void;
  addToQueue: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  moveQueueItem: (fromIndex: number, toIndex: number) => void;
  clearUpcomingQueue: () => void;
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  nextTrack: () => void;
  prevTrack: () => void;
  setVolume: (volume: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setFullscreenLyricsOpen: (open: boolean) => void;
  toggleFullscreenLyrics: () => void;
  toggleLike: (track: Track) => void;
  createPlaylist: (name: string) => string;
  updatePlaylist: (id: string, patch: { name?: string; coverUrl?: string | null }) => void;
  deletePlaylist: (id: string) => void;
  addTrackToPlaylist: (playlistId: string, track: Track) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  addRecentSearch: (query: string) => void;
  removeRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
  clearRecentlyPlayed: () => void;
  setPalette: (palette: PaletteFamily) => void;
  setTheme: (theme: ThemeMode) => void;
  setReduceGlass: (reduce: boolean) => void;
  setSpicyLyricsKey: (key: string) => void;
}

function makePlaylistId(): string {
  return `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

// shortcut: localStorage holds Phase 1 local library (~5MB cap); upgrade to IndexedDB when playlists grow and offline caching starts
export const usePlayerStore = create<PlayerState>()(
  persist(
    (set, get) => ({
      queue: [],
      queueIndex: -1,
      currentTrack: null,
      isPlaying: false,
      isLoading: false,
      error: null,
      volume: 0.75,
      shuffle: false,
      repeat: "off",
      fullscreenLyricsOpen: false,

      likedTracks: [],
      recentlyPlayed: [],
      playlists: [],
      recentSearches: [],
      palette: "terracotta",
      theme: "dark",
      reduceGlass: false,
      spicyLyricsKey: "",

      playTrack: (track, queue) => {
        const nextQueue = queue && queue.length > 0 ? queue : [track];
        const idx = Math.max(
          0,
          nextQueue.findIndex((t) => t.id === track.id),
        );
        const recent = [
          track,
          ...get().recentlyPlayed.filter((t) => t.id !== track.id),
        ].slice(0, 30);

        set({
          queue: nextQueue,
          queueIndex: idx,
          currentTrack: track,
          isPlaying: true,
          isLoading: true,
          error: null,
          recentlyPlayed: recent,
        });
      },

      playQueue: (tracks, options) => {
        if (tracks.length === 0) return;
        const shuffle = options?.shuffle ?? false;
        const idx = shuffle ? Math.floor(Math.random() * tracks.length) : 0;
        const startTrack = tracks[idx];
        if (!startTrack) return;
        set({ shuffle });
        get().playTrack(startTrack, tracks);
      },

      playQueueIndex: (index) => {
        const { queue, recentlyPlayed } = get();
        const target = queue[index];
        if (!target) return;
        const recent = [
          target,
          ...recentlyPlayed.filter((t) => t.id !== target.id),
        ].slice(0, 30);
        set({
          queueIndex: index,
          currentTrack: target,
          isPlaying: true,
          isLoading: true,
          error: null,
          recentlyPlayed: recent,
        });
      },

      addToQueue: (track) =>
        set((s) => {
          if (!s.currentTrack) {
            return {
              queue: [track],
              queueIndex: 0,
              currentTrack: track,
              isPlaying: true,
              isLoading: true,
              error: null,
              recentlyPlayed: [track, ...s.recentlyPlayed.filter((t) => t.id !== track.id)].slice(0, 30),
            };
          }
          const alreadyInQueue = s.queue.some((t, idx) => idx >= s.queueIndex && t.id === track.id);
          if (alreadyInQueue) return s;
          return { queue: [...s.queue, track] };
        }),

      removeFromQueue: (index) =>
        set((s) => {
          if (index < 0 || index >= s.queue.length) return s;
          const nextQueue = s.queue.filter((_, idx) => idx !== index);
          if (index < s.queueIndex) {
            return { queue: nextQueue, queueIndex: s.queueIndex - 1 };
          }
          if (index === s.queueIndex) {
            if (nextQueue.length === 0) {
              return { queue: [], queueIndex: -1, currentTrack: null, isPlaying: false, isLoading: false };
            }
            const nextIdx = Math.min(index, nextQueue.length - 1);
            const nextTrack = nextQueue[nextIdx];
            return {
              queue: nextQueue,
              queueIndex: nextIdx,
              currentTrack: nextTrack,
              isPlaying: true,
              isLoading: true,
              error: null,
            };
          }
          return { queue: nextQueue };
        }),

      moveQueueItem: (fromIndex, toIndex) =>
        set((s) => {
          const len = s.queue.length;
          if (fromIndex < 0 || fromIndex >= len || toIndex < 0 || toIndex >= len || fromIndex === toIndex) {
            return s;
          }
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
          return { queue: nextQueue, queueIndex: nextQueueIndex };
        }),

      clearUpcomingQueue: () =>
        set((s) => ({
          queue: s.queueIndex >= 0 ? s.queue.slice(0, s.queueIndex + 1) : [],
        })),

      togglePlay: () => {
        if (!get().currentTrack) return;
        set((s) => ({ isPlaying: !s.isPlaying }));
      },

      setPlaying: (isPlaying) => set({ isPlaying }),
      setLoading: (isLoading) => set({ isLoading }),
      setError: (error) => set({ error, isLoading: false, isPlaying: false }),

      nextTrack: () => {
        const { queue, queueIndex, shuffle, repeat } = get();
        if (queue.length === 0) return;

        let nextIdx = queueIndex + 1;
        if (shuffle && queue.length > 1) {
          do {
            nextIdx = Math.floor(Math.random() * queue.length);
          } while (nextIdx === queueIndex);
        } else if (nextIdx >= queue.length) {
          if (repeat === "all") {
            nextIdx = 0;
          } else {
            set({ isPlaying: false });
            return;
          }
        }

        const next = queue[nextIdx];
        if (!next) return;
        const recent = [
          next,
          ...get().recentlyPlayed.filter((t) => t.id !== next.id),
        ].slice(0, 30);
        set({
          queueIndex: nextIdx,
          currentTrack: next,
          isPlaying: true,
          isLoading: true,
          error: null,
          recentlyPlayed: recent,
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
          currentTrack: prev,
          isPlaying: true,
          isLoading: true,
          error: null,
        });
      },

      setVolume: (volume) => set({ volume: Math.min(1, Math.max(0, volume)) }),
      toggleShuffle: () => set((s) => ({ shuffle: !s.shuffle })),
      cycleRepeat: () =>
        set((s) => ({
          repeat: s.repeat === "off" ? "all" : s.repeat === "all" ? "one" : "off",
        })),
      setFullscreenLyricsOpen: (fullscreenLyricsOpen) => set({ fullscreenLyricsOpen }),
      toggleFullscreenLyrics: () => set((s) => ({ fullscreenLyricsOpen: !s.fullscreenLyricsOpen })),

      toggleLike: (track) =>
        set((s) => {
          const exists = s.likedTracks.some((t) => t.id === track.id);
          return {
            likedTracks: exists
              ? s.likedTracks.filter((t) => t.id !== track.id)
              : [track, ...s.likedTracks],
          };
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

      deletePlaylist: (id) =>
        set((s) => ({
          playlists: s.playlists.filter((p) => p.id !== id),
        })),

      updatePlaylist: (id, patch) =>
        set((s) => ({
          playlists: s.playlists.map((p) => {
            if (p.id !== id) return p;
            const nextName = patch.name !== undefined ? patch.name.trim() || p.name : p.name;
            const nextCoverUrl =
              patch.coverUrl === undefined
                ? p.coverUrl
                : patch.coverUrl === null
                  ? undefined
                  : patch.coverUrl;
            return {
              ...p,
              name: nextName,
              coverUrl: nextCoverUrl,
              updatedAt: Date.now(),
            };
          }),
        })),

      addTrackToPlaylist: (playlistId, track) =>
        set((s) => ({
          playlists: s.playlists.map((p) => {
            if (p.id !== playlistId) return p;
            if (p.tracks.some((t) => t.id === track.id)) return p;
            return { ...p, tracks: [...p.tracks, track], updatedAt: Date.now() };
          }),
        })),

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

      setPalette: (palette) => set({ palette }),
      setTheme: (theme) => set({ theme }),
      setReduceGlass: (reduceGlass) => set({ reduceGlass }),
      setSpicyLyricsKey: (spicyLyricsKey) => set({ spicyLyricsKey: spicyLyricsKey.trim() }),
    }),
    {
      name: "muze-storage",
      partialize: (state) => ({
        likedTracks: state.likedTracks,
        recentlyPlayed: state.recentlyPlayed,
        playlists: state.playlists,
        recentSearches: state.recentSearches,
        palette: state.palette,
        theme: state.theme,
        reduceGlass: state.reduceGlass,
        spicyLyricsKey: state.spicyLyricsKey,
        volume: state.volume,
      }),
    },
  ),
);
