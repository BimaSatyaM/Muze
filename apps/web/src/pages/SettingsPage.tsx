import {
  usePlayerStore,
  type AudioQuality,
  type FullscreenBgMode,
  type PaletteFamily,
  type ThemeMode,
} from "../store/player.ts";

const AUDIO_QUALITY_OPTIONS: Array<{ id: AudioQuality; label: string; desc: string }> = [
  { id: "low", label: "Low", desc: "Lowest bitrate (~48 kbps) to save mobile data." },
  { id: "normal", label: "Normal", desc: "Balanced bitrate (~67-96 kbps) for everyday listening." },
  { id: "high", label: "High", desc: "High bitrate (up to 192 kbps) for crisp detail." },
  {
    id: "hifi",
    label: "Hi-Fi",
    desc: "Highest bitrate or lossless quality available from the active source.",
  },
];

const PALETTES: Array<{ id: PaletteFamily; label: string }> = [
  { id: "terracotta", label: "Terracotta" },
  { id: "periwinkle", label: "Periwinkle" },
  { id: "sage", label: "Sage" },
];

const PALETTE_NAMES: Record<PaletteFamily, string> = {
  terracotta: "Terracotta glass",
  periwinkle: "Periwinkle Night",
  sage: "Sage glass",
};

export function SettingsPage() {
  const palette = usePlayerStore((s) => s.palette);
  const theme = usePlayerStore((s) => s.theme);
  const reduceGlass = usePlayerStore((s) => s.reduceGlass);
  const fullscreenBgMode = usePlayerStore((s) => s.fullscreenBgMode);
  const audioQuality = usePlayerStore((s) => s.audioQuality);
  const autoplay = usePlayerStore((s) => s.autoplay);
  const likedTracks = usePlayerStore((s) => s.likedTracks);
  const playlists = usePlayerStore((s) => s.playlists);
  const recentlyPlayed = usePlayerStore((s) => s.recentlyPlayed);

  const setPalette = usePlayerStore((s) => s.setPalette);
  const setTheme = usePlayerStore((s) => s.setTheme);
  const setReduceGlass = usePlayerStore((s) => s.setReduceGlass);
  const setFullscreenBgMode = usePlayerStore((s) => s.setFullscreenBgMode);
  const setAudioQuality = usePlayerStore((s) => s.setAudioQuality);
  const setAutoplay = usePlayerStore((s) => s.setAutoplay);
  const clearRecentlyPlayed = usePlayerStore((s) => s.clearRecentlyPlayed);

  const modes: Array<{ id: ThemeMode; label: string }> = [
    { id: "dark", label: "Dark" },
    { id: "light", label: "Light" },
  ];

  const bgModes: Array<{ id: FullscreenBgMode; label: string }> = [
    { id: "video", label: "Music video" },
    { id: "cover", label: "Motion cover" },
  ];

  return (
    <div className="muze-right-pad px-6 pt-9 pb-36 md:px-10 md:pl-[268px]">
      <div className="flex max-w-2xl flex-col gap-9">
        <h1 className="text-[28px] font-bold tracking-[-0.02em]">Settings</h1>

      <section className="flex flex-col gap-5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
          Appearance
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">Palette</div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              {PALETTE_NAMES[palette]} {theme} active. Switch palette anytime.
            </div>
          </div>
          <div className="flex items-center gap-5 text-sm font-semibold">
            {PALETTES.map((item) => {
              const active = palette === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPalette(item.id)}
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
            <div className="text-sm font-semibold text-[var(--text-primary)]">Theme mode</div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              {theme === "dark" ? "Dark mode active." : "Light paper active."} Switch anytime.
            </div>
          </div>
          <div className="flex items-center gap-5 text-sm font-semibold">
            {modes.map((item) => {
              const active = theme === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTheme(item.id)}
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
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">Audio quality</div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              {(AUDIO_QUALITY_OPTIONS.find((opt) => opt.id === audioQuality) ?? AUDIO_QUALITY_OPTIONS[3]!).desc}
            </div>
          </div>
          <div className="flex items-center gap-5 text-sm font-semibold">
            {AUDIO_QUALITY_OPTIONS.map((item) => {
              const active = audioQuality === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setAudioQuality(item.id)}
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
      </div>
    </div>
  );
}
