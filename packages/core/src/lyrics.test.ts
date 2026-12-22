import test from "node:test";
import assert from "node:assert/strict";
import { findActiveLineIndex, findActiveWordIndex, parseLrc, parseSpicyLyrics, parseTtml } from "./lyrics.ts";
import {
  formatTime,
  interleaveRecommendations,
  normalizeAudioQuality,
  normalizeSeasonalTheme,
  parseProfileSubtitle,
  parseYouTubeTrackCredits,
  pickOfficialMusicVideo,
  rankTasteRecommendations,
  requiresYtMusicAccount,
  resolveActiveSeason,
  selectAudioFormatByQuality,
  selectTasteSeeds,
  upgradeThumbnailUrl,
  type Track,
} from "./types.ts";

test("parseLrc parses centiseconds and repeated timestamps", () => {
  const input = "[00:12.50]First line\n[00:05.00][01:02.100]Chorus";
  const lines = parseLrc(input);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], { startMs: 5000, text: "Chorus" });
  assert.deepEqual(lines[1], { startMs: 12500, text: "First line" });
  assert.deepEqual(lines[2], { startMs: 62100, text: "Chorus" });
});

test("parseLrc extracts Enhanced LRC inline word timestamps and syllable spacing", () => {
  const input = "[00:01.00]<00:01.00>ev<00:01.35>ery <00:01.80>light\n[00:02.50]Second line";
  const lines = parseLrc(input);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, "every light");
  assert.equal(lines[0].endMs, 2500);
  assert.equal(lines[0].words?.length, 3);
  assert.deepEqual(lines[0].words?.[0], {
    startMs: 1000,
    endMs: 1350,
    text: "ev",
    noSpaceAfter: true,
  });
  assert.deepEqual(lines[0].words?.[1], {
    startMs: 1350,
    endMs: 1800,
    text: "ery",
  });
  assert.deepEqual(lines[0].words?.[2], {
    startMs: 1800,
    endMs: 2500,
    text: "light",
  });
  assert.equal(lines[1].words, undefined);
});

test("parseTtml extracts word-synced lines", () => {
  const xml = `
    <tt><body><div>
      <p begin="00:01.200" end="00:03.400">
        <span begin="00:01.200" end="00:02.000">Every</span>
        <span begin="00:02.100" end="00:03.400">light &amp; sound</span>
      </p>
      <p>
        <span begin='1200ms' end='2.0s'>Hello </span><span begin='00:02.000' end='00:02.600'>world</span>
      </p>
    </div></body></tt>
  `;
  const lines = parseTtml(xml);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].startMs, 1200);
  assert.equal(lines[0].text, "Every light & sound");
  assert.equal(lines[0].words?.length, 2);
  assert.equal(lines[0].words?.[1].text, "light & sound");
  assert.equal(lines[1].startMs, 1200);
  assert.equal(lines[1].endMs, 2600);
  assert.equal(lines[1].text, "Hello world");
  assert.equal(lines[1].words?.[0].noSpaceAfter, undefined);
});

test("parseTtml preserves adjacent syllable spacing and nested spans", () => {
  const xml = `
    <tt><body><div>
      <p begin="00:01.000" end="00:04.000">
        <span begin="00:01.000" end="00:01.400">ev</span><span begin="00:01.400" end="00:01.900">ery</span>
        <span begin="00:02.000" end="00:02.600">day</span>
        <span ttm:role="x-bg"><span begin="00:02.800" end="00:03.400">(ooh)</span></span>
      </p>
    </div></body></tt>
  `;
  const lines = parseTtml(xml);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, "every day (ooh)");
  assert.equal(lines[0].words?.length, 4);
  assert.equal(lines[0].words?.[0].text, "ev");
  assert.equal(lines[0].words?.[0].noSpaceAfter, true);
  assert.equal(lines[0].words?.[1].noSpaceAfter, undefined);
  assert.equal(lines[0].words?.[3].text, "(ooh)");
});

test("findActiveWordIndex resolves word boundary timestamps", () => {
  const words = [
    { startMs: 1000, endMs: 1400, text: "Every" },
    { startMs: 1400, endMs: 1900, text: "light" },
    { startMs: 2200, endMs: 2800, text: "sings" },
  ];
  assert.equal(findActiveWordIndex(words, 999), -1);
  assert.equal(findActiveWordIndex(words, 1000), 0);
  assert.equal(findActiveWordIndex(words, 1800), 1);
  assert.equal(findActiveWordIndex(words, 5000), 2);
});

test("findActiveLineIndex returns latest started line", () => {
  const lines = [
    { startMs: 1000, text: "a" },
    { startMs: 3000, text: "b" },
    { startMs: 7000, text: "c" },
  ];
  assert.equal(findActiveLineIndex(lines, 500), -1);
  assert.equal(findActiveLineIndex(lines, 1000), 0);
  assert.equal(findActiveLineIndex(lines, 6999), 1);
  assert.equal(findActiveLineIndex(lines, 9000), 2);
});

