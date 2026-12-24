import { useEffect, useRef, useState } from "react";
import { CURRENT_APP_VERSION, requiresYtMusicAccount } from "@muze/core";
import { CheckIcon, ChevronDownIcon, LockIcon } from "../components/Icons.tsx";
import { triggerDesktopUpdateCheck } from "../components/UpdateNotice.tsx";
import { checkDesktopUpdate, isDesktopInProcess } from "../lib/api.ts";
import {
  resolveActiveSeason,
  usePlayerStore,
  type AudioQuality,
  type FullscreenBgMode,
  type PaletteFamily,
  type SeasonalTheme,
  type ThemeMode,
} from "../store/player.ts";

const AUDIO_QUALITY_OPTIONS: Array<{ id: AudioQuality; label: string; desc: string }> = [
  { id: "low", label: "Low", desc: "Lower bitrate (~48 kbps Opus) to save data." },
  { id: "normal", label: "Normal", desc: "Standard quality (~96 kbps AAC). Default for guest playback." },
  { id: "high", label: "High", desc: "High bitrate (~160 kbps Opus). Requires YouTube Music sign-in." },
  { id: "hifi", label: "Hi-Fi", desc: "Best available bitrate (~256 kbps Opus/AAC). Requires YouTube Music sign-in." },
];

const PALETTES: Array<{ id: PaletteFamily; label: string }> = [
  { id: "terracotta", label: "Terracotta" },
  { id: "periwinkle", label: "Periwinkle" },
  { id: "sage", label: "Sage" },
  { id: "frost", label: "Frosty Ice" },
];

const PALETTE_NAMES: Record<PaletteFamily, string> = {
  terracotta: "Terracotta glass",
  periwinkle: "Periwinkle Night",
  sage: "Sage glass",
  frost: "Frosty Ice",
};

const SEASONAL_OPTIONS: Array<{ id: SeasonalTheme; label: string }> = [
  { id: "off", label: "Off" },
  { id: "auto", label: "Auto" },
  { id: "winter", label: "Winter" },
  { id: "summer", label: "Summer" },
];

