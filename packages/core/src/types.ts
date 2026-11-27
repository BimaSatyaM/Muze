export type SourceType = "ytmusic";

export interface Track {
  id: string;
  sourceType: SourceType;
  sourceId: string;
  title: string;
  artist: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  durationSec: number;
  thumbnailUrl: string;
}

export interface ArtistSummary {
  id: string;
  name: string;
  subtitle?: string;
  thumbnailUrl: string;
}

export interface AlbumSummary {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  year?: string;
  thumbnailUrl: string;
}

export interface SearchResults {
  tracks: Track[];
  artists: ArtistSummary[];
  albums: AlbumSummary[];
}

export interface AlbumDetail extends AlbumSummary {
  subtitle?: string;
  tracks: Track[];
}

export interface ArtistDetail {
  id: string;
  name: string;
  description?: string;
  thumbnailUrl: string;
  topTracks: Track[];
  albums: AlbumSummary[];
}

export interface Playlist {
  id: string;
  name: string;
  coverUrl?: string;
  tracks: Track[];
  createdAt: number;
  updatedAt: number;
}

export interface LyricsWord {
  startMs: number;
  endMs: number;
  text: string;
  noSpaceAfter?: boolean;
}

export interface LyricsLine {
  startMs: number;
  endMs?: number;
  text: string;
  words?: LyricsWord[];
}

export type LyricsProvider = "spicylyrics" | "betterlyrics" | "lrclib" | "ytmusic";

export interface LyricsData {
  provider: LyricsProvider;
  syncType: "word" | "line" | "plain";
  lines: LyricsLine[];
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}
