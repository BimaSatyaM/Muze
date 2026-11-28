import { Innertube, Platform, type Types } from "youtubei.js";
import {
  parseYouTubeTrackCredits,
  upgradeThumbnailUrl,
  type AlbumDetail,
  type AlbumSummary,
  type ArtistDetail,
  type ArtistSummary,
  type SearchResults,
  type Track,
  type TrackDetails,
} from "@muze/core";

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

let ytPromise: Promise<Innertube> | null = null;

export function getInnertube(): Promise<Innertube> {
  if (!ytPromise) {
    ytPromise = Innertube.create({
      retrieve_player: true,
      generate_session_locally: true,
    }).catch((err) => {
      ytPromise = null;
      throw err;
    });
  }
  return ytPromise;
}

interface RawEndpoint {
  payload?: { browseId?: string };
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
  title?: string | RawTextObj;
  name?: string;
  subtitle?: string | RawTextObj;
  second_subtitle?: string | RawTextObj;
  strapline_text_one?: string | RawTextObj;
  description?: string | RawTextObj;
  subscribers?: string;
  year?: string;
  artists?: Array<{ name?: string; channel_id?: string }>;
  author?: { name?: string; channel_id?: string };
  album?: { id?: string; name?: string };
  duration?: { seconds?: number };
  thumbnail?: RawThumb[] | { contents?: RawThumb[] };
  thumbnails?: RawThumb[];
  flex_columns?: Array<{ title?: RawTextObj }>;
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
  const sourceId = item.id ?? item.video_id;
  const title = textOf(item.title) || item.name || "";
  if (!sourceId || !title) return null;

  const artist =
    item.artists?.map((a) => a.name).filter(Boolean).join(", ") ||
    item.author?.name ||
    fallback?.artist ||
    "Unknown artist";
  const artistId = item.artists?.[0]?.channel_id ?? item.author?.channel_id ?? fallback?.artistId;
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
  const shelves = (res?.contents ?? []) as Array<{ contents?: RawItem[] }>;
  const items: RawItem[] = [];
  for (const shelf of shelves) {
    for (const item of shelf.contents ?? []) {
      items.push(item);
    }
  }
  return items;
}

export async function searchCatalog(query: string): Promise<SearchResults> {
  const yt = await getInnertube();
  const [songRes, artistRes, albumRes] = await Promise.allSettled([
    yt.music.search(query, { type: "song" }),
    yt.music.search(query, { type: "artist" }),
    yt.music.search(query, { type: "album" }),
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
      if (artists.length >= 8) break;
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
      if (albums.length >= 10) break;
    }
  }

  return { tracks, artists, albums };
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

    const searchRes = await fetch(queryUrl, {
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
        const sumRes = await fetch(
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
}

// shortcut: progressive itag 18 avoids BotGuard PO-token 1MB cap on adaptive audio; upgrade to PO-token/SABR audio-only streams in Phase 2
const FALLBACK_ADAPTIVE_CLIENTS: Types.InnerTubeClient[] = ["YTMUSIC", "IOS"];

export async function resolveAudioStream(videoId: string): Promise<StreamSource> {
  const yt = await getInnertube();
  let lastError: unknown = null;

  try {
    const info = await yt.getBasicInfo(videoId, { client: "YTMUSIC" });
    const prog = info.streaming_data?.formats?.find((f) => f.has_audio);
    if (prog) {
      const url = await prog.decipher(yt.session.player);
      if (url) {
        return {
          url,
          mimeType: prog.mime_type?.split(";")[0] ?? "video/mp4",
          contentLength: prog.content_length ? Number(prog.content_length) : undefined,
        };
      }
    }
  } catch (err) {
    lastError = err;
  }

  for (const client of FALLBACK_ADAPTIVE_CLIENTS) {
    try {
      const info = await yt.getBasicInfo(videoId, { client });
      const format = info.chooseFormat({ type: "audio", quality: "best" });
      const url = await format.decipher(yt.session.player);
      if (!url) continue;

      const mimeType = format.mime_type?.split(";")[0] ?? "audio/mp4";
      return {
        url,
        mimeType,
        contentLength: format.content_length ? Number(format.content_length) : undefined,
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Could not resolve playable audio stream URL");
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
