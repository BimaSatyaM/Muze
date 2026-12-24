import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ProfileSummary } from "@muze/core";
import { getBrowseCovers, prepareTrack, searchCatalog } from "../lib/api.ts";
import { handleCoverError } from "../lib/cover.ts";
import { ChevronDownIcon, CloseIcon, PlayIcon, SearchIcon } from "../components/Icons.tsx";
import { SearchBar } from "../components/SearchBar.tsx";
import { SearchResultsSkeleton } from "../components/Skeletons.tsx";
import { TrackRow } from "../components/TrackRow.tsx";
import { usePlayerStore } from "../store/player.ts";

type SearchFilter = "all" | "songs" | "playlists" | "people" | "artists" | "albums";

function ProfileAvatar({ profile }: { profile: ProfileSummary }) {
  const [failed, setFailed] = useState(false);
  const initial = profile.name.trim().charAt(0).toUpperCase() || "U";
  if (!profile.thumbnailUrl || failed) {
    return (
      <div
        aria-hidden="true"
        className="muze-cover-edge flex aspect-square w-full items-center justify-center rounded-full bg-[var(--bg-panel)] text-2xl font-bold text-[var(--text-secondary)] transition-transform duration-150 group-hover:scale-[1.02]"
      >
        {initial}
      </div>
    );
  }
  return (
    <img
      src={profile.thumbnailUrl}
      alt={profile.name}
      width={240}
      height={240}
      loading="lazy"
      onError={() => setFailed(true)}
      className="muze-cover-edge aspect-square w-full rounded-full object-cover transition-transform duration-150 group-hover:scale-[1.02]"
    />
  );
}

