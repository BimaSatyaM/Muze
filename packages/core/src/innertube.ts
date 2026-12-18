import { Innertube, Log, Platform, type Types } from "youtubei.js";
import {
  extractBaseSongTitle,
  parseProfileSubtitle,
  parseYouTubeTrackCredits,
  pickOfficialMusicVideo,
  primaryArtistKey,
  rankTasteRecommendations,
  selectAudioFormatByQuality,
  upgradeThumbnailUrl,
  type AudioQuality,
  type AlbumDetail,
  type AlbumSummary,
  type ArtistDetail,
  type ArtistSummary,
  type HomeFeedData,
  type ProfileDetail,
  type ProfileSummary,
  type RemotePlaylistDetail,
  type RemotePlaylistSummary,
  type SearchResults,
  type SearchSuggestions,
  type Track,
  type TrackDetails,
  type TrackMusicVideo,
  type VideoCandidate,
  type YtMusicAccountProfile,
  type YtMusicLibrarySync,
  type YtMusicSyncedPlaylist,
  interleaveRecommendations,
} from "./types.ts";
import {
  detectTrackVariantTags,
  findResonantTasteBridges,
  rankSmartRadioCandidates,
  scorePlaylistTitle,
  type RadioPlaylistPool,
  type SmartRadioOptions,
} from "./radio.ts";
import {
  parsePlaylistSourceUrl,
  parseSpotifyEmbedHtml,
  pickBestImportedTrackMatch,
  type ImportedTrackSeed,
  type InspectPlaylistImportResult,
} from "./playlist-import.ts";
import {
  UnrestrictedHeaders,
  engineFetch,
  getCustomEngineFetch,
  getEngineCookie,
  setEngineCookie,
  shouldUseServerHeaders,
} from "./engine-runtime.ts";

// Silence youtubei.js JIT parser warnings for newly rolled-out YouTube badge nodes
Log.setLevel(Log.Level.NONE);

// Required in youtubei.js v18+ so decipher() can evaluate YouTube player n/sig transforms
Platform.shim.eval = async (
  data: Types.BuildScriptResult,
  env: Record<string, Types.VMPrimative>,
) => {
  const properties: string[] = [];
  if (env.n !== undefined) {
    properties.push(`n: exportedVars.nFunction(${JSON.stringify(env.n)})`);
  }
  if (env.sig !== undefined) {
    properties.push(`sig: exportedVars.sigFunction(${JSON.stringify(env.sig)})`);
  }
  const code = `${data.output}\nreturn { ${properties.join(", ")} };`;
  return new Function(code)() as Types.EvalResult;
};

const INNERTUBE_SESSION_TTL_MS = 3 * 60 * 60 * 1000;
let ytPromise: Promise<Innertube> | null = null;
let ytCreatedAt = 0;

export function resetInnertubeSession(): void {
  ytPromise = null;
  ytCreatedAt = 0;
}

export function setYtMusicCookie(cookie: string | null | undefined): boolean {
  const changed = setEngineCookie(cookie);
  if (changed) {
    resetInnertubeSession();
  }
  return changed;
}

export function isYtMusicAuthenticated(): boolean {
  return Boolean(getEngineCookie());
}

export function getInnertube(): Promise<Innertube> {
  if (!ytPromise || Date.now() - ytCreatedAt > INNERTUBE_SESSION_TTL_MS) {
    ytCreatedAt = Date.now();
    const customFetch = getCustomEngineFetch();
    const cookie = getEngineCookie();
    if (customFetch) {
      Platform.shim.fetch = customFetch;
    }
    if (shouldUseServerHeaders()) {
      Platform.shim.server = true;
      Platform.shim.Headers = UnrestrictedHeaders as unknown as typeof Headers;
    }
    ytPromise = Innertube.create({
      retrieve_player: true,
      generate_session_locally: true,
      ...(cookie ? { cookie } : {}),
      ...(customFetch ? { fetch: customFetch } : {}),
    }).catch((err) => {
      ytPromise = null;
      ytCreatedAt = 0;
      throw err;
    });
  }
  return ytPromise;
}

interface RawEndpoint {
  payload?: { browseId?: string; playlistId?: string; videoId?: string };
}

interface RawTextObj {
  text?: string;
  runs?: Array<{ text?: string; endpoint?: RawEndpoint }>;
}

interface RawThumb {
  url?: string;
  width?: number;
}

interface RawItem {
  id?: string;
  video_id?: string;
  item_type?: string;
  title?: string | RawTextObj;
  name?: string;
  subtitle?: string | RawTextObj;
  second_subtitle?: string | RawTextObj;
  strapline_text_one?: string | RawTextObj;
  description?: string | RawTextObj;
  subscribers?: string;
  year?: string;
  artists?: Array<{ name?: string; channel_id?: string }>;
  authors?: Array<{ name?: string; channel_id?: string }>;
  author?: { name?: string; channel_id?: string };
  album?: { id?: string; name?: string };
  duration?: { seconds?: number };
  thumbnail?: RawThumb[] | { contents?: RawThumb[] };
  thumbnails?: RawThumb[];
  flex_columns?: Array<{ title?: RawTextObj }>;
  endpoint?: RawEndpoint;
}

function textOf(val: string | RawTextObj | undefined): string {
  if (!val) return "";
  return typeof val === "string" ? val : (val.text ?? "");
}

function pickThumbnail(item: RawItem | undefined): string {
  if (!item) return "";
  const list = Array.isArray(item.thumbnail)
    ? item.thumbnail
    : (item.thumbnail?.contents ?? item.thumbnails ?? []);
  if (list.length === 0) return "";
  let best = list[list.length - 1];
  for (const thumb of list) {
    if ((thumb.width ?? 0) >= (best?.width ?? 0)) {
      best = thumb;
    }
  }
  return best?.url ? upgradeThumbnailUrl(best.url) : "";
}

interface TrackFallback {
  artist?: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  thumbnailUrl?: string;
}

function toTrack(item: RawItem, fallback?: TrackFallback): Track | null {
  if (item.item_type && item.item_type !== "song" && item.item_type !== "video") {
    return null;
  }
  const sourceId = item.id ?? item.video_id;
  const title = textOf(item.title) || item.name || "";
  if (!sourceId || !title) return null;

  const artist =
    item.artists?.map((a) => a.name).filter(Boolean).join(", ") ||
    item.authors?.map((a) => a.name).filter(Boolean).join(", ") ||
    item.author?.name ||
    fallback?.artist ||
    "Unknown artist";
  const artistId =
    item.artists?.[0]?.channel_id ??
    item.authors?.[0]?.channel_id ??
    item.author?.channel_id ??
    fallback?.artistId;
  const album = item.album?.name ?? fallback?.album;
  const albumId = item.album?.id ?? fallback?.albumId;
  const thumbnailUrl = pickThumbnail(item) || fallback?.thumbnailUrl || "";

  return {
    id: `ytmusic:${sourceId}`,
    sourceType: "ytmusic",
    sourceId,
    title,
    artist,
    ...(artistId ? { artistId } : {}),
    ...(album ? { album } : {}),
    ...(albumId ? { albumId } : {}),
    durationSec: item.duration?.seconds ?? 0,
    thumbnailUrl,
  };
}

function collectShelfItems(res: { contents?: unknown } | undefined): RawItem[] {
  const rawShelves = res?.contents;
  if (!Array.isArray(rawShelves)) return [];
  const items: RawItem[] = [];
  for (const shelf of rawShelves as Array<{ contents?: unknown }>) {
    if (!Array.isArray(shelf?.contents)) continue;
    for (const item of shelf.contents as RawItem[]) {
      if (item) items.push(item);
    }
  }
  return items;
}

function collectParsedSearchItems(res: unknown): RawItem[] {
  const memoShelves = (
    res as { contents_memo?: Map<string, Array<{ contents?: unknown }>> } | undefined
  )?.contents_memo?.get("MusicShelf");
  if (Array.isArray(memoShelves) && memoShelves.length > 0) {
    const items: RawItem[] = [];
    for (const shelf of memoShelves) {
      if (!Array.isArray(shelf?.contents)) continue;
      for (const item of shelf.contents as RawItem[]) {
        if (item) items.push(item);
      }
    }
    return items;
  }
  return collectShelfItems(res as { contents?: unknown } | undefined);
}

function toRemotePlaylist(item: RawItem): RemotePlaylistSummary | null {
  const id = item.id ?? item.endpoint?.payload?.browseId ?? item.endpoint?.payload?.playlistId;
  const title = textOf(item.title) || item.name || textOf(item.flex_columns?.[0]?.title) || "";
  if (!id || !title) return null;
  const author = item.author?.name || item.authors?.[0]?.name || undefined;
  const authorId = item.author?.channel_id ?? item.authors?.[0]?.channel_id ?? undefined;
  const rawSub = textOf(item.subtitle) || textOf(item.flex_columns?.[1]?.title) || "";
  const cleanedSub = rawSub.replace(/^playlist(?:\s*[•·-]\s*)?/i, "").trim();
  const subtitle = cleanedSub || author || undefined;
  return {
    id,
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(author ? { author } : {}),
    ...(authorId ? { authorId } : {}),
    thumbnailUrl: pickThumbnail(item),
  };
}

function toProfileSummary(item: RawItem): ProfileSummary | null {
  const id = item.id ?? item.endpoint?.payload?.browseId;
  const name = item.name || textOf(item.title) || textOf(item.flex_columns?.[0]?.title) || "";
  if (!id || !name) return null;
  const rawSub =
    textOf(item.subtitle) || textOf(item.flex_columns?.[1]?.title) || item.subscribers || "";
  const parsed = parseProfileSubtitle(rawSub);
  return {
    id,
    name,
    ...(parsed.handle ? { handle: parsed.handle } : {}),
    ...(parsed.subtitle ? { subtitle: parsed.subtitle } : {}),
    thumbnailUrl: pickThumbnail(item),
  };
}

// YouTube Music chipCloud search params for Featured playlists and user Profiles
const FEATURED_PLAYLISTS_SEARCH_PARAMS = "EgeKAQQoADgBahIQBBAFEAMQCRAOEAoQFRAQEBE=";
const PROFILES_SEARCH_PARAMS = "EgWKAQJYAWoSEAQQBRADEAkQDhAKEBUQEBAR";

