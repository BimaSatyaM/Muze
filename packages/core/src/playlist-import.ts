import {
  extractBaseSongTitle,
  normalizeMatchText,
  primaryArtistKey,
  upgradeThumbnailUrl,
  type Track,
} from "./types.ts";
import { detectTrackVariantTags } from "./radio.ts";

export interface ImportedTrackSeed {
  title: string;
  artist: string;
  durationSec?: number;
}

export type ParsedPlaylistUrl =
  | { kind: "spotify"; id: string }
  | { kind: "youtube"; id: string };

export interface ParsedPlaylistImport {
  name?: string;
  coverUrl?: string;
  entries: ImportedTrackSeed[];
  resolvedTracks?: Track[];
  truncatedAt100?: boolean;
}

export interface InspectPlaylistImportResult {
  source: "youtube" | "spotify";
  name: string;
  coverUrl?: string;
  tracks?: Track[];
  entries?: ImportedTrackSeed[];
  truncatedAt100?: boolean;
}

const SPOTIFY_PLAYLIST_URL_RE =
  /(?:https?:\/\/)?(?:open|play)\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?playlist\/([A-Za-z0-9]{16,32})/i;
const SPOTIFY_PLAYLIST_URI_RE = /^spotify:playlist:([A-Za-z0-9]{16,32})$/i;
const RAW_YT_PLAYLIST_ID_RE = /^(?:VL)?((?:PL|OLAK5uy_|RDCLAK5uy_|UU|FL)[A-Za-z0-9_-]{8,80})$/;

export function parsePlaylistSourceUrl(raw: string): ParsedPlaylistUrl | null {
  const input = raw.trim();
  if (!input) return null;

  const spUri = input.match(SPOTIFY_PLAYLIST_URI_RE);
  if (spUri?.[1]) return { kind: "spotify", id: spUri[1] };

  const spUrl = input.match(SPOTIFY_PLAYLIST_URL_RE);
  if (spUrl?.[1]) return { kind: "spotify", id: spUrl[1] };

  const rawYt = input.match(RAW_YT_PLAYLIST_ID_RE);
  if (rawYt?.[1]) return { kind: "youtube", id: rawYt[1] };

  try {
    const withProto = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    const url = new URL(withProto);
    const host = url.hostname.toLowerCase();
    if (
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtu.be"
    ) {
      const list = url.searchParams.get("list")?.trim();
      if (list && /^[A-Za-z0-9_-]{8,80}$/.test(list)) {
        return { kind: "youtube", id: list.replace(/^VL/, "") };
      }
    }
  } catch {
    // Not a URL
  }
  return null;
}

function cleanText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim();
}

export function parseSpotifyEmbedHtml(html: string): ParsedPlaylistImport | null {
  const match = html.match(/<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!match?.[1]) return null;

  try {
    const parsed = JSON.parse(match[1]) as {
      props?: {
        pageProps?: {
          state?: {
            data?: {
              entity?: {
                name?: string;
                title?: string;
                visualIdentity?: {
                  image?: Array<{ url?: string; maxWidth?: number; maxHeight?: number }>;
                };
                coverArt?: {
                  sources?: Array<{ url?: string; width?: number | null; height?: number | null }>;
                };
                trackList?: Array<{
                  title?: string;
                  subtitle?: string;
                  duration?: number;
                }>;
              };
            };
          };
        };
      };
    };

    const entity = parsed.props?.pageProps?.state?.data?.entity;
    if (!entity || !Array.isArray(entity.trackList)) return null;

    const name = cleanText(entity.name ?? entity.title) || "Spotify Playlist";
    const visualImages = (entity.visualIdentity?.image ?? []).filter((img) => Boolean(img?.url));
    const bestVisual = visualImages.reduce<{ url?: string; maxWidth?: number; maxHeight?: number } | null>(
      (best, img) => {
        if (!best) return img;
        const bestArea = (best.maxWidth ?? 0) * (best.maxHeight ?? best.maxWidth ?? 0);
        const curArea = (img.maxWidth ?? 0) * (img.maxHeight ?? img.maxWidth ?? 0);
        return curArea > bestArea ? img : best;
      },
      null,
    );
    const coverSources = (entity.coverArt?.sources ?? []).filter((src) => Boolean(src?.url));
    const bestSource = coverSources.reduce<{ url?: string; width?: number | null; height?: number | null } | null>(
      (best, src) => {
        if (!best) return src;
        const bestArea = (best.width ?? 0) * (best.height ?? best.width ?? 0);
        const curArea = (src.width ?? 0) * (src.height ?? src.width ?? 0);
        return curArea > bestArea ? src : best;
      },
      null,
    );
    const rawCover = bestVisual?.url || bestSource?.url;
    const coverUrl = rawCover ? upgradeThumbnailUrl(rawCover) : undefined;

    const entries: ImportedTrackSeed[] = [];
    for (const item of entity.trackList) {
      const title = cleanText(item.title);
      const artist = cleanText(item.subtitle);
      if (!title) continue;
      const durationSec =
        typeof item.duration === "number" && item.duration > 0
          ? Math.round(item.duration / 1000)
          : undefined;
      entries.push({
        title,
        artist,
        ...(durationSec ? { durationSec } : {}),
      });
    }

    if (entries.length === 0) return null;
    return {
      name,
      ...(coverUrl ? { coverUrl } : {}),
      entries,
      // Spotify embed HTML caps public trackList payloads at 100 tracks
      truncatedAt100: entries.length >= 100,
    };
  } catch {
    return null;
  }
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, "");

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && clean[i + 1] === "\n") i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

