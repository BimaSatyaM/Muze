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

  constructor() {
    this.audio.preload = "auto";
    this.audio.volume = usePlayerStore.getState().volume;
    const { signal } = this.ac;

    this.audio.addEventListener(
      "loadedmetadata",
      () => {
        this.anchorClock();
        this.emit(this.smoothSec);
        this.syncPositionState();
      },
      { signal },
    );

    this.audio.addEventListener(
      "canplay",
      () => {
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
        this.emit(this.smoothSec);
        this.syncPositionState();
      },
      { signal },
    );

    this.audio.addEventListener(
      "ended",
      () => {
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
      },
      { signal },
    );

    this.unsubStore = usePlayerStore.subscribe((state, prev) => {
      if (state.volume !== prev.volume) {
        this.audio.volume = state.volume;
      }

      if (state.currentTrack?.id !== prev.currentTrack?.id) {
        if (state.currentTrack) {
          this.loadAndPlay(state.currentTrack.sourceId);
          this.updateMediaSession();
          const nextUp = state.queue[state.queueIndex + 1];
          if (nextUp) prepareTrack(nextUp.sourceId);
          this.fillRadioIfNeeded();
        } else {
          this.radioSeedId = null;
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

      if (state.isPlaying !== prev.isPlaying && this.loadedId) {
        if (state.isPlaying && this.audio.paused) {
          void this.audio.play().catch(() => {
            usePlayerStore.getState().setPlaying(false);
          });
        } else if (!state.isPlaying && !this.audio.paused) {
          this.audio.pause();
        }
      }
    });

    this.bindMediaSession();
  }

  private fillRadioIfNeeded(): void {
    const state = usePlayerStore.getState();
    const track = state.currentTrack;
    if (!track || !state.autoplay || state.repeat !== "off") return;
    if (state.queueIndex < state.queue.length - 1) return;
    if (this.radioSeedId === track.id) return;

    this.radioSeedId = track.id;
    void getTrackRadio(track.sourceId).then((tracks) => {
      if (tracks.length > 0) {
        usePlayerStore.getState().appendRadioTracks(track.id, tracks);
      }
    });
  }

  private anchorClock(): void {
    this.smoothSec = this.audio.currentTime || 0;
    this.lastTickTime = performance.now();
  }

  private loadAndPlay(sourceId: string): void {
    this.audio.pause();
    this.loadedId = sourceId;
    this.audio.src = getStreamUrl(sourceId);
    this.smoothSec = 0;
    this.lastTickTime = performance.now();
    this.emit(0);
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
    return this.audio.paused ? (this.audio.currentTime || 0) : this.smoothSec;
  }

  seek(seconds: number): void {
    if (!this.loadedId || !Number.isFinite(seconds)) return;
    const maxDuration = Number.isFinite(this.audio.duration) ? this.audio.duration : seconds;
    const clamped = Math.min(maxDuration, Math.max(0, seconds));
    this.audio.currentTime = clamped;
    this.smoothSec = clamped;
    this.lastTickTime = performance.now();
    this.emit(clamped);
    this.syncPositionState();
  }

  restartOrPrev(): void {
    if (this.loadedId && this.getCurrentTime() > 3) {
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
