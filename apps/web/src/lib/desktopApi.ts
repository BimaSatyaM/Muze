import {
  normalizeAudioQuality,
  type AlbumDetail,
  type ArtistDetail,
  type AudioQuality,
  type HomeFeedData,
  type ImportedTrackSeed,
  type InspectPlaylistImportResult,
  type LyricsData,
  type ProfileDetail,
  type RemotePlaylistDetail,
  type SearchResults,
  type SearchSuggestions,
  type SmartRadioOptions,
  type Track,
  type TrackDetails,
  type TrackMusicVideo,
  type YtMusicAccountProfile,
  type YtMusicAuthStatus,
  type YtMusicLibrarySync,
} from "@muze/core";
import {
  UnrestrictedHeaders,
  configureMuzeEngine,
  fetchLyrics,
  findOfficialMusicVideo,
  getAlbumDetail,
  getArtistDetail,
  getBrowseMoodCovers,
  getHomeFeedData,
  getInnertube,
  getPersonalizedRecommendations,
  getProfileDetail,
  getRemotePlaylist,
  getSearchSuggestions,
  getSmartTrackRadio,
  getTrackDetails,
  getTrackRadio,
  getYtMusicAccountProfile,
  inspectPlaylistImportUrl,
  isYtMusicAuthenticated,
  resetInnertubeSession,
  resolveAudioStream,
  resolveImportedTrack,
  resolveVideoStream,
  searchCatalog,
  setYtMusicCookie,
  syncYtMusicLibrary,
  type StreamSource,
} from "@muze/core/engine";

interface RustStreamResolveRequest {
  requestId?: string;
  videoId: string;
  kind?: "audio" | "video";
  quality?: string;
  forceRefresh?: boolean;
  resetSession?: boolean;
}

interface DesktopWindowGlobals {
  __MUZE_DESKTOP_PORT__?: number;
  __MUZE_RESOLVE_STREAM__?: (req: RustStreamResolveRequest) => void;
  __MUZE_YTM_AUTH_CHANGED__?: () => void;
}

function getDesktopBaseUrl(): string {
  const port = (globalThis as typeof globalThis & DesktopWindowGlobals).__MUZE_DESKTOP_PORT__ ?? 3001;
  return `http://127.0.0.1:${port}`;
}

function collectRequestHeaders(
  headersInit: HeadersInit | UnrestrictedHeaders | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headersInit) return out;
  if (headersInit instanceof UnrestrictedHeaders) {
    for (const [name, value] of headersInit.entries()) {
      out[name] = value;
    }
  } else if (typeof Headers !== "undefined" && headersInit instanceof Headers) {
    headersInit.forEach((value, name) => {
      out[name] = value;
    });
  } else if (Array.isArray(headersInit)) {
    for (const [name, value] of headersInit) {
      out[name] = value;
    }
  } else {
    for (const [name, value] of Object.entries(headersInit)) {
      if (value !== undefined) out[name] = String(value);
    }
  }
  return out;
}

function toAsciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u0080-\uffff]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

export async function tauriProxyFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const isReq = typeof Request !== "undefined" && input instanceof Request;
  const targetUrl =
    typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const method = (init?.method ?? (isReq ? input.method : undefined) ?? "GET").toUpperCase();
  const headerSource = (init?.headers ?? (isReq ? input.headers : undefined)) as
    | HeadersInit
    | UnrestrictedHeaders
    | undefined;
  const headerMap = collectRequestHeaders(headerSource);

  let body: BodyInit | undefined;
  if (method !== "GET" && method !== "HEAD") {
    const rawBody = init?.body !== undefined ? init.body : isReq ? input.body : undefined;
    if (typeof ReadableStream !== "undefined" && rawBody instanceof ReadableStream) {
      body = await new Response(rawBody).arrayBuffer();
    } else if (rawBody !== null && rawBody !== undefined) {
      body = rawBody;
    }
  }

  const signal = init?.signal ?? (isReq ? input.signal : undefined);
  const proxyRes = await globalThis.fetch(`${getDesktopBaseUrl()}/__muze_proxy`, {
    method: "POST",
    headers: {
      "X-Muze-Target-Url": targetUrl,
      "X-Muze-Target-Method": method,
      "X-Muze-Headers": toAsciiJson(headerMap),
    },
    body,
    signal,
  });

  const upstreamStatus =
    Number(proxyRes.headers.get("x-muze-upstream-status") ?? proxyRes.status) || 502;
  const upstreamContentType =
    proxyRes.headers.get("x-muze-content-type") ??
    proxyRes.headers.get("content-type") ??
    "application/octet-stream";

  const isNullBodyStatus =
    upstreamStatus === 101 ||
    upstreamStatus === 204 ||
    upstreamStatus === 205 ||
    upstreamStatus === 304;
  if (isNullBodyStatus) {
    void proxyRes.body?.cancel().catch(() => {});
  }

  const response = new Response(isNullBodyStatus ? null : proxyRes.body, {
    status: upstreamStatus,
    headers: { "Content-Type": upstreamContentType },
  });
  Object.defineProperty(response, "url", { value: targetUrl, configurable: true });
  return response;
}