export function SettingsPage() {
  const palette = usePlayerStore((s) => s.palette);
  const theme = usePlayerStore((s) => s.theme);
  const seasonalTheme = usePlayerStore((s) => s.seasonalTheme);
  const reduceGlass = usePlayerStore((s) => s.reduceGlass);
  const fullscreenBgMode = usePlayerStore((s) => s.fullscreenBgMode);
  const audioQuality = usePlayerStore((s) => s.audioQuality);
  const ytMusicSignedIn = usePlayerStore((s) => s.ytMusicSignedIn);
  const autoplay = usePlayerStore((s) => s.autoplay);
  const discordRpcEnabled = usePlayerStore((s) => s.discordRpcEnabled);
  const hideChangelogOnLaunch = usePlayerStore((s) => s.hideChangelogOnLaunch);
  const likedTracks = usePlayerStore((s) => s.likedTracks);
  const playlists = usePlayerStore((s) => s.playlists);
  const recentlyPlayed = usePlayerStore((s) => s.recentlyPlayed);

  const setPalette = usePlayerStore((s) => s.setPalette);
  const setTheme = usePlayerStore((s) => s.setTheme);
  const setSeasonalTheme = usePlayerStore((s) => s.setSeasonalTheme);
  const setReduceGlass = usePlayerStore((s) => s.setReduceGlass);
  const setFullscreenBgMode = usePlayerStore((s) => s.setFullscreenBgMode);
  const setAudioQuality = usePlayerStore((s) => s.setAudioQuality);
  const setAccountModalOpen = usePlayerStore((s) => s.setAccountModalOpen);
  const setAutoplay = usePlayerStore((s) => s.setAutoplay);
  const setDiscordRpcEnabled = usePlayerStore((s) => s.setDiscordRpcEnabled);
  const setHideChangelogOnLaunch = usePlayerStore((s) => s.setHideChangelogOnLaunch);
  const setWhatsNewOpen = usePlayerStore((s) => s.setWhatsNewOpen);
  const clearRecentlyPlayed = usePlayerStore((s) => s.clearRecentlyPlayed);

  const [qualityAuthNotice, setQualityAuthNotice] = useState<string | null>(null);
  const [openMenuPalette, setOpenMenuPalette] = useState<PaletteFamily | null>(null);
  const [updateCheckMsg, setUpdateCheckMsg] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const isDesktopApp = isDesktopInProcess();
  const paletteGroupRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (ytMusicSignedIn) {
      setQualityAuthNotice(null);
    }
  }, [ytMusicSignedIn]);

  useEffect(() => {
    if (!openMenuPalette) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (paletteGroupRef.current?.contains(target)) return;
      setOpenMenuPalette(null);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        setOpenMenuPalette(null);
      }
    };

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [openMenuPalette]);

  const modes: Array<{ id: ThemeMode; label: string }> = [
    { id: "dark", label: "Dark" },
    { id: "light", label: "Light" },
  ];

  const bgModes: Array<{ id: FullscreenBgMode; label: string }> = [
    { id: "video", label: "Music video" },
    { id: "cover", label: "Motion cover" },
  ];

  const activeSeason = resolveActiveSeason(seasonalTheme);
  const seasonalDesc =
    seasonalTheme === "off"
      ? "Seasonal weather atmosphere is off."
      : seasonalTheme === "auto"
        ? `Auto season active (${activeSeason === "winter" ? "Winter snow & frost" : "Summer sunlit leaves"}).`
        : seasonalTheme === "winter"
          ? "Winter event active: frost drift on the player bar and falling snow crystals."
          : "Summer event active: sunlit canopy leaves drifting on the breeze and resting on the player bar.";

  return (
    <div className="muze-right-pad px-4 pt-5 pb-40 md:px-10 md:pt-9 md:pb-36 md:pl-[268px]">
      <div className="flex max-w-2xl flex-col gap-7 md:gap-9">
        <h1 className="text-2xl font-bold tracking-[-0.02em] sm:text-[28px]">Settings</h1>

      <section className="flex flex-col gap-5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
          Appearance
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">Palette</div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              {PALETTE_NAMES[palette]} ({theme === "dark" ? "Dark" : "Light"}) active. Click any palette to choose Dark or Light.
            </div>
          </div>
          <div ref={paletteGroupRef} className="flex flex-wrap items-center gap-5 text-sm font-semibold">
            {PALETTES.map((item, idx) => {
              const active = palette === item.id;
              const isOpen = openMenuPalette === item.id;
              const menuAlign =
                idx === 0
                  ? "left-0"
                  : idx === PALETTES.length - 1
                    ? "right-0"
                    : "left-1/2 -translate-x-1/2";
              return (
                <div key={item.id} className="relative">
                  <button
                    type="button"
                    onClick={() => setOpenMenuPalette((prev) => (prev === item.id ? null : item.id))}
                    aria-expanded={isOpen}
                    aria-haspopup="menu"
                    className={`relative inline-flex items-center gap-1 pb-1 transition-colors ${
                      active || isOpen
                        ? "text-[var(--primary)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{item.label}</span>
                    <ChevronDownIcon
                      className={`h-3.5 w-3.5 transition-transform duration-150 ${
                        isOpen ? "rotate-180" : ""
                      }`}
                    />
                    {active && (
                      <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[var(--primary)]" />
                    )}
                  </button>

                  {isOpen && (
                    <div
                      role="menu"
                      aria-label={`${item.label} theme mode`}
                      className={`absolute top-full z-40 mt-2 flex min-w-[116px] flex-col gap-0.5 rounded-xl border border-[var(--panel-edge)] bg-[var(--panel-solid)] p-1.5 shadow-[var(--glass-shadow)] ${menuAlign}`}
                    >
                      {modes.map((mode) => {
                        const modeSelected = active && theme === mode.id;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={modeSelected}
                            onClick={() => {
                              setPalette(item.id);
                              setTheme(mode.id);
                              setOpenMenuPalette(null);
                            }}
                            className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-semibold transition-colors ${
                              modeSelected
                                ? "bg-[var(--bg-card-hover)] text-[var(--primary)]"
                                : "text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
                            }`}
                          >
                            <span>{mode.label}</span>
                            {modeSelected && <CheckIcon className="h-3.5 w-3.5 text-[var(--primary)]" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-md">
            <div className="text-sm font-semibold text-[var(--text-primary)]">Theme</div>
            <div className="text-[13px] text-[var(--text-secondary)]">{seasonalDesc}</div>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-sm font-semibold">
            {SEASONAL_OPTIONS.map((item) => {
              const active = seasonalTheme === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSeasonalTheme(item.id)}
                  aria-pressed={active}
                  className={`relative pb-1 transition-colors ${
                    active
                      ? "text-[var(--primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[var(--primary)]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Fullscreen background
            </div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              {fullscreenBgMode === "video"
                ? "Plays the blurred official music video when available."
                : "Uses animated album artwork motion."}
            </div>
          </div>
          <div className="flex items-center gap-5 text-sm font-semibold">
            {bgModes.map((item) => {
              const active = fullscreenBgMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFullscreenBgMode(item.id)}
                  aria-pressed={active}
                  className={`relative pb-1 transition-colors ${
                    active
                      ? "text-[var(--primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[var(--primary)]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Reduce glass (performance mode)
            </div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              Replaces backdrop blur on the sidebar and player dock with solid surfaces.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={reduceGlass}
            onClick={() => setReduceGlass(!reduceGlass)}
            className={`relative flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
              reduceGlass ? "bg-[var(--primary)]" : "muze-groove"
            }`}
          >
            <span
              className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${
                reduceGlass ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </section>

      <section className="flex flex-col gap-5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
          Playback
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-md">
            <div className="text-sm font-semibold text-[var(--text-primary)]">Audio quality</div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              {(AUDIO_QUALITY_OPTIONS.find((opt) => opt.id === audioQuality) ?? AUDIO_QUALITY_OPTIONS[1]!).desc}
            </div>
            {qualityAuthNotice && !ytMusicSignedIn && (
              <div role="status" className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
                <span className="font-medium text-[var(--primary)]">
                  Sign in to YouTube Music to unlock {qualityAuthNotice} quality.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setQualityAuthNotice(null);
                    setAccountModalOpen(true);
                  }}
                  className="font-semibold text-[var(--text-primary)] hover:text-[var(--primary)]"
                >
                  Open sign-in
                </button>
                <button
                  type="button"
                  onClick={() => setQualityAuthNotice(null)}
                  className="font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-5 text-sm font-semibold">
            {AUDIO_QUALITY_OPTIONS.map((item) => {
              const active = audioQuality === item.id;
              const locked = !ytMusicSignedIn && requiresYtMusicAccount(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (locked) {
                      setQualityAuthNotice(item.label);
                      return;
                    }
                    setQualityAuthNotice(null);
                    setAudioQuality(item.id);
                  }}
                  aria-pressed={active}
                  className={`relative inline-flex items-center gap-1 pb-1 transition-colors ${
                    active
                      ? "text-[var(--primary)]"
                      : locked
                        ? "text-[var(--text-secondary)] opacity-70 hover:text-[var(--text-primary)] hover:opacity-100"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span>{item.label}</span>
                  {locked && <LockIcon className="h-3 w-3 opacity-70" />}
                  {active && (
                    <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[var(--primary)]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Autoplay similar songs
            </div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              Automatically queues matching-vibe tracks when starting from Search, Home, or finishing a playlist.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoplay}
            onClick={() => setAutoplay(!autoplay)}
            className={`relative flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
              autoplay ? "bg-[var(--primary)]" : "muze-groove"
            }`}
          >
            <span
              className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${
                autoplay ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Discord Rich Presence
            </div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              Shows your active or paused song, album cover, and playback progress on your Discord profile.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={discordRpcEnabled}
            onClick={() => setDiscordRpcEnabled(!discordRpcEnabled)}
            className={`relative flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
              discordRpcEnabled ? "bg-[var(--primary)]" : "muze-groove"
            }`}
          >
            <span
              className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${
                discordRpcEnabled ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </section>

      <section className="flex flex-col gap-5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
          Library
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Local library storage
            </div>
            <div className="text-[13px] tabular-nums text-[var(--text-secondary)]">
              {likedTracks.length} liked, {playlists.length} playlists, {recentlyPlayed.length} recent tracks stored locally.
            </div>
          </div>
          {recentlyPlayed.length > 0 && (
            <button
              type="button"
              onClick={clearRecentlyPlayed}
              className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--primary)]"
            >
              Clear history
            </button>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
          Keyboard Shortcuts
        </h2>

        <div className="grid grid-cols-2 gap-x-10 gap-y-2.5 text-[13px]">
          <div className="flex items-center justify-between">
            <span className="text-[var(--text-primary)]">Play / Pause</span>
            <span className="font-mono text-xs text-[var(--text-secondary)]">Space</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--text-primary)]">Search</span>
            <span className="font-mono text-xs text-[var(--text-secondary)]">Ctrl+K</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--text-primary)]">Fullscreen lyrics</span>
            <span className="font-mono text-xs text-[var(--text-secondary)]">L</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--text-primary)]">Mute / Unmute</span>
            <span className="font-mono text-xs text-[var(--text-secondary)]">M</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--text-primary)]">Fullscreen mode</span>
            <span className="font-mono text-xs text-[var(--text-secondary)]">F</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--text-primary)]">Exit overlay</span>
            <span className="font-mono text-xs text-[var(--text-secondary)]">Esc</span>
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              App updates <span className="ml-1.5 font-mono text-xs font-normal text-[var(--text-secondary)]">v{CURRENT_APP_VERSION}</span>
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {updateCheckMsg ??
                (isDesktopApp
                  ? "Muze checks GitHub Releases automatically when you open the app."
                  : "View recent changes and release highlights.")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-4">
            <button
              type="button"
              onClick={() => setWhatsNewOpen(true)}
              className="text-sm font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              What&apos;s new
            </button>
            {isDesktopApp && (
              <button
                type="button"
                disabled={checkingUpdate}
                onClick={async () => {
                  setCheckingUpdate(true);
                  setUpdateCheckMsg(null);
                  try {
                    const res = await checkDesktopUpdate();
                    if (!res) {
                      setUpdateCheckMsg("Could not check for updates right now.");
                    } else if (res.updateAvailable) {
                      setUpdateCheckMsg(`Update v${res.latestVersion} is ready to install.`);
                      triggerDesktopUpdateCheck(res);
                    } else {
                      setUpdateCheckMsg(`You are on the latest version (v${res.currentVersion}).`);
                    }
                  } finally {
                    setCheckingUpdate(false);
                  }
                }}
                className="text-sm font-semibold text-[var(--primary)] transition-opacity hover:opacity-80 disabled:opacity-50"
              >
                {checkingUpdate ? "Checking..." : "Check for updates"}
              </button>
            )}
          </div>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2.5 self-start select-none text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={!hideChangelogOnLaunch}
            onChange={(e) => setHideChangelogOnLaunch(!e.target.checked)}
            className="h-4 w-4 cursor-pointer rounded accent-[var(--primary)]"
          />
          <span>Show changelog on first open after updating</span>
        </label>
      </section>
      </div>
    </div>
  );
}
