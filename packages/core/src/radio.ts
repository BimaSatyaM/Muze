import {
  extractBaseSongTitle,
  normalizeMatchText,
  primaryArtistKey,
  type Playlist,
  type Track,
} from "./types.ts";

export interface SmartRadioTrackMeta {
  title: string;
  artist: string;
  durationSec?: number;
}

export interface RadioTasteCluster {
  name: string;
  artistKeys: string[];
  trackIds: string[];
  sampleTracks?: Track[];
}

export interface RadioTasteProfile {
  artistWeights: Record<string, number>;
  favoriteTrackIds?: string[];
  playlistClusters?: RadioTasteCluster[];
}

export interface RadioPlaylistPool {
  id?: string;
  title?: string;
  subtitle?: string;
  tracks: Track[];
}

export interface SmartRadioOptions {
  seedTrack?: SmartRadioTrackMeta;
  anchorIds?: string[];
  anchorArtists?: string[];
  excludeIds?: string[];
  excludeTitleKeys?: string[];
  skippedArtists?: string[];
  tasteProfile?: RadioTasteProfile;
  limit?: number;
}

export interface SmartRadioRankingInput {
  seedId: string;
  seedTrack?: SmartRadioTrackMeta;
  relatedSongs: Track[];
  playlistPools: Array<Track[] | RadioPlaylistPool>;
  upNextPrimary: Track[];
  anchorRadios: Track[][];
  similarArtists: Array<{ name: string; id?: string }>;
  similarArtistTracks?: Track[];
  externalRadioTracks?: Track[];
  tasteBridgeTracks?: Track[];
  tasteDiscoveryTracks?: Track[];
  anchorArtists?: string[];
  excludeIds?: Iterable<string>;
  excludeTitleKeys?: Iterable<string>;
  skippedArtists?: Iterable<string>;
  tasteProfile?: RadioTasteProfile;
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

const KNOCKOFF_ARTIST_RE =
  /\b(tribute|karaoke|cover\s+band|audiogroove|hit\s+crew|vitamin\s+string|piano\s+tribute|kids\s*bop|kidz\s*bop|lullaby|sing2piano|backing\s+track|made\s+famous\s+by|originally\s+performed\s+by)\b/i;

const JUNK_PLAYLIST_RE =
  /\b(top\s*\d+|billboard|hits?\s*\d{2,4}|\d{4}s?\s*hits?|greatest\s*hits?|throwback\s*\d{2,4}|best\s*songs?\s*of|mega\s*mix|all\s*time\s*hits?|party\s*hits?|workout|gym\b|motivaci[oó]n|ingl[eé]s+|inglis+h+|english\s+songs?|canciones\s*en\s*ingl[eé]s|m[uú]sica\s*en\s*ingl[eé]s|momentos|variadas?|misc\b|random\s*songs?|my\s*playlist|official\s+video|official\s+music\s+video|covers?\s+of|original\s+x\s+cover|memes?\b)\b|^mix\s*[-\u2013:]|\band\s+(more|others?)\b/i;

const MOOD_PLAYLIST_RE =
  /\b(sad|heartbreak|breakup|break\s*up|melanchol|nostalg|midnight|mid\s*night|late\s*night|3\s*am|2\s*am|lonely|chill|indie|alt\b|alternative|acoustic|dreamy|bittersweet|vibe|vibes|mood|rainy|night\s*drive|driving|emotional|feels|cry|crying|soft|mellow|folk|bedroom|aesthetic|slow|ballad|comfort|yearning|overthinking|healing|shoegaze|post-punk|synthpop|ambient|lo-?fi|tranquil|depre|triste|viaje|galau|senja|santai|malam)\b/i;

const GENERIC_SHORT_TITLE_RE = /^(mix|music|songs?|playlist|favorites?|liked|six|one|two|three|vibes?)$/i;

export function detectTrackVariantTags(title: string): Set<string> {
  const tags = new Set<string>();
  for (const [name, re] of HARD_VARIANT_RULES) {
    if (re.test(title)) tags.add(name);
  }
  if (ACOUSTIC_RE.test(title)) tags.add("acoustic");
  return tags;
}

export function isKnockoffArtist(artist: string): boolean {
  return KNOCKOFF_ARTIST_RE.test(artist);
}

export function scorePlaylistTitle(title: string, subtitle?: string): number {
  const cleanTitle = title.trim();
  if (!cleanTitle) return 0.4;
  const combined = `${cleanTitle} ${subtitle ?? ""}`.trim();
  if (JUNK_PLAYLIST_RE.test(cleanTitle)) return 0;
  if (/\b(top\s*100|billboard)\b/i.test(combined)) return 0;
  if (MOOD_PLAYLIST_RE.test(cleanTitle)) return 1.45;
  if (cleanTitle.length <= 4 || GENERIC_SHORT_TITLE_RE.test(cleanTitle)) return 0.35;
  // Emoji-stuffed grab-bags without mood keywords are usually personal mixed dumps
  if (/[\u{1F300}-\u{1FAFF}]/u.test(cleanTitle) && cleanTitle.split(/\s+/).length <= 2) return 0.35;
  return 0.9;
}

export function buildRadioTasteProfile(input: {
  likedTracks?: readonly Track[];
  playlists?: readonly Playlist[];
  recentlyPlayed?: readonly Track[];
  trackPlayCounts?: Readonly<Record<string, number>>;
  artistPlayCounts?: Readonly<Record<string, number>>;
}): RadioTasteProfile | undefined {
  const rawArtistScores = new Map<string, number>();
  const addArtistScore = (artist: string | undefined, weight: number) => {
    const key = artist ? primaryArtistKey(artist) : "";
    if (!key || weight <= 0) return;
    rawArtistScores.set(key, (rawArtistScores.get(key) ?? 0) + weight);
  };

  const favoriteIds = new Set<string>();
  const liked = input.likedTracks ?? [];
  liked.slice(0, 120).forEach((track, idx) => {
    if (track.sourceId) favoriteIds.add(track.sourceId);
    addArtistScore(track.artist, 3.0 * Math.max(0.55, 1 - idx * 0.005));
  });

  const playlists = input.playlists ?? [];
  const playlistClusters: RadioTasteCluster[] = [];
  for (const pl of playlists.slice(0, 16)) {
    if (!pl.tracks || pl.tracks.length === 0) continue;
    const perArtistInPl = new Map<string, number>();
    const clusterArtistKeys: string[] = [];
    const seenClusterArtists = new Set<string>();
    const clusterTrackIds: string[] = [];
    const seenClusterTracks = new Set<string>();

    for (const track of pl.tracks) {
      if (track.sourceId) {
        if (favoriteIds.size < 120) favoriteIds.add(track.sourceId);
        if (!seenClusterTracks.has(track.sourceId) && clusterTrackIds.length < 40) {
          seenClusterTracks.add(track.sourceId);
          clusterTrackIds.push(track.sourceId);
        }
      }
      const key = primaryArtistKey(track.artist);
      if (!key) continue;
      if (!seenClusterArtists.has(key) && clusterArtistKeys.length < 40) {
        seenClusterArtists.add(key);
        clusterArtistKeys.push(key);
      }
      // Cap single-playlist artist accumulation so a full album dump does not drown other playlists
      const prevCount = perArtistInPl.get(key) ?? 0;
      if (prevCount < 4) {
        perArtistInPl.set(key, prevCount + 1);
        addArtistScore(track.artist, 1.5);
      }
    }

    if (pl.tracks.length >= 3 && playlistClusters.length < 12) {
      // Sample up to 10 artist-diverse tracks spread across the playlist for dual-source bridge injection
      const sampleTracks: Track[] = [];
      const seenSampleArtists = new Set<string>();
      const step = Math.max(1, Math.floor(pl.tracks.length / 12));
      for (let i = 0; i < pl.tracks.length && sampleTracks.length < 10; i += step) {
        const t = pl.tracks[i];
        if (!t?.sourceId) continue;
        const ak = primaryArtistKey(t.artist);
        if (ak && seenSampleArtists.has(ak)) continue;
        if (ak) seenSampleArtists.add(ak);
        sampleTracks.push(t);
      }
      if (sampleTracks.length < 6) {
        for (const t of pl.tracks) {
          if (sampleTracks.length >= 10) break;
          if (!t?.sourceId || sampleTracks.some((x) => x.sourceId === t.sourceId)) continue;
          const ak = primaryArtistKey(t.artist);
          if (ak && seenSampleArtists.has(ak)) continue;
          if (ak) seenSampleArtists.add(ak);
          sampleTracks.push(t);
        }
      }
      playlistClusters.push({
        name: pl.name.slice(0, 60),
        artistKeys: clusterArtistKeys,
        trackIds: clusterTrackIds,
        ...(sampleTracks.length > 0 ? { sampleTracks } : {}),
      });
    }
  }

  for (const [artistKey, count] of Object.entries(input.artistPlayCounts ?? {})) {
    if (!artistKey || !Number.isFinite(count) || count <= 0) continue;
    const normalized = primaryArtistKey(artistKey);
    if (!normalized) continue;
    rawArtistScores.set(
      normalized,
      (rawArtistScores.get(normalized) ?? 0) + Math.min(6, Math.log2(1 + count) * 2.1),
    );
  }

  const recent = input.recentlyPlayed ?? [];
  recent.slice(0, 30).forEach((track, idx) => {
    addArtistScore(track.artist, 1.15 * Math.max(0.35, 1 - idx * 0.025));
  });

  for (const [trackId, count] of Object.entries(input.trackPlayCounts ?? {})) {
    if (trackId && Number.isFinite(count) && count >= 2 && favoriteIds.size < 120) {
      favoriteIds.add(trackId);
    }
  }

  if (rawArtistScores.size === 0 && favoriteIds.size === 0 && playlistClusters.length === 0) {
    return undefined;
  }

  const sortedArtists = Array.from(rawArtistScores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 60);
  const maxScore = sortedArtists[0]?.[1] ?? 1;
  const artistWeights: Record<string, number> = {};
  for (const [key, score] of sortedArtists) {
    const normalized = Math.max(0.15, Math.min(1, score / Math.max(1, maxScore)));
    artistWeights[key] = Math.round(normalized * 100) / 100;
  }

  return {
    artistWeights,
    ...(favoriteIds.size > 0 ? { favoriteTrackIds: Array.from(favoriteIds).slice(0, 120) } : {}),
    ...(playlistClusters.length > 0 ? { playlistClusters } : {}),
  };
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
  dedupKey: string;
  relatedScore: number;
  upNextScore: number;
  similarHarvestScore: number;
  externalScore: number;
  tasteBridgeScore: number;
  tasteDiscoveryScore: number;
  anchorSources: Set<string>;
  anchorScore: number;
  playlistHits: number;
  playlistScore: number;
  order: number;
}

export interface ResonantTasteBridges {
  bridgeTracks: Track[];
  discoverySeed?: Track;
}

export function findResonantTasteBridges(input: {
  seedId: string;
  seedTrack?: SmartRadioTrackMeta;
  tasteProfile?: RadioTasteProfile;
  cleanNeighborhoodArtists: ReadonlySet<string>;
  ytRelatedArtistKeys?: ReadonlySet<string>;
  excludeIds?: Iterable<string>;
  skippedArtists?: Iterable<string>;
}): ResonantTasteBridges {
  const clusters = input.tasteProfile?.playlistClusters ?? [];
  if (clusters.length === 0) return { bridgeTracks: [] };

  const excluded = new Set<string>([input.seedId]);
  for (const id of input.excludeIds ?? []) {
    if (!id) continue;
    excluded.add(id.startsWith("ytmusic:") ? id.slice("ytmusic:".length) : id);
  }
  const skipped = new Set<string>();
  for (const raw of input.skippedArtists ?? []) {
    const key = primaryArtistKey(raw);
    if (key) skipped.add(key);
  }

  const seedArtistKey = input.seedTrack?.artist ? primaryArtistKey(input.seedTrack.artist) : "";
  const seedScript = input.seedTrack
    ? detectDominantScript(`${input.seedTrack.title} ${input.seedTrack.artist}`)
    : null;

  const resonant = clusters
    .map((cluster) => {
      const directSeed =
        cluster.trackIds.includes(input.seedId) ||
        Boolean(seedArtistKey && cluster.artistKeys.includes(seedArtistKey));
      let overlap = 0;
      for (const ak of cluster.artistKeys) {
        if (input.cleanNeighborhoodArtists.has(ak)) overlap += 1;
      }
      const strength = (directSeed ? 3 : 0) + overlap * 1.5;
      return { cluster, strength, qualifies: directSeed || overlap >= 1 };
    })
    .filter((entry) => entry.qualifies && (entry.cluster.sampleTracks?.length ?? 0) > 0)
    .sort((a, b) => b.strength - a.strength)
    .slice(0, 3);

  if (resonant.length === 0) return { bridgeTracks: [] };

  const bridgeTracks: Track[] = [];
  const seenIds = new Set<string>();
  const seenArtists = new Set<string>();

  for (const { cluster } of resonant) {
    for (const track of cluster.sampleTracks ?? []) {
      if (!track?.sourceId || excluded.has(track.sourceId) || seenIds.has(track.sourceId)) continue;
      const ak = primaryArtistKey(track.artist);
      if (ak && (skipped.has(ak) || seenArtists.has(ak))) continue;
      if (ak && ak === seedArtistKey) continue;
      if (seedScript) {
        const trackScript = detectDominantScript(`${track.title} ${track.artist}`);
        if (trackScript && trackScript !== seedScript) continue;
      }
      seenIds.add(track.sourceId);
      if (ak) seenArtists.add(ak);
      bridgeTracks.push(track);
      if (bridgeTracks.length >= 4) break;
    }
    if (bridgeTracks.length >= 4) break;
  }

  // Prefer a discovery seed whose artist is NOT already in YouTube's single-seed shelf
  // so 1-hop getRelated actually introduces fresh tracks from the seed x taste intersection
  const ytSet = input.ytRelatedArtistKeys;
  const discoverySeed =
    bridgeTracks.find((t) => {
      const ak = primaryArtistKey(t.artist);
      return Boolean(ak && ytSet && !ytSet.has(ak));
    }) ?? bridgeTracks[0];

  return {
    bridgeTracks,
    ...(discoverySeed ? { discoverySeed } : {}),
  };
}

export function trackDedupKey(title: string, artist: string): string {
  const t = normalizedTitleKey(title);
  const a = primaryArtistKey(artist);
  return t ? `${t}::${a}` : "";
}

function normalizePlaylistPool(pool: Track[] | RadioPlaylistPool): RadioPlaylistPool {
  if (Array.isArray(pool)) {
    return { tracks: pool };
  }
  return pool;
}

function mergeTrackMetadata(existing: Track, incoming: Track): Track {
  const needsDuration = existing.durationSec <= 0 && incoming.durationSec > 0;
  const needsAlbum = !existing.album && Boolean(incoming.album);
  const needsArtistId = !existing.artistId && Boolean(incoming.artistId);
  const needsThumb = !existing.thumbnailUrl && Boolean(incoming.thumbnailUrl);
  if (!needsDuration && !needsAlbum && !needsArtistId && !needsThumb) return existing;
  return {
    ...existing,
    ...(needsDuration ? { durationSec: incoming.durationSec } : {}),
    ...(needsAlbum ? { album: incoming.album, albumId: incoming.albumId ?? existing.albumId } : {}),
    ...(needsArtistId ? { artistId: incoming.artistId } : {}),
    ...(needsThumb ? { thumbnailUrl: incoming.thumbnailUrl } : {}),
  };
}

export function rankSmartRadioCandidates(input: SmartRadioRankingInput): Track[] {
  const limit = Math.max(1, Math.min(40, input.limit ?? 10));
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
  const seedDedupKey = seedTitleKey && seedArtistKey ? `${seedTitleKey}::${seedArtistKey}` : "";
  const seedVariants = input.seedTrack?.title
    ? detectTrackVariantTags(input.seedTrack.title)
    : new Set<string>();
  const seedAllowsKnockoff = seedVariants.has("cover") || seedVariants.has("karaoke");
  const seedIsHoliday = input.seedTrack?.title ? HOLIDAY_RE.test(input.seedTrack.title) : false;
  const seedScript = input.seedTrack
    ? detectDominantScript(`${input.seedTrack.title} ${input.seedTrack.artist}`)
    : null;
  const seedAllowsLong = (input.seedTrack?.durationSec ?? 0) > 480;

  const entries = new Map<string, CandidateEntry>();
  const neighborhoodArtists = new Set<string>();
  if (seedArtistKey) neighborhoodArtists.add(seedArtistKey);
  for (const key of similarArtistKeys) {
    neighborhoodArtists.add(key);
  }

  let order = 0;

  const upsertEntry = (
    track: Track,
    apply: (entry: CandidateEntry) => void,
    addToNeighborhood: boolean,
    seenInSource: Set<string>,
  ) => {
    if (!track?.sourceId) return;
    if (excluded.has(track.sourceId) || excluded.has(track.id)) return;

    const artistKey = primaryArtistKey(track.artist);
    const titleKey = normalizedTitleKey(track.title);
    const dedupKey = titleKey ? `${titleKey}::${artistKey}` : track.sourceId;
    if (dedupKey && excludedTitleKeys.has(dedupKey)) return;
    if (seenInSource.has(dedupKey)) return;
    seenInSource.add(dedupKey);

    if (addToNeighborhood && artistKey) {
      neighborhoodArtists.add(artistKey);
    }

    const existing = entries.get(dedupKey);
    if (existing) {
      existing.track = mergeTrackMetadata(existing.track, track);
      apply(existing);
    } else {
      const created: CandidateEntry = {
        track,
        artistKey,
        titleKey,
        dedupKey,
        relatedScore: 0,
        upNextScore: 0,
        similarHarvestScore: 0,
        externalScore: 0,
        tasteBridgeScore: 0,
        tasteDiscoveryScore: 0,
        anchorSources: new Set<string>(),
        anchorScore: 0,
        playlistHits: 0,
        playlistScore: 0,
        order: order++,
      };
      apply(created);
      entries.set(dedupKey, created);
    }
  };

  const relatedSeen = new Set<string>();
  input.relatedSongs.forEach((track, pos) => {
    const w = 4.4 / (1 + pos * 0.09);
    upsertEntry(
      track,
      (e) => {
        e.relatedScore = Math.max(e.relatedScore, w);
      },
      true,
      relatedSeen,
    );
  });

  // Cap primary upNext to top 10 with steeper decay to block YouTube's drifted tail
  const upNextSeen = new Set<string>();
  input.upNextPrimary.slice(0, 10).forEach((track, pos) => {
    const w = 3.2 / (1 + pos * 0.34);
    upsertEntry(
      track,
      (e) => {
        e.upNextScore = Math.max(e.upNextScore, w);
      },
      pos < 8,
      upNextSeen,
    );
  });

  const similarSeen = new Set<string>();
  (input.similarArtistTracks ?? []).forEach((track, pos) => {
    const w = 4.2 / (1 + pos * 0.06);
    upsertEntry(
      track,
      (e) => {
        e.similarHarvestScore = Math.max(e.similarHarvestScore, w);
      },
      true,
      similarSeen,
    );
  });

  // Stream 2: Independent non-YouTube radio graph (Deezer) breaks YouTube's 1B-view video bias
  const externalSeen = new Set<string>();
  (input.externalRadioTracks ?? []).forEach((track, pos) => {
    const w = 6.4 / (1 + pos * 0.08);
    upsertEntry(
      track,
      (e) => {
        e.externalScore = Math.max(e.externalScore, w);
      },
      true,
      externalSeen,
    );
  });

  // Stream 3a: Resonant local playlist bridge tracks (gated & capped under 35% familiarity)
  const bridgeSeen = new Set<string>();
  (input.tasteBridgeTracks ?? []).forEach((track, pos) => {
    const w = 6.2 / (1 + pos * 0.08);
    upsertEntry(
      track,
      (e) => {
        e.tasteBridgeScore = Math.max(e.tasteBridgeScore, w);
      },
      false,
      bridgeSeen,
    );
  });

  // Stream 3b: Fresh 1-hop discovery from a resonant bridge track (outside user's library)
  const discoverySeen = new Set<string>();
  (input.tasteDiscoveryTracks ?? []).slice(0, 12).forEach((track, pos) => {
    const w = 5.6 / (1 + pos * 0.1);
    upsertEntry(
      track,
      (e) => {
        e.tasteDiscoveryScore = Math.max(e.tasteDiscoveryScore, w);
      },
      false,
      discoverySeen,
    );
  });

  input.anchorRadios.forEach((pool, idx) => {
    const sourceKey = `anchor-${idx}`;
    const anchorSeen = new Set<string>();
    pool.slice(0, 12).forEach((track, pos) => {
      const w = 3.2 / (1 + pos * 0.24);
      upsertEntry(
        track,
        (e) => {
          e.anchorSources.add(sourceKey);
          e.anchorScore += w;
        },
        pos < 6,
        anchorSeen,
      );
    });
  });

  input.playlistPools.forEach((rawPool) => {
    const pool = normalizePlaylistPool(rawPool);
    if (!pool.tracks || pool.tracks.length === 0) return;

    const titleFactor = pool.title ? scorePlaylistTitle(pool.title, pool.subtitle) : 1.0;
    if (titleFactor <= 0) return;

    const totalLen = pool.tracks.length;
    const sizeFactor =
      totalLen > 140 ? 0.35 : Math.min(1.15, 4.8 / Math.log2(Math.max(12, totalLen)));

    let seedIdx = -1;
    for (let i = 0; i < totalLen; i++) {
      const t = pool.tracks[i];
      if (!t) continue;
      if (t.sourceId === input.seedId) {
        seedIdx = i;
        break;
      }
      if (seedDedupKey && trackDedupKey(t.title, t.artist) === seedDedupKey) {
        seedIdx = i;
        break;
      }
    }

    const plSeen = new Set<string>();
    pool.tracks.slice(0, 60).forEach((track, pos) => {
      const proximity =
        seedIdx >= 0
          ? 1.35 / (1 + Math.abs(pos - seedIdx) * 0.14)
          : 0.72 / (1 + pos * 0.05);
      const w = 2.6 * titleFactor * sizeFactor * proximity;
      upsertEntry(
        track,
        (e) => {
          e.playlistHits += 1;
          e.playlistScore += w;
        },
        titleFactor >= 1.0 && (seedIdx < 0 || Math.abs(pos - seedIdx) <= 10),
        plSeen,
      );
    });
  });

  // Neighborhood-gated personal taste fusion: only activate library artists and playlists
  // that genuinely overlap with the current seed's vibe neighborhood
  const taste = input.tasteProfile;
  const tasteArtistWeights = new Map<string, number>();
  const favoriteTrackIds = new Set<string>(taste?.favoriteTrackIds ?? []);
  const resonantClusterArtists = new Map<string, number>();

  if (taste) {
    for (const [rawKey, rawWeight] of Object.entries(taste.artistWeights ?? {})) {
      const key = primaryArtistKey(rawKey);
      if (key && Number.isFinite(rawWeight) && rawWeight > 0) {
        tasteArtistWeights.set(key, Math.min(1, rawWeight));
      }
    }

    for (const cluster of taste.playlistClusters ?? []) {
      const containsSeed = cluster.trackIds.includes(input.seedId);
      let overlap = 0;
      for (const artistKey of cluster.artistKeys) {
        if (neighborhoodArtists.has(artistKey)) overlap += 1;
      }
      if (containsSeed || overlap >= 2) {
        const strength = containsSeed ? 1.0 : Math.min(1.0, 0.45 + overlap * 0.18);
        for (const artistKey of cluster.artistKeys) {
          const prev = resonantClusterArtists.get(artistKey) ?? 0;
          if (strength > prev) resonantClusterArtists.set(artistKey, strength);
        }
      }
    }
  }

  const scored = Array.from(entries.values())
    .map((entry) => {
      const isSimilarArtist =
        (entry.track.artistId ? similarArtistIds.has(entry.track.artistId) : false) ||
        (entry.artistKey ? similarArtistKeys.has(entry.artistKey) : false);
      const isAnchorArtist = Boolean(entry.artistKey && anchorArtistKeys.has(entry.artistKey));

      // Combine related + upNext sublinearly since both originate from YouTube's co-watch graph
      const directCoWatch =
        Math.max(entry.relatedScore, entry.upNextScore) +
        0.35 * Math.min(entry.relatedScore, entry.upNextScore);

      const similarPart =
        Math.max(entry.similarHarvestScore * 1.3, isSimilarArtist ? 5.2 : 0) +
        (entry.similarHarvestScore > 0 && isSimilarArtist ? 1.8 : 0);
      const anchorPart =
        entry.anchorScore > 0
          ? Math.min(5.0, entry.anchorScore) + (entry.anchorSources.size > 1 ? 1.8 : 0)
          : 0;

      const backing =
        directCoWatch +
        similarPart +
        entry.externalScore +
        entry.tasteDiscoveryScore +
        entry.tasteBridgeScore +
        anchorPart +
        (isAnchorArtist ? 1.4 : 0);
      let score = backing;

      // Smooth geometric-mean playlist fusion eliminates the discontinuous score cliff
      if (entry.playlistScore > 0) {
        if (backing > 0) {
          score += Math.min(
            7.5,
            Math.sqrt(backing * entry.playlistScore) * 2.1 +
              Math.min(2, Math.max(0, entry.playlistHits - 1)) * 1.1,
          );
        } else {
          score += Math.min(3.2, entry.playlistScore * 0.65);
        }
      }

      // Apply neighborhood-gated personal taste affinity (zero bleed for unrelated genres)
      let tasteBoost = 0;
      let isFamiliar = entry.tasteBridgeScore > 0;
      if (taste && entry.artistKey) {
        const artistWeight = tasteArtistWeights.get(entry.artistKey) ?? 0;
        const clusterStrength = resonantClusterArtists.get(entry.artistKey) ?? 0;
        const passesVibeGate =
          neighborhoodArtists.has(entry.artistKey) ||
          clusterStrength > 0 ||
          entry.tasteBridgeScore > 0 ||
          entry.tasteDiscoveryScore > 0;
        if (passesVibeGate) {
          if (artistWeight > 0) {
            tasteBoost += artistWeight * (entry.tasteBridgeScore > 0 ? 1.6 : 3.4);
          }
          if (clusterStrength > 0) {
            tasteBoost += clusterStrength * 1.8;
          }
          if (favoriteTrackIds.has(entry.track.sourceId)) {
            tasteBoost += entry.tasteBridgeScore > 0 ? 0.5 : 1.0;
            isFamiliar = true;
          } else if (artistWeight >= 0.45) {
            isFamiliar = true;
          }
        }
      }
      score += tasteBoost;

      // Mild anti-hub damper for generic co-watch mega-hits lacking artist, external, mood, or taste support
      const isGenericCoWatchOnly =
        directCoWatch > 0 &&
        !isSimilarArtist &&
        entry.similarHarvestScore === 0 &&
        entry.externalScore === 0 &&
        entry.tasteBridgeScore === 0 &&
        entry.tasteDiscoveryScore === 0 &&
        entry.playlistScore < 0.8 &&
        anchorPart === 0 &&
        tasteBoost === 0;
      if (isGenericCoWatchOnly) {
        score -= 2.0;
      }

      if (entry.artistKey && skippedArtists.has(entry.artistKey)) {
        score -= 14;
      }

      if (!seedAllowsKnockoff && isKnockoffArtist(entry.track.artist)) {
        score -= 20;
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

      return { ...entry, score, isFamiliar };
    })
    .sort((a, b) => b.score - a.score || a.order - b.order);

  // Interleave artists cleanly and cap familiar library picks at 35% so discovery stays fresh
  const out: Track[] = [];
  const chosenIds = new Set<string>();
  const chosenTitleArtist = new Set<string>();
  const artistCounts = new Map<string, number>();
  const familiarCap = taste ? Math.max(2, Math.floor(limit * 0.35)) : limit;
  let familiarCount = 0;
  let lastArtist = seedArtistKey;

  const pickPass = (
    maxPerArtist: number,
    allowConsecutive: boolean,
    minScore: number,
    enforceFamiliarCap: boolean,
  ) => {
    let progressed = true;
    while (out.length < limit && progressed) {
      progressed = false;
      for (const item of scored) {
        if (out.length >= limit) break;
        if (item.score < minScore) break;
        if (chosenIds.has(item.track.sourceId)) continue;
        if (enforceFamiliarCap && item.isFamiliar && familiarCount >= familiarCap) continue;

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
        if (item.isFamiliar) familiarCount += 1;
        out.push(item.track);
        progressed = true;
        break;
      }
    }
  };

  // Prefer 1 track per artist first on compact batches so every Up Next slot feels fresh like Spotify
  const firstPassPerArtist = limit <= 12 ? 1 : 2;
  pickPass(firstPassPerArtist, false, -2, true);
  if (out.length < limit && firstPassPerArtist < 2) pickPass(2, false, -2, true);
  if (out.length < limit) pickPass(2, false, -2, false);
  if (out.length < limit) pickPass(3, false, -6, false);
  // Only fall back to penalized tracks if zero clean candidates exist at all
  if (out.length === 0) pickPass(limit, true, -20, false);

  return out;
}
