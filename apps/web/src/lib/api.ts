import type { QueryClient } from "@tanstack/react-query";
import type {
  AlbumDetail,
  ArtistDetail,
  AudioQuality,
  HomeFeedData,
  ImportedTrackSeed,
  InspectPlaylistImportResult,
  LyricsData,
  ProfileDetail,
  RemotePlaylistDetail,
  SearchResults,
  SearchSuggestions,
  SmartRadioOptions,
  Track,
  TrackDetails,
  TrackMusicVideo,
  YtMusicAuthStatus,
  YtMusicLibrarySync,
} from "@muze/core";
import { usePlayerStore } from "../store/player.ts";

interface MuzeWindowGlobals {
  __MUZE_API_BASE__?: string;
  __MUZE_DESKTOP_PORT__?: number;
  __TAURI_INTERNALS__?: unknown;
}

export function isDesktopInProcess(): boolean {
  return typeof (globalThis as typeof globalThis & MuzeWindowGlobals).__MUZE_DESKTOP_PORT__ === "number";
}

let desktopApiPromise: Promise<typeof import("./desktopApi.ts")> | null = null;

function loadDesktopApi(): Promise<typeof import("./desktopApi.ts")> {
  return (desktopApiPromise ??= import("./desktopApi.ts"));
}

if (isDesktopInProcess()) {
  void loadDesktopApi();
}

export function getApiBase(): string {
  const g = globalThis as typeof globalThis & MuzeWindowGlobals;
  if (typeof g.__MUZE_DESKTOP_PORT__ === "number") {
    return `http://127.0.0.1:${g.__MUZE_DESKTOP_PORT__}`;
  }
  const injected = g.__MUZE_API_BASE__?.trim();
  if (injected) return injected.replace(/\/+$/, "");
  const metaEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  const envBase = metaEnv?.VITE_API_BASE?.trim();
  if (envBase) return envBase.replace(/\/+$/, "");
  if (g.__TAURI_INTERNALS__) return "http://127.0.0.1:3001";
  return "";
}

export function apiUrl(path: string): string {
  const base = getApiBase();
  return base ? `${base}${path}` : path;
}

export async function getBrowseCovers(
  moods: ReadonlyArray<{ label: string; query: string }>,
): Promise<Record<string, string>> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetBrowseCovers();
  }
  try {
    const res = await fetch(apiUrl("/api/search/browse"));
    if (res.ok) {
      const data = (await res.json()) as { covers?: Record<string, string> };
      return data.covers ?? {};
    }
    if (res.status === 404) {
      const settled = await Promise.allSettled(moods.map((m) => searchCatalog(m.query)));
      const covers: Record<string, string> = {};
      const usedUrls = new Set<string>();
      for (let i = 0; i < moods.length; i++) {
        const mood = moods[i];
        const item = settled[i];
        if (!mood || !item || item.status !== "fulfilled") continue;
        for (const track of item.value.tracks) {
          if (track.thumbnailUrl && !usedUrls.has(track.thumbnailUrl)) {
            usedUrls.add(track.thumbnailUrl);
            covers[mood.label] = track.thumbnailUrl;
            break;
          }
        }
      }
      return covers;
    }
  } catch {
    // Ignore browse cover fetch failure
  }
  return {};
}

export async function getSearchSuggestions(
  query: string,
  signal?: AbortSignal,
): Promise<SearchSuggestions> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetSearchSuggestions(query);
  }
  const res = await fetch(apiUrl(`/api/search/suggestions?q=${encodeURIComponent(query)}`), { signal });
  if (res.ok) {
    return (await res.json()) as SearchSuggestions;
  }
  if (res.status === 404) {
    const fallback = await searchCatalog(query, signal);
    return {
      queries: [],
      tracks: fallback.tracks.slice(0, 4),
      artists: fallback.artists.slice(0, 2),
      albums: fallback.albums.slice(0, 2),
      playlists: (fallback.playlists ?? []).slice(0, 2),
      profiles: (fallback.profiles ?? []).slice(0, 2),
    };
  }
  return { queries: [], tracks: [], artists: [], albums: [], playlists: [], profiles: [] };
}

export async function searchCatalog(query: string, signal?: AbortSignal): Promise<SearchResults> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopSearchCatalog(query);
  }
  const res = await fetch(apiUrl(`/api/search?q=${encodeURIComponent(query)}`), { signal });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Search failed (${res.status})`);
  }
  return (await res.json()) as SearchResults;
}

export async function getAlbum(id: string): Promise<AlbumDetail> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetAlbum(id);
  }
  const res = await fetch(apiUrl(`/api/albums/${encodeURIComponent(id)}`));
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to load album (${res.status})`);
  }
  const data = (await res.json()) as { album: AlbumDetail };
  return data.album;
}