configureMuzeEngine({ fetch: tauriProxyFetch, serverHeaders: true });

type StreamKind = "audio" | "video";

function streamCacheKey(videoId: string, kind: StreamKind, quality: AudioQuality): string {
  return kind === "video" ? `${videoId}:video` : `${videoId}:audio:${quality}`;
}

function setBoundedMap<V>(map: Map<string, V>, key: string, value: V, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, value);
}

const STREAM_TTL_MS = 10 * 60 * 1000;
const STREAM_CACHE_MAX = 50;
const localStreamCache = new Map<string, { source: StreamSource; expiresAt: number }>();
const localStreamPending = new Map<string, Promise<StreamSource>>();

async function resolveDesktopStreamSource(
  videoId: string,
  kind: StreamKind,
  quality: AudioQuality,
  forceRefresh = false,
): Promise<StreamSource> {
  const key = streamCacheKey(videoId, kind, quality);
  const now = Date.now();
  if (!forceRefresh) {
    const cached = localStreamCache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.source;
    }
    const pending = localStreamPending.get(key);
    if (pending) return pending;
  } else {
    localStreamCache.delete(key);
  }

  const resolver =
    kind === "video"
      ? resolveVideoStream(videoId)
      : resolveAudioStream(videoId, quality, !forceRefresh);

  const job = resolver
    .then((source) => {
      setBoundedMap(
        localStreamCache,
        key,
        { source, expiresAt: Date.now() + STREAM_TTL_MS },
        STREAM_CACHE_MAX,
      );
      return source;
    })
    .finally(() => {
      if (localStreamPending.get(key) === job) {
        localStreamPending.delete(key);
      }
    });

  localStreamPending.set(key, job);
  return job;
}