test("parseSpicyLyrics handles Syllable, Line, Static, and empty payloads", () => {
  const syllable = parseSpicyLyrics({
    Body: {
      Type: "Syllable",
      Content: [
        {
          Type: "Vocal",
          StartTime: 1.5,
          EndTime: 3.2,
          Lead: {
            Syllables: [
              { Text: "ev", StartTime: 1.5, EndTime: 1.8, IsPartOfWord: true },
              { Text: "ery", StartTime: 1.8, EndTime: 2.3, IsPartOfWord: false },
              { Text: "day", StartTime: 2.4, EndTime: 3.2, IsPartOfWord: false },
            ],
          },
        },
      ],
    },
  });
  assert.equal(syllable?.provider, "spicylyrics");
  assert.equal(syllable?.syncType, "word");
  assert.equal(syllable?.lines[0].text, "every day");
  assert.equal(syllable?.lines[0].startMs, 1500);
  assert.equal(syllable?.lines[0].words?.[0].noSpaceAfter, true);
  assert.equal(syllable?.lines[0].words?.[1].noSpaceAfter, undefined);

  const line = parseSpicyLyrics({
    Body: {
      Type: "Line",
      Content: [{ Type: "Vocal", StartTime: 2.25, Text: "Line one" }],
    },
  });
  assert.equal(line?.syncType, "line");
  assert.equal(line?.lines[0].startMs, 2250);

  const plain = parseSpicyLyrics({
    Body: {
      Type: "Static",
      Lines: [{ Text: "Static verse" }],
    },
  });
  assert.equal(plain?.syncType, "plain");
  assert.equal(plain?.lines[0].text, "Static verse");
  assert.equal(parseSpicyLyrics({}), null);
});

test("formatTime handles seconds and invalid values", () => {
  assert.equal(formatTime(91), "1:31");
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(-5), "0:00");
  assert.equal(formatTime(Number.NaN), "0:00");
});

test("upgradeThumbnailUrl upgrades low-res cover URLs to pre-cached HD while preserving valid HD and data URLs", () => {
  assert.equal(
    upgradeThumbnailUrl("https://yt3.googleusercontent.com/abc=w60-h60-l90-rj"),
    "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj",
  );
  assert.equal(
    upgradeThumbnailUrl("https://yt3.googleusercontent.com/abc=w1080-h1080-l90-rj"),
    "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj",
  );
  assert.equal(
    upgradeThumbnailUrl("https://yt3.googleusercontent.com/art=w540-h225-p-l90-rj"),
    "https://yt3.googleusercontent.com/art=w544-h544-p-l90-rj",
  );
  assert.equal(
    upgradeThumbnailUrl("https://yt3.googleusercontent.com/abc=w120-c-h120-k-c0x00ffffff-no-l90-rj"),
    "https://yt3.googleusercontent.com/abc=w544-c-h544-k-c0x00ffffff-no-l90-rj",
  );
  assert.equal(
    upgradeThumbnailUrl("https://lh3.googleusercontent.com/def=s120"),
    "https://lh3.googleusercontent.com/def=s544",
  );
  assert.equal(
    upgradeThumbnailUrl("https://i.ytimg.com/vi/abc123/default.jpg?sqp=foo&rs=bar"),
    "https://i.ytimg.com/vi/abc123/hqdefault.jpg",
  );
  assert.equal(
    upgradeThumbnailUrl("https://yt3.googleusercontent.com/abc=w544-h544-l90-rj"),
    "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj",
  );
  assert.equal(upgradeThumbnailUrl("data:image/jpeg;base64,/9j/4AAQ"), "data:image/jpeg;base64,/9j/4AAQ");
});

test("parseYouTubeTrackCredits parses release date, label, and merged credits", () => {
  const sample = [
    "Provided to YouTube by The Orchard Enterprises",
    "",
    "Backburner · NIKI · Nicole Zefanya",
    "",
    "℗ 2022 88rising Records LLC",
    "",
    "Released on: 2022-08-12",
    "",
    "Producer: NIKI",
    "Producer, Recording Engineer: Ethan Gruska",
    "Mixing Engineer: Trevor Taylor",
    "Music  Publisher: 88rising Publishing",
    "Auto-generated by YouTube.",
  ].join("\n");

  const parsed = parseYouTubeTrackCredits(sample, "NIKI");
  assert.equal(parsed.releaseDate, "2022-08-12");
  assert.equal(parsed.label, "℗ 2022 88rising Records LLC");
  assert.deepEqual(parsed.credits, [
    { name: "NIKI", roles: ["Main Artist", "Producer"] },
    { name: "Ethan Gruska", roles: ["Producer", "Recording Engineer"] },
    { name: "Trevor Taylor", roles: ["Mixing Engineer"] },
  ]);
});

test("pickOfficialMusicVideo selects official artist MV and rejects fan lyrics or audio", () => {
  const mv = pickOfficialMusicVideo(
    [
      {
        id: "fan123",
        title: "Blinding Lights (Lyrics)",
        authors: [{ name: "7clouds", id: "UCfan" }],
        durationSec: 201,
      },
      {
        id: "dance123",
        title: "The Weeknd - Blinding Lights / Choreography",
        authors: [{ name: "The Weeknd", id: "UCweeknd" }],
        durationSec: 259,
      },
      {
        id: "4NRXx6U8ABQ",
        title: "Blinding Lights (Official Video)",
        authors: [{ name: "The Weeknd", id: "UCweeknd" }],
        durationSec: 263,
      },
    ],
    { title: "Blinding Lights", artist: "The Weeknd", artistId: "UCweeknd", durationSec: 200 },
  );
  assert.equal(mv?.videoId, "4NRXx6U8ABQ");

  const none = pickOfficialMusicVideo(
    [
      {
        id: "lyr1",
        title: "NIKI - lowkey (Lyrics)",
        authors: [{ name: "Dan Music", id: "UCdan" }],
        durationSec: 171,
      },
      {
        id: "aud1",
        title: "NIKI - lowkey (Official Audio)",
        authors: [{ name: "NIKI", id: "UCniki" }],
        durationSec: 172,
      },
      {
        id: "lrc1",
        title: "lowkey (Official Lyric Video)",
        authors: [{ name: "NIKI", id: "UCniki" }],
        durationSec: 172,
      },
    ],
    { title: "lowkey", artist: "NIKI", artistId: "UCniki", durationSec: 171 },
  );
  assert.equal(none, null);

  const selfExcluded = pickOfficialMusicVideo(
    [
      {
        id: "euCqAq6BRa4",
        title: "Let Me Love You (feat. Justin Bieber)",
        authors: [{ name: "DJ Snake" }],
        durationSec: 206,
      },
    ],
    {
      title: "Let Me Love You (feat. Justin Bieber)",
      artist: "DJ Snake",
      durationSec: 205,
      excludeVideoId: "euCqAq6BRa4",
    },
  );
  assert.equal(selfExcluded, null);

  const visualizer = pickOfficialMusicVideo(
    [
      {
        id: "mxyucLe9YE4",
        title: "lowkey (Visualizer)",
        authors: [{ name: "NIKI" }],
        durationSec: 172,
      },
    ],
    { title: "lowkey", artist: "NIKI", durationSec: 171, excludeVideoId: "HaZRGYd9mh4" },
  );
  assert.equal(visualizer?.videoId, "mxyucLe9YE4");
});

