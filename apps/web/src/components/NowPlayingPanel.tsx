import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { findActiveLineIndex, formatTime } from "@muze/core";
import { AddToPlaylistButton } from "./AddToPlaylistButton.tsx";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  EqualizerIcon,
  HeartIcon,
  NowPlayingIcon,
} from "./Icons.tsx";
import { LyricsSkeleton } from "./Skeletons.tsx";
import { SyncedLineWords } from "./SyncedLineWords.tsx";
import { getTrackDetails, prepareTrack } from "../lib/api.ts";
import { audioEngine } from "../lib/audio.ts";
import { handleCoverError } from "../lib/cover.ts";
import { PROVIDER_LABELS, useTrackLyrics } from "../lib/useLyrics.ts";
import { usePlayerStore } from "../store/player.ts";

function compactDepthClass(distance: number): string {
  if (distance === 0) return "opacity-100 blur-0 scale-100";
  if (distance === 1) return "opacity-55 blur-[0.45px] scale-[0.985] hover:opacity-90 hover:blur-0";
  if (distance === 2) return "opacity-35 blur-[0.9px] scale-[0.98] hover:opacity-90 hover:blur-0";
  return "opacity-22 blur-[1.3px] scale-[0.975] hover:opacity-90 hover:blur-0";
}

type GeniePhase = "idle" | "entering" | "exiting";

export function NowPlayingPanel({ open }: { open: boolean }) {
  const [mounted, setMounted] = useState(open);
  const [phase, setPhase] = useState<GeniePhase>("idle");
  const [prevOpen, setPrevOpen] = useState(open);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setMounted(true);
      setPhase("entering");
    } else if (mounted) {
      setPhase("exiting");
    }
  }

  useEffect(() => {
    if (phase === "idle") return;
    const timer = window.setTimeout(() => {
      if (phase === "entering") {
        setPhase("idle");
      } else {
        setMounted(false);
        setPhase("idle");
      }
    }, 420);
    return () => window.clearTimeout(timer);
  }, [phase]);

  if (!mounted) return null;

  return (
    <NowPlayingPanelContent
      phase={phase}
      onAnimationDone={(finished) => {
        if (finished === "entering" && phase === "entering") {
          setPhase("idle");
        } else if (finished === "exiting" && phase === "exiting") {
          setMounted(false);
          setPhase("idle");
        }
      }}
    />
  );
}

