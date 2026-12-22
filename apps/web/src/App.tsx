import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { BrowserRouter, Navigate, NavLink, Route, Routes, useNavigate } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CURRENT_APP_VERSION } from "@muze/core";
import { DesktopWindowControls, isTauriDesktopWindow } from "./components/DesktopWindowControls.tsx";
import { HomeIcon, LibraryIcon, SearchIcon, SettingsIcon, UserIcon } from "./components/Icons.tsx";
import { NowPlayingPanel } from "./components/NowPlayingPanel.tsx";
import { PlayerDock } from "./components/PlayerDock.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { PageRouteFallback } from "./components/Skeletons.tsx";
import {
  getYtMusicStatus,
  subscribeYtMusicAuthChanged,
  syncYtMusicAccountLibrary,
} from "./lib/api.ts";
import { HomePage } from "./pages/HomePage.tsx";
import { usePlayerStore } from "./store/player.ts";

const AccountModal = lazy(() =>
  import("./components/AccountModal.tsx").then((m) => ({
    default: m.AccountModal,
  })),
);
const UpdateNotice = lazy(() =>
  import("./components/UpdateNotice.tsx").then((m) => ({
    default: m.UpdateNotice,
  })),
);
const WhatsNewModal = lazy(() =>
  import("./components/WhatsNewModal.tsx").then((m) => ({
    default: m.WhatsNewModal,
  })),
);
const FullscreenLyricsOverlay = lazy(() =>
  import("./components/FullscreenLyricsOverlay.tsx").then((m) => ({
    default: m.FullscreenLyricsOverlay,
  })),
);
const ImmersiveFullscreenView = lazy(() =>
  import("./components/ImmersiveFullscreenView.tsx").then((m) => ({
    default: m.ImmersiveFullscreenView,
  })),
);
const SeasonalEffectsLayer = lazy(() =>
  import("./components/SeasonalEffects.tsx").then((m) => ({
    default: m.SeasonalEffectsLayer,
  })),
);
const AlbumPage = lazy(() => import("./pages/AlbumPage.tsx").then((m) => ({ default: m.AlbumPage })));
const ArtistPage = lazy(() => import("./pages/ArtistPage.tsx").then((m) => ({ default: m.ArtistPage })));
const LibraryPage = lazy(() =>
  import("./pages/LibraryPage.tsx").then((m) => ({ default: m.LibraryPage })),
);
const PlaylistPage = lazy(() =>
  import("./pages/PlaylistPage.tsx").then((m) => ({ default: m.PlaylistPage })),
);
const ProfilePage = lazy(() =>
  import("./pages/ProfilePage.tsx").then((m) => ({ default: m.ProfilePage })),
);
const SearchPage = lazy(() => import("./pages/SearchPage.tsx").then((m) => ({ default: m.SearchPage })));
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage.tsx").then((m) => ({ default: m.SettingsPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      gcTime: 1000 * 60 * 30,
    },
  },
});

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

