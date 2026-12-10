import { useState } from "react";
import { NavLink } from "react-router";
import { handleCoverError } from "../lib/cover.ts";
import { usePlayerStore } from "../store/player.ts";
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
    </aside>
  );
}
