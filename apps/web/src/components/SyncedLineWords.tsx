import { useEffect, useMemo, useRef } from "react";
import type { LyricsWord } from "@muze/core";
import { audioEngine } from "../lib/audio.ts";

interface SyncedLineWordsProps {
  words: LyricsWord[];
  emphasis?: "fullscreen" | "compact";
}

interface SpringState {
  y: number;
  s: number;
  g: number;
  lastBg: string;
  lastY: string;
  lastS: string;
  lastG: string;
}

function wordDurationMs(words: LyricsWord[], idx: number): number {
  const word = words[idx];
  const end =
    word.endMs > word.startMs
      ? word.endMs
      : (words[idx + 1]?.startMs ?? word.startMs + 350);
  return Math.max(100, end - word.startMs);
}

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

export function SyncedLineWords({ words, emphasis = "fullscreen" }: SyncedLineWordsProps) {
  const wordRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const springRefs = useRef<SpringState[]>([]);
  const lastNowRef = useRef<number>(0);

  const meta = useMemo(
    () =>
      words.map((word, idx) => {
        const duration = wordDurationMs(words, idx);
        const held = emphasis === "fullscreen" && duration >= 850;
        return { word, duration, held };
      }),
    [words, emphasis],
  );

  useEffect(() => {
    springRefs.current = meta.map(() => ({
      y: 0,
      s: 1,
      g: 0,
      lastBg: "",
      lastY: "",
      lastS: "",
      lastG: "",
    }));
    lastNowRef.current = performance.now();

    const normalLift = emphasis === "fullscreen" ? -1.8 : -1;

    const paint = (currentSec: number) => {
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNowRef.current) / 1000));
      lastNowRef.current = now;
      const alpha = 1 - Math.exp(-dt * 12);
      const ms = currentSec * 1000;

      for (let i = 0; i < meta.length; i++) {
        const el = wordRefs.current[i];
        const st = springRefs.current[i];
        if (!el || !st) continue;

        const { word, duration, held } = meta[i];
        const fillP = clamp01((ms - word.startMs) / duration);
        const bgVal = `${((1 - fillP) * 100).toFixed(2)}% 0`;
        if (bgVal !== st.lastBg) {
          st.lastBg = bgVal;
          el.style.backgroundPosition = bgVal;
        }

        let targetY = 0;
        let targetS = 1;
        let targetG = 0;

        if (held) {
          const swell = fillP > 0 && fillP < 1 ? Math.sin(fillP * Math.PI) : 0;
          targetS = 1 + swell * 0.045;
          targetY = ms >= word.startMs ? -2.5 * swell - 1.2 * fillP : 0;
          targetG = swell * 10;
        } else {
          targetY = ms >= word.startMs ? normalLift : 0;
        }

        st.y += (targetY - st.y) * alpha;
        st.s += (targetS - st.s) * alpha;
        st.g += (targetG - st.g) * alpha;

        const yVal = `${st.y.toFixed(2)}px`;
        if (yVal !== st.lastY) {
          st.lastY = yVal;
          el.style.setProperty("--word-y", yVal);
        }
        if (held || Math.abs(st.s - 1) > 0.0005) {
          const sVal = st.s.toFixed(4);
          if (sVal !== st.lastS) {
            st.lastS = sVal;
            el.style.setProperty("--word-s", sVal);
          }
        }
        if (held) {
          const gVal = `${st.g.toFixed(1)}px`;
          if (gVal !== st.lastG) {
            st.lastG = gVal;
            el.style.setProperty("--word-g", gVal);
          }
        }
      }
    };

    paint(audioEngine.getCurrentTime());
    return audioEngine.subscribeTime(paint);
  }, [meta, emphasis]);

  return (
    <span>
      {meta.map(({ word, held }, idx) => (
        <span key={`${word.startMs}-${idx}`}>
          <span
            ref={(node) => {
              wordRefs.current[idx] = node;
            }}
            className={held ? "muze-lyric-word muze-lyric-word-held" : "muze-lyric-word"}
          >
            {word.text}
          </span>
          {word.noSpaceAfter ? "" : " "}
        </span>
      ))}
    </span>
  );
}
