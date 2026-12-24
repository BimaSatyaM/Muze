import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { buildRadioTasteProfile, formatTime, type RemotePlaylistSummary, type Track } from "@muze/core";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  EqualizerIcon,
  HeartIcon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  UserIcon,
} from "../components/Icons.tsx";
import { AddToPlaylistButton } from "../components/AddToPlaylistButton.tsx";
import { PlaylistCover } from "../components/PlaylistCover.tsx";
import { SearchBar } from "../components/SearchBar.tsx";
import { CardShelfSkeleton, CompactTrackGridSkeleton } from "../components/Skeletons.tsx";
import {
  getAlbum,
  getForYouTracks,
  getHomeFeed,
  getRemotePlaylist,
  getTrackRadio,
  prepareTrack,
} from "../lib/api.ts";
import { audioEngine } from "../lib/audio.ts";
import { handleCoverError } from "../lib/cover.ts";
import {
  usePlayerStore,
  type QueueContext,
  type RecentCollection,
} from "../store/player.ts";

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

interface HomeShelfProps {
  title: string;
  subtitle?: string;
  scrollMode?: "rail" | "grid";
  canExpand?: boolean;
  expanded?: boolean;
  onToggleExpand?: () => void;
  headerAction?: ReactNode;
  children: ReactNode;
}

function HomeShelf({
  title,
  subtitle,
  scrollMode = "rail",
  canExpand = false,
  expanded = false,
  onToggleExpand,
  headerAction,
  children,
}: HomeShelfProps) {
  const railRef = useRef<HTMLDivElement>(null);

  const nudgeRail = (direction: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction * Math.max(320, el.clientWidth * 0.72),
      behavior: "smooth",
    });
  };

  return (
    <section className="flex flex-col gap-3 sm:gap-4">
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="min-w-0 truncate text-[19px] font-bold tracking-[-0.02em] text-[var(--text-primary)] sm:text-[22px]">
            {title}
          </h2>
          <div className="flex shrink-0 items-center gap-3.5 sm:gap-4">
            {headerAction}
            {scrollMode === "rail" && !expanded && (
              <div className="hidden items-center gap-1 sm:flex">
                <button
                  type="button"
                  onClick={() => nudgeRail(-1)}
                  aria-label={`Scroll ${title} left`}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
                >
                  <ChevronLeftIcon className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => nudgeRail(1)}
                  aria-label={`Scroll ${title} right`}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
                >
                  <ChevronRightIcon className="h-4 w-4" />
                </button>
              </div>
            )}
            {canExpand && onToggleExpand && (
              <button
                type="button"
                onClick={onToggleExpand}
                className="text-[13px] font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                {expanded ? "Show less" : "Show all"}
              </button>
            )}
          </div>
        </div>
        {subtitle && (
          <p className="truncate text-xs text-[var(--text-secondary)] sm:text-[13px]">
            {subtitle}
          </p>
        )}
      </div>

      {scrollMode === "rail" && !expanded ? (
        <div ref={railRef} className="flex snap-x gap-3.5 overflow-x-auto pb-1 sm:gap-5">
          {children}
        </div>
      ) : scrollMode === "rail" && expanded ? (
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-5 lg:grid-cols-5 xl:grid-cols-6">
          {children}
        </div>
      ) : (
        children
      )}
    </section>
  );
}

interface CompactTrackTileProps {
  track: Track;
  queue: Track[];
  context?: QueueContext;
}

