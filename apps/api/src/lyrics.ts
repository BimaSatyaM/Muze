import { parseLrc, parseSpicyLyrics, parseTtml, type LyricsData } from "@muze/core";
import { fetchYtMusicPlainLyrics } from "./innertube.ts";

interface LyricsQuery {
  videoId?: string;
  title: string;
  artist: string;
  durationSec?: number;
}

interface ItunesResult {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  trackTimeMillis?: number;
}

function cleanLyricsQuery(q: LyricsQuery): LyricsQuery {
  const cleanedTitle = q.title
    .replace(/\s*[\[(][^)\]]*(official|lyric|audio|video|visualizer|remaster|feat\.?|ft\.?|mv)[^)\]]*[\])]/gi, "")
    .replace(/\s*-\s*(remaster(?:ed)?(?:\s+\d{4})?|official\s+\w+|topic)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  const cleanedArtist = q.artist
    .replace(/\s*-\s*Topic\s*$/i, "")
    .split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*/i)[0]
    .trim();

  return {
    ...q,
    title: cleanedTitle || q.title,
    artist: cleanedArtist || q.artist,
  };
}

async function resolveAppleMusicTrackId(q: LyricsQuery): Promise<string | null> {
  const term = `${q.title} ${q.artist}`.trim();
  if (!term) return null;
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=5`,
      { signal: AbortSignal.timeout(4000) },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { results?: ItunesResult[] };
    const results = data.results ?? [];
    if (results.length === 0) return null;

    const queryLower = q.title.toLowerCase();
    const artistLower = q.artist.toLowerCase();
    const wantsRemix = /\bremix\b|\bedit\b|\blive\b|\bslowed\b/.test(queryLower);
    const targetMs = q.durationSec && q.durationSec > 0 ? q.durationSec * 1000 : null;

    let bestId: number | undefined;
    let bestScore = -1;

    for (const r of results) {
      if (!r.trackId) continue;
      let score = 0;
      const name = (r.trackName ?? "").toLowerCase();
      const artist = (r.artistName ?? "").toLowerCase();

      if (name === queryLower) score += 3;
      else if (name.includes(queryLower)) score += 1;
      if (artist.includes(artistLower) || artistLower.includes(artist)) score += 3;
      if (!wantsRemix && /\bremix\b|\blive\b|\bkaraoke\b/.test(name)) score -= 4;
      if (targetMs && r.trackTimeMillis) {
        const diff = Math.abs(r.trackTimeMillis - targetMs);
        if (diff <= 5000) score += 3;
        else if (diff <= 15000) score += 1;
      }

      if (score > bestScore) {
        bestScore = score;
        bestId = r.trackId;
      }
    }

    return bestId ? String(bestId) : null;
  } catch {
    return null;
  }
}

async function fetchFromSpicyLyrics(q: LyricsQuery, apiKey?: string): Promise<LyricsData | null> {
  const key = apiKey?.trim() || process.env.SPICY_LYRICS_KEY?.trim();
  if (!key) return null;

  const cleaned = cleanLyricsQuery(q);
  const trackId = await resolveAppleMusicTrackId(cleaned);
  if (!trackId) return null;

  try {
    const res = await fetch(`https://api.spicylyrics.org/v1/lyrics/${encodeURIComponent(trackId)}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as unknown;
    return parseSpicyLyrics(payload);
  } catch {
    return null;
  }
}

async function queryBetterLyrics(q: LyricsQuery): Promise<LyricsData | null> {
  const params = new URLSearchParams({ s: q.title, a: q.artist });
  if (q.durationSec && q.durationSec > 0) {
    params.set("d", String(Math.round(q.durationSec)));
  }
  try {
    const res = await fetch(`https://lyrics-api.boidu.dev/getLyrics?${params}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ttml?: string };
    if (!data.ttml) return null;
    const lines = parseTtml(data.ttml);
    if (lines.length === 0) return null;
    const hasWords = lines.some((l) => l.words && l.words.length > 0);
    return {
      provider: "betterlyrics",
      syncType: hasWords ? "word" : "line",
      lines,
    };
  } catch {
    return null;
  }
}

async function fetchFromBetterLyrics(q: LyricsQuery): Promise<LyricsData | null> {
  const exact = await queryBetterLyrics(q);
  if (exact) return exact;

  const cleaned = cleanLyricsQuery(q);
  if (cleaned.title !== q.title || cleaned.artist !== q.artist) {
    return queryBetterLyrics(cleaned);
  }
  return null;
}

async function queryLrclib(q: LyricsQuery): Promise<LyricsData | null> {
  const params = new URLSearchParams({
    track_name: q.title,
    artist_name: q.artist,
  });
  if (q.durationSec && q.durationSec > 0) {
    params.set("duration", String(Math.round(q.durationSec)));
  }
  try {
    const res = await fetch(`https://lrclib.net/api/get?${params}`, {
      headers: { "User-Agent": "Muze/0.1.0 (https://github.com/BimaSatyaM/Muze)" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { syncedLyrics?: string; plainLyrics?: string };
    if (data.syncedLyrics) {
      const lines = parseLrc(data.syncedLyrics);
      if (lines.length > 0) {
        return { provider: "lrclib", syncType: "line", lines };
      }
    }
    if (data.plainLyrics) {
      const lines = data.plainLyrics
        .split(/\r?\n/)
        .map((text) => text.trim())
        .filter(Boolean)
        .map((text) => ({ startMs: 0, text }));
      if (lines.length > 0) {
        return { provider: "lrclib", syncType: "plain", lines };
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchFromLrclib(q: LyricsQuery): Promise<LyricsData | null> {
  const exact = await queryLrclib(q);
  if (exact) return exact;

  const cleaned = cleanLyricsQuery(q);
  if (cleaned.title !== q.title || cleaned.artist !== q.artist) {
    return queryLrclib(cleaned);
  }
  return null;
}

export async function fetchLyrics(q: LyricsQuery, spicyKey?: string): Promise<LyricsData | null> {
  const hasSpicyKey = Boolean(spicyKey?.trim() || process.env.SPICY_LYRICS_KEY?.trim());
  const [spicy, better, lrc] = await Promise.all([
    hasSpicyKey ? fetchFromSpicyLyrics(q, spicyKey) : Promise.resolve(null),
    fetchFromBetterLyrics(q),
    fetchFromLrclib(q),
  ]);

  if (spicy) return spicy;
  if (better) return better;
  if (lrc) return lrc;

  if (q.videoId) {
    const plain = await fetchYtMusicPlainLyrics(q.videoId);
    if (plain) {
      const lines = plain
        .split(/\r?\n/)
        .map((text) => text.trim())
        .filter(Boolean)
        .map((text) => ({ startMs: 0, text }));
      if (lines.length > 0) {
        return { provider: "ytmusic", syncType: "plain", lines };
      }
    }
  }

  return null;
}