const BROWSE_MOOD_QUERIES: ReadonlyArray<{ label: string; query: string }> = [
  { label: "Late Night", query: "late night chill" },
  { label: "Acoustic", query: "acoustic sessions" },
  { label: "Ambient", query: "ambient instrumental" },
  { label: "Indie Folk", query: "indie folk" },
  { label: "Lo-Fi Beats", query: "lofi beats" },
  { label: "Focus", query: "deep focus piano" },
];

export async function getBrowseMoodCovers(): Promise<Record<string, string>> {
  const yt = await getInnertube();
  const responses = await Promise.allSettled(
    BROWSE_MOOD_QUERIES.map((mood) => yt.music.search(mood.query, { type: "song" })),
  );

  const covers: Record<string, string> = {};
  const usedUrls = new Set<string>();

  for (let i = 0; i < BROWSE_MOOD_QUERIES.length; i++) {
    const mood = BROWSE_MOOD_QUERIES[i];
    const res = responses[i];
    if (!mood || !res || res.status !== "fulfilled") continue;
    for (const item of collectShelfItems(res.value)) {
      const url = pickThumbnail(item);
      if (url && !usedUrls.has(url)) {
        usedUrls.add(url);
        covers[mood.label] = url;
        break;
      }
    }
  }

  return covers;
}

export async function getSearchSuggestions(query: string): Promise<SearchSuggestions> {
  const yt = await getInnertube();
  const sections = (await yt.music.getSearchSuggestions(query)) as Array<{
    contents?: Array<RawItem & { suggestion?: RawTextObj }>;
  }>;

  const queries: string[] = [];
  const seenQueries = new Set<string>();
  const tracks: Track[] = [];
  const seenTracks = new Set<string>();
  const artists: ArtistSummary[] = [];
  const seenArtists = new Set<string>();
  const albums: AlbumSummary[] = [];
  const seenAlbums = new Set<string>();
  const playlists: RemotePlaylistSummary[] = [];
  const seenPlaylists = new Set<string>();
  const profiles: ProfileSummary[] = [];
  const seenProfiles = new Set<string>();

  for (const sec of Array.isArray(sections) ? sections : []) {
    if (!Array.isArray(sec?.contents)) continue;
    for (const item of sec.contents) {
      const suggestionText = textOf(item.suggestion).trim();
      if (suggestionText) {
        const lower = suggestionText.toLowerCase();
        if (!seenQueries.has(lower) && queries.length < 5) {
          seenQueries.add(lower);
          queries.push(suggestionText);
        }
        continue;
      }

      const rawSubtitle = textOf(item.subtitle);
      if (
        (item.item_type === "profile" ||
          (item.id?.startsWith("UC") && /^profile\b/i.test(rawSubtitle))) &&
        profiles.length < 3
      ) {
        const prof = toProfileSummary(item);
        if (prof && !seenProfiles.has(prof.id)) {
          seenProfiles.add(prof.id);
          profiles.push(prof);
        }
      } else if (item.item_type === "artist" && item.id && !seenArtists.has(item.id)) {
        const name = item.name || textOf(item.title);
        if (!name || artists.length >= 3) continue;
        seenArtists.add(item.id);
        const subtitle = rawSubtitle || item.subscribers || undefined;
        artists.push({
          id: item.id,
          name,
          ...(subtitle ? { subtitle } : {}),
          thumbnailUrl: pickThumbnail(item),
        });
      } else if (item.item_type === "album" && item.id && !seenAlbums.has(item.id)) {
        const title = textOf(item.title) || item.name || "";
        if (!title || albums.length >= 3) continue;
        seenAlbums.add(item.id);
        const artist =
          item.author?.name ||
          item.artists?.map((a) => a.name).filter(Boolean).join(", ") ||
          "";
        const artistId = item.author?.channel_id ?? item.artists?.[0]?.channel_id;
        albums.push({
          id: item.id,
          title,
          artist,
          ...(artistId ? { artistId } : {}),
          ...(item.year ? { year: item.year } : {}),
          thumbnailUrl: pickThumbnail(item),
        });
      } else if (item.item_type === "playlist" && playlists.length < 3) {
        const pl = toRemotePlaylist(item);
        if (pl && !seenPlaylists.has(pl.id)) {
          seenPlaylists.add(pl.id);
          playlists.push(pl);
        }
      } else if ((item.item_type === "song" || item.item_type === "video") && tracks.length < 5) {
        const track = toTrack(item);
        if (track && !seenTracks.has(track.sourceId)) {
          seenTracks.add(track.sourceId);
          tracks.push(track);
        }
      }
    }
  }

  return { queries, tracks, artists, albums, playlists, profiles };
}

export async function searchCatalog(query: string): Promise<SearchResults> {
  const yt = await getInnertube();
  const [songRes, artistRes, albumRes, communityPlRes, featuredPlRes, profileRes] =
    await Promise.allSettled([
      yt.music.search(query, { type: "song" }),
      yt.music.search(query, { type: "artist" }),
      yt.music.search(query, { type: "album" }),
      yt.music.search(query, { type: "playlist" }),
      yt.actions.execute("/search", {
        query,
        params: FEATURED_PLAYLISTS_SEARCH_PARAMS,
        client: "YTMUSIC",
        parse: true,
      }),
      yt.actions.execute("/search", {
        query,
        params: PROFILES_SEARCH_PARAMS,
        client: "YTMUSIC",
        parse: true,
      }),
    ]);

  if (songRes.status === "rejected") {
    throw songRes.reason;
  }

  const tracks: Track[] = [];
  const seenTracks = new Set<string>();
  for (const item of collectShelfItems(songRes.value)) {
    const track = toTrack(item);
    if (track && !seenTracks.has(track.sourceId)) {
      seenTracks.add(track.sourceId);
      tracks.push(track);
    }
  }

  const artists: ArtistSummary[] = [];
  const seenArtists = new Set<string>();
  if (artistRes.status === "fulfilled") {
    for (const item of collectShelfItems(artistRes.value)) {
      if (!item.id || seenArtists.has(item.id)) continue;
      const name = item.name || textOf(item.title);
      if (!name) continue;
      seenArtists.add(item.id);
      const subtitle = item.subscribers || textOf(item.flex_columns?.[1]?.title) || undefined;
      artists.push({
        id: item.id,
        name,
        ...(subtitle ? { subtitle } : {}),
        thumbnailUrl: pickThumbnail(item),
      });
      if (artists.length >= 12) break;
    }
  }

  const albums: AlbumSummary[] = [];
  const seenAlbums = new Set<string>();
  if (albumRes.status === "fulfilled") {
    for (const item of collectShelfItems(albumRes.value)) {
      if (!item.id || seenAlbums.has(item.id)) continue;
      const title = textOf(item.title) || item.name || "";
      if (!title) continue;
      seenAlbums.add(item.id);
      const artist =
        item.author?.name ||
        item.artists?.map((a) => a.name).filter(Boolean).join(", ") ||
        "";
      const artistId = item.author?.channel_id ?? item.artists?.[0]?.channel_id;
      albums.push({
        id: item.id,
        title,
        artist,
        ...(artistId ? { artistId } : {}),
        ...(item.year ? { year: item.year } : {}),
        thumbnailUrl: pickThumbnail(item),
      });
      if (albums.length >= 12) break;
    }
  }

  const playlists: RemotePlaylistSummary[] = [];
  const seenPlaylists = new Set<string>();
  if (communityPlRes.status === "fulfilled") {
    for (const item of collectShelfItems(communityPlRes.value)) {
      const pl = toRemotePlaylist(item);
      if (!pl || seenPlaylists.has(pl.id)) continue;
      seenPlaylists.add(pl.id);
      playlists.push(pl);
      if (playlists.length >= 12) break;
    }
  }
  if (featuredPlRes.status === "fulfilled" && playlists.length < 18) {
    for (const item of collectParsedSearchItems(featuredPlRes.value)) {
      const pl = toRemotePlaylist(item);
      if (!pl || seenPlaylists.has(pl.id)) continue;
      seenPlaylists.add(pl.id);
      playlists.push(pl);
      if (playlists.length >= 18) break;
    }
  }

  const profiles: ProfileSummary[] = [];
  const seenProfiles = new Set<string>();
  if (profileRes.status === "fulfilled") {
    for (const item of collectParsedSearchItems(profileRes.value)) {
      const prof = toProfileSummary(item);
      if (!prof || seenProfiles.has(prof.id)) continue;
      seenProfiles.add(prof.id);
      profiles.push(prof);
      if (profiles.length >= 12) break;
    }
  }

  return { tracks, artists, albums, playlists, profiles };
}

export async function getAlbumDetail(albumId: string): Promise<AlbumDetail | null> {
  const yt = await getInnertube();
  const alb = (await yt.music.getAlbum(albumId)) as {
    header?: RawItem;
    contents?: RawItem[];
  };
  const header = alb.header;
  const title = textOf(header?.title);
  const artist =
    textOf(header?.strapline_text_one) || header?.author?.name || "Unknown artist";
  const strapObj =
    typeof header?.strapline_text_one === "object" ? header.strapline_text_one : undefined;
  const artistId = strapObj?.runs?.[0]?.endpoint?.payload?.browseId ?? header?.author?.channel_id;
  const subtitleParts = [textOf(header?.subtitle), textOf(header?.second_subtitle)].filter(Boolean);
  const subtitle = subtitleParts.join(" · ") || undefined;
  const yearMatch = subtitle?.match(/\b(19|20)\d{2}\b/);
  const thumbnailUrl = pickThumbnail(header);

  const tracks: Track[] = [];
  for (const item of alb.contents ?? []) {
    const track = toTrack(item, {
      artist,
      artistId,
      album: title || undefined,
      albumId,
      thumbnailUrl,
    });
    if (track) tracks.push(track);
  }

  if (!title && tracks.length === 0) return null;

  return {
    id: albumId,
    title: title || "Album",
    artist,
    ...(artistId ? { artistId } : {}),
    ...(yearMatch ? { year: yearMatch[0] } : {}),
    ...(subtitle ? { subtitle } : {}),
    thumbnailUrl,
    tracks,
  };
}

const wikiBioCache = new Map<string, string | null>();
const WIKI_BIO_CACHE_MAX = 50;