async function registerStreamWithRust(payload: {
  requestId?: string;
  key: string;
  url?: string;
  mimeType?: string;
  itag?: number;
  bitrate?: number;
  audioOnly?: boolean;
  warm?: boolean;
  error?: string;
}): Promise<boolean> {
  try {
    const res = await globalThis.fetch(`${getDesktopBaseUrl()}/__muze_stream/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function handleRustStreamResolve(req: RustStreamResolveRequest): Promise<void> {
  const kind: StreamKind = req.kind === "video" ? "video" : "audio";
  const quality: AudioQuality = kind === "video" ? "hifi" : normalizeAudioQuality(req.quality);
  const key = streamCacheKey(req.videoId, kind, quality);
  try {
    if (req.resetSession) {
      resetInnertubeSession();
    }
    const source = await resolveDesktopStreamSource(
      req.videoId,
      kind,
      quality,
      Boolean(req.forceRefresh),
    );
    await registerStreamWithRust({
      requestId: req.requestId,
      key,
      url: source.url,
      mimeType: source.mimeType,
      itag: source.itag,
      bitrate: source.bitrate,
      audioOnly: Boolean(source.audioOnly),
      warm: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to resolve stream";
    await registerStreamWithRust({
      requestId: req.requestId,
      key,
      error: message,
    });
  }
}

(globalThis as typeof globalThis & DesktopWindowGlobals).__MUZE_RESOLVE_STREAM__ = (req) => {
  void handleRustStreamResolve(req);
};

interface TimedCacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface ResourceCache<T> {
  entries: Map<string, TimedCacheEntry<T>>;
  pending: Map<string, Promise<T>>;
}

function createResourceCache<T>(): ResourceCache<T> {
  return { entries: new Map(), pending: new Map() };
}

async function cachedAsync<T>(
  cache: ResourceCache<T>,
  key: string,
  ttlMs: number,
  maxSize: number,
  fetcher: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const hit = cache.entries.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }
  const inflight = cache.pending.get(key);
  if (inflight) return inflight;

  const job = fetcher()
    .then((value) => {
      setBoundedMap(cache.entries, key, { value, expiresAt: Date.now() + ttlMs }, maxSize);
      return value;
    })
    .finally(() => {
      if (cache.pending.get(key) === job) {
        cache.pending.delete(key);
      }
    });

  cache.pending.set(key, job);
  return job;
}

const SEARCH_TTL_MS = 5 * 60 * 1000;
const HOME_TTL_MS = 15 * 60 * 1000;
const DETAILS_TTL_MS = 30 * 60 * 1000;
const BROWSE_TTL_MS = 24 * 60 * 60 * 1000;

const searchCache = createResourceCache<SearchResults>();
const suggestionsCache = createResourceCache<SearchSuggestions>();
const browseCoversCache = createResourceCache<Record<string, string>>();
const albumCache = createResourceCache<AlbumDetail | null>();
const artistCache = createResourceCache<ArtistDetail | null>();
const profileCache = createResourceCache<ProfileDetail | null>();
const homeFeedCache = createResourceCache<HomeFeedData>();
const forYouCache = createResourceCache<Track[]>();
const remotePlaylistCache = createResourceCache<RemotePlaylistDetail | null>();
const mvCache = createResourceCache<TrackMusicVideo | null>();
const radioCache = createResourceCache<Track[]>();
const detailsCache = createResourceCache<TrackDetails>();
const lyricsCache = createResourceCache<LyricsData | null>();
let cachedAccountProfile: YtMusicAccountProfile | null = null;
const authChangeListeners = new Set<() => void>();

async function syncDesktopCookieFromRust(): Promise<{
  signedIn: boolean;
  loginWindowOpen: boolean;
}> {
  try {
    const res = await globalThis.fetch(`${getDesktopBaseUrl()}/__muze_ytm/status`, {
      headers: { "X-Muze-Client": "1" },
    });
    if (!res.ok) {
      return { signedIn: isYtMusicAuthenticated(), loginWindowOpen: false };
    }
    const data = (await res.json()) as {
      signedIn?: boolean;
      cookie?: string | null;
      loginWindowOpen?: boolean;
    };
    const changed = setYtMusicCookie(data.cookie ?? null);
    if (changed) {
      localStreamCache.clear();
      homeFeedCache.entries.clear();
      cachedAccountProfile = null;
    }
    return {
      signedIn: Boolean(data.signedIn && isYtMusicAuthenticated()),
      loginWindowOpen: Boolean(data.loginWindowOpen),
    };
  } catch {
    return { signedIn: isYtMusicAuthenticated(), loginWindowOpen: false };
  }
}

(globalThis as typeof globalThis & DesktopWindowGlobals).__MUZE_YTM_AUTH_CHANGED__ = () => {
  void syncDesktopCookieFromRust().finally(() => {
    for (const listener of authChangeListeners) {
      listener();
    }
  });
};

export function subscribeDesktopYtMusicAuthChanged(listener: () => void): () => void {
  authChangeListeners.add(listener);
  return () => {
    authChangeListeners.delete(listener);
  };
}

export async function desktopGetYtMusicStatus(): Promise<YtMusicAuthStatus> {
  const { signedIn, loginWindowOpen } = await syncDesktopCookieFromRust();
  if (!signedIn) {
    cachedAccountProfile = null;
    return { signedIn: false, loginWindowOpen, account: null };
  }
  if (!cachedAccountProfile) {
    cachedAccountProfile = await getYtMusicAccountProfile();
  }
  return {
    signedIn: true,
    loginWindowOpen,
    account: cachedAccountProfile,
  };
}

export async function desktopOpenYtMusicLogin(): Promise<boolean> {
  const res = await globalThis.fetch(`${getDesktopBaseUrl()}/__muze_ytm/login`, {
    method: "POST",
    headers: { "X-Muze-Client": "1" },
  });
  return res.ok;
}

export async function desktopSetYtMusicCookie(cookie: string): Promise<YtMusicAuthStatus> {
  const res = await globalThis.fetch(`${getDesktopBaseUrl()}/__muze_ytm/cookie`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Muze-Client": "1",
    },
    body: JSON.stringify({ cookie }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "Invalid YouTube Music cookie");
  }
  const data = (await res.json()) as { cookie?: string };
  setYtMusicCookie(data.cookie ?? cookie);
  localStreamCache.clear();
  homeFeedCache.entries.clear();
  cachedAccountProfile = await getYtMusicAccountProfile();
  return {
    signedIn: true,
    loginWindowOpen: false,
    account: cachedAccountProfile,
  };
}

export async function desktopLogoutYtMusic(): Promise<void> {
  await globalThis
    .fetch(`${getDesktopBaseUrl()}/__muze_ytm/logout`, {
      method: "POST",
      headers: { "X-Muze-Client": "1" },
    })
    .catch(() => {});
  setYtMusicCookie(null);
  localStreamCache.clear();
  homeFeedCache.entries.clear();
  cachedAccountProfile = null;
}

export async function desktopSyncYtMusicLibrary(): Promise<YtMusicLibrarySync> {
  await syncDesktopCookieFromRust();
  const synced = await syncYtMusicLibrary();
  if (synced.account) {
    cachedAccountProfile = synced.account;
  }
  return synced;
}

// Load persisted cookie (if any) and warm InnerTube player decipher script on boot
void syncDesktopCookieFromRust()
  .then(() => getInnertube())
  .catch(() => {});

export async function desktopGetBrowseCovers(): Promise<Record<string, string>> {
  try {
    return await cachedAsync(browseCoversCache, "default", BROWSE_TTL_MS, 1, getBrowseMoodCovers);
  } catch {
    return {};
  }
}

export async function desktopGetSearchSuggestions(query: string): Promise<SearchSuggestions> {
  const q = query.trim();
  if (!q) {
    return { queries: [], tracks: [], artists: [], albums: [], playlists: [], profiles: [] };
  }
  try {
    return await cachedAsync(suggestionsCache, q.toLowerCase(), SEARCH_TTL_MS, 150, () =>
      getSearchSuggestions(q),
    );
  } catch {
    return { queries: [], tracks: [], artists: [], albums: [], playlists: [], profiles: [] };
  }
}

export async function desktopSearchCatalog(query: string): Promise<SearchResults> {
  const q = query.trim();
  if (!q) {
    throw new Error("Missing search query");
  }
  return cachedAsync(searchCache, q.toLowerCase(), SEARCH_TTL_MS, 60, () => searchCatalog(q));
}

export async function desktopGetAlbum(id: string): Promise<AlbumDetail> {
  const album = await cachedAsync(albumCache, id, HOME_TTL_MS, 40, () => getAlbumDetail(id));
  if (!album) {
    throw new Error("Album not found");
  }
  return album;
}

export async function desktopGetArtist(id: string): Promise<ArtistDetail> {
  const artist = await cachedAsync(artistCache, id, HOME_TTL_MS, 40, () => getArtistDetail(id));
  if (!artist) {
    throw new Error("Artist not found");
  }
  return artist;
}

export async function desktopGetProfile(id: string): Promise<ProfileDetail> {
  const profile = await cachedAsync(profileCache, id, HOME_TTL_MS, 40, () => getProfileDetail(id));
  if (!profile) {
    throw new Error("Profile not found");
  }
  return profile;
}

export async function desktopGetHomeFeed(): Promise<HomeFeedData> {
  return cachedAsync(homeFeedCache, "default", HOME_TTL_MS, 1, getHomeFeedData);
}

export async function desktopGetForYouTracks(
  seedIds: string[],
  excludeIds: string[] = [],
): Promise<Track[]> {
  const seeds = Array.from(
    new Set(seedIds.map((s) => s.trim()).filter((s) => /^[\w-]{6,20}$/.test(s))),
  ).slice(0, 5);
  if (seeds.length === 0) return [];
  const exclude = Array.from(
    new Set(excludeIds.map((s) => s.trim()).filter((s) => /^[\w-]{6,20}$/.test(s))),
  ).slice(0, 30);
  try {
    return await cachedAsync(
      forYouCache,
      `${seeds.join(",")}::${exclude.join(",")}`,
      HOME_TTL_MS,
      50,
      () => getPersonalizedRecommendations(seeds, 16, exclude),
    );
  } catch {
    return [];
  }
}

export async function desktopGetRemotePlaylist(id: string): Promise<RemotePlaylistDetail> {
  const playlist = await cachedAsync(remotePlaylistCache, id, HOME_TTL_MS, 40, () =>
    getRemotePlaylist(id),
  );
  if (!playlist) {
    throw new Error("Playlist not found");
  }
  return playlist;
}

export async function desktopInspectPlaylistImportUrl(
  rawUrl: string,
): Promise<InspectPlaylistImportResult> {
  return inspectPlaylistImportUrl(rawUrl);
}

export async function desktopResolveImportedTrack(seed: ImportedTrackSeed): Promise<Track | null> {
  try {
    return await resolveImportedTrack(seed);
  } catch {
    return null;
  }
}

export async function desktopGetTrackDetails(track: Track): Promise<TrackDetails> {
  const artist = track.artist.trim();
  const artistId = track.artistId?.trim() || undefined;
  const cacheKey = `${track.sourceId}::${artist.toLowerCase()}::${artistId ?? ""}`;
  return cachedAsync(detailsCache, cacheKey, DETAILS_TTL_MS, 50, () =>
    getTrackDetails(track.sourceId, artist, artistId),
  );
}

export async function desktopGetTrackRadio(
  sourceId: string,
  options?: SmartRadioOptions,
): Promise<Track[]> {
  try {
    const hasSessionContext = Boolean(
      options &&
        ((options.anchorIds && options.anchorIds.length > 0) ||
          (options.excludeIds && options.excludeIds.length > 0) ||
          (options.excludeTitleKeys && options.excludeTitleKeys.length > 0) ||
          (options.skippedArtists && options.skippedArtists.length > 0) ||
          Boolean(options.tasteProfile)),
    );
    if (hasSessionContext) {
      return await getSmartTrackRadio(sourceId, options);
    }
    const cacheKey = `${sourceId}::${options?.seedTrack?.title ?? ""}`;
    return await cachedAsync(radioCache, cacheKey, DETAILS_TTL_MS, 40, () =>
      getSmartTrackRadio(sourceId, options),
    );
  } catch {
    return [];
  }
}

export async function desktopGetTrackMusicVideo(track: Track): Promise<TrackMusicVideo | null> {
  try {
    const title = track.title.trim();
    const artist = track.artist.trim();
    if (!title || !artist) return null;
    const cacheKey = `${track.sourceId}::${title.toLowerCase()}::${artist.toLowerCase()}`;
    return await cachedAsync(mvCache, cacheKey, DETAILS_TTL_MS, 200, () =>
      findOfficialMusicVideo({
        title,
        artist,
        artistId: track.artistId,
        durationSec: track.durationSec > 0 ? track.durationSec : undefined,
        excludeVideoId: track.sourceId,
      }),
    );
  } catch {
    return null;
  }
}

export async function desktopPrepareTrack(sourceId: string, quality: AudioQuality): Promise<boolean> {
  if (!/^[\w-]{6,20}$/.test(sourceId)) return false;
  try {
    const source = await resolveDesktopStreamSource(sourceId, "audio", quality, false);
    return await registerStreamWithRust({
      key: streamCacheKey(sourceId, "audio", quality),
      url: source.url,
      mimeType: source.mimeType,
      itag: source.itag,
      bitrate: source.bitrate,
      audioOnly: Boolean(source.audioOnly),
      warm: true,
    });
  } catch {
    return false;
  }
}

export async function desktopPrepareVideo(videoId: string): Promise<boolean> {
  if (!/^[\w-]{6,20}$/.test(videoId)) return false;
  try {
    const source = await resolveDesktopStreamSource(videoId, "video", "hifi", false);
    return await registerStreamWithRust({
      key: streamCacheKey(videoId, "video", "hifi"),
      url: source.url,
      mimeType: source.mimeType,
      itag: source.itag,
      bitrate: source.bitrate,
      audioOnly: Boolean(source.audioOnly),
      warm: true,
    });
  } catch {
    return false;
  }
}

export async function desktopGetLyrics(
  track: Track,
  spicyLyricsKey?: string,
  durationOverrideSec?: number,
): Promise<LyricsData | null> {
  const title = track.title.trim();
  const artist = track.artist.trim();
  if (!title || !artist) return null;
  const album = track.album?.trim() || undefined;
  const dur = track.durationSec > 0 ? track.durationSec : (durationOverrideSec ?? 0);
  const durationSec = dur > 0 ? Math.round(dur) : undefined;
  const spicyKey = spicyLyricsKey?.trim() || undefined;
  const cacheKey = `v2::${track.sourceId}::${title.toLowerCase()}::${artist.toLowerCase()}::${(album ?? "").toLowerCase()}::${durationSec ?? 0}::${spicyKey ?? ""}`;

  const lyrics = await cachedAsync(lyricsCache, cacheKey, DETAILS_TTL_MS, 200, () =>
    fetchLyrics(
      {
        videoId: track.sourceId,
        title,
        artist,
        album,
        durationSec,
      },
      spicyKey,
    ),
  );

  if (!lyrics) {
    lyricsCache.entries.delete(cacheKey);
  } else if (lyrics.syncType !== "word") {
    const entry = lyricsCache.entries.get(cacheKey);
    if (entry) {
      entry.expiresAt = Math.min(entry.expiresAt, Date.now() + 2 * 60 * 1000);
    }
  }
  return lyrics;
}