export async function getArtist(id: string): Promise<ArtistDetail> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetArtist(id);
  }
  const res = await fetch(apiUrl(`/api/artists/${encodeURIComponent(id)}`));
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to load artist (${res.status})`);
  }
  const data = (await res.json()) as { artist: ArtistDetail };
  return data.artist;
}

export async function getProfile(id: string): Promise<ProfileDetail> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetProfile(id);
  }
  const res = await fetch(apiUrl(`/api/profiles/${encodeURIComponent(id)}`));
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to load profile (${res.status})`);
  }
  const data = (await res.json()) as { profile: ProfileDetail };
  return data.profile;
}

export async function getHomeFeed(): Promise<HomeFeedData> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetHomeFeed();
  }
  const res = await fetch(apiUrl("/api/home/feed"));
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to load home feed (${res.status})`);
  }
  const data = (await res.json()) as { feed: HomeFeedData };
  return data.feed;
}

export async function getForYouTracks(
  seedIds: string[],
  excludeIds: string[] = [],
): Promise<Track[]> {
  if (seedIds.length === 0) return [];
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetForYouTracks(seedIds, excludeIds);
  }
  try {
    const params = new URLSearchParams({ seeds: seedIds.slice(0, 5).join(",") });
    if (excludeIds.length > 0) {
      params.set("exclude", excludeIds.slice(0, 25).join(","));
    }
    const res = await fetch(apiUrl(`/api/home/for-you?${params}`));
    if (!res.ok) return [];
    const data = (await res.json()) as { tracks?: Track[] };
    return Array.isArray(data.tracks) ? data.tracks : [];
  } catch {
    return [];
  }
}

export async function getRemotePlaylist(id: string): Promise<RemotePlaylistDetail> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetRemotePlaylist(id);
  }
  const res = await fetch(apiUrl(`/api/playlists/${encodeURIComponent(id)}`));
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to load playlist (${res.status})`);
  }
  const data = (await res.json()) as { playlist: RemotePlaylistDetail };
  return data.playlist;
}

export async function inspectPlaylistImport(url: string): Promise<InspectPlaylistImportResult> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopInspectPlaylistImportUrl(url);
  }
  const res = await fetch(apiUrl("/api/playlists/import/inspect"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to inspect playlist (${res.status})`);
  }
  return (await res.json()) as InspectPlaylistImportResult;
}

export async function matchImportedTrack(seed: ImportedTrackSeed): Promise<Track | null> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopResolveImportedTrack(seed);
  }
  try {
    const res = await fetch(apiUrl("/api/playlists/import/match"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(seed),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { track?: Track | null };
    return data.track ?? null;
  } catch {
    return null;
  }
}

export async function getTrackDetails(track: Track): Promise<TrackDetails> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetTrackDetails(track);
  }
  const params = new URLSearchParams({ artist: track.artist });
  if (track.artistId) params.set("artistId", track.artistId);
  const res = await fetch(apiUrl(`/api/tracks/${encodeURIComponent(track.sourceId)}/details?${params}`));
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to load track details (${res.status})`);
  }
  const data = (await res.json()) as { details: TrackDetails };
  return data.details;
}

export async function getTrackRadio(
  sourceId: string,
  options?: SmartRadioOptions,
): Promise<Track[]> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetTrackRadio(sourceId, options);
  }
  try {
    const res = options
      ? await fetch(apiUrl(`/api/tracks/${encodeURIComponent(sourceId)}/radio`), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(options),
        })
      : await fetch(apiUrl(`/api/tracks/${encodeURIComponent(sourceId)}/radio`));
    if (!res.ok) return [];
    const data = (await res.json()) as { tracks?: Track[] };
    return Array.isArray(data.tracks) ? data.tracks : [];
  } catch {
    return [];
  }
}

export function getStreamUrl(
  sourceId: string,
  quality?: AudioQuality,
  refreshAttempt?: number,
): string {
  const q = quality ?? usePlayerStore.getState().audioQuality;
  const bust = refreshAttempt && refreshAttempt > 0 ? `&refresh=1&retry=${refreshAttempt}` : "";
  return apiUrl(`/api/tracks/${encodeURIComponent(sourceId)}/stream?quality=${encodeURIComponent(q)}${bust}`);
}

export function getVideoStreamUrl(videoId: string): string {
  return apiUrl(`/api/tracks/${encodeURIComponent(videoId)}/stream?video=1`);
}