function trimBio(text: string, maxLen = 360): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastPeriod = slice.lastIndexOf(". ");
  if (lastPeriod >= Math.floor(maxLen * 0.5)) {
    return slice.slice(0, lastPeriod + 1);
  }
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > 0 ? slice.slice(0, lastSpace) : slice).trimEnd()}...`;
}

async function fetchWikipediaArtistBio(artistName: string): Promise<string | null> {
  const cacheKey = artistName.trim().toLowerCase();
  if (!cacheKey) return null;
  if (wikiBioCache.has(cacheKey)) {
    return wikiBioCache.get(cacheKey) ?? null;
  }

  let result: string | null = null;
  try {
    const queryUrl = new URL("https://en.wikipedia.org/w/api.php");
    queryUrl.searchParams.set("action", "query");
    queryUrl.searchParams.set("list", "search");
    queryUrl.searchParams.set(
      "srsearch",
      `intitle:${JSON.stringify(artistName)} (singer OR musician OR band OR rapper OR songwriter)`,
    );
    queryUrl.searchParams.set("srlimit", "8");
    queryUrl.searchParams.set("format", "json");

    const searchRes = await engineFetch(queryUrl, {
      headers: { "User-Agent": "Muze/0.1" },
      signal: AbortSignal.timeout(4000),
    });
    if (searchRes.ok) {
      const searchJson = (await searchRes.json()) as {
        query?: { search?: Array<{ title?: string }> };
      };
      const lowerName = cacheKey;
      const candidates = (searchJson.query?.search ?? [])
        .map((item) => item.title ?? "")
        .filter(
          (title) =>
            title.replace(/\s*\([^)]*\)$/, "").trim().toLowerCase() === lowerName,
        )
        .sort((a, b) => {
          const aMusic = /\((singer|musician|band|rapper|songwriter|producer|duo|group)/i.test(a);
          const bMusic = /\((singer|musician|band|rapper|songwriter|producer|duo|group)/i.test(b);
          return Number(bMusic) - Number(aMusic);
        });

      for (const title of candidates) {
        const sumRes = await engineFetch(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
          {
            headers: { "User-Agent": "Muze/0.1" },
            signal: AbortSignal.timeout(4000),
          },
        );
        if (!sumRes.ok) continue;
        const sumJson = (await sumRes.json()) as { type?: string; extract?: string };
        if (sumJson.type === "disambiguation") continue;
        const extract = sumJson.extract?.trim();
        if (
          extract &&
          /singer|musician|band|rapper|songwriter|producer|composer|dj|duo|group|album|music|record/i.test(
            extract,
          )
        ) {
          result = trimBio(extract);
          break;
        }
      }
    }
  } catch {
    result = null;
  }

  if (wikiBioCache.size >= WIKI_BIO_CACHE_MAX) {
    const oldest = wikiBioCache.keys().next().value;
    if (oldest !== undefined) wikiBioCache.delete(oldest);
  }
  wikiBioCache.set(cacheKey, result);
  return result;
}

function cleanMonthlyAudience(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/^Artist\s*[•·-]\s*/i, "").trim();
  return cleaned || undefined;
}

async function lookupArtistSummary(
  artistName: string,
  artistId?: string,
): Promise<{
  id?: string;
  name?: string;
  thumbnailUrl?: string;
  monthlyAudience?: string;
}> {
  if (!artistName.trim()) return {};
  try {
    const yt = await getInnertube();
    const res = await yt.music.search(artistName, { type: "artist" });
    const items = collectShelfItems(res).filter((item) => Boolean(item.id));
    if (items.length === 0) return {};

    const lower = artistName.trim().toLowerCase();
    const matched =
      (artistId ? items.find((i) => i.id === artistId) : undefined) ??
      items.find((i) => (i.name || textOf(i.title)).trim().toLowerCase() === lower) ??
      items[0];
    if (!matched) return {};

    const subRaw = matched.subscribers || textOf(matched.flex_columns?.[1]?.title) || undefined;
    return {
      id: matched.id,
      name: matched.name || textOf(matched.title) || artistName,
      thumbnailUrl: pickThumbnail(matched) || undefined,
      monthlyAudience: cleanMonthlyAudience(subRaw),
    };
  } catch {
    return {};
  }
}

export async function getArtistDetail(artistId: string): Promise<ArtistDetail | null> {
  const yt = await getInnertube();
  const art = (await yt.music.getArtist(artistId)) as {
    header?: RawItem;
    sections?: Array<{
      type?: string;
      header?: { title?: RawTextObj };
      contents?: RawItem[];
    }>;
  };
  const header = art.header;
  const name = textOf(header?.title);
  if (!name) return null;

  const rawDesc = textOf(header?.description).trim();
  const [summary, wikiBio] = await Promise.all([
    lookupArtistSummary(name, artistId),
    rawDesc.length >= 80 ? Promise.resolve(null) : fetchWikipediaArtistBio(name),
  ]);
  const description = (rawDesc.length >= 80 ? trimBio(rawDesc) : wikiBio || rawDesc) || undefined;
  const thumbnailUrl = pickThumbnail(header) || summary.thumbnailUrl || "";
  const sections = art.sections ?? [];

  const topTracks: Track[] = [];
  const seenTracks = new Set<string>();
  const topShelf = sections.find((s) => s.type === "MusicShelf");
  for (const item of topShelf?.contents ?? []) {
    const track = toTrack(item, { artist: name, artistId });
    if (track && !seenTracks.has(track.sourceId)) {
      seenTracks.add(track.sourceId);
      topTracks.push(track);
      if (topTracks.length >= 15) break;
    }
  }

  const albums: AlbumSummary[] = [];
  const seenAlbums = new Set<string>();
  for (const sec of sections) {
    const secTitle = textOf(sec.header?.title);
    if (sec.type !== "MusicCarouselShelf" || !/album|single/i.test(secTitle)) continue;
    for (const item of sec.contents ?? []) {
      if (!item.id || seenAlbums.has(item.id)) continue;
      const title = textOf(item.title) || item.name || "";
      if (!title) continue;
      seenAlbums.add(item.id);
      const year = textOf(item.subtitle) || item.year || undefined;
      albums.push({
        id: item.id,
        title,
        artist: name,
        artistId,
        ...(year ? { year } : {}),
        thumbnailUrl: pickThumbnail(item),
      });
      if (albums.length >= 16) break;
    }
    if (albums.length >= 16) break;
  }

  return {
    id: artistId,
    name,
    ...(summary.monthlyAudience ? { monthlyAudience: summary.monthlyAudience } : {}),
    ...(description ? { description } : {}),
    thumbnailUrl,
    topTracks,
    albums,
  };
}

export async function getTrackDetails(
  videoId: string,
  artistName: string,
  artistId?: string,
): Promise<TrackDetails> {
  const primaryArtist = artistName.split(",")[0]?.trim() || artistName.trim();
  const yt = await getInnertube();

  const [infoRes, summary] = await Promise.all([
    yt.getBasicInfo(videoId).catch(() => null),
    lookupArtistSummary(primaryArtist, artistId),
  ]);

  const resolvedArtistId = artistId ?? summary.id;
  let ytDesc = "";
  let artistPortrait = summary.thumbnailUrl;

  if (resolvedArtistId) {
    try {
      const art = (await yt.music.getArtist(resolvedArtistId)) as { header?: RawItem };
      ytDesc = textOf(art.header?.description).trim();
      artistPortrait = pickThumbnail(art.header) || artistPortrait;
    } catch {
      // Ignore missing artist channel header
    }
  }

  const artistBio =
    ytDesc.length >= 80
      ? trimBio(ytDesc)
      : ((await fetchWikipediaArtistBio(primaryArtist)) ?? (ytDesc || undefined));

  const shortDesc =
    (infoRes as { basic_info?: { short_description?: string } } | null)?.basic_info
      ?.short_description ?? "";
  const parsed = parseYouTubeTrackCredits(shortDesc, primaryArtist);

  return {
    ...(resolvedArtistId ? { artistId: resolvedArtistId } : {}),
    artistName: summary.name || primaryArtist,
    ...(artistPortrait ? { artistThumbnailUrl: artistPortrait } : {}),
    ...(summary.monthlyAudience ? { monthlyAudience: summary.monthlyAudience } : {}),
    ...(artistBio ? { artistBio } : {}),
    ...(parsed.releaseDate ? { releaseDate: parsed.releaseDate } : {}),
    ...(parsed.label ? { label: parsed.label } : {}),
    credits: parsed.credits,
  };
}

export interface StreamSource {
  url: string;
  mimeType: string;
  contentLength?: number;
  itag?: number;
  bitrate?: number;
  audioOnly?: boolean;
}

// shortcut: progressive itag 18 keeps anonymous Phase 1 streaming reliable; higher bitrates via user YouTube Premium session in Phase 2
const FALLBACK_ADAPTIVE_CLIENTS: Types.InnerTubeClient[] = ["YTMUSIC", "IOS"];

export async function resolveAudioStream(
  videoId: string,
  quality: AudioQuality = "normal",
  allowAdaptive = true,
): Promise<StreamSource> {
  const yt = await getInnertube();
  let lastError: unknown = null;

  try {
    const info = await yt.getBasicInfo(videoId, { client: "YTMUSIC" });
    if (allowAdaptive && Boolean(getEngineCookie()) && (quality === "high" || quality === "hifi")) {
      const adaptiveAudio = (info.streaming_data?.adaptive_formats ?? []).filter(
        (f) => f.has_audio && !f.has_video,
      );
      const pickedAdaptive = selectAudioFormatByQuality(
        adaptiveAudio.map((f) => ({
          format: f,
          bitrate: f.average_bitrate ?? f.bitrate ?? 0,
          mimeType: f.mime_type,
        })),
        quality,
      )?.format;
      if (pickedAdaptive) {
        const adaptiveUrl = await pickedAdaptive.decipher(yt.session.player);
        if (adaptiveUrl) {
          return {
            url: adaptiveUrl,
            mimeType: pickedAdaptive.mime_type?.split(";")[0] ?? "audio/mp4",
            contentLength: pickedAdaptive.content_length
              ? Number(pickedAdaptive.content_length)
              : undefined,
            itag: pickedAdaptive.itag,
            bitrate: pickedAdaptive.average_bitrate ?? pickedAdaptive.bitrate,
            audioOnly: true,
          };
        }
      }
    }

    const progFormats = (info.streaming_data?.formats ?? []).filter((f) => f.has_audio);
    const prog =
      selectAudioFormatByQuality(
        progFormats.map((f) => ({
          format: f,
          bitrate: f.average_bitrate ?? f.bitrate ?? 0,
          mimeType: f.mime_type,
        })),
        quality,
      )?.format ?? progFormats[0];
    if (prog) {
      const url = await prog.decipher(yt.session.player);
      if (url) {
        return {
          url,
          mimeType: prog.mime_type?.split(";")[0] ?? "video/mp4",
          contentLength: prog.content_length ? Number(prog.content_length) : undefined,
          itag: prog.itag,
          bitrate: prog.average_bitrate ?? prog.bitrate,
          audioOnly: !prog.has_video,
        };
      }
    }
  } catch (err) {
    lastError = err;
  }

  for (const client of FALLBACK_ADAPTIVE_CLIENTS) {
    try {
      const info = await yt.getBasicInfo(videoId, { client });
      const adaptiveAudio = (info.streaming_data?.adaptive_formats ?? []).filter(
        (f) => f.has_audio && !f.has_video,
      );
      const format =
        selectAudioFormatByQuality(
          adaptiveAudio.map((f) => ({
            format: f,
            bitrate: f.average_bitrate ?? f.bitrate ?? 0,
            mimeType: f.mime_type,
          })),
          quality,
        )?.format ??
        info.chooseFormat({
          type: "audio",
          quality: quality === "low" ? "min" : "best",
        });
      const url = await format.decipher(yt.session.player);
      if (!url) continue;

      const mimeType = format.mime_type?.split(";")[0] ?? "audio/mp4";
      return {
        url,
        mimeType,
        contentLength: format.content_length ? Number(format.content_length) : undefined,
        itag: format.itag,
        bitrate: format.average_bitrate ?? format.bitrate,
        audioOnly: !format.has_video,
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Could not resolve playable audio stream URL");
}

export async function resolveVideoStream(videoId: string): Promise<StreamSource> {
  const yt = await getInnertube();
  const info = await yt.getBasicInfo(videoId, { client: "YTMUSIC" });
  const progressiveVideo = (info.streaming_data?.formats ?? []).find((f) => f.has_video);
  const format = progressiveVideo ?? info.chooseFormat({ type: "video", quality: "360p" });
  const url = await format.decipher(yt.session.player);
  if (!url) {
    throw new Error("Could not resolve playable video stream URL");
  }
  return {
    url,
    mimeType: format.mime_type?.split(";")[0] ?? "video/mp4",
    contentLength: format.content_length ? Number(format.content_length) : undefined,
    itag: format.itag,
    bitrate: format.average_bitrate ?? format.bitrate,
    audioOnly: false,
  };
}

export async function resolveTrackDurationSec(videoId: string): Promise<number | undefined> {
  try {
    const yt = await getInnertube();
    const info = await yt.getBasicInfo(videoId, { client: "YTMUSIC" });
    const sec = info.basic_info?.duration;
    return typeof sec === "number" && sec > 0 ? Math.round(sec) : undefined;
  } catch {
    return undefined;
  }
}

export async function fetchYtMusicPlainLyrics(videoId: string): Promise<string | null> {
  try {
    const yt = await getInnertube();
    const lyrics = await yt.music.getLyrics(videoId);
    const text = lyrics?.description?.text?.trim();
    return text || null;
  } catch {
    return null;
  }
}

export async function getTrackRadio(videoId: string, limit = 25): Promise<Track[]> {
  const yt = await getInnertube();
  const up = (await yt.music.getUpNext(videoId, true)) as { contents?: RawItem[] };
  const tracks: Track[] = [];
  const seen = new Set<string>([videoId]);

  for (const item of up.contents ?? []) {
    const track = toTrack(item);
    if (!track || seen.has(track.sourceId)) continue;
    seen.add(track.sourceId);
    tracks.push(track);
    if (tracks.length >= limit) break;
  }
  return tracks;
}

interface RelatedPlaylistMeta {
  id: string;
  title: string;
  subtitle?: string;
}

interface RelatedTrackBundle {
  songs: Track[];
  playlists: RelatedPlaylistMeta[];
  similarArtists: Array<{ name: string; id?: string }>;
}

interface DeezerRadioBundle {
  tracks: Track[];
  relatedArtists: Array<{ name: string }>;
}

interface CachedRadioBase {
  related: RelatedTrackBundle;
  upNextPrimary: Track[];
  searchedPlaylists: RelatedPlaylistMeta[];
  deezer: DeezerRadioBundle;
  expiresAt: number;
}

const RADIO_GRAPH_TTL_MS = 15 * 60 * 1000;
const radioBaseCache = new Map<string, CachedRadioBase>();
const artistTopTracksCache = new Map<string, { tracks: Track[]; expiresAt: number }>();
const radioPlaylistTracksCache = new Map<string, { tracks: Track[]; expiresAt: number }>();
const bridgeRelatedCache = new Map<string, { songs: Track[]; expiresAt: number }>();

function setSmallCache<V>(map: Map<string, V>, key: string, value: V, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, value);
}

async function fetchRelatedTrackBundle(videoId: string): Promise<RelatedTrackBundle> {
  const empty: RelatedTrackBundle = { songs: [], playlists: [], similarArtists: [] };
  try {
    const yt = await getInnertube();
    const rel = (await yt.music.getRelated(videoId)) as {
      contents?: Array<{
        type?: string;
        header?: { title?: RawTextObj };
        title?: RawTextObj;
        contents?: RawItem[];
      }>;
    };

    const songs: Track[] = [];
    const seenSongs = new Set<string>([videoId]);
    const playlists: RelatedPlaylistMeta[] = [];
    const seenPlaylists = new Set<string>();
    const similarArtists: Array<{ name: string; id?: string }> = [];
    const seenArtists = new Set<string>();

    for (const sec of rel?.contents ?? []) {
      const heading = (textOf(sec.header?.title) || textOf(sec.title)).toLowerCase();
      const items = Array.isArray(sec.contents) ? sec.contents : [];
      if (items.length === 0) continue;

      if (/other performance|cover|version/i.test(heading)) continue;

      const firstType = items[0]?.item_type;
      const isArtistShelf = /artist/i.test(heading) || firstType === "artist";
      const isPlaylistShelf =
        /playlist/i.test(heading) ||
        firstType === "playlist" ||
        Boolean(items[0]?.id && /^(VL|PL|RDCLAK)/.test(items[0].id));

      if (isArtistShelf) {
        for (const item of items) {
          const name = (textOf(item.title) || item.name || "").trim();
          if (!name) continue;
          const key = name.toLowerCase();
          if (seenArtists.has(key)) continue;
          seenArtists.add(key);
          similarArtists.push({ name, ...(item.id ? { id: item.id } : {}) });
          if (similarArtists.length >= 12) break;
        }
        continue;
      }

      if (isPlaylistShelf) {
        for (const item of items) {
          const rawId = item.id?.trim();
          if (!rawId) continue;
          const cleanId = rawId.replace(/^VL/, "");
          if (!cleanId || seenPlaylists.has(cleanId)) continue;
          seenPlaylists.add(cleanId);
          const title = (textOf(item.title) || item.name || "").trim();
          const subtitle = textOf(item.subtitle) || item.author?.name || undefined;
          playlists.push({
            id: cleanId,
            title,
            ...(subtitle ? { subtitle } : {}),
          });
          if (playlists.length >= 10) break;
        }
        continue;
      }

      if (
        /you might also like|similar|related|song/i.test(heading) ||
        firstType === "song" ||
        firstType === "video" ||
        songs.length === 0
      ) {
        for (const item of items) {
          const track = toTrack(item);
          if (!track || seenSongs.has(track.sourceId)) continue;
          seenSongs.add(track.sourceId);
          songs.push(track);
          if (songs.length >= 20) break;
        }
      }
    }

    return { songs, playlists, similarArtists };
  } catch {
    return empty;
  }
}

async function fetchArtistTopTracksLite(artistId: string, artistName: string): Promise<Track[]> {
  if (!artistId) return [];
  const now = Date.now();
  const cached = artistTopTracksCache.get(artistId);
  if (cached && cached.expiresAt > now) {
    return cached.tracks;
  }
  try {
    const yt = await getInnertube();
    const art = (await yt.music.getArtist(artistId)) as {
      sections?: Array<{ type?: string; contents?: RawItem[] }>;
    };
    const topShelf = (art.sections ?? []).find((s) => s.type === "MusicShelf");
    const tracks: Track[] = [];
    const seen = new Set<string>();
    for (const item of Array.isArray(topShelf?.contents) ? topShelf.contents : []) {
      const track = toTrack(item, { artist: artistName, artistId });
      if (!track || seen.has(track.sourceId)) continue;
      seen.add(track.sourceId);
      tracks.push(track);
      if (tracks.length >= 4) break;
    }
    setSmallCache(
      artistTopTracksCache,
      artistId,
      { tracks, expiresAt: now + RADIO_GRAPH_TTL_MS * 2 },
      50,
    );
    return tracks;
  } catch {
    return [];
  }
}

async function searchSeedMoodPlaylists(
  title: string,
  artist: string,
): Promise<RelatedPlaylistMeta[]> {
  const baseTitle = extractBaseSongTitle(title) || title;
  const mainArtist = artist.split(/[,&]/)[0]?.trim() || artist;
  const query = `songs like ${baseTitle} ${mainArtist}`.trim();
  if (!baseTitle) return [];
  const baseTitleNorm = baseTitle.toLowerCase();
  try {
    const yt = await getInnertube();
    const res = await yt.music.search(query, { type: "playlist" });
    const out: RelatedPlaylistMeta[] = [];
    const seen = new Set<string>();
    for (const item of collectParsedSearchItems(res)) {
      const pl = toRemotePlaylist(item);
      if (!pl?.id) continue;
      const cleanId = pl.id.replace(/^VL/, "");
      if (!cleanId || seen.has(cleanId)) continue;
      // Skip single-song mirror playlists titled identically to the seed track
      const plNorm = pl.title.toLowerCase();
      if (plNorm === baseTitleNorm || plNorm === `${mainArtist.toLowerCase()} - ${baseTitleNorm}`) {
        continue;
      }
      seen.add(cleanId);
      out.push({
        id: cleanId,
        title: pl.title,
        ...(pl.subtitle ? { subtitle: pl.subtitle } : {}),
      });
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchRadioPlaylistTracks(playlistId: string): Promise<Track[]> {
  const now = Date.now();
  const cached = radioPlaylistTracksCache.get(playlistId);
  if (cached && cached.expiresAt > now) {
    return cached.tracks;
  }
  try {
    const detail = await getRemotePlaylist(playlistId, 0);
    const tracks = detail?.tracks?.slice(0, 60) ?? [];
    setSmallCache(
      radioPlaylistTracksCache,
      playlistId,
      { tracks, expiresAt: now + RADIO_GRAPH_TTL_MS },
      40,
    );
    return tracks;
  } catch {
    return [];
  }
}

interface RawDeezerTrack {
  title?: string;
  duration?: number;
  artist?: { id?: number; name?: string };
}

async function fetchDeezerSeedRadio(
  seedTrack?: SmartRadioOptions["seedTrack"],
): Promise<DeezerRadioBundle> {
  const empty: DeezerRadioBundle = { tracks: [], relatedArtists: [] };
  if (!seedTrack?.title || !seedTrack.artist) return empty;
  const baseTitle = extractBaseSongTitle(seedTrack.title) || seedTrack.title;
  const mainArtist = seedTrack.artist.split(/[,;&]/)[0]?.trim() || seedTrack.artist;
  const seedArtistKey = primaryArtistKey(seedTrack.artist);
  const seedTitleLower = baseTitle.toLowerCase();
  const seedVariants = detectTrackVariantTags(seedTrack.title);

  try {
    const searchRes = await engineFetch(
      `https://api.deezer.com/search/track?q=${encodeURIComponent(`${mainArtist} ${baseTitle}`)}&limit=5`,
      { signal: AbortSignal.timeout(3500) },
    );
    if (!searchRes.ok) return empty;
    const searchJson = (await searchRes.json()) as { data?: RawDeezerTrack[] };
    const hits = Array.isArray(searchJson.data) ? searchJson.data : [];
    const matched =
      hits.find((h) => h.artist?.id && primaryArtistKey(h.artist.name ?? "") === seedArtistKey) ??
      hits.find(
        (h) => h.artist?.id && (h.title ?? "").toLowerCase().includes(seedTitleLower.slice(0, 12)),
      );
    const artistId = matched?.artist?.id;
    if (!artistId) return empty;

    const [radioRes, relatedRes] = await Promise.allSettled([
      engineFetch(`https://api.deezer.com/artist/${artistId}/radio?limit=25`, {
        signal: AbortSignal.timeout(3500),
      }).then((r) => (r.ok ? (r.json() as Promise<{ data?: RawDeezerTrack[] }>) : null)),
      engineFetch(`https://api.deezer.com/artist/${artistId}/related?limit=12`, {
        signal: AbortSignal.timeout(3500),
      }).then((r) => (r.ok ? (r.json() as Promise<{ data?: Array<{ name?: string }> }>) : null)),
    ]);

    const relatedArtists: Array<{ name: string }> = [];
    const seenRelArtists = new Set<string>();
    if (relatedRes.status === "fulfilled" && Array.isArray(relatedRes.value?.data)) {
      for (const a of relatedRes.value.data) {
        const name = a.name?.trim();
        const key = name ? primaryArtistKey(name) : "";
        if (!name || !key || seenRelArtists.has(key)) continue;
        seenRelArtists.add(key);
        relatedArtists.push({ name });
      }
    }

    const radioSeeds: ImportedTrackSeed[] = [];
    const seenRadioArtists = new Set<string>();
    if (radioRes.status === "fulfilled" && Array.isArray(radioRes.value?.data)) {
      for (const item of radioRes.value.data) {
        const title = item.title?.trim();
        const artist = item.artist?.name?.trim();
        if (!title || !artist) continue;
        const ak = primaryArtistKey(artist);
        if (!ak || ak === seedArtistKey || seenRadioArtists.has(ak)) continue;
        const base = (extractBaseSongTitle(title) || title).toLowerCase();
        if (base === seedTitleLower) continue;

        let badVariant = false;
        for (const tag of detectTrackVariantTags(title)) {
          if (tag !== "acoustic" && !seedVariants.has(tag)) {
            badVariant = true;
            break;
          }
        }
        if (badVariant) continue;

        seenRadioArtists.add(ak);
        radioSeeds.push({
          title,
          artist,
          ...(typeof item.duration === "number" && item.duration > 0
            ? { durationSec: Math.round(item.duration) }
            : {}),
        });
        if (radioSeeds.length >= 4) break;
      }
    }

    const resolved = await Promise.all(
      radioSeeds.map((seed) => resolveImportedTrack(seed).catch(() => null)),
    );
    const tracks = resolved.filter((t): t is Track => Boolean(t));
    return { tracks, relatedArtists };
  } catch {
    return empty;
  }
}

