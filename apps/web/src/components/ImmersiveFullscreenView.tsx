import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { findActiveLineIndex, formatTime } from "@muze/core";
import {
  CoverBgIcon,
  FullscreenExitIcon,
  HeadphonesLyricsIcon,
  HeartIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  RepeatIcon,
  ShuffleIcon,
  VideoBgIcon,
  VolumeIcon,
  VolumeMuteIcon,
} from "./Icons.tsx";
import { LyricsSkeleton } from "./Skeletons.tsx";
import { SyncedLineWords } from "./SyncedLineWords.tsx";
import {
  getTrackMusicVideo,
  getVideoStreamUrl,
  trackMusicVideoQueryKey,
  warmTrackMusicVideo,
} from "../lib/api.ts";
import { audioEngine } from "../lib/audio.ts";
import { handleCoverError } from "../lib/cover.ts";
import { PROVIDER_LABELS, useTrackLyrics } from "../lib/useLyrics.ts";
import { usePlayerStore } from "../store/player.ts";

function depthClass(distance: number): string {
  if (distance === 0) return "opacity-100 blur-0 scale-100";
  if (distance === 1) return "opacity-48 blur-[0.5px] scale-[0.985] hover:opacity-85 hover:blur-0";
  if (distance === 2) return "opacity-30 blur-[1px] scale-[0.98] hover:opacity-85 hover:blur-0";
  return "opacity-18 blur-[1.5px] scale-[0.975] hover:opacity-85 hover:blur-0";
}

