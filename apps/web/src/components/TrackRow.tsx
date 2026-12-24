import { memo, useEffect, useRef } from "react";
import { Link } from "react-router";
import { formatTime, type Track } from "@muze/core";
import { prepareTrack } from "../lib/api.ts";
import { handleCoverError } from "../lib/cover.ts";
import { usePlayerStore, type QueueContext } from "../store/player.ts";
import { AddToPlaylistButton } from "./AddToPlaylistButton.tsx";
import { EqualizerIcon, HeartIcon, QueueAddIcon } from "./Icons.tsx";

interface TrackRowProps {
  track: Track;
  index: number;
  queue: Track[];
  compact?: boolean;
  context?: QueueContext;
}

export const TrackRow = memo(function TrackRow({
  track,
  index,
  queue,
  compact = false,
  context,
}: TrackRowProps) {
  const isCurrent = usePlayerStore((s) => s.currentTrack?.id === track.id);
  const isLiked = usePlayerStore((s) => s.likedTracks.some((t) => t.id === track.id));
  const playTrack = usePlayerStore((s) => s.playTrack);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const addToQueue = usePlayerStore((s) => s.addToQueue);

  const hoverTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  const schedulePrepare = () => {
    if (hoverTimerRef.current !== null) return;
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      prepareTrack(track.sourceId);
    }, 80);
  };

  const cancelPrepare = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  return (
    <div
      onMouseEnter={schedulePrepare}
      onMouseLeave={cancelPrepare}
      onPointerDown={() => prepareTrack(track.sourceId)}
      className={`group grid items-center gap-3 rounded-lg px-2 py-2 transition-colors sm:gap-3.5 sm:px-3 ${
        compact
          ? "grid-cols-[40px_1fr_auto] sm:grid-cols-[24px_40px_1fr_auto_44px]"
          : "grid-cols-[44px_1fr_auto] sm:grid-cols-[28px_44px_1fr_auto_48px] md:grid-cols-[28px_44px_1.4fr_1fr_auto_48px]"
      } ${isCurrent ? "bg-[var(--bg-card-hover)]" : "hover:bg-[var(--bg-card-hover)]"}`}
    >
      <div
        className={`hidden justify-center text-[13px] tabular-nums sm:flex ${
          isCurrent ? "text-[var(--primary)]" : "text-[var(--text-secondary)]"
        }`}
      >
        {isCurrent ? <EqualizerIcon /> : index + 1}
      </div>

      <button
        type="button"
        onClick={() => playTrack(track, queue, context)}
        aria-label={`Play ${track.title} by ${track.artist}`}
        className="relative overflow-hidden rounded text-left"
      >
        <img
          src={track.thumbnailUrl}
          alt=""
          width={compact ? 40 : 44}
          height={compact ? 40 : 44}
          loading="lazy"
          decoding="async"
          onError={handleCoverError}
          className={`muze-cover-edge rounded object-cover ${compact ? "h-10 w-10" : "h-11 w-11"}`}
        />
        {isCurrent && (
          <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-[var(--primary)] sm:hidden">
            <EqualizerIcon className="h-4 w-4" />
          </span>
        )}
      </button>

      <div className="min-w-0">
        <button
          type="button"
          onClick={() => playTrack(track, queue, context)}
          className={`block w-full truncate text-left text-sm font-semibold ${
            isCurrent ? "text-[var(--primary)]" : "text-[var(--text-primary)]"
          }`}
        >
          {track.title}
        </button>
        {track.artistId ? (
          <Link
            to={`/artist/${encodeURIComponent(track.artistId)}`}
            className="block truncate text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
          >
            {track.artist}
          </Link>
        ) : (
          <div className="truncate text-[13px] text-[var(--text-secondary)]">
            {track.artist}
          </div>
        )}
      </div>

      {!compact && (
        <div className="hidden truncate text-[13px] text-[var(--text-secondary)] md:block">
          {track.albumId && track.album ? (
            <Link
              to={`/album/${encodeURIComponent(track.albumId)}`}
              className="hover:text-[var(--text-primary)] hover:underline"
            >
              {track.album}
            </Link>
          ) : (
            (track.album ?? "")
          )}
        </div>
      )}

      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={() => addToQueue(track)}
          aria-label={`Add ${track.title} to queue`}
          title="Add to queue"
          className="hidden p-1.5 text-[var(--text-secondary)] opacity-0 transition-opacity group-hover:opacity-100 hover:text-[var(--text-primary)] focus-visible:opacity-100 sm:inline-flex"
        >
          <QueueAddIcon className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => toggleLike(track)}
          aria-label={isLiked ? `Unlike ${track.title}` : `Like ${track.title}`}
          className={`p-1.5 transition-colors ${
            isLiked
              ? "text-[var(--primary)]"
              : "text-[var(--text-secondary)] opacity-75 md:opacity-0 md:group-hover:opacity-100 hover:text-[var(--text-primary)] focus-visible:opacity-100"
          }`}
        >
          <HeartIcon className="h-4 w-4" filled={isLiked} />
        </button>
        <AddToPlaylistButton track={track} hoverReveal />
      </div>

      <div className="hidden text-right text-[13px] tabular-nums text-[var(--text-secondary)] sm:block">
        {track.durationSec > 0 ? formatTime(track.durationSec) : ""}
      </div>
    </div>
  );
});