function NowPlayingPanelContent({
  phase,
  onAnimationDone,
}: {
  phase: GeniePhase;
  onAnimationDone: (finished: "entering" | "exiting") => void;
}) {
  const asideRef = useRef<HTMLElement | null>(null);
  const contentWrapRef = useRef<HTMLDivElement | null>(null);
  const iconOverlayRef = useRef<HTMLDivElement | null>(null);
  const restingRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const animsRef = useRef<Animation[]>([]);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const manualQueueCount = usePlayerStore((s) => s.manualQueueCount);
  const queueContext = usePlayerStore((s) => s.queueContext);
  const isLiked = usePlayerStore((s) =>
    s.currentTrack ? s.likedTracks.some((t) => t.id === s.currentTrack?.id) : false,
  );
  const playlists = usePlayerStore((s) => s.playlists);

  const setNowPlayingOpen = usePlayerStore((s) => s.setNowPlayingOpen);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const playQueueIndex = usePlayerStore((s) => s.playQueueIndex);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const moveQueueItem = usePlayerStore((s) => s.moveQueueItem);
  const clearUpcomingQueue = usePlayerStore((s) => s.clearUpcomingQueue);
  const setFullscreenLyricsOpen = usePlayerStore((s) => s.setFullscreenLyricsOpen);

  const [bioExpanded, setBioExpanded] = useState(false);
  const [creditsExpanded, setCreditsExpanded] = useState(false);
  const [showAllQueue, setShowAllQueue] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const { data: lyrics, isLoading: lyricsLoading } = useTrackLyrics(currentTrack);
  const { data: trackDetails, isLoading: detailsLoading } = useQuery({
    queryKey: ["track-details", currentTrack?.sourceId, currentTrack?.artist],
    queryFn: () => getTrackDetails(currentTrack!),
    enabled: Boolean(currentTrack),
    staleTime: 1000 * 60 * 30,
  });

  useEffect(() => {
    setBioExpanded(false);
    setCreditsExpanded(false);
    setShowAllQueue(false);
  }, [currentTrack?.id]);

  useEffect(() => {
    if (!lyrics || lyrics.syncType === "plain") {
      setActiveIndex(-1);
      return;
    }
    return audioEngine.subscribeTime((currentSec) => {
      const next = findActiveLineIndex(lyrics.lines, currentSec * 1000);
      setActiveIndex((prev) => (prev === next ? prev : next));
    });
  }, [lyrics]);

  const startIndex = queueIndex >= 0 ? queueIndex : 0;
  const visibleQueue = queue.slice(startIndex);
  const renderedQueue = showAllQueue ? visibleQueue : visibleQueue.slice(0, 25);
  const hasUpcoming = queueIndex >= 0 && queue.length > queueIndex + 1;
  const previewStart = activeIndex > 1 ? activeIndex - 1 : 0;
  const previewLines = lyrics ? lyrics.lines.slice(previewStart, previewStart + 5) : [];

  const resolvedArtistId = currentTrack?.artistId ?? trackDetails?.artistId;
  const visibleCredits = creditsExpanded
    ? (trackDetails?.credits ?? [])
    : (trackDetails?.credits ?? []).slice(0, 3);
  const hasMoreCredits = (trackDetails?.credits.length ?? 0) > 3;

  const activePlaylist = queueContext?.playlistId
    ? playlists.find((p) => p.id === queueContext.playlistId)
    : undefined;
  const headerTitle = activePlaylist
    ? activePlaylist.name
    : (queueContext?.name ?? currentTrack?.album) || "Now playing";
  const headerTo = activePlaylist
    ? `/library?playlist=${encodeURIComponent(activePlaylist.id)}`
    : queueContext?.to
      ? queueContext.to
      : queueContext?.remotePlaylistId
        ? `/playlist/${encodeURIComponent(queueContext.remotePlaylistId)}`
        : queueContext?.albumId
          ? `/album/${encodeURIComponent(queueContext.albumId)}`
          : queueContext?.kind === "liked"
            ? "/library?tab=liked"
            : !queueContext && currentTrack?.album && currentTrack?.albumId
              ? `/album/${encodeURIComponent(currentTrack.albumId)}`
              : undefined;

  const contextLabel =
    activePlaylist || queueContext?.kind === "playlist" || queueContext?.kind === "remote-playlist"
      ? "Playing playlist"
      : queueContext?.kind === "album"
        ? "Playing album"
        : queueContext?.kind === "artist"
          ? "Playing artist"
          : queueContext?.kind === "mix"
            ? "Playing mix"
            : queueContext?.kind === "liked"
              ? "Playing liked songs"
              : !queueContext && currentTrack?.album
                ? "Album"
                : undefined;

  useLayoutEffect(() => {
    const aside = asideRef.current;
    const contentWrap = contentWrapRef.current;
    if (!aside || !contentWrap) return;

    const hadActive = animsRef.current.length > 0;
    const liveRect = hadActive ? aside.getBoundingClientRect() : null;
    for (const anim of animsRef.current) {
      anim.cancel();
    }
    animsRef.current = [];

    if (phase === "idle") {
      return;
    }

    const restingRect =
      hadActive && restingRectRef.current
        ? restingRectRef.current
        : (() => {
            const r = aside.getBoundingClientRect();
            return { left: r.left, top: r.top, width: r.width, height: r.height };
          })();
    if (restingRect.width <= 0 || restingRect.height <= 0) return;
    restingRectRef.current = restingRect;

    if (usePlayerStore.getState().reduceGlass) {
      const fadeAnim = aside.animate(
        phase === "entering" ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }],
        { duration: 120, easing: "ease-out", fill: "both" },
      );
      animsRef.current = [fadeAnim];
      fadeAnim.onfinish = () => onAnimationDone(phase);
      return;
    }

    const triggerRect = document
      .querySelector('[data-muze-now-playing-trigger="true"]')
      ?.getBoundingClientRect();
    const hasTrigger = Boolean(triggerRect && triggerRect.width > 0 && triggerRect.height > 0);
    const buttonSize = 36;
    const buttonLeft = hasTrigger
      ? triggerRect!.left + triggerRect!.width / 2 - buttonSize / 2
      : restingRect.left + restingRect.width / 2 - buttonSize / 2;
    const buttonTop = hasTrigger
      ? triggerRect!.top + triggerRect!.height / 2 - buttonSize / 2
      : restingRect.top + restingRect.height + 18;

    // Pure GPU FLIP: keep DOM layout fixed at restingRect and morph via compositor transform + opacity only
    const btnTx = buttonLeft - restingRect.left;
    const btnTy = buttonTop - restingRect.top;
    const btnSx = buttonSize / restingRect.width;
    const btnSy = buttonSize / restingRect.height;

    const liveT = liveRect
      ? {
          tx: liveRect.left - restingRect.left,
          ty: liveRect.top - restingRect.top,
          sx: Math.max(0.02, liveRect.width / restingRect.width),
          sy: Math.max(0.02, liveRect.height / restingRect.height),
        }
      : null;

    const isEntering = phase === "entering";
    const duration = isEntering ? 360 : 280;
    const easing = isEntering ? "cubic-bezier(0.22, 1, 0.36, 1)" : "cubic-bezier(0.32, 0.72, 0, 1)";

    const startEnter = liveT ?? { tx: btnTx, ty: btnTy, sx: btnSx, sy: btnSy };
    const startExit = liveT ?? { tx: 0, ty: 0, sx: 1, sy: 1 };

    const shellFrames: Keyframe[] = isEntering
      ? [
          {
            transform: `translate3d(${startEnter.tx}px, ${startEnter.ty}px, 0) scale3d(${startEnter.sx}, ${startEnter.sy}, 1)`,
            opacity: liveT ? 0.96 : 0.88,
          },
          {
            transform: "translate3d(0px, 0px, 0) scale3d(1, 1, 1)",
            opacity: 1,
          },
        ]
      : [
          {
            transform: `translate3d(${startExit.tx}px, ${startExit.ty}px, 0) scale3d(${startExit.sx}, ${startExit.sy}, 1)`,
            opacity: 1,
            offset: 0,
          },
          {
            opacity: 0.94,
            offset: 0.82,
          },
          {
            transform: `translate3d(${btnTx}px, ${btnTy}px, 0) scale3d(${btnSx}, ${btnSy}, 1)`,
            opacity: 0,
            offset: 1,
          },
        ];

    const shellAnim = aside.animate(shellFrames, { duration, easing, fill: "both" });

    const contentFrames: Keyframe[] = isEntering
      ? [
          { opacity: 0, offset: 0 },
          { opacity: 1, offset: 0.5 },
          { opacity: 1, offset: 1 },
        ]
      : [
          { opacity: 1, offset: 0 },
          { opacity: 0, offset: 0.5 },
          { opacity: 0, offset: 1 },
        ];
    const contentAnim = contentWrap.animate(contentFrames, { duration, easing, fill: "both" });

    const activeAnims: Animation[] = [shellAnim, contentAnim];
    const iconOverlay = iconOverlayRef.current;
    if (iconOverlay) {
      if (isEntering) {
        activeAnims.push(
          iconOverlay.animate(
            [
              {
                opacity: 1,
                transform: `scale3d(${1 / startEnter.sx}, ${1 / startEnter.sy}, 1)`,
              },
              {
                opacity: 0,
                transform: `scale3d(${Math.max(1, 0.35 / startEnter.sx)}, ${Math.max(1, 0.35 / startEnter.sy)}, 1)`,
              },
            ],
            { duration: 150, easing: "ease-out", fill: "both" },
          ),
        );
      } else {
        activeAnims.push(
          iconOverlay.animate(
            [
              { opacity: 0, transform: "scale3d(1.4, 1.4, 1)", offset: 0 },
              { opacity: 0, transform: "scale3d(2.2, 3.2, 1)", offset: 0.45 },
              {
                opacity: 1,
                transform: `scale3d(${0.92 / btnSx}, ${0.92 / btnSy}, 1)`,
                offset: 0.85,
              },
              {
                opacity: 0,
                transform: `scale3d(${1 / btnSx}, ${1 / btnSy}, 1)`,
                offset: 1,
              },
            ],
            { duration, easing, fill: "both" },
          ),
        );
      }
    }

    animsRef.current = activeAnims;
    shellAnim.onfinish = () => onAnimationDone(phase);
  }, [phase]);

  const motionClass =
    phase === "entering"
      ? "z-[60] muze-container-morph"
      : phase === "exiting"
        ? "z-[60] muze-container-morph pointer-events-none"
        : "z-30";

  return (
    <aside
      ref={asideRef}
      aria-label="Now playing"
      aria-hidden={phase === "exiting"}
      className={`muze-panel-glass muze-now-playing-dock fixed top-4 right-4 bottom-[120px] hidden w-[324px] flex-col overflow-clip rounded-2xl lg:flex ${motionClass}`}
    >
      {phase !== "idle" && (
        <div
          ref={iconOverlayRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center text-[var(--primary)]"
        >
          <NowPlayingIcon className="h-[19px] w-[19px]" />
        </div>
      )}
      <div
        ref={contentWrapRef}
        style={phase !== "idle" ? { willChange: "opacity", contain: "layout paint style" } : undefined}
        className="relative flex h-full w-full shrink-0 flex-col"
      >
      {currentTrack && (
        <div
          aria-hidden="true"
          style={{ contain: "strict" }}
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <img
            src={currentTrack.thumbnailUrl}
            alt=""
            onError={handleCoverError}
            style={{ opacity: "var(--ambient-opacity)" }}
            className="transform-gpu h-full w-full scale-125 object-cover blur-[64px] saturate-150"
          />
        </div>
      )}

      <header className="relative z-10 flex shrink-0 items-center justify-between gap-3 px-5 pt-4 pb-1">
        <div className="min-w-0 flex-1">
          {contextLabel && (
            <div className="truncate text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
              {contextLabel}
            </div>
          )}
          {headerTo ? (
            <Link
              to={headerTo}
              className="block truncate text-xs font-semibold text-[var(--text-primary)] hover:underline"
            >
              {headerTitle}
            </Link>
          ) : (
            <span className="block truncate text-xs font-semibold text-[var(--text-primary)]">
              {headerTitle}
            </span>
          )}
          {queueContext?.subtitle && (
            <div className="truncate text-[11px] text-[var(--text-secondary)]">
              {queueContext.subtitle}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setNowPlayingOpen(false)}
          aria-label="Close Now Playing"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
        >
          <CloseIcon className="h-3.5 w-3.5" />
        </button>
      </header>

      <div className="muze-panel-scroll relative z-10 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 pt-5 pb-6">
        {!currentTrack ? (
          <div className="flex flex-col items-start gap-3 pt-4">
            <p className="text-sm text-[var(--text-secondary)]">
              No song is playing right now. Search YouTube Music to start listening.
            </p>
            <Link
              to="/search"
              onClick={() => setNowPlayingOpen(false)}
              className="muze-btn-primary rounded-full px-4 py-2 text-xs font-semibold"
            >
              Go to Search
            </Link>
          </div>
        ) : (
          <>
            <section className="flex shrink-0 flex-col gap-3.5">
              <img
                src={currentTrack.thumbnailUrl}
                alt={currentTrack.title}
                width={284}
                height={284}
                onError={handleCoverError}
                className="muze-cover-edge mx-auto aspect-square w-full max-w-[min(284px,36vh)] rounded-xl object-cover"
              />

              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-[20px] font-bold tracking-[-0.02em] leading-tight text-[var(--text-primary)]">
                    {currentTrack.title}
                  </h2>
                  <div className="mt-0.5 truncate text-sm font-medium text-[var(--text-secondary)]">
                    {resolvedArtistId ? (
                      <Link
                        to={`/artist/${encodeURIComponent(resolvedArtistId)}`}
                        className="hover:text-[var(--text-primary)] hover:underline"
                      >
                        {currentTrack.artist}
                      </Link>
                    ) : (
                      currentTrack.artist
                    )}
                  </div>
                  {(currentTrack.album || currentTrack.durationSec > 0) && (
                    <div className="mt-0.5 truncate text-xs tabular-nums text-[var(--text-secondary)]">
                      {currentTrack.album && currentTrack.albumId ? (
                        <Link
                          to={`/album/${encodeURIComponent(currentTrack.albumId)}`}
                          className="hover:text-[var(--text-primary)] hover:underline"
                        >
                          {currentTrack.album}
                        </Link>
                      ) : (
                        currentTrack.album
                      )}
                      {currentTrack.album && currentTrack.durationSec > 0 ? " · " : ""}
                      {currentTrack.durationSec > 0 ? formatTime(currentTrack.durationSec) : ""}
                    </div>
                  )}
                </div>

                <div className="mt-0.5 flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => toggleLike(currentTrack)}
                    aria-label={isLiked ? "Remove from liked songs" : "Add to liked songs"}
                    className={`shrink-0 p-1.5 transition-colors ${
                      isLiked
                        ? "text-[var(--primary)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <HeartIcon className="h-5 w-5" filled={isLiked} />
                  </button>
                  <AddToPlaylistButton track={currentTrack} />
                </div>
              </div>
            </section>

            <section className="muze-cover-edge relative shrink-0 overflow-hidden rounded-xl bg-[var(--panel-card)] p-4">
              <img
                src={currentTrack.thumbnailUrl}
                alt=""
                aria-hidden="true"
                onError={handleCoverError}
                className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-55 blur-[36px]"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[var(--scrim)]"
              />

              <div className="relative z-10 flex flex-col gap-2.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                    Lyrics
                  </span>
                  <button
                    type="button"
                    onClick={() => setFullscreenLyricsOpen(true)}
                    className="text-xs font-semibold text-[var(--primary)] hover:underline"
                  >
                    Full screen
                  </button>
                </div>

                {lyricsLoading && <LyricsSkeleton variant="compact" />}

                {!lyricsLoading && !lyrics && (
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    No lyrics available for this track.
                  </p>
                )}

                {lyrics && (
                  <>
                    <div className="flex flex-col gap-2">
                      {previewLines.map((line, localIdx) => {
                        const globalIdx = previewStart + localIdx;
                        const isActive = lyrics.syncType !== "plain" && globalIdx === activeIndex;
                        const distance = activeIndex >= 0 ? Math.abs(globalIdx - activeIndex) : 1;
                        const hasWords =
                          isActive && lyrics.syncType === "word" && line.words && line.words.length > 0;
                        return (
                          <button
                            key={`${line.startMs}-${globalIdx}`}
                            type="button"
                            disabled={lyrics.syncType === "plain"}
                            onClick={() => audioEngine.seek(line.startMs / 1000)}
                            className={`origin-left text-left text-sm leading-[1.38] transition-all duration-300 ease-out disabled:cursor-default ${
                              isActive
                                ? "scale-100 opacity-100 blur-0 font-bold text-[var(--text-primary)]"
                                : `font-semibold text-[var(--text-primary)] ${
                                    lyrics.syncType === "plain"
                                      ? "scale-100 opacity-85 blur-0"
                                      : compactDepthClass(distance)
                                  }`
                            }`}
                          >
                            {hasWords && line.words ? (
                              <SyncedLineWords words={line.words} emphasis="compact" />
                            ) : (
                              <span className={isActive ? "text-[var(--lyric-sung)]" : ""}>
                                {line.text || "..."}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      Lyrics: {PROVIDER_LABELS[lyrics.provider]} ·{" "}
                      {lyrics.syncType === "word"
                        ? "Word sync"
                        : lyrics.syncType === "line"
                          ? "Line sync"
                          : "Plain"}
                    </div>
                  </>
                )}
              </div>
            </section>

            <section className="muze-cover-edge shrink-0 overflow-hidden rounded-xl bg-[var(--panel-card)]">
              <div className="relative h-40 overflow-hidden bg-gradient-to-br from-[#1b2935] to-[#0f171e]">
                <img
                  src={trackDetails?.artistThumbnailUrl || currentTrack.thumbnailUrl}
                  alt=""
                  onError={handleCoverError}
                  className={`h-full w-full object-cover ${
                    trackDetails?.artistThumbnailUrl ? "opacity-90" : "opacity-35 blur-md"
                  }`}
                />
                <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 via-black/30 to-transparent p-3.5">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#f6ede4]">
                    About the artist
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1.5 p-4">
                <div className="text-base font-bold leading-tight text-[var(--text-primary)]">
                  {resolvedArtistId ? (
                    <Link
                      to={`/artist/${encodeURIComponent(resolvedArtistId)}`}
                      className="hover:underline"
                    >
                      {trackDetails?.artistName || currentTrack.artist}
                    </Link>
                  ) : (
                    trackDetails?.artistName || currentTrack.artist
                  )}
                </div>
                {detailsLoading && !trackDetails && (
                  <div aria-hidden="true" className="flex flex-col gap-1.5 pt-1">
                    <div className="h-3 w-32 rounded muze-skeleton-soft" />
                    <div className="h-3 w-full rounded muze-skeleton-soft" />
                    <div className="h-3 w-4/5 rounded muze-skeleton-soft" />
                  </div>
                )}
                {trackDetails?.monthlyAudience && (
                  <div className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                    {trackDetails.monthlyAudience}
                  </div>
                )}
                {trackDetails?.artistBio && (
                  <div className="flex flex-col items-start gap-1 pt-0.5">
                    <p
                      className={`text-xs leading-relaxed text-[var(--text-secondary)] ${
                        bioExpanded ? "" : "line-clamp-3"
                      }`}
                    >
                      {trackDetails.artistBio}
                    </p>
                    {trackDetails.artistBio.length > 140 && (
                      <button
                        type="button"
                        onClick={() => setBioExpanded((v) => !v)}
                        className="text-xs font-semibold text-[var(--text-primary)] hover:underline"
                      >
                        {bioExpanded ? "Show less" : "Read more"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>

            {visibleCredits.length > 0 && (
              <section className="muze-cover-edge flex shrink-0 flex-col gap-3 rounded-xl bg-[var(--panel-card)] p-4">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                    Credits
                  </span>
                  {hasMoreCredits && (
                    <button
                      type="button"
                      onClick={() => setCreditsExpanded((v) => !v)}
                      className="text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                    >
                      {creditsExpanded ? "Show less" : "Show all"}
                    </button>
                  )}
                </div>
                <div className="flex flex-col gap-2.5">
                  {visibleCredits.map((credit) => (
                    <div key={credit.name} className="flex flex-col gap-0.5">
                      <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                        {credit.name}
                      </div>
                      <div className="truncate text-xs text-[var(--text-secondary)]">
                        {credit.roles.join(" · ")}
                      </div>
                    </div>
                  ))}
                </div>
                {(trackDetails?.releaseDate || trackDetails?.label) && (
                  <div className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    {[trackDetails.releaseDate, trackDetails.label].filter(Boolean).join(" · ")}
                  </div>
                )}
              </section>
            )}

            <section className="flex shrink-0 flex-col gap-2.5">
              <div className="flex items-baseline justify-between gap-3">
                <div className="flex items-baseline gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                    Up next
                  </span>
                  <span className="text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">
                    {visibleQueue.length}
                  </span>
                </div>
                {hasUpcoming && (
                  <button
                    type="button"
                    onClick={clearUpcomingQueue}
                    className="text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--primary)]"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-0.5">
                {renderedQueue.map((track, offset) => {
                  const absIndex = startIndex + offset;
                  const isRowCurrent = absIndex === queueIndex;
                  const canMoveUp = absIndex > startIndex + 1;
                  const canMoveDown = absIndex > startIndex && absIndex < queue.length - 1;
                  const showManualHeader =
                    manualQueueCount > 0 && queueIndex >= 0 && absIndex === queueIndex + 1;
                  const showNextUpHeader =
                    manualQueueCount > 0 &&
                    queueIndex >= 0 &&
                    absIndex === queueIndex + 1 + manualQueueCount;

                  return (
                    <div key={`${track.id}-${absIndex}`}>
                      {showManualHeader && (
                        <div className="px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--primary)]">
                          Next in queue
                        </div>
                      )}
                      {showNextUpHeader && (
                        <div className="px-2 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                          {queueContext?.name ? `Next from ${queueContext.name}` : "Next up"}
                        </div>
                      )}
                      <div
                        onMouseEnter={() => prepareTrack(track.sourceId)}
                        className={`group flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors ${
                          isRowCurrent ? "bg-[var(--bg-card-hover)]" : "hover:bg-[var(--bg-card-hover)]"
                        }`}
                      >
                      <button
                        type="button"
                        onClick={() => playQueueIndex(absIndex)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <img
                          src={track.thumbnailUrl}
                          alt=""
                          width={36}
                          height={36}
                          loading="lazy"
                          decoding="async"
                          onError={handleCoverError}
                          className="muze-cover-edge h-9 w-9 shrink-0 rounded object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <div
                            className={`truncate text-[13px] font-semibold ${
                              isRowCurrent ? "text-[var(--primary)]" : "text-[var(--text-primary)]"
                            }`}
                          >
                            {track.title}
                          </div>
                          <div className="truncate text-xs text-[var(--text-secondary)]">
                            {track.artist}
                          </div>
                        </div>
                      </button>

                      {isRowCurrent ? (
                        <span className="shrink-0 pr-1 text-[var(--primary)]">
                          <EqualizerIcon />
                        </span>
                      ) : (
                        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            type="button"
                            disabled={!canMoveUp}
                            onClick={() => moveQueueItem(absIndex, absIndex - 1)}
                            aria-label={`Move ${track.title} up in queue`}
                            className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-0"
                          >
                            <ChevronUpIcon className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={!canMoveDown}
                            onClick={() => moveQueueItem(absIndex, absIndex + 1)}
                            aria-label={`Move ${track.title} down in queue`}
                            className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-0"
                          >
                            <ChevronDownIcon className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeFromQueue(absIndex)}
                            aria-label={`Remove ${track.title} from queue`}
                            className="p-1 text-[var(--text-secondary)] hover:text-[var(--primary)]"
                          >
                            <CloseIcon className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {visibleQueue.length > 25 && (
                <button
                  type="button"
                  onClick={() => setShowAllQueue((v) => !v)}
                  className="self-start text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                >
                  {showAllQueue ? "Show less" : `Show all (${visibleQueue.length})`}
                </button>
              )}
            </section>
          </>
        )}
      </div>
      </div>
    </aside>
  );
}
