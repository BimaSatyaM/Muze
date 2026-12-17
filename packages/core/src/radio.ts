import {
  extractBaseSongTitle,
  normalizeMatchText,
  primaryArtistKey,
  type Track,
} from "./types.ts";

export interface SmartRadioTrackMeta {
  title: string;
  artist: string;
  durationSec?: number;
}

export interface SmartRadioOptions {
  seedTrack?: SmartRadioTrackMeta;
  anchorIds?: string[];
  anchorArtists?: string[];
  excludeIds?: string[];
  excludeTitleKeys?: string[];
  skippedArtists?: string[];
  limit?: number;
}

export interface SmartRadioRankingInput {
  seedId: string;
  seedTrack?: SmartRadioTrackMeta;
  relatedSongs: Track[];
  playlistPools: Track[][];
  upNextPrimary: Track[];
  anchorRadios: Track[][];
  similarArtists: Array<{ name: string; id?: string }>;
  anchorArtists?: string[];
  excludeIds?: Iterable<string>;
  excludeTitleKeys?: Iterable<string>;
  skippedArtists?: Iterable<string>;
  limit?: number;
}

const HARD_VARIANT_RULES: ReadonlyArray<[string, RegExp]> = [
  [
    "remix",
    /\b(remix|rmx|bootleg|flip|mashup|megamix|dj|koplo|jedag\s*jedug|breakbeat|funkot|rework|club\s*mix)\b/i,
  ],
  ["speed", /\b(sped\s*up|speed\s*up|slowed|reverb|nightcore|daycore|8d\s*audio|pitched)\b/i],
  ["karaoke", /\b(karaoke|instrumental|backing\s*track|off\s*vocal|minus\s*one)\b/i],
  [
    "live",
    /\b(live\s*(at|from|in|version|session|performance|on)|unplugged|concert)\b|\(\s*live\s*\)|\[\s*live\s*\]/i,
  ],
  [
    "cover",
    /\b(cover|tribute|piano\s*version|violin\s*version|guitar\s*version|lofi\s*version)\b/i,
  ],
  ["longmix", /\b(full\s*album|nonstop|non-stop|1\s*hour|hour\s*loop|playlist\s*mix|medley)\b/i],
];

const ACOUSTIC_RE = /\bacoustic\b/i;
const HOLIDAY_RE = /\b(merry\s+christmas|christmas|xmas|jingle\s+bells|santa\s+claus)\b/i;

export function detectTrackVariantTags(title: string): Set<string> {
  const tags = new Set<string>();
  for (const [name, re] of HARD_VARIANT_RULES) {
    if (re.test(title)) tags.add(name);
  }
  if (ACOUSTIC_RE.test(title)) tags.add("acoustic");
  return tags;
}

type ScriptFamily = "latin" | "cjk" | "hangul" | "cyrillic" | "arabic" | "devanagari" | "thai";

function detectDominantScript(text: string): ScriptFamily | null {
  const counts: Record<ScriptFamily, number> = {
    latin: 0,
    cjk: 0,
    hangul: 0,
    cyrillic: 0,
    arabic: 0,
    devanagari: 0,
    thai: 0,
  };
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || (code >= 0xc0 && code <= 0x24f)) {
      counts.latin += 1;
    } else if ((code >= 0xac00 && code <= 0xd7af) || (code >= 0x1100 && code <= 0x11ff)) {
      counts.hangul += 1;
    } else if (
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0x4e00 && code <= 0x9fff)
    ) {
      counts.cjk += 1;
    } else if (code >= 0x0400 && code <= 0x04ff) {
      counts.cyrillic += 1;
    } else if (code >= 0x0600 && code <= 0x06ff) {
      counts.arabic += 1;
    } else if (code >= 0x0900 && code <= 0x097f) {
      counts.devanagari += 1;
    } else if (code >= 0x0e00 && code <= 0x0e7f) {
      counts.thai += 1;
    }
  }
  let best: ScriptFamily | null = null;
  let bestCount = 0;
  for (const [family, count] of Object.entries(counts) as Array<[ScriptFamily, number]>) {
    if (count > bestCount) {
      best = family;
      bestCount = count;
    }
  }
  return bestCount >= 3 ? best : null;
}

function normalizedTitleKey(title: string): string {
  return normalizeMatchText(extractBaseSongTitle(title) || title);
}

interface CandidateEntry {
  track: Track;
  artistKey: string;
  titleKey: string;
  graphSources: Set<string>;
  playlistHits: number;
  graphScore: number;
  playlistScore: number;
  order: number;
}

export function trackDedupKey(title: string, artist: string): string {
  const t = normalizedTitleKey(title);
  const a = primaryArtistKey(artist);
  return t ? `${t}::${a}` : "";
}