function collectVisibleFlipUnits(
  root: HTMLElement,
  viewHeight: number,
): Array<{ el: HTMLElement; rect: DOMRect }> {
  const out: Array<{ el: HTMLElement; rect: DOMRect }> = [];
  const queue: Array<{ container: HTMLElement; borderWidth: number }> = [];
  const pads = root.querySelectorAll<HTMLElement>(".muze-right-pad");
  for (const pad of pads) {
    const r = pad.getBoundingClientRect();
    if (r.bottom < -40 || r.top > viewHeight + 40 || r.width <= 0 || r.height <= 0) continue;
    queue.push({ container: pad, borderWidth: r.width });
  }

  let head = 0;
  while (head < queue.length && out.length < 72) {
    const { container, borderWidth } = queue[head++]!;
    const cs = window.getComputedStyle(container);
    if (cs.overflowX === "auto" || cs.overflowX === "scroll") continue;

    const contentWidth =
      borderWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    const isGrid = cs.display === "grid" || cs.display === "inline-grid";
    const isHorizontalFlex =
      (cs.display === "flex" || cs.display === "inline-flex") &&
      !cs.flexDirection.startsWith("column");

    for (const rawChild of container.children) {
      if (!(rawChild instanceof HTMLElement)) continue;
      if (out.length >= 72) break;
      const rect = rawChild.getBoundingClientRect();
      if (rect.bottom < -40 || rect.top > viewHeight + 40 || rect.width <= 0 || rect.height <= 0) {
        continue;
      }

      const tag = rawChild.tagName;
      const isAtomicTag =
        tag === "BUTTON" || tag === "A" || tag === "IMG" || tag === "INPUT" || tag === "FORM";
      const isNarrowUnit = rect.width < contentWidth - 16;

      if (
        isGrid ||
        isHorizontalFlex ||
        isAtomicTag ||
        isNarrowUnit ||
        rawChild.childElementCount === 0
      ) {
        out.push({ el: rawChild, rect });
      } else {
        queue.push({ container: rawChild, borderWidth: rect.width });
      }
    }
  }

  return out;
}

