import { useEffect, useRef, useState } from "react";
import { findActiveLineIndex, formatTime } from "@muze/core";
import { audioEngine } from "../lib/audio.ts";
import { handleCoverError } from "../lib/cover.ts";
import { useTrackLyrics } from "../lib/useLyrics.ts";
import { usePlayerStore } from "../store/player.ts";
import { AddToPlaylistButton } from "./AddToPlaylistButton.tsx";
import {
  CloseIcon,
  CoverBgIcon,
  HeartIcon,
  LyricsQuoteIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  QueueListIcon,
  RepeatIcon,
  ShuffleIcon,
  VolumeHighIcon,
  VolumeIcon,
  VolumeMuteIcon,
} from "./Icons.tsx";
import { LyricsSkeleton } from "./Skeletons.tsx";
import { SyncedLineWords } from "./SyncedLineWords.tsx";

type MobileSheetMode = "lyrics" | "cover" | "queue";

function mobileLyricDepth(distance: number): string {
  if (distance === 0) return "opacity-100 blur-0";
  if (distance === 1) return "opacity-45 blur-[0.4px]";
  return "opacity-25 blur-[0.9px]";
}

export function MobileNowPlayingSheet() {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const volume = usePlayerStore((s) => s.volume);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeat = usePlayerStore((s) => s.repeat);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const manualQueueCount = usePlayerStore((s) => s.manualQueueCount);
  const queueContext = usePlayerStore((s) => s.queueContext);
  const reduceGlass = usePlayerStore((s) => s.reduceGlass);
  const isLiked = usePlayerStore((s) =>
    s.currentTrack ? s.likedTracks.some((t) => t.id === s.currentTrack?.id) : false,
  );

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat);
  const playQueueIndex = usePlayerStore((s) => s.playQueueIndex);
  const clearUpcomingQueue = usePlayerStore((s) => s.clearUpcomingQueue);
  const setFullscreenLyricsOpen = usePlayerStore((s) => s.setFullscreenLyricsOpen);

  const [mode, setMode] = useState<MobileSheetMode>("lyrics");
  const [activeIndex, setActiveIndex] = useState(-1);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastScrolledLineRef = useRef(-1);

  const barRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const elapsedTextRef = useRef<HTMLSpanElement | null>(null);
  const remainTextRef = useRef<HTMLSpanElement | null>(null);
  const volBarRef = useRef<HTMLDivElement | null>(null);
  const draggingSeekRef = useRef(false);
  const dragSeekSecRef = useRef(0);
  const durationRef = useRef(currentTrack?.durationSec ?? 0);
  const lastTextSecRef = useRef(-1);
  const lastDurSecRef = useRef(-1);
  const dragDismissStartYRef = useRef<number | null>(null);

  const { data: lyrics, isLoading: lyricsLoading } = useTrackLyrics(currentTrack);

  useEffect(() => {
    const paint = (sec: number, dur: number) => {
      const safeDur = dur > 0 ? dur : (currentTrack?.durationSec ?? 0);
      durationRef.current = safeDur;
      const ratio = safeDur > 0 ? Math.min(1, Math.max(0, sec / safeDur)) : 0;
      if (fillRef.current) {
        fillRef.current.style.transform = `scaleX(${ratio})`;
      }
      const secInt = Math.floor(Math.max(0, sec));
      const durInt = Math.floor(Math.max(0, safeDur));
      if (secInt !== lastTextSecRef.current || durInt !== lastDurSecRef.current) {
        lastTextSecRef.current = secInt;
        lastDurSecRef.current = durInt;
        if (elapsedTextRef.current) {
          elapsedTextRef.current.textContent = formatTime(secInt);
        }
        if (remainTextRef.current) {
          const remaining = Math.max(0, durInt - secInt);
          remainTextRef.current.textContent = durInt > 0 ? `-${formatTime(remaining)}` : "0:00";
        }
      }
    };

    lastTextSecRef.current = -1;
    lastDurSecRef.current = -1;
    paint(audioEngine.getCurrentTime(), audioEngine.getDuration());

    return audioEngine.subscribeTime((cur, dur) => {
      if (!draggingSeekRef.current) {
        paint(cur, dur);
      }
    });
  }, [currentTrack?.id, currentTrack?.durationSec]);

  useEffect(() => {
    lastScrolledLineRef.current = -1;
    scrollRef.current?.scrollTo({ top: 0 });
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
    if (mode !== "lyrics" || activeIndex < 0 || activeIndex === lastScrolledLineRef.current) return;
    lastScrolledLineRef.current = activeIndex;
    const container = scrollRef.current;
    const lineEl = lineRefs.current[activeIndex];
    if (!container || !lineEl) return;

    const containerRect = container.getBoundingClientRect();
    const lineRect = lineEl.getBoundingClientRect();
    const offset = lineRect.top - containerRect.top + container.scrollTop;
    const targetTop = offset - container.clientHeight * 0.34 + lineRect.height / 2;
    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
    container.scrollTo({
      top: Math.min(maxTop, Math.max(0, targetTop)),
      behavior: "smooth",
    });
  }, [activeIndex, mode]);

  const previewSeekAt = (clientX: number) => {
    const bar = barRef.current;
    const dur = durationRef.current;
    if (!bar || dur <= 0) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const target = ratio * dur;
    dragSeekSecRef.current = target;
    if (fillRef.current) fillRef.current.style.transform = `scaleX(${ratio})`;
    const secInt = Math.floor(target);
    const durInt = Math.floor(dur);
    if (elapsedTextRef.current) elapsedTextRef.current.textContent = formatTime(secInt);
    if (remainTextRef.current) {
      remainTextRef.current.textContent = `-${formatTime(Math.max(0, durInt - secInt))}`;
    }
  };

  const setVolumeFromX = (clientX: number) => {
    const bar = volBarRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    setVolume(ratio);
  };

  const upcomingTracks = queueIndex >= 0 ? queue.slice(queueIndex + 1) : [];

  return (
    <div
      role="dialog"
      aria-label="Now Playing"
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[var(--bg-main)] text-white lg:hidden"
    >
      {currentTrack && (
        <img
          src={currentTrack.thumbnailUrl}
          alt=""
          aria-hidden="true"
          onError={handleCoverError}
          style={{
            opacity: 0.72,
            filter: "blur(42px) saturate(1.45)",
          }}
          className={`muze-ambient-base pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover ${
            isPlaying ? "" : "muze-ambient-paused"
          }`}
        />
      )}
      {currentTrack && !reduceGlass && (
        <img
          src={currentTrack.thumbnailUrl}
          alt=""
          aria-hidden="true"
          onError={handleCoverError}
          style={{
            opacity: 0.5,
            filter: "blur(48px) saturate(1.4)",
          }}
          className={`muze-ambient-orbit-a pointer-events-none absolute -top-[20vmax] -left-[18vmax] h-[95vmax] w-[95vmax] max-w-none rounded-full object-cover ${
            isPlaying ? "" : "muze-ambient-paused"
          }`}
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-black/40 to-black/72"
      />

      <div
        onPointerDown={(e) => {
          dragDismissStartYRef.current = e.clientY;
        }}
        onPointerUp={(e) => {
          const startY = dragDismissStartYRef.current;
          dragDismissStartYRef.current = null;
          if (startY !== null && e.clientY - startY > 48) {
            setFullscreenLyricsOpen(false);
          }
        }}
        className="relative z-10 flex shrink-0 flex-col items-center pt-3 pb-1"
      >
        <button
          type="button"
          onClick={() => setFullscreenLyricsOpen(false)}
          aria-label="Close Now Playing"
          className="flex h-6 w-24 items-center justify-center"
        >
          <span className="h-1 w-10 rounded-full bg-white/35" />
        </button>
      </div>

      {mode !== "cover" && currentTrack && (
        <header className="relative z-10 flex shrink-0 items-center justify-between gap-3 px-6 pt-1 pb-3">
          <button
            type="button"
            onClick={() => setMode("cover")}
            className="flex min-w-0 items-center gap-3 text-left"
          >
            <img
              src={currentTrack.thumbnailUrl}
              alt={currentTrack.title}
              width={48}
              height={48}
              onError={handleCoverError}
              className="h-12 w-12 shrink-0 rounded-lg object-cover shadow-md"
            />
            <div className="min-w-0">
              <div className="truncate text-[15px] font-semibold text-white">
                {currentTrack.title}
              </div>
              <div className="truncate text-[13px] text-white/65">
                {currentTrack.artist}
              </div>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => toggleLike(currentTrack)}
              aria-label={isLiked ? "Remove from Liked songs" : "Add to Liked songs"}
              className={`flex h-9 w-9 items-center justify-center rounded-full bg-white/12 transition-colors ${
                isLiked ? "text-[var(--primary)]" : "text-white/85 hover:text-white"
              }`}
            >
              <HeartIcon className="h-4 w-4" filled={isLiked} />
            </button>
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/12 text-white/85">
              <AddToPlaylistButton track={currentTrack} />
            </div>
            <button
              type="button"
              onClick={() => setFullscreenLyricsOpen(false)}
              aria-label="Close player"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/12 text-white/85 hover:text-white"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        </header>
      )}

      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        {mode === "lyrics" && (
          <div
            ref={scrollRef}
            style={{
              WebkitMaskImage:
                "linear-gradient(180deg, transparent 0%, #000 13%, #000 84%, transparent 100%)",
              maskImage:
                "linear-gradient(180deg, transparent 0%, #000 13%, #000 84%, transparent 100%)",
            }}
            className="min-h-0 flex-1 overflow-y-auto px-6 py-8"
          >
            <div className="flex flex-col gap-5 pb-16">
              {!currentTrack && (
                <p className="text-base text-white/65">Play a track to see lyrics.</p>
              )}
              {currentTrack && lyricsLoading && <LyricsSkeleton variant="fullscreen" />}
              {currentTrack && !lyricsLoading && !lyrics && (
                <div className="flex flex-col items-start gap-2 pt-8">
                  <p className="text-lg font-semibold text-white/80">No lyrics available</p>
                  <button
                    type="button"
                    onClick={() => setMode("cover")}
                    className="text-sm font-medium text-[var(--primary)]"
                  >
                    Show album artwork
                  </button>
                </div>
              )}
              {lyrics &&
                lyrics.lines.map((line, idx) => {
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
                          ? "text-[26px] font-bold leading-[1.24] text-white opacity-100"
                          : `text-[22px] font-bold leading-[1.3] text-white ${
                              lyrics.syncType === "plain" ? "opacity-80" : mobileLyricDepth(distance)
                            }`
                      }`}
                    >
                      {hasWords && line.words ? (
                        <SyncedLineWords words={line.words} emphasis="fullscreen" />
                      ) : (
                        <span>{line.text || "..."}</span>
                      )}
                    </button>
                  );
                })}
            </div>
          </div>
        )}

        {mode === "cover" && currentTrack && (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 px-7 py-2">
            <div className="flex w-full items-center justify-center">
              <img
                src={currentTrack.thumbnailUrl}
                alt={currentTrack.title}
                onError={handleCoverError}
                className={`aspect-square w-[min(300px,76vw)] rounded-2xl object-cover shadow-[0_20px_50px_rgba(0,0,0,0.45)] transition-transform duration-300 ${
                  isPlaying ? "scale-100" : "scale-[0.9]"
                }`}
              />
            </div>

            <div className="flex w-full items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-xl font-bold tracking-[-0.02em] text-white">
                  {currentTrack.title}
                </div>
                <div className="mt-0.5 truncate text-sm text-white/70">
                  {currentTrack.artist}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => toggleLike(currentTrack)}
                  aria-label={isLiked ? "Remove from Liked songs" : "Add to Liked songs"}
                  className={`flex h-9 w-9 items-center justify-center rounded-full bg-white/12 transition-colors ${
                    isLiked ? "text-[var(--primary)]" : "text-white/85"
                  }`}
                >
                  <HeartIcon className="h-4 w-4" filled={isLiked} />
                </button>
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/12 text-white/85">
                  <AddToPlaylistButton track={currentTrack} />
                </div>
              </div>
            </div>
          </div>
        )}

        {mode === "queue" && (
          <div className="flex min-h-0 flex-1 flex-col px-6 pt-1 pb-3">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-white">Playing Next</span>
                <span className="font-mono text-xs tabular-nums text-white/55">
                  {upcomingTracks.length}
                </span>
              </div>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={toggleShuffle}
                  aria-label="Toggle shuffle"
                  className={`transition-colors ${shuffle ? "text-[var(--primary)]" : "text-white/65"}`}
                >
                  <ShuffleIcon className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={cycleRepeat}
                  aria-label={`Repeat mode: ${repeat}`}
                  className={`flex items-center gap-0.5 transition-colors ${
                    repeat !== "off" ? "text-[var(--primary)]" : "text-white/65"
                  }`}
                >
                  <RepeatIcon className="h-4 w-4" />
                  {repeat === "one" && <span className="text-[10px] font-bold">1</span>}
                </button>
                {upcomingTracks.length > 0 && (
                  <button
                    type="button"
                    onClick={clearUpcomingQueue}
                    className="text-xs font-medium text-white/65 hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {upcomingTracks.length === 0 ? (
                <p className="pt-8 text-sm text-white/60">No upcoming tracks in queue.</p>
              ) : (
                upcomingTracks.map((track, idx) => (
                  <div key={`${track.id}-${idx}`}>
                    {manualQueueCount > 0 && idx === 0 && (
                      <div className="pt-1 pb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--primary)]">
                        Next in queue
                      </div>
                    )}
                    {manualQueueCount > 0 && idx === manualQueueCount && (
                      <div className="pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-white/55">
                        {queueContext?.name ? `Next from ${queueContext.name}` : "Next up"}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => playQueueIndex(queueIndex + 1 + idx)}
                      className="flex w-full items-center gap-3 rounded-lg py-1.5 text-left active:bg-white/10"
                    >
                      <img
                        src={track.thumbnailUrl}
                        alt={track.title}
                        width={42}
                        height={42}
                        loading="lazy"
                        onError={handleCoverError}
                        className="h-[42px] w-[42px] shrink-0 rounded-md object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-white">{track.title}</div>
                        <div className="truncate text-xs text-white/60">{track.artist}</div>
                      </div>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      <div className="relative z-10 flex shrink-0 flex-col gap-5 px-6 pt-3 pb-[max(24px,env(safe-area-inset-bottom))]">
        <div className="flex flex-col gap-2">
          <div
            ref={barRef}
            role="slider"
            tabIndex={0}
            aria-label="Playback progress"
            aria-valuemin={0}
            aria-valuemax={Math.round(durationRef.current)}
            onPointerDown={(e) => {
              if (durationRef.current <= 0) return;
              draggingSeekRef.current = true;
              previewSeekAt(e.clientX);
              const onMove = (ev: PointerEvent) => previewSeekAt(ev.clientX);
              const onUp = () => {
                draggingSeekRef.current = false;
                audioEngine.seek(dragSeekSecRef.current);
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
              };
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", onUp);
              window.addEventListener("pointercancel", onUp);
            }}
            className="relative h-[5px] w-full cursor-pointer overflow-hidden rounded-full bg-white/25"
          >
            <div
              ref={fillRef}
              className="h-full w-full origin-left rounded-full bg-white/90 will-change-transform"
              style={{ transform: "scaleX(0)" }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-medium tabular-nums text-white/65">
            <span ref={elapsedTextRef}>0:00</span>
            <span ref={remainTextRef}>0:00</span>
          </div>
        </div>

        <div className="flex items-center justify-center gap-12 text-white">
          <button
            type="button"
            onClick={() => audioEngine.restartOrPrev()}
            disabled={!currentTrack}
            aria-label="Previous track"
            className="p-2 transition-transform active:scale-90 disabled:opacity-40"
          >
            <PrevIcon className="h-8 w-8" />
          </button>
          <button
            type="button"
            onClick={togglePlay}
            disabled={!currentTrack}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="flex h-14 w-14 items-center justify-center transition-transform active:scale-90 disabled:opacity-40"
          >
            {isLoading ? (
              <span className="h-7 w-7 animate-spin rounded-full border-[2.5px] border-white border-t-transparent" />
            ) : isPlaying ? (
              <PauseIcon className="h-11 w-11" />
            ) : (
              <PlayIcon className="ml-0.5 h-11 w-11" />
            )}
          </button>
          <button
            type="button"
            onClick={nextTrack}
            disabled={!currentTrack}
            aria-label="Next track"
            className="p-2 transition-transform active:scale-90 disabled:opacity-40"
          >
            <NextIcon className="h-8 w-8" />
          </button>
        </div>

        <div className="flex items-center gap-3 text-white/65">
          <button
            type="button"
            onClick={() => setVolume(volume > 0 ? 0 : 0.75)}
            aria-label={volume === 0 ? "Unmute" : "Mute"}
            className="shrink-0"
          >
            {volume === 0 ? (
              <VolumeMuteIcon className="h-4 w-4" />
            ) : (
              <VolumeIcon className="h-4 w-4" />
            )}
          </button>
          <div
            ref={volBarRef}
            role="slider"
            tabIndex={0}
            aria-label="Volume"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(volume * 100)}
            onPointerDown={(e) => {
              setVolumeFromX(e.clientX);
              const onMove = (ev: PointerEvent) => setVolumeFromX(ev.clientX);
              const onUp = () => {
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
              };
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", onUp);
              window.addEventListener("pointercancel", onUp);
            }}
            className="relative h-[5px] flex-1 cursor-pointer overflow-hidden rounded-full bg-white/25"
          >
            <div
              className="h-full rounded-full bg-white/90"
              style={{ width: `${Math.round(volume * 100)}%` }}
            />
          </div>
          <VolumeHighIcon className="h-4 w-4 shrink-0" />
        </div>

        <div className="flex items-center justify-around pt-1">
          <button
            type="button"
            onClick={() => setMode((m) => (m === "lyrics" ? "cover" : "lyrics"))}
            aria-label="Toggle lyrics"
            className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
              mode === "lyrics" ? "bg-white/90 text-black" : "text-white/70 hover:text-white"
            }`}
          >
            <LyricsQuoteIcon className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => setMode("cover")}
            aria-label="Album artwork view"
            className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
              mode === "cover" ? "bg-white/90 text-black" : "text-white/70 hover:text-white"
            }`}
          >
            <CoverBgIcon className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => setMode((m) => (m === "queue" ? "cover" : "queue"))}
            aria-label="Toggle Up Next queue"
            className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
              mode === "queue" ? "bg-white/90 text-black" : "text-white/70 hover:text-white"
            }`}
          >
            <QueueListIcon className="h-[18px] w-[18px]" />
          </button>
        </div>
      </div>
    </div>
  );
}
