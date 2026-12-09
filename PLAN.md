# Muze Plan

> Status: Phase 1 complete and signed off (Phase 2 items stay open).
> Rules: everything follows [DesignAndCode.md](./DesignAndCode.md).

Legend: `[decided]` agreed, `[open]` needs a decision, `[later]` out of MVP scope.

---

## 1. Overview

Muze is an open-source music player. Stream music without manually downloading or hosting audio files. Synced lyrics. Smooth, responsive, and handcrafted UI.

- Goal of the MVP: [open]
- Target users: [open]
- Project name / branding: Muze [decided]
- Logo: Muze M-Note Squircle ([docs/design/muze-logo.svg](./docs/design/muze-logo.svg), [apps/web/public/muze-logo.svg](./apps/web/public/muze-logo.svg)) [decided, locked]

## 2. Platforms & Release Order

| Platform | Tech | Role | Status |
| :--- | :--- | :--- | :--- |
| Web | React + Vite | Local test bed only, never published | [decided] phase 1 |
| Windows | Tauri v2 wrapping the web app | Release target | [decided] phase 2 |
| Mobile (Android / iOS) | Expo (React Native) | Release target | [decided] phase 2 |

- The web app runs on `localhost` only. It exists to build, test, and brainstorm the UI, design, player, and backend with fast reload and browser devtools [decided]
- Phase 1 `apps/web` implements the locked **Desktop (`1440x900`)** design verbatim as the local build environment, then wraps into Tauri v2 for Windows once Phase 1 is complete; the **Mobile (`390x844`)** screens remain preserved in `Muze.figcraft` for Phase 2 Expo [decided]
- No Windows or mobile work starts until the web phase is finished (UI/design, backend, player, lyrics, library) [decided]
- Browser-only quirks to keep in mind during the web phase: CORS (everything external goes through the API), autoplay rules (playback needs a user click first)
- Mobile cannot reuse the web UI directly: React Native has no DOM and no plain Tailwind classes. Shared logic in `packages/core` carries over, screens get rebuilt in React Native. Approach (NativeWind, or Expo with web support): [open]

## 3. Tech Stack

- Language: TypeScript everywhere [decided]
- Web UI: React + Vite + Tailwind CSS [decided]
- State: Zustand (player, queue), TanStack Query (server cache) [decided]
- Long lists: TanStack Virtual [decided]
- Animation: Motion, `transform` / `opacity` only [decided]
- Routing: React Router v7 (library mode) [decided]
- Backend: Hono on Node.js (LTS) [decided]
- Database: PostgreSQL + Drizzle ORM [decided] phase 2
- DB host: Supabase / Neon / self-hosted VPS [open: phase 2]
- Desktop: Tauri v2 [decided]
- Mobile: Expo + `react-native-track-player` [decided] phase 2
- Package manager / monorepo tool: pnpm workspaces (no Turborepo for now) [decided]

## 4. Monorepo Structure

```
apps/
  web/        React + Vite (also the Windows UI)
  desktop/    Tauri v2 shell
  api/        Hono backend
  mobile/     Expo app (phase 2)
packages/
  core/       shared types, schemas, API client, player logic, lyrics parsers
```

- Shared UI package: none — keep UI in `apps/web` and shared logic in `packages/core` [decided]

## 5. Music Source

- Primary source: YouTube Music via InnerTube (`youtubei.js`) [decided]
  - Near-complete catalog, free, no keys, no quota, no subscription for anyone
  - Returns clean songs (title, artist, album, exact audio duration), which keeps lyric matching and sync accurate
- Source-agnostic track model (`sourceType` + `sourceId`) so sources can be added later [decided]
- Where the stream URL gets resolved [decided]:
  - Phase 1: the local Hono API calls InnerTube from the developer's own connection
  - Phase 2: each Windows / mobile device resolves streams itself (own IP, like Metrolist). The hosted API never touches YouTube, it only stores accounts, playlists, likes, and lyrics cache
