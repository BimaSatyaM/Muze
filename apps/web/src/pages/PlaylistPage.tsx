import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { PauseIcon, PlayIcon, ShuffleIcon } from "../components/Icons.tsx";
import { DetailPageSkeleton } from "../components/Skeletons.tsx";
import { TrackRow } from "../components/TrackRow.tsx";
import { getRemotePlaylist } from "../lib/api.ts";
import { handleCoverError } from "../lib/cover.ts";
import { usePlayerStore, type QueueContext } from "../store/player.ts";

export function PlaylistPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const navState = (location.state as { author?: string; authorId?: string } | null) ?? null;
  const navigate = useNavigate();
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const queueContext = usePlayerStore((s) => s.queueContext);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const createPlaylist = usePlayerStore((s) => s.createPlaylist);
  const addTrackToPlaylist = usePlayerStore((s) => s.addTrackToPlaylist);
  const [savedId, setSavedId] = useState<string | null>(null);

  const { data: playlist, isLoading, error } = useQuery({
    queryKey: ["remote-playlist", id],
    queryFn: () => getRemotePlaylist(id!),
    enabled: Boolean(id),
    staleTime: 1000 * 60 * 15,
  });

  if (isLoading) {
    return <DetailPageSkeleton shape="square" label="Loading playlist..." />;
  }

  if (error || !playlist) {
    return (
      <div className="muze-right-pad flex flex-col items-start gap-3 px-6 pt-9 pb-36 md:px-10 md:pl-[268px]">
        <p role="alert" className="text-sm text-[var(--primary)]">
          {error instanceof Error ? error.message : "Playlist not found."}
        </p>
        <Link to="/" className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
          Back to Home
        </Link>
      </div>
    );
  }

  const handleSaveToLibrary = () => {
    if (savedId) {
      navigate(`/library?playlist=${encodeURIComponent(savedId)}`);
      return;
    }
    const newId = createPlaylist(playlist.title);
    for (const track of playlist.tracks) {
      addTrackToPlaylist(newId, track);
    }
    setSavedId(newId);
  };

  const playlistContext: QueueContext = {
    name: playlist.title,
    kind: "remote-playlist",
    remotePlaylistId: playlist.id,
    ...(playlist.subtitle ? { subtitle: playlist.subtitle } : {}),
    ...(playlist.thumbnailUrl ? { thumbnailUrl: playlist.thumbnailUrl } : {}),
    to: `/playlist/${encodeURIComponent(playlist.id)}`,
  };

  const isPlaylistActive = Boolean(currentTrack && queueContext?.remotePlaylistId === playlist.id);

  return (
    <div className="muze-right-pad flex flex-col gap-8 px-6 pt-9 pb-36 md:px-10 md:pl-[268px]">
      <header className="flex flex-col gap-6 sm:flex-row sm:items-end">
        {playlist.thumbnailUrl ? (
          <img
            src={playlist.thumbnailUrl}
            alt={playlist.title}
            width={176}
            height={176}
            onError={handleCoverError}
            className="muze-cover-edge h-40 w-40 shrink-0 rounded-xl object-cover"
          />
        ) : (
          <div className="muze-cover-edge h-40 w-40 shrink-0 rounded-xl bg-[var(--bg-panel)]" aria-hidden="true" />
        )}

        <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
            Playlist
          </span>
          <h1 className="text-[30px] font-bold tracking-[-0.03em] leading-[1.12] text-[var(--text-primary)]">
            {playlist.title}
          </h1>
          {(() => {
            const author = playlist.author ?? navState?.author;
            const authorId = playlist.authorId ?? navState?.authorId;
            if (!author && !playlist.subtitle && !playlist.secondSubtitle) return null;
            return (
              <div className="flex flex-wrap items-center gap-x-2 text-sm text-[var(--text-secondary)]">
                {author && (
                  <span>
                    {"By "}
                    {authorId ? (
                      <Link
                        to={`/profile/${encodeURIComponent(authorId)}`}
                        className="font-medium text-[var(--text-primary)] hover:underline"
                      >
                        {author}
                      </Link>
                    ) : (
                      <span className="font-medium text-[var(--text-primary)]">{author}</span>
                    )}
                  </span>
                )}
                {author && (playlist.subtitle || playlist.secondSubtitle) && <span>·</span>}
                {playlist.subtitle && <span>{playlist.subtitle}</span>}
                {playlist.subtitle && playlist.secondSubtitle && <span>·</span>}
                {playlist.secondSubtitle && <span>{playlist.secondSubtitle}</span>}
              </div>
            );
          })()}

          {playlist.tracks.length > 0 && (
            <div className="flex flex-wrap items-center gap-5 pt-2">
              <button
                type="button"
                onClick={() =>
                  isPlaylistActive
                    ? togglePlay()
                    : playQueue(playlist.tracks, { context: playlistContext })
                }
                className="muze-btn-primary inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold"
              >
                {isPlaylistActive && isPlaying ? (
                  <PauseIcon className="h-4 w-4" />
                ) : (
                  <PlayIcon className="h-4 w-4" />
                )}
                <span>{isPlaylistActive ? (isPlaying ? "Pause" : "Resume") : "Play all"}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  playQueue(playlist.tracks, { shuffle: true, context: playlistContext })
                }
                className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ShuffleIcon className="h-4 w-4" />
                <span>Shuffle</span>
              </button>
              <button
                type="button"
                onClick={handleSaveToLibrary}
                className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--primary)]"
              >
                {savedId ? "Open in Library" : "+ Save to library"}
              </button>
            </div>
          )}
        </div>
      </header>

      {playlist.tracks.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">No playable tracks listed for this playlist.</p>
      ) : (
        <div className="flex flex-col gap-0.5">
          {playlist.tracks.map((track, idx) => (
            <TrackRow
              key={`${track.id}-${idx}`}
              track={track}
              index={idx}
              queue={playlist.tracks}
              context={playlistContext}
            />
          ))}
        </div>
      )}
    </div>
  );
}