function Shell() {
  const navigate = useNavigate();
  const palette = usePlayerStore((s) => s.palette);
  const theme = usePlayerStore((s) => s.theme);
  const seasonalTheme = usePlayerStore((s) => s.seasonalTheme);
  const reduceGlass = usePlayerStore((s) => s.reduceGlass);
  const nowPlayingOpen = usePlayerStore((s) => s.nowPlayingOpen);
  const setNowPlayingOpen = usePlayerStore((s) => s.setNowPlayingOpen);
  const fullscreenLyricsOpen = usePlayerStore((s) => s.fullscreenLyricsOpen);
  const immersiveFullscreenOpen = usePlayerStore((s) => s.immersiveFullscreenOpen);
  const accountModalOpen = usePlayerStore((s) => s.accountModalOpen);
  const ytMusicSignedIn = usePlayerStore((s) => s.ytMusicSignedIn);
  const ytMusicAccount = usePlayerStore((s) => s.ytMusicAccount);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const mainAnimsRef = useRef<Animation[]>([]);
  const prevNowPlayingRef = useRef(nowPlayingOpen);
  const prevVolumeRef = useRef(0.75);

  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;

    if (nowPlayingOpen === prevNowPlayingRef.current) {
      shell.classList.toggle("now-playing-open", nowPlayingOpen);
      return;
    }
    prevNowPlayingRef.current = nowPlayingOpen;

    const main = mainRef.current;
    if (
      !main ||
      immersiveFullscreenOpen ||
      window.innerWidth < 1024 ||
      usePlayerStore.getState().reduceGlass
    ) {
      for (const anim of mainAnimsRef.current) anim.cancel();
      mainAnimsRef.current = [];
      shell.classList.toggle("now-playing-open", nowPlayingOpen);
      return;
    }

    // One-pass GPU FLIP: snapshot visible item positions, apply final layout once, then glide via translate3d
    const beforeUnits = collectVisibleFlipUnits(main, window.innerHeight);
    for (const anim of mainAnimsRef.current) anim.cancel();
    mainAnimsRef.current = [];

    shell.classList.toggle("now-playing-open", nowPlayingOpen);

    const deltas = beforeUnits.map(({ el, rect }) => {
      const after = el.getBoundingClientRect();
      return { el, dx: rect.left - after.left, dy: rect.top - after.top };
    });

    const duration = nowPlayingOpen ? 360 : 280;
    const easing = nowPlayingOpen
      ? "cubic-bezier(0.22, 1, 0.36, 1)"
      : "cubic-bezier(0.32, 0.72, 0, 1)";

    const nextAnims: Animation[] = [];
    for (const { el, dx, dy } of deltas) {
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      nextAnims.push(
        el.animate(
          [
            { transform: `translate3d(${dx}px, ${dy}px, 0)` },
            { transform: "translate3d(0px, 0px, 0)" },
          ],
          { duration, easing },
        ),
      );
    }
    mainAnimsRef.current = nextAnims;
    const lastAnim = nextAnims[nextAnims.length - 1];
    if (lastAnim) {
      lastAnim.onfinish = () => {
        if (mainAnimsRef.current === nextAnims) {
          mainAnimsRef.current = [];
        }
      };
    }
  }, [nowPlayingOpen, immersiveFullscreenOpen]);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const handleViewportChange = () => {
      if (!mq.matches && usePlayerStore.getState().nowPlayingOpen) {
        setNowPlayingOpen(false);
      }
    };
    handleViewportChange();
    mq.addEventListener("change", handleViewportChange);
    return () => mq.removeEventListener("change", handleViewportChange);
  }, [setNowPlayingOpen]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.palette = palette;
    root.classList.toggle("dark", theme === "dark");
    root.classList.toggle("light", theme === "light");
    root.classList.toggle("reduce-glass", reduceGlass);
    root.classList.toggle("muze-desktop", isTauriDesktopWindow());
  }, [palette, theme, reduceGlass]);

  useEffect(() => {
    let cancelled = false;
    let syncInFlight = false;

    const refreshAuth = async (isLiveChange: boolean) => {
      const prevState = usePlayerStore.getState();
      const status = await getYtMusicStatus();
      if (cancelled) return;
      usePlayerStore.getState().setYtMusicAuth(status.signedIn, status.account ?? null);
      if (status.signedIn !== prevState.ytMusicSignedIn) {
        void queryClient.invalidateQueries({ queryKey: ["home-feed"] });
      }
      const needsInitialSync =
        status.signedIn &&
        !syncInFlight &&
        ((isLiveChange && !prevState.ytMusicSignedIn) ||
          usePlayerStore.getState().ytMusicLastSyncedAt === null);
      if (needsInitialSync) {
        syncInFlight = true;
        try {
          const sync = await syncYtMusicAccountLibrary();
          if (!cancelled) {
            usePlayerStore.getState().mergeYtMusicLibrary(sync);
          }
        } catch {
          // Manual sync remains available in Settings
        } finally {
          syncInFlight = false;
        }
      }
    };

    void refreshAuth(false);
    const unsubscribe = subscribeYtMusicAuthChanged(() => {
      void refreshAuth(true);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const state = usePlayerStore.getState();
        state.setAccountModalOpen(false);
        state.setImmersiveFullscreenOpen(false);
        state.setFullscreenLyricsOpen(false);
        navigate("/search");
        return;
      }

      if (e.key === "Escape") {
        const state = usePlayerStore.getState();
        if (state.whatsNewOpen) {
          state.markVersionSeen(CURRENT_APP_VERSION);
          state.setWhatsNewOpen(false);
          return;
        }
        if (state.accountModalOpen) {
          state.setAccountModalOpen(false);
          return;
        }
        if (state.immersiveFullscreenOpen) {
          state.setImmersiveFullscreenOpen(false);
          return;
        }
        if (state.fullscreenLyricsOpen) {
          state.setFullscreenLyricsOpen(false);
          return;
        }
        if (state.nowPlayingOpen) {
          state.setNowPlayingOpen(false);
          return;
        }
      }

      if (isEditableElement(e.target)) return;

      if (e.code === "Space") {
        const state = usePlayerStore.getState();
        if (state.currentTrack) {
          e.preventDefault();
          state.togglePlay();
        }
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "f") {
        const state = usePlayerStore.getState();
        if (state.currentTrack || state.immersiveFullscreenOpen) {
          e.preventDefault();
          state.toggleImmersiveFullscreen();
        }
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "l") {
        const state = usePlayerStore.getState();
        if (!state.immersiveFullscreenOpen) {
          state.toggleFullscreenLyrics();
        }
      } else if (e.key.toLowerCase() === "m") {
        const state = usePlayerStore.getState();
        if (state.volume > 0) {
          prevVolumeRef.current = state.volume;
          state.setVolume(0);
        } else {
          state.setVolume(prevVolumeRef.current || 0.75);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  return (
    <div
      ref={shellRef}
      className="flex h-full w-full overflow-clip bg-[var(--bg-main)] text-[var(--text-primary)]"
    >
      {immersiveFullscreenOpen ? (
        <Suspense fallback={null}>
          <ImmersiveFullscreenView />
        </Suspense>
      ) : (
        <>
          <DesktopWindowControls />
          <Sidebar />

          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <main
              ref={mainRef}
              style={{ contain: "layout style" }}
              className="min-w-0 flex-1 overflow-y-auto pb-20 md:pb-0"
            >
              <Suspense fallback={<PageRouteFallback />}>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/search" element={<SearchPage />} />
                  <Route path="/library" element={<LibraryPage />} />
                  <Route path="/album/:id" element={<AlbumPage />} />
                  <Route path="/artist/:id" element={<ArtistPage />} />
                  <Route path="/playlist/:id" element={<PlaylistPage />} />
                  <Route path="/profile/:id" element={<ProfilePage />} />
                  <Route path="/now-playing" element={<Navigate to="/" replace />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
            </main>
          </div>

          <NowPlayingPanel open={nowPlayingOpen} />
          {fullscreenLyricsOpen && (
            <Suspense fallback={null}>
              <FullscreenLyricsOverlay />
            </Suspense>
          )}
          {accountModalOpen && (
            <Suspense fallback={null}>
              <AccountModal />
            </Suspense>
          )}
          <Suspense fallback={null}>
            <UpdateNotice />
          </Suspense>
          <Suspense fallback={null}>
            <WhatsNewModal />
          </Suspense>
          <PlayerDock />
          {!fullscreenLyricsOpen && (
            <nav
              aria-label="Mobile navigation"
              className="fixed inset-x-0 bottom-0 z-40 grid h-[64px] grid-cols-5 items-center border-t border-[var(--panel-edge)] bg-[var(--bg-main)] px-1 pb-[env(safe-area-inset-bottom)] md:hidden"
            >
              <NavLink
                to="/"
                end
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-1 py-1 text-[11px] font-medium transition-colors ${
                    isActive ? "text-[var(--primary)]" : "text-[var(--text-secondary)]"
                  }`
                }
              >
                <HomeIcon className="h-5 w-5" />
                <span>Home</span>
              </NavLink>
              <NavLink
                to="/search"
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-1 py-1 text-[11px] font-medium transition-colors ${
                    isActive ? "text-[var(--primary)]" : "text-[var(--text-secondary)]"
                  }`
                }
              >
                <SearchIcon className="h-5 w-5" />
                <span>Search</span>
              </NavLink>
              <NavLink
                to="/library"
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-1 py-1 text-[11px] font-medium transition-colors ${
                    isActive ? "text-[var(--primary)]" : "text-[var(--text-secondary)]"
                  }`
                }
              >
                <LibraryIcon className="h-5 w-5" />
                <span>Library</span>
              </NavLink>
              <NavLink
                to="/settings"
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-1 py-1 text-[11px] font-medium transition-colors ${
                    isActive ? "text-[var(--primary)]" : "text-[var(--text-secondary)]"
                  }`
                }
              >
                <SettingsIcon className="h-5 w-5" />
                <span>Settings</span>
              </NavLink>
              <button
                type="button"
                onClick={() => usePlayerStore.getState().setAccountModalOpen(true)}
                className="flex flex-col items-center justify-center gap-1 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--primary)]"
              >
                <UserIcon className="h-5 w-5" />
                <span className="max-w-[64px] truncate">
                  {ytMusicSignedIn ? ytMusicAccount?.name || "Account" : "Sign in"}
                </span>
              </button>
            </nav>
          )}
          {seasonalTheme !== "off" && (
            <Suspense fallback={null}>
              <SeasonalEffectsLayer />
            </Suspense>
          )}
        </>
      )}
    </div>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