- Second source: Subsonic / Navidrome (user's own library, fully legal) [later]
- Spotify & Apple Music album/playlist import (1-way via public URL or CSV/XML, matched to InnerTube; saved to Muze account so it persists across reinstalls/devices) [phase 2 / later]

Rejected:

| Option | Why not |
| :--- | :--- |
| YouTube Data API + IFrame | ~100 searches/day, visible embed with ads, video titles and lengths break lyric sync |
| Spotify metadata + YouTube audio | Owner needs Premium, shared quota, 5-user login cap, extended quota needs a 250k MAU business |
| Spotify SDK / Apple MusicKit | Every user needs a paid subscription |
| Audius / Jamendo | Indie catalog, almost no synced lyrics |
| Piped / Invidious | Public instances unstable, still YouTube underneath |

Accepted risks:

- Against YouTube ToS. YouTube changes can break playback until `youtubei.js` ships a fix
- Not allowed on Google Play / App Store. Distribution: GitHub Releases (Windows, Android APK), F-Droid, iOS sideload (AltStore)

## 6. Lyrics

Fallback chain, first hit wins [decided]:

1. Spicy Lyrics: TTML / word-synced (with optional API key)
2. BetterLyrics: TTML, word/syllable synced
3. LRCLIB: LRC, line synced
4. YouTube Music: plain lyrics from InnerTube
5. "No lyrics available"

- Extra fallbacks (Musixmatch unofficial, NetEase / QQ Music for Asian catalogs): [later]
- Coverage: popular songs almost always synced, obscure or local tracks may get plain lyrics or none
- Renderer: own shared TTML/LRC parser in `packages/core` (works on Web, Windows, and Android) [decided]
- Cache lyrics locally (IndexedDB on web, SQLite on Windows/Android) [decided]
- Source attribution shown subtly under lyrics (`Lyrics: BetterLyrics` / `LRCLIB`) [decided]

## 7. Data Model (rough)

- `users`
- `tracks` (title, artist, album, cover, duration, `sourceType`, `sourceId`, ISRC)
- `playlists`, `playlist_tracks`
- `likes`
- `listening_history`
- `lyrics_cache`

Details: [open]

## 8. Accounts & Auth

- Default (MVP / Phase 1): **Guest-first / local-first** — no login required to listen, like songs, or create playlists (saved locally in IndexedDB on web, SQLite on Windows/Android) [decided]
- Optional YouTube Music sign-in (Phase 2, native WebView): syncs existing YT Music saved albums, liked songs, playlists, and history on-device, like Metrolist [decided]
- Optional Muze Account (Phase 2 / later): separate from Google/YT Music; unlocks cross-device sync (Windows ↔ Android) without Google, **persists imported Spotify/Apple Music albums & playlists** across reinstalls/devices without re-importing, and powers **Listen Together** rooms [decided]
- Auth provider for Muze Account (Better Auth / Supabase Auth): [open]

## 9. MVP Features

- Search (songs, artists, albums)
- Play / pause / seek / next / previous
- Queue (add, reorder, remove)
- Shuffle / repeat
- Synced lyrics view: **Now Playing + Lyrics** (split view with Up Next, About the Artist, Credits, and inline Lyrics) and **Fullscreen Lyrics** (blurred cover art + readability scrim + word/line sync) [decided]
- Liked songs
- Playlists (create, edit, delete; sidebar cover defaults to a 2x2 collage of the top 4 tracks or a user-chosen custom photo) [decided]
- Recently played
- Theme switcher: 3 palette families (**Terracotta** default, **Periwinkle**, **Sage**) x **Dark** (default) / **Light** mode (6 themes total) [decided]
- Reduce glass (performance mode) toggle in Settings [decided]
- Media Session API (media keys, OS overlay)

Final MVP list: [open]

## 10. Later Features

- Windows: tray, global media keys, Discord Rich Presence [phase 2]
- Offline / downloads [later]
- Spotify & Apple Music album/playlist import (paste public URL or import CSV/XML, matched to InnerTube; persisted to Muze account) [phase 2 / later]
- Listen together rooms (shared queue + synced playback via WebSockets; Muze account or guest nickname) [phase 2 / later]
- Last.fm / ListenBrainz scrobbling [later]
- Equalizer, crossfade, gapless [later]
- Recommendations / radio [later]

## 11. Screens & UI

Follows [DesignAndCode.md](./DesignAndCode.md): no box spam, typography over containers, matte ground plane. Glass is limited to the sidebar and the player dock.

Locked FigCraft screens (`Muze.figcraft`, `Page 1`, 72 screens total: 6 Desktop + 6 Mobile across 6 themes) and Phase 1 detail views:

1. **Home**: dark-tinted Hero banner extending under the floating glass sidebar, flat light Hero Play pill, Recently Played album grid, Liked Songs list
2. **Search**: grooved Search input well + flat solid Search button, Top Result panel + 4-row Songs list, dark-tinted Browse genre tiles, Recent Searches
3. **Library**: filter tabs (`All`, `Playlists`, `Liked songs`, `Albums`), 2x2 collage / custom cover Playlists grid, Liked Songs with Shuffle + flat solid `Play all` button
4. **Now Playing + Lyrics**: ambient cover-tinted top wash, large cover + track actions, Up Next queue, right panel with Artist Portrait Card + Bio + Credits + inline Synced Lyrics preview with `Full screen` expand action (Mobile preserves scrollable vertical layout: Lyrics panel on top, About the Artist below)
5. **Fullscreen Lyrics**: enlarged blurred cover art + theme-matched readability scrim (`0.56` opacity dark, `0.72` opacity light), word-by-word synced active line with progressive blur/opacity on past and upcoming lines, floating glass dock (`0.72` opacity on light, `0.58` on dark) + top-right Exit button
6. **Settings**: Appearance (Palette family + Dark/Light mode + Reduce glass toggle), Audio & Playback (Output device, Audio quality, Gapless, Crossfade, ReplayGain), Library & Lyrics (Fallback chain, Local folders & auto-scan, Local cache), Keyboard shortcuts
7. **Album / Artist / Playlist detail**: wired during Phase 1 build using the same flat matte layout rules

- Layout: floating glass sidebar (`220px`, floating `16px` from top/left/bottom, radius `16px`, playlists + bottom Up Next preview) and floating glass player dock (floating `16px` sides, `20px` bottom, radius `16px`) with dedicated **Now Playing View** icon and custom **Headphones + 3-bar equalizer lyrics icon** (replaces the old microphone icon; opens Fullscreen Lyrics) [decided]
- Mobile dock note (Phase 2 reference): compact `MiniPlayerDock` has no lyrics icon and tapping the dock opens Mobile Now Playing + Lyrics; Mobile Fullscreen Lyrics keeps an active Headphones + equalizer toggle pill [decided]
- Palette: 3 single-hue glass palette families (**Terracotta** default, **Periwinkle**, **Sage**), each with **Dark** (default) and **Light** modes (6 themes total, 72 screens locked in `Muze.figcraft`) [decided]
- Material: Liquid Glass on the sidebar and player dock only (`blur(28px) saturate(170%)`, top sheen, subtle edge); **flat solid primary buttons** (`background: var(--primary); color: var(--primary-ink)`, no 3D sphere gradient or button drop shadow) for Play/Pause, Play All, Search, and Top Result Play; subtle tactile treatment reserved strictly for the raised active nav tile (`--raise`), grooved progress/volume tracks (`--track` + `--groove`), `13px` progress knob, and flat light Hero Play pill on dark Hero banners [decided]
- Two glass surfaces (sidebar + dock) is a deliberate project choice, above the 1-surface default in DesignAndCode.md 3.3 [decided]
- Typeface: Plus Jakarta Sans + `tabular-nums` for durations and counts [decided]

### 6-Theme Token Matrix

| Token | Terracotta Dark (default) | Terracotta Light | Periwinkle Dark | Periwinkle Light | Sage Dark | Sage Light |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `--bg-main` | `#14100c` | `#f4ede4` | `#0b1120` | `#eef1f8` | `#0c110e` | `#edf1ea` |
| `--bg-card-hover` | `#211a14` | `#ebe1d4` | `#151d30` | `#e2e7f2` | `#161e19` | `#e1e8dc` |
| `--bg-panel` | `#1e1813` | `#ebe0d2` | `#131a2c` | `#e3e8f4` | `#141b16` | `#e1e9dc` |
| `--primary` | `#e38b5d` | `#9f421c` | `#8fa8ff` | `#3550b5` | `#9fcfa9` | `#3d6b48` |
| `--primary-ink` | `#1f120a` | `#ffffff` | `#0b1120` | `#ffffff` | `#0f1a12` | `#ffffff` |
| `--text-primary` | `#f6ede4` | `#2b1d14` | `#eef2fa` | `#121a2e` | `#edf3ee` | `#17221a` |
| `--text-secondary` | `#b3a292` | `#6b5646` | `#9ba7c0` | `#4f5a74` | `#98aa9d` | `#526158` |
| `--glass-bg` | `rgba(36,28,22,0.58)` | `rgba(250,245,238,0.62)` | `rgba(22,30,50,0.58)` | `rgba(246,248,255,0.62)` | `rgba(24,35,27,0.58)` | `rgba(245,248,243,0.62)` |
| `--glass-bg-fullscreen` | `rgba(36,28,22,0.58)` | `rgba(250,245,238,0.72)` | `rgba(22,30,50,0.58)` | `rgba(246,248,255,0.72)` | `rgba(24,35,27,0.58)` | `rgba(245,248,243,0.72)` |
| `--glass-edge` | `rgba(255,214,190,0.16)` | `rgba(255,255,255,0.80)` | `rgba(170,190,255,0.18)` | `rgba(255,255,255,0.80)` | `rgba(188,227,196,0.18)` | `rgba(255,255,255,0.80)` |
| `--glass-shadow` | `0 8px 24px rgba(0,0,0,0.45)` | `0 8px 24px rgba(43,29,20,0.14)` | `0 8px 24px rgba(0,0,0,0.45)` | `0 8px 24px rgba(18,26,46,0.14)` | `0 8px 24px rgba(0,0,0,0.45)` | `0 8px 24px rgba(23,34,26,0.14)` |
| `--scrim` (Fullscreen Lyrics) | `rgba(20,16,12,0.56)` | `rgba(244,237,228,0.72)` | `rgba(11,17,32,0.56)` | `rgba(238,241,248,0.72)` | `rgba(12,17,14,0.56)` | `rgba(237,241,234,0.72)` |
| `--hero-pill-bg` / `--hero-pill-ink` | `#f6ede4` / `#1f120a` | `#f6ede4` / `#2b1d14` | `#eef1f8` / `#121a2e` | `#eef1f8` / `#121a2e` | `#edf1ea` / `#17221a` | `#edf1ea` / `#17221a` |

Shared Dark / Light structural tokens:

| Token | Dark modes | Light modes |
| :--- | :--- | :--- |
| `--glass-highlight` | `rgba(255,255,255,0.16)` | `rgba(255,255,255,0.95)` |
| `--track` (progress, volume, Search groove) | `rgba(255,255,255,0.12)` | `rgba(text-primary,0.14)` |
| `--groove` | `inset 0 1px 2px rgba(0,0,0,0.45)` | `inset 0 1px 2px rgba(text-primary,0.18)` |
| `--raise` (active nav tile) | `rgba(255,255,255,0.08)` | `rgba(255,255,255,0.75)` |
| `--cover-edge` | `inset 0 0 0 1px rgba(255,255,255,0.06)` | `inset 0 0 0 1px rgba(text-primary,0.06)` |
| `--lyrics-pill-bg` (active mobile fullscreen toggle) | `color-mix(in srgb, var(--primary) 16%, transparent)` | `color-mix(in srgb, var(--primary) 14%, transparent)` |

Liquid glass recipe (sidebar and player dock only) [decided]:

- `background: var(--glass-bg)`
- `backdrop-filter: blur(28px) saturate(170%)`
- `border: 1px solid var(--glass-edge)`
- `box-shadow: inset 0 1px 0 var(--glass-highlight), var(--glass-shadow)`
- Top sheen via `::before`: `linear-gradient(180deg, var(--glass-highlight) 0%, transparent 38%)` at `opacity: 0.35`
- Radius `16px`. Sidebar floats `16px` from the edges, the dock `20px` from the bottom and `16px` from the sides
- Glass only reads as glass with color behind it: content scrolls under the dock, the album banner runs under the sidebar

Control & Surface recipe (flat primary buttons + minimal tactile controls) [decided]:

- Primary buttons (dock Play/Pause, Top Result Play, Search button, Library `Play all`): flat solid fill (`background: var(--primary); color: var(--primary-ink)`), no gradient and no drop shadow; circular `999px` for Play/Pause, `999px` pill for action buttons
- Active nav item: `background: var(--raise)`, radius `10px`, `box-shadow: inset 0 1px 0 var(--glass-highlight), 0 1px 3px rgba(0,0,0,0.18)` (Light shadow tinted per theme at `0.08`)
- Progress and volume bars: `5px` tall, radius `3px`, `background: var(--track)`, `box-shadow: var(--groove)`
- Progress knob: `13px` crisp light sphere (`#ffffff` / subtle border shadow `0 1px 3px rgba(0,0,0,0.35)`)
- Banner Hero Play pill: flat solid `var(--hero-pill-bg)` with `var(--hero-pill-ink)` text and play icon on dark teal Hero banner
- Album covers: `box-shadow: var(--cover-edge)` only, no drop shadow
- No colored glow anywhere. Everything else stays flat

Accent (`--primary`) appears only on: active nav item, playing row, active lyric word/line, play button + progress fill, active toggles (such as the Headphones lyrics icon, Repeat/Shuffle active states, and Settings switches).

Locked visual source of truth: `Muze.figcraft` (`Page 1`, 72 screens across all 6 themes). Historical palette exploration snapshots (from early Terracotta exploration before flat buttons and Headphones lyrics icon refinements):

| Logo (Locked Main M-Note) | Dark, lyrics closed (early ref) | Dark, lyrics open (early ref) | Light, lyrics open (early ref) |
| :--- | :--- | :--- | :--- |
| ![](./docs/design/muze-logo.svg) | ![](./docs/design/terracotta-dark-lyrics-closed.png) | ![](./docs/design/terracotta-dark-lyrics-open.png) | ![](./docs/design/terracotta-light-lyrics-open.png) |

Values may be tuned during the build. Any change gets written back here.

- Text and accent pairs computed to pass WCAG AA 4.5:1 on solid surfaces. Text on glass still needs a worst-case check (bright cover behind it) [open]
- Fullscreen Lyrics background: enlarged blurred song cover art + theme-matched readability scrim (`--scrim`, `0.56` dark / `0.72` light) + floating glass dock (`--glass-bg-fullscreen`) so lyrics stay crisp [decided]

## 12. Player Architecture

- One persistent player mounted at the app root, never unmounted on route change [decided]
- `currentTime` driven by `ref` + `requestAnimationFrame`, not React state [decided]
- Player adapter per source behind one interface (play, pause, seek, load) [decided]
- Preload next track: [open]

## 13. Backend API (rough)

- `GET /search`
- `GET /tracks/:id`
- `GET /tracks/:id/stream` (if proxied)
- `GET /lyrics`
- `GET|POST|PATCH|DELETE /playlists`
- `GET|POST|DELETE /likes`
- `GET|POST /history`
- Auth routes

Details: [open]

## 14. Hosting & Deployment

- Web: not hosted, local test bed only [decided]
- API: local during the web phase [decided], production host for Windows and mobile (VPS / Fly.io / Railway / Cloudflare Workers) [open]
- Database & viral scaling profile (Phase 2): guest-first local SQLite + on-device stream resolving puts zero DB or audio bandwidth load on the server for guests; free Postgres (~500 MB on Supabase/Neon) fits a few thousand synced accounts (lightweight metadata/playlists/likes); viral scale bottlenecks first on connection limits, shared lyrics API rate limits (mitigated by local + shared lyrics cache), and Listen Together WebSockets, where a low-cost starter VPS/Postgres tier suffices [note]
- Windows builds: GitHub Actions + GitHub Releases [open]
- Auto update for the Windows app: [open]

## 15. Open Source

- Repo: https://github.com/BimaSatyaM/Muze [decided]
- License: MIT [decided]
- README, CONTRIBUTING: [open]
- Commit format: `add(...)`, `update(...)`, `fix(...)` [decided]

## 16. Milestones (rough)

Phase 1: web test bed (`localhost`, Desktop `1440x900` FigCraft design)

Current starting point: initial monorepo scaffold exists across `apps/api`, `apps/web`, and `packages/core`. Next immediate milestone is upgrading `apps/web` to match the locked 6-screen / 6-theme FigCraft design and wiring search, playback, synced lyrics, and local library end-to-end:

1. Repo setup, monorepo, lint, tooling [done]
2. Music source proof of concept (search + play one track) [done]
3. Player core (queue, controls, Media Session) [done]
4. UI shell + 6-theme system (Terracotta, Periwinkle, Sage x Dark/Light, flat primary buttons, Headphones lyrics toggle, glass sidebar & dock) [done]
5. Screens & Lyrics (`Home`, `Search`, `Library`, `Now Playing + Lyrics`, `Fullscreen Lyrics`, `Settings`, plus `Album` and `Artist` detail views) [done]
6. Local library, liked songs, playlists, history, IndexedDB lyrics cache [done]
7. Phase 1 sign-off: UI/design, backend, and player all finished and checked on web [done]

Phase 2: release targets

8. Windows app (Tauri v2)
9. Mobile app (Expo, referencing Mobile `390x844` screens in `Muze.figcraft`)
10. Optional sync (YouTube Music login + Muze account) & Listen Together rooms
11. Production API hosting

## 17. Open Questions

- [ ] MVP goal and target users
- [x] Music source: YouTube Music via InnerTube
- [x] Stream resolving: local API in phase 1, on-device in phase 2
- [x] Lyrics renderer: own shared TTML/LRC parser in `packages/core`
- [x] Login required or guest mode: guest-first (local), optional YT Music sync & optional Muze account in phase 2
- [ ] Auth provider for optional Muze account (Phase 2)
- [x] Runtime & monorepo: Node.js (LTS) + pnpm workspaces
- [x] Router: React Router v7
- [ ] DB host, production API host (Phase 2)
- [ ] Phase 2 scaling & viral readiness: free Postgres tier vs starter VPS cutoff, shared lyrics cache rate-limit strategy, and Listen Together WebSocket capacity (Phase 2)
- [ ] Mobile UI approach (NativeWind, or Expo with web support) (Phase 2)
- [x] Palette & Controls: 3 glass palette families (Terracotta default, Periwinkle, Sage) x Dark/Light mode, glass sidebar + dock, flat solid primary buttons, Headphones lyrics toggle
- [x] Typeface: Plus Jakarta Sans
- [x] License: MIT
