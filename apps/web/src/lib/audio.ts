import {
  buildRadioTasteProfile,
  primaryArtistKey,
  toPerceptualVolume,
  trackDedupKey,
  upgradeThumbnailUrl,
  type Track,
} from "@muze/core";
import {
  getStreamUrl,
  getTrackRadio,
  isDesktopInProcess,
  prepareTrack,
  syncDesktopPlaybackState,
  syncDiscordPresence,
} from "./api.ts";
import { usePlayerStore } from "../store/player.ts";

type TimeListener = (currentTime: number, duration: number) => void;

type DesktopAction = "toggle" | "next" | "prev";

const globalAudio = globalThis as typeof globalThis & {
  __muzeAudioEngine__?: AudioEngine;
  __muzeAudioListeners__?: Set<TimeListener>;
  __MUZE_DESKTOP_ACTION__?: (action: DesktopAction) => void;
};
// Persist subscribers across Vite HMR so mounted UI components stay synced
const sharedListeners = (globalAudio.__muzeAudioListeners__ ??= new Set<TimeListener>());

const LAST_POS_KEY = "muze-last-pos";

function readSavedPosition(trackId: string, durationSec: number): number {
  try {
    const raw = localStorage.getItem(LAST_POS_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { id?: unknown; sec?: unknown };
    if (parsed.id !== trackId || typeof parsed.sec !== "number" || !Number.isFinite(parsed.sec)) {
      return 0;
    }
    if (parsed.sec <= 0) return 0;
    if (durationSec > 1 && parsed.sec >= durationSec - 1) return 0;
    return parsed.sec;
  } catch {
    return 0;
  }
}

function savePosition(trackId: string, sec: number): void {
  try {
    localStorage.setItem(LAST_POS_KEY, JSON.stringify({ id: trackId, sec: Math.max(0, Math.floor(sec)) }));
  } catch {
    // Ignore storage quota or private mode errors
  }
}

function clearSavedPosition(): void {
  try {
    localStorage.removeItem(LAST_POS_KEY);
  } catch {
    // Ignore storage access errors
  }
}

class AudioEngine {
  private audio = new Audio();
  private listeners = sharedListeners;
  private rafId: number | null = null;
  private loadedId: string | null = null;
  private ac = new AbortController();
  private unsubStore: () => void;
  private smoothSec = 0;
  private lastTickTime = 0;
  private radioSeedId: string | null = null;
  private radioFetchEpoch = 0;
  private sessionRootTrack: Track | null = null;
  private sessionCompletedTracks: Track[] = [];
  private sessionSkippedTrackIds = new Set<string>();
  private sessionSkippedArtists = new Set<string>();
  private radioAppendedIds = new Set<string>();
  private lastEndedTrackId: string | null = null;
  private pendingSeekSec = 0;
  private lastSavedAt = 0;
  private retryCount = 0;
  private stallTimer: number | null = null;
  private discordTimer: number | null = null;
  private lastAdvancingSec = -1;
  private lastAdvanceAt = 0;
  private uiActive =
    typeof document === "undefined" ? true : !document.hidden && document.hasFocus();

  constructor() {
    this.audio.preload = "auto";
    this.audio.volume = toPerceptualVolume(usePlayerStore.getState().volume);
    const { signal } = this.ac;

    this.audio.addEventListener(
      "loadedmetadata",
      () => {
        this.applyPendingSeek();
        this.anchorClock();
        this.emit(this.smoothSec);
        this.syncPositionState();
        if (!this.audio.paused && usePlayerStore.getState().isPlaying) {
          this.scheduleDiscordSync(150);
        }
      },
      { signal },
    );

    this.audio.addEventListener(
      "canplay",
      () => {
        this.clearStallTimer();
        this.applyPendingSeek();
        usePlayerStore.getState().setLoading(false);
      },
      { signal },
    );

    this.audio.addEventListener(
      "playing",
      () => {
        this.clearStallTimer();
        this.lastAdvancingSec = this.audio.currentTime || 0;
        this.lastAdvanceAt = performance.now();
        usePlayerStore.getState().setPlaying(true);
        usePlayerStore.getState().setLoading(false);
        if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
        this.anchorClock();
        this.syncPositionState();
        syncDesktopPlaybackState(true);
        this.scheduleDiscordSync(150);
        this.startLoop();
      },
      { signal },
    );

    this.audio.addEventListener(
      "waiting",
      () => {
        if (!this.loadedId || this.audio.paused || !usePlayerStore.getState().isPlaying) return;
        usePlayerStore.getState().setLoading(true);
        this.armStallRecovery();
      },
      { signal },
    );

    this.audio.addEventListener(
      "stalled",
      () => {
        if (!this.loadedId || this.audio.paused || !usePlayerStore.getState().isPlaying) return;
        this.armStallRecovery();
      },
      { signal },
    );

    this.audio.addEventListener(
      "pause",
      () => {
        this.clearStallTimer();
        usePlayerStore.getState().setPlaying(false);
        if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
        this.stopLoop();
        this.anchorClock();
        const pausedTrack = usePlayerStore.getState().currentTrack;
        if (pausedTrack) savePosition(pausedTrack.id, this.audio.currentTime || 0);
        this.emit(this.smoothSec);
        this.syncPositionState();
        syncDesktopPlaybackState(false);
        this.scheduleDiscordSync(usePlayerStore.getState().isLoading ? 1400 : 250);
      },
      { signal },
    );

    this.audio.addEventListener(
      "ended",
      () => {
        clearSavedPosition();
        const state = usePlayerStore.getState();
        if (state.repeat === "one") {
          this.audio.currentTime = 0;
          this.anchorClock();
          this.scheduleDiscordSync(150);
          void this.audio.play();
          return;
        }
        this.lastEndedTrackId = state.currentTrack?.id ?? null;
        state.nextTrack();
      },
      { signal },
    );

    this.audio.addEventListener(
      "error",
      () => {
        if (!this.loadedId) return;
        if (usePlayerStore.getState().isPlaying && this.retryCount < 2) {
          this.recoverFromStall();
          return;
        }
        usePlayerStore.getState().setError("Unable to stream this track right now.");
      },
      { signal },
    );

    this.audio.addEventListener(
      "timeupdate",
      () => {
        if (!this.audio.paused && this.rafId === null && this.uiActive) {
          this.startLoop();
        } else if (this.audio.paused && this.uiActive) {
          this.emit(this.audio.currentTime || 0);
        }
        if (!this.audio.paused) {
          const now = performance.now();
          const cur = this.audio.currentTime || 0;
          if (Math.abs(cur - this.lastAdvancingSec) > 0.04) {
            this.lastAdvancingSec = cur;
            this.lastAdvanceAt = now;
            if (this.retryCount > 0) this.retryCount = 0;
            this.clearStallTimer();
            if (usePlayerStore.getState().isLoading) {
              usePlayerStore.getState().setLoading(false);
            }
          }
          if (now - this.lastSavedAt >= 2000) {
            this.lastSavedAt = now;
            const track = usePlayerStore.getState().currentTrack;
            if (track) savePosition(track.id, cur);
          }
        }
      },
      { signal },
    );

    const syncUiActivity = () => {
      const nextActive = !document.hidden && document.hasFocus();
      if (nextActive === this.uiActive) return;
      this.uiActive = nextActive;
      if (!nextActive) {
        this.stopLoop();
      } else {
        this.anchorClock();
        this.emit(this.smoothSec);
        if (!this.audio.paused) {
          this.startLoop();
        }
      }
    };
    window.addEventListener("blur", syncUiActivity, { signal });
    window.addEventListener("focus", syncUiActivity, { signal });
    document.addEventListener("visibilitychange", syncUiActivity, { signal });

    window.addEventListener(
      "pagehide",
      () => {
        const track = usePlayerStore.getState().currentTrack;
        if (track) savePosition(track.id, this.getCurrentTime());
        if (!isDesktopInProcess()) {
          this.clearDiscordTimer();
          syncDiscordPresence({ active: false });
        }
      },
      { signal },
    );

    this.unsubStore = usePlayerStore.subscribe((state, prev) => {
      if (state.volume !== prev.volume) {
        this.audio.volume = toPerceptualVolume(state.volume);
      }

      if (state.currentTrack?.id !== prev.currentTrack?.id) {
        if (state.currentTrack) {
          this.updateRadioSessionOnTrackChange(state, prev);
          if (state.isPlaying) {
            this.pendingSeekSec = 0;
            clearSavedPosition();
            this.loadAndPlay(state.currentTrack.sourceId, 0);
            this.updateMediaSession();
            const nextUp = state.queue[state.queueIndex + 1];
            if (nextUp) prepareTrack(nextUp.sourceId);
            this.fillRadioIfNeeded();
          } else {
            this.loadedId = null;
            this.pendingSeekSec = readSavedPosition(
              state.currentTrack.id,
              state.currentTrack.durationSec,
            );
            this.smoothSec = this.pendingSeekSec;
            this.updateMediaSession();
            prepareTrack(state.currentTrack.sourceId);
            this.emit(this.pendingSeekSec);
            this.scheduleDiscordSync(150);
          }
        } else {
          this.resetRadioSession(null);
          this.pendingSeekSec = 0;
          clearSavedPosition();
          this.audio.pause();
          this.audio.removeAttribute("src");
          this.audio.load();
          this.loadedId = null;
          this.smoothSec = 0;
          if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "none";
          this.emit(0);
          syncDesktopPlaybackState(false);
          this.scheduleDiscordSync(0);
        }
        return;
      }

      if (state.discordRpcEnabled !== prev.discordRpcEnabled) {
        if (!state.discordRpcEnabled) {
          this.clearDiscordTimer();
          syncDiscordPresence({ active: false });
        } else {
          this.scheduleDiscordSync(50);
        }
      }

      if (state.queue !== prev.queue && state.queueIndex >= 0) {
        const nextUp = state.queue[state.queueIndex + 1];
        if (nextUp) prepareTrack(nextUp.sourceId);
      }

      if (state.autoplay && (!prev.autoplay || (state.repeat === "off" && prev.repeat !== "off"))) {
        this.fillRadioIfNeeded();
      }

      if (state.audioQuality !== prev.audioQuality) {
        if (state.currentTrack && this.loadedId === state.currentTrack.sourceId) {
          const pos = this.getCurrentTime();
          if (state.isPlaying) {
            usePlayerStore.getState().setLoading(true);
            this.loadAndPlay(state.currentTrack.sourceId, pos);
          } else {
            this.loadedId = null;
            this.pendingSeekSec = pos;
            prepareTrack(state.currentTrack.sourceId, state.audioQuality);
          }
        }
        if (state.queueIndex >= 0) {
          const nextUp = state.queue[state.queueIndex + 1];
          if (nextUp) prepareTrack(nextUp.sourceId, state.audioQuality);
        }
      }

      if (state.isPlaying !== prev.isPlaying) {
        if (
          state.isPlaying &&
          state.currentTrack &&
          (!this.loadedId || this.loadedId !== state.currentTrack.sourceId || Boolean(this.audio.error))
        ) {
          usePlayerStore.getState().setLoading(true);
          this.loadAndPlay(state.currentTrack.sourceId, this.pendingSeekSec);
          this.updateMediaSession();
          const nextUp = state.queue[state.queueIndex + 1];
          if (nextUp) prepareTrack(nextUp.sourceId);
          this.fillRadioIfNeeded();
        } else if (this.loadedId) {
          if (state.isPlaying && this.audio.paused) {
            void this.audio.play().catch(() => {
              usePlayerStore.getState().setPlaying(false);
            });
          } else if (!state.isPlaying && !this.audio.paused) {
            this.audio.pause();
          } else if (!state.isPlaying) {
            this.scheduleDiscordSync(150);
          }
        } else if (!state.isPlaying) {
          this.scheduleDiscordSync(150);
        }
      }
    });

    this.bindMediaSession();

    const initial = usePlayerStore.getState();
    if (initial.currentTrack) {
      this.sessionRootTrack = initial.currentTrack;
      const savedPos = readSavedPosition(
        initial.currentTrack.id,
        initial.currentTrack.durationSec,
      );
      if (initial.isPlaying) {
        this.updateMediaSession();
        this.loadAndPlay(initial.currentTrack.sourceId, savedPos);
        const nextUp = initial.queue[initial.queueIndex + 1];
        if (nextUp) prepareTrack(nextUp.sourceId);
        this.fillRadioIfNeeded();
      } else {
        this.pendingSeekSec = savedPos;
        this.smoothSec = savedPos;
        this.updateMediaSession();
        prepareTrack(initial.currentTrack.sourceId);
      }
    }
    syncDesktopPlaybackState(false);
    if (initial.discordRpcEnabled) {
      this.scheduleDiscordSync(200);
    }
  }

  private clearStallTimer(): void {
    if (this.stallTimer !== null) {
      window.clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  private clearDiscordTimer(): void {
    if (this.discordTimer !== null) {
      window.clearTimeout(this.discordTimer);
      this.discordTimer = null;
    }
  }

  private scheduleDiscordSync(delayMs = 200): void {
    this.clearDiscordTimer();
    this.discordTimer = window.setTimeout(() => {
      this.discordTimer = null;
      const state = usePlayerStore.getState();
      if (!state.discordRpcEnabled) {
        syncDiscordPresence({ active: false });
        return;
      }
      const track = state.currentTrack;
      if (!track) {
        syncDiscordPresence({ active: true, paused: true });
        return;
      }
      const posSec = Math.max(0, this.getCurrentTime());
      const rawDur = Number.isFinite(this.audio.duration) && this.audio.duration > 0
        ? this.audio.duration
        : track.durationSec;
      const isPaused = !state.isPlaying || (this.audio.paused && !state.isLoading);
      if (isPaused) {
        const positionSec = Math.floor(posSec);
        const durationSec = rawDur > 0 ? Math.max(positionSec, Math.round(rawDur)) : undefined;
        syncDiscordPresence({
          active: true,
          paused: true,
          title: track.title,
          artist: track.artist,
          ...(track.album ? { album: track.album } : {}),
          ...(track.thumbnailUrl ? { thumbnailUrl: upgradeThumbnailUrl(track.thumbnailUrl) } : {}),
          sourceId: track.sourceId,
          positionSec,
          ...(durationSec ? { durationSec } : {}),
        });
        return;
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const startTimestamp = Math.max(0, nowSec - Math.floor(posSec));
      const endTimestamp =
        rawDur > 1 ? startTimestamp + Math.max(1, Math.round(rawDur)) : undefined;
      syncDiscordPresence({
        active: true,
        paused: false,
        title: track.title,
        artist: track.artist,
        ...(track.album ? { album: track.album } : {}),
        ...(track.thumbnailUrl ? { thumbnailUrl: upgradeThumbnailUrl(track.thumbnailUrl) } : {}),
        sourceId: track.sourceId,
        startTimestamp,
        ...(endTimestamp ? { endTimestamp } : {}),
      });
    }, delayMs);
  }

  private armStallRecovery(): void {
    if (this.stallTimer !== null) return;
    const snapshotSec = this.audio.currentTime || 0;
    this.stallTimer = window.setTimeout(() => {
      this.stallTimer = null;
      if (!this.loadedId || this.audio.paused || !usePlayerStore.getState().isPlaying) return;
      if (Math.abs((this.audio.currentTime || 0) - snapshotSec) < 0.05) {
        this.recoverFromStall();
      }
    }, 4000);
  }

  private recoverFromStall(): void {
    this.clearStallTimer();
    const state = usePlayerStore.getState();
    const track = state.currentTrack;
    if (!track || !this.loadedId || this.loadedId !== track.sourceId) return;
    if (this.retryCount >= 2) {
      state.setError("Unable to stream this track right now.");
      return;
    }
    this.retryCount += 1;
    const resumeSec = Math.max(0, this.getCurrentTime());
    state.setLoading(true);
    this.loadAndPlay(track.sourceId, resumeSec, this.retryCount);
  }

  markRadioMixTracks(rootTrack: Track, radioTracks: readonly Track[]): void {
    this.sessionRootTrack = rootTrack;
    for (const t of radioTracks) {
      if (t.id !== rootTrack.id) {
        this.radioAppendedIds.add(t.id);
      }
    }
  }

  private resetRadioSession(rootTrack: Track | null): void {
    this.radioFetchEpoch += 1;
    this.radioSeedId = null;
    this.sessionRootTrack = rootTrack;
    this.sessionCompletedTracks = [];
    this.sessionSkippedTrackIds.clear();
    this.sessionSkippedArtists.clear();
    this.radioAppendedIds.clear();
    this.lastEndedTrackId = null;
  }

  private updateRadioSessionOnTrackChange(
    state: ReturnType<typeof usePlayerStore.getState>,
    prev: ReturnType<typeof usePlayerStore.getState>,
  ): void {
    const nextTrack = state.currentTrack;
    if (!nextTrack) return;

    const isFreshContext =
      !this.sessionRootTrack ||
      (state.queue !== prev.queue && !this.radioAppendedIds.has(nextTrack.id));
    if (isFreshContext) {
      this.resetRadioSession(nextTrack);
      return;
    }

    const prevTrack = prev.currentTrack;
    if (!prevTrack) return;

    const prevPos = this.loadedId === prevTrack.sourceId ? (this.audio.currentTime || 0) : 0;
    const prevDur =
      Number.isFinite(this.audio.duration) && this.audio.duration > 0
        ? this.audio.duration
        : prevTrack.durationSec;
    const endedNaturally = this.lastEndedTrackId === prevTrack.id;
    this.lastEndedTrackId = null;

    if (endedNaturally || prevPos >= 45 || (prevDur > 30 && prevPos / prevDur >= 0.5)) {
      this.sessionCompletedTracks = [
        prevTrack,
        ...this.sessionCompletedTracks.filter((t) => t.sourceId !== prevTrack.sourceId),
      ].slice(0, 4);
      return;
    }

    const isQuickRadioSkip =
      !endedNaturally &&
      prevPos < 25 &&
      (prevDur <= 0 || prevPos / prevDur < 0.35) &&
      this.radioAppendedIds.has(prevTrack.id);

    if (isQuickRadioSkip) {
      this.sessionSkippedTrackIds.add(prevTrack.sourceId);
      const artistKey = primaryArtistKey(prevTrack.artist);
      if (artistKey) {
        this.sessionSkippedArtists.add(artistKey);
        const upcomingToPrune = state.queue
          .slice(state.queueIndex + 1)
          .filter(
            (t) =>
              this.radioAppendedIds.has(t.id) && primaryArtistKey(t.artist) === artistKey,
          )
          .map((t) => t.id);
        if (upcomingToPrune.length > 0) {
          usePlayerStore.getState().pruneUpcomingTracks(upcomingToPrune);
          this.radioSeedId = null;
        }
      }
    }
  }

  private fillRadioIfNeeded(): void {
    const state = usePlayerStore.getState();
    const track = state.currentTrack;
    if (!track || !state.autoplay || state.repeat !== "off") return;
    if (state.queue.length - 1 - state.queueIndex > 3) return;
    if (this.radioSeedId === track.id) return;

    const root = this.sessionRootTrack ?? track;
    // Anchor refills on the session root + completed tracks so radio never drifts away from the seed vibe
    const completedAnchors = this.sessionCompletedTracks.filter(
      (t) => t.sourceId !== root.sourceId,
    );
    const anchorTracks = [root, ...completedAnchors];
    const anchorIds = completedAnchors.map((t) => t.sourceId).slice(0, 2);
    const anchorArtists = Array.from(
      new Set(anchorTracks.map((t) => t.artist).filter(Boolean)),
    ).slice(0, 5);
    const excludeIds = Array.from(
      new Set([
        ...state.queue.map((t) => t.sourceId),
        ...this.sessionSkippedTrackIds,
      ]),
    ).slice(-100);
    const excludeTitleKeys = Array.from(
      new Set(state.queue.map((t) => trackDedupKey(t.title, t.artist)).filter(Boolean)),
    ).slice(-100);
    const skippedArtists = Array.from(this.sessionSkippedArtists);
    const tasteProfile = buildRadioTasteProfile({
      likedTracks: state.likedTracks,
      playlists: state.playlists,
      recentlyPlayed: state.recentlyPlayed,
      trackPlayCounts: state.trackPlayCounts,
      artistPlayCounts: state.artistPlayCounts,
    });

    this.radioSeedId = track.id;
    const epoch = this.radioFetchEpoch;
    void getTrackRadio(root.sourceId, {
      seedTrack: {
        title: root.title,
        artist: root.artist,
        durationSec: root.durationSec,
      },
      anchorIds,
      anchorArtists,
      excludeIds,
      excludeTitleKeys,
      skippedArtists,
      tasteProfile,
      limit: 10,
    }).then((tracks) => {
      if (epoch !== this.radioFetchEpoch || tracks.length === 0) return;
      for (const t of tracks) {
        this.radioAppendedIds.add(t.id);
      }
      usePlayerStore.getState().appendRadioTracks(track.id, tracks);
    });
  }

  private applyPendingSeek(): void {
    if (this.pendingSeekSec <= 0) return;
    const target = Number.isFinite(this.audio.duration)
      ? Math.max(0, Math.min(this.pendingSeekSec, Math.max(0, this.audio.duration - 0.5)))
      : this.pendingSeekSec;
    this.audio.currentTime = target;
    this.pendingSeekSec = 0;
    this.anchorClock();
  }

  private anchorClock(): void {
    this.smoothSec = this.audio.currentTime || 0;
    this.lastTickTime = performance.now();
  }

  private loadAndPlay(sourceId: string, startSec = 0, refreshAttempt = 0): void {
    this.clearStallTimer();
    if (refreshAttempt === 0) {
      this.retryCount = 0;
    }
    this.audio.pause();
    // Flush previous demuxer/decoder pipeline immediately instead of waiting for GC across track skips
    if (this.audio.currentSrc || this.audio.getAttribute("src")) {
      this.loadedId = null;
      this.audio.removeAttribute("src");
      this.audio.load();
    }
    this.loadedId = sourceId;
    this.pendingSeekSec = startSec;
    this.lastAdvancingSec = startSec;
    this.lastAdvanceAt = performance.now();
    this.audio.src = getStreamUrl(
      sourceId,
      usePlayerStore.getState().audioQuality,
      refreshAttempt,
    );
    this.smoothSec = startSec;
    this.lastTickTime = performance.now();
    this.emit(startSec);
    this.armStallRecovery();
    void this.audio.play().catch(() => {
      this.clearStallTimer();
      usePlayerStore.getState().setPlaying(false);
      usePlayerStore.getState().setLoading(false);
      this.scheduleDiscordSync(150);
    });
  }

  private bindMediaSession(): void {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.setActionHandler("play", () => {
      usePlayerStore.getState().setPlaying(true);
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      usePlayerStore.getState().setPlaying(false);
    });
    navigator.mediaSession.setActionHandler("nexttrack", () => {
      usePlayerStore.getState().nextTrack();
    });
    navigator.mediaSession.setActionHandler("previoustrack", () => {
      this.restartOrPrev();
    });
    navigator.mediaSession.setActionHandler("seekto", (details) => {
      if (typeof details.seekTime === "number") {
        this.seek(details.seekTime);
      }
    });
    navigator.mediaSession.setActionHandler("seekbackward", (details) => {
      this.seek(this.getCurrentTime() - (details.seekOffset ?? 10));
    });
    navigator.mediaSession.setActionHandler("seekforward", (details) => {
      this.seek(this.getCurrentTime() + (details.seekOffset ?? 10));
    });
  }

  private syncPositionState(): void {
    if (!("mediaSession" in navigator) || !this.loadedId) return;
    const duration = this.audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: this.audio.playbackRate || 1,
        position: Math.min(this.getCurrentTime(), duration),
      });
    } catch {
      // Ignore browsers that reject position updates before buffered metadata settles
    }
  }

  private updateMediaSession(): void {
    const track = usePlayerStore.getState().currentTrack;
    if (!track || !("mediaSession" in navigator)) return;
    const art = track.thumbnailUrl ? upgradeThumbnailUrl(track.thumbnailUrl) : "";
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album ?? "",
      artwork: art ? [{ src: art }] : [],
    });
  }

  private startLoop(): void {
    if (this.rafId !== null || !this.uiActive) return;
    this.anchorClock();
    const tick = (now: number) => {
      if (!this.audio.paused) {
        const dt = Math.min(0.05, Math.max(0, (now - this.lastTickTime) / 1000));
        this.lastTickTime = now;
        const audioSec = this.audio.currentTime || 0;
        if (Math.abs(audioSec - this.lastAdvancingSec) > 0.03) {
          this.lastAdvancingSec = audioSec;
          this.lastAdvanceAt = now;
        } else if (
          !this.audio.ended &&
          usePlayerStore.getState().isPlaying &&
          this.lastAdvanceAt > 0 &&
          now - this.lastAdvanceAt > 4200 &&
          this.stallTimer === null
        ) {
          this.recoverFromStall();
        }
        const predicted = this.smoothSec + dt * (this.audio.playbackRate || 1);
        // Smooth sub-frame clock eliminates HTML5 audio.currentTime 20-50ms stair-stepping
        this.smoothSec =
          Math.abs(audioSec - predicted) > 0.08
            ? audioSec
            : predicted + (audioSec - predicted) * 0.12;
        this.emit(this.smoothSec);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private emit(overrideCurrent?: number): void {
    const duration = Number.isFinite(this.audio.duration)
      ? this.audio.duration
      : (usePlayerStore.getState().currentTrack?.durationSec ?? 0);
    const current = overrideCurrent ?? (this.audio.currentTime || 0);
    for (const listener of this.listeners) {
      listener(current, duration);
    }
  }

  getCurrentTime(): number {
    if (!this.loadedId) return this.pendingSeekSec;
    return this.audio.paused ? (this.audio.currentTime || 0) : this.smoothSec;
  }

  getDuration(): number {
    return Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 0;
  }

  seek(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    if (!this.loadedId) {
      const state = usePlayerStore.getState();
      const track = state.currentTrack;
      if (!track) return;
      const maxDuration = track.durationSec > 0 ? track.durationSec : seconds;
      const clamped = Math.min(maxDuration, Math.max(0, seconds));
      savePosition(track.id, clamped);
      if (state.isPlaying) {
        state.setLoading(true);
        this.loadAndPlay(track.sourceId, clamped);
        return;
      }
      this.pendingSeekSec = clamped;
      this.smoothSec = clamped;
      this.emit(clamped);
      this.scheduleDiscordSync(250);
      return;
    }
    const maxDuration = Number.isFinite(this.audio.duration) ? this.audio.duration : seconds;
    const clamped = Math.min(maxDuration, Math.max(0, seconds));
    this.audio.currentTime = clamped;
    this.smoothSec = clamped;
    this.lastTickTime = performance.now();
    const track = usePlayerStore.getState().currentTrack;
    if (track) savePosition(track.id, clamped);
    this.emit(clamped);
    this.syncPositionState();
    this.scheduleDiscordSync(250);
  }

  restartOrPrev(): void {
    if (this.getCurrentTime() > 3) {
      this.seek(0);
      return;
    }
    usePlayerStore.getState().prevTrack();
  }

  subscribeTime(listener: TimeListener): () => void {
    this.listeners.add(listener);
    this.emit(this.getCurrentTime());
    return () => {
      this.listeners.delete(listener);
    };
  }

  // Tear down media element on Vite HMR while keeping shared UI listeners attached
  destroy(): void {
    const track = usePlayerStore.getState().currentTrack;
    if (track && this.loadedId === track.sourceId) {
      savePosition(track.id, this.getCurrentTime());
    }
    this.clearStallTimer();
    this.clearDiscordTimer();
    this.stopLoop();
    this.unsubStore();
    this.ac.abort();
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    this.loadedId = null;
  }
}

globalAudio.__muzeAudioEngine__?.destroy();

export const audioEngine = new AudioEngine();
globalAudio.__muzeAudioEngine__ = audioEngine;
globalAudio.__MUZE_DESKTOP_ACTION__ = (action: DesktopAction) => {
  if (action === "toggle") {
    usePlayerStore.getState().togglePlay();
  } else if (action === "next") {
    usePlayerStore.getState().nextTrack();
  } else if (action === "prev") {
    audioEngine.restartOrPrev();
  }
};

const hot = (import.meta as ImportMeta & { hot?: { dispose: (cb: () => void) => void } }).hot;
if (hot) {
  hot.dispose(() => {
    audioEngine.destroy();
  });
}
