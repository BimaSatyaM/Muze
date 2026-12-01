import { lazy, Suspense, useEffect, useRef } from "react";
import { BrowserRouter, Navigate, NavLink, Route, Routes, useNavigate } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NowPlayingPanel } from "./components/NowPlayingPanel.tsx";
import { PlayerDock } from "./components/PlayerDock.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { PageRouteFallback } from "./components/Skeletons.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { usePlayerStore } from "./store/player.ts";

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
const AlbumPage = lazy(() => import("./pages/AlbumPage.tsx").then((m) => ({ default: m.AlbumPage })));
const ArtistPage = lazy(() => import("./pages/ArtistPage.tsx").then((m) => ({ default: m.ArtistPage })));
const LibraryPage = lazy(() =>
  import("./pages/LibraryPage.tsx").then((m) => ({ default: m.LibraryPage })),
);
const PlaylistPage = lazy(() =>
  import("./pages/PlaylistPage.tsx").then((m) => ({ default: m.PlaylistPage })),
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

function Shell() {
  const navigate = useNavigate();
  const palette = usePlayerStore((s) => s.palette);
  const theme = usePlayerStore((s) => s.theme);
  const reduceGlass = usePlayerStore((s) => s.reduceGlass);
  const nowPlayingOpen = usePlayerStore((s) => s.nowPlayingOpen);
  const toggleNowPlaying = usePlayerStore((s) => s.toggleNowPlaying);
  const fullscreenLyricsOpen = usePlayerStore((s) => s.fullscreenLyricsOpen);
  const immersiveFullscreenOpen = usePlayerStore((s) => s.immersiveFullscreenOpen);

  const prevVolumeRef = useRef(0.75);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.palette = palette;
    root.classList.toggle("dark", theme === "dark");
    root.classList.toggle("light", theme === "light");
    root.classList.toggle("reduce-glass", reduceGlass);
  }, [palette, theme, reduceGlass]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const state = usePlayerStore.getState();
        state.setImmersiveFullscreenOpen(false);
        state.setFullscreenLyricsOpen(false);
        navigate("/search");
        return;
      }

      if (e.key === "Escape") {
        const state = usePlayerStore.getState();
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
      className={`flex h-full w-full overflow-clip bg-[var(--bg-main)] text-[var(--text-primary)] ${
        nowPlayingOpen ? "now-playing-open" : ""
      }`}
    >
      {immersiveFullscreenOpen ? (
        <Suspense fallback={null}>
          <ImmersiveFullscreenView />
        </Suspense>
      ) : (
        <>
          <Sidebar />

          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <nav
              aria-label="Mobile navigation"
              className="flex items-center gap-5 px-6 pt-4 text-sm font-semibold md:hidden"
            >
              <NavLink to="/" end className={({ isActive }) => (isActive ? "text-[var(--primary)]" : "text-[var(--text-secondary)]")}>
                Home
              </NavLink>
              <NavLink to="/search" className={({ isActive }) => (isActive ? "text-[var(--primary)]" : "text-[var(--text-secondary)]")}>
                Search
              </NavLink>
              <NavLink to="/library" className={({ isActive }) => (isActive ? "text-[var(--primary)]" : "text-[var(--text-secondary)]")}>
                Library
              </NavLink>
              <button
                type="button"
                onClick={toggleNowPlaying}
                className={nowPlayingOpen ? "text-[var(--primary)]" : "text-[var(--text-secondary)]"}
              >
                Playing
              </button>
              <NavLink to="/settings" className={({ isActive }) => (isActive ? "text-[var(--primary)]" : "text-[var(--text-secondary)]")}>
                Settings
              </NavLink>
            </nav>

            <main className="min-w-0 flex-1 overflow-y-auto">
              <Suspense fallback={<PageRouteFallback />}>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/search" element={<SearchPage />} />
                  <Route path="/library" element={<LibraryPage />} />
                  <Route path="/album/:id" element={<AlbumPage />} />
                  <Route path="/artist/:id" element={<ArtistPage />} />
                  <Route path="/playlist/:id" element={<PlaylistPage />} />
                  <Route path="/now-playing" element={<Navigate to="/" replace />} />
                  <Route path="/settings" element={<SettingsPage />} />
                </Routes>
              </Suspense>
            </main>
          </div>

          {nowPlayingOpen && <NowPlayingPanel />}
          {fullscreenLyricsOpen && (
            <Suspense fallback={null}>
              <FullscreenLyricsOverlay />
            </Suspense>
          )}
          <PlayerDock />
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
