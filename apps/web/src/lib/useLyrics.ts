import { useQuery } from "@tanstack/react-query";
import type { LyricsProvider, Track } from "@muze/core";
import { getLyrics } from "./api.ts";
import { audioEngine } from "./audio.ts";
import { getCachedLyrics, setCachedLyrics } from "./lyricsCache.ts";
import { usePlayerStore } from "../store/player.ts";

export const PROVIDER_LABELS: Record<LyricsProvider, string> = {
  spicylyrics: "Spicy Lyrics",
  betterlyrics: "BetterLyrics",
  lrclib: "LRCLIB",
  ytmusic: "YouTube Music",
};

export function useTrackLyrics(track: Track | null) {
  const spicyLyricsKey = usePlayerStore((s) => s.spicyLyricsKey);
  const preferSpicy = Boolean(spicyLyricsKey.trim());

  return useQuery({
    queryKey: ["lyrics", track?.id, spicyLyricsKey],
    queryFn: async () => {
      if (!track) return null;
      const cached = await getCachedLyrics(track.id, preferSpicy);
      if (cached) return cached;

      const liveDuration = track.durationSec > 0 ? track.durationSec : Math.round(audioEngine.getDuration());
      const fetched = await getLyrics(track, spicyLyricsKey, liveDuration);
      if (fetched) {
        void setCachedLyrics(track.id, fetched);
      }
      return fetched;
    },
    enabled: Boolean(track),
    staleTime: 1000 * 60 * 30,
  });
}
