import { useEffect, useState } from "react";
import { Link } from "react-router";
import { findActiveLineIndex, formatTime } from "@muze/core";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  EqualizerIcon,
  HeartIcon,
  PlusIcon,
} from "../components/Icons.tsx";
import { SyncedLineWords } from "../components/SyncedLineWords.tsx";
import { audioEngine } from "../lib/audio.ts";
import { PROVIDER_LABELS, useTrackLyrics } from "../lib/useLyrics.ts";
import { usePlayerStore } from "../store/player.ts";

export function NowPlayingPage() {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const likedTracks = usePlayerStore((s) => s.likedTracks);
  const playlists = usePlayerStore((s) => s.playlists);

  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const addToQueue = usePlayerStore((s) => s.addToQueue);
  const playQueueIndex = usePlayerStore((s) => s.playQueueIndex);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const moveQueueItem = usePlayerStore((s) => s.moveQueueItem);
  const clearUpcomingQueue = usePlayerStore((s) => s.clearUpcomingQueue);
  const addTrackToPlaylist = usePlayerStore((s) => s.addTrackToPlaylist);
  const setFullscreenLyricsOpen = usePlayerStore((s) => s.setFullscreenLyricsOpen);

  const [showPlaylistPicker, setShowPlaylistPicker] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const { data: lyrics, isLoading: lyricsLoading } = useTrackLyrics(currentTrack);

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

  if (!currentTrack) {
    return (
      <div className="flex flex-col items-start gap-4 px-6 pt-12 pb-36 md:px-10 md:pl-[268px]">
        <h1 className="text-[28px] font-bold tracking-[-0.02em]">Now Playing</h1>
        <p className="text-sm text-[var(--text-secondary)]">
          No song is playing right now. Search YouTube Music to start listening.
        </p>
        <Link to="/search" className="muze-btn-primary rounded-full px-5 py-2.5 text-sm font-semibold">
          Go to Search
        </Link>
      </div>
    );
  }

  const isLiked = likedTracks.some((t) => t.id === currentTrack.id);
  const startIndex = queueIndex >= 0 ? queueIndex : 0;
  const visibleQueue = queue.slice(startIndex);
  const hasUpcoming = queueIndex >= 0 && queue.length > queueIndex + 1;
  const previewStart = activeIndex > 1 ? activeIndex - 1 : 0;
  const previewLines = lyrics ? lyrics.lines.slice(previewStart, previewStart + 7) : [];

  return (
    <div className="relative min-h-full pb-36">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-[#234756]/25 to-transparent"
      />

      <div className="relative grid grid-cols-1 gap-8 px-6 pt-9 md:px-10 md:pl-[268px] xl:grid-cols-[1fr_340px]">
        <div className="flex min-w-0 flex-col gap-9">
          <section className="flex flex-col gap-6 sm:flex-row sm:items-end">
            <img
              src={currentTrack.thumbnailUrl}
              alt={currentTrack.title}
              width={216}
              height={216}
              className="muze-cover-edge h-[196px] w-[196px] shrink-0 rounded-xl object-cover sm:h-[216px] sm:w-[216px]"
            />

            <div className="flex min-w-0 flex-col items-start gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                Now playing{currentTrack.album ? ` from ${currentTrack.album}` : ""}
              </span>
              <h1 className="text-2xl font-bold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[32px] sm:leading-[1.12]">
                {currentTrack.title}
              </h1>
              <div className="text-sm font-medium text-[var(--text-secondary)]">
                {currentTrack.artistId ? (
                  <Link
                    to={`/artist/${encodeURIComponent(currentTrack.artistId)}`}
                    className="hover:text-[var(--text-primary)] hover:underline"
                  >
                    {currentTrack.artist}
                  </Link>
                ) : (
                  currentTrack.artist
                )}
              </div>
              <div className="text-xs tabular-nums text-[var(--text-secondary)]">
                {currentTrack.album && currentTrack.albumId ? (
                  <>
                    <Link
                      to={`/album/${encodeURIComponent(currentTrack.albumId)}`}
                      className="hover:text-[var(--text-primary)] hover:underline"
                    >
                      {currentTrack.album}
                    </Link>
                    {" · "}
                  </>
                ) : currentTrack.album ? (
                  `${currentTrack.album} · `
                ) : (
                  ""
                )}
                {formatTime(currentTrack.durationSec)}
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-2 text-[13px] font-semibold">
                <button
                  type="button"
                  onClick={() => toggleLike(currentTrack)}
                  className={`inline-flex items-center gap-1.5 transition-colors ${
                    isLiked
                      ? "text-[var(--primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <HeartIcon className="h-4 w-4" filled={isLiked} />
                  <span>{isLiked ? "Liked" : "Like"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => addToQueue(currentTrack)}
                  className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                >
                  <PlusIcon className="h-4 w-4" />
                  <span>Add to queue</span>
                </button>

                {playlists.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowPlaylistPicker((v) => !v)}
                    className="text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                  >
                    Add to playlist
                  </button>
                )}
              </div>

              {showPlaylistPicker && playlists.length > 0 && (
                <div className="flex flex-wrap gap-3 pt-1 text-xs font-semibold">
                  {playlists.map((pl) => {
                    const already = pl.tracks.some((t) => t.id === currentTrack.id);
                    return (
                      <button
                        key={pl.id}
                        type="button"
                        disabled={already}
                        onClick={() => {
                          addTrackToPlaylist(pl.id, currentTrack);
                          setShowPlaylistPicker(false);
                        }}
                        className={
                          already
                            ? "text-[var(--primary)]"
                            : "text-[var(--text-secondary)] hover:text-[var(--primary)]"
                        }
                      >
                        {already ? `${pl.name} (Added)` : `+ ${pl.name}`}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          <section className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-4">
              <div className="flex items-baseline gap-2.5">
                <h2 className="text-[18px] font-bold tracking-[-0.02em]">Up next</h2>
                <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                  {visibleQueue.length} {visibleQueue.length === 1 ? "track" : "tracks"}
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
              {visibleQueue.map((track, offset) => {
                const absIndex = startIndex + offset;
                const isRowCurrent = absIndex === queueIndex;
                const isRowLiked = likedTracks.some((t) => t.id === track.id);
                const canMoveUp = absIndex > startIndex + 1;
                const canMoveDown = absIndex > startIndex && absIndex < queue.length - 1;

                return (
                  <div
                    key={`${track.id}-${absIndex}`}
                    className={`group grid grid-cols-[28px_44px_1fr_auto_48px] items-center gap-3.5 rounded-lg px-3 py-2 transition-colors md:grid-cols-[28px_44px_1.4fr_1fr_auto_48px] ${
                      isRowCurrent ? "bg-[var(--bg-card-hover)]" : "hover:bg-[var(--bg-card-hover)]"
                    }`}
                  >
                    <div
                      className={`flex justify-center text-[13px] tabular-nums ${
                        isRowCurrent ? "text-[var(--primary)]" : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {isRowCurrent ? <EqualizerIcon /> : offset + 1}
                    </div>

                    <button
                      type="button"
                      onClick={() => playQueueIndex(absIndex)}
                      aria-label={`Play ${track.title} by ${track.artist}`}
                      className="text-left"
                    >
                      <img
                        src={track.thumbnailUrl}
                        alt=""
                        width={44}
                        height={44}
                        loading="lazy"
                        className="muze-cover-edge h-11 w-11 rounded object-cover"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => playQueueIndex(absIndex)}
                      className="min-w-0 text-left"
                    >
                      <div
                        className={`truncate text-sm font-semibold ${
                          isRowCurrent ? "text-[var(--primary)]" : "text-[var(--text-primary)]"
                        }`}
                      >
                        {track.title}
                      </div>
                      <div className="truncate text-[13px] text-[var(--text-secondary)]">
                        {track.artist}
                      </div>
                    </button>

                    <div className="hidden truncate text-[13px] text-[var(--text-secondary)] md:block">
                      {track.album ?? ""}
                    </div>

                    <div className="flex items-center gap-1">
                      {!isRowCurrent && (
                        <>
                          <button
                            type="button"
                            disabled={!canMoveUp}
                            onClick={() => moveQueueItem(absIndex, absIndex - 1)}
                            aria-label={`Move ${track.title} up in queue`}
                            className="p-1 text-[var(--text-secondary)] opacity-0 transition-opacity group-hover:opacity-100 hover:text-[var(--text-primary)] focus-visible:opacity-100 disabled:opacity-0"
                          >
                            <ChevronUpIcon className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            disabled={!canMoveDown}
                            onClick={() => moveQueueItem(absIndex, absIndex + 1)}
                            aria-label={`Move ${track.title} down in queue`}
                            className="p-1 text-[var(--text-secondary)] opacity-0 transition-opacity group-hover:opacity-100 hover:text-[var(--text-primary)] focus-visible:opacity-100 disabled:opacity-0"
                          >
                            <ChevronDownIcon className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeFromQueue(absIndex)}
                            aria-label={`Remove ${track.title} from queue`}
                            className="p-1 text-[var(--text-secondary)] opacity-0 transition-opacity group-hover:opacity-100 hover:text-[var(--primary)] focus-visible:opacity-100"
                          >
                            <CloseIcon className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleLike(track)}
                        aria-label={isRowLiked ? `Unlike ${track.title}` : `Like ${track.title}`}
                        className={`p-1.5 transition-colors ${
                          isRowLiked
                            ? "text-[var(--primary)]"
                            : "text-[var(--text-secondary)] opacity-0 group-hover:opacity-100 hover:text-[var(--text-primary)] focus-visible:opacity-100"
                        }`}
                      >
                        <HeartIcon className="h-4 w-4" filled={isRowLiked} />
                      </button>
                    </div>

                    <div className="text-right text-[13px] tabular-nums text-[var(--text-secondary)]">
                      {formatTime(track.durationSec)}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <aside className="flex h-fit flex-col gap-7 rounded-2xl bg-[var(--bg-panel)] p-6">
          <div className="flex flex-col gap-3">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
              About the artist
            </span>
            <div className="muze-cover-edge relative h-32 overflow-hidden rounded-xl bg-gradient-to-br from-[#1b2935] to-[#0f171e]">
              <img
                src={currentTrack.thumbnailUrl}
                alt=""
                className="h-full w-full object-cover opacity-35 blur-md"
              />
              <div className="absolute inset-0 flex items-end bg-gradient-to-t from-black/70 via-black/20 to-transparent p-4">
                <div>
                  <div className="text-base font-bold text-[#f6ede4]">
                    {currentTrack.artistId ? (
                      <Link
                        to={`/artist/${encodeURIComponent(currentTrack.artistId)}`}
                        className="hover:underline"
                      >
                        {currentTrack.artist}
                      </Link>
                    ) : (
                      currentTrack.artist
                    )}
                  </div>
                  <div className="text-xs text-[#d7cbbd]">
                    Streaming via YouTube Music
                  </div>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-1 text-xs">
              <div>
                <div className="text-[11px] uppercase tracking-[0.05em] text-[var(--text-secondary)]">
                  Artist
                </div>
                <div className="mt-0.5 truncate font-semibold text-[var(--text-primary)]">
                  {currentTrack.artist}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-[0.05em] text-[var(--text-secondary)]">
                  Album
                </div>
                <div className="mt-0.5 truncate font-semibold text-[var(--text-primary)]">
                  {currentTrack.album ?? "Single"}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-3">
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

            {lyricsLoading && (
              <p className="text-sm text-[var(--text-secondary)]">Loading lyrics...</p>
            )}

            {!lyricsLoading && !lyrics && (
              <p className="text-sm text-[var(--text-secondary)]">
                No lyrics available for this track.
              </p>
            )}

            {lyrics && (
              <>
                <div className="flex flex-col gap-2.5">
                  {previewLines.map((line, localIdx) => {
                    const globalIdx = previewStart + localIdx;
                    const isActive = lyrics.syncType !== "plain" && globalIdx === activeIndex;
                    const hasWords =
                      isActive && lyrics.syncType === "word" && line.words && line.words.length > 0;
                    return (
                      <button
                        key={`${line.startMs}-${globalIdx}`}
                        type="button"
                        disabled={lyrics.syncType === "plain"}
                        onClick={() => audioEngine.seek(line.startMs / 1000)}
                        className={`text-left text-[15px] leading-[1.38] transition-colors disabled:cursor-default ${
                          isActive
                            ? "font-bold text-[var(--primary)]"
                            : "font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {hasWords && line.words ? (
                          <SyncedLineWords words={line.words} emphasis="compact" />
                        ) : (
                          line.text || "..."
                        )}
                      </button>
                    );
                  })}
                </div>
                <div className="pt-1 text-xs text-[var(--text-secondary)]">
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
        </aside>
      </div>
    </div>
  );
}