async function fetchBridgeDiscoverySongs(bridgeVideoId: string): Promise<Track[]> {
  const now = Date.now();
  const cached = bridgeRelatedCache.get(bridgeVideoId);
  if (cached && cached.expiresAt > now) {
    return cached.songs;
  }
  const bundle = await fetchRelatedTrackBundle(bridgeVideoId);
  const songs = bundle.songs.slice(0, 12);
  setSmallCache(
    bridgeRelatedCache,
    bridgeVideoId,
    { songs, expiresAt: now + RADIO_GRAPH_TTL_MS },
    25,
  );
  return songs;
}

async function loadSeedRadioBase(
  videoId: string,
  seedTrack?: SmartRadioOptions["seedTrack"],
): Promise<CachedRadioBase> {
  const now = Date.now();
  const cached = radioBaseCache.get(videoId);
  if (cached && cached.expiresAt > now) {
    return cached;
  }

  const [relatedRes, primaryRes, searchedPlRes, deezerRes] = await Promise.allSettled([
    fetchRelatedTrackBundle(videoId),
    getTrackRadio(videoId, 12),
    seedTrack?.title
      ? searchSeedMoodPlaylists(seedTrack.title, seedTrack.artist)
      : Promise.resolve<RelatedPlaylistMeta[]>([]),
    fetchDeezerSeedRadio(seedTrack),
  ]);

  const entry: CachedRadioBase = {
    related:
      relatedRes.status === "fulfilled"
        ? relatedRes.value
        : { songs: [], playlists: [], similarArtists: [] },
    upNextPrimary: primaryRes.status === "fulfilled" ? primaryRes.value : [],
    searchedPlaylists: searchedPlRes.status === "fulfilled" ? searchedPlRes.value : [],
    deezer:
      deezerRes.status === "fulfilled"
        ? deezerRes.value
        : { tracks: [], relatedArtists: [] },
    expiresAt: now + RADIO_GRAPH_TTL_MS,
  };
  setSmallCache(radioBaseCache, videoId, entry, 30);
  return entry;
}

