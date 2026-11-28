import type {
  AlbumDetail,
  ArtistDetail,
  LyricsData,
  SearchResults,
  Track,
  TrackDetails,
} from "@muze/core";

export async function searchCatalog(query: string): Promise<SearchResults> {
  const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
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

export function getStreamUrl(sourceId: string): string {
  return `/api/tracks/${encodeURIComponent(sourceId)}/stream`;
}

const preparedAt = new Map<string, number>();
const PREPARE_TTL_MS = 5 * 60 * 1000;

// Best-effort pre-warm resolves stream URL + opening audio chunk ahead of user click
export function prepareTrack(sourceId: string): void {
  if (!sourceId) return;
  const now = Date.now();
  const prev = preparedAt.get(sourceId);
  if (prev && now - prev < PREPARE_TTL_MS) return;
  preparedAt.set(sourceId, now);

  void fetch(`/api/tracks/${encodeURIComponent(sourceId)}/prepare`, {
    priority: "low",
  } as RequestInit)
    .then((res) => {
      if (!res.ok) preparedAt.delete(sourceId);
    })
    .catch(() => {
      preparedAt.delete(sourceId);
    });
}

export async function getLyrics(track: Track, spicyLyricsKey?: string): Promise<LyricsData | null> {
  const params = new URLSearchParams({
    title: track.title,
    artist: track.artist,
    videoId: track.sourceId,
  });
  if (track.durationSec > 0) {
    params.set("duration", String(track.durationSec));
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