test("interleaveRecommendations round-robins lists, deduplicates, and excludes seeds", () => {
  const mk = (id: string): Track => ({
    id: `ytmusic:${id}`,
    sourceType: "ytmusic",
    sourceId: id,
    title: `Song ${id}`,
    artist: "Artist",
    durationSec: 180,
    thumbnailUrl: "",
  });

  const combined = interleaveRecommendations(
    [
      [mk("seed1"), mk("a1"), mk("shared"), mk("a2")],
      [mk("b1"), mk("shared"), mk("b2"), mk("b3")],
    ],
    ["seed1"],
    4,
  );
  assert.deepEqual(
    combined.map((t) => t.sourceId),
    ["b1", "a1", "shared", "b2"],
  );
});

test("normalizeAudioQuality preserves valid tiers and defaults to normal", () => {
  assert.equal(normalizeAudioQuality("low"), "low");
  assert.equal(normalizeAudioQuality("normal"), "normal");
  assert.equal(normalizeAudioQuality("high"), "high");
  assert.equal(normalizeAudioQuality("hifi"), "hifi");
  assert.equal(normalizeAudioQuality("lossless"), "normal");
  assert.equal(normalizeAudioQuality(undefined), "normal");
  assert.equal(normalizeAudioQuality(123), "normal");

  assert.equal(requiresYtMusicAccount("low"), false);
  assert.equal(requiresYtMusicAccount("normal"), false);
  assert.equal(requiresYtMusicAccount("high"), true);
  assert.equal(requiresYtMusicAccount("hifi"), true);
});

test("selectAudioFormatByQuality picks appropriate bitrates across tiers", () => {
  assert.equal(selectAudioFormatByQuality([], "hifi"), null);

  const ytFormats = [
    { itag: 249, bitrate: 50_258 },
    { itag: 250, bitrate: 66_708 },
    { itag: 140, bitrate: 129_509 },
    { itag: 251, bitrate: 132_759 },
  ];
  assert.equal(selectAudioFormatByQuality(ytFormats, "low")?.itag, 249);
  assert.equal(selectAudioFormatByQuality(ytFormats, "normal")?.itag, 250);
  assert.equal(selectAudioFormatByQuality(ytFormats, "high")?.itag, 251);
  assert.equal(selectAudioFormatByQuality(ytFormats, "hifi")?.itag, 251);

  const hifiFormats = [
    ...ytFormats,
    { itag: 141, bitrate: 256_000 },
    { itag: 999, bitrate: 1_411_000 },
  ];
  assert.equal(selectAudioFormatByQuality(hifiFormats, "low")?.itag, 249);
  assert.equal(selectAudioFormatByQuality(hifiFormats, "normal")?.itag, 250);
  assert.equal(selectAudioFormatByQuality(hifiFormats, "high")?.itag, 251);
  assert.equal(selectAudioFormatByQuality(hifiFormats, "hifi")?.itag, 999);
});

test("resolveActiveSeason and normalizeSeasonalTheme handle manual and calendar auto modes", () => {
  assert.equal(normalizeSeasonalTheme("winter"), "winter");
  assert.equal(normalizeSeasonalTheme("summer"), "summer");
  assert.equal(normalizeSeasonalTheme("off"), "off");
  assert.equal(normalizeSeasonalTheme("auto"), "auto");
  assert.equal(normalizeSeasonalTheme("invalid"), "off");

  assert.equal(resolveActiveSeason("off", new Date("2026-12-05T00:00:00Z")), null);
  assert.equal(resolveActiveSeason("winter", new Date("2026-07-15T00:00:00Z")), "winter");
  assert.equal(resolveActiveSeason("summer", new Date("2026-12-05T00:00:00Z")), "summer");
  assert.equal(resolveActiveSeason("auto", new Date("2026-12-05T00:00:00Z")), "winter");
  assert.equal(resolveActiveSeason("auto", new Date("2026-01-20T00:00:00Z")), "winter");
  assert.equal(resolveActiveSeason("auto", new Date("2026-07-20T00:00:00Z")), "summer");
});

test("parseProfileSubtitle extracts handles, strips Profile prefix, and formats subscriber counts", () => {
  assert.deepEqual(parseProfileSubtitle("Profile • @Bubood89"), {
    handle: "@Bubood89",
    subtitle: "@Bubood89",
  });
  assert.deepEqual(parseProfileSubtitle("17.3K"), {
    subtitle: "17.3K subscribers",
  });
  assert.deepEqual(parseProfileSubtitle("0"), {});
  assert.deepEqual(parseProfileSubtitle("Profile"), {});
});

