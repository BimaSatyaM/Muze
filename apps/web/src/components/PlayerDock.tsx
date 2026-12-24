import { lazy, Suspense, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { formatTime } from "@muze/core";
import { warmTrackMusicVideo } from "../lib/api.ts";
import { audioEngine } from "../lib/audio.ts";
import { handleCoverError } from "../lib/cover.ts";
import { resolveActiveSeason, usePlayerStore } from "../store/player.ts";
import { AddToPlaylistButton } from "./AddToPlaylistButton.tsx";

const DockSeasonalPatches = lazy(() =>
  import("./SeasonalEffects.tsx").then((m) => ({ default: m.DockSeasonalPatches })),
);
import {
  FullscreenIcon,
  HeadphonesLyricsIcon,
  HeartIcon,
  NextIcon,
  NowPlayingIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  RepeatIcon,
  ShuffleIcon,
  VolumeIcon,
  VolumeMuteIcon,
} from "./Icons.tsx";

export function PlayerDock() {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const error = usePlayerStore((s) => s.error);
  const volume = usePlayerStore((s) => s.volume);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeat = usePlayerStore((s) => s.repeat);
  const nowPlayingOpen = usePlayerStore((s) => s.nowPlayingOpen);
  const fullscreenLyricsOpen = usePlayerStore((s) => s.fullscreenLyricsOpen);
  const seasonalTheme = usePlayerStore((s) => s.seasonalTheme);
  const activeSeason = resolveActiveSeason(seasonalTheme);
  const isLiked = usePlayerStore((s) =>
    s.currentTrack ? s.likedTracks.some((t) => t.id === s.currentTrack?.id) : false,
  );

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat);
  const setNowPlayingOpen = usePlayerStore((s) => s.setNowPlayingOpen);
  const toggleNowPlaying = usePlayerStore((s) => s.toggleNowPlaying);
  const toggleFullscreenLyrics = usePlayerStore((s) => s.toggleFullscreenLyrics);
  const setFullscreenLyricsOpen = usePlayerStore((s) => s.setFullscreenLyricsOpen);
  const setImmersiveFullscreenOpen = usePlayerStore((s) => s.setImmersiveFullscreenOpen);
  const toggleLike = usePlayerStore((s) => s.toggleLike);

  const fillRef = useRef<HTMLDivElement>(null);
  const mobileFillRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const knobTrackRef = useRef<HTMLDivElement>(null);
  const currentTextRef = useRef<HTMLSpanElement>(null);
  const durationTextRef = useRef<HTMLSpanElement>(null);
  const lastCurSecRef = useRef(-1);
  const lastDurSecRef = useRef(-1);
  const currentSecRef = useRef(0);
  const durationRef = useRef(0);
  const barRef = useRef<HTMLDivElement>(null);
  const volumeBarRef = useRef<HTMLDivElement>(null);
  const prevVolumeRef = useRef(0.75);
  const draggingRef = useRef(false);
  const dragSeekSecRef = useRef(0);

  useEffect(() => {
    return audioEngine.subscribeTime((current, duration) => {
      currentSecRef.current = current;
      durationRef.current = duration;
      if (!draggingRef.current) {
        const ratio = duration > 0 ? Math.min(1, Math.max(0, current / duration)) : 0;
        if (fillRef.current) fillRef.current.style.transform = `scaleX(${ratio})`;
        if (mobileFillRef.current) mobileFillRef.current.style.transform = `scaleX(${ratio})`;
        if (knobTrackRef.current) knobTrackRef.current.style.transform = `translate3d(${ratio * 100}%, 0, 0)`;
        const curWhole = Math.max(0, Math.floor(current));
        if (curWhole !== lastCurSecRef.current) {
          lastCurSecRef.current = curWhole;
          if (currentTextRef.current) currentTextRef.current.textContent = formatTime(current);
        }
      }
      const durWhole = Math.max(0, Math.floor(duration));
      if (durWhole !== lastDurSecRef.current) {
        lastDurSecRef.current = durWhole;
        if (durationTextRef.current) durationTextRef.current.textContent = formatTime(duration);
      }
    });
  }, []);

  const previewSeekFromClientX = (clientX: number) => {
    const bar = barRef.current;
    if (!bar || durationRef.current <= 0) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const sec = ratio * durationRef.current;
    dragSeekSecRef.current = sec;
    if (fillRef.current) fillRef.current.style.transform = `scaleX(${ratio})`;
    if (knobTrackRef.current) knobTrackRef.current.style.transform = `translate3d(${ratio * 100}%, 0, 0)`;
    const curWhole = Math.max(0, Math.floor(sec));
    if (curWhole !== lastCurSecRef.current) {
      lastCurSecRef.current = curWhole;
      if (currentTextRef.current) currentTextRef.current.textContent = formatTime(sec);
    }
  };

  const volumeFromClientX = (clientX: number) => {
    const bar = volumeBarRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    if (ratio > 0) prevVolumeRef.current = ratio;
    setVolume(ratio);
  };

  const toggleMute = () => {
    if (volume > 0) {
      prevVolumeRef.current = volume;
      setVolume(0);
    } else {
      setVolume(prevVolumeRef.current || 0.75);
    }
  };

  const handleOpenNowPlaying = () => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      toggleFullscreenLyrics();
      return;
    }
    if (fullscreenLyricsOpen) {
      setFullscreenLyricsOpen(false);
      setNowPlayingOpen(true);
      return;
    }
    toggleNowPlaying();
  };

  return (
    <footer
      className={`muze-glass fixed right-2.5 left-2.5 z-50 h-[62px] grid-cols-[1fr_auto] items-center gap-2 overflow-hidden rounded-xl px-2.5 md:right-4 md:bottom-5 md:left-4 md:h-[84px] md:grid-cols-[1fr_1.4fr_1fr] md:gap-4 md:rounded-2xl md:px-6 ${
        fullscreenLyricsOpen ? "muze-glass-fullscreen hidden lg:grid" : "grid bottom-[68px]"
      }`}
    >
      {activeSeason && (
        <Suspense fallback={null}>
          <DockSeasonalPatches season={activeSeason} />
        </Suspense>
      )}
      {currentTrack && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-2.5 bottom-0 left-2.5 z-20 h-[2px] overflow-hidden rounded-full bg-[var(--track)] md:hidden"
        >
          <div
            ref={mobileFillRef}
            className="h-full w-full origin-left bg-[var(--primary)] will-change-transform"
            style={{ transform: "scaleX(0)" }}
          />
        </div>
      )}
      <div className="relative z-10 flex min-w-0 items-center gap-1.5 md:gap-3.5">
        {currentTrack ? (
          <>
            <button
              type="button"
              onClick={handleOpenNowPlaying}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left md:flex-initial md:gap-3.5"
              aria-label={`Open Now Playing for ${currentTrack.title}`}
            >
              <img
                src={currentTrack.thumbnailUrl}
                alt={currentTrack.title}
                width={52}
                height={52}
                onError={handleCoverError}
                className="muze-cover-edge h-11 w-11 shrink-0 rounded-md object-cover md:h-[52px] md:w-[52px]"
              />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold leading-tight text-[var(--text-primary)] md:text-sm">
                  {currentTrack.title}
                </div>
                <div className="mt-0.5 truncate text-xs text-[var(--text-secondary)] md:mt-0 md:text-[13px]">
                  {error ?? (isLoading ? "Loading stream..." : currentTrack.artist)}
                </div>
              </div>
            </button>
            <div className="flex shrink-0 items-center gap-0.5 md:ml-1">
              <button
                type="button"
                onClick={() => toggleLike(currentTrack)}
                aria-label={isLiked ? "Remove from liked songs" : "Add to liked songs"}
                className={`flex h-9 w-9 shrink-0 items-center justify-center transition-colors md:h-auto md:w-auto md:p-1.5 ${
                  isLiked
                    ? "text-[var(--primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <HeartIcon className="h-[18px] w-[18px] md:h-4 md:w-4" filled={isLiked} />
              </button>
              <div className="hidden md:block">
                <AddToPlaylistButton track={currentTrack} />
              </div>
            </div>
          </>
        ) : (
          <div className="truncate px-1.5 text-[13px] text-[var(--text-secondary)] md:px-0 md:text-sm">
            Search for a song to start listening
          </div>
        )}
      </div>

      <div
        className={`relative z-10 flex-col items-center gap-2 ${
          currentTrack ? "flex" : "hidden md:flex"
        }`}
      >
        <div className="flex items-center gap-1 text-[var(--text-secondary)] md:gap-5">
          <button
            type="button"
            onClick={toggleShuffle}
            aria-label="Toggle shuffle"
            aria-pressed={shuffle}
            className={`hidden transition-colors md:block ${
              shuffle ? "text-[var(--primary)]" : "hover:text-[var(--text-primary)]"
            }`}
          >
            <ShuffleIcon className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => audioEngine.restartOrPrev()}
            disabled={!currentTrack}
            aria-label="Previous track"
            className="hidden transition-colors hover:text-[var(--text-primary)] md:block"
          >
            <PrevIcon />
          </button>
          <button
            type="button"
            onClick={togglePlay}
            disabled={!currentTrack}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="muze-btn-primary flex h-9 w-9 items-center justify-center rounded-full active:scale-95 md:h-11 md:w-11"
          >
            {isPlaying ? (
              <PauseIcon className="h-[18px] w-[18px] md:h-5 md:w-5" />
            ) : (
              <PlayIcon className="h-[18px] w-[18px] md:h-5 md:w-5" />
            )}
          </button>
          <button
            type="button"
            onClick={nextTrack}
            disabled={!currentTrack}
            aria-label="Next track"
            className="flex h-9 w-9 items-center justify-center transition-colors hover:text-[var(--text-primary)] md:block md:h-auto md:w-auto"
          >
            <NextIcon />
          </button>
          <button
            type="button"
            onClick={cycleRepeat}
            aria-label={`Repeat mode: ${repeat}`}
            className={`hidden text-xs font-semibold transition-colors md:flex md:items-center md:gap-0.5 ${
              repeat !== "off" ? "text-[var(--primary)]" : "hover:text-[var(--text-primary)]"
            }`}
          >
            <RepeatIcon className="h-[18px] w-[18px]" />
            {repeat === "one" && <span className="text-[10px]">1</span>}
          </button>
        </div>

        <div className="hidden w-full items-center gap-3 text-xs tabular-nums text-[var(--text-secondary)] md:flex">
          <span ref={currentTextRef} className="w-9 text-right">
            0:00
          </span>
          <div
            ref={barRef}
            role="slider"
            tabIndex={0}
            aria-label="Playback progress"
            aria-valuemin={0}
            aria-valuemax={Math.round(durationRef.current)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") {
                e.preventDefault();
                audioEngine.seek(currentSecRef.current + 5);
              } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                audioEngine.seek(currentSecRef.current - 5);
              }
            }}
            onPointerDown={(e) => {
              if (durationRef.current <= 0) return;
              draggingRef.current = true;
              previewSeekFromClientX(e.clientX);
              const onMove = (ev: PointerEvent) => previewSeekFromClientX(ev.clientX);
              const onUp = () => {
                draggingRef.current = false;
                audioEngine.seek(dragSeekSecRef.current);
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
                window.removeEventListener("blur", onUp);
              };
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", onUp);
              window.addEventListener("pointercancel", onUp);
              window.addEventListener("blur", onUp);
            }}
            className="muze-groove relative h-[5px] flex-1 cursor-pointer rounded-[3px]"
          >
            <div
              ref={fillRef}
              className="h-full w-full origin-left rounded-[3px] bg-[var(--primary)] will-change-transform"
              style={{ transform: "scaleX(0)" }}
            />
            <div
              ref={knobTrackRef}
              className="pointer-events-none absolute inset-0 will-change-transform"
              style={{ transform: "translate3d(0%, 0, 0)" }}
            >
              <div className="muze-knob absolute top-1/2 left-0 h-[13px] w-[13px] -translate-x-1/2 -translate-y-1/2 rounded-full" />
            </div>
          </div>
          <span ref={durationTextRef} className="w-9">
            0:00
          </span>
        </div>
      </div>

      <div className="relative z-10 hidden items-center justify-end gap-4 text-[var(--text-secondary)] md:flex">
        <button
          type="button"
          onClick={handleOpenNowPlaying}
          data-muze-now-playing-trigger="true"
          aria-label="Now Playing view"
          aria-pressed={nowPlayingOpen && !fullscreenLyricsOpen}
          title="Now Playing view"
          className={`hidden transition-[color,transform] duration-150 active:scale-90 lg:inline-flex ${
            nowPlayingOpen && !fullscreenLyricsOpen
              ? "text-[var(--primary)]"
              : "hover:text-[var(--text-primary)]"
          }`}
        >
          <NowPlayingIcon className="h-[19px] w-[19px]" />
        </button>

        <button
          type="button"
          onClick={toggleFullscreenLyrics}
          aria-label="Fullscreen lyrics"
          aria-pressed={fullscreenLyricsOpen}
          title="Fullscreen lyrics (L)"
          className={`transition-colors ${
            fullscreenLyricsOpen ? "text-[var(--primary)]" : "hover:text-[var(--text-primary)]"
          }`}
        >
          <HeadphonesLyricsIcon className="h-5 w-5" />
        </button>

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
          className="transition-colors hover:text-[var(--text-primary)]"
        >
          <FullscreenIcon className="h-[18px] w-[18px]" />
        </button>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={toggleMute}
            aria-label={volume === 0 ? "Unmute" : "Mute"}
            className="transition-colors hover:text-[var(--text-primary)]"
          >
            {volume === 0 ? (
              <VolumeMuteIcon className="h-[18px] w-[18px]" />
            ) : (
              <VolumeIcon className="h-[18px] w-[18px]" />
            )}
          </button>
          <div
            ref={volumeBarRef}
            role="slider"
            tabIndex={0}
            aria-label="Volume"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(volume * 100)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") {
                e.preventDefault();
                setVolume(volume + 0.05);
              } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                setVolume(volume - 0.05);
              }
            }}
            onPointerDown={(e) => {
              volumeFromClientX(e.clientX);
              const onMove = (ev: PointerEvent) => volumeFromClientX(ev.clientX);
              const onUp = () => {
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
              };
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", onUp);
            }}
            className="muze-groove relative h-[5px] w-24 cursor-pointer rounded-[3px]"
          >
            <div
              className="h-full rounded-[3px] bg-[var(--primary)]"
              style={{ width: `${Math.round(volume * 100)}%` }}
            />
          </div>
        </div>
      </div>
    </footer>
  );
}