export async function getTrackMusicVideo(track: Track): Promise<TrackMusicVideo | null> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetTrackMusicVideo(track);
  }
  try {
    const params = new URLSearchParams({
      title: track.title,
      artist: track.artist,
    });
    if (track.artistId) params.set("artistId", track.artistId);
    if (track.durationSec > 0) params.set("duration", String(track.durationSec));
    const res = await fetch(apiUrl(`/api/tracks/${encodeURIComponent(track.sourceId)}/mv?${params}`));
    if (!res.ok) return null;
    const data = (await res.json()) as { mv?: TrackMusicVideo | null };
    return data.mv ?? null;
  } catch {
    return null;
  }
}

export function trackMusicVideoQueryKey(track: Pick<Track, "sourceId" | "title" | "artist">) {
  return ["track-mv", track.sourceId, track.title, track.artist] as const;
}

// Warm MV metadata + opening stream chunk only on explicit fullscreen intent
export function warmTrackMusicVideo(queryClient: QueryClient, track: Track): void {
  const { fullscreenBgMode, reduceGlass } = usePlayerStore.getState();
  if (fullscreenBgMode !== "video" || reduceGlass) return;
  void queryClient
    .fetchQuery({
      queryKey: trackMusicVideoQueryKey(track),
      queryFn: () => getTrackMusicVideo(track),
      staleTime: 1000 * 60 * 30,
    })
    .then((mv) => {
      if (mv?.videoId) {
        prepareVideo(mv.videoId);
      }
    })
    .catch(() => {});
}

const preparedAt = new Map<string, number>();
const PREPARE_TTL_MS = 5 * 60 * 1000;

// Best-effort pre-warm resolves stream URL + opening audio chunk ahead of user click
export function prepareTrack(sourceId: string, quality?: AudioQuality): void {
  if (!sourceId) return;
  const q = quality ?? usePlayerStore.getState().audioQuality;
  const cacheKey = `${sourceId}:audio:${q}`;
  const now = Date.now();
  const prev = preparedAt.get(cacheKey);
  if (prev && now - prev < PREPARE_TTL_MS) return;
  preparedAt.set(cacheKey, now);

  if (isDesktopInProcess()) {
    void loadDesktopApi()
      .then((desktop) => desktop.desktopPrepareTrack(sourceId, q))
      .then((ok) => {
        if (!ok) preparedAt.delete(cacheKey);
      })
      .catch(() => {
        preparedAt.delete(cacheKey);
      });
    return;
  }

  void fetch(apiUrl(`/api/tracks/${encodeURIComponent(sourceId)}/prepare?quality=${encodeURIComponent(q)}`), {
    priority: "low",
  } as RequestInit)
    .then((res) => {
      if (!res.ok) preparedAt.delete(cacheKey);
    })
    .catch(() => {
      preparedAt.delete(cacheKey);
    });
}

// Best-effort pre-warm for fullscreen music video kept separate from audio cache
export function prepareVideo(videoId: string): void {
  if (!videoId) return;
  const cacheKey = `${videoId}:video`;
  const now = Date.now();
  const prev = preparedAt.get(cacheKey);
  if (prev && now - prev < PREPARE_TTL_MS) return;
  preparedAt.set(cacheKey, now);

  if (isDesktopInProcess()) {
    void loadDesktopApi()
      .then((desktop) => desktop.desktopPrepareVideo(videoId))
      .then((ok) => {
        if (!ok) preparedAt.delete(cacheKey);
      })
      .catch(() => {
        preparedAt.delete(cacheKey);
      });
    return;
  }

  void fetch(apiUrl(`/api/tracks/${encodeURIComponent(videoId)}/prepare?video=1`), {
    priority: "low",
  } as RequestInit)
    .then((res) => {
      if (!res.ok) preparedAt.delete(cacheKey);
    })
    .catch(() => {
      preparedAt.delete(cacheKey);
    });
}

export async function getLyrics(
  track: Track,
  spicyLyricsKey?: string,
  durationOverrideSec?: number,
): Promise<LyricsData | null> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetLyrics(track, spicyLyricsKey, durationOverrideSec);
  }
  const params = new URLSearchParams({
    title: track.title,
    artist: track.artist,
    videoId: track.sourceId,
  });
  if (track.album) {
    params.set("album", track.album);
  }
  const dur = track.durationSec > 0 ? track.durationSec : (durationOverrideSec ?? 0);
  if (dur > 0) {
    params.set("duration", String(Math.round(dur)));
  }
  const headers: Record<string, string> = {};
  if (spicyLyricsKey?.trim()) {
    headers["X-Spicy-Lyrics-Key"] = spicyLyricsKey.trim();
  }
  const res = await fetch(apiUrl(`/api/lyrics?${params}`), { headers });
  if (!res.ok) return null;
  const data = (await res.json()) as { lyrics: LyricsData | null };
  return data.lyrics;
}