export async function getSmartTrackRadio(
  videoId: string,
  options: SmartRadioOptions = {},
): Promise<Track[]> {
  const limit = Math.max(5, Math.min(35, options.limit ?? 10));
  const extraAnchors = Array.from(
    new Set((options.anchorIds ?? []).filter((id) => id && id !== videoId)),
  ).slice(0, 2);

  const [base, ...anchorRes] = await Promise.all([
    loadSeedRadioBase(videoId, options.seedTrack),
    ...extraAnchors.map((id) => getTrackRadio(id, 12).catch(() => [] as Track[])),
  ]);

  const { related, upNextPrimary, searchedPlaylists, deezer } = base;
  const anchorRadios: Track[][] = anchorRes.filter((list) => list.length > 0);

  const skippedArtistKeys = new Set(
    (options.skippedArtists ?? []).map((a) => primaryArtistKey(a)).filter(Boolean),
  );
  const seedArtistKey = options.seedTrack?.artist ? primaryArtistKey(options.seedTrack.artist) : "";
  const tasteArtistWeights = options.tasteProfile?.artistWeights ?? {};

  // Merge YouTube + Deezer related artists so clean non-YouTube siblings boost ranking & taste bridges
  const mergedSimilarArtists: Array<{ name: string; id?: string }> = [];
  const seenSimilarKeys = new Set<string>();
  for (const a of [...related.similarArtists, ...deezer.relatedArtists]) {
    const key = primaryArtistKey(a.name);
    if (!key || seenSimilarKeys.has(key)) continue;
    seenSimilarKeys.add(key);
    mergedSimilarArtists.push(a);
  }

  // Build the expanded clean neighborhood to gate local playlist bridge injection (zero unrelated bleed)
  const cleanNeighborhoodArtists = new Set<string>(seenSimilarKeys);
  const ytRelatedArtistKeys = new Set<string>();
  if (seedArtistKey) cleanNeighborhoodArtists.add(seedArtistKey);
  for (const t of related.songs.slice(0, 12)) {
    const key = primaryArtistKey(t.artist);
    if (key) {
      cleanNeighborhoodArtists.add(key);
      ytRelatedArtistKeys.add(key);
    }
  }
  for (const t of deezer.tracks) {
    const key = primaryArtistKey(t.artist);
    if (key) cleanNeighborhoodArtists.add(key);
  }

  const bridges = findResonantTasteBridges({
    seedId: videoId,
    seedTrack: options.seedTrack,
    tasteProfile: options.tasteProfile,
    cleanNeighborhoodArtists,
    ytRelatedArtistKeys,
    excludeIds: options.excludeIds,
    skippedArtists: options.skippedArtists,
  });

  // Rank and filter playlists BEFORE fetching their tracks so grab-bag dumps never enter the pool
  const mergedPlaylists = new Map<string, RelatedPlaylistMeta>();
  for (const pl of [...related.playlists, ...searchedPlaylists]) {
    if (!pl.id || mergedPlaylists.has(pl.id)) continue;
    mergedPlaylists.set(pl.id, pl);
  }
  const qualifiedPlaylists = Array.from(mergedPlaylists.values())
    .map((pl) => ({ pl, purity: scorePlaylistTitle(pl.title, pl.subtitle) }))
    .filter((entry) => entry.purity >= 0.8)
    .sort((a, b) => b.purity - a.purity)
    .slice(0, 3)
    .map((entry) => entry.pl);

  // Harvest top tracks from up to 4 clean similar artists, preferring any that overlap user taste
  const harvestedArtists = related.similarArtists
    .filter((a): a is { name: string; id: string } => {
      const key = primaryArtistKey(a.name);
      if (!a.id || !key) return false;
      if (key === seedArtistKey || skippedArtistKeys.has(key)) return false;
      return true;
    })
    .sort((a, b) => {
      const wa = tasteArtistWeights[primaryArtistKey(a.name)] ?? 0;
      const wb = tasteArtistWeights[primaryArtistKey(b.name)] ?? 0;
      return wb - wa;
    })
    .slice(0, 4);

  const [artistTrackResults, playlistTrackResults, tasteDiscoveryTracks] = await Promise.all([
    Promise.all(harvestedArtists.map((a) => fetchArtistTopTracksLite(a.id, a.name))),
    Promise.all(qualifiedPlaylists.map((pl) => fetchRadioPlaylistTracks(pl.id))),
    bridges.discoverySeed
      ? fetchBridgeDiscoverySongs(bridges.discoverySeed.sourceId)
      : Promise.resolve<Track[]>([]),
  ]);

  const similarArtistTracks: Track[] = [];
  for (const list of artistTrackResults) {
    for (const track of list) {
      similarArtistTracks.push(track);
    }
  }

  const playlistPools: RadioPlaylistPool[] = [];
  qualifiedPlaylists.forEach((pl, idx) => {
    const tracks = playlistTrackResults[idx];
    if (!tracks || tracks.length === 0) return;
    playlistPools.push({
      id: pl.id,
      title: pl.title,
      subtitle: pl.subtitle,
      tracks,
    });
  });

  return rankSmartRadioCandidates({
    seedId: videoId,
    seedTrack: options.seedTrack,
    relatedSongs: related.songs,
    playlistPools,
    upNextPrimary,
    anchorRadios,
    similarArtists: mergedSimilarArtists,
    similarArtistTracks,
    externalRadioTracks: deezer.tracks,
    tasteBridgeTracks: bridges.bridgeTracks,
    tasteDiscoveryTracks,
    anchorArtists: options.anchorArtists,
    excludeIds: options.excludeIds,
    excludeTitleKeys: options.excludeTitleKeys,
    skippedArtists: options.skippedArtists,
    tasteProfile: options.tasteProfile,
    limit,
  });
}