const CompactTrackTile = memo(function CompactTrackTile({
  track,
  queue,
  context,
}: CompactTrackTileProps) {
  const isCurrent = usePlayerStore((s) => s.currentTrack?.id === track.id);
  const isLiked = usePlayerStore((s) => s.likedTracks.some((t) => t.id === track.id));
  const playTrack = usePlayerStore((s) => s.playTrack);
  const toggleLike = usePlayerStore((s) => s.toggleLike);

  return (
    <div
      onMouseEnter={() => prepareTrack(track.sourceId)}
      onPointerDown={() => prepareTrack(track.sourceId)}
      className={`group flex items-center gap-3 rounded-lg px-1.5 py-1.5 transition-colors sm:px-2.5 sm:py-2 ${isCurrent ? "bg-[var(--bg-card-hover)]" : "hover:bg-[var(--bg-card-hover)]"
        }`}
    >
      <button
        type="button"
        onClick={() => playTrack(track, queue, context)}
        aria-label={`Play ${track.title} by ${track.artist}`}
        className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md text-left"
      >
        <img
          src={track.thumbnailUrl}
          alt={track.title}
          width={48}
          height={48}
          loading="lazy"
          decoding="async"
          onError={handleCoverError}
          className="muze-cover-edge h-12 w-12 object-cover"
        />
        <span
          className={`absolute inset-0 flex items-center justify-center bg-black/45 text-white transition-opacity ${isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100"
            }`}
        >
          {isCurrent ? <EqualizerIcon className="h-4 w-4 text-[var(--primary)]" /> : <PlayIcon className="h-4 w-4" />}
        </span>
      </button>

      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => playTrack(track, queue, context)}
          className={`block w-full truncate text-left text-sm font-semibold ${isCurrent ? "text-[var(--primary)]" : "text-[var(--text-primary)]"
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

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={() => toggleLike(track)}
          aria-label={isLiked ? `Unlike ${track.title}` : `Like ${track.title}`}
          className={`shrink-0 p-1.5 transition-colors ${isLiked
              ? "text-[var(--primary)]"
              : "text-[var(--text-secondary)] opacity-75 md:opacity-0 md:group-hover:opacity-100 hover:text-[var(--text-primary)] focus-visible:opacity-100"
            }`}
        >
          <HeartIcon className="h-4 w-4" filled={isLiked} />
        </button>
        <AddToPlaylistButton track={track} hoverReveal />
      </div>

      {track.durationSec > 0 && (
        <span className="hidden w-10 shrink-0 text-right text-xs tabular-nums text-[var(--text-secondary)] sm:inline">
          {formatTime(track.durationSec)}
        </span>
      )}
    </div>
  );
});

interface RemotePlaylistCardProps {
  playlist: RemotePlaylistSummary;
  expanded: boolean;
  busy: boolean;
  isPlaying: boolean;
  onPlay: (pl: RemotePlaylistSummary) => void;
}

function RemotePlaylistCard({
  playlist,
  expanded,
  busy,
  isPlaying,
  onPlay,
}: RemotePlaylistCardProps) {
  return (
    <div className={`group flex flex-col ${expanded ? "w-full" : "w-[138px] shrink-0 snap-start sm:w-[168px]"}`}>
      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--bg-panel)]">
        <Link to={`/playlist/${encodeURIComponent(playlist.id)}`} className="block h-full w-full">
          {playlist.thumbnailUrl ? (
            <img
              src={playlist.thumbnailUrl}
              alt={playlist.title}
              width={240}
              height={240}
              loading="lazy"
              decoding="async"
              onError={handleCoverError}
              className="muze-cover-edge h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="h-full w-full bg-[var(--bg-panel)]" aria-hidden="true" />
          )}
        </Link>
        <button
          type="button"
          disabled={busy}
          onClick={() => onPlay(playlist)}
          aria-label={isPlaying ? `Pause ${playlist.title}` : `Play ${playlist.title}`}
          className={`muze-btn-primary absolute right-2.5 bottom-2.5 flex h-10 w-10 items-center justify-center rounded-full transition-opacity focus-visible:opacity-100 ${
            isPlaying ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
        >
          {isPlaying ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4" />}
        </button>
      </div>
      <Link
        to={`/playlist/${encodeURIComponent(playlist.id)}`}
        className="mt-2.5 truncate text-sm font-semibold text-[var(--text-primary)] hover:underline"
      >
        {playlist.title}
      </Link>
      {playlist.subtitle && (
        <div className="line-clamp-2 text-[13px] leading-snug text-[var(--text-secondary)]">
          {playlist.subtitle}
        </div>
      )}
    </div>
  );
}

export function HomePage() {
  const navigate = useNavigate();
  const recentlyPlayed = usePlayerStore((s) => s.recentlyPlayed);
  const recentCollections = usePlayerStore((s) => s.recentCollections);
  const likedTracks = usePlayerStore((s) => s.likedTracks);
  const playlists = usePlayerStore((s) => s.playlists);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const queueContext = usePlayerStore((s) => s.queueContext);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const addRecentSearch = usePlayerStore((s) => s.addRecentSearch);
  const forYouSnapshot = usePlayerStore((s) => s.forYouSnapshot);
  const refreshForYouSnapshot = usePlayerStore((s) => s.refreshForYouSnapshot);
  const ytMusicSignedIn = usePlayerStore((s) => s.ytMusicSignedIn);
  const ytMusicAccount = usePlayerStore((s) => s.ytMusicAccount);
  const setAccountModalOpen = usePlayerStore((s) => s.setAccountModalOpen);

  const [homeSearch, setHomeSearch] = useState("");
  const [expandedSection, setExpandedSection] = useState<string | null>(null);
  const [busyMixId, setBusyMixId] = useState<string | null>(null);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  const featured = currentTrack ?? recentlyPlayed[0] ?? likedTracks[0] ?? null;

  useEffect(() => {
    refreshForYouSnapshot();
    const timer = window.setInterval(() => {
      refreshForYouSnapshot();
    }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [refreshForYouSnapshot]);

  const seedIds = forYouSnapshot?.seeds ?? [];
  const excludeIds = forYouSnapshot?.exclude ?? [];

  const artistMixes = useMemo(() => {
    const byArtist = new Map<string, { artist: string; track: Track }>();
    for (const track of [...recentlyPlayed, ...likedTracks]) {
      const primary = track.artist.split(/[,&]/)[0]?.trim() || track.artist;
      if (!primary || primary === "Unknown artist") continue;
      const key = primary.toLowerCase();
      if (!byArtist.has(key)) {
        byArtist.set(key, { artist: primary, track });
      }
      if (byArtist.size >= 8) break;
    }
    return Array.from(byArtist.values());
  }, [recentlyPlayed, likedTracks]);

  const { data: feed, isLoading: feedLoading } = useQuery({
    queryKey: ["home-feed"],
    queryFn: getHomeFeed,
    staleTime: 1000 * 60 * 15,
  });

  const seedKey = seedIds.join(",");
  const excludeKey = excludeIds.join(",");
  const {
    data: forYouTracks = [],
    isLoading: forYouLoading,
    isFetching: forYouFetching,
  } = useQuery({
    queryKey: ["home-for-you", seedKey, excludeKey],
    queryFn: () => getForYouTracks(seedIds, excludeIds),
    enabled: seedIds.length > 0,
    staleTime: 1000 * 60 * 30,
    placeholderData: keepPreviousData,
  });

  useEffect(() => {
    if (featured) prepareTrack(featured.sourceId);
  }, [featured?.sourceId]);

  const toggleSection = (key: string) => {
    setExpandedSection((prev) => (prev === key ? null : key));
  };

  const isCollectionActive = (item: RecentCollection): boolean => {
    if (!currentTrack || !queueContext) return false;
    if (item.kind === "liked") return queueContext.kind === "liked";
    if (item.playlistId && queueContext.playlistId === item.playlistId) return true;
    if (item.remotePlaylistId && queueContext.remotePlaylistId === item.remotePlaylistId) return true;
    if (item.albumId && queueContext.albumId === item.albumId) return true;
    return false;
  };

  const isRemotePlaylistActive = (id: string): boolean =>
    Boolean(currentTrack && queueContext?.remotePlaylistId === id);

  const isMixActive = (mixName: string): boolean =>
    Boolean(currentTrack && queueContext?.kind === "mix" && queueContext.name === mixName);

  const isTrackActive = (trackId: string): boolean => currentTrack?.id === trackId;

  const startRadioMix = async (seedTrack: Track, mixName: string) => {
    if (busyMixId === seedTrack.sourceId) return;
    setBusyMixId(seedTrack.sourceId);
    try {
      const store = usePlayerStore.getState();
      const tasteProfile = buildRadioTasteProfile({
        likedTracks: store.likedTracks,
        playlists: store.playlists,
        recentlyPlayed: store.recentlyPlayed,
        trackPlayCounts: store.trackPlayCounts,
        artistPlayCounts: store.artistPlayCounts,
      });
      const radio = await getTrackRadio(seedTrack.sourceId, {
        seedTrack: {
          title: seedTrack.title,
          artist: seedTrack.artist,
          durationSec: seedTrack.durationSec,
        },
        tasteProfile,
        limit: 12,
      });
      const additions = radio.filter((t) => t.id !== seedTrack.id);
      const list = additions.length > 0 ? [seedTrack, ...additions] : [seedTrack];
      playQueue(list, {
        context: {
          name: mixName,
          kind: "mix",
          thumbnailUrl: seedTrack.thumbnailUrl,
        },
      });
      audioEngine.markRadioMixTracks(seedTrack, additions);
    } finally {
      setBusyMixId((prev) => (prev === seedTrack.sourceId ? null : prev));
    }
  };

  const playRemotePlaylist = async (pl: Pick<RemotePlaylistSummary, "id" | "title" | "subtitle" | "thumbnailUrl">) => {
    if (busyMixId === pl.id) return;
    setBusyMixId(pl.id);
    try {
      const detail = await getRemotePlaylist(pl.id);
      if (detail.tracks.length > 0) {
        playQueue(detail.tracks, {
          context: {
            name: detail.title || pl.title,
            kind: "remote-playlist",
            remotePlaylistId: pl.id,
            ...(pl.subtitle ?? detail.subtitle ? { subtitle: pl.subtitle ?? detail.subtitle } : {}),
            thumbnailUrl: pl.thumbnailUrl || detail.thumbnailUrl,
            to: `/playlist/${encodeURIComponent(pl.id)}`,
          },
        });
      } else {
        navigate(`/playlist/${encodeURIComponent(pl.id)}`);
      }
    } catch {
      navigate(`/playlist/${encodeURIComponent(pl.id)}`);
    } finally {
      setBusyMixId((prev) => (prev === pl.id ? null : prev));
    }
  };

  const playRecentCollection = async (item: RecentCollection) => {
    if (item.kind === "liked") {
      if (likedTracks.length > 0) {
        playQueue(likedTracks, {
          context: { name: "Liked songs", kind: "liked", to: "/library?tab=liked" },
        });
      } else {
        navigate(item.to);
      }
      return;
    }
    if (item.kind === "playlist" && item.playlistId) {
      const local = playlists.find((p) => p.id === item.playlistId);
      if (local && local.tracks.length > 0) {
        playQueue(local.tracks, {
          context: {
            name: local.name,
            kind: "playlist",
            playlistId: local.id,
            thumbnailUrl: local.coverUrl || local.tracks[0]?.thumbnailUrl,
            to: item.to,
          },
        });
      } else {
        navigate(item.to);
      }
      return;
    }
    if (item.kind === "remote-playlist" && item.remotePlaylistId) {
      await playRemotePlaylist({
        id: item.remotePlaylistId,
        title: item.title,
        subtitle: item.subtitle,
        thumbnailUrl: item.thumbnailUrl,
      });
      return;
    }
    if (item.kind === "album" && item.albumId) {
      if (busyMixId === item.albumId) return;
      setBusyMixId(item.albumId);
      try {
        const album = await getAlbum(item.albumId);
        if (album.tracks.length > 0) {
          playQueue(album.tracks, {
            context: {
              name: album.title,
              kind: "album",
              albumId: album.id,
              subtitle: album.artist,
              thumbnailUrl: album.thumbnailUrl,
              to: item.to,
            },
          });
        } else {
          navigate(item.to);
        }
      } catch {
        navigate(item.to);
      } finally {
        setBusyMixId((prev) => (prev === item.albumId ? null : prev));
      }
      return;
    }
    navigate(item.to);
  };

  const heroTrack = featured ?? feed?.trendingTracks[0] ?? feed?.quickPicks[0] ?? null;
  const activeCollection =
    currentTrack &&
      queueContext &&
      (queueContext.kind === "playlist" ||
        queueContext.kind === "remote-playlist" ||
        queueContext.kind === "album")
      ? queueContext
      : null;
  const heroArt = activeCollection?.thumbnailUrl || heroTrack?.thumbnailUrl || "";
  const greeting = getGreeting();

  const personalizedTracks =
    forYouTracks.length > 0 ? forYouTracks : (feed?.quickPicks ?? []);
  const personalizedTitle =
    seedIds.length > 0 && forYouTracks.length > 0 ? "Trending for you" : "Quick picks";
  const personalizedSubtitle =
    seedIds.length > 0 && forYouTracks.length > 0
      ? "Fresh songs matched to what you listen to"
      : "Jump straight into popular tracks on YouTube Music";
  const visiblePersonalized =
    expandedSection === "for-you" ? personalizedTracks.slice(0, 16) : personalizedTracks.slice(0, 8);

  const globalHitsPlaylists = feed?.globalHitsPlaylists ?? [];
  const trendingTracks = feed?.trendingTracks ?? [];
  const visibleTrending =
    expandedSection === "trending" ? trendingTracks.slice(0, 12) : trendingTracks.slice(0, 8);

  const visibleRecent =
    expandedSection === "recent" ? recentlyPlayed.slice(0, 18) : recentlyPlayed.slice(0, 10);

  const quickCollections = useMemo(() => {
    const items: RecentCollection[] = [];
    const seen = new Set<string>();
    for (const c of recentCollections) {
      if (c.kind === "playlist" && c.playlistId && !playlists.some((p) => p.id === c.playlistId)) {
        continue;
      }
      if (c.kind === "liked" && likedTracks.length === 0) continue;
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      items.push(c);
      if (items.length >= 6) break;
    }
    if (items.length < 6 && likedTracks.length > 0 && !seen.has("liked")) {
      seen.add("liked");
      items.push({
        id: "liked",
        kind: "liked",
        title: "Liked songs",
        thumbnailUrl: "",
        to: "/library?tab=liked",
      });
    }
    for (const pl of playlists) {
      if (items.length >= 6) break;
      const cid = `playlist:${pl.id}`;
      if (seen.has(cid)) continue;
      seen.add(cid);
      items.push({
        id: cid,
        kind: "playlist",
        title: pl.name,
        thumbnailUrl: pl.coverUrl || pl.tracks[0]?.thumbnailUrl || "",
        to: `/library?playlist=${encodeURIComponent(pl.id)}`,
        playlistId: pl.id,
      });
    }
    return items;
  }, [recentCollections, playlists, likedTracks.length]);

  const quickResumeTracks = useMemo(() => {
    const usedIds = new Set<string>();
    const items: Track[] = [];
    for (const track of recentlyPlayed) {
      if (usedIds.has(track.id)) continue;
      usedIds.add(track.id);
      items.push(track);
      if (items.length >= 6) break;
    }
    return items;
  }, [recentlyPlayed]);

  const maxQuickTracks = Math.max(0, 6 - quickCollections.length);
  const hasQuickResume = quickCollections.length > 0 || quickResumeTracks.length > 0;

  return (
    <div className="relative flex flex-col pb-40 md:pb-36">
      <div
        aria-hidden="true"
        style={{
          contain: "strict",
          WebkitMaskImage: "var(--hero-art-mask)",
          maskImage: "var(--hero-art-mask)",
        }}
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px] overflow-hidden md:h-[480px]"
      >
        {heroArt ? (
          <img
            src={heroArt}
            alt=""
            onError={handleCoverError}
            style={{
              opacity: "var(--hero-art-opacity)",
              filter: "var(--hero-art-filter)",
            }}
            className="transform-gpu absolute inset-0 h-full w-full scale-125 object-cover"
          />
        ) : (
          <div
            className="absolute inset-0"
            style={{ background: "var(--hero-fallback-bg)" }}
          />
        )}
        <div
          className="absolute inset-0"
          style={{ background: "var(--hero-scrim)" }}
        />
      </div>

      <header className="relative z-20 flex items-center justify-between px-4 pt-4 pb-1 md:hidden">
        <div className="flex items-center gap-2.5">
          <img
            src="/muze-logo.svg"
            alt="Muze"
            width={26}
            height={26}
            draggable={false}
            className="muze-cover-edge h-[26px] w-[26px] rounded-md object-cover"
          />
          <span className="text-[19px] font-bold tracking-[-0.03em] text-[var(--hero-title)]">
            Muze
          </span>
        </div>
        <button
          type="button"
          onClick={() => setAccountModalOpen(true)}
          aria-label={ytMusicSignedIn ? "Open YouTube Music account" : "Sign in to YouTube Music"}
          className="flex min-h-[40px] items-center gap-2 text-xs font-semibold text-[var(--hero-action)] transition-opacity active:opacity-75"
        >
          {ytMusicSignedIn && ytMusicAccount?.avatarUrl && failedAvatarUrl !== ytMusicAccount.avatarUrl ? (
            <img
              src={ytMusicAccount.avatarUrl}
              alt={ytMusicAccount.name}
              width={28}
              height={28}
              onError={() => setFailedAvatarUrl(ytMusicAccount.avatarUrl ?? null)}
              className="muze-cover-edge h-7 w-7 rounded-full object-cover"
            />
          ) : (
            <>
              <span>{ytMusicSignedIn ? ytMusicAccount?.name || "Account" : "Sign in"}</span>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--bg-panel)] text-[var(--text-primary)]">
                <UserIcon className="h-4 w-4" />
              </span>
            </>
          )}
        </button>
      </header>

      <div className="muze-right-pad pointer-events-none relative z-20 mt-2 px-4 md:sticky md:top-4 md:z-30 md:mt-4 md:pl-[268px] md:pr-10">
        <div
          style={{ contain: "layout style" }}
          className="pointer-events-none mx-auto flex w-full max-w-md justify-center"
        >
          <SearchBar
            value={homeSearch}
            onChange={setHomeSearch}
            onSubmitQuery={(q) => {
              addRecentSearch(q);
              navigate(`/search?q=${encodeURIComponent(q)}`);
            }}
            onClear={() => setHomeSearch("")}
            variant="hero"
            collapsible
            placeholder="Search songs, artists, or albums..."
          />
        </div>
      </div>

      <section className="muze-right-pad relative z-10 px-4 pt-4 pb-7 text-[var(--hero-title)] md:pl-[268px] md:pr-10 md:pt-8 md:pb-14">
        <div className="relative flex flex-col justify-between gap-4 sm:flex-row sm:items-center sm:gap-6">
          <div className="flex min-w-0 max-w-xl flex-col items-start gap-2 sm:gap-2.5">
            <div className="flex w-full items-center justify-between gap-3.5 sm:block">
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:gap-2.5">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--hero-eyebrow)]">
                  {activeCollection
                    ? `${greeting} · ${activeCollection.kind === "album" ? "Playing album" : "Playing playlist"}`
                    : featured
                      ? `${greeting} · Jump back in`
                      : `${greeting} · Discover`}
                </span>
                <h1 className="line-clamp-2 text-[24px] font-bold leading-[1.14] tracking-[-0.03em] text-[var(--hero-title)] sm:line-clamp-none sm:text-3xl md:text-[38px] md:leading-[1.1]">
                  {activeCollection ? (
                    activeCollection.to ? (
                      <Link to={activeCollection.to} className="hover:underline">
                        {activeCollection.name}
                      </Link>
                    ) : (
                      activeCollection.name
                    )
                  ) : heroTrack ? (
                    heroTrack.title
                  ) : (
                    "Listen without clutter"
                  )}
                </h1>
                <p className="line-clamp-1 text-[13px] text-[var(--hero-subtitle)] sm:line-clamp-none sm:text-sm">
                  {activeCollection && currentTrack
                    ? `${activeCollection.subtitle ? `${activeCollection.subtitle} · ` : ""}Now playing: ${currentTrack.title} · ${currentTrack.artist}`
                    : heroTrack
                      ? `${heroTrack.artist}${heroTrack.album ? ` · ${heroTrack.album}` : ""}`
                      : "Stream from YouTube Music with synced lyrics. Everything saves locally."}
                </p>
              </div>
              {heroArt && (
                <img
                  src={heroArt}
                  alt={activeCollection?.name ?? heroTrack?.title ?? "Cover"}
                  width={72}
                  height={72}
                  onError={handleCoverError}
                  className="muze-cover-edge h-[72px] w-[72px] shrink-0 rounded-xl object-cover shadow-[0_10px_24px_rgba(0,0,0,0.32)] sm:hidden"
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-4 pt-1 sm:pt-2">
              {activeCollection ? (
                <>
                  <button
                    type="button"
                    onClick={togglePlay}
                    className="muze-hero-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold active:scale-95"
                  >
                    {isPlaying ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4" />}
                    <span>{isPlaying ? "Pause" : "Resume"}</span>
                  </button>
                  {activeCollection.to && (
                    <Link
                      to={activeCollection.to}
                      className="text-sm font-semibold text-[var(--hero-action)] transition-opacity hover:opacity-80"
                    >
                      {activeCollection.kind === "album" ? "Open album" : "Open playlist"}
                    </Link>
                  )}
                </>
              ) : heroTrack ? (
                <>
                  <button
                    type="button"
                    onClick={() => (isTrackActive(heroTrack.id) ? togglePlay() : playTrack(heroTrack))}
                    className="muze-hero-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold active:scale-95"
                  >
                    {isTrackActive(heroTrack.id) && isPlaying ? (
                      <PauseIcon className="h-4 w-4" />
                    ) : (
                      <PlayIcon className="h-4 w-4" />
                    )}
                    <span>
                      {isTrackActive(heroTrack.id) ? (isPlaying ? "Pause" : "Resume") : "Play"}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={busyMixId === heroTrack.sourceId}
                    onClick={() => startRadioMix(heroTrack, `${heroTrack.title} Radio`)}
                    className="text-sm font-semibold text-[var(--hero-action)] transition-opacity hover:opacity-80"
                  >
                    {busyMixId === heroTrack.sourceId ? "Starting mix..." : "Start radio mix"}
                  </button>
                </>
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
            {heroArt ? (
              <img
                src={heroArt}
                alt={activeCollection?.name ?? heroTrack?.title ?? "Cover"}
                width={164}
                height={164}
                onError={handleCoverError}
                className="muze-cover-edge h-[164px] w-[164px] rounded-xl object-cover shadow-[0_16px_40px_rgba(0,0,0,0.35)]"
              />
            ) : (
              <div
                aria-hidden="true"
                className="flex h-[164px] w-[164px] items-center justify-center rounded-xl bg-[#2a4d5c]/70"
              >
                <div className="h-24 w-24 rounded-full bg-[#e9c46a]/85" />
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="muze-right-pad relative flex flex-col gap-7 px-4 md:gap-10 md:px-10 md:pl-[268px]">
        {hasQuickResume && (
          <section aria-label="Quick resume" className="grid grid-cols-2 gap-2 sm:gap-2.5 xl:grid-cols-3">
            {quickCollections.map((item) => {
              const localPlaylist = item.playlistId
                ? playlists.find((p) => p.id === item.playlistId)
                : undefined;
              const subText =
                item.kind === "liked"
                  ? `${likedTracks.length} ${likedTracks.length === 1 ? "song" : "songs"}`
                  : localPlaylist
                    ? `${localPlaylist.tracks.length} ${localPlaylist.tracks.length === 1 ? "song" : "songs"}`
                    : item.subtitle || (item.kind === "album" ? "Album" : "Playlist");

              return (
                <div
                  key={item.id}
                  className="group flex h-[52px] items-center gap-2 overflow-hidden rounded-lg bg-[var(--bg-panel)] pr-2 transition-colors hover:bg-[var(--bg-card-hover)] sm:h-14 sm:gap-3 sm:rounded-xl sm:pr-3"
                >
                  <Link to={item.to} className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
                    {item.kind === "liked" ? (
                      <div className="flex h-[52px] w-[52px] shrink-0 items-center justify-center bg-[#3d1c12] text-[#f6ede4] sm:h-14 sm:w-14">
                        <HeartIcon className="h-5 w-5" filled />
                      </div>
                    ) : localPlaylist ? (
                      <PlaylistCover
                        tracks={localPlaylist.tracks}
                        coverUrl={localPlaylist.coverUrl}
                        sizeClass="h-[52px] w-[52px] sm:h-14 sm:w-14"
                        radiusClass="rounded-none"
                      />
                    ) : item.thumbnailUrl ? (
                      <img
                        src={item.thumbnailUrl}
                        alt={item.title}
                        width={56}
                        height={56}
                        onError={handleCoverError}
                        className="h-[52px] w-[52px] shrink-0 object-cover sm:h-14 sm:w-14"
                      />
                    ) : (
                      <div className="h-[52px] w-[52px] shrink-0 bg-[var(--bg-card-hover)] sm:h-14 sm:w-14" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <div className="line-clamp-2 text-[12.5px] font-semibold leading-tight text-[var(--text-primary)] sm:line-clamp-none sm:truncate sm:text-sm">
                        {item.title}
                      </div>
                      <div className="hidden truncate text-xs tabular-nums text-[var(--text-secondary)] sm:block">
                        {subText}
                      </div>
                    </div>
                  </Link>
                  {(() => {
                    const active = isCollectionActive(item);
                    const playingNow = active && isPlaying;
                    return (
                      <button
                        type="button"
                        onClick={() => (active ? togglePlay() : void playRecentCollection(item))}
                        aria-label={playingNow ? `Pause ${item.title}` : `Play ${item.title}`}
                        className="muze-btn-primary hidden h-9 w-9 shrink-0 items-center justify-center rounded-full opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 sm:flex"
                      >
                        {playingNow ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4" />}
                      </button>
                    );
                  })()}
                </div>
              );
            })}

            {quickResumeTracks.slice(0, maxQuickTracks).map((track) => {
              const active = isTrackActive(track.id);
              const playingNow = active && isPlaying;
              return (
                <button
                  key={`qr-${track.id}`}
                  type="button"
                  onMouseEnter={() => prepareTrack(track.sourceId)}
                  onPointerDown={() => prepareTrack(track.sourceId)}
                  onClick={() => (active ? togglePlay() : playTrack(track))}
                  className="group flex h-[52px] items-center gap-2.5 overflow-hidden rounded-lg bg-[var(--bg-panel)] pr-2 text-left transition-colors hover:bg-[var(--bg-card-hover)] sm:h-14 sm:gap-3 sm:rounded-xl sm:pr-3"
                >
                  <img
                    src={track.thumbnailUrl}
                    alt={track.title}
                    width={56}
                    height={56}
                    onError={handleCoverError}
                    className="h-[52px] w-[52px] shrink-0 object-cover sm:h-14 sm:w-14"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 text-[12.5px] font-semibold leading-tight text-[var(--text-primary)] sm:line-clamp-none sm:truncate sm:text-sm">
                      {track.title}
                    </div>
                    <div className="hidden truncate text-xs text-[var(--text-secondary)] sm:block">
                      {track.artist}
                    </div>
                  </div>
                  <span className="muze-btn-primary hidden h-9 w-9 shrink-0 items-center justify-center rounded-full opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 sm:flex">
                    {playingNow ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4" />}
                  </span>
                </button>
              );
            })}
          </section>
        )}

        {(forYouLoading || feedLoading) && personalizedTracks.length === 0 && (
          <section role="status" className="flex flex-col gap-4">
            <span className="sr-only">Loading personalized picks...</span>
            <h2 className="text-[22px] font-bold tracking-[-0.02em]">
              {seedIds.length > 0 ? "Trending for you" : "Quick picks"}
            </h2>
            <CompactTrackGridSkeleton count={8} />
          </section>
        )}

        {personalizedTracks.length > 0 && (
          <HomeShelf
            title={personalizedTitle}
            subtitle={personalizedSubtitle}
            scrollMode="grid"
            canExpand={personalizedTracks.length > 8}
            expanded={expandedSection === "for-you"}
            onToggleExpand={() => toggleSection("for-you")}
            headerAction={
              seedIds.length > 0 && forYouTracks.length > 0 ? (
                <button
                  type="button"
                  disabled={forYouFetching}
                  onClick={() =>
                    refreshForYouSnapshot(
                      true,
                      visiblePersonalized.map((t) => t.sourceId),
                    )
                  }
                  aria-label="Refresh Trending for you"
                  className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  <RefreshIcon className={`h-3.5 w-3.5 ${forYouFetching ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
              ) : undefined
            }
          >
            <div className="grid grid-cols-1 gap-x-6 gap-y-1 xl:grid-cols-2">
              {visiblePersonalized.map((track) => (
                <CompactTrackTile
                  key={`fy-${track.id}`}
                  track={track}
                  queue={personalizedTracks}
                  context={{ name: personalizedTitle }}
                />
              ))}
            </div>
          </HomeShelf>
        )}

        {artistMixes.length >= 2 && (
          <HomeShelf
            title="Mixes for you"
            subtitle="Non-stop radio mixes built from artists you play"
            canExpand={artistMixes.length > 6}
            expanded={expandedSection === "mixes"}
            onToggleExpand={() => toggleSection("mixes")}
          >
            {artistMixes.map(({ artist, track }) => {
              const mixName = `${artist} Mix`;
              const active = isMixActive(mixName);
              const playingNow = active && isPlaying;
              return (
                <button
                  key={`mix-${artist}`}
                  type="button"
                  disabled={busyMixId === track.sourceId}
                  onMouseEnter={() => prepareTrack(track.sourceId)}
                  onClick={() => (active ? togglePlay() : void startRadioMix(track, mixName))}
                  className={`group text-left ${expandedSection === "mixes" ? "w-full" : "w-[138px] shrink-0 snap-start sm:w-[168px]"
                    }`}
                >
                  <div className="muze-cover-edge relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--bg-panel)]">
                    <img
                      src={track.thumbnailUrl}
                      alt=""
                      aria-hidden="true"
                      loading="lazy"
                      onError={handleCoverError}
                      className="absolute inset-0 h-full w-full scale-125 object-cover opacity-80 blur-xl saturate-150 transition-transform duration-300 group-hover:scale-135"
                    />
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-black/15"
                    />
                    <div className="relative z-10 flex h-full w-full flex-col justify-between p-3">
                      <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-white/80">
                        Mix
                      </span>
                      <div className="flex items-center justify-center">
                        <img
                          src={track.thumbnailUrl}
                          alt={mixName}
                          width={96}
                          height={96}
                          loading="lazy"
                          onError={handleCoverError}
                          className="h-20 w-20 rounded-full object-cover shadow-[0_8px_20px_rgba(0,0,0,0.4)] transition-transform duration-200 group-hover:scale-105"
                        />
                      </div>
                      <div className="truncate text-sm font-bold text-white">{artist}</div>
                    </div>
                    <span
                      className={`muze-btn-primary absolute right-2.5 bottom-2.5 z-20 flex h-9 w-9 items-center justify-center rounded-full transition-opacity ${
                        playingNow ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                      }`}
                    >
                      {playingNow ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4" />}
                    </span>
                  </div>
                  <div className="mt-2 truncate text-sm font-semibold text-[var(--text-primary)]">
                    {mixName}
                  </div>
                  <div className="truncate text-[13px] text-[var(--text-secondary)]">
                    Based on {track.title}
                  </div>
                </button>
              );
            })}
          </HomeShelf>
        )}

        {feedLoading && !feed && (
          <>
            <CardShelfSkeleton count={6} />
            <CardShelfSkeleton count={6} />
          </>
        )}

        {feed && feed.hitsPlaylists.length > 0 && (
          <HomeShelf
            title={feed.hitsTitle || "Today's Hits"}
            subtitle="Editorial charts and curated hits"
            canExpand={feed.hitsPlaylists.length > 6}
            expanded={expandedSection === "hits"}
            onToggleExpand={() => toggleSection("hits")}
          >
            {feed.hitsPlaylists.map((pl) => (
              <RemotePlaylistCard
                key={pl.id}
                playlist={pl}
                expanded={expandedSection === "hits"}
                busy={busyMixId === pl.id}
                isPlaying={isRemotePlaylistActive(pl.id) && isPlaying}
                onPlay={(item) => (isRemotePlaylistActive(item.id) ? togglePlay() : void playRemotePlaylist(item))}
              />
            ))}
          </HomeShelf>
        )}

        {globalHitsPlaylists.length > 0 && (
          <HomeShelf
            title="Global Hits"
            subtitle="International charts and editorial pop playlists"
            canExpand={globalHitsPlaylists.length > 6}
            expanded={expandedSection === "global-hits"}
            onToggleExpand={() => toggleSection("global-hits")}
          >
            {globalHitsPlaylists.map((pl) => (
              <RemotePlaylistCard
                key={pl.id}
                playlist={pl}
                expanded={expandedSection === "global-hits"}
                busy={busyMixId === pl.id}
                isPlaying={isRemotePlaylistActive(pl.id) && isPlaying}
                onPlay={(item) => (isRemotePlaylistActive(item.id) ? togglePlay() : void playRemotePlaylist(item))}
              />
            ))}
          </HomeShelf>
        )}

        {feed && feed.communityPlaylists.length > 0 && (
          <HomeShelf
            title="Trending playlists"
            subtitle="Listener-curated mixes popular right now"
            canExpand={feed.communityPlaylists.length > 6}
            expanded={expandedSection === "community"}
            onToggleExpand={() => toggleSection("community")}
          >
            {feed.communityPlaylists.map((pl) => (
              <RemotePlaylistCard
                key={pl.id}
                playlist={pl}
                expanded={expandedSection === "community"}
                busy={busyMixId === pl.id}
                isPlaying={isRemotePlaylistActive(pl.id) && isPlaying}
                onPlay={(item) => (isRemotePlaylistActive(item.id) ? togglePlay() : void playRemotePlaylist(item))}
              />
            ))}
          </HomeShelf>
        )}

        {trendingTracks.length > 0 && (
          <HomeShelf
            title="Trending now"
            subtitle="What listeners are streaming across YouTube Music"
            scrollMode="grid"
            canExpand={trendingTracks.length > 8}
            expanded={expandedSection === "trending"}
            onToggleExpand={() => toggleSection("trending")}
          >
            <div className="grid grid-cols-1 gap-x-6 gap-y-1 xl:grid-cols-2">
              {visibleTrending.map((track) => (
                <CompactTrackTile
                  key={`tr-${track.id}`}
                  track={track}
                  queue={trendingTracks}
                  context={{ name: "Trending now" }}
                />
              ))}
            </div>
          </HomeShelf>
        )}

        {recentlyPlayed.length > 0 && (
          <HomeShelf
            title="Recently played"
            canExpand={recentlyPlayed.length > 6}
            expanded={expandedSection === "recent"}
            onToggleExpand={() => toggleSection("recent")}
          >
            {visibleRecent.map((track) => {
              const active = isTrackActive(track.id);
              const playingNow = active && isPlaying;
              return (
                <button
                  key={`rec-${track.id}`}
                  type="button"
                  onMouseEnter={() => prepareTrack(track.sourceId)}
                  onPointerDown={() => prepareTrack(track.sourceId)}
                  onClick={() => (active ? togglePlay() : playTrack(track))}
                  className={`group text-left ${expandedSection === "recent" ? "w-full" : "w-[136px] shrink-0 snap-start sm:w-[160px]"
                    }`}
                >
                  <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--bg-panel)]">
                    <img
                      src={track.thumbnailUrl}
                      alt={track.title}
                      width={240}
                      height={240}
                      loading="lazy"
                      onError={handleCoverError}
                      className="muze-cover-edge h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                    <span
                      className={`muze-btn-primary absolute right-2.5 bottom-2.5 flex h-9 w-9 items-center justify-center rounded-full transition-opacity ${
                        playingNow ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                      }`}
                    >
                      {playingNow ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4" />}
                    </span>
                  </div>
                  <div className="mt-2.5 truncate text-sm font-semibold text-[var(--text-primary)]">
                    {track.title}
                  </div>
                  <div className="truncate text-[13px] text-[var(--text-secondary)]">
                    {track.artist}
                  </div>
                </button>
              );
            })}
          </HomeShelf>
        )}
      </div>
    </div>
  );
}
