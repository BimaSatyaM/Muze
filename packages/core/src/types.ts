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

export interface ProfileSummary {
  id: string;
  name: string;
  handle?: string;
  subtitle?: string;
  thumbnailUrl: string;
}

export interface ProfileDetail extends ProfileSummary {
  description?: string;
  playlists: RemotePlaylistSummary[];
  tracks: Track[];
}

export interface SearchResults {
  tracks: Track[];
  artists: ArtistSummary[];
  albums: AlbumSummary[];
  playlists: RemotePlaylistSummary[];
  profiles: ProfileSummary[];
}

export interface SearchSuggestions {
  queries: string[];
  tracks: Track[];
  artists: ArtistSummary[];
  albums: AlbumSummary[];
  playlists: RemotePlaylistSummary[];
  profiles: ProfileSummary[];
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

export interface VideoCandidate {
  id: string;
  title: string;
  authors?: Array<{ name?: string; id?: string }>;
  durationSec?: number;
}

export interface TrackMusicVideo {
  videoId: string;
  title: string;
  durationSec?: number;
}

export interface RemotePlaylistSummary {
  id: string;
  title: string;
  subtitle?: string;
  author?: string;
  authorId?: string;
  thumbnailUrl: string;
}

export interface RemotePlaylistDetail extends RemotePlaylistSummary {
  secondSubtitle?: string;
  tracks: Track[];
}

export interface HomeFeedData {
  hitsTitle: string;
  hitsPlaylists: RemotePlaylistSummary[];
  globalHitsPlaylists: RemotePlaylistSummary[];
  communityPlaylists: RemotePlaylistSummary[];
  trendingTracks: Track[];
  quickPicks: Track[];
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
      .replace(/=w(\d+)(?:(-c))?-h(\d+)/, (full, wStr, crop, hStr) => {
        const w = Number(wStr);
        const h = Number(hStr);
        return Math.min(w, h) < 544 || Math.max(w, h) > 600
          ? `=w544${(crop as string | undefined) ?? ""}-h544`
          : full;
      })
      .replace(/=s(\d+)/, (full, sStr) => {
        const s = Number(sStr);
        return s < 544 || s > 600 ? "=s544" : full;
      });
  }
  if (url.includes("i.ytimg.com/vi/")) {
    return url.replace(/\/(default|mqdefault)\.jpg(?:\?.*)?$/, "/hqdefault.jpg");
  }
  if (url.includes("spotifycdn.com/image/") || url.includes("i.scdn.co/image/")) {
    return url
      .replace(/\/ab67706f0000000[12]([a-f0-9]{24})/i, "/ab67706f00000003$1")
      .replace(/\/ab67706c0000(?:6c11|da84)([a-f0-9]{24})/i, "/ab67706c0000bebb$1");
  }
  if (url.includes("mosaic.scdn.co/")) {
    return url.replace(/\/(60|300)\//, "/640/");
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

export function normalizeMatchText(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractBaseSongTitle(title: string): string {
  return title
    .replace(/\s*[\(\[][^)\]]*[\)\]]/g, " ")
    .replace(
      /\s+-\s+(?:remaster(?:ed)?|live|acoustic|radio edit|single|album|mono|stereo|deluxe|version|explicit|clean|bonus|from\s+).*$/i,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();
}

const DISQUALIFIED_VIDEO_RE =
  /\b(lyrics?|lirik|karaoke|instrumental|slowed|reverb|sped up|nightcore|cover|reaction|tutorial|official audio|audio only|teaser|trailer|behind the scenes|making of|8d audio|1 hour|loop)\b/i;

const OFFICIAL_MV_TITLE_RE = /\b(official\s+(music\s+)?video|official\s+mv|music\s+video)\b/i;
const VISUALIZER_TITLE_RE = /\bvisualizer\b/i;
const SOFT_PENALTY_TITLE_RE = /\b(live|acoustic|concert|session|performance|choreography|dance)\b/i;

function authorMatchesTrack(
  authors: Array<{ name?: string; id?: string }> | undefined,
  artistList: string[],
  artistId?: string,
): boolean {
  if (!authors || authors.length === 0) return false;
  if (artistId && authors.some((a) => a.id && a.id === artistId)) return true;

  for (const author of authors) {
    const normAuthor = normalizeMatchText(author.name ?? "");
    if (!normAuthor) continue;
    for (const artistName of artistList) {
      if (!artistName) continue;
      if (normAuthor === artistName) return true;
      if (artistName.length >= 3 && (normAuthor.includes(artistName) || artistName.includes(normAuthor))) {
        return true;
      }
    }
  }
  return false;
}

function titleMatchesBaseSong(candidateTitle: string, baseTitle: string): boolean {
  const normBase = normalizeMatchText(baseTitle);
  const normCandidate = normalizeMatchText(extractBaseSongTitle(candidateTitle) || candidateTitle);
  if (!normBase || !normCandidate) return false;
  if (normCandidate.includes(normBase)) return true;

  const baseWords = normBase.split(" ").filter(Boolean);
  const candidateWords = new Set(normCandidate.split(" ").filter(Boolean));
  if (baseWords.length === 1) {
    return candidateWords.has(baseWords[0]);
  }
  const matched = baseWords.filter((word) => candidateWords.has(word)).length;
  return matched / baseWords.length >= 0.75;
}

export function pickOfficialMusicVideo(
  candidates: VideoCandidate[],
  track: { title: string; artist: string; artistId?: string; durationSec?: number; excludeVideoId?: string },
): TrackMusicVideo | null {
  const baseTitle = extractBaseSongTitle(track.title) || track.title;
  const artistList = track.artist
    .split(/\s*(?:,|&|\/|\bx\b|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*/i)
    .map((part) => normalizeMatchText(part))
    .filter(Boolean);

  let best: { candidate: VideoCandidate; score: number } | null = null;

  for (const candidate of candidates) {
    if (!candidate.id || !candidate.title) continue;
    if (track.excludeVideoId && candidate.id === track.excludeVideoId) continue;
    if (candidate.durationSec !== undefined && candidate.durationSec > 0) {
      if (candidate.durationSec < 60 || candidate.durationSec > 600) continue;
    }
    if (DISQUALIFIED_VIDEO_RE.test(candidate.title)) continue;
    if (!authorMatchesTrack(candidate.authors, artistList, track.artistId)) continue;
    if (!titleMatchesBaseSong(candidate.title, baseTitle)) continue;

    let score = 0;
    if (OFFICIAL_MV_TITLE_RE.test(candidate.title)) score += 40;
    if (VISUALIZER_TITLE_RE.test(candidate.title)) score += 20;
    if (track.artistId && candidate.authors?.some((a) => a.id === track.artistId)) score += 25;
    if (track.durationSec && track.durationSec > 0 && candidate.durationSec && candidate.durationSec > 0) {
      const diff = Math.abs(candidate.durationSec - track.durationSec);
      if (diff <= 90) score += 15;
      else if (diff > 180) score -= 20;
    }
    if (SOFT_PENALTY_TITLE_RE.test(candidate.title)) score -= 15;

    if (!best || score > best.score) {
      best = { candidate, score };
    }
  }

  if (!best) return null;
  return {
    videoId: best.candidate.id,
    title: best.candidate.title,
    ...(best.candidate.durationSec ? { durationSec: best.candidate.durationSec } : {}),
  };
}

export function interleaveRecommendations(
  lists: Track[][],
  excludeIds: Iterable<string>,
  limit = 16,
): Track[] {
  const excluded = new Set<string>(excludeIds);
  const seen = new Set<string>();
  const result: Track[] = [];
  let maxLen = 0;

  for (const list of lists) {
    if (list.length > maxLen) maxLen = list.length;
  }

  for (let i = 0; i < maxLen && result.length < limit; i++) {
    for (const list of lists) {
      const track = list[i];
      if (!track) continue;
      if (excluded.has(track.sourceId) || excluded.has(track.id)) continue;
      if (seen.has(track.sourceId) || seen.has(track.id)) continue;
      seen.add(track.sourceId);
      seen.add(track.id);
      result.push(track);
      if (result.length >= limit) break;
    }
  }

  return result;
}

export function primaryArtistKey(artist: string): string {
  const cleaned =
    artist
      .replace(/\s*-\s*topic\s*$/i, "")
      .split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|·)\s*/i)[0]
      ?.trim()
      .toLowerCase() ?? "";
  return cleaned === "unknown artist" ? "" : cleaned;
}

export interface TasteSeedInput {
  recentlyPlayed: readonly Track[];
  likedTracks: readonly Track[];
  playlistTracks?: readonly Track[];
  trackPlayCounts?: Readonly<Record<string, number>>;
  artistPlayCounts?: Readonly<Record<string, number>>;
}

export function selectTasteSeeds(input: TasteSeedInput, maxSeeds = 5): string[] {
  const likedIds = new Set<string>();
  const playlistIds = new Set<string>();
  const recentIndex = new Map<string, number>();
  const candidates = new Map<string, { track: Track; order: number }>();
  let order = 0;

  const register = (track: Track) => {
    if (!track.sourceId || candidates.has(track.sourceId)) return;
    candidates.set(track.sourceId, { track, order: order++ });
  };

  input.recentlyPlayed.forEach((track, idx) => {
    if (!track.sourceId) return;
    if (!recentIndex.has(track.sourceId)) {
      recentIndex.set(track.sourceId, idx);
    }
    register(track);
  });
  for (const track of input.likedTracks) {
    if (!track.sourceId) continue;
    likedIds.add(track.sourceId);
    register(track);
  }
  for (const track of input.playlistTracks ?? []) {
    if (!track.sourceId) continue;
    playlistIds.add(track.sourceId);
    register(track);
  }

  const trackCounts = input.trackPlayCounts ?? {};
  const artistCounts = input.artistPlayCounts ?? {};

  const scored: Array<{ sourceId: string; artistKey: string; score: number; order: number }> = [];
  for (const [sourceId, { track, order: itemOrder }] of candidates) {
    const artistKey = primaryArtistKey(track.artist);
    const plays = Math.max(trackCounts[sourceId] ?? 0, recentIndex.has(sourceId) ? 1 : 0);
    const artistPlays = artistKey ? (artistCounts[artistKey] ?? 0) : 0;
    const recIdx = recentIndex.get(sourceId);

    let score = 0;
    if (likedIds.has(sourceId)) score += 6;
    if (playlistIds.has(sourceId)) score += 4;
    score += Math.min(plays, 8) * 1.8;
    score += Math.min(artistPlays, 10) * 1.4;
    if (recIdx !== undefined) {
      score += Math.max(0, 20 - recIdx) * 0.12;
    }
    scored.push({ sourceId, artistKey, score, order: itemOrder });
  }

  scored.sort((a, b) => b.score - a.score || a.order - b.order);

  const selected: string[] = [];
  const selectedSet = new Set<string>();
  const perArtist = new Map<string, number>();

  const trySelect = (item: (typeof scored)[number], artistCap: number): boolean => {
    if (selectedSet.has(item.sourceId)) return false;
    if (item.artistKey) {
      const used = perArtist.get(item.artistKey) ?? 0;
      if (used >= artistCap) return false;
      perArtist.set(item.artistKey, used + 1);
    }
    selectedSet.add(item.sourceId);
    selected.push(item.sourceId);
    return true;
  };

  // Blend latest-session vibe (highest-affinity tracks from recent 12 plays) with all-time core taste
  const recentQuota = Math.min(2, Math.floor(maxSeeds / 2));
  for (const item of scored) {
    if (selected.length >= recentQuota) break;
    const recIdx = recentIndex.get(item.sourceId);
    if (recIdx !== undefined && recIdx < 12) {
      trySelect(item, 1);
    }
  }

  const pickWithCap = (artistCap: number) => {
    for (const item of scored) {
      if (selected.length >= maxSeeds) break;
      trySelect(item, artistCap);
    }
  };

  pickWithCap(1);
  if (selected.length < maxSeeds) pickWithCap(2);
  if (selected.length < maxSeeds) pickWithCap(maxSeeds);

  return selected;
}

export function rankTasteRecommendations(
  lists: Track[][],
  excludeIds: Iterable<string>,
  limit = 16,
): Track[] {
  const excluded = new Set<string>(excludeIds);
  const artistSeeds = new Map<string, Set<number>>();
  const entries = new Map<
    string,
    { track: Track; artistKey: string; seedIndices: Set<number>; rankScore: number; order: number }
  >();
  let order = 0;

  lists.forEach((list, listIdx) => {
    list.forEach((track, pos) => {
      if (!track?.sourceId) return;
      if (excluded.has(track.sourceId) || excluded.has(track.id)) return;
      const artistKey = primaryArtistKey(track.artist);
      if (artistKey) {
        let set = artistSeeds.get(artistKey);
        if (!set) {
          set = new Set<number>();
          artistSeeds.set(artistKey, set);
        }
        set.add(listIdx);
      }

      const posWeight = 1.6 / (1 + pos * 0.18);
      const existing = entries.get(track.sourceId);
      if (existing) {
        existing.seedIndices.add(listIdx);
        existing.rankScore += posWeight;
      } else {
        entries.set(track.sourceId, {
          track,
          artistKey,
          seedIndices: new Set([listIdx]),
          rankScore: posWeight,
          order: order++,
        });
      }
    });
  });

  const ranked = Array.from(entries.values())
    .map((entry) => {
      const artistOverlap = entry.artistKey
        ? (artistSeeds.get(entry.artistKey)?.size ?? 1)
        : 1;
      const score =
        entry.seedIndices.size * 5 + artistOverlap * 2.2 + entry.rankScore;
      return { ...entry, score };
    })
    .sort((a, b) => b.score - a.score || a.order - b.order);

  const out: Track[] = [];
  const chosen = new Set<string>();
  const artistCount = new Map<string, number>();

  const fill = (cap: number) => {
    for (const item of ranked) {
      if (out.length >= limit) break;
      if (chosen.has(item.track.sourceId)) continue;
      if (item.artistKey) {
        const count = artistCount.get(item.artistKey) ?? 0;
        if (count >= cap) continue;
        artistCount.set(item.artistKey, count + 1);
      }
      chosen.add(item.track.sourceId);
      out.push(item.track);
    }
  };

  fill(2);
  if (out.length < limit) fill(limit);
  return out;
}

export type AudioQuality = "low" | "normal" | "high" | "hifi";

export const AUDIO_QUALITIES: readonly AudioQuality[] = ["low", "normal", "high", "hifi"];
export const DEFAULT_AUDIO_QUALITY: AudioQuality = "normal";

export function normalizeAudioQuality(value: unknown): AudioQuality {
  if (typeof value === "string" && (AUDIO_QUALITIES as readonly string[]).includes(value)) {
    return value as AudioQuality;
  }
  return DEFAULT_AUDIO_QUALITY;
}

export function requiresYtMusicAccount(quality: AudioQuality): boolean {
  return quality === "high" || quality === "hifi";
}

export interface AudioFormatCandidate {
  bitrate?: number;
  mimeType?: string;
}

export function selectAudioFormatByQuality<T extends AudioFormatCandidate>(
  formats: readonly T[],
  quality: AudioQuality,
): T | null {
  if (formats.length === 0) return null;
  const sorted = [...formats].sort((a, b) => (a.bitrate ?? 0) - (b.bitrate ?? 0));

  if (quality === "low") {
    return sorted[0] ?? null;
  }
  if (quality === "hifi") {
    return sorted[sorted.length - 1] ?? null;
  }
  if (quality === "normal") {
    const target = 96_000;
    let best = sorted[0]!;
    let bestDiff = Math.abs((best.bitrate ?? 0) - target);
    for (let i = 1; i < sorted.length; i++) {
      const candidate = sorted[i]!;
      const diff = Math.abs((candidate.bitrate ?? 0) - target);
      if (diff < bestDiff) {
        best = candidate;
        bestDiff = diff;
      }
    }
    return best;
  }

  let bestHigh: T | null = null;
  for (const candidate of sorted) {
    if ((candidate.bitrate ?? 0) <= 192_000) {
      bestHigh = candidate;
    }
  }
  return bestHigh ?? sorted[sorted.length - 1] ?? null;
}

export type SeasonalTheme = "off" | "auto" | "winter" | "summer";
export type ActiveSeason = "winter" | "summer" | null;

export function normalizeSeasonalTheme(
  value: unknown,
  fallback: SeasonalTheme = "off",
): SeasonalTheme {
  if (value === "off" || value === "auto" || value === "winter" || value === "summer") {
    return value;
  }
  return fallback;
}

export function resolveActiveSeason(setting: SeasonalTheme, now = new Date()): ActiveSeason {
  if (setting === "off") return null;
  if (setting === "winter" || setting === "summer") return setting;
  const month = now.getMonth();
  // shortcut: two-season calendar split (Apr-Sep summer, Oct-Mar winter), upgrade when spring/autumn land
  return month >= 3 && month <= 8 ? "summer" : "winter";
}

export function parseProfileSubtitle(raw?: string): { handle?: string; subtitle?: string } {
  if (!raw) return {};
  const cleaned = raw
    .replace(/^profile(?:\s*[•·-]\s*)?/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || /^0(?:\s+subscribers?)?$/i.test(cleaned)) {
    return {};
  }
  const handleMatch = cleaned.match(/@[\w.-]+/);
  const handle = handleMatch?.[0];
  const subtitle = /^\d+(?:\.\d+)?[KMB]?$/i.test(cleaned) ? `${cleaned} subscribers` : cleaned;
  return {
    ...(handle ? { handle } : {}),
    subtitle,
  };
}

export interface YtMusicAccountProfile {
  name: string;
  handle?: string;
  avatarUrl?: string;
}

export interface YtMusicSyncedPlaylist {
  id: string;
  name: string;
  coverUrl?: string;
  tracks: Track[];
}

export interface YtMusicAuthStatus {
  signedIn: boolean;
  loginWindowOpen?: boolean;
  account?: YtMusicAccountProfile | null;
}

export interface YtMusicLibrarySync {
  account: YtMusicAccountProfile | null;
  likedTracks: Track[];
  playlists: YtMusicSyncedPlaylist[];
}

export function normalizeYtMusicCookie(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^\s*cookie\s*:\s*/i, "")
    .replace(/[\r\n]+/g, "; ")
    .trim();
  if (!cleaned) return null;

  const map = new Map<string, string>();
  for (const part of cleaned.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!name || !val) continue;
    map.set(name, val);
  }