export function rankSmartRadioCandidates(input: SmartRadioRankingInput): Track[] {
  const limit = Math.max(1, Math.min(40, input.limit ?? 22));
  const excluded = new Set<string>([input.seedId, `ytmusic:${input.seedId}`]);
  for (const id of input.excludeIds ?? []) {
    if (!id) continue;
    excluded.add(id);
    if (id.startsWith("ytmusic:")) {
      excluded.add(id.slice("ytmusic:".length));
    } else {
      excluded.add(`ytmusic:${id}`);
    }
  }

  const excludedTitleKeys = new Set<string>();
  for (const key of input.excludeTitleKeys ?? []) {
    if (key) excludedTitleKeys.add(key);
  }

  const skippedArtists = new Set<string>();
  for (const raw of input.skippedArtists ?? []) {
    const key = primaryArtistKey(raw);
    if (key) skippedArtists.add(key);
  }

  const similarArtistIds = new Set<string>();
  const similarArtistKeys = new Set<string>();
  for (const a of input.similarArtists) {
    if (a.id) similarArtistIds.add(a.id);
    const key = primaryArtistKey(a.name);
    if (key) similarArtistKeys.add(key);
  }

  const anchorArtistKeys = new Set<string>();
  const seedArtistKey = input.seedTrack?.artist ? primaryArtistKey(input.seedTrack.artist) : "";
  if (seedArtistKey) anchorArtistKeys.add(seedArtistKey);
  for (const raw of input.anchorArtists ?? []) {
    const key = primaryArtistKey(raw);
    if (key) anchorArtistKeys.add(key);
  }

  const seedTitleKey = input.seedTrack?.title ? normalizedTitleKey(input.seedTrack.title) : "";
  const seedVariants = input.seedTrack?.title
    ? detectTrackVariantTags(input.seedTrack.title)
    : new Set<string>();
  const seedIsHoliday = input.seedTrack?.title ? HOLIDAY_RE.test(input.seedTrack.title) : false;
  const seedScript = input.seedTrack
    ? detectDominantScript(`${input.seedTrack.title} ${input.seedTrack.artist}`)
    : null;
  const seedAllowsLong = (input.seedTrack?.durationSec ?? 0) > 480;

  const entries = new Map<string, CandidateEntry>();
  const artistGraphSources = new Map<string, Set<string>>();
  let order = 0;

  const ingest = (
    list: Track[],
    sourceKey: string,
    weightForPos: (pos: number) => number,
    isPlaylist = false,
  ) => {
    const seenInSource = new Set<string>();
    list.forEach((track, pos) => {
      if (!track?.sourceId) return;
      if (excluded.has(track.sourceId) || excluded.has(track.id)) return;
      if (seenInSource.has(track.sourceId)) return;
      seenInSource.add(track.sourceId);

      const artistKey = primaryArtistKey(track.artist);
      const titleKey = normalizedTitleKey(track.title);
      const dedupKey = titleKey ? `${titleKey}::${artistKey}` : "";
      if (dedupKey && excludedTitleKeys.has(dedupKey)) return;

      if (!isPlaylist && artistKey) {
        let srcs = artistGraphSources.get(artistKey);
        if (!srcs) {
          srcs = new Set<string>();
          artistGraphSources.set(artistKey, srcs);
        }
        srcs.add(sourceKey);
      }

      const weight = weightForPos(pos);
      const existing = entries.get(track.sourceId);
      if (existing) {
        if (isPlaylist) {
          existing.playlistHits += 1;
          existing.playlistScore += weight;
        } else {
          existing.graphSources.add(sourceKey);
          existing.graphScore += weight;
        }
        if (!existing.track.album && track.album) existing.track = track;
      } else {
        entries.set(track.sourceId, {
          track,
          artistKey,
          titleKey,
          graphSources: isPlaylist ? new Set() : new Set([sourceKey]),
          playlistHits: isPlaylist ? 1 : 0,
          graphScore: isPlaylist ? 0 : weight,
          playlistScore: isPlaylist ? weight : 0,
          order: order++,
        });
      }
    });
  };

  ingest(input.relatedSongs, "related", (pos) => 4.8 / (1 + pos * 0.08));
  input.playlistPools.forEach((pool, idx) => {
    ingest(pool, `pl-${idx}`, (pos) => 2.6 / (1 + pos * 0.04), true);
  });
  // Cap primary upNext to top 16 and decay quickly past slot 6 to reject YouTube's drifted tail
  ingest(input.upNextPrimary.slice(0, 16), "upnext-0", (pos) => 4.0 / (1 + pos * 0.28));
  input.anchorRadios.forEach((pool, idx) => {
    ingest(pool.slice(0, 14), `anchor-${idx}`, (pos) => 3.5 / (1 + pos * 0.22));
  });

  const scored = Array.from(entries.values())
    .map((entry) => {
      const isSimilarArtist =
        (entry.track.artistId ? similarArtistIds.has(entry.track.artistId) : false) ||
        (entry.artistKey ? similarArtistKeys.has(entry.artistKey) : false);
      const isAnchorArtist = Boolean(entry.artistKey && anchorArtistKeys.has(entry.artistKey));

      // Playlist co-occurrence acts as a strong corroborator for graph-backed tracks,
      // while uncorroborated tracks from a user's mixed personal playlist cannot hijack top slots
      const hasGraphBacking = entry.graphSources.size > 0 || isSimilarArtist || isAnchorArtist;
      let score = entry.graphScore;

      if (entry.graphSources.size >= 2) {
        score += (entry.graphSources.size - 1) * 6.5;
      }

      if (entry.playlistHits > 0) {
        if (hasGraphBacking) {
          score += Math.min(3, entry.playlistHits) * 4.5 + Math.min(4, entry.playlistScore);
        } else if (entry.playlistHits >= 3) {
          score += 5.5;
        } else {
          score += Math.min(1.8, entry.playlistHits * 0.9);
        }
      }

      const artistOverlap = entry.artistKey ? (artistGraphSources.get(entry.artistKey)?.size ?? 0) : 0;
      score += Math.min(4, artistOverlap) * 1.4;

      if (isSimilarArtist) {
        score += 3.2;
      } else if (isAnchorArtist) {
        score += 1.4;
      }

      if (entry.artistKey && skippedArtists.has(entry.artistKey)) {
        score -= 14;
      }

      // Suppress duplicate covers or re-uploads of the exact seed song title
      if (seedTitleKey && entry.titleKey && entry.titleKey === seedTitleKey) {
        score -= 16;
      }

      if (!seedIsHoliday && HOLIDAY_RE.test(entry.track.title)) {
        score -= 15;
      }

      const candVariants = detectTrackVariantTags(entry.track.title);
      for (const tag of candVariants) {
        if (seedVariants.has(tag)) {
          score += 2.0;
        } else if (tag === "acoustic") {
          score -= 3.5;
        } else {
          score -= 18;
        }
      }

      if (seedScript) {
        const candScript = detectDominantScript(`${entry.track.title} ${entry.track.artist}`);
        if (candScript && candScript !== seedScript) {
          score -= 5.5;
        }
      }

      const dur = entry.track.durationSec;
      if (dur > 0) {
        if (dur < 75) score -= 9;
        else if (!seedAllowsLong && dur > 540) score -= 12;
      }

      return { ...entry, score };
    })
    .sort((a, b) => b.score - a.score || a.order - b.order);

  // Interleave artists cleanly so the queue never floods or plays the same artist back-to-back
  const out: Track[] = [];
  const chosenIds = new Set<string>();
  const chosenTitleArtist = new Set<string>();
  const artistCounts = new Map<string, number>();
  let lastArtist = seedArtistKey;

  const pickPass = (maxPerArtist: number, allowConsecutive: boolean, minScore: number) => {
    let progressed = true;
    while (out.length < limit && progressed) {
      progressed = false;
      for (const item of scored) {
        if (out.length >= limit) break;
        if (item.score < minScore) break;
        if (chosenIds.has(item.track.sourceId)) continue;

        const dedupKey = `${item.titleKey}::${item.artistKey}`;
        if (item.titleKey && chosenTitleArtist.has(dedupKey)) continue;

        if (item.artistKey) {
          if (!allowConsecutive && item.artistKey === lastArtist) continue;
          const used = artistCounts.get(item.artistKey) ?? 0;
          if (used >= maxPerArtist) continue;
          // Keep the seed artist out of the first 2 slots so radio feels varied immediately
          if (out.length < 2 && item.artistKey === seedArtistKey && !allowConsecutive) continue;
        }

        chosenIds.add(item.track.sourceId);
        if (item.titleKey) chosenTitleArtist.add(dedupKey);
        if (item.artistKey) {
          artistCounts.set(item.artistKey, (artistCounts.get(item.artistKey) ?? 0) + 1);
          lastArtist = item.artistKey;
        }
        out.push(item.track);
        progressed = true;
        break;
      }
    }
  };

  pickPass(2, false, -2);
  if (out.length < limit) pickPass(3, false, -6);
  // Only fall back to penalized tracks if zero clean candidates exist at all
  if (out.length === 0) pickPass(limit, true, -20);

  return out;
}
