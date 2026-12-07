import type { QueryClient } from "@tanstack/react-query";
import type {
  AlbumDetail,
  ArtistDetail,
  AudioQuality,
  HomeFeedData,
  LyricsData,
  ProfileDetail,
  RemotePlaylistDetail,
  SearchResults,
  SearchSuggestions,
  Track,
  TrackDetails,
  TrackMusicVideo,
} from "@muze/core";
import { usePlayerStore } from "../store/player.ts";

export async function getBrowseCovers(
  moods: ReadonlyArray<{ label: string; query: string }>,
): Promise<Record<string, string>> {
  try {
    const res = await fetch("/api/search/browse");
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
  const res = await fetch(`/api/search/suggestions?q=${encodeURIComponent(query)}`, { signal });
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
  const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Search failed (${res.status})`);
  }
  return (await res.json()) as SearchResults;
}

export async function getAlbum(id: string): Promise<AlbumDetail> {
  const res = await fetch(`/api/albums/${encodeURIComponent(id)}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to load album (${res.status})`);
  }
  const data = (await res.json()) as { album: AlbumDetail };
  return data.album;
}

export async function getArtist(id: string): Promise<ArtistDetail> {
  const res = await fetch(`/api/artists/${encodeURIComponent(id)}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to load artist (${res.status})`);
  }
  const data = (await res.json()) as { artist: ArtistDetail };
  return data.artist;
}

export async function getProfile(id: string): Promise<ProfileDetail> {
  const res = await fetch(`/api/profiles/${encodeURIComponent(id)}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to load profile (${res.status})`);
  }
  const data = (await res.json()) as { profile: ProfileDetail };
  return data.profile;
}

export async function getHomeFeed(): Promise<HomeFeedData> {
  const res = await fetch("/api/home/feed");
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
  try {
    const params = new URLSearchParams({ seeds: seedIds.slice(0, 5).join(",") });
    if (excludeIds.length > 0) {
      params.set("exclude", excludeIds.slice(0, 25).join(","));
    }
    const res = await fetch(`/api/home/for-you?${params}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { tracks?: Track[] };
    return Array.isArray(data.tracks) ? data.tracks : [];
  } catch {
    return [];
  }
}

export async function getRemotePlaylist(id: string): Promise<RemotePlaylistDetail> {
  const res = await fetch(`/api/playlists/${encodeURIComponent(id)}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to load playlist (${res.status})`);
  }
  const data = (await res.json()) as { playlist: RemotePlaylistDetail };
  return data.playlist;
}

export async function getTrackDetails(track: Track): Promise<TrackDetails> {
  const params = new URLSearchParams({ artist: track.artist });
  if (track.artistId) params.set("artistId", track.artistId);
  const res = await fetch(`/api/tracks/${encodeURIComponent(track.sourceId)}/details?${params}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to load track details (${res.status})`);
  }
  const data = (await res.json()) as { details: TrackDetails };
  return data.details;
}

export async function getTrackRadio(sourceId: string): Promise<Track[]> {
  try {
    const res = await fetch(`/api/tracks/${encodeURIComponent(sourceId)}/radio`);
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
  return `/api/tracks/${encodeURIComponent(sourceId)}/stream?quality=${encodeURIComponent(q)}${bust}`;
}

export function getVideoStreamUrl(videoId: string): string {
  return `/api/tracks/${encodeURIComponent(videoId)}/stream?video=1`;
}

export async function getTrackMusicVideo(track: Track): Promise<TrackMusicVideo | null> {
  try {
    const params = new URLSearchParams({
      title: track.title,
      artist: track.artist,
    });
    if (track.artistId) params.set("artistId", track.artistId);
    if (track.durationSec > 0) params.set("duration", String(track.durationSec));
    const res = await fetch(`/api/tracks/${encodeURIComponent(track.sourceId)}/mv?${params}`);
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

  void fetch(`/api/tracks/${encodeURIComponent(sourceId)}/prepare?quality=${encodeURIComponent(q)}`, {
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

  void fetch(`/api/tracks/${encodeURIComponent(videoId)}/prepare?video=1`, {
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
  const res = await fetch(`/api/lyrics?${params}`, { headers });
  if (!res.ok) return null;
  const data = (await res.json()) as { lyrics: LyricsData | null };
  return data.lyrics;
}
