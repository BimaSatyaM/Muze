import { upgradeThumbnailUrl } from "@muze/core";
import { getStreamUrl, getTrackRadio, prepareTrack } from "./api.ts";
import { usePlayerStore } from "../store/player.ts";

type TimeListener = (currentTime: number, duration: number) => void;

const globalAudio = globalThis as typeof globalThis & {
  __muzeAudioEngine__?: AudioEngine;
  __muzeAudioListeners__?: Set<TimeListener>;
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
  private pendingSeekSec = 0;
  private lastSavedAt = 0;

  constructor() {
    this.audio.preload = "auto";
    this.audio.volume = usePlayerStore.getState().volume;
    const { signal } = this.ac;

    this.audio.addEventListener(
      "loadedmetadata",
      () => {
        this.applyPendingSeek();
        this.anchorClock();
        this.emit(this.smoothSec);
        this.syncPositionState();
      },
      { signal },
    );

    this.audio.addEventListener(
      "canplay",
      () => {
        this.applyPendingSeek();
        usePlayerStore.getState().setLoading(false);
      },
      { signal },
    );

    this.audio.addEventListener(
      "playing",
      () => {
        usePlayerStore.getState().setPlaying(true);
        usePlayerStore.getState().setLoading(false);
        if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
        this.anchorClock();
        this.syncPositionState();
        this.startLoop();
      },
      { signal },
    );

    this.audio.addEventListener(
      "pause",
      () => {
        usePlayerStore.getState().setPlaying(false);
        if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
        this.stopLoop();
        this.anchorClock();
        const pausedTrack = usePlayerStore.getState().currentTrack;
        if (pausedTrack) savePosition(pausedTrack.id, this.audio.currentTime || 0);
        this.emit(this.smoothSec);
        this.syncPositionState();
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
          void this.audio.play();
          return;
        }
        state.nextTrack();
      },
      { signal },
    );

    this.audio.addEventListener(
      "error",
      () => {
        if (!this.loadedId) return;
        usePlayerStore.getState().setError("Unable to stream this track right now.");
      },
      { signal },
    );

    this.audio.addEventListener(
      "timeupdate",
      () => {
        if (!this.audio.paused && this.rafId === null) {
          this.startLoop();
        } else if (this.audio.paused) {
          this.emit(this.audio.currentTime || 0);
        }
        if (!this.audio.paused) {
          const now = performance.now();
          if (now - this.lastSavedAt >= 2000) {
            this.lastSavedAt = now;
            const track = usePlayerStore.getState().currentTrack;
            if (track) savePosition(track.id, this.audio.currentTime || 0);
          }
        }
      },
      { signal },
    );

    window.addEventListener(
      "pagehide",
      () => {
        const track = usePlayerStore.getState().currentTrack;
        if (track) savePosition(track.id, this.getCurrentTime());
      },
      { signal },
    );

    this.unsubStore = usePlayerStore.subscribe((state, prev) => {
      if (state.volume !== prev.volume) {
        this.audio.volume = state.volume;
      }

      if (state.currentTrack?.id !== prev.currentTrack?.id) {
        if (state.currentTrack) {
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
          }
        } else {
          this.radioSeedId = null;
          this.pendingSeekSec = 0;
          clearSavedPosition();
          this.audio.pause();
          this.audio.removeAttribute("src");
          this.audio.load();
          this.loadedId = null;
          this.smoothSec = 0;
          if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "none";
          this.emit(0);
        }
        return;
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
          }
        }
      }
    });

    this.bindMediaSession();

    const initial = usePlayerStore.getState();
    if (initial.currentTrack && !initial.isPlaying) {
      this.pendingSeekSec = readSavedPosition(
        initial.currentTrack.id,
        initial.currentTrack.durationSec,
      );
      this.smoothSec = this.pendingSeekSec;
      this.updateMediaSession();
      prepareTrack(initial.currentTrack.sourceId);
    }
  }

  private fillRadioIfNeeded(): void {
    const state = usePlayerStore.getState();
    const track = state.currentTrack;
    if (!track || !state.autoplay || state.repeat !== "off") return;
    if (state.queue.length - 1 - state.queueIndex > 1) return;
    if (this.radioSeedId === track.id) return;

    this.radioSeedId = track.id;
    void getTrackRadio(track.sourceId).then((tracks) => {
      if (tracks.length > 0) {
        usePlayerStore.getState().appendRadioTracks(track.id, tracks);
      }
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

  private loadAndPlay(sourceId: string, startSec = 0): void {
    this.audio.pause();
    this.loadedId = sourceId;
    this.pendingSeekSec = startSec;
    this.audio.src = getStreamUrl(sourceId, usePlayerStore.getState().audioQuality);
    this.smoothSec = startSec;
    this.lastTickTime = performance.now();
    this.emit(startSec);
    void this.audio.play().catch(() => {
      usePlayerStore.getState().setPlaying(false);
      usePlayerStore.getState().setLoading(false);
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
    if (this.rafId !== null) return;
    this.anchorClock();
    const tick = (now: number) => {
      if (!this.audio.paused) {
        const dt = Math.min(0.05, Math.max(0, (now - this.lastTickTime) / 1000));
        this.lastTickTime = now;
        const audioSec = this.audio.currentTime || 0;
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

  seek(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    if (!this.loadedId) {
      const track = usePlayerStore.getState().currentTrack;
      if (!track) return;
      const maxDuration = track.durationSec > 0 ? track.durationSec : seconds;
      const clamped = Math.min(maxDuration, Math.max(0, seconds));
      this.pendingSeekSec = clamped;
      this.smoothSec = clamped;
      savePosition(track.id, clamped);
      this.emit(clamped);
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

const hot = (import.meta as ImportMeta & { hot?: { dispose: (cb: () => void) => void } }).hot;
if (hot) {
  hot.dispose(() => {
    audioEngine.destroy();
  });
}