test("selectTasteSeeds prioritizes recurring vibe and likes over a single random play and diversifies artists", () => {
  const mk = (id: string, artist: string): Track => ({
    id: `ytmusic:${id}`,
    sourceType: "ytmusic",
    sourceId: id,
    title: `Song ${id}`,
    artist,
    durationSec: 200,
    thumbnailUrl: "",
  });

  const seeds = selectTasteSeeds(
    {
      recentlyPlayed: [
        mk("outlier1", "Random Polka Band"),
        mk("niki2", "NIKI"),
        mk("niki1", "NIKI"),
        mk("lany1", "LANY"),
        mk("keshi1", "keshi"),
      ],
      likedTracks: [mk("niki1", "NIKI"), mk("lany1", "LANY")],
      playlistTracks: [mk("keshi1", "keshi")],
      trackPlayCounts: {
        outlier1: 1,
        niki1: 6,
        niki2: 5,
        lany1: 4,
        keshi1: 4,
      },
      artistPlayCounts: {
        "random polka band": 1,
        niki: 11,
        lany: 4,
        keshi: 4,
      },
    },
    3,
  );

  // Core vibe artists (NIKI, LANY, keshi) win over the 1-off outlier click and pick 1 per artist first
  assert.deepEqual(seeds, ["niki1", "lany1", "keshi1"]);
});

test("rankTasteRecommendations boosts cross-seed vibe consensus and caps per-artist flooding", () => {
  const mk = (id: string, artist: string): Track => ({
    id: `ytmusic:${id}`,
    sourceType: "ytmusic",
    sourceId: id,
    title: `Song ${id}`,
    artist,
    durationSec: 200,
    thumbnailUrl: "",
  });

  const ranked = rankTasteRecommendations(
    [
      [mk("seed1", "NIKI"), mk("outlierA", "Outlier"), mk("sharedHit", "Daniel Caesar"), mk("sza1", "SZA")],
      [mk("sharedHit", "Daniel Caesar"), mk("sza2", "SZA"), mk("flood1", "Flood"), mk("flood2", "Flood"), mk("flood3", "Flood")],
      [mk("sza3", "SZA"), mk("sharedHit", "Daniel Caesar")],
    ],
    ["seed1"],
    5,
  );

  assert.equal(ranked[0]?.sourceId, "sharedHit");
  assert.equal(ranked.some((t) => t.sourceId === "seed1"), false);
  assert.ok(ranked.filter((t) => t.artist === "SZA").length <= 2);
  assert.ok(ranked.filter((t) => t.artist === "Flood").length <= 2);
});

test("UnrestrictedHeaders preserves browser-forbidden headers case-insensitively", async () => {
  const { UnrestrictedHeaders } = await import("./engine-runtime.ts");
  const hdrs = new UnrestrictedHeaders({
    Origin: "https://music.youtube.com",
    "User-Agent": "com.google.ios.youtube/20.10.4",
  });
  hdrs.set("Cookie", "VISITOR_INFO1_LIVE=abc");
  hdrs.append("Accept", "application/json");
  assert.equal(hdrs.get("origin"), "https://music.youtube.com");
  assert.equal(hdrs.get("USER-AGENT"), "com.google.ios.youtube/20.10.4");
  assert.equal(hdrs.get("cookie"), "VISITOR_INFO1_LIVE=abc");
  assert.equal(hdrs.has("accept"), true);

  const cloned = new UnrestrictedHeaders(hdrs);
  cloned.delete("COOKIE");
  assert.equal(cloned.get("cookie"), null);
  assert.equal(cloned.get("origin"), "https://music.youtube.com");
});

test("normalizeYtMusicCookie validates SAPISID + SID and aliases __Secure-3PAPISID", async () => {
  const { normalizeYtMusicCookie, hasYtMusicAuthCookie } = await import("./types.ts");
  assert.equal(normalizeYtMusicCookie(""), null);
  assert.equal(normalizeYtMusicCookie("VISITOR_INFO1_LIVE=xyz; PREF=hl=en"), null);
  assert.equal(hasYtMusicAuthCookie("VISITOR_INFO1_LIVE=xyz"), false);

  const normalized = normalizeYtMusicCookie(
    "Cookie: __Secure-3PAPISID=abc123/def; __Secure-3PSID=sid999; PREF=f6=400",
  );
  assert.ok(normalized?.includes("SAPISID=abc123/def"));
  assert.ok(normalized?.includes("__Secure-3PSID=sid999"));
  assert.equal(hasYtMusicAuthCookie(normalized), true);
});

test("rankSmartRadioCandidates locks vibe via playlist co-occurrence, filters noise, and honors skips", async () => {
  const { rankSmartRadioCandidates } = await import("./radio.ts");
  const mk = (id: string, title: string, artist: string, durationSec = 210): Track => ({
    id: `ytmusic:${id}`,
    sourceType: "ytmusic",
    sourceId: id,
    title,
    artist,
    durationSec,
    thumbnailUrl: "",
  });

  const ranked = rankSmartRadioCandidates({
    seedId: "seed1",
    seedTrack: { title: "Someone You Loved", artist: "Lewis Capaldi", durationSec: 182 },
    relatedSongs: [
      mk("holdon", "Hold On", "Chord Overstreet"),
      mk("surrender", "Surrender", "Natalie Taylor"),
      mk("skipme", "Skipped Song", "Skipped Artist"),
      mk("cover1", "Someone You Loved (Cover)", "Random Cover"),
    ],
    playlistPools: [
      [mk("holdon", "Hold On", "Chord Overstreet"), mk("bealright", "Be Alright", "Dean Lewis")],
      [mk("bealright", "Be Alright", "Dean Lewis"), mk("surrender", "Surrender", "Natalie Taylor")],
    ],
    upNextPrimary: [
      mk("seedArtist1", "Before You Go", "Lewis Capaldi"),
      mk("djremix", "Viral Song (DJ Koplo Remix)", "DJ Random"),
      mk("spedup", "Sad Song (Sped Up)", "Speedy"),
      mk("drift", "Random Drift Track", "Unrelated Artist"),
      mk("holdon", "Hold On", "Chord Overstreet"),
    ],
    anchorRadios: [[mk("bealright", "Be Alright", "Dean Lewis")]],
    similarArtists: [{ name: "Dean Lewis" }, { name: "Chord Overstreet" }],
    skippedArtists: ["Skipped Artist"],
    limit: 6,
  });

  // Top 2 must be multi-source vibe-locked picks (not seed artist, not remix/sped up/cover, not skipped artist)
  assert.ok(
    ["holdon", "bealright"].includes(ranked[0]?.sourceId ?? ""),
    `expected consensus track first, got ${ranked[0]?.sourceId}`,
  );
  assert.ok(
    ["holdon", "bealright", "surrender"].includes(ranked[1]?.sourceId ?? ""),
    `expected consensus track second, got ${ranked[1]?.sourceId}`,
  );
  assert.equal(ranked.slice(0, 2).some((t) => t.artist === "Lewis Capaldi"), false);
  assert.equal(ranked.some((t) => t.sourceId === "djremix"), false);
  assert.equal(ranked.some((t) => t.sourceId === "spedup"), false);
  assert.equal(ranked.some((t) => t.sourceId === "cover1"), false);
  assert.equal(ranked.some((t) => t.sourceId === "skipme"), false);

  // Never play same artist back-to-back
  for (let i = 1; i < ranked.length; i++) {
    assert.notEqual(ranked[i]?.artist, ranked[i - 1]?.artist);
  }
});

