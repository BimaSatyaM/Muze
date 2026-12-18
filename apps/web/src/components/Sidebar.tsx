import { useState } from "react";
import { NavLink } from "react-router";
import { handleCoverError } from "../lib/cover.ts";
import { resolveActiveSeason, usePlayerStore } from "../store/player.ts";
import { HeartIcon, HomeIcon, LibraryIcon, SearchIcon, SettingsIcon, UserIcon } from "./Icons.tsx";
import { PlaylistCover } from "./PlaylistCover.tsx";

const navItems = [
  { to: "/", label: "Home", icon: HomeIcon, end: true },
  { to: "/search", label: "Search", icon: SearchIcon, end: false },
  { to: "/library", label: "Library", icon: LibraryIcon, end: false },
  { to: "/settings", label: "Settings", icon: SettingsIcon, end: false },
];

export function Sidebar() {
  const likedCount = usePlayerStore((s) => s.likedTracks.length);
  const playlists = usePlayerStore((s) => s.playlists);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const fullscreenLyricsOpen = usePlayerStore((s) => s.fullscreenLyricsOpen);
  const setFullscreenLyricsOpen = usePlayerStore((s) => s.setFullscreenLyricsOpen);
  const toggleFullscreenLyrics = usePlayerStore((s) => s.toggleFullscreenLyrics);
  const setNowPlayingOpen = usePlayerStore((s) => s.setNowPlayingOpen);
  const ytMusicSignedIn = usePlayerStore((s) => s.ytMusicSignedIn);
  const ytMusicAccount = usePlayerStore((s) => s.ytMusicAccount);
  const setAccountModalOpen = usePlayerStore((s) => s.setAccountModalOpen);
  const seasonalTheme = usePlayerStore((s) => s.seasonalTheme);
  const theme = usePlayerStore((s) => s.theme);
  const isWinter = resolveActiveSeason(seasonalTheme) === "winter";
  const isLight = theme === "light";
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  const upcomingCount = queueIndex >= 0 ? Math.max(0, queue.length - queueIndex - 1) : queue.length;
  const nextUp = queueIndex >= 0 ? queue[queueIndex + 1] : queue[0];
  const closeLyrics = () => setFullscreenLyricsOpen(false);
  const openNowPlaying = () => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      toggleFullscreenLyrics();
      return;
    }
    setFullscreenLyricsOpen(false);
    setNowPlayingOpen(true);
  };

  return (
    <aside
      className={`muze-glass fixed top-4 left-4 bottom-[120px] z-50 hidden w-[220px] flex-col gap-5 overflow-hidden rounded-2xl px-5 py-5 md:flex ${
        fullscreenLyricsOpen ? "muze-glass-fullscreen" : ""
      }`}
    >
      <div
        data-tauri-drag-region="deep"
        className="relative flex select-none items-center gap-2.5"
      >
        <img
          src="/muze-logo.svg"
          alt="Muze"
          width={28}
          height={28}
          draggable={false}
          className="muze-cover-edge h-7 w-7 rounded-md object-cover"
        />
        <span className="text-[21px] font-bold tracking-[-0.03em] text-[var(--text-primary)]">
          Muze
        </span>
      </div>

      <nav className="relative -mx-2.5 flex flex-col gap-1" aria-label="Main navigation">
        {navItems.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={closeLyrics}
            className={({ isActive }) =>
              `flex items-center gap-3.5 rounded-[10px] px-2.5 py-2.5 text-[15px] font-medium transition-colors ${
                isActive
                  ? "muze-nav-active font-semibold"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`
            }
          >
            <Icon />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
          Playlists
        </span>
        <div className="flex flex-col gap-2.5 text-[13.5px]">
          <NavLink
            to="/library?tab=liked"
            onClick={closeLyrics}
            className="flex items-center justify-between gap-2 text-[var(--text-primary)] transition-colors hover:text-[var(--primary)]"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="muze-cover-edge flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#3d1c12] text-[#f6ede4]">
                <HeartIcon className="h-3.5 w-3.5" filled />
              </span>
              <span className="truncate font-medium">Liked songs</span>
            </span>
            <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
              {likedCount}
            </span>
          </NavLink>

          {playlists.slice(0, 6).map((playlist) => (
            <NavLink
              key={playlist.id}
              to={`/library?playlist=${encodeURIComponent(playlist.id)}`}
              onClick={closeLyrics}
              className="flex items-center justify-between gap-2 text-[var(--text-primary)] transition-colors hover:text-[var(--primary)]"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <PlaylistCover
                  tracks={playlist.tracks}
                  coverUrl={playlist.coverUrl}
                  sizeClass="h-6 w-6"
                  radiusClass="rounded"
                />
                <span className="truncate font-medium">{playlist.name}</span>
              </span>
              <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                {playlist.tracks.length}
              </span>
            </NavLink>
          ))}
        </div>
      </div>

      <div className="relative mt-auto flex flex-col gap-2.5 pt-2">
        <div className="flex items-baseline justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
            Up next
          </span>
          {upcomingCount > 0 && (
            <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
              {upcomingCount}
            </span>
          )}
        </div>
        {nextUp ? (
          <button
            type="button"
            onClick={openNowPlaying}
            className="group flex items-center gap-2.5 text-left transition-colors"
          >
            <img
              src={nextUp.thumbnailUrl}
              alt=""
              width={32}
              height={32}
              loading="lazy"
              onError={handleCoverError}
              className="muze-cover-edge h-8 w-8 shrink-0 rounded object-cover"
            />
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-[var(--text-primary)] group-hover:text-[var(--primary)]">
                {nextUp.title}
              </div>
              <div className="truncate text-xs text-[var(--text-secondary)]">
                {nextUp.artist}
              </div>
            </div>
          </button>
        ) : (
          <p className="text-xs text-[var(--text-secondary)]">Queue is empty</p>
        )}

        <button
          type="button"
          onClick={() => setAccountModalOpen(true)}
          className="group mt-1.5 -mx-2 flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-[var(--raise)]"
        >
          {ytMusicSignedIn ? (
            ytMusicAccount?.avatarUrl && ytMusicAccount.avatarUrl !== failedAvatarUrl ? (
              <img
                src={ytMusicAccount.avatarUrl}
                alt=""
                width={30}
                height={30}
                referrerPolicy="no-referrer"
                onError={() => setFailedAvatarUrl(ytMusicAccount.avatarUrl ?? null)}
                className="muze-cover-edge h-[30px] w-[30px] shrink-0 rounded-full object-cover"
              />
            ) : (
              <span
                aria-hidden="true"
                className="muze-groove flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-xs font-bold text-[var(--text-primary)]"
              >
                {(ytMusicAccount?.name?.[0] ?? "Y").toUpperCase()}
              </span>
            )
          ) : (
            <span
              aria-hidden="true"
              className="muze-groove flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors group-hover:text-[var(--primary)]"
            >
              <UserIcon className="h-3.5 w-3.5" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-[var(--text-primary)] transition-colors group-hover:text-[var(--primary)]">
              {ytMusicSignedIn ? ytMusicAccount?.name || "YouTube Music" : "Sign in"}
            </div>
            <div className="truncate text-[11.5px] text-[var(--text-secondary)]">
              {ytMusicSignedIn
                ? ytMusicAccount?.handle || "YouTube Music"
                : "YouTube Music"}
            </div>
          </div>
        </button>
      </div>

      {isWinter && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 left-0 z-20 h-[14px] select-none"
        >
          <svg
            viewBox="0 0 220 14"
            preserveAspectRatio="none"
            className="block h-full w-full"
          >
            <defs>
              <linearGradient id="muze-sidebar-snow-fill" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={isLight ? "#ffffff" : "#eef7ff"}
                  stopOpacity={isLight ? "0.98" : "0.95"}
                />
                <stop
                  offset="100%"
                  stopColor={isLight ? "#d6ecff" : "#cce4f8"}
                  stopOpacity={isLight ? "0.92" : "0.86"}
                />
              </linearGradient>
            </defs>
            <path
              d="M0,14 C3,10.5 7,6.4 13,6.2 C19,6.0 23,7.8 29,7.6 C35,7.4 40,4.6 47,4.9 C54,5.2 59,6.4 66,5.8 C73,5.2 78,3.6 85,4.2 C92,4.8 97,7.5 104,7.1 C111,6.7 117,4.0 124,4.4 C131,4.8 137,6.6 144,6.1 C151,5.6 157,3.8 164,4.5 C171,5.2 177,7.2 184,6.7 C191,6.2 197,4.8 204,5.4 C211,6.0 216,9.2 220,14 Z"
              fill={isLight ? "rgba(160, 212, 245, 0.72)" : "rgba(165, 218, 250, 0.45)"}
            />
            <path
              d="M0,14 C3.5,11.2 8,7.4 14,7.2 C20,7.0 24.5,8.6 31,8.3 C37.5,8.0 42.5,5.6 49.5,5.9 C56.5,6.2 61.5,7.4 68.5,6.8 C75.5,6.2 80.5,4.7 87.5,5.3 C94.5,5.9 99.5,8.3 106.5,7.9 C113.5,7.5 119.5,5.1 126.5,5.5 C133.5,5.9 139.5,7.5 146.5,7.0 C153.5,6.5 159.5,4.9 166.5,5.6 C173.5,6.3 179.5,8.1 186.5,7.6 C193.5,7.1 199.5,5.9 206,6.4 C212.5,6.9 217,10.2 220,14 Z"
              fill="url(#muze-sidebar-snow-fill)"
            />
          </svg>
        </div>
      )}
    </aside>
  );
}
