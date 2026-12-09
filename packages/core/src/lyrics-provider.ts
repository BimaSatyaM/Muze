import { parseLrc, parseSpicyLyrics, parseTtml, type LyricsData } from "./index.ts";
import { engineFetch } from "./engine-runtime.ts";
import { fetchYtMusicPlainLyrics, resolveTrackDurationSec } from "./innertube.ts";

export interface LyricsQuery {
  videoId?: string;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
}

interface ItunesResult {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  trackTimeMillis?: number;
}

interface AppleMusicMatch {
  trackId: string;
  durationSec?: number;
}

function cleanLyricsQuery(q: LyricsQuery): LyricsQuery {
  const cleanedTitle = q.title
    .replace(/\s*[\[(][^)\]]*(official|lyric|audio|video|visualizer|remaster|feat\.?|ft\.?|mv)[^)\]]*[\])]/gi, "")
    .replace(/\s*-\s*(remaster(?:ed)?(?:\s+\d{4})?|official\s+\w+|topic)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  const cleanedArtist = q.artist
    .replace(/\s*-\s*Topic\s*$/i, "")
    .split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|·)\s*/i)[0]
    .trim();

  return {
    ...q,
    title: cleanedTitle || q.title,
    artist: cleanedArtist || q.artist,
  };
}

// Strip edition/version suffixes such as "(Solo Version)" when exact title only yields line sync
function stripEditionQuery(q: LyricsQuery): LyricsQuery {
  const base = cleanLyricsQuery(q);
  let title = base.title;
  while (true) {
    const next = title.replace(/\s*[\[(][^)\]]*[\])]\s*$/, "").trim();
    if (!next || next === title) break;
    title = next;
  }
  const dashStripped = title
    .replace(
      /\s+-\s+(?:.*\b(?:version|edit|remaster(?:ed)?|mix|mono|stereo|acoustic|soundtrack|ost|single|from|bonus|deluxe|explicit|clean)\b.*)$/i,
      "",
    )
    .trim();
  if (dashStripped) {
    title = dashStripped;
  }
  return {
    ...base,
    title: title || base.title,
  };
}

async function resolveAppleMusicMatch(q: LyricsQuery): Promise<AppleMusicMatch | null> {
  const term = `${q.title} ${q.artist}`.trim();
  if (!term) return null;
  try {
    const res = await engineFetch(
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

    let best: ItunesResult | undefined;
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
        best = r;
      }
    }

    if (!best?.trackId) return null;
    const durationSec =
      best.trackTimeMillis && best.trackTimeMillis > 0
        ? Math.round(best.trackTimeMillis / 1000)
        : undefined;
    return { trackId: String(best.trackId), durationSec };
  } catch {
    return null;
  }
}

function getEnvSpicyLyricsKey(): string | undefined {
  const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
  return g.process?.env?.SPICY_LYRICS_KEY?.trim();
}

async function fetchFromSpicyLyrics(trackId: string | undefined, apiKey?: string): Promise<LyricsData | null> {
  const key = apiKey?.trim() || getEnvSpicyLyricsKey();
  if (!key || !trackId) return null;

  try {
    const res = await engineFetch(`https://api.spicylyrics.org/v1/lyrics/${encodeURIComponent(trackId)}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as unknown;
    return parseSpicyLyrics(payload);
  } catch {
    return null;
  }
}

async function queryBetterLyrics(q: LyricsQuery, includeAlbum = false): Promise<LyricsData | null> {
  const params = new URLSearchParams({ s: q.title, a: q.artist });
  if (includeAlbum && q.album) {
    params.set("al", q.album);
  }
  if (q.durationSec && q.durationSec > 0) {
    params.set("d", String(Math.round(q.durationSec)));
  }
  try {
    const res = await engineFetch(`https://lyrics-api.boidu.dev/getLyrics?${params}`, {
      signal: AbortSignal.timeout(5500),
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
  const rawAttempts: Array<{ query: LyricsQuery; includeAlbum: boolean }> = [];
  if (q.album) {
    rawAttempts.push({ query: q, includeAlbum: true });
  }
  rawAttempts.push({ query: q, includeAlbum: false });
  rawAttempts.push({ query: cleanLyricsQuery(q), includeAlbum: false });
  rawAttempts.push({ query: stripEditionQuery(q), includeAlbum: false });

  const seen = new Set<string>();
  let bestLine: LyricsData | null = null;

  for (const attempt of rawAttempts) {
    const key = `${attempt.query.title.toLowerCase()}::${attempt.query.artist.toLowerCase()}::${attempt.includeAlbum ? (attempt.query.album ?? "").toLowerCase() : ""}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const res = await queryBetterLyrics(attempt.query, attempt.includeAlbum);
    if (res?.syncType === "word") {
      return res;
    }
    if (res && !bestLine) {
      bestLine = res;
    }
  }

  return bestLine;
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
    const res = await engineFetch(`https://lrclib.net/api/get?${params}`, {
      headers: { "User-Agent": "Muze/0.1.0 (https://github.com/BimaSatyaM/Muze)" },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { syncedLyrics?: string; plainLyrics?: string };
    if (data.syncedLyrics) {
      const lines = parseLrc(data.syncedLyrics);
      if (lines.length > 0) {
        const hasWords = lines.some((l) => l.words && l.words.length > 0);
        return { provider: "lrclib", syncType: hasWords ? "word" : "line", lines };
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
  const candidates = [q, cleanLyricsQuery(q), stripEditionQuery(q)];
  const seen = new Set<string>();
  let bestPlain: LyricsData | null = null;

  for (const cand of candidates) {
    const key = `${cand.title.toLowerCase()}::${cand.artist.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const res = await queryLrclib(cand);
    if (res && res.syncType !== "plain") {
      return res;
    }
    if (res && !bestPlain) {
      bestPlain = res;
    }
  }
  return bestPlain;
}

export async function fetchLyrics(rawQuery: LyricsQuery, spicyKey?: string): Promise<LyricsData | null> {
  const hasSpicyKey = Boolean(spicyKey?.trim() || getEnvSpicyLyricsKey());
  let durationSec =
    rawQuery.durationSec && rawQuery.durationSec > 0 ? Math.round(rawQuery.durationSec) : undefined;

  // BetterLyrics requires a positive duration parameter (returns 401 when omitted)
  if (!durationSec && rawQuery.videoId) {
    durationSec = await resolveTrackDurationSec(rawQuery.videoId);
  }

  const appleMatch =
    !durationSec || hasSpicyKey
      ? await resolveAppleMusicMatch(stripEditionQuery({ ...rawQuery, durationSec }))
      : null;
  if (!durationSec && appleMatch?.durationSec) {
    durationSec = appleMatch.durationSec;
  }

  const q: LyricsQuery = { ...rawQuery, durationSec };

  const [spicy, better, lrc] = await Promise.all([
    hasSpicyKey ? fetchFromSpicyLyrics(appleMatch?.trackId, spicyKey) : Promise.resolve(null),
    fetchFromBetterLyrics(q),
    fetchFromLrclib(q),
  ]);

  const providers = [spicy, better, lrc];
  const wordMatch = providers.find((item) => item?.syncType === "word");
  if (wordMatch) return wordMatch;
  const lineMatch = providers.find((item) => item?.syncType === "line");
  if (lineMatch) return lineMatch;
  const plainMatch = providers.find((item) => item?.syncType === "plain");
  if (plainMatch) return plainMatch;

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