function parseDurationCell(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const colon = trimmed.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  if (colon) {
    if (colon[3] !== undefined) {
      return Number(colon[1]) * 3600 + Number(colon[2]) * 60 + Number(colon[3]);
    }
    return Number(colon[1]) * 60 + Number(colon[2]);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  // Exportify exports Duration (ms) as values like 215400
  return num > 10_000 ? Math.round(num / 1000) : Math.round(num);
}

function parseCsvPlaylist(content: string): ParsedPlaylistImport | null {
  const rows = parseCsvRows(content);
  if (rows.length < 2) return null;

  const headers = rows[0]!.map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
  const titleIdx = headers.findIndex((h) =>
    /^(track name|track|song name|song|title|name)$/.test(h),
  );
  if (titleIdx === -1) return null;

  const artistIdx = headers.findIndex((h) =>
    /^(artist name s|artist name|artists|artist|author|band|creator)$/.test(h),
  );
  const durIdx = headers.findIndex((h) =>
    /^(duration ms|duration sec|duration|length|time)$/.test(h),
  );

  const entries: ImportedTrackSeed[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r]!;
    const title = cleanText(cols[titleIdx] ?? "");
    if (!title) continue;
    const rawArtist = artistIdx >= 0 ? cleanText(cols[artistIdx] ?? "") : "";
    const artist = rawArtist.replace(/;/g, ", ");
    const durationSec = durIdx >= 0 ? parseDurationCell(cols[durIdx] ?? "") : undefined;
    entries.push({
      title,
      artist,
      ...(durationSec ? { durationSec } : {}),
    });
  }
  return entries.length > 0 ? { entries } : null;
}

function parseM3uPlaylist(content: string): ParsedPlaylistImport | null {
  const lines = content.split(/\r?\n/);
  let name: string | undefined;
  const entries: ImportedTrackSeed[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#PLAYLIST:")) {
      name = line.slice("#PLAYLIST:".length).trim() || undefined;
      continue;
    }
    if (line.startsWith("#EXTINF:")) {
      const commaIdx = line.indexOf(",");
      if (commaIdx === -1) continue;
      const durVal = Number(line.slice("#EXTINF:".length, commaIdx).trim().split(/\s+/)[0]);
      const durationSec = Number.isFinite(durVal) && durVal > 0 ? Math.round(durVal) : undefined;
      const label = line.slice(commaIdx + 1).trim();
      const dash = label.split(/\s+[-–]\s+/);
      if (dash.length >= 2) {
        const artist = cleanText(dash[0]);
        const title = cleanText(dash.slice(1).join(" - "));
        if (title) entries.push({ title, artist, ...(durationSec ? { durationSec } : {}) });
      } else if (label) {
        entries.push({ title: cleanText(label), artist: "", ...(durationSec ? { durationSec } : {}) });
      }
    }
  }

  return entries.length > 0 ? { ...(name ? { name } : {}), entries } : null;
}

