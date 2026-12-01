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
    <div className="muze-right-pad flex flex-col gap-8 px-6 pt-9 pb-36 md:px-10 md:pl-[268px]">
      <header className="flex flex-col gap-6 sm:flex-row sm:items-end">
        {album.thumbnailUrl ? (
          <img
            src={album.thumbnailUrl}
            alt={album.title}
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
            Album
          </span>
          <h1 className="text-[30px] font-bold tracking-[-0.03em] leading-[1.12] text-[var(--text-primary)]">
            {album.title}
          </h1>
          <div className="flex flex-wrap items-center gap-x-2 text-sm text-[var(--text-secondary)]">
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
            <div className="flex items-center gap-4 pt-2">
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
