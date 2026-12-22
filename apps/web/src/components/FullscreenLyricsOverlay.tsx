import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { findActiveLineIndex } from "@muze/core";
import { CloseIcon, FullscreenIcon } from "./Icons.tsx";
import { LyricsSkeleton } from "./Skeletons.tsx";
import { SyncedLineWords } from "./SyncedLineWords.tsx";
import { warmTrackMusicVideo } from "../lib/api.ts";
import { audioEngine } from "../lib/audio.ts";
import { handleCoverError } from "../lib/cover.ts";
import { PROVIDER_LABELS, useTrackLyrics } from "../lib/useLyrics.ts";
import { usePlayerStore } from "../store/player.ts";

const MobileNowPlayingSheet = lazy(() =>
  import("./MobileNowPlayingSheet.tsx").then((m) => ({
    default: m.MobileNowPlayingSheet,
  })),
);

function depthClass(distance: number): string {
  if (distance === 0) return "opacity-100 blur-0 scale-100";
  if (distance === 1) return "opacity-56 blur-0 scale-[0.99] hover:opacity-90";
  if (distance === 2) return "opacity-38 blur-[0.4px] scale-[0.985] hover:opacity-90 hover:blur-0";
  return "opacity-24 blur-[0.75px] scale-[0.98] hover:opacity-90 hover:blur-0";
}

function syncLabel(syncType: "word" | "line" | "plain"): string {
  if (syncType === "word") return "Word sync";
  if (syncType === "line") return "Line sync";
  return "Plain";
}