test("rankSmartRadioCandidates allows remix/sped-up when seed itself is that variant", async () => {
  const { rankSmartRadioCandidates } = await import("./radio.ts");
  const mk = (id: string, title: string, artist: string): Track => ({
    id: `ytmusic:${id}`,
    sourceType: "ytmusic",
    sourceId: id,
    title,
    artist,
    durationSec: 200,
    thumbnailUrl: "",
  });

  const ranked = rankSmartRadioCandidates({
    seedId: "seedRemix",
    seedTrack: { title: "Midnight Drive (Slowed + Reverb)", artist: "Nightwave", durationSec: 205 },
    relatedSongs: [
      mk("slow1", "Neon Rain (Slowed)", "Dreamer"),
      mk("norm1", "Regular Song", "Popstar"),
    ],
    playlistPools: [],
    upNextPrimary: [],
    anchorRadios: [],
    similarArtists: [],
    limit: 5,
  });

  assert.equal(ranked[0]?.sourceId, "slow1");
});

test("rankSmartRadioCandidates prevents uncorroborated playlist outliers and duplicate title uploads", async () => {
  const { rankSmartRadioCandidates, trackDedupKey } = await import("./radio.ts");
  const mk = (id: string, title: string, artist: string): Track => ({
    id: `ytmusic:${id}`,
    sourceType: "ytmusic",
    sourceId: id,
    title,
    artist,
    durationSec: 210,
    thumbnailUrl: "",
  });

  const ranked = rankSmartRadioCandidates({
    seedId: "nikiSeed",
    seedTrack: { title: "Backburner", artist: "NIKI", durationSec: 236 },
    relatedSongs: [
      mk("aboutyou", "About You", "The 1975"),
      mk("cureAlt", "the cure", "Olivia Rodrigo"),
    ],
    playlistPools: [
      [mk("xmas1", "Merry Christmas, Please Don't Call", "Bleachers"), mk("random1", "Random Outlier", "Random Band")],
      [mk("xmas1", "Merry Christmas, Please Don't Call", "Bleachers"), mk("random1", "Random Outlier", "Random Band"), mk("aboutyou", "About You", "The 1975")],
    ],
    upNextPrimary: [mk("aboutyou", "About You", "The 1975"), mk("stuck", "Stuck", "LANY")],
    anchorRadios: [],
    similarArtists: [{ name: "LANY" }],
    excludeTitleKeys: [trackDedupKey("the cure", "Olivia Rodrigo")],
    limit: 5,
  });

  assert.equal(ranked[0]?.sourceId, "aboutyou");
  assert.equal(ranked.some((t) => t.sourceId === "cureAlt"), false);
  assert.equal(ranked.slice(0, 2).some((t) => t.sourceId === "xmas1"), false);
  assert.equal(ranked.slice(0, 2).some((t) => t.sourceId === "random1"), false);
});

test("parsePlaylistSourceUrl recognizes Spotify and YouTube Music playlist URLs and IDs", async () => {
  const { parsePlaylistSourceUrl } = await import("./playlist-import.ts");
  assert.deepEqual(
    parsePlaylistSourceUrl("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc123"),
    { kind: "spotify", id: "37i9dQZF1DXcBWIGoYBM5M" },
  );
  assert.deepEqual(
    parsePlaylistSourceUrl("spotify:playlist:37i9dQZF1DXcBWIGoYBM5M"),
    { kind: "spotify", id: "37i9dQZF1DXcBWIGoYBM5M" },
  );
  assert.deepEqual(
    parsePlaylistSourceUrl("https://music.youtube.com/playlist?list=PL1234567890abcdef"),
    { kind: "youtube", id: "PL1234567890abcdef" },
  );
  assert.deepEqual(
    parsePlaylistSourceUrl("VLPL1234567890abcdef"),
    { kind: "youtube", id: "PL1234567890abcdef" },
  );
  assert.equal(parsePlaylistSourceUrl("https://example.com/not-a-playlist"), null);
});