function syncLabel(syncType: "word" | "line" | "plain"): string {
  if (syncType === "word") return "Word sync";
  if (syncType === "line") return "Line sync";
  return "Plain";
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

export function ImmersiveFullscreenView() {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const volume = usePlayerStore((s) => s.volume);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeat = usePlayerStore((s) => s.repeat);
  const reduceGlass = usePlayerStore((s) => s.reduceGlass);
  const fullscreenBgMode = usePlayerStore((s) => s.fullscreenBgMode);
  const isLiked = usePlayerStore((s) =>
    s.currentTrack ? s.likedTracks.some((t) => t.id === s.currentTrack?.id) : false,
  );

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const setFullscreenBgMode = usePlayerStore((s) => s.setFullscreenBgMode);
  const setImmersiveFullscreenOpen = usePlayerStore((s) => s.setImmersiveFullscreenOpen);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [showLyrics, setShowLyrics] = useState(true);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [windowActive, setWindowActive] = useState(
    () => typeof document === "undefined" || (!document.hidden && document.hasFocus()),
  );

  useEffect(() => {
    const sync = () => setWindowActive(!document.hidden && document.hasFocus());
    window.addEventListener("blur", sync);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("blur", sync);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastAudioSecRef = useRef(0);
  const didInitialSeekRef = useRef(false);
  const queryClient = useQueryClient();

  const fillRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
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

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastScrolledLineRef = useRef(-1);

  const hideTimerRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const enteredNativeFsRef = useRef(
    typeof document !== "undefined" && Boolean(document.fullscreenElement),
  );

  const wantsVideo = fullscreenBgMode === "video" && !reduceGlass;

  const { data: lyrics, isLoading: lyricsLoading } = useTrackLyrics(currentTrack);
  const { data: mv } = useQuery({
    queryKey: currentTrack ? trackMusicVideoQueryKey(currentTrack) : ["track-mv", null],
    queryFn: () => getTrackMusicVideo(currentTrack!),
    enabled: Boolean(currentTrack) && wantsVideo,
    staleTime: 1000 * 60 * 30,
  });
  const hasLyricsStage = Boolean(currentTrack) && showLyrics && (lyricsLoading || Boolean(lyrics));
  const mvActive = Boolean(currentTrack && wantsVideo && mv?.videoId && !videoFailed && videoReady);
  const ambientPaused = !isPlaying || mvActive || !windowActive;

  useEffect(() => {
    setVideoReady(false);
    setVideoFailed(false);
    didInitialSeekRef.current = false;
  }, [currentTrack?.id, mv?.videoId, wantsVideo]);

  useEffect(() => {
    if (!wantsVideo) return;
    const nextUp = queueIndex >= 0 ? queue[queueIndex + 1] : undefined;
    if (nextUp) {
      warmTrackMusicVideo(queryClient, nextUp);
    }
  }, [wantsVideo, queue, queueIndex, queryClient]);

  const markVideoReady = useCallback(() => {
    const video = videoRef.current;
    if (!video || videoReady) return;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const pos = audioEngine.getCurrentTime();
    if (!didInitialSeekRef.current && pos > 0.5) {
      didInitialSeekRef.current = true;
      video.currentTime = dur > 0 ? pos % dur : pos;
    }
    setVideoReady(true);
    if (usePlayerStore.getState().isPlaying) {
      void video.play().catch(() => {});
    }
  }, [videoReady]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !mv?.videoId || !wantsVideo || videoFailed) return;
    if (isPlaying && windowActive) {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      const pos = audioEngine.getCurrentTime();
      if (Math.abs((video.currentTime || 0) - (dur > 0 ? pos % dur : pos)) > 1.5) {
        video.currentTime = dur > 0 ? pos % dur : pos;
      }
      void video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [isPlaying, windowActive, mv?.videoId, wantsVideo, videoFailed]);

  useEffect(() => {
    lastAudioSecRef.current = audioEngine.getCurrentTime();
    return audioEngine.subscribeTime((currentSec) => {
      const prev = lastAudioSecRef.current;
      lastAudioSecRef.current = currentSec;
      const video = videoRef.current;
      if (!video || !videoReady) return;
      if (Math.abs(currentSec - prev) > 1.5) {
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        video.currentTime = dur > 0 ? currentSec % dur : currentSec;
      }
    });
  }, [videoReady, mv?.videoId]);

  const scheduleHide = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      if (!draggingRef.current) {
        setControlsVisible(false);
      }
    }, 2500);
  }, []);

  const wakeControls = useCallback(() => {
    setControlsVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  useEffect(() => {
    scheduleHide();
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, [scheduleHide]);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (document.fullscreenElement) {
        enteredNativeFsRef.current = true;
      } else if (enteredNativeFsRef.current) {
        setImmersiveFullscreenOpen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, [setImmersiveFullscreenOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      wakeControls();
      if (isEditableElement(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === "l") {
        e.preventDefault();
        setShowLyrics((v) => !v);
      } else if (e.key.toLowerCase() === "b" && !reduceGlass) {
        e.preventDefault();
        setFullscreenBgMode(fullscreenBgMode === "video" ? "cover" : "video");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [wakeControls, reduceGlass, fullscreenBgMode, setFullscreenBgMode]);

  useEffect(() => {
    lastCurSecRef.current = -1;
    lastDurSecRef.current = -1;
    return audioEngine.subscribeTime((current, duration) => {
      currentSecRef.current = current;
      durationRef.current = duration;
      if (!draggingRef.current) {
        const pct = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;
        if (fillRef.current) fillRef.current.style.width = `${pct}%`;
        if (knobRef.current) knobRef.current.style.left = `${pct}%`;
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
  }, [currentTrack?.id]);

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
    if (!hasLyricsStage || activeIndex < 0 || activeIndex === lastScrolledLineRef.current) return;
    lastScrolledLineRef.current = activeIndex;
    const container = scrollContainerRef.current;
    const lineEl = lineRefs.current[activeIndex];
    if (!container || !lineEl) return;

    const containerRect = container.getBoundingClientRect();
    const lineRect = lineEl.getBoundingClientRect();
    const currentOffset = lineRect.top - containerRect.top + container.scrollTop;
    const targetTop = currentOffset - container.clientHeight * 0.44 + lineRect.height / 2;
    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
    container.scrollTo({
      top: Math.min(maxTop, Math.max(0, targetTop)),
      behavior: "smooth",
    });
  }, [activeIndex, hasLyricsStage]);

  const handlePointerMove = (clientX: number, clientY: number) => {
    const prev = lastPointerRef.current;
    if (prev && Math.abs(clientX - prev.x) <= 2 && Math.abs(clientY - prev.y) <= 2) {
      return;
    }
    lastPointerRef.current = { x: clientX, y: clientY };
    wakeControls();
  };

  const previewSeekFromClientX = (clientX: number) => {
    const bar = barRef.current;
    if (!bar || durationRef.current <= 0) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const sec = ratio * durationRef.current;
    dragSeekSecRef.current = sec;
    const pct = ratio * 100;
    if (fillRef.current) fillRef.current.style.width = `${pct}%`;
    if (knobRef.current) knobRef.current.style.left = `${pct}%`;
    if (currentTextRef.current) currentTextRef.current.textContent = formatTime(sec);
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

  const chromeVisibilityClass = controlsVisible
    ? "opacity-100 translate-y-0"
    : "pointer-events-none translate-y-1 opacity-0";

  return (
    <div
      role="dialog"
      aria-label="Fullscreen player"
      onPointerMove={(e) => handlePointerMove(e.clientX, e.clientY)}
      onPointerDown={wakeControls}
      onTouchStart={wakeControls}
      className={`muze-cinema fixed inset-0 z-[60] flex flex-col overflow-clip bg-[var(--bg-main)] ${
        controlsVisible ? "" : "cursor-none"
      }`}
    >
      {currentTrack && (
        <img
          src={currentTrack.thumbnailUrl}
          alt=""
          aria-hidden="true"
          onError={handleCoverError}
          className={`muze-ambient-base pointer-events-none absolute inset-0 h-full w-full object-cover opacity-90 blur-[48px] saturate-150 ${
            ambientPaused ? "muze-ambient-paused" : ""
          }`}
        />
      )}
      {currentTrack && !reduceGlass && !mvActive && (
        <>
          <img
            src={currentTrack.thumbnailUrl}
            alt=""
            aria-hidden="true"
            onError={handleCoverError}
            className={`muze-ambient-orbit-a pointer-events-none absolute -top-[22vmax] -left-[18vmax] h-[110vmax] w-[110vmax] max-w-none rounded-full object-cover opacity-70 blur-[68px] saturate-[1.85] contrast-125 ${
              isPlaying ? "" : "muze-ambient-paused"
            }`}
          />
          <img
            src={currentTrack.thumbnailUrl}
            alt=""
            aria-hidden="true"
            onError={handleCoverError}
            className={`muze-ambient-orbit-b pointer-events-none absolute -right-[18vmax] -bottom-[22vmax] h-[100vmax] w-[100vmax] max-w-none rounded-full object-cover opacity-55 blur-[76px] saturate-[1.75] ${
              isPlaying ? "" : "muze-ambient-paused"
            }`}
          />
        </>
      )}
      {currentTrack && wantsVideo && mv?.videoId && !videoFailed && (
        <video
          ref={(node) => {
            if (!node && videoRef.current) {
              videoRef.current.pause();
              videoRef.current.removeAttribute("src");
              videoRef.current.load();
            }
            videoRef.current = node;
          }}
          src={getVideoStreamUrl(mv.videoId)}
          muted
          playsInline
          loop
          preload="auto"
          aria-hidden="true"
          onLoadedMetadata={() => {
            const video = videoRef.current;
            if (!video || didInitialSeekRef.current) return;
            didInitialSeekRef.current = true;
            const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
            const pos = audioEngine.getCurrentTime();
            if (pos > 0.5) {
              video.currentTime = dur > 0 ? pos % dur : pos;
            }
          }}
          onLoadedData={markVideoReady}
          onCanPlay={markVideoReady}
          onError={() => {
            setVideoReady(false);
            setVideoFailed(true);
          }}
          className={`pointer-events-none absolute inset-0 h-full w-full scale-[1.03] object-cover blur-[6px] saturate-[1.15] transition-opacity duration-500 ease-out ${
            videoReady ? "opacity-100" : "opacity-0"
          }`}
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[var(--immersive-scrim)]"
      />
      <div
        aria-hidden="true"
        style={{
          background:
            "radial-gradient(circle at 50% 45%, transparent 42%, var(--immersive-vignette) 100%)",
        }}
        className="pointer-events-none absolute inset-0"
      />

      <div
        className={`fixed top-6 right-7 z-20 flex items-center gap-2 transition-all duration-300 ease-out ${
          controlsVisible ? "opacity-100 translate-y-0" : "pointer-events-none -translate-y-1 opacity-0"
        }`}
      >
        <button
          type="button"
          onClick={() => setFullscreenBgMode(fullscreenBgMode === "video" ? "cover" : "video")}
          disabled={!currentTrack || reduceGlass}
          aria-label={
            fullscreenBgMode === "video"
              ? "Switch fullscreen background to motion cover"
              : "Switch fullscreen background to music video"
          }
          aria-pressed={fullscreenBgMode === "cover"}
          title={
            reduceGlass
              ? "Disabled while Reduce glass is on"
              : fullscreenBgMode === "video"
                ? "Background: MV (press B for motion cover)"
                : "Background: Motion cover (press B for MV)"
          }
          className="flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--raise)] hover:text-[var(--text-primary)]"
        >
          {fullscreenBgMode === "video" ? (
            <>
              <VideoBgIcon className="h-4 w-4 text-[var(--primary)]" />
              <span>MV</span>
            </>
          ) : (
            <>
              <CoverBgIcon className="h-4 w-4 text-[var(--primary)]" />
              <span>Cover</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={() => setShowLyrics((v) => !v)}
          disabled={!currentTrack}
          aria-label={showLyrics ? "Hide lyrics" : "Show lyrics"}
          aria-pressed={showLyrics}
          title="Toggle lyrics (L)"
          className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-[var(--raise)] ${
            showLyrics ? "text-[var(--primary)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <HeadphonesLyricsIcon className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={() => setImmersiveFullscreenOpen(false)}
          aria-label="Exit fullscreen"
          title="Exit fullscreen (Esc)"
          className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--raise)] hover:text-[var(--text-primary)]"
        >
          <FullscreenExitIcon className="h-[18px] w-[18px]" />
        </button>
      </div>

      {!currentTrack ? (
        <div className="relative z-10 flex flex-1 flex-col items-center justify-center gap-4 px-8">
          <p className="text-base text-[var(--text-secondary)]">No song is playing right now.</p>
          <button
            type="button"
            onClick={() => setImmersiveFullscreenOpen(false)}
            className="muze-btn-primary rounded-full px-5 py-2 text-sm font-semibold"
          >
            Exit fullscreen
          </button>
        </div>
      ) : (
        <div
          className={
            hasLyricsStage
              ? "relative z-10 mx-auto grid h-full w-full max-w-[1360px] grid-cols-1 items-center gap-8 px-8 py-12 md:px-14 lg:grid-cols-[minmax(300px,42%)_1fr] lg:gap-16 lg:px-20"
              : "relative z-10 mx-auto flex h-full w-full max-w-[440px] flex-col items-center justify-center px-8 py-12"
          }
        >
          <div
            className={`flex w-full flex-col items-center ${
              hasLyricsStage ? "mx-auto max-w-[360px] lg:mx-0" : "max-w-[420px]"
            }`}
          >
            <img
              src={currentTrack.thumbnailUrl}
              alt={currentTrack.title}
              width={420}
              height={420}
              onError={handleCoverError}
              style={{ boxShadow: "var(--cover-edge), var(--immersive-cover-shadow)" }}
              className="aspect-square w-full rounded-2xl object-cover"
            />

            <div className="mt-6 w-full min-w-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="truncate text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
                    {currentTrack.title}
                  </h1>
                  <p className="mt-1 truncate text-sm font-medium text-[var(--text-secondary)]">
                    {currentTrack.artist}
                    {currentTrack.album ? ` · ${currentTrack.album}` : ""}
                  </p>
                  {showLyrics && !lyricsLoading && !lyrics && (
                    <p className="mt-1.5 text-xs text-[var(--text-secondary)]/80">
                      No lyrics available for this track.
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => toggleLike(currentTrack)}
                  aria-label={isLiked ? "Remove from liked songs" : "Add to liked songs"}
                  className={`mt-1 shrink-0 p-1.5 transition-all duration-300 ${
                    controlsVisible
                      ? "opacity-100"
                      : "pointer-events-none opacity-0"
                  } ${
                    isLiked
                      ? "text-[var(--primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <HeartIcon className="h-5 w-5" filled={isLiked} />
                </button>
              </div>

              <div className="mt-5 flex w-full items-center gap-3 text-xs tabular-nums text-[var(--text-secondary)]">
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
                    wakeControls();
                    if (e.key === "ArrowRight") {
                      e.preventDefault();
                      audioEngine.seek(currentSecRef.current + 5);
                    } else if (e.key === "ArrowLeft") {
                      e.preventDefault();
                      audioEngine.seek(currentSecRef.current - 5);
                    }
                  }}
                  onPointerDown={(e) => {
                    wakeControls();
                    if (durationRef.current <= 0) return;
                    draggingRef.current = true;
                    previewSeekFromClientX(e.clientX);
                    const onMove = (ev: PointerEvent) => previewSeekFromClientX(ev.clientX);
                    const onUp = () => {
                      draggingRef.current = false;
                      audioEngine.seek(dragSeekSecRef.current);
                      wakeControls();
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
                  className={`muze-groove relative flex-1 cursor-pointer rounded-[3px] transition-all duration-300 ${
                    controlsVisible ? "h-[5px]" : "h-[3px]"
                  }`}
                >
                  <div
                    ref={fillRef}
                    className="h-full rounded-[3px] bg-[var(--primary)]"
                    style={{ width: "0%" }}
                  />
                  <div
                    ref={knobRef}
                    className={`muze-knob pointer-events-none absolute top-1/2 h-[13px] w-[13px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity duration-300 ${
                      controlsVisible ? "opacity-100" : "opacity-0"
                    }`}
                    style={{ left: "0%" }}
                  />
                </div>
                <span ref={durationTextRef} className="w-9">
                  0:00
                </span>
              </div>

              <div
                className={`mt-5 flex items-center justify-center gap-6 text-[var(--text-secondary)] transition-all duration-300 ease-out ${chromeVisibilityClass}`}
              >
                <button
                  type="button"
                  onClick={toggleShuffle}
                  aria-label="Toggle shuffle"
                  aria-pressed={shuffle}
                  className={`transition-colors ${
                    shuffle ? "text-[var(--primary)]" : "hover:text-[var(--text-primary)]"
                  }`}
                >
                  <ShuffleIcon className="h-[18px] w-[18px]" />
                </button>
                <button
                  type="button"
                  onClick={() => audioEngine.restartOrPrev()}
                  aria-label="Previous track"
                  className="transition-colors hover:text-[var(--text-primary)]"
                >
                  <PrevIcon />
                </button>
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? "Pause" : "Play"}
                  className="muze-btn-primary flex h-11 w-11 items-center justify-center rounded-full active:scale-95"
                >
                  {isPlaying ? <PauseIcon /> : <PlayIcon />}
                </button>
                <button
                  type="button"
                  onClick={nextTrack}
                  aria-label="Next track"
                  className="transition-colors hover:text-[var(--text-primary)]"
                >
                  <NextIcon />
                </button>
                <button
                  type="button"
                  onClick={cycleRepeat}
                  aria-label={`Repeat mode: ${repeat}`}
                  className={`flex items-center gap-0.5 text-xs font-semibold transition-colors ${
                    repeat !== "off" ? "text-[var(--primary)]" : "hover:text-[var(--text-primary)]"
                  }`}
                >
                  <RepeatIcon className="h-[18px] w-[18px]" />
                  {repeat === "one" && <span className="text-[10px]">1</span>}
                </button>
              </div>
            </div>
          </div>

          {hasLyricsStage && (
            <div
              ref={scrollContainerRef}
              className="muze-lyrics-scroll relative h-[55vh] min-h-0 overflow-y-auto pr-2 lg:h-[78vh]"
            >
              <div className="flex flex-col gap-6 py-[24vh]">
                {lyricsLoading && <LyricsSkeleton variant="cinema" />}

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
                              ? "scale-100 text-[28px] font-bold leading-[1.22] text-[var(--text-primary)] opacity-100 blur-0 md:text-[36px] lg:text-[42px]"
                              : `text-[22px] font-semibold leading-[1.32] text-[var(--text-primary)] md:text-[26px] lg:text-[30px] ${
                                  lyrics.syncType === "plain"
                                    ? "scale-100 opacity-85 blur-0"
                                    : depthClass(distance)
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

                    <div className="pt-4 text-xs text-[var(--text-secondary)]">
                      Lyrics: {PROVIDER_LABELS[lyrics.provider]} · {syncLabel(lyrics.syncType)}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          <div
            className={`fixed right-7 bottom-6 z-20 flex items-center gap-2.5 text-[var(--text-secondary)] transition-all duration-300 ease-out ${chromeVisibilityClass}`}
          >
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
                wakeControls();
                if (e.key === "ArrowRight") {
                  e.preventDefault();
                  setVolume(volume + 0.05);
                } else if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  setVolume(volume - 0.05);
                }
              }}
              onPointerDown={(e) => {
                wakeControls();
                draggingRef.current = true;
                volumeFromClientX(e.clientX);
                const onMove = (ev: PointerEvent) => volumeFromClientX(ev.clientX);
                const onUp = () => {
                  draggingRef.current = false;
                  wakeControls();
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
              className="muze-groove relative h-[5px] w-24 cursor-pointer rounded-[3px]"
            >
              <div
                className="h-full rounded-[3px] bg-[var(--primary)]"
                style={{ width: `${Math.round(volume * 100)}%` }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