const BROWSE_MOODS = [
  {
    label: "Late Night",
    query: "late night chill",
    bg: "#121b29",
    ambient:
      "radial-gradient(circle at 82% 80%, rgba(96, 152, 224, 0.42), transparent 62%), radial-gradient(circle at 18% 18%, rgba(58, 92, 148, 0.28), transparent 58%)",
  },
  {
    label: "Acoustic",
    query: "acoustic sessions",
    bg: "#2c1b12",
    ambient:
      "radial-gradient(circle at 82% 80%, rgba(226, 154, 78, 0.44), transparent 62%), radial-gradient(circle at 18% 18%, rgba(154, 92, 46, 0.28), transparent 58%)",
  },
  {
    label: "Ambient",
    query: "ambient instrumental",
    bg: "#132622",
    ambient:
      "radial-gradient(circle at 82% 80%, rgba(86, 184, 156, 0.38), transparent 62%), radial-gradient(circle at 18% 18%, rgba(44, 108, 94, 0.28), transparent 58%)",
  },
  {
    label: "Indie Folk",
    query: "indie folk",
    bg: "#321b16",
    ambient:
      "radial-gradient(circle at 82% 80%, rgba(224, 122, 86, 0.42), transparent 62%), radial-gradient(circle at 18% 18%, rgba(164, 76, 52, 0.26), transparent 58%)",
  },
  {
    label: "Lo-Fi Beats",
    query: "lofi beats",
    bg: "#1f1829",
    ambient:
      "radial-gradient(circle at 82% 80%, rgba(176, 134, 196, 0.38), transparent 62%), radial-gradient(circle at 18% 18%, rgba(208, 128, 138, 0.22), transparent 58%)",
  },
  {
    label: "Focus",
    query: "deep focus piano",
    bg: "#1f2119",
    ambient:
      "radial-gradient(circle at 82% 80%, rgba(174, 184, 126, 0.36), transparent 62%), radial-gradient(circle at 18% 18%, rgba(114, 128, 98, 0.26), transparent 58%)",
  },
] as const;

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = (searchParams.get("q") ?? "").trim();

  const [input, setInput] = useState(initialQuery);
  const [submitted, setSubmitted] = useState(initialQuery);
  const [showMoreSongs, setShowMoreSongs] = useState(false);
  const [filter, setFilter] = useState<SearchFilter>("all");

  const lastUrlQueryRef = useRef(initialQuery);

  const playTrack = usePlayerStore((s) => s.playTrack);
  const recentSearches = usePlayerStore((s) => s.recentSearches);
  const addRecentSearch = usePlayerStore((s) => s.addRecentSearch);
  const removeRecentSearch = usePlayerStore((s) => s.removeRecentSearch);
  const clearRecentSearches = usePlayerStore((s) => s.clearRecentSearches);

  useEffect(() => {
    const paramQ = (searchParams.get("q") ?? "").trim();
    if (paramQ !== lastUrlQueryRef.current) {
      lastUrlQueryRef.current = paramQ;
      setInput(paramQ);
      setSubmitted(paramQ);
    }
  }, [searchParams]);

  const { data: browseCovers = {} } = useQuery({
    queryKey: ["browse-covers"],
    queryFn: () => getBrowseCovers(BROWSE_MOODS),
    staleTime: 1000 * 60 * 60,
  });

  const { data: results, isFetching, isPlaceholderData, error } = useQuery({
    queryKey: ["search", submitted],
    queryFn: ({ signal }) => searchCatalog(submitted, signal),
    enabled: submitted.length > 0,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
  });

  const runSearch = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setInput(trimmed);
    setSubmitted(trimmed);
    lastUrlQueryRef.current = trimmed;
    setSearchParams({ q: trimmed });
    addRecentSearch(trimmed);
  };

  const activeResults = submitted ? results : undefined;
  const tracks = activeResults?.tracks ?? [];
  const artists = activeResults?.artists ?? [];
  const albums = activeResults?.albums ?? [];
  const playlists = activeResults?.playlists ?? [];
  const profiles = activeResults?.profiles ?? [];
  const topTrack = tracks[0] ?? null;
  const hasAnyResults =
    tracks.length > 0 ||
    playlists.length > 0 ||
    profiles.length > 0 ||
    artists.length > 0 ||
    albums.length > 0;

  const filterTabs: Array<{ id: SearchFilter; label: string; count?: number }> = [
    { id: "all", label: "All" },
    ...(tracks.length > 0 ? [{ id: "songs" as const, label: "Songs", count: tracks.length }] : []),
    ...(playlists.length > 0 ? [{ id: "playlists" as const, label: "Playlists", count: playlists.length }] : []),
    ...(profiles.length > 0 ? [{ id: "people" as const, label: "People", count: profiles.length }] : []),
    ...(artists.length > 0 ? [{ id: "artists" as const, label: "Artists", count: artists.length }] : []),
    ...(albums.length > 0 ? [{ id: "albums" as const, label: "Albums", count: albums.length }] : []),
  ];
  const activeFilter: SearchFilter = filterTabs.some((t) => t.id === filter) ? filter : "all";

  useEffect(() => {
    setShowMoreSongs(false);
    setFilter("all");
  }, [submitted]);

  useEffect(() => {
    if (topTrack) prepareTrack(topTrack.sourceId);
  }, [topTrack?.sourceId]);

  return (
    <div className="muze-right-pad flex flex-col gap-6 px-4 pt-5 pb-40 md:gap-8 md:px-10 md:pt-9 md:pb-36 md:pl-[268px]">
      <header className="flex flex-col gap-3.5 sm:gap-4">
        <h1 className="text-2xl font-bold tracking-[-0.02em] sm:text-[28px]">Search</h1>
        <SearchBar
          value={input}
          onChange={(val) => {
            setInput(val);
            if (!val.trim()) {
              setSubmitted("");
              lastUrlQueryRef.current = "";
              setSearchParams({}, { replace: true });
            }
          }}
          onSubmitQuery={runSearch}
          onClear={() => {
            setInput("");
            setSubmitted("");
            lastUrlQueryRef.current = "";
            setSearchParams({}, { replace: true });
          }}
          placeholder="Search songs, playlists, artists, or people..."
          autoFocus
          className="max-w-lg"
        />
      </header>

      {error && (
        <p role="alert" className="text-sm text-[var(--primary)]">
          {error instanceof Error ? error.message : "Search failed. Check that the local API is running."}
        </p>
      )}

      {submitted && isFetching && !activeResults && <SearchResultsSkeleton />}

      {submitted && !isFetching && activeResults && !hasAnyResults && (
        <p className="text-sm text-[var(--text-secondary)]">
          No results matched &ldquo;{submitted}&rdquo;. Try a different spelling or artist name.
        </p>
      )}

      {activeResults && hasAnyResults && (
        <div
          className={`flex flex-col gap-8 ${isPlaceholderData && isFetching ? "opacity-65 transition-opacity" : ""}`}
        >
          {filterTabs.length > 2 && (
            <nav
              aria-label="Filter search results"
              className="flex flex-nowrap items-center gap-5 overflow-x-auto whitespace-nowrap pb-0.5 sm:flex-wrap sm:gap-6"
            >
              {filterTabs.map((tab) => {
                const selected = activeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    aria-current={selected ? "page" : undefined}
                    className={`inline-flex items-baseline gap-1.5 border-b-2 pb-1.5 text-sm font-semibold transition-colors ${
                      selected
                        ? "border-[var(--primary)] text-[var(--primary)]"
                        : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined && (
                      <span className="text-xs font-semibold tabular-nums opacity-60">
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          )}

          {activeFilter === "songs" && tracks.length > 0 && (
            <section className="flex flex-col gap-3">
              <div className="flex items-baseline gap-2.5">
                <h2 className="text-[18px] font-bold tracking-[-0.02em]">Songs</h2>
                <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                  {tracks.length}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                {tracks.map((track, idx) => (
                  <TrackRow key={track.id} track={track} index={idx} queue={tracks} />
                ))}
              </div>
            </section>
          )}

      {activeFilter === "all" && tracks.length > 0 && topTrack && (
        <section className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[310px_1fr]">
          <div className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Top result</h2>
            <div className="relative flex flex-col gap-4 rounded-xl bg-[var(--bg-panel)] p-5">
              <img
                src={topTrack.thumbnailUrl}
                alt={topTrack.title}
                width={88}
                height={88}
                onError={handleCoverError}
                className="muze-cover-edge h-[88px] w-[88px] rounded-lg object-cover"
              />
              <div className="pr-12">
                <div className="truncate text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]">
                  {topTrack.title}
                </div>
                <div className="mt-0.5 truncate text-[13px] text-[var(--text-secondary)]">
                  {topTrack.artistId ? (
                    <Link
                      to={`/artist/${encodeURIComponent(topTrack.artistId)}`}
                      className="hover:text-[var(--text-primary)] hover:underline"
                    >
                      {topTrack.artist}
                    </Link>
                  ) : (
                    topTrack.artist
                  )}
                  {topTrack.album && topTrack.albumId ? (
                    <>
                      {" · "}
                      <Link
                        to={`/album/${encodeURIComponent(topTrack.albumId)}`}
                        className="hover:text-[var(--text-primary)] hover:underline"
                      >
                        {topTrack.album}
                      </Link>
                    </>
                  ) : topTrack.album ? (
                    ` · ${topTrack.album}`
                  ) : (
                    ""
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => playTrack(topTrack)}
                aria-label={`Play ${topTrack.title}`}
                className="muze-btn-primary absolute right-5 bottom-5 flex h-11 w-11 items-center justify-center rounded-full active:scale-95"
              >
                <PlayIcon />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-baseline gap-2">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">Songs</h2>
              <span className="text-xs tabular-nums text-[var(--text-secondary)]">
                {tracks.length}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              {(showMoreSongs ? tracks : tracks.slice(0, 6)).map((track, idx) => (
                <TrackRow key={track.id} track={track} index={idx} queue={[track]} />
              ))}
            </div>
            {tracks.length > 6 && (
              <button
                type="button"
                aria-expanded={showMoreSongs}
                onClick={() => setShowMoreSongs((v) => !v)}
                className="mt-1 inline-flex items-center gap-1.5 self-start px-3 py-1 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                <span>{showMoreSongs ? "Show less" : "More songs"}</span>
                {!showMoreSongs && (
                  <span className="tabular-nums opacity-65">{tracks.length - 6}</span>
                )}
                <ChevronDownIcon
                  className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                    showMoreSongs ? "rotate-180" : ""
                  }`}
                />
              </button>
            )}
          </div>
        </section>
      )}

      {(activeFilter === "all" || activeFilter === "playlists") && playlists.length > 0 && (
        <section className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-[18px] font-bold tracking-[-0.02em]">Playlists</h2>
              <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                {playlists.length}
              </span>
            </div>
            {activeFilter === "all" && playlists.length > 6 && (
              <button
                type="button"
                onClick={() => setFilter("playlists")}
                className="text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                View all
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {(activeFilter === "playlists" ? playlists : playlists.slice(0, 6)).map((pl) => (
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

      {(activeFilter === "all" || activeFilter === "people") && profiles.length > 0 && (
        <section className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-[18px] font-bold tracking-[-0.02em]">People</h2>
              <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                {profiles.length}
              </span>
            </div>
            {activeFilter === "all" && profiles.length > 6 && (
              <button
                type="button"
                onClick={() => setFilter("people")}
                className="text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                View all
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {(activeFilter === "people" ? profiles : profiles.slice(0, 6)).map((profile) => {
              const sub = profile.subtitle ?? profile.handle;
              return (
                <Link
                  key={profile.id}
                  to={`/profile/${encodeURIComponent(profile.id)}`}
                  className="group text-left"
                >
                  <ProfileAvatar profile={profile} />
                  <div className="mt-2.5 truncate text-sm font-semibold text-[var(--text-primary)]">
                    {profile.name}
                  </div>
                  {sub && (
                    <div className="truncate text-[13px] text-[var(--text-secondary)]">
                      {sub}
                    </div>
                  )}
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {(activeFilter === "all" || activeFilter === "artists") && artists.length > 0 && (
        <section className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-[18px] font-bold tracking-[-0.02em]">Artists</h2>
              <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                {artists.length}
              </span>
            </div>
            {activeFilter === "all" && artists.length > 6 && (
              <button
                type="button"
                onClick={() => setFilter("artists")}
                className="text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                View all
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {(activeFilter === "artists" ? artists : artists.slice(0, 6)).map((artist) => (
              <Link
                key={artist.id}
                to={`/artist/${encodeURIComponent(artist.id)}`}
                className="group text-left"
              >
                {artist.thumbnailUrl ? (
                  <img
                    src={artist.thumbnailUrl}
                    alt={artist.name}
                    width={240}
                    height={240}
                    loading="lazy"
                    onError={handleCoverError}
                    className="muze-cover-edge aspect-square w-full rounded-full object-cover transition-transform duration-150 group-hover:scale-[1.02]"
                  />
                ) : (
                  <div className="muze-cover-edge aspect-square w-full rounded-full bg-[var(--bg-panel)]" aria-hidden="true" />
                )}
                <div className="mt-2.5 truncate text-sm font-semibold text-[var(--text-primary)]">
                  {artist.name}
                </div>
                {artist.subtitle && (
                  <div className="truncate text-[13px] text-[var(--text-secondary)]">
                    {artist.subtitle}
                  </div>
                )}
              </Link>
            ))}
          </div>
        </section>
      )}

      {(activeFilter === "all" || activeFilter === "albums") && albums.length > 0 && (
        <section className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-[18px] font-bold tracking-[-0.02em]">Albums</h2>
              <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                {albums.length}
              </span>
            </div>
            {activeFilter === "all" && albums.length > 6 && (
              <button
                type="button"
                onClick={() => setFilter("albums")}
                className="text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                View all
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {(activeFilter === "albums" ? albums : albums.slice(0, 6)).map((album) => (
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
                <div className="truncate text-[13px] text-[var(--text-secondary)]">
                  {album.artist}
                  {album.year ? ` · ${album.year}` : ""}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
        </div>
      )}

      <section className="flex flex-col gap-3.5">
        <h2 className="text-[18px] font-bold tracking-[-0.02em]">Browse</h2>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-6">
          {BROWSE_MOODS.map((mood) => {
            const cover = browseCovers[mood.label];
            return (
              <button
                key={mood.label}
                type="button"
                onClick={() => runSearch(mood.query)}
                style={{ backgroundColor: mood.bg }}
                className="muze-cover-edge group relative flex h-[92px] items-start justify-start overflow-hidden rounded-xl p-3.5 text-left text-sm font-bold text-[#f6ede4] transition-transform duration-150 hover:scale-[1.02] sm:h-[108px] sm:p-4"
              >
                {cover && (
                  <img
                    src={cover}
                    alt=""
                    aria-hidden="true"
                    loading="lazy"
                    decoding="async"
                    onError={handleCoverError}
                    className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-30 blur-2xl saturate-150 transition-opacity duration-300 group-hover:opacity-40"
                  />
                )}
                <div
                  aria-hidden="true"
                  style={{ backgroundImage: mood.ambient }}
                  className="pointer-events-none absolute inset-0"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-br from-black/25 via-transparent to-black/35"
                />
                <span className="relative z-10 max-w-[78%] leading-snug drop-shadow-[0_1px_6px_rgba(0,0,0,0.4)]">
                  {mood.label}
                </span>
                {cover && (
                  <img
                    src={cover}
                    alt=""
                    aria-hidden="true"
                    width={68}
                    height={68}
                    loading="lazy"
                    decoding="async"
                    onError={handleCoverError}
                    className="pointer-events-none absolute -right-2 -bottom-3 z-10 h-[68px] w-[68px] rotate-[18deg] rounded-lg object-cover shadow-[0_10px_22px_rgba(0,0,0,0.48)] transition-transform duration-200 group-hover:scale-105 group-hover:rotate-[13deg]"
                  />
                )}
              </button>
            );
          })}
        </div>
      </section>

      {recentSearches.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[18px] font-bold tracking-[-0.02em]">Recent searches</h2>
            <button
              type="button"
              onClick={clearRecentSearches}
              className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Clear
            </button>
          </div>
          <div className="flex flex-col gap-0.5">
            {recentSearches.map((item) => (
              <div
                key={item}
                className="flex items-center justify-between rounded-lg px-3 py-2 hover:bg-[var(--bg-card-hover)]"
              >
                <button
                  type="button"
                  onClick={() => runSearch(item)}
                  className="flex flex-1 items-center gap-3 text-left text-sm font-medium text-[var(--text-primary)]"
                >
                  <SearchIcon className="h-4 w-4 text-[var(--text-secondary)]" />
                  <span>{item}</span>
                </button>
                <button
                  type="button"
                  onClick={() => removeRecentSearch(item)}
                  aria-label={`Remove ${item} from recent searches`}
                  className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <CloseIcon className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