function mapVideoCandidates(res: { contents?: unknown } | undefined): VideoCandidate[] {
  const candidates: VideoCandidate[] = [];
  for (const item of collectShelfItems(res)) {
    const id = item.id ?? item.video_id;
    const title = textOf(item.title) || item.name || "";
    if (!id || !title) continue;
    const rawAuthors = item.authors ?? item.artists ?? [];
    candidates.push({
      id,
      title,
      authors: rawAuthors.map((a) => ({ name: a.name, id: a.channel_id })),
      durationSec: item.duration?.seconds,
    });
    if (candidates.length >= 10) break;
  }
  return candidates;
}

export async function findOfficialMusicVideo(params: {
  title: string;
  artist: string;
  artistId?: string;
  durationSec?: number;
  excludeVideoId?: string;
}): Promise<TrackMusicVideo | null> {
  const baseTitle = extractBaseSongTitle(params.title) || params.title;
  const primaryArtist = params.artist.split(/[,&]/)[0]?.trim() || params.artist;
  const baseQuery = `${baseTitle} ${primaryArtist}`.trim();
  if (!baseQuery) return null;

  const yt = await getInnertube();
  const primaryRes = await yt.music.search(`${baseQuery} official video`, { type: "video" });
  const primaryPick = pickOfficialMusicVideo(mapVideoCandidates(primaryRes), params);
  if (primaryPick) return primaryPick;

  const fallbackRes = await yt.music.search(baseQuery, { type: "video" });
  return pickOfficialMusicVideo(mapVideoCandidates(fallbackRes), params);
}

interface RawShelfSection {
  header?: { title?: string | RawTextObj };
  title?: string | RawTextObj;
  contents?: RawItem[];
}

interface RawTwoRowBrowse {
  contents?: {
    singleColumnBrowseResultsRenderer?: {
      tabs?: Array<{
        tabRenderer?: {
          content?: {
            sectionListRenderer?: {
              contents?: Array<{
                musicCarouselShelfRenderer?: {
                  header?: {
                    musicCarouselShelfBasicHeaderRenderer?: {
                      title?: { runs?: Array<{ text?: string }> };
                    };
                  };
                  contents?: Array<{
                    musicTwoRowItemRenderer?: {
                      title?: { runs?: Array<{ text?: string }> };
                      subtitle?: { runs?: Array<{ text?: string }> };
                      navigationEndpoint?: { browseEndpoint?: { browseId?: string } };
                      thumbnailRenderer?: {
                        musicThumbnailRenderer?: { thumbnail?: { thumbnails?: RawThumb[] } };
                      };
                    };
                  }>;
                };
              }>;
            };
          };
        };
      }>;
    };
  };
}

function extractTwoRowPlaylists(rawData: unknown, shelfPattern: RegExp): RemotePlaylistSummary[] {
  const data = rawData as RawTwoRowBrowse | undefined;
  const sections =
    data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents ?? [];
  const results: RemotePlaylistSummary[] = [];

  for (const sec of sections) {
    const shelf = sec.musicCarouselShelfRenderer;
    const header =
      shelf?.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs?.[0]?.text ?? "";
    if (!shelfPattern.test(header)) continue;

    for (const entry of shelf?.contents ?? []) {
      const r = entry.musicTwoRowItemRenderer;
      const id = r?.navigationEndpoint?.browseEndpoint?.browseId;
      const title = r?.title?.runs?.[0]?.text?.trim() ?? "";
      if (!id || !title) continue;
      const subtitle =
        r?.subtitle?.runs
          ?.map((x) => x.text ?? "")
          .join("")
          .trim() || undefined;
      const thumbs = r?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
      let best = thumbs[thumbs.length - 1];
      for (const thumb of thumbs) {
        if ((thumb.width ?? 0) >= (best?.width ?? 0)) best = thumb;
      }
      results.push({
        id,
        title,
        ...(subtitle ? { subtitle } : {}),
        thumbnailUrl: best?.url ? upgradeThumbnailUrl(best.url) : "",
      });
    }
  }
  return results;
}

export async function getHomeFeedData(): Promise<HomeFeedData> {
  const yt = await getInnertube();
  const [homeRes, exploreRes, globalChartsRes, popGenreRes] = await Promise.allSettled([
    yt.music.getHomeFeed(),
    yt.music.getExplore(),
    yt.actions.execute("/browse", {
      browseId: "FEmusic_charts",
      formData: { selectedValues: ["ZZ"] },
      client: "YTMUSIC",
    }),
    yt.actions.execute("/browse", {
      browseId: "FEmusic_moods_and_genres_category",
      params: "ggMPOg1uX1E5RDhrSXU2WFlQ",
      client: "YTMUSIC",
    }),
  ]);

  let hitsTitle = "Today's Hits";
  let hitsPlaylists: RemotePlaylistSummary[] = [];
  let extraPlaylistTitle = "";
  let extraPlaylists: RemotePlaylistSummary[] = [];
  const communityPlaylists: RemotePlaylistSummary[] = [];
  const quickPicks: Track[] = [];
  const seenQuick = new Set<string>();

  if (homeRes.status === "fulfilled") {
    const sections = ((homeRes.value as { sections?: RawShelfSection[] }).sections ?? []);
    for (const sec of sections) {
      const secTitle = textOf(sec.header?.title) || textOf(sec.title);
      const lower = secTitle.toLowerCase();
      const items = sec.contents ?? [];
      if (items.length === 0) continue;

      if (lower.includes("community")) {
        for (const item of items) {
          const pl = toRemotePlaylist(item);
          if (pl && !communityPlaylists.some((p) => p.id === pl.id)) {
            communityPlaylists.push(pl);
            if (communityPlaylists.length >= 12) break;
          }
        }
      } else if (lower.includes("hits") || lower.includes("today")) {
        if (secTitle) hitsTitle = secTitle;
        for (const item of items) {
          const pl = toRemotePlaylist(item);
          if (pl && !hitsPlaylists.some((p) => p.id === pl.id)) {
            hitsPlaylists.push(pl);
            if (hitsPlaylists.length >= 12) break;
          }
        }
      } else if (lower.includes("quick picks") || lower.includes("listen again") || lower.includes("songs")) {
        for (const item of items) {
          const track = toTrack(item);
          if (track && !seenQuick.has(track.sourceId)) {
            seenQuick.add(track.sourceId);
            quickPicks.push(track);
            if (quickPicks.length >= 16) break;
          }
        }
      } else if (extraPlaylists.length === 0) {
        const mapped = items
          .filter((item) => item.item_type === "playlist" || (item.id ?? "").startsWith("VL"))
          .map(toRemotePlaylist)
          .filter((pl): pl is RemotePlaylistSummary => pl !== null)
          .slice(0, 12);
        if (mapped.length > 0) {
          extraPlaylistTitle = secTitle;
          extraPlaylists = mapped;
        }
      }
    }
  }

  if (hitsPlaylists.length === 0 && extraPlaylists.length > 0) {
    hitsPlaylists = extraPlaylists;
    if (extraPlaylistTitle) hitsTitle = extraPlaylistTitle;
  }

  const trendingTracks: Track[] = [];
  const seenTrending = new Set<string>();

  if (exploreRes.status === "fulfilled") {
    const sections = ((exploreRes.value as { sections?: RawShelfSection[] }).sections ?? []);
    for (const sec of sections) {
      const lower = (textOf(sec.header?.title) || textOf(sec.title)).toLowerCase();
      const items = sec.contents ?? [];
      if (lower.includes("trending")) {
        for (const item of items) {
          const track = toTrack(item);
          if (track && !seenTrending.has(track.sourceId)) {
            seenTrending.add(track.sourceId);
            trendingTracks.push(track);
            if (trendingTracks.length >= 12) break;
          }
        }
      }
    }
  }

  if (communityPlaylists.length === 0) {
    try {
      const searchRes = await yt.music.search("viral hits playlist", { type: "playlist" });
      for (const item of collectShelfItems(searchRes)) {
        const pl = toRemotePlaylist(item);
        if (pl && !communityPlaylists.some((p) => p.id === pl.id)) {
          communityPlaylists.push(pl);
          if (communityPlaylists.length >= 10) break;
        }
      }
    } catch {
      // Leave community playlists empty if fallback search fails
    }
  }

  const globalHitsPlaylists: RemotePlaylistSummary[] = [];
  const seenGlobalIds = new Set(hitsPlaylists.map((p) => p.id));
  const regionalTitlePattern = /\b(indonesian?|lagu|dangdut|campursari|koplo|indo)\b/i;

  const pushGlobal = (items: RemotePlaylistSummary[]) => {
    for (const pl of items) {
      if (globalHitsPlaylists.length >= 12) break;
      if (seenGlobalIds.has(pl.id) || regionalTitlePattern.test(pl.title)) continue;
      seenGlobalIds.add(pl.id);
      globalHitsPlaylists.push(pl);
    }
  };

  if (globalChartsRes.status === "fulfilled") {
    pushGlobal(extractTwoRowPlaylists(globalChartsRes.value.data, /chart/i));
  }
  if (popGenreRes.status === "fulfilled") {
    pushGlobal(extractTwoRowPlaylists(popGenreRes.value.data, /featured/i));
  }

  return {
    hitsTitle,
    hitsPlaylists,
    globalHitsPlaylists,
    communityPlaylists,
    trendingTracks,
    quickPicks,
  };
}

