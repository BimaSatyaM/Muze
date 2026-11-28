import test from "node:test";
import assert from "node:assert/strict";
import { findActiveLineIndex, findActiveWordIndex, parseLrc, parseSpicyLyrics, parseTtml } from "./lyrics.ts";
import { formatTime, parseYouTubeTrackCredits, upgradeThumbnailUrl } from "./types.ts";

test("parseLrc parses centiseconds and repeated timestamps", () => {
  const input = "[00:12.50]First line\n[00:05.00][01:02.100]Chorus";
  const lines = parseLrc(input);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], { startMs: 5000, text: "Chorus" });
  assert.deepEqual(lines[1], { startMs: 12500, text: "First line" });
  assert.deepEqual(lines[2], { startMs: 62100, text: "Chorus" });
});

test("parseTtml extracts word-synced lines", () => {
  const xml = `
    <tt><body><div>
      <p begin="00:01.200" end="00:03.400">
        <span begin="00:01.200" end="00:02.000">Every</span>
        <span begin="00:02.100" end="00:03.400">light &amp; sound</span>
      </p>
    </div></body></tt>
  `;
  const lines = parseTtml(xml);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].startMs, 1200);
  assert.equal(lines[0].text, "Every light & sound");
  assert.equal(lines[0].words?.length, 2);
  assert.equal(lines[0].words?.[1].text, "light & sound");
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
