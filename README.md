<p align="center">
  <img src="./docs/design/muze-logo.svg" width="96" height="96" alt="Muze Logo" />
</p>

<h1 align="center">Muze</h1>

<p align="center">
  Open-source, local-first desktop &amp; web music player with syllable-synced karaoke lyrics, living glass themes, high-bitrate streaming, and native Discord Rich Presence.
</p>

<p align="center">
  <a href="https://github.com/BimaSatyaM/Muze/releases/latest"><strong>Download Muze v0.2.1 for Windows (x64 Installer)</strong></a>
</p>

## Highlights in v0.2.1

- **Single-EXE Frameless Windows Desktop App**: Lightweight ~5 MB native Tauri v2 installer (`Muze_0.2.1_x64-setup.exe`) with merged window controls, compact `1180x720` default window size, Windows Taskbar hover playback buttons (**Previous / Play-Pause / Next**), system tray playback, global media keys, and an embedded Rust HTTP `206` Range stream server.
- **Anti-Drift Smart Radio & Taste-Aware Discovery**: Multi-source radio engine combining YouTube Music *Related* songs, human-curated mood playlist co-occurrence, similar artists, session anchoring, and live quick-skip pruning so autoplay stays locked to your vibe across 20+ tracks, alongside search for songs, albums, artists, profiles, and community playlists.
- **Playlist Import (Spotify, YouTube Music, CSV, M3U & Text)**: Import public Spotify playlists (up to 100 songs via link with zero login), YouTube Music playlists, Exportify/TuneMyMusic CSVs of any size, M3U playlists, JSON backups, or plain text tracklists directly into your local Library.
- **Syllable & Word-Synced Karaoke Lyrics**: Multi-provider lyrics pipeline (`Spicy Lyrics -> BetterLyrics -> LRCLIB -> YouTube Music`) with real-time letter-by-letter glow, inline Now Playing preview, Fullscreen Lyrics overlay, and Immersive Cinema Mode over blurred official music videos or orbiting motion cover art.
- **Optional On-Device YouTube Music Account**: Dedicated sidebar account dialog that signs in directly on your PC to unlock **High (`160 kbps`)** and **Hi-Fi (`256 kbps` Opus/AAC)** adaptive streaming and sync your YouTube Music Liked Songs and Playlists without overwriting local playlists.
- **Always-On Native Discord Rich Presence**: Broadcasts **"Listening to Muze ♫"** over local Windows Discord IPC with live song title, artist, HD album cover, Muze badge, real-time progress bar while playing, paused status with exact song timestamp while paused, idle browsing presence, and a *Listen on YouTube Music* button.
- **Living Seasonal Themes & Dual-Mode Palettes**: Four handcrafted glass palettes (*Frosty Ice*, *Terracotta*, *Periwinkle Night*, *Sage Glass*) across Dark and Light modes, paired with 60fps *Winter* snow crystals and *Summer* sunlit canopy leaves (plus a *Reduce Glass* performance toggle).

## Monorepo Layout

```text
apps/
  desktop/    Tauri v2 Windows app + embedded Rust 206 Range stream & Discord IPC gateway
  web/        React 19 + Vite + Tailwind v4 frontend & in-process desktop engine bridge
  api/        Local Hono dev server for browser development (shares local auth & Discord IPC)
packages/
  core/       Shared types, TTML/Enhanced-LRC/Spicy parsers, taste ranking, and InnerTube engine
```

## Running Locally

### Prerequisites
- Node.js `>= 20` and `pnpm`
- *(For desktop builds)* Rust stable toolchain

### Web Development Mode

```bash
pnpm install
pnpm dev:api
pnpm dev:web
```

Open `http://localhost:5173/`.

### Building the Windows Installer

```bash
pnpm build:desktop
```

Produces `apps/desktop/src-tauri/target/release/bundle/nsis/Muze_0.2.1_x64-setup.exe`.

## Verification

```bash
pnpm test
pnpm typecheck
pnpm build
```

## License

[MIT](./LICENSE)