function extractPlaylistAuthorFromPage(
  header: RawItem | undefined,
  page: unknown,
): { author?: string; authorId?: string } {
  if (header?.author?.name) {
    return {
      author: header.author.name,
      ...(header.author.channel_id ? { authorId: header.author.channel_id } : {}),
    };
  }
  const strap = header?.strapline_text_one;
  if (strap && typeof strap === "object" && strap.runs && strap.runs.length > 0) {
    const run = strap.runs.find((r) => r.endpoint?.payload?.browseId?.startsWith("UC")) ?? strap.runs[0];
    const name = run?.text?.trim();
    const id = run?.endpoint?.payload?.browseId;
    if (name) {
      return { author: name, ...(id ? { authorId: id } : {}) };
    }
  }
  try {
    const raw = JSON.stringify(page ?? {});
    const avatarMatch = raw.match(
      /"avatarStackViewModel":[\s\S]{0,600}?"text":\{"content":"([^"]+)"\}[\s\S]{0,600}?"browseId":"(UC[\w-]+)"/,
    );
    if (avatarMatch?.[1] && avatarMatch[2]) {
      return { author: avatarMatch[1], authorId: avatarMatch[2] };
    }
    const userMatch = raw.match(
      /"text":"([^"]+)","navigationEndpoint":\{"clickTrackingParams":"[^"]*","browseEndpoint":\{"browseId":"(UC[\w-]+)"/,
    );
    if (userMatch?.[1] && userMatch[2]) {
      return { author: userMatch[1], authorId: userMatch[2] };
    }
  } catch {
    // Ignore fallback scan errors
  }
  return {};
}

interface RawPlaylistPage {
  header?: RawItem;
  contents?: RawItem[];
  page?: unknown;
  has_continuation?: boolean;
  getContinuation?: () => Promise<RawPlaylistPage>;
}

export async function getRemotePlaylist(
  playlistId: string,
  maxContinuations = 0,
): Promise<RemotePlaylistDetail | null> {
  const yt = await getInnertube();
  let pl = (await yt.music.getPlaylist(playlistId)) as RawPlaylistPage;
  const header = pl.header;
  const title = textOf(header?.title) || "";
  const subtitle = textOf(header?.subtitle) || undefined;
  const secondSubtitle = textOf(header?.second_subtitle) || undefined;
  const thumbnailUrl = pickThumbnail(header);
  const { author, authorId } = extractPlaylistAuthorFromPage(header, pl.page);

  const tracks: Track[] = [];
  const seen = new Set<string>();
  const appendItems = (items: RawItem[] | undefined) => {
    for (const item of items ?? []) {
      const track = toTrack(item, { thumbnailUrl });
      if (track && !seen.has(track.sourceId)) {
        seen.add(track.sourceId);
        tracks.push(track);
      }
    }
  };

  appendItems(pl.contents);
  for (let step = 0; step < maxContinuations && pl.has_continuation && pl.getContinuation; step++) {
    try {
      pl = await pl.getContinuation();
      appendItems(pl.contents);
    } catch {
      break;
    }
  }

  if (!title && tracks.length === 0) return null;
  return {
    id: playlistId,
    title: title || "Playlist",
    ...(subtitle ? { subtitle } : {}),
    ...(secondSubtitle ? { secondSubtitle } : {}),
    ...(author ? { author } : {}),
    ...(authorId ? { authorId } : {}),
    thumbnailUrl: thumbnailUrl || tracks[0]?.thumbnailUrl || "",
    tracks,
  };
}

interface RawRunsField {
  runs?: Array<{ text?: string }>;
}

interface RawThumbContainer {
  musicThumbnailRenderer?: { thumbnail?: { thumbnails?: RawThumb[] } };
  thumbnails?: RawThumb[];
}

interface RawProfileBrowse {
  header?: Record<
    string,
    {
      title?: RawRunsField;
      subtitle?: RawRunsField;
      description?: RawRunsField;
      foregroundThumbnail?: RawThumbContainer;
      thumbnail?: RawThumbContainer;
      avatar?: RawThumbContainer;
      subscriptionButton?: {
        subscribeButtonRenderer?: { subscriberCountText?: RawRunsField };
      };
    }
  >;
  contents?: {
    singleColumnBrowseResultsRenderer?: {
      tabs?: Array<{
        tabRenderer?: {
          content?: {
            sectionListRenderer?: {
              contents?: Array<{
                musicCarouselShelfRenderer?: {
                  contents?: Array<{
                    musicTwoRowItemRenderer?: {
                      title?: RawRunsField;
                      subtitle?: RawRunsField;
                      navigationEndpoint?: {
                        browseEndpoint?: { browseId?: string };
                        watchEndpoint?: { videoId?: string };
                      };
                      thumbnailRenderer?: RawThumbContainer;
                    };
                  }>;
                };
                musicShelfRenderer?: {
                  contents?: Array<{
                    musicResponsiveListItemRenderer?: {
                      playlistItemData?: { videoId?: string };
                      thumbnail?: RawThumbContainer;
                      flexColumns?: Array<{
                        musicResponsiveListItemFlexColumnRenderer?: { text?: RawRunsField };
                      }>;
                    };
                  }>;
                };
              }>;
            };
          };
        };
      }>;
    };
  };
}

function runsText(field: RawRunsField | undefined): string {
  return (
    field?.runs
      ?.map((r) => r.text ?? "")
      .join("")
      .trim() ?? ""
  );
}

function pickBestThumb(container: RawThumbContainer | undefined): string {
  const thumbs =
    container?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? container?.thumbnails ?? [];
  if (thumbs.length === 0) return "";
  let best = thumbs[thumbs.length - 1];
  for (const thumb of thumbs) {
    if ((thumb.width ?? 0) >= (best?.width ?? 0)) {
      best = thumb;
    }
  }
  return best?.url ? upgradeThumbnailUrl(best.url) : "";
}

export async function getProfileDetail(profileId: string): Promise<ProfileDetail | null> {
  const yt = await getInnertube();
  const raw = await yt.actions.execute("/browse", { browseId: profileId, client: "YTMUSIC" });
  const data = raw.data as RawProfileBrowse | undefined;
  const headerMap = data?.header ?? {};
  const headerKey = Object.keys(headerMap)[0];
  const header = headerKey ? headerMap[headerKey] : undefined;
  const name = runsText(header?.title);
  if (!name) return null;

  const thumbnailUrl =
    pickBestThumb(header?.foregroundThumbnail) ||
    pickBestThumb(header?.thumbnail) ||
    pickBestThumb(header?.avatar);
  const description = runsText(header?.description) || undefined;
  const rawSub =
    runsText(header?.subtitle) ||
    runsText(header?.subscriptionButton?.subscribeButtonRenderer?.subscriberCountText);
  const parsed = parseProfileSubtitle(rawSub);

  const sections =
    data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents ?? [];

  const playlists: RemotePlaylistSummary[] = [];
  const seenPlaylists = new Set<string>();
  const tracks: Track[] = [];
  const seenTracks = new Set<string>();

  for (const sec of sections) {
    for (const entry of sec.musicCarouselShelfRenderer?.contents ?? []) {
      const r = entry.musicTwoRowItemRenderer;
      if (!r) continue;
      const itemTitle = runsText(r.title);
      if (!itemTitle) continue;
      const itemThumb = pickBestThumb(r.thumbnailRenderer);
      const browseId = r.navigationEndpoint?.browseEndpoint?.browseId;
      const videoId = r.navigationEndpoint?.watchEndpoint?.videoId;

      if (browseId && (browseId.startsWith("VL") || browseId.startsWith("PL"))) {
        const normalizedId = browseId.startsWith("PL") ? `VL${browseId}` : browseId;
        if (seenPlaylists.has(normalizedId)) continue;
        seenPlaylists.add(normalizedId);
        const rawItemSub = runsText(r.subtitle).replace(/^playlist(?:\s*[•·-]\s*)?/i, "").trim();
        playlists.push({
          id: normalizedId,
          title: itemTitle,
          ...(rawItemSub ? { subtitle: rawItemSub } : {}),
          author: name,
          authorId: profileId,
          thumbnailUrl: itemThumb,
        });
      } else if (videoId && !seenTracks.has(videoId)) {
        seenTracks.add(videoId);
        tracks.push({
          id: `ytmusic:${videoId}`,
          sourceType: "ytmusic",
          sourceId: videoId,
          title: itemTitle,
          artist: name,
          artistId: profileId,
          durationSec: 0,
          thumbnailUrl: itemThumb,
        });
      }
    }

    for (const entry of sec.musicShelfRenderer?.contents ?? []) {
      const r = entry.musicResponsiveListItemRenderer;
      const videoId = r?.playlistItemData?.videoId;
      const itemTitle = runsText(
        r?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text,
      );
      if (!videoId || !itemTitle || seenTracks.has(videoId)) continue;
      seenTracks.add(videoId);
      tracks.push({
        id: `ytmusic:${videoId}`,
        sourceType: "ytmusic",
        sourceId: videoId,
        title: itemTitle,
        artist: name,
        artistId: profileId,
        durationSec: 0,
        thumbnailUrl: pickBestThumb(r?.thumbnail),
      });
    }
  }

  return {
    id: profileId,
    name,
    ...(parsed.handle ? { handle: parsed.handle } : {}),
    ...(parsed.subtitle ? { subtitle: parsed.subtitle } : {}),
    ...(description ? { description } : {}),
    thumbnailUrl,
    playlists,
    tracks,
  };
}