test("parsePlaylistFileContent parses Exportify CSV, M3U, JSON, and plain text tracklists", async () => {
  const { parsePlaylistFileContent } = await import("./playlist-import.ts");

  const csv = [
    '"Track Name","Artist Name(s)","Duration (ms)"',
    '"Backburner","NIKI","236400"',
    '"About You","The 1975","326000"',
  ].join("\n");
  const csvParsed = parsePlaylistFileContent(csv, "late_night_vibes.csv");
  assert.equal(csvParsed?.name, "late night vibes");
  assert.equal(csvParsed?.entries.length, 2);
  assert.equal(csvParsed?.entries[0]?.title, "Backburner");
  assert.equal(csvParsed?.entries[0]?.artist, "NIKI");
  assert.equal(csvParsed?.entries[0]?.durationSec, 236);

  const m3u = "#EXTM3U\n#PLAYLIST:Chill Drive\n#EXTINF:202,Lewis Capaldi - Someone You Loved\nfile.mp3";
  const m3uParsed = parsePlaylistFileContent(m3u);
  assert.equal(m3uParsed?.name, "Chill Drive");
  assert.equal(m3uParsed?.entries[0]?.title, "Someone You Loved");
  assert.equal(m3uParsed?.entries[0]?.artist, "Lewis Capaldi");
  assert.equal(m3uParsed?.entries[0]?.durationSec, 202);

  const txt = "1. NIKI - Oceans & Engines\n2. Daniel Caesar - Who Knows";
  const txtParsed = parsePlaylistFileContent(txt);
  assert.equal(txtParsed?.entries.length, 2);
  assert.equal(txtParsed?.entries[0]?.artist, "NIKI");
  assert.equal(txtParsed?.entries[0]?.title, "Oceans & Engines");
});

test("pickBestImportedTrackMatch prefers exact studio match over remix or cover", async () => {
  const { pickBestImportedTrackMatch } = await import("./playlist-import.ts");
  const mk = (id: string, title: string, artist: string, durationSec: number): Track => ({
    id: `ytmusic:${id}`,
    sourceType: "ytmusic",
    sourceId: id,
    title,
    artist,
    durationSec,
    thumbnailUrl: "",
  });

  const match = pickBestImportedTrackMatch(
    [
      mk("remix1", "Backburner (DJ Koplo Remix)", "NIKI", 260),
      mk("studio1", "Backburner", "NIKI", 236),
      mk("cover1", "Backburner (Piano Cover)", "Random Pianist", 230),
    ],
    { title: "Backburner", artist: "NIKI", durationSec: 236 },
  );
  assert.equal(match?.sourceId, "studio1");
});