export function FullscreenLyricsOverlay() {
  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== "undefined" ? !window.matchMedia("(min-width: 1024px)").matches : false,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setIsCompactViewport(!mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  if (isCompactViewport) {
    return (
      <Suspense fallback={null}>
        <MobileNowPlayingSheet />
      </Suspense>
    );
  }

  return <DesktopFullscreenLyricsOverlay />;
}

function DesktopFullscreenLyricsOverlay() {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const reduceGlass = usePlayerStore((s) => s.reduceGlass);
  const setFullscreenLyricsOpen = usePlayerStore((s) => s.setFullscreenLyricsOpen);
  const setImmersiveFullscreenOpen = usePlayerStore((s) => s.setImmersiveFullscreenOpen);

  const [activeIndex, setActiveIndex] = useState(-1);
  const queryClient = useQueryClient();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastScrolledLineRef = useRef(-1);

  const { data: lyrics, isLoading } = useTrackLyrics(currentTrack);

  useEffect(() => {
    lastScrolledLineRef.current = -1;
    scrollContainerRef.current?.scrollTo({ top: 0 });
    if (!lyrics || lyrics.syncType === "plain") {
      setActiveIndex(-1);
      return;
    }
    return audioEngine.subscribeTime((currentSec) => {
      const next = findActiveLineIndex(lyrics.lines, currentSec * 1000);
      setActiveIndex((prev) => (prev === next ? prev : next));
    });
  }, [lyrics]);

  useEffect(() => {
    if (activeIndex < 0 || activeIndex === lastScrolledLineRef.current) return;
    lastScrolledLineRef.current = activeIndex;
    const container = scrollContainerRef.current;
    const lineEl = lineRefs.current[activeIndex];
    if (!container || !lineEl) return;

    const containerRect = container.getBoundingClientRect();
    const lineRect = lineEl.getBoundingClientRect();
    const currentOffset = lineRect.top - containerRect.top + container.scrollTop;
    // Center slightly above midpoint so the active line clears the floating dock
    const targetTop = currentOffset - container.clientHeight * 0.4 + lineRect.height / 2;
    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
    container.scrollTo({
      top: Math.min(maxTop, Math.max(0, targetTop)),
      behavior: "smooth",
    });
  }, [activeIndex]);

  return (
    <div
      role="dialog"
      aria-label="Fullscreen lyrics"
      className="fixed inset-0 z-40 flex flex-col overflow-clip bg-[var(--bg-main)]"
    >
      {currentTrack && (
        <img
          src={currentTrack.thumbnailUrl}
          alt=""
          aria-hidden="true"
          onError={handleCoverError}
          style={{
            opacity: "var(--lyrics-bg-opacity)",
            filter: "var(--lyrics-bg-filter)",
          }}
          className={`muze-ambient-base pointer-events-none absolute inset-0 h-full w-full object-cover ${
            isPlaying ? "" : "muze-ambient-paused"
          }`}
        />
      )}
      {currentTrack && !reduceGlass && (
        <>
          <img
            src={currentTrack.thumbnailUrl}
            alt=""
            aria-hidden="true"
            onError={handleCoverError}
            style={{
              opacity: "calc(var(--lyrics-bg-opacity) * 0.75)",
              filter: "var(--lyrics-bg-filter)",
            }}
            className={`muze-ambient-orbit-a pointer-events-none absolute -top-[22vmax] -left-[18vmax] h-[110vmax] w-[110vmax] max-w-none rounded-full object-cover ${
              isPlaying ? "" : "muze-ambient-paused"
            }`}
          />
          <img
            src={currentTrack.thumbnailUrl}
            alt=""
            aria-hidden="true"
            onError={handleCoverError}
            style={{
              opacity: "calc(var(--lyrics-bg-opacity) * 0.6)",
              filter: "var(--lyrics-bg-filter)",
            }}
            className={`muze-ambient-orbit-b pointer-events-none absolute -right-[18vmax] -bottom-[22vmax] h-[100vmax] w-[100vmax] max-w-none rounded-full object-cover ${
              isPlaying ? "" : "muze-ambient-paused"
            }`}
          />
        </>
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[var(--scrim)]"
      />

      <header className="muze-lyrics-header relative z-10 flex shrink-0 items-center justify-between gap-4 px-8 pt-7 pb-4 md:pr-14 md:pl-[268px]">
        {currentTrack ? (
          <div className="flex min-w-0 items-center gap-3.5">
            <img
              src={currentTrack.thumbnailUrl}
              alt={currentTrack.title}
              width={40}
              height={40}
              className="muze-cover-edge h-10 w-10 shrink-0 rounded-md object-cover"
            />
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-[var(--text-primary)]">
                {currentTrack.title}
              </div>
              <div className="truncate text-xs text-[var(--text-secondary)]">
                {currentTrack.artist}
                {currentTrack.album ? ` · ${currentTrack.album}` : ""}
              </div>
            </div>
          </div>
        ) : (
          <div className="text-sm font-semibold text-[var(--text-primary)]">Lyrics</div>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setImmersiveFullscreenOpen(true)}
            onMouseEnter={() => {
              if (currentTrack) warmTrackMusicVideo(queryClient, currentTrack);
            }}
            onFocus={() => {
              if (currentTrack) warmTrackMusicVideo(queryClient, currentTrack);
            }}
            disabled={!currentTrack}
            aria-label="Enter fullscreen"
            title="Fullscreen (F)"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--track)] text-[var(--text-primary)] transition-opacity hover:opacity-80"
          >
            <FullscreenIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setFullscreenLyricsOpen(false)}
            aria-label="Exit fullscreen lyrics"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--track)] text-[var(--text-primary)] transition-opacity hover:opacity-80"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      </header>

      <div
        ref={scrollContainerRef}
        className="muze-lyrics-scroll relative min-h-0 flex-1 overflow-y-auto px-8 pt-16 pb-56 md:pr-14 md:pl-[268px]"
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
          {!currentTrack && (
            <p className="text-lg font-medium text-[var(--text-secondary)]">
              Play a track to load synced lyrics.
            </p>
          )}

          {currentTrack && isLoading && <LyricsSkeleton variant="fullscreen" />}

          {currentTrack && !isLoading && !lyrics && (
            <p className="text-lg font-medium text-[var(--text-secondary)]">
              No lyrics available for this track.
            </p>
          )}

          {lyrics && (
            <>
              {lyrics.lines.map((line, idx) => {
                const isActive = lyrics.syncType !== "plain" && idx === activeIndex;
                const distance = activeIndex >= 0 ? Math.abs(idx - activeIndex) : 1;
                const hasWords =
                  isActive && lyrics.syncType === "word" && line.words && line.words.length > 0;

                return (
                  <button
                    key={`${line.startMs}-${idx}`}
                    ref={(node) => {
                      lineRefs.current[idx] = node;
                    }}
                    type="button"
                    disabled={lyrics.syncType === "plain"}
                    onClick={() => audioEngine.seek(line.startMs / 1000)}
                    className={`origin-left text-left tracking-[-0.02em] transition-all duration-300 ease-out disabled:cursor-default ${
                      isActive
                        ? "text-[28px] font-bold leading-[1.25] text-[var(--text-primary)] md:text-[34px] blur-0 scale-100 opacity-100"
                        : `text-[22px] font-semibold leading-[1.32] text-[var(--text-primary)] md:text-[26px] ${
                            lyrics.syncType === "plain" ? "opacity-85 blur-0 scale-100" : depthClass(distance)
                          }`
                    }`}
                  >
                    {hasWords && line.words ? (
                      <SyncedLineWords words={line.words} emphasis="fullscreen" />
                    ) : (
                      <span className={isActive ? "text-[var(--lyric-sung)]" : ""}>
                        {line.text || "..."}
                      </span>
                    )}
                  </button>
                );
              })}

              <div className="pt-6 text-xs text-[var(--text-secondary)]">
                Lyrics: {PROVIDER_LABELS[lyrics.provider]} · {syncLabel(lyrics.syncType)}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