function parseJsonPlaylist(content: string): ParsedPlaylistImport | null {
  try {
    const parsed = JSON.parse(content) as unknown;
    let name: string | undefined;
    let coverUrl: string | undefined;
    let list: unknown[] = [];

    if (Array.isArray(parsed)) {
      list = parsed;
    } else if (parsed && typeof parsed === "object") {
      const obj = parsed as { name?: unknown; title?: unknown; coverUrl?: unknown; tracks?: unknown };
      if (typeof obj.name === "string" && obj.name.trim()) name = obj.name.trim();
      else if (typeof obj.title === "string" && obj.title.trim()) name = obj.title.trim();
      if (typeof obj.coverUrl === "string" && obj.coverUrl.trim()) coverUrl = obj.coverUrl.trim();
      if (Array.isArray(obj.tracks)) list = obj.tracks;
    }
    if (list.length === 0) return null;

    const entries: ImportedTrackSeed[] = [];
    const resolvedTracks: Track[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const title = cleanText(rec.title ?? rec.name ?? rec.trackName);
      const artist = cleanText(rec.artist ?? rec.artistName ?? rec.artists);
      if (!title) continue;

      if (
        typeof rec.sourceId === "string" &&
        /^[\w-]{6,20}$/.test(rec.sourceId) &&
        rec.sourceType === "ytmusic"
      ) {
        resolvedTracks.push({
          id: typeof rec.id === "string" ? rec.id : `ytmusic:${rec.sourceId}`,
          sourceType: "ytmusic",
          sourceId: rec.sourceId,
          title,
          artist: artist || "Unknown artist",
          ...(typeof rec.artistId === "string" ? { artistId: rec.artistId } : {}),
          ...(typeof rec.album === "string" ? { album: rec.album } : {}),
          ...(typeof rec.albumId === "string" ? { albumId: rec.albumId } : {}),
          durationSec: typeof rec.durationSec === "number" && rec.durationSec > 0 ? rec.durationSec : 0,
          thumbnailUrl: typeof rec.thumbnailUrl === "string" ? rec.thumbnailUrl : "",
        });
        continue;
      }

      const durationSec =
        typeof rec.durationSec === "number" && rec.durationSec > 0
          ? Math.round(rec.durationSec)
          : typeof rec.durationMs === "number" && rec.durationMs > 0
            ? Math.round(rec.durationMs / 1000)
            : undefined;
      entries.push({ title, artist, ...(durationSec ? { durationSec } : {}) });
    }

    if (entries.length === 0 && resolvedTracks.length === 0) return null;
    return {
      ...(name ? { name } : {}),
      ...(coverUrl ? { coverUrl } : {}),
      entries,
      ...(resolvedTracks.length > 0 ? { resolvedTracks } : {}),
    };
  } catch {
    return null;
  }
}

function parsePlainTextPlaylist(content: string): ParsedPlaylistImport | null {
  const entries: ImportedTrackSeed[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const cleaned = rawLine
      .trim()
      .replace(/^\d+[\.\)]\s+/, "")
      .replace(/^[-*•]\s+/, "")
      .trim();
    if (!cleaned || cleaned.startsWith("#")) continue;

    const bySplit = cleaned.split(/\s+by\s+/i);
    const dashSplit = cleaned.split(/\s+[-–|]\s+/);
    if (dashSplit.length >= 2) {
      const left = cleanText(dashSplit[0]);
      const right = cleanText(dashSplit.slice(1).join(" - "));
      if (left && right) {
        // Default plain-text convention: "Artist - Song Title"
        entries.push({ title: right, artist: left });
        continue;
      }
    }
    if (bySplit.length === 2 && bySplit[0]!.trim() && bySplit[1]!.trim()) {
      entries.push({ title: cleanText(bySplit[0]), artist: cleanText(bySplit[1]) });
      continue;
    }
    entries.push({ title: cleanText(cleaned), artist: "" });
  }
  return entries.length > 0 ? { entries } : null;
}

