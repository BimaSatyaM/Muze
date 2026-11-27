import type { AlbumDetail, ArtistDetail, LyricsData, SearchResults, Track } from "@muze/core";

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

export function getStreamUrl(sourceId: string): string {
  return `/api/tracks/${encodeURIComponent(sourceId)}/stream`;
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
