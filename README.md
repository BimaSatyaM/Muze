# Muze

Open-source music player with on-demand streaming, word-synced lyrics, and a handcrafted dual-mode glass UI.

## Current Status

**Phase 1 (Local Web Test Bed)** is complete. Phase 2 targets Windows desktop packaging (Tauri v2), mobile (Expo), on-device stream resolution, and optional account sync. See [PLAN.md](./PLAN.md) for the roadmap.

### Implemented in Phase 1
- **Catalog & Streaming**: Song, artist, and album search via YouTube Music (`youtubei.js`), plus `/album/:id` and `/artist/:id` detail views and HTTP Range audio streaming.
- **Persistent Player & Queue**: Sub-frame `requestAnimationFrame` clock, play/pause/seek/next/prev, reorderable Up Next queue, shuffle, repeat modes, and Media Session controls.
- **Word-Synced Lyrics**: `Spicy Lyrics -> BetterLyrics -> LRCLIB -> YouTube Music` fallback chain, inline preview in Now Playing, Fullscreen Lyrics overlay with smooth word motion, and persistent IndexedDB caching.
- **Local Library**: Liked songs, playlists (create, rename, delete, add/remove tracks, 2x2 collage or custom cropped cover), listening history, and recent searches.
- **Themes & Shortcuts**: 3 palette families (Terracotta, Periwinkle, Sage) across Dark and Light modes, Reduce Glass toggle, and keyboard shortcuts (`Space`, `Ctrl+K`, `L`, `M`).

## Monorepo Layout

```text
apps/
  api/        Hono backend (InnerTube search, streams, albums, artists, lyrics)
  web/        React + Vite + Tailwind web player
packages/
  core/       Shared TypeScript types and TTML/LRC lyrics parsers
```

## Prerequisites

- Node.js `>= 20`
- `pnpm`

## Running Locally

```bash
pnpm install
```

Start the API and web dev servers in two terminals:

```bash
pnpm dev:api
pnpm dev:web
```

Then open `http://localhost:5173/`.

## Verification

```bash
pnpm typecheck
pnpm test
pnpm build
```

## License

[MIT](./LICENSE)