export async function getYtMusicStatus(): Promise<YtMusicAuthStatus> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopGetYtMusicStatus();
  }
  try {
    const res = await fetch(apiUrl("/api/ytm/status"));
    if (!res.ok) return { signedIn: false, account: null };
    return (await res.json()) as YtMusicAuthStatus;
  } catch {
    return { signedIn: false, account: null };
  }
}

export async function openYtMusicLoginWindow(): Promise<boolean> {
  if (!isDesktopInProcess()) return false;
  const desktop = await loadDesktopApi();
  return desktop.desktopOpenYtMusicLogin();
}

export async function setYtMusicCookieAuth(cookie: string): Promise<YtMusicAuthStatus> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopSetYtMusicCookie(cookie);
  }
  const res = await fetch(apiUrl("/api/ytm/cookie"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cookie }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to sign in (${res.status})`);
  }
  return (await res.json()) as YtMusicAuthStatus;
}

export async function logoutYtMusic(): Promise<void> {
  preparedAt.clear();
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    await desktop.desktopLogoutYtMusic();
    return;
  }
  await fetch(apiUrl("/api/ytm/logout"), { method: "POST" }).catch(() => {});
}

export async function syncYtMusicAccountLibrary(): Promise<YtMusicLibrarySync> {
  if (isDesktopInProcess()) {
    const desktop = await loadDesktopApi();
    return desktop.desktopSyncYtMusicLibrary();
  }
  const res = await fetch(apiUrl("/api/ytm/sync"), { method: "POST" });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Library sync failed (${res.status})`);
  }
  return (await res.json()) as YtMusicLibrarySync;
}

export interface DiscordPresenceUpdate {
  active: boolean;
  paused?: boolean;
  title?: string;
  artist?: string;
  album?: string;
  thumbnailUrl?: string;
  sourceId?: string;
  positionSec?: number;
  durationSec?: number;
  startTimestamp?: number;
  endTimestamp?: number;
}

export function syncDiscordPresence(payload: DiscordPresenceUpdate): void {
  const endpoint = isDesktopInProcess() ? "/__muze_discord/presence" : "/api/discord/presence";
  void fetch(apiUrl(endpoint), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    keepalive: !payload.active,
  }).catch(() => {});
}

export function syncDesktopPlaybackState(playing: boolean): void {
  if (!isDesktopInProcess()) return;
  void fetch(apiUrl("/__muze_taskbar/state"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playing }),
  }).catch(() => {});
}

export function subscribeYtMusicAuthChanged(listener: () => void): () => void {
  if (!isDesktopInProcess()) return () => {};
  let unsubscribe: (() => void) | null = null;
  let disposed = false;
  void loadDesktopApi().then((desktop) => {
    if (disposed) return;
    unsubscribe = desktop.subscribeDesktopYtMusicAuthChanged(listener);
  });
  return () => {
    disposed = true;
    unsubscribe?.();
  };
}

export interface DesktopUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  title: string;
  notes: string;
  publishedAt?: string | null;
  releaseUrl: string;
  assetName?: string | null;
  assetSize?: number | null;
  downloadUrl?: string | null;
  sha256?: string | null;
}

export interface DesktopUpdateInstallStatus {
  phase: "idle" | "downloading" | "verifying" | "installing" | "error";
  downloadedBytes: number;
  totalBytes: number;
  error?: string | null;
}

export async function checkDesktopUpdate(): Promise<DesktopUpdateInfo | null> {
  if (!isDesktopInProcess()) return null;
  try {
    const res = await fetch(apiUrl("/__muze_updater/check"));
    if (!res.ok) return null;
    return (await res.json()) as DesktopUpdateInfo;
  } catch {
    return null;
  }
}

export async function startDesktopUpdateInstall(payload: {
  downloadUrl: string;
  assetName?: string | null;
  sha256?: string | null;
}): Promise<boolean> {
  if (!isDesktopInProcess()) return false;
  try {
    const res = await fetch(apiUrl("/__muze_updater/install"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getDesktopUpdateStatus(): Promise<DesktopUpdateInstallStatus | null> {
  if (!isDesktopInProcess()) return null;
  try {
    const res = await fetch(apiUrl("/__muze_updater/status"));
    if (!res.ok) return null;
    return (await res.json()) as DesktopUpdateInstallStatus;
  } catch {
    return null;
  }
}
