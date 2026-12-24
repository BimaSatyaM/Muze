import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { PauseIcon, PlayIcon, ShuffleIcon } from "../components/Icons.tsx";
import { DetailPageSkeleton } from "../components/Skeletons.tsx";
import { TrackRow } from "../components/TrackRow.tsx";
import { getAlbum } from "../lib/api.ts";
import { handleCoverError } from "../lib/cover.ts";
import { usePlayerStore, type QueueContext } from "../store/player.ts";

export function AlbumPage() {
  const { id } = useParams<{ id: string }>();
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const queueContext = usePlayerStore((s) => s.queueContext);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  const { data: album, isLoading, error } = useQuery({
    queryKey: ["album", id],
    queryFn: () => getAlbum(id!),
    enabled: Boolean(id),
    staleTime: 1000 * 60 * 15,
  });

  if (isLoading) {
    return <DetailPageSkeleton shape="square" label="Loading album..." />;
  }

  if (error || !album) {
    return (
      <div className="muze-right-pad flex flex-col items-start gap-3 px-6 pt-9 pb-36 md:px-10 md:pl-[268px]">
        <p role="alert" className="text-sm text-[var(--primary)]">
          {error instanceof Error ? error.message : "Album not found."}
        </p>
        <Link to="/search" className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
          Back to Search
        </Link>
      </div>
    );
  }

  const albumContext: QueueContext = {
    name: album.title,
    kind: "album",
    albumId: album.id,
    subtitle: album.artist,
    ...(album.thumbnailUrl ? { thumbnailUrl: album.thumbnailUrl } : {}),
    to: `/album/${encodeURIComponent(album.id)}`,
  };

  const isAlbumActive = Boolean(currentTrack && queueContext?.albumId === album.id);

  return (
    <div className="muze-right-pad flex flex-col gap-7 px-4 pt-5 pb-40 md:gap-8 md:px-10 md:pt-9 md:pb-36 md:pl-[268px]">
      <header className="flex flex-col items-center gap-5 text-center sm:flex-row sm:items-end sm:gap-6 sm:text-left">
        {album.thumbnailUrl ? (
          <img
            src={album.thumbnailUrl}
            alt={album.title}
            width={176}
            height={176}
            onError={handleCoverError}
            className="muze-cover-edge h-44 w-44 shrink-0 rounded-xl object-cover shadow-[0_14px_36px_rgba(0,0,0,0.32)] sm:h-40 sm:w-40 sm:shadow-none"
          />
        ) : (
          <div className="muze-cover-edge h-44 w-44 shrink-0 rounded-xl bg-[var(--bg-panel)] sm:h-40 sm:w-40" aria-hidden="true" />
        )}

        <div className="flex w-full min-w-0 flex-1 flex-col items-center gap-2 sm:items-start">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
            Album
          </span>
          <h1 className="text-2xl font-bold leading-[1.14] tracking-[-0.03em] text-[var(--text-primary)] sm:text-[30px] sm:leading-[1.12]">
            {album.title}
          </h1>
          <div className="flex flex-wrap items-center justify-center gap-x-2 text-sm text-[var(--text-secondary)] sm:justify-start">
            {album.artistId ? (
              <Link
                to={`/artist/${encodeURIComponent(album.artistId)}`}
                className="font-semibold text-[var(--text-primary)] hover:underline"
              >
                {album.artist}
              </Link>
            ) : (
              <span className="font-semibold text-[var(--text-primary)]">{album.artist}</span>
            )}
            {album.subtitle && <span>{`· ${album.subtitle}`}</span>}
          </div>

          {album.tracks.length > 0 && (
            <div className="flex items-center justify-center gap-4 pt-2 sm:justify-start">
              <button
                type="button"
                onClick={() =>
                  isAlbumActive ? togglePlay() : playQueue(album.tracks, { context: albumContext })
                }
                className="muze-btn-primary inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold"
              >
                {isAlbumActive && isPlaying ? (
                  <PauseIcon className="h-4 w-4" />
                ) : (
                  <PlayIcon className="h-4 w-4" />
                )}
                <span>{isAlbumActive ? (isPlaying ? "Pause" : "Resume") : "Play all"}</span>
              </button>
              <button
                type="button"
                onClick={() => playQueue(album.tracks, { shuffle: true, context: albumContext })}
                className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ShuffleIcon className="h-4 w-4" />
                <span>Shuffle</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {album.tracks.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">No playable tracks listed for this album.</p>
      ) : (
        <div className="flex flex-col gap-0.5">
          {album.tracks.map((track, idx) => (
            <TrackRow
              key={`${track.id}-${idx}`}
              track={track}
              index={idx}
              queue={album.tracks}
              context={albumContext}
            />
          ))}
        </div>
      )}
    </div>
  );
}
