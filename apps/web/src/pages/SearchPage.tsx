import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { searchCatalog, prepareTrack } from "../lib/api.ts";
import { handleCoverError } from "../lib/cover.ts";
import { CloseIcon, PlayIcon, SearchIcon } from "../components/Icons.tsx";
import { TrackRow } from "../components/TrackRow.tsx";
import { usePlayerStore } from "../store/player.ts";

const BROWSE_MOODS = [
  { label: "Late Night", query: "late night chill", bg: "#26323D" },
  { label: "Acoustic", query: "acoustic sessions", bg: "#3B2A22" },
  { label: "Ambient", query: "ambient instrumental", bg: "#263832" },
  { label: "Indie Folk", query: "indie folk", bg: "#422A24" },
  { label: "Lo-Fi Beats", query: "lofi beats", bg: "#2D2834" },
  { label: "Focus", query: "focus study music", bg: "#343026" },
] as const;

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";

  const [input, setInput] = useState(initialQuery);
  const [submitted, setSubmitted] = useState(initialQuery.trim());

  const playTrack = usePlayerStore((s) => s.playTrack);
  const recentSearches = usePlayerStore((s) => s.recentSearches);
  const addRecentSearch = usePlayerStore((s) => s.addRecentSearch);
  const removeRecentSearch = usePlayerStore((s) => s.removeRecentSearch);
  const clearRecentSearches = usePlayerStore((s) => s.clearRecentSearches);

  useEffect(() => {
    const paramQ = (searchParams.get("q") ?? "").trim();
    if (paramQ && paramQ !== submitted) {
      setInput(paramQ);
      setSubmitted(paramQ);
    }
  }, [searchParams, submitted]);

  const { data: results, isFetching, error } = useQuery({
    queryKey: ["search", submitted],
    queryFn: () => searchCatalog(submitted),
    enabled: submitted.length > 0,
    staleTime: 1000 * 60 * 5,
  });

  const runSearch = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setInput(trimmed);
    setSubmitted(trimmed);
    setSearchParams({ q: trimmed });
    addRecentSearch(trimmed);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    runSearch(input);
  };

  const tracks = results?.tracks ?? [];
  const artists = results?.artists ?? [];
  const albums = results?.albums ?? [];
  const topTrack = tracks[0] ?? null;
  const hasAnyResults = tracks.length > 0 || artists.length > 0 || albums.length > 0;

  useEffect(() => {
    if (topTrack) prepareTrack(topTrack.sourceId);
  }, [topTrack?.sourceId]);

  return (
    <div className="muze-right-pad flex flex-col gap-8 px-6 pt-9 pb-36 md:px-10 md:pl-[268px]">
      <header className="flex flex-col gap-4">
        <h1 className="text-[28px] font-bold tracking-[-0.02em]">Search</h1>
        <form onSubmit={onSubmit} className="flex max-w-2xl items-center gap-3">
          <label htmlFor="muze-search" className="sr-only">
            Search songs or artists
          </label>
          <div className="muze-groove flex flex-1 items-center gap-3 rounded-xl bg-[var(--bg-panel)] px-4 py-2.5">
            <SearchIcon className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            <input
              id="muze-search"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Song title, artist, or album..."
              autoFocus
              className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none"
            />
            {input && (
              <button
                type="button"
                onClick={() => {
                  setInput("");
                  setSubmitted("");
                  setSearchParams({});
                }}
                aria-label="Clear search"
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={!input.trim() || isFetching}
            className="muze-btn-primary rounded-full px-5 py-2.5 text-sm font-semibold"
          >
            {isFetching ? "Searching..." : "Search"}
          </button>
        </form>
      </header>

      {error && (
        <p role="alert" className="text-sm text-[var(--primary)]">
          {error instanceof Error ? error.message : "Search failed. Check that the local API is running."}
        </p>
      )}

      {submitted && isFetching && (
        <p className="text-sm text-[var(--text-secondary)]">
          Searching YouTube Music for &ldquo;{submitted}&rdquo;...
        </p>
      )}

      {submitted && !isFetching && results && !hasAnyResults && (
        <p className="text-sm text-[var(--text-secondary)]">
          No results matched &ldquo;{submitted}&rdquo;. Try a different spelling or artist name.
        </p>
      )}

      {tracks.length > 0 && topTrack && (
        <section className="grid grid-cols-1 gap-8 lg:grid-cols-[310px_1fr]">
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
              {tracks.slice(0, 6).map((track, idx) => (
                <TrackRow key={track.id} track={track} index={idx} queue={[track]} />
              ))}
            </div>
          </div>
        </section>
      )}

      {artists.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="text-[18px] font-bold tracking-[-0.02em]">Artists</h2>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {artists.map((artist) => (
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

      {albums.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="text-[18px] font-bold tracking-[-0.02em]">Albums</h2>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {albums.map((album) => (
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

      {tracks.length > 6 && (
        <section className="flex flex-col gap-1">
          <h2 className="mb-2 text-sm font-semibold text-[var(--text-primary)]">More songs</h2>
          {tracks.slice(6).map((track, idx) => (
            <TrackRow key={track.id} track={track} index={idx + 6} queue={[track]} />
          ))}
        </section>
      )}

      <section className="flex flex-col gap-3.5">
        <h2 className="text-[18px] font-bold tracking-[-0.02em]">Browse</h2>
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-6">
          {BROWSE_MOODS.map((mood) => (
            <button
              key={mood.label}
              type="button"
              onClick={() => runSearch(mood.query)}
              style={{ backgroundColor: mood.bg }}
              className="muze-cover-edge relative flex h-24 items-start justify-start overflow-hidden rounded-xl p-4 text-left text-sm font-bold text-[#f6ede4] transition-transform duration-150 hover:scale-[1.02]"
            >
              <span>{mood.label}</span>
            </button>
          ))}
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