export async function getPersonalizedRecommendations(
  seedIds: string[],
  limit = 16,
  excludeIds: string[] = [],
): Promise<Track[]> {
  const uniqueSeeds = Array.from(new Set(seedIds.filter(Boolean))).slice(0, 5);
  if (uniqueSeeds.length === 0) return [];
  const results = await Promise.allSettled(uniqueSeeds.map((id) => getTrackRadio(id, 20)));
  const lists = results
    .filter((r): r is PromiseFulfilledResult<Track[]> => r.status === "fulfilled")
    .map((r) => r.value);
  return rankTasteRecommendations(lists, [...uniqueSeeds, ...excludeIds], limit);
}

interface RawAccountItem {
  account_name?: { toString?: () => string };
  channel_handle?: { toString?: () => string };
  account_byline?: { toString?: () => string };
  account_photo?: Array<{ url?: string; width?: number }>;
  is_selected?: boolean;
  is_disabled?: boolean;
}

export async function getYtMusicAccountProfile(): Promise<YtMusicAccountProfile | null> {
  if (!isYtMusicAuthenticated()) return null;
  const yt = await getInnertube();
  if (!yt.session.logged_in) return null;

  try {
    const rawItems = (await yt.account.getInfo(true)) as unknown;
    const list = Array.isArray(rawItems) ? (rawItems as RawAccountItem[]) : [];
    const active = list.find((i) => i.is_selected && !i.is_disabled) ?? list[0];
    const name = active?.account_name?.toString?.()?.trim();
    if (name) {
      const handle =
        active?.channel_handle?.toString?.()?.trim() ||
        active?.account_byline?.toString?.()?.trim() ||
        undefined;
      const photos = active?.account_photo ?? [];
      const bestPhoto = photos[photos.length - 1]?.url ?? photos[0]?.url;
      const avatarUrl = bestPhoto ? upgradeThumbnailUrl(bestPhoto) : undefined;
      return {
        name,
        ...(handle ? { handle } : {}),
        ...(avatarUrl ? { avatarUrl } : {}),
      };
    }
  } catch {
    // Fall back to single account endpoint
  }

  try {
    const single = (await yt.account.getInfo(false)) as {
      contents?: { contents?: RawAccountItem[] };
    };
    const item = single.contents?.contents?.[0];
    const name = item?.account_name?.toString?.()?.trim();
    if (!name) return null;
    const handle = item?.channel_handle?.toString?.()?.trim() || undefined;
    const photos = item?.account_photo ?? [];
    const bestPhoto = photos[photos.length - 1]?.url ?? photos[0]?.url;
    const avatarUrl = bestPhoto ? upgradeThumbnailUrl(bestPhoto) : undefined;
    return {
      name,
      ...(handle ? { handle } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
    };
  } catch {
    return null;
  }
}

interface RawLibraryPlaylistsBrowse {
  contents?: {
    singleColumnBrowseResultsRenderer?: {
      tabs?: Array<{
        tabRenderer?: {
          content?: {
            sectionListRenderer?: {
              contents?: Array<{
                gridRenderer?: {
                  items?: Array<{
                    musicTwoRowItemRenderer?: {
                      title?: RawRunsField;
                      navigationEndpoint?: {
                        browseEndpoint?: { browseId?: string };
                      };
                      thumbnailRenderer?: RawThumbContainer;
                    };
                  }>;
                };
                musicCarouselShelfRenderer?: {
                  contents?: Array<{
                    musicTwoRowItemRenderer?: {
                      title?: RawRunsField;
                      navigationEndpoint?: {
                        browseEndpoint?: { browseId?: string };
                      };
                      thumbnailRenderer?: RawThumbContainer;
                    };
                  }>;
                };
              }>;
            };
          };
        };
      }>;
    };
  };
}

const SKIP_AUTO_PLAYLIST_IDS = new Set(["LM", "VLLM", "SE", "VLSE", "RDPN", "VLRDPN"]);

async function listSavedYtMusicPlaylists(): Promise<
  Array<{ id: string; title: string; thumbnailUrl: string }>
> {
  const yt = await getInnertube();
  const raw = await yt.actions.execute("/browse", {
    browseId: "FEmusic_liked_playlists",
    client: "YTMUSIC",
  });
  const data = raw.data as RawLibraryPlaylistsBrowse | undefined;
  const sections =
    data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents ?? [];

  const out: Array<{ id: string; title: string; thumbnailUrl: string }> = [];
  const seen = new Set<string>();

  for (const sec of sections) {
    const entries = [
      ...(sec.gridRenderer?.items ?? []),
      ...(sec.musicCarouselShelfRenderer?.contents ?? []),
    ];
    for (const entry of entries) {
      const r = entry.musicTwoRowItemRenderer;
      if (!r) continue;
      const browseId = r.navigationEndpoint?.browseEndpoint?.browseId?.trim();
      const title = runsText(r.title);
      if (!browseId || !title) continue;
      if (SKIP_AUTO_PLAYLIST_IDS.has(browseId)) continue;
      const normalizedId = browseId.startsWith("VL") ? browseId.slice(2) : browseId;
      if (!normalizedId || SKIP_AUTO_PLAYLIST_IDS.has(normalizedId) || seen.has(normalizedId)) {
        continue;
      }
      if (normalizedId.startsWith("FEmusic_")) continue;
      seen.add(normalizedId);
      out.push({
        id: normalizedId,
        title,
        thumbnailUrl: pickBestThumb(r.thumbnailRenderer),
      });
    }
  }

  return out;
}

export async function syncYtMusicLibrary(): Promise<YtMusicLibrarySync> {
  if (!isYtMusicAuthenticated()) {
    throw new Error("Sign in to YouTube Music first");
  }

  const [accountRes, likedRes, playlistRefsRes] = await Promise.allSettled([
    getYtMusicAccountProfile(),
    getRemotePlaylist("LM", 2),
    listSavedYtMusicPlaylists(),
  ]);

  const account = accountRes.status === "fulfilled" ? accountRes.value : null;
  const likedTracks = likedRes.status === "fulfilled" ? (likedRes.value?.tracks ?? []) : [];
  const refs = playlistRefsRes.status === "fulfilled" ? playlistRefsRes.value.slice(0, 12) : [];

  const details = await Promise.allSettled(refs.map((ref) => getRemotePlaylist(ref.id, 1)));
  const playlists: YtMusicSyncedPlaylist[] = [];

  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i]!;
    const det = details[i];
    const resolved = det?.status === "fulfilled" ? det.value : null;
    const tracks = resolved?.tracks ?? [];
    if (tracks.length === 0 && !resolved) continue;
    const coverUrl = resolved?.thumbnailUrl || ref.thumbnailUrl || tracks[0]?.thumbnailUrl;
    playlists.push({
      id: ref.id,
      name: resolved?.title || ref.title,
      ...(coverUrl ? { coverUrl } : {}),
      tracks,
    });
  }

  return {
    account,
    likedTracks,
    playlists,
  };
}

export async function inspectPlaylistImportUrl(
  rawUrl: string,
): Promise<InspectPlaylistImportResult> {
  const parsed = parsePlaylistSourceUrl(rawUrl);
  if (!parsed) {
    throw new Error("Paste a valid Spotify or YouTube Music playlist URL.");
  }

  if (parsed.kind === "youtube") {
    const detail = await getRemotePlaylist(parsed.id, 2);
    if (!detail || detail.tracks.length === 0) {
      throw new Error("Could not load that YouTube playlist. Make sure it is public or unlisted.");
    }
    return {
      source: "youtube",
      name: detail.title,
      ...(detail.thumbnailUrl ? { coverUrl: detail.thumbnailUrl } : {}),
      tracks: detail.tracks,
    };
  }

  const embedUrl = `https://open.spotify.com/embed/playlist/${encodeURIComponent(parsed.id)}`;
  const res = await engineFetch(embedUrl, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml",
    },
  });
  if (!res.ok) {
    throw new Error("Could not load that Spotify playlist. Make sure it is set to Public.");
  }

  const html = await res.text();
  const spotify = parseSpotifyEmbedHtml(html);
  if (!spotify || spotify.entries.length === 0) {
    throw new Error(
      "No public tracks found in that Spotify playlist. For private or large playlists, export a CSV and import from file.",
    );
  }

  return {
    source: "spotify",
    name: spotify.name || "Spotify Playlist",
    ...(spotify.coverUrl ? { coverUrl: spotify.coverUrl } : {}),
    entries: spotify.entries,
    ...(spotify.truncatedAt100 ? { truncatedAt100: true } : {}),
  };
}

export async function resolveImportedTrack(seed: ImportedTrackSeed): Promise<Track | null> {
  const title = seed.title.trim();
  const artist = seed.artist.trim();
  if (!title) return null;

  const primaryArtist = artist.split(/[,;&]/)[0]?.trim() || artist;
  const query = `${title} ${primaryArtist}`.trim();
  const yt = await getInnertube();

  const extractCandidates = (res: { contents?: unknown } | undefined): Track[] => {
    const out: Track[] = [];
    const seen = new Set<string>();
    for (const item of collectShelfItems(res)) {
      const track = toTrack(item);
      if (!track || seen.has(track.sourceId)) continue;
      seen.add(track.sourceId);
      out.push(track);
      if (out.length >= 8) break;
    }
    return out;
  };

  try {
    const songRes = await yt.music.search(query, { type: "song" });
    const songMatch = pickBestImportedTrackMatch(extractCandidates(songRes), seed);
    if (songMatch) return songMatch;
  } catch {
    // Fall back to unfiltered music search
  }

  try {
    const anyRes = await yt.music.search(query);
    return pickBestImportedTrackMatch(extractCandidates(anyRes), seed);
  } catch {
    return null;
  }
}