  const sapisid =
    map.get("SAPISID") ?? map.get("__Secure-3PAPISID") ?? map.get("__Secure-1PAPISID");
  const sid = map.get("SID") ?? map.get("__Secure-3PSID") ?? map.get("__Secure-1PSID");
  if (!sapisid || !sid) return null;

  if (!map.has("SAPISID")) {
    map.set("SAPISID", sapisid);
  }

  const pairs: string[] = [];
  for (const [k, v] of map.entries()) {
    pairs.push(`${k}=${v}`);
  }
  return pairs.join("; ");
}

export function hasYtMusicAuthCookie(raw: string | null | undefined): boolean {
  return normalizeYtMusicCookie(raw) !== null;
}

// Map linear 0..1 UI slider to a 50 dB logarithmic gain curve so low slider levels stay genuinely quiet
const VOLUME_DYNAMIC_RANGE = 316.22776601683796;

export function toPerceptualVolume(slider: number): number {
  const clamped = Number.isFinite(slider) ? Math.min(1, Math.max(0, slider)) : 0;
  if (clamped <= 0) return 0;
  if (clamped >= 1) return 1;
  return (Math.pow(VOLUME_DYNAMIC_RANGE, clamped) - 1) / (VOLUME_DYNAMIC_RANGE - 1);
}