test("parseSpotifyEmbedHtml selects 640px HD cover and upgradeThumbnailUrl upgrades 64px Spotify URLs", async () => {
  const { parseSpotifyEmbedHtml } = await import("./playlist-import.ts");
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              name: "Mid Night songs",
              visualIdentity: {
                image: [
                  { url: "https://image-cdn-ak.spotifycdn.com/image/ab67706c00006c118bc80c95b9d248cf462c0bd1", maxWidth: 64, maxHeight: 64 },
                  { url: "https://image-cdn-ak.spotifycdn.com/image/ab67706c0000bebb8bc80c95b9d248cf462c0bd1", maxWidth: 640, maxHeight: 640 },
                  { url: "https://image-cdn-ak.spotifycdn.com/image/ab67706c0000da848bc80c95b9d248cf462c0bd1", maxWidth: 300, maxHeight: 300 },
                ],
              },
              trackList: [{ title: "Hotel California", subtitle: "Eagles", duration: 391000 }],
            },
          },
        },
      },
    },
  })}</script>`;

  const parsed = parseSpotifyEmbedHtml(html);
  assert.equal(
    parsed?.coverUrl,
    "https://image-cdn-ak.spotifycdn.com/image/ab67706c0000bebb8bc80c95b9d248cf462c0bd1",
  );
  assert.equal(
    upgradeThumbnailUrl("https://image-cdn-ak.spotifycdn.com/image/ab67706c00006c118bc80c95b9d248cf462c0bd1"),
    "https://image-cdn-ak.spotifycdn.com/image/ab67706c0000bebb8bc80c95b9d248cf462c0bd1",
  );
  assert.equal(
    upgradeThumbnailUrl("https://image-cdn-ak.spotifycdn.com/image/ab67706f0000000121a4937872f1dc81e2f37cd1"),
    "https://image-cdn-ak.spotifycdn.com/image/ab67706f0000000321a4937872f1dc81e2f37cd1",
  );
});

test("toPerceptualVolume maps linear slider positions to a 50 dB logarithmic gain curve", async () => {
  const { toPerceptualVolume } = await import("./types.ts");
  assert.equal(toPerceptualVolume(0), 0);
  assert.equal(toPerceptualVolume(-0.2), 0);
  assert.equal(toPerceptualVolume(1), 1);
  assert.equal(toPerceptualVolume(1.5), 1);
  assert.equal(toPerceptualVolume(Number.NaN), 0);

  const at5 = toPerceptualVolume(0.05);
  const at25 = toPerceptualVolume(0.25);
  const at50 = toPerceptualVolume(0.5);
  const at75 = toPerceptualVolume(0.75);
  assert.ok(at5 > 0 && at5 < 0.002, `expected whisper gain at 5%, got ${at5}`);
  assert.ok(at5 < at25 && at25 < at50 && at50 < at75 && at75 < 1);
  assert.ok(Math.abs(at50 - 0.0532) < 0.005, `expected ~-25.5 dB gain at 50%, got ${at50}`);
});

test("scorePlaylistTitle rejects generic/junk dumps and boosts focused mood playlists", async () => {
  const { scorePlaylistTitle } = await import("./radio.ts");
  assert.equal(scorePlaylistTitle("Inglisshhh 🤓"), 0);
  assert.equal(scorePlaylistTitle("motivacion gym"), 0);
  assert.equal(scorePlaylistTitle("Top 100 Hits 2012"), 0);
  assert.equal(scorePlaylistTitle("Mix - Gotye - Somebody That I Used To Know"), 0);
  assert.ok(scorePlaylistTitle("Late Night Heartbreak Indie") > 1.2);
  assert.ok(scorePlaylistTitle("bittersweet nostalgic 3am") > 1.2);
});

test("findResonantTasteBridges injects resonant playlist tracks and blocks unrelated genres", async () => {
  const { buildRadioTasteProfile, findResonantTasteBridges } = await import("./radio.ts");
  const mk = (id: string, title: string, artist: string): Track => ({
    id: `ytmusic:${id}`,
    sourceType: "ytmusic",
    sourceId: id,
    title,
    artist,
    durationSec: 220,
    thumbnailUrl: "",
  });

  const taste = buildRadioTasteProfile({
    playlists: [
      {
        id: "pl-daydreamin",
        name: "Daydreamin",
        createdAt: 1,
        updatedAt: 1,
        tracks: [
          mk("hw1", "Heat Waves", "Glass Animals"),
          mk("lhg1", "Let Her Go", "Passenger"),
          mk("tnwm1", "The Night We Met", "Lord Huron"),
          mk("tr1", "The Reason", "Hoobastank"),
        ],
      },
    ],
  });

  // Resonates with Gotye via Glass Animals -> picks a non-YT-related discovery seed (Passenger / Lord Huron)
  const gotyeBridges = findResonantTasteBridges({
    seedId: "gotyeSeed",
    seedTrack: { title: "Somebody That I Used To Know", artist: "Gotye" },
    tasteProfile: taste,
    cleanNeighborhoodArtists: new Set(["gotye", "glass animals", "foster the people"]),
    ytRelatedArtistKeys: new Set(["glass animals", "adele"]),
  });
  assert.ok(gotyeBridges.bridgeTracks.length >= 3);
  assert.ok(gotyeBridges.discoverySeed);
  assert.notEqual(gotyeBridges.discoverySeed.artist, "Glass Animals");

  // Unrelated Phonk seed -> zero resonance, zero bleed
  const phonkBridges = findResonantTasteBridges({
    seedId: "phonkSeed",
    seedTrack: { title: "METAMORPHOSIS", artist: "INTERWORLD" },
    tasteProfile: taste,
    cleanNeighborhoodArtists: new Set(["interworld", "kordhell", "dvrst", "hensonn"]),
  });
  assert.equal(phonkBridges.bridgeTracks.length, 0);
  assert.equal(phonkBridges.discoverySeed, undefined);
});

test("rankSmartRadioCandidates applies neighborhood-gated taste fusion, rejects knockoffs, and prevents unrelated genre bleed", async () => {
  const { buildRadioTasteProfile, rankSmartRadioCandidates } = await import("./radio.ts");
  const mk = (id: string, title: string, artist: string, durationSec = 220): Track => ({
    id: `ytmusic:${id}`,
    sourceType: "ytmusic",
    sourceId: id,
    title,
    artist,
    durationSec,
    thumbnailUrl: "",
  });

  const tasteProfile = buildRadioTasteProfile({
    likedTracks: [
      mk("hw1", "Heat Waves", "Glass Animals"),
      mk("lhg1", "Let Her Go", "Passenger"),
    ],
    playlists: [
      {
        id: "pl-midnight",
        name: "Mid Night songs",
        createdAt: 1,
        updatedAt: 1,
        tracks: [
          mk("hc1", "Hotel California", "Eagles"),
          mk("rhw1", "Right Here Waiting", "Richard Marx"),
          mk("tr1", "The Reason", "Hoobastank"),
          mk("tnwm1", "The Night We Met", "Lord Huron"),
        ],
      },
    ],
  });

  // 1) Gotye seed: Glass Animals & Passenger connect to the neighborhood while knockoffs & junk playlists get dropped
  const gotyeRanked = rankSmartRadioCandidates({
    seedId: "gotyeSeed",
    seedTrack: { title: "Somebody That I Used To Know", artist: "Gotye", durationSec: 244 },
    relatedSongs: [
      mk("hub1", "Rolling in the Deep", "Adele", 0),
      mk("knock1", "Pumped Up Kicks", "Audiogroove", 240),
    ],
    upNextPrimary: [
      mk("hub1Alt", "Rolling in the Deep", "Adele", 228),
      mk("lhg1", "Let Her Go", "Passenger", 252),
    ],
    similarArtists: [{ name: "Glass Animals" }, { name: "Foster The People" }],
    similarArtistTracks: [
      mk("ga1", "Gooey", "Glass Animals", 289),
      mk("ftp1", "Helena Beat", "Foster The People", 276),
    ],
    playlistPools: [
      {
        title: "Inglisshhh 🤓",
        tracks: [mk("junk1", "Thrift Shop", "Macklemore"), mk("hub1", "Rolling in the Deep", "Adele")],
      },
      {
        title: "bittersweet nostalgic indie heartbreak",
        tracks: [
          mk("gotyeSeed", "Somebody That I Used To Know", "Gotye"),
          mk("tnwm1", "The Night We Met", "Lord Huron"),
          mk("ga1", "Gooey", "Glass Animals"),
        ],
      },
    ],
    anchorRadios: [],
    tasteProfile,
    limit: 6,
  });

  assert.equal(gotyeRanked.some((t) => t.artist === "Audiogroove"), false);
  assert.equal(gotyeRanked.some((t) => t.sourceId === "junk1"), false);
  // Cross-ID dedup should keep Rolling in the Deep at most once (with backfilled durationSec = 228)
  const adeleHits = gotyeRanked.filter((t) => t.title === "Rolling in the Deep");
  assert.ok(adeleHits.length <= 1);
  if (adeleHits[0]) assert.equal(adeleHits[0].durationSec, 228);
  // Clean similar-artist + mood-playlist + taste-aligned picks must outrank the generic hub
  const top3Ids = gotyeRanked.slice(0, 3).map((t) => t.sourceId);
  assert.ok(top3Ids.includes("ga1"), `expected Glass Animals in top 3, got ${top3Ids.join(",")}`);
  assert.ok(top3Ids.includes("ftp1") || top3Ids.includes("tnwm1"));

  // 2) Phonk seed: zero overlap with Mid Night songs -> Eagles / Richard Marx get ZERO taste boost
  const phonkRanked = rankSmartRadioCandidates({
    seedId: "phonkSeed",
    seedTrack: { title: "METAMORPHOSIS", artist: "INTERWORLD", durationSec: 142 },
    relatedSongs: [mk("ph1", "RAPTURE", "INTERWORLD"), mk("ph2", "MURDER IN MY MIND", "KORDHELL")],
    upNextPrimary: [mk("ph3", "CLOSE EYES", "DVRST")],
    similarArtists: [{ name: "KORDHELL" }, { name: "DVRST" }],
    playlistPools: [
      {
        title: "night drive phonk",
        tracks: [mk("phonkSeed", "METAMORPHOSIS", "INTERWORLD"), mk("ph2", "MURDER IN MY MIND", "KORDHELL")],
      },
      {
        title: "random mix",
        tracks: [mk("hc1", "Hotel California", "Eagles")],
      },
    ],
    anchorRadios: [],
    tasteProfile,
    limit: 4,
  });
  assert.notEqual(phonkRanked[0]?.sourceId, "hc1");
  assert.notEqual(phonkRanked[1]?.sourceId, "hc1");
});

test("shuffleTracksSpaced avoids consecutive duplicate artists and preserves all tracks", async () => {
  const { shuffleTracksSpaced } = await import("./queue.ts");
  const mk = (id: string, artist: string): Track => ({
    id: `ytmusic:${id}`,
    sourceType: "ytmusic",
    sourceId: id,
    title: `Song ${id}`,
    artist,
    durationSec: 200,
    thumbnailUrl: "",
  });

  const input = [
    mk("a1", "Adele"),
    mk("a2", "Adele"),
    mk("a3", "Adele"),
    mk("b1", "Gotye"),
    mk("c1", "Lorde"),
    mk("d1", "Passenger"),
  ];
  const shuffled = shuffleTracksSpaced(input, "Adele", () => 0.42);
  assert.equal(shuffled.length, input.length);
  assert.deepEqual(
    shuffled.map((t) => t.id).sort(),
    input.map((t) => t.id).sort(),
  );
  assert.notEqual(shuffled[0]?.artist, "Adele");
  for (let i = 1; i < shuffled.length; i++) {
    assert.notEqual(shuffled[i]?.artist, shuffled[i - 1]?.artist);
  }
});

test("enableShuffleOnQueue, insertManualQueueTrack, and disableShuffleOnQueue preserve Spotify Next in Queue semantics", async () => {
  const { disableShuffleOnQueue, enableShuffleOnQueue, insertManualQueueTrack } = await import(
    "./queue.ts"
  );
  const mk = (id: string, artist: string): Track => ({
    id: `ytmusic:${id}`,
    sourceType: "ytmusic",
    sourceId: id,
    title: `Song ${id}`,
    artist,
    durationSec: 200,
    thumbnailUrl: "",
  });

  const base = [
    mk("p0", "Artist 0"),
    mk("p1", "Artist 1"),
    mk("p2", "Artist 2"),
    mk("p3", "Artist 3"),
    mk("p4", "Artist 4"),
  ];

  // Add two manual tracks while playing p0 -> FIFO right after p0, before p1..p4
  const afterM1 = insertManualQueueTrack(base, 0, 0, mk("m1", "Manual 1"));
  const afterM2 = insertManualQueueTrack(
    afterM1.queue,
    0,
    afterM1.manualQueueCount,
    mk("m2", "Manual 2"),
  );
  assert.equal(afterM2.manualQueueCount, 2);
  assert.deepEqual(
    afterM2.queue.slice(0, 4).map((t) => t.sourceId),
    ["p0", "m1", "m2", "p1"],
  );

  // Turning shuffle ON keeps p0 + [m1, m2] pinned at the front and shuffles only p1..p4
  const shuffled = enableShuffleOnQueue(
    afterM2.queue,
    0,
    afterM2.manualQueueCount,
    () => 0.17,
  );
  assert.equal(shuffled.manualQueueCount, 2);
  assert.deepEqual(
    shuffled.queue.slice(0, 3).map((t) => t.sourceId),
    ["p0", "m1", "m2"],
  );
  assert.deepEqual(
    shuffled.queue
      .slice(3)
      .map((t) => t.sourceId)
      .sort(),
    ["p1", "p2", "p3", "p4"],
  );

  // Turning shuffle OFF keeps [m1, m2] pinned and restores p1..p4 in original order
  const restored = disableShuffleOnQueue(
    shuffled.queue,
    0,
    shuffled.manualQueueCount,
    shuffled.unshuffledQueue,
  );
  assert.deepEqual(
    restored.queue.map((t) => t.sourceId),
    ["p0", "m1", "m2", "p1", "p2", "p3", "p4"],
  );
});

test("getChangelogEntriesSince returns every release between previousVersion and currentVersion", async () => {
  const { CURRENT_APP_VERSION, getChangelogEntriesSince } = await import("./changelog.ts");

  const multiHop = getChangelogEntriesSince("0.2.3", "0.2.6");
  assert.deepEqual(
    multiHop.map((r) => r.version),
    ["0.2.6", "0.2.5", "0.2.4"],
  );

  const singleHop = getChangelogEntriesSince("0.2.5", "0.2.6");
  assert.deepEqual(
    singleHop.map((r) => r.version),
    ["0.2.6"],
  );

  const firstRun = getChangelogEntriesSince(null, CURRENT_APP_VERSION);
  assert.equal(firstRun.length, 1);
  assert.equal(firstRun[0]?.version, CURRENT_APP_VERSION);
});
