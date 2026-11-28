import { useEffect } from "react";
import { Link, useNavigate } from "react-router";
import { PlayIcon } from "../components/Icons.tsx";
import { TrackRow } from "../components/TrackRow.tsx";
import { prepareTrack } from "../lib/api.ts";
import { handleCoverError } from "../lib/cover.ts";
import { usePlayerStore } from "../store/player.ts";

export function HomePage() {
  const navigate = useNavigate();
  const recentlyPlayed = usePlayerStore((s) => s.recentlyPlayed);
  const likedTracks = usePlayerStore((s) => s.likedTracks);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const playTrack = usePlayerStore((s) => s.playTrack);

  const featured = currentTrack ?? recentlyPlayed[0] ?? likedTracks[0] ?? null;

  useEffect(() => {
    if (featured) prepareTrack(featured.sourceId);
  }, [featured?.sourceId]);

  return (
    <div className="relative flex flex-col pb-36">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[390px] overflow-hidden"
      >
        <div
          className="absolute inset-0"
          style={{
            background: "linear-gradient(135deg, #1b3a47 0%, #17303c 48%, #0f222b 100%)",
          }}
        />
        <div className="absolute -top-16 -right-12 h-72 w-72 rounded-full bg-[#e9c46a]/15 blur-2xl" />
        <div
          className="absolute inset-x-0 bottom-0 h-52"
          style={{
            background:
              "linear-gradient(180deg, transparent 0%, color-mix(in srgb, var(--bg-main) 28%, transparent) 32%, color-mix(in srgb, var(--bg-main) 72%, transparent) 66%, var(--bg-main) 100%)",
          }}
        />
      </div>

      <section className="muze-right-pad relative px-6 pt-8 pb-16 text-[#f6ede4] md:pl-[268px] md:pr-10 md:pt-10 md:pb-20">
        <div className="relative flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
          <div className="flex max-w-xl flex-col items-start gap-2.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#d7cbbd]">
              {featured ? "Jump back in" : "Welcome to Muze"}
            </span>
            <h1 className="text-3xl font-bold tracking-[-0.03em] text-[#f6ede4] md:text-[38px] md:leading-[1.1]">
              {featured ? featured.title : "Listen without clutter"}
            </h1>
            <p className="text-sm text-[#d7cbbd]">
              {featured
                ? `${featured.artist}${featured.album ? ` · ${featured.album}` : ""}`
                : "Stream from YouTube Music with synced lyrics. Everything saves locally."}
            </p>
            <div className="pt-2">
              {featured ? (
                <button
                  type="button"
                  onClick={() => playTrack(featured)}
                  className="muze-hero-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold active:scale-95"
                >
                  <PlayIcon className="h-4 w-4" />
                  <span>Play</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => navigate("/search")}
                  className="muze-hero-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold active:scale-95"
                >
                  <PlayIcon className="h-4 w-4" />
                  <span>Search music</span>
                </button>
              )}
            </div>
          </div>

          <div className="hidden shrink-0 sm:block">
            {featured ? (
              <img
                src={featured.thumbnailUrl}
                alt={featured.title}
                width={168}
                height={168}
                onError={handleCoverError}
                className="muze-cover-edge h-[168px] w-[168px] rounded-xl object-cover"
              />
            ) : (
              <div
                aria-hidden="true"
                className="flex h-[168px] w-[168px] items-center justify-center rounded-xl bg-[#2a4d5c]/70"
              >
                <div className="h-24 w-24 rounded-full bg-[#e9c46a]/85" />
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="muze-right-pad relative flex flex-col gap-10 px-6 pt-2 md:px-10 md:pl-[268px]">
        {recentlyPlayed.length === 0 && likedTracks.length === 0 ? (
          <section className="flex max-w-md flex-col items-start gap-3">
            <h2 className="text-xl font-bold tracking-[-0.02em]">Nothing played yet</h2>
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
              Search for any song or artist to start listening. Tracks you play or like will appear here automatically.
            </p>
            <Link
              to="/search"
              className="muze-btn-primary inline-flex items-center rounded-full px-5 py-2.5 text-sm font-semibold"
            >
              Find music
            </Link>
          </section>
        ) : (
          <>
            {recentlyPlayed.length > 0 && (
              <section className="flex flex-col gap-4">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-[22px] font-bold tracking-[-0.02em]">Recently played</h2>
                  <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                    {recentlyPlayed.length}
                  </span>
                </div>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(145px,1fr))] gap-5">
                  {recentlyPlayed.slice(0, 7).map((track) => (
                    <button
                      key={track.id}
                      type="button"
                      onMouseEnter={() => prepareTrack(track.sourceId)}
                      onPointerDown={() => prepareTrack(track.sourceId)}
                      onClick={() => playTrack(track)}
                      className="group text-left"
                    >
                      <img
                        src={track.thumbnailUrl}
                        alt={track.title}
                        width={240}
                        height={240}
                        onError={handleCoverError}
                        className="muze-cover-edge aspect-square w-full rounded-md object-cover transition-transform duration-150 group-hover:scale-[1.02]"
                      />
                      <div className="mt-2.5 truncate text-sm font-semibold text-[var(--text-primary)]">
                        {track.title}
                      </div>
                      <div className="truncate text-[13px] text-[var(--text-secondary)]">
                        {track.artist}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {likedTracks.length > 0 && (
              <section className="flex flex-col gap-3">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-[22px] font-bold tracking-[-0.02em]">Liked songs</h2>
                  <Link
                    to="/library?tab=liked"
                    className="text-[13px] font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                  >
                    View all
                  </Link>
                </div>
                <div className="flex flex-col gap-0.5">
                  {likedTracks.slice(0, 8).map((track, idx) => (
                    <TrackRow
                      key={track.id}
                      track={track}
                      index={idx}
                      queue={likedTracks}
                      context={{ name: "Liked songs" }}
                    />
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
