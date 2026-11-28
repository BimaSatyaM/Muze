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
  monthlyAudience?: string;
  description?: string;
  thumbnailUrl: string;
  topTracks: Track[];
  albums: AlbumSummary[];
}

export interface TrackCredit {
  name: string;
  roles: string[];
}

export interface TrackDetails {
  artistId?: string;
  artistName: string;
  artistThumbnailUrl?: string;
  monthlyAudience?: string;
  artistBio?: string;
  releaseDate?: string;
  label?: string;
  credits: TrackCredit[];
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

export function upgradeThumbnailUrl(url: string): string {
  if (!url) return "";
  if (url.includes("googleusercontent.com") || url.includes("ggpht.com")) {
    return url
      .replace(/=w(\d+)-h(\d+)/, (full, wStr, hStr) => {
        const w = Number(wStr);
        const h = Number(hStr);
        return Math.min(w, h) < 544 || Math.max(w, h) > 600 ? "=w544-h544" : full;
      })
      .replace(/=s(\d+)/, (full, sStr) => {
        const s = Number(sStr);
        return s < 544 || s > 600 ? "=s544" : full;
      });
  }
  if (url.includes("i.ytimg.com/vi/")) {
    return url.replace(/\/(default|mqdefault)\.jpg(?:\?.*)?$/, "/hqdefault.jpg");
  }
  return url;
}

const KNOWN_CREDIT_ROLES = new Set([
  "producer",
  "co-producer",
  "executive producer",
  "composer",
  "lyricist",
  "writer",
  "songwriter",
  "vocals",
  "background vocals",
  "associated performer",
  "main artist",
  "featured",
  "guitar",
  "bass",
  "drums",
  "keyboards",
  "piano",
  "strings",
  "arranger",
  "mixing engineer",
  "mastering engineer",
  "recording engineer",
  "mixing second engineer",
  "mastering second engineer",
  "mixer",
  "engineer",
  "studio personnel",
  "author",
]);

export function parseYouTubeTrackCredits(
  description: string,
  mainArtist?: string,
): { releaseDate?: string; label?: string; credits: TrackCredit[] } {
  const byPerson = new Map<string, TrackCredit>();
  const addRole = (rawName: string, role: string) => {
    const name = rawName.trim();
    const cleanRole = role.trim();
    if (!name || !cleanRole) return;
    const key = name.toLowerCase();
    const existing = byPerson.get(key);
    if (existing) {
      if (!existing.roles.some((r) => r.toLowerCase() === cleanRole.toLowerCase())) {
        existing.roles.push(cleanRole);
      }
    } else {
      byPerson.set(key, { name, roles: [cleanRole] });
    }
  };

  const primary = mainArtist?.split(",")[0]?.trim();
  if (primary) {
    addRole(primary, "Main Artist");
  }

  let releaseDate: string | undefined;
  let label: string | undefined;

  for (const rawLine of description.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("℗")) {
      if (!label) label = line;
      continue;
    }

    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;

    const left = line.slice(0, colonIdx).trim();
    const right = line.slice(colonIdx + 1).trim();
    if (!right) continue;

    if (left.toLowerCase() === "released on") {
      releaseDate = right;
      continue;
    }

    const parts = left.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) continue;
    if (!parts.every((p) => KNOWN_CREDIT_ROLES.has(p.toLowerCase()))) continue;

    for (const role of parts) {
      addRole(right, role);
    }
  }

  return {
    ...(releaseDate ? { releaseDate } : {}),
    ...(label ? { label } : {}),
    credits: Array.from(byPerson.values()),
  };
}
