import type { LyricsData, LyricsLine, LyricsWord } from "./types.ts";

const LRC_TIME_RE = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

function parseClockToMs(raw: string): number {
  const trimmed = raw.trim();
  if (/^\d+(?:\.\d+)?s$/.test(trimmed)) {
    return Math.round(parseFloat(trimmed) * 1000);
  }
  const parts = trimmed.split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) {
    return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
  }
  if (parts.length === 2) {
    return Math.round((parts[0] * 60 + parts[1]) * 1000);
  }
  return Math.round(parts[0] * 1000);
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

export function parseLrc(lrc: string): LyricsLine[] {
  const lines: LyricsLine[] = [];
  for (const rawLine of lrc.split(/\r?\n/)) {
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    LRC_TIME_RE.lastIndex = 0;
    while ((match = LRC_TIME_RE.exec(rawLine)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracRaw = match[3] ?? "0";
      // 2-digit LRC fractions are centiseconds (x10), 3-digit are milliseconds
      const ms = fracRaw.length === 2 ? Number(fracRaw) * 10 : Number(fracRaw.padEnd(3, "0").slice(0, 3));
      timestamps.push(mins * 60_000 + secs * 1000 + ms);
    }
    if (timestamps.length === 0) continue;
    const text = rawLine.replace(LRC_TIME_RE, "").trim();
    for (const startMs of timestamps) {
      lines.push({ startMs, text });
    }
  }
  return lines.sort((a, b) => a.startMs - b.startMs);
}

export function parseTtml(xml: string): LyricsLine[] {
  const lines: LyricsLine[] = [];
  const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  const leafSpanRe = /<span\b([^>]*)>([^<]*)<\/span>/gi;
  const attr = (attrs: string, name: string): string | undefined => {
    const m = new RegExp(`${name}="([^"]+)"`, "i").exec(attrs);
    return m?.[1];
  };

  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRe.exec(xml)) !== null) {
    const pAttrs = pMatch[1];
    const pBody = pMatch[2];
    const begin = attr(pAttrs, "begin");
    const end = attr(pAttrs, "end");
    if (!begin) continue;

    const words: LyricsWord[] = [];
    let sMatch: RegExpExecArray | null;
    leafSpanRe.lastIndex = 0;
    while ((sMatch = leafSpanRe.exec(pBody)) !== null) {
      const sBegin = attr(sMatch[1], "begin");
      const sEnd = attr(sMatch[1], "end");
      const text = decodeXmlEntities(sMatch[2]).trim();
      if (sBegin && text) {
        const nextSlice = pBody.slice(leafSpanRe.lastIndex);
        const noSpaceAfter = /^<span\b/i.test(nextSlice);
        const word: LyricsWord = {
          startMs: parseClockToMs(sBegin),
          endMs: sEnd ? parseClockToMs(sEnd) : parseClockToMs(sBegin),
          text,
        };
        if (noSpaceAfter) word.noSpaceAfter = true;
        words.push(word);
      }
    }

    const plainText = decodeXmlEntities(pBody.replace(/<[^>]+>/g, ""))
      .replace(/\s+/g, " ")
      .trim();
    if (!plainText) continue;

    lines.push({
      startMs: parseClockToMs(begin),
      endMs: end ? parseClockToMs(end) : undefined,
      text: plainText,
      words: words.length > 0 ? words : undefined,
    });
  }
  return lines.sort((a, b) => a.startMs - b.startMs);
}

export function findActiveLineIndex(lines: LyricsLine[], currentMs: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let result = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].startMs <= currentMs) {
      result = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return result;
}

export function findActiveWordIndex(words: LyricsWord[], currentMs: number): number {
  let lo = 0;
  let hi = words.length - 1;
  let result = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].startMs <= currentMs) {
      result = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return result;
}

interface RawSpicySyllable {
  Text?: unknown;
  StartTime?: unknown;
  EndTime?: unknown;
  IsPartOfWord?: unknown;
}

interface RawSpicyItem {
  Type?: unknown;
  Text?: unknown;
  StartTime?: unknown;
  EndTime?: unknown;
  Lead?: {
    Text?: unknown;
    StartTime?: unknown;
    EndTime?: unknown;
    Syllables?: unknown;
  };
}

interface RawSpicyBody {
  Type?: unknown;
  Content?: unknown;
  Lines?: unknown;
}

function toMs(sec: unknown, fallback = 0): number {
  const n = Number(sec);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : fallback;
}

export function parseSpicyLyrics(payload: unknown): LyricsData | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as { Body?: unknown };
  const body = (root.Body && typeof root.Body === "object" ? root.Body : payload) as RawSpicyBody;

  if (body.Type === "Syllable" && Array.isArray(body.Content)) {
    const lines: LyricsLine[] = [];
    for (const rawItem of body.Content) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const item = rawItem as RawSpicyItem;
      if (item.Type !== "Vocal" || !Array.isArray(item.Lead?.Syllables)) continue;

      const words: LyricsWord[] = [];
      let text = "";
      for (const rawSyl of item.Lead.Syllables) {
        if (!rawSyl || typeof rawSyl !== "object") continue;
        const s = rawSyl as RawSpicySyllable;
        const sylText = typeof s.Text === "string" ? s.Text : "";
        if (!sylText) continue;

        const startMs = toMs(s.StartTime);
        const endMs = toMs(s.EndTime, startMs);
        const noSpaceAfter = Boolean(s.IsPartOfWord);
        const word: LyricsWord = { startMs, endMs, text: sylText };
        if (noSpaceAfter) word.noSpaceAfter = true;
        words.push(word);
        text += noSpaceAfter ? sylText : `${sylText} `;
      }

      const trimmed = text.trim();
      if (!trimmed || words.length === 0) continue;

      const startMs = toMs(item.Lead?.StartTime ?? item.StartTime, words[0].startMs);
      const endMs = toMs(item.Lead?.EndTime ?? item.EndTime, words[words.length - 1].endMs);
      lines.push({ startMs, endMs, text: trimmed, words });
    }
    return lines.length > 0 ? { provider: "spicylyrics", syncType: "word", lines } : null;
  }

  if (body.Type === "Line" && Array.isArray(body.Content)) {
    const lines: LyricsLine[] = [];
    for (const rawItem of body.Content) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const item = rawItem as RawSpicyItem;
      const rawText = typeof item.Text === "string" ? item.Text : item.Lead?.Text;
      const text = typeof rawText === "string" ? rawText.trim() : "";
      if (!text) continue;
      const startMs = toMs(item.StartTime ?? item.Lead?.StartTime);
      const endMs =
        item.EndTime !== undefined || item.Lead?.EndTime !== undefined
          ? toMs(item.EndTime ?? item.Lead?.EndTime, startMs)
          : undefined;
      lines.push({ startMs, endMs, text });
    }
    return lines.length > 0 ? { provider: "spicylyrics", syncType: "line", lines } : null;
  }

  if (body.Type === "Static" && Array.isArray(body.Lines)) {
    const lines: LyricsLine[] = [];
    for (const rawLine of body.Lines) {
      const rawText =
        typeof rawLine === "string"
          ? rawLine
          : rawLine && typeof rawLine === "object"
            ? (rawLine as { Text?: unknown }).Text
            : "";
      const text = typeof rawText === "string" ? rawText.trim() : "";
      if (text) lines.push({ startMs: 0, text });
    }
    return lines.length > 0 ? { provider: "spicylyrics", syncType: "plain", lines } : null;
  }

  return null;
}
