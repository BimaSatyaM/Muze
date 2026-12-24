import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { PauseIcon, PlayIcon, ShuffleIcon } from "../components/Icons.tsx";
import { DetailPageSkeleton } from "../components/Skeletons.tsx";
import { TrackRow } from "../components/TrackRow.tsx";
import { getArtist } from "../lib/api.ts";
import { handleCoverError } from "../lib/cover.ts";
import { usePlayerStore, type QueueContext } from "../store/player.ts";

export function ArtistPage() {
  const { id } = useParams<{ id: string }>();
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const queueContext = usePlayerStore((s) => s.queueContext);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  const { data: artist, isLoading, error } = useQuery({
    queryKey: ["artist", id],
    queryFn: () => getArtist(id!),
    enabled: Boolean(id),
    staleTime: 1000 * 60 * 15,
  });

  if (isLoading) {
    return <DetailPageSkeleton shape="circle" showAlbums label="Loading artist..." />;
  }

  if (error || !artist) {
    return (
      <div className="muze-right-pad flex flex-col items-start gap-3 px-6 pt-9 pb-36 md:px-10 md:pl-[268px]">
        <p role="alert" className="text-sm text-[var(--primary)]">
          {error instanceof Error ? error.message : "Artist not found."}
        </p>
        <Link to="/search" className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
          Back to Search
        </Link>
      </div>
    );
  }

  const artistContext: QueueContext = {
    name: artist.name,
    kind: "artist",
    artistId: artist.id,
    ...(artist.thumbnailUrl ? { thumbnailUrl: artist.thumbnailUrl } : {}),
    to: `/artist/${encodeURIComponent(artist.id)}`,
  };

  const isArtistActive = Boolean(currentTrack && queueContext?.artistId === artist.id);

  return (
    <div className="muze-right-pad flex flex-col gap-7 px-4 pt-5 pb-40 md:gap-9 md:px-10 md:pt-9 md:pb-36 md:pl-[268px]">
      <header className="flex flex-col items-center gap-5 text-center sm:flex-row sm:items-end sm:gap-6 sm:text-left">
        {artist.thumbnailUrl ? (
          <img
            src={artist.thumbnailUrl}
            alt={artist.name}
            width={144}
            height={144}
            onError={handleCoverError}
            className="muze-cover-edge h-36 w-36 shrink-0 rounded-full object-cover shadow-[0_14px_36px_rgba(0,0,0,0.32)] sm:shadow-none"
          />
        ) : (
          <div className="muze-cover-edge h-36 w-36 shrink-0 rounded-full bg-[var(--bg-panel)]" aria-hidden="true" />
        )}

        <div className="flex w-full min-w-0 flex-1 flex-col items-center gap-2 sm:items-start">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
            Artist
          </span>
          <h1 className="text-[26px] font-bold leading-[1.12] tracking-[-0.03em] text-[var(--text-primary)] sm:text-[32px] sm:leading-[1.1]">
            {artist.name}
          </h1>
          {artist.monthlyAudience && (
            <div className="text-xs font-semibold tabular-nums text-[var(--text-secondary)]">
              {artist.monthlyAudience}
            </div>
          )}
          {artist.description && (
            <p className="line-clamp-3 max-w-2xl text-[13px] leading-relaxed text-[var(--text-secondary)]">
              {artist.description}
            </p>
          )}
          {artist.topTracks.length > 0 && (
            <div className="flex items-center justify-center gap-4 pt-2 sm:justify-start">
              <button
                type="button"
                onClick={() =>
                  isArtistActive
                    ? togglePlay()
                    : playQueue(artist.topTracks, { context: artistContext })
                }
                className="muze-btn-primary inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold"
              >
                {isArtistActive && isPlaying ? (
                  <PauseIcon className="h-4 w-4" />
                ) : (
                  <PlayIcon className="h-4 w-4" />
                )}
                <span>{isArtistActive ? (isPlaying ? "Pause" : "Resume") : "Play top songs"}</span>
              </button>
              <button
                type="button"
                onClick={() => playQueue(artist.topTracks, { shuffle: true, context: artistContext })}
                className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ShuffleIcon className="h-4 w-4" />
                <span>Shuffle</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {artist.topTracks.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-[18px] font-bold tracking-[-0.02em]">Top songs</h2>
            <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
              {artist.topTracks.length}
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            {artist.topTracks.map((track, idx) => (
              <TrackRow
                key={`${track.id}-${idx}`}
                track={track}
                index={idx}
                queue={artist.topTracks}
                context={artistContext}
              />
            ))}
          </div>
        </section>
      )}

      {artist.albums.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="text-[18px] font-bold tracking-[-0.02em]">Albums &amp; Singles</h2>
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-5 lg:grid-cols-5 xl:grid-cols-6">
            {artist.albums.map((album) => (
              <Link
                key={album.id}
                to={`/album/${encodeURIComponent(album.id)}`}
                className="group text-left"
              >
                {album.thumbnailUrl ? (
                  <img
                    src={album.thumbnailUrl}
                    alt={album.title}
                    width={240}
                    height={240}
                    loading="lazy"
                    onError={handleCoverError}
                    className="muze-cover-edge aspect-square w-full rounded-md object-cover transition-transform duration-150 group-hover:scale-[1.02]"
                  />
                ) : (
                  <div className="muze-cover-edge aspect-square w-full rounded-md bg-[var(--bg-panel)]" aria-hidden="true" />
                )}
                <div className="mt-2.5 truncate text-sm font-semibold text-[var(--text-primary)]">
                  {album.title}
                </div>
                {album.year && (
                  <div className="truncate text-[13px] tabular-nums text-[var(--text-secondary)]">
                    {album.year}
                  </div>
                )}
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
