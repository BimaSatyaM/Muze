import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type {
  AlbumSummary,
  ArtistSummary,
  ProfileSummary,
  RemotePlaylistSummary,
  Track,
} from "@muze/core";
import { getSearchSuggestions, prepareTrack } from "../lib/api.ts";
import { handleCoverError } from "../lib/cover.ts";
import { usePlayerStore } from "../store/player.ts";
import { AddToPlaylistButton } from "./AddToPlaylistButton.tsx";
import { CloseIcon, PlayIcon, SearchIcon } from "./Icons.tsx";

interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  onSubmitQuery: (query: string) => void;
  onClear?: () => void;
  autoFocus?: boolean;
  collapsible?: boolean;
  variant?: "default" | "hero";
  placeholder?: string;
  className?: string;
}

type PopupItem =
  | { key: string; kind: "query"; query: string }
  | { key: string; kind: "track"; track: Track }
  | { key: string; kind: "artist"; artist: ArtistSummary }
  | { key: string; kind: "album"; album: AlbumSummary }
  | { key: string; kind: "playlist"; playlist: RemotePlaylistSummary }
  | { key: string; kind: "profile"; profile: ProfileSummary };

function normalizeQuery(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

function renderSuggestionText(text: string, prefix: string) {
  const lowerText = text.toLowerCase();
  const lowerPrefix = prefix.trim().toLowerCase();
  if (!lowerPrefix || !lowerText.startsWith(lowerPrefix)) {
    return <span className="font-medium text-[var(--text-primary)]">{text}</span>;
  }
  const matched = text.slice(0, lowerPrefix.length);
  const rest = text.slice(lowerPrefix.length);
  return (
    <>
      <span className="font-semibold text-[var(--text-primary)]">{matched}</span>
      <span className="text-[var(--text-secondary)]">{rest}</span>
    </>
  );
}

export function SearchBar({
  value,
  onChange,
  onSubmitQuery,
  onClear,
  autoFocus = false,
  collapsible: collapsibleProp = false,
  variant = "default",
  placeholder = "What do you want to listen to?",
  className = "",
}: SearchBarProps) {
  const navigate = useNavigate();
  const playTrack = usePlayerStore((s) => s.playTrack);
  const addRecentSearch = usePlayerStore((s) => s.addRecentSearch);

  const [suggestQuery, setSuggestQuery] = useState("");
  const [popupOpen, setPopupOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 768px)").matches : true,
  );

  const boxRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const leaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!collapsibleProp || typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 768px)");
    const sync = () => setIsDesktopViewport(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [collapsibleProp]);

  // Keep mobile/Android search full-width with no collapse animation
  const collapsible = collapsibleProp && isDesktopViewport;
  const expanded = !collapsible || hovered || focused || popupOpen || value.length > 0;

  useEffect(() => {
    return () => {
      if (leaveTimerRef.current !== null) {
        window.clearTimeout(leaveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const trimmed = value.trim();
    if (!trimmed) {
      setSuggestQuery("");
      setActiveIdx(-1);
      return;
    }
    const timer = window.setTimeout(() => {
      setSuggestQuery(trimmed);
      setActiveIdx(-1);
    }, 140);
    return () => window.clearTimeout(timer);
  }, [value]);

  useEffect(() => {
    if (!popupOpen && !(collapsible && expanded)) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (boxRef.current?.contains(target)) return;
      if (target.closest('[data-muze-playlist-popover="true"]')) return;
      setPopupOpen(false);
      if (collapsible) {
        setHovered(false);
        setFocused(false);
        inputRef.current?.blur();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [popupOpen, collapsible, expanded]);

  const { data: suggestions, isFetching: suggestFetching } = useQuery({
    queryKey: ["search-suggestions", suggestQuery],
    queryFn: ({ signal }) => getSearchSuggestions(suggestQuery, signal),
    enabled: popupOpen && suggestQuery.length > 0,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
  });

  const activeSuggestions = popupOpen && suggestQuery ? suggestions : undefined;

  const popupItems = useMemo<PopupItem[]>(() => {
    if (!activeSuggestions) return [];
    const out: PopupItem[] = [];
    const seenQueries = new Set<string>([normalizeQuery(suggestQuery)]);
    let queryCount = 0;

    for (const q of activeSuggestions.queries) {
      const norm = normalizeQuery(q);
      if (!norm || seenQueries.has(norm)) continue;
      seenQueries.add(norm);
      out.push({ key: `q:${q}`, kind: "query", query: q });
      queryCount += 1;
      if (queryCount >= 3) break;
    }

    const knownArtistTracks = activeSuggestions.tracks.filter((t) => t.artist !== "Unknown artist");
    const preferredTracks = (knownArtistTracks.length > 0 ? knownArtistTracks : activeSuggestions.tracks).slice(0, 3);
    let entityCount = 0;

    for (const track of preferredTracks) {
      if (entityCount >= 5) break;
      out.push({ key: `t:${track.id}`, kind: "track", track });
      entityCount += 1;
    }
    for (const artist of activeSuggestions.artists) {
      if (entityCount >= 5) break;
      out.push({ key: `ar:${artist.id}`, kind: "artist", artist });
      entityCount += 1;
    }
    for (const playlist of activeSuggestions.playlists ?? []) {
      if (entityCount >= 5) break;
      out.push({ key: `pl:${playlist.id}`, kind: "playlist", playlist });
      entityCount += 1;
    }
    for (const profile of activeSuggestions.profiles ?? []) {
      if (entityCount >= 5) break;
      out.push({ key: `pr:${profile.id}`, kind: "profile", profile });
      entityCount += 1;
    }
    for (const album of activeSuggestions.albums) {
      if (entityCount >= 5) break;
      out.push({ key: `al:${album.id}`, kind: "album", album });
      entityCount += 1;
    }
    return out;
  }, [activeSuggestions, suggestQuery]);

  const activatePopupItem = (item: PopupItem) => {
    setPopupOpen(false);
    setActiveIdx(-1);
    if (item.kind === "query") {
      onChange(item.query);
      onSubmitQuery(item.query);
      return;
    }
    if (item.kind === "track") {
      playTrack(item.track);
      addRecentSearch(item.track.title);
      return;
    }
    if (item.kind === "artist") {
      addRecentSearch(item.artist.name);
      navigate(`/artist/${encodeURIComponent(item.artist.id)}`);
      return;
    }
    if (item.kind === "playlist") {
      addRecentSearch(item.playlist.title);
      navigate(`/playlist/${encodeURIComponent(item.playlist.id)}`);
      return;
    }
    if (item.kind === "profile") {
      addRecentSearch(item.profile.name);
      navigate(`/profile/${encodeURIComponent(item.profile.id)}`);
      return;
    }
    addRecentSearch(item.album.title);
    navigate(`/album/${encodeURIComponent(item.album.id)}`);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (popupOpen && activeIdx >= 0 && popupItems[activeIdx]) {
      activatePopupItem(popupItems[activeIdx]);
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) return;
    setPopupOpen(false);
    setActiveIdx(-1);
    onSubmitQuery(trimmed);
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!popupOpen) {
      if (e.key === "ArrowDown" && value.trim()) {
        setPopupOpen(true);
      } else if (e.key === "Escape" && collapsible && !value.trim()) {
        setFocused(false);
        setHovered(false);
        inputRef.current?.blur();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setPopupOpen(false);
      setActiveIdx(-1);
      return;
    }
    if (popupItems.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((prev) => (prev + 1) % popupItems.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((prev) => (prev <= 0 ? popupItems.length - 1 : prev - 1));
    }
  };

  const handleMouseEnter = () => {
    if (!collapsible) return;
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    setHovered(true);
  };

  const handleMouseLeave = () => {
    if (!collapsible) return;
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
    }
    leaveTimerRef.current = window.setTimeout(() => {
      leaveTimerRef.current = null;
      setHovered(false);
    }, 180);
  };

  const expandAndFocus = () => {
    setHovered(true);
    setFocused(true);
    inputRef.current?.focus({ preventScroll: true });
    if (value.trim()) setPopupOpen(true);
  };

  const showPopup =
    expanded && popupOpen && suggestQuery.length > 0 && (popupItems.length > 0 || suggestFetching);
  const queryItems = popupItems.filter((item): item is Extract<PopupItem, { kind: "query" }> => item.kind === "query");
  const entityItems = popupItems.filter((item) => item.kind !== "query");

  const isHero = variant === "hero";
  const boxWidthClass = collapsible
    ? `muze-search-ease transition-[width] ${expanded ? "w-full" : "w-11"}`
    : "w-full";

  const shellClass = isHero
    ? "muze-glass muze-glass-pill relative flex h-11 w-full items-center overflow-hidden rounded-full text-[var(--text-primary)]"
    : "muze-groove flex items-center gap-3 rounded-xl bg-[var(--bg-panel)] px-4 py-2.5";

  const inputSection = (
    <>
      <input
        ref={inputRef}
        id={`muze-search-${variant}`}
        name={`muze-search-${variant}`}
        type="text"
        value={value}
        tabIndex={expanded ? 0 : -1}
        onFocus={() => {
          setFocused(true);
          if (value.trim()) setPopupOpen(true);
        }}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next);
          if (next.trim()) {
            setPopupOpen(true);
          } else {
            setPopupOpen(false);
          }
        }}
        onKeyDown={onInputKeyDown}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={showPopup}
        aria-autocomplete="list"
        className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none"
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange("");
            setSuggestQuery("");
            setPopupOpen(false);
            setActiveIdx(-1);
            onClear?.();
            inputRef.current?.focus({ preventScroll: true });
          }}
          aria-label="Clear search"
          className="shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      )}
    </>
  );

  return (
    <div
      ref={boxRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={`pointer-events-auto relative ${boxWidthClass} ${className}`}
    >
      <form onSubmit={onSubmit} autoComplete="off">
        <label htmlFor={`muze-search-${variant}`} className="sr-only">
          Search songs, playlists, artists, or people
        </label>
        <div className={shellClass}>
          {isHero ? (
            <button
              type="button"
              onClick={expandAndFocus}
              aria-label="Search"
              className="relative z-10 flex h-11 w-11 shrink-0 items-center justify-center text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              <SearchIcon className="h-4 w-4 shrink-0" />
            </button>
          ) : (
            <SearchIcon className="relative z-10 h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
          )}
          <div
            className={`relative z-10 flex min-w-0 flex-1 items-center gap-2 ${
              isHero ? "pr-4" : ""
            } ${
              collapsible
                ? `transition-opacity ${
                    expanded ? "opacity-100 delay-75 duration-200" : "pointer-events-none opacity-0 duration-100"
                  }`
                : ""
            }`}
          >
            {inputSection}
          </div>
        </div>
      </form>

      {showPopup && (
        <div
          role="listbox"
          aria-label="Search suggestions"
          className="absolute top-full right-0 left-0 z-40 mt-1.5 max-h-[340px] overflow-y-auto rounded-xl border border-[var(--glass-edge)] bg-[var(--glass-solid)] p-1.5 text-[var(--text-primary)] shadow-[var(--glass-shadow)]"
        >
          <div className="flex items-center justify-between px-2.5 py-1 text-[10px] text-[var(--text-secondary)]">
            <span>&uarr; &darr; Navigate</span>
            <span>Enter Search</span>
          </div>

          {suggestFetching && popupItems.length === 0 ? (
            <div aria-hidden="true" className="flex flex-col gap-1 px-1 py-1">
              {Array.from({ length: 3 }, (_, idx) => (
                <div key={idx} className="flex items-center gap-2.5 px-2 py-1">
                  <div className="h-8 w-8 shrink-0 rounded-md muze-skeleton" />
                  <div className="flex flex-1 flex-col gap-1">
                    <div className="h-3 w-40 max-w-full rounded muze-skeleton" />
                    <div className="h-2.5 w-24 rounded muze-skeleton" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col">
              {queryItems.map((item) => {
                const idx = popupItems.indexOf(item);
                const isSelected = idx === activeIdx;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => activatePopupItem(item)}
                    className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                      isSelected ? "bg-[var(--bg-card-hover)]" : "hover:bg-[var(--bg-card-hover)]"
                    }`}
                  >
                    <SearchIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                    <span className="truncate">{renderSuggestionText(item.query, suggestQuery)}</span>
                  </button>
                );
              })}

              {entityItems.length > 0 && (
                <div className={`flex flex-col ${queryItems.length > 0 ? "mt-1" : ""}`}>
                  {entityItems.map((item) => {
                    const idx = popupItems.indexOf(item);
                    const isSelected = idx === activeIdx;

                    if (item.kind === "track") {
                      const { track } = item;
                      return (
                        <div
                          key={item.key}
                          role="option"
                          aria-selected={isSelected}
                          onMouseEnter={() => {
                            setActiveIdx(idx);
                            prepareTrack(track.sourceId);
                          }}
                          className={`group flex items-center gap-1.5 rounded-lg pr-1.5 transition-colors ${
                            isSelected ? "bg-[var(--bg-card-hover)]" : "hover:bg-[var(--bg-card-hover)]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => activatePopupItem(item)}
                            className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-left"
                          >
                            <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-md bg-[var(--bg-panel)]">
                              <img
                                src={track.thumbnailUrl}
                                alt={track.title}
                                width={32}
                                height={32}
                                onError={handleCoverError}
                                className="muze-cover-edge h-8 w-8 object-cover"
                              />
                              <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100">
                                <PlayIcon className="h-3 w-3" />
                              </span>
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[13px] font-semibold leading-tight text-[var(--text-primary)]">
                                {track.title}
                              </div>
                              <div className="truncate text-[11px] leading-tight text-[var(--text-secondary)]">
                                Song &middot; {track.artist}
                              </div>
                            </div>
                          </button>
                          <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                            <AddToPlaylistButton track={track} />
                          </div>
                        </div>
                      );
                    }

                    if (item.kind === "artist") {
                      const { artist } = item;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onMouseEnter={() => setActiveIdx(idx)}
                          onClick={() => activatePopupItem(item)}
                          className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                            isSelected ? "bg-[var(--bg-card-hover)]" : "hover:bg-[var(--bg-card-hover)]"
                          }`}
                        >
                          {artist.thumbnailUrl ? (
                            <img
                              src={artist.thumbnailUrl}
                              alt={artist.name}
                              width={32}
                              height={32}
                              onError={handleCoverError}
                              className="muze-cover-edge h-8 w-8 shrink-0 rounded-full object-cover"
                            />
                          ) : (
                            <div className="h-8 w-8 shrink-0 rounded-full bg-[var(--bg-panel)]" aria-hidden="true" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-semibold leading-tight text-[var(--text-primary)]">
                              {artist.name}
                            </div>
                            <div className="truncate text-[11px] leading-tight text-[var(--text-secondary)]">
                              Artist{artist.subtitle ? ` · ${artist.subtitle}` : ""}
                            </div>
                          </div>
                        </button>
                      );
                    }

                    if (item.kind === "playlist") {
                      const { playlist } = item;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onMouseEnter={() => setActiveIdx(idx)}
                          onClick={() => activatePopupItem(item)}
                          className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                            isSelected ? "bg-[var(--bg-card-hover)]" : "hover:bg-[var(--bg-card-hover)]"
                          }`}
                        >
                          {playlist.thumbnailUrl ? (
                            <img
                              src={playlist.thumbnailUrl}
                              alt={playlist.title}
                              width={32}
                              height={32}
                              onError={handleCoverError}
                              className="muze-cover-edge h-8 w-8 shrink-0 rounded-md object-cover"
                            />
                          ) : (
                            <div className="h-8 w-8 shrink-0 rounded-md bg-[var(--bg-panel)]" aria-hidden="true" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-semibold leading-tight text-[var(--text-primary)]">
                              {playlist.title}
                            </div>
                            <div className="truncate text-[11px] leading-tight text-[var(--text-secondary)]">
                              Playlist{playlist.subtitle ? ` · ${playlist.subtitle}` : ""}
                            </div>
                          </div>
                        </button>
                      );
                    }

                    if (item.kind === "profile") {
                      const { profile } = item;
                      const sub = profile.subtitle ?? profile.handle;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onMouseEnter={() => setActiveIdx(idx)}
                          onClick={() => activatePopupItem(item)}
                          className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                            isSelected ? "bg-[var(--bg-card-hover)]" : "hover:bg-[var(--bg-card-hover)]"
                          }`}
                        >
                          {profile.thumbnailUrl ? (
                            <img
                              src={profile.thumbnailUrl}
                              alt={profile.name}
                              width={32}
                              height={32}
                              onError={handleCoverError}
                              className="muze-cover-edge h-8 w-8 shrink-0 rounded-full object-cover"
                            />
                          ) : (
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-panel)] text-xs font-bold text-[var(--text-secondary)]" aria-hidden="true">
                              {profile.name.trim().charAt(0).toUpperCase() || "U"}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-semibold leading-tight text-[var(--text-primary)]">
                              {profile.name}
                            </div>
                            <div className="truncate text-[11px] leading-tight text-[var(--text-secondary)]">
                              Profile{sub ? ` · ${sub}` : ""}
                            </div>
                          </div>
                        </button>
                      );
                    }

                    const { album } = item;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setActiveIdx(idx)}
                        onClick={() => activatePopupItem(item)}
                        className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                          isSelected ? "bg-[var(--bg-card-hover)]" : "hover:bg-[var(--bg-card-hover)]"
                        }`}
                      >
                        {album.thumbnailUrl ? (
                          <img
                            src={album.thumbnailUrl}
                            alt={album.title}
                            width={32}
                            height={32}
                            onError={handleCoverError}
                            className="muze-cover-edge h-8 w-8 shrink-0 rounded-md object-cover"
                          />
                        ) : (
                          <div className="h-8 w-8 shrink-0 rounded-md bg-[var(--bg-panel)]" aria-hidden="true" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-semibold leading-tight text-[var(--text-primary)]">
                            {album.title}
                          </div>
                          <div className="truncate text-[11px] leading-tight text-[var(--text-secondary)]">
                            Album &middot; {album.artist}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
