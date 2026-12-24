export interface ChangelogSection {
  heading: string;
  items: string[];
}

export interface ChangelogRelease {
  version: string;
  date: string;
  title: string;
  sections: ChangelogSection[];
}

export const CURRENT_APP_VERSION = "0.2.7";

export const RELEASE_CHANGELOG: readonly ChangelogRelease[] = [
  {
    version: "0.2.7",
    date: "2026-12-24",
    title: "Muze for Android APK, Mobile UI Redesign & Silent Updates",
    sections: [
      {
        heading: "Muze for Android",
        items: [
          "First standalone Android APK release powered by Muze's embedded Rust gateway and YouTube Music engine with zero external server required.",
          "Enabled Android WebView continuous playback autoplay, local gateway security config, and persistent local session storage.",
        ],
      },
      {
        heading: "Mobile UI Redesign",
        items: [
          "Rebuilt the mobile mini player with a 2px live progress bar, roomy track info, Heart, Play/Pause, and Next controls.",
          "Streamlined mobile navigation into a 4-tab bottom bar (Home, Search, Library, Settings), added a mobile Home top header with Account access, 2-column Quick Resume grid, peeking card rails, and touch-friendly track rows.",
        ],
      },
      {
        heading: "Desktop Updater",
        items: [
          "Upgraded Windows in-app updates to completely silent /S /UPDATE /R installs with zero setup wizard popup.",
        ],
      },
    ],
  },
  {
    version: "0.2.6",
    date: "2026-12-22",
    title: "What's New Changelog Modal",
    sections: [
      {
        heading: "Post-Update Changelog",
        items: [
          "Shows a clean What's New dialog automatically when you open Muze after updating, listing every change from your previous version up to the current version.",
          "Includes a 'Don't show on startup again' option at the bottom, plus a What's new button and toggle inside Settings.",
        ],
      },
    ],
  },
  {
    version: "0.2.5",
    date: "2026-12-22",
    title: "Native Self-Upgrade & Solid Update Card",
    sections: [
      {
        heading: "In-App Auto-Updater",
        items: [
          "Replaced the cmd.exe wrapper with Tauri NSIS's native /P /UPDATE /R flags so updates run with a clean progress bar, zero console window, and automatic relaunch.",
          "Fixed solid surface tokens and bottom clearance on the Update Available notification card so text stays crisp over every theme and the Winter snow rim.",
        ],
      },
    ],
  },
  {
    version: "0.2.4",
    date: "2026-12-22",
    title: "Spotify-Style Shuffle, Next in Queue & Mobile Sheet",
    sections: [
      {
        heading: "Queue & Shuffle",
        items: [
          "Turning Shuffle ON now deterministically shuffles the upcoming queue with artist de-clustering so Up Next always matches the exact next song.",
          "Added protected 'Next in queue' FIFO ordering when adding songs to the queue, preserved across Shuffle toggles and radio pruning.",
        ],
      },
      {
        heading: "Mobile UI & Visual Fixes",
        items: [
          "Added an Apple Music-style Mobile Now Playing sheet with word-synced lyrics, album artwork view, Playing Next queue, scrubber, and volume slider.",
          "Moved mobile navigation to a bottom icon bar, kept mobile Home search full-width, aligned the Winter dock snowbank, and eliminated the dark hero subpixel seam.",
        ],
      },
    ],
  },
  {
    version: "0.2.3",
    date: "2026-12-18",
    title: "Dual-Source Smart Radio & Auto-Updater",
    sections: [
      {
        heading: "Dual-Source Smart Radio",
        items: [
          "Added free zero-auth Deezer artist radio and related artists alongside YouTube Music to escape generic video echo chambers.",
          "Added vibe-gated local playlist bridge injection and 1-hop discovery with strict zero bleed across unrelated genres.",
        ],
      },
      {
        heading: "In-App Updater",
        items: [
          "Added automatic GitHub Releases update checking with SHA-256 verification and 1-click download inside Muze.",
        ],
      },
    ],
  },
  {
    version: "0.2.2",
    date: "2026-12-18",
    title: "Smart Radio v2, 50 dB Volume & Winter Snowbank",
    sections: [
      {
        heading: "Radio & Audio",
        items: [
          "Upgraded Smart Radio with neighborhood-gated personal taste fusion, playlist purity filtering, and similar-artist harvesting.",
          "Switched the volume bar to a Spotify-style 50 dB logarithmic perceptual curve and added a static Winter snowbank along the bottom of the left sidebar.",
        ],
      },
    ],
  },
];

export function compareSemver(a: string, b: string): number {
  const parse = (raw: string): [number, number, number] => {
    const clean = raw.trim().replace(/^[vV]/, "").split(/[-+]/)[0] ?? "";
    const parts = clean.split(".").map((n) => Number.parseInt(n, 10));
    return [
      Number.isFinite(parts[0]) ? parts[0]! : 0,
      Number.isFinite(parts[1]) ? parts[1]! : 0,
      Number.isFinite(parts[2]) ? parts[2]! : 0,
    ];
  };
  const [aMaj, aMin, aPat] = parse(a);
  const [bMaj, bMin, bPat] = parse(b);
  if (aMaj !== bMaj) return aMaj > bMaj ? 1 : -1;
  if (aMin !== bMin) return aMin > bMin ? 1 : -1;
  if (aPat !== bPat) return aPat > bPat ? 1 : -1;
  return 0;
}

export function getChangelogEntriesSince(
  previousVersion: string | null | undefined,
  currentVersion: string = CURRENT_APP_VERSION,
): ChangelogRelease[] {
  const upToCurrent = RELEASE_CHANGELOG.filter(
    (entry) => compareSemver(entry.version, currentVersion) <= 0,
  );
  if (upToCurrent.length === 0) return [];

  if (!previousVersion || !previousVersion.trim()) {
    return [upToCurrent[0]!];
  }

  if (compareSemver(previousVersion, currentVersion) >= 0) {
    return [upToCurrent[0]!];
  }

  const diff = upToCurrent.filter(
    (entry) => compareSemver(entry.version, previousVersion) > 0,
  );
  return diff.length > 0 ? diff : [upToCurrent[0]!];
}
