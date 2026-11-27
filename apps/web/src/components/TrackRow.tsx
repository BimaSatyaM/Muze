import { Link } from "react-router";
import { formatTime, type Track } from "@muze/core";
import { usePlayerStore } from "../store/player.ts";
import { EqualizerIcon, HeartIcon, PlusIcon } from "./Icons.tsx";

interface TrackRowProps {
  track: Track;
  index: number;
  queue: Track[];
  compact?: boolean;
}

export function TrackRow({ track, index, queue, compact = false }: TrackRowProps) {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const likedTracks = usePlayerStore((s) => s.likedTracks);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const addToQueue = usePlayerStore((s) => s.addToQueue);

  const isCurrent = currentTrack?.id === track.id;
  const isLiked = likedTracks.some((t) => t.id === track.id);

  return (
    <div
      className={`group grid items-center gap-3.5 rounded-lg px-3 py-2 transition-colors ${
        compact
          ? "grid-cols-[24px_40px_1fr_auto_44px]"
          : "grid-cols-[28px_44px_1fr_auto_48px] md:grid-cols-[28px_44px_1.4fr_1fr_auto_48px]"
      } ${isCurrent ? "bg-[var(--bg-card-hover)]" : "hover:bg-[var(--bg-card-hover)]"}`}
    >
      <div
        className={`flex justify-center text-[13px] tabular-nums ${
          isCurrent ? "text-[var(--primary)]" : "text-[var(--text-secondary)]"
        }`}
      >
        {isCurrent ? <EqualizerIcon /> : index + 1}
      </div>

      <button
        type="button"
        onClick={() => playTrack(track, queue)}
        aria-label={`Play ${track.title} by ${track.artist}`}
        className="text-left"
      >
        <img
          src={track.thumbnailUrl}
          alt=""
          width={compact ? 40 : 44}
          height={compact ? 40 : 44}
          loading="lazy"
          className={`muze-cover-edge rounded object-cover ${compact ? "h-10 w-10" : "h-11 w-11"}`}
        />
      </button>

      <div className="min-w-0">
        <button
          type="button"
          onClick={() => playTrack(track, queue)}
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

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => addToQueue(track)}
          aria-label={`Add ${track.title} to queue`}
          title="Add to queue"
          className="p-1.5 text-[var(--text-secondary)] opacity-0 transition-opacity group-hover:opacity-100 hover:text-[var(--text-primary)] focus-visible:opacity-100"
        >
          <PlusIcon className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => toggleLike(track)}
          aria-label={isLiked ? `Unlike ${track.title}` : `Like ${track.title}`}
          className={`p-1.5 transition-colors ${
            isLiked
              ? "text-[var(--primary)]"
              : "text-[var(--text-secondary)] opacity-0 group-hover:opacity-100 hover:text-[var(--text-primary)] focus-visible:opacity-100"
          }`}
        >
          <HeartIcon className="h-4 w-4" filled={isLiked} />
        </button>
      </div>

      <div className="text-right text-[13px] tabular-nums text-[var(--text-secondary)]">
        {formatTime(track.durationSec)}
      </div>
    </div>
  );
}