function stemFilename(filename?: string): string | undefined {
  if (!filename) return undefined;
  const base = filename
    .replace(/\.[^.]+$/, "")
    .replace(/[_]+/g, " ")
    .trim();
  return base || undefined;
}

export function parsePlaylistFileContent(
  content: string,
  filename?: string,
): ParsedPlaylistImport | null {
  const trimmed = content.trim();
  if (!trimmed) return null;
  const fallbackName = stemFilename(filename);

  const attachName = (res: ParsedPlaylistImport | null): ParsedPlaylistImport | null => {
    if (!res) return null;
    return {
      ...res,
      ...(res.name ? {} : fallbackName ? { name: fallbackName } : {}),
    };
  };

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const jsonRes = parseJsonPlaylist(trimmed);
    if (jsonRes) return attachName(jsonRes);
  }
  if (/^#EXTM3U/i.test(trimmed) || /^#EXTINF:/m.test(trimmed)) {
    const m3uRes = parseM3uPlaylist(trimmed);
    if (m3uRes) return attachName(m3uRes);
  }
  if (trimmed.includes(",") && /\r?\n/.test(trimmed)) {
    const csvRes = parseCsvPlaylist(trimmed);
    if (csvRes) return attachName(csvRes);
  }
  return attachName(parsePlainTextPlaylist(trimmed));
}

function tokenOverlapRatio(a: string, b: string): number {
  const ta = a.split(" ").filter((t) => t.length > 1);
  const tb = new Set(b.split(" ").filter((t) => t.length > 1));
  if (ta.length === 0 || tb.size === 0) return 0;
  let hits = 0;
  for (const tok of ta) {
    if (tb.has(tok)) hits += 1;
  }
  return hits / Math.max(ta.length, tb.size);
}

export function pickBestImportedTrackMatch(
  candidates: Track[],
  seed: ImportedTrackSeed,
): Track | null {
  if (candidates.length === 0) return null;

  const targetTitle = normalizeMatchText(extractBaseSongTitle(seed.title) || seed.title);
  const targetArtist = normalizeMatchText(seed.artist);
  const targetPrimaryArtist = primaryArtistKey(seed.artist);
  const seedVariants = detectTrackVariantTags(seed.title);

  let best: Track | null = null;
  let bestScore = -Infinity;

  for (let idx = 0; idx < candidates.length; idx++) {
    const cand = candidates[idx]!;
    if (!cand.sourceId) continue;

    const candTitle = normalizeMatchText(extractBaseSongTitle(cand.title) || cand.title);
    const candArtist = normalizeMatchText(cand.artist);
    const candPrimaryArtist = primaryArtistKey(cand.artist);

    let score = Math.max(0, 2 - idx * 0.35);

    if (targetTitle && candTitle) {
      if (candTitle === targetTitle) {
        score += 10;
      } else if (candTitle.includes(targetTitle) || targetTitle.includes(candTitle)) {
        score += 6.5;
      } else {
        score += tokenOverlapRatio(targetTitle, candTitle) * 7;
      }
    }

    if (targetArtist && candArtist) {
      if (targetPrimaryArtist && candPrimaryArtist === targetPrimaryArtist) {
        score += 7;
      } else if (
        candArtist.includes(targetPrimaryArtist) ||
        targetArtist.includes(candPrimaryArtist)
      ) {
        score += 4.5;
      } else {
        const artistOverlap = tokenOverlapRatio(targetArtist, candArtist);
        score += artistOverlap > 0 ? artistOverlap * 5 : -3.5;
      }
    }

    if (seed.durationSec && seed.durationSec > 0 && cand.durationSec > 0) {
      const diff = Math.abs(seed.durationSec - cand.durationSec);
      if (diff <= 4) score += 4;
      else if (diff <= 12) score += 2;
      else if (diff > 45) score -= 4.5;
    }

    const candVariants = detectTrackVariantTags(cand.title);
    for (const tag of candVariants) {
      if (seedVariants.has(tag)) {
        score += 2.5;
      } else if (tag === "acoustic") {
        score -= 3;
      } else {
        score -= 8;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return bestScore >= 4.5 ? best : null;
}
