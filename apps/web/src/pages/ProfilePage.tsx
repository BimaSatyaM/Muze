import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { PauseIcon, PlayIcon, ShuffleIcon } from "../components/Icons.tsx";
import { DetailPageSkeleton } from "../components/Skeletons.tsx";
import { TrackRow } from "../components/TrackRow.tsx";
import { getProfile } from "../lib/api.ts";
import { handleCoverError } from "../lib/cover.ts";
import { usePlayerStore, type QueueContext } from "../store/player.ts";

export function ProfilePage() {
  const { id } = useParams<{ id: string }>();
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const queueContext = usePlayerStore((s) => s.queueContext);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const { data: profile, isLoading, error } = useQuery({
    queryKey: ["profile", id],
    queryFn: () => getProfile(id!),
    enabled: Boolean(id),
    staleTime: 1000 * 60 * 15,
  });

  if (isLoading) {
    return <DetailPageSkeleton shape="circle" showAlbums label="Loading profile..." />;
  }

  if (error || !profile) {
    return (
      <div className="muze-right-pad flex flex-col items-start gap-3 px-6 pt-9 pb-36 md:px-10 md:pl-[268px]">
        <p role="alert" className="text-sm text-[var(--primary)]">
          {error instanceof Error ? error.message : "Profile not found."}
        </p>
        <Link to="/search" className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
          Back to Search
        </Link>
      </div>
    );
  }

  const profileContext: QueueContext = {
    name: profile.name,
    kind: "artist",
    artistId: profile.id,
    ...(profile.thumbnailUrl ? { thumbnailUrl: profile.thumbnailUrl } : {}),
    to: `/profile/${encodeURIComponent(profile.id)}`,
  };

  const isProfileActive = Boolean(currentTrack && queueContext?.to === profileContext.to);
  const metaLine = profile.subtitle ?? profile.handle;
  const initial = profile.name.trim().charAt(0).toUpperCase() || "U";

  return (
    <div className="muze-right-pad flex flex-col gap-7 px-4 pt-5 pb-40 md:gap-9 md:px-10 md:pt-9 md:pb-36 md:pl-[268px]">
      <header className="flex flex-col items-center gap-5 text-center sm:flex-row sm:items-end sm:gap-6 sm:text-left">
        {profile.thumbnailUrl && !avatarFailed ? (
          <img
            src={profile.thumbnailUrl}
            alt={profile.name}
            width={144}
            height={144}
            onError={() => setAvatarFailed(true)}
            className="muze-cover-edge h-36 w-36 shrink-0 rounded-full object-cover shadow-[0_14px_36px_rgba(0,0,0,0.32)] sm:shadow-none"
          />
        ) : (
          <div
            aria-hidden="true"
            className="muze-cover-edge flex h-36 w-36 shrink-0 items-center justify-center rounded-full bg-[var(--bg-panel)] text-4xl font-bold text-[var(--text-secondary)]"
          >
            {initial}
          </div>
        )}

        <div className="flex w-full min-w-0 flex-1 flex-col items-center gap-2 sm:items-start">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
            Profile
          </span>
          <h1 className="text-[26px] font-bold leading-[1.12] tracking-[-0.03em] text-[var(--text-primary)] sm:text-[32px] sm:leading-[1.1]">
            {profile.name}
          </h1>
          {metaLine && (
            <div className="text-xs font-semibold tabular-nums text-[var(--text-secondary)]">
              {metaLine}
            </div>
          )}
          {profile.description && (
            <p className="line-clamp-3 max-w-2xl text-[13px] leading-relaxed text-[var(--text-secondary)]">
              {profile.description}
            </p>
          )}
          {profile.tracks.length > 0 && (
            <div className="flex items-center gap-4 pt-2">
              <button
                type="button"
                onClick={() =>
                  isProfileActive
                    ? togglePlay()
                    : playQueue(profile.tracks, { context: profileContext })
                }
                className="muze-btn-primary inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold"
              >
                {isProfileActive && isPlaying ? (
                  <PauseIcon className="h-4 w-4" />
                ) : (
                  <PlayIcon className="h-4 w-4" />
                )}
                <span>{isProfileActive ? (isPlaying ? "Pause" : "Resume") : "Play uploads"}</span>
              </button>
              <button
                type="button"
                onClick={() => playQueue(profile.tracks, { shuffle: true, context: profileContext })}
                className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ShuffleIcon className="h-4 w-4" />
                <span>Shuffle</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {profile.playlists.length > 0 && (
        <section className="flex flex-col gap-4">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-[18px] font-bold tracking-[-0.02em]">Public playlists</h2>
            <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
              {profile.playlists.length}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {profile.playlists.map((pl) => (
              <Link
                key={pl.id}
                to={`/playlist/${encodeURIComponent(pl.id)}`}
                state={pl.author ? { author: pl.author, authorId: pl.authorId } : undefined}
                className="group text-left"
              >
                {pl.thumbnailUrl ? (
                  <img
                    src={pl.thumbnailUrl}
                    alt={pl.title}
                    width={240}
                    height={240}
                    loading="lazy"
                    onError={handleCoverError}
                    className="muze-cover-edge aspect-square w-full rounded-md object-cover transition-transform duration-150 group-hover:scale-[1.02]"
                  />
                ) : (
                  <div className="muze-cover-edge aspect-square w-full rounded-md bg-[var(--bg-panel)]" aria-hidden="true" />
                )}
                <div className="mt-2.5 line-clamp-2 text-sm font-semibold leading-snug text-[var(--text-primary)]">
                  {pl.title}
                </div>
                {pl.subtitle && (
                  <div className="mt-0.5 truncate text-[13px] text-[var(--text-secondary)]">
                    {pl.subtitle}
                  </div>
                )}
              </Link>
            ))}
          </div>
        </section>
      )}

      {profile.tracks.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-[18px] font-bold tracking-[-0.02em]">Uploads</h2>
            <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
              {profile.tracks.length}
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            {profile.tracks.map((track, idx) => (
              <TrackRow
                key={`${track.id}-${idx}`}
                track={track}
                index={idx}
                queue={profile.tracks}
                context={profileContext}
              />
            ))}
          </div>
        </section>
      )}

      {profile.playlists.length === 0 && profile.tracks.length === 0 && (
        <p className="text-sm text-[var(--text-secondary)]">
          This profile has no public playlists or uploads available.
        </p>
      )}
    </div>
  );
}
