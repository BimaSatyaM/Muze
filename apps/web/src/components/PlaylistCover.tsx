import type { Track } from "@muze/core";
import { handleCoverError } from "../lib/cover.ts";

interface PlaylistCoverProps {
  tracks: Track[];
  coverUrl?: string;
  sizeClass: string;
  radiusClass?: string;
}

export function PlaylistCover({ tracks, coverUrl, sizeClass, radiusClass = "rounded-md" }: PlaylistCoverProps) {
  if (coverUrl) {
    return (
      <img
        src={coverUrl}
        alt=""
        loading="lazy"
        onError={handleCoverError}
        className={`muze-cover-edge ${sizeClass} shrink-0 object-cover ${radiusClass}`}
      />
    );
  }

  const uniqueCovers = Array.from(new Set(tracks.map((t) => t.thumbnailUrl))).slice(0, 4);

  if (uniqueCovers.length >= 4) {
    return (
      <div className={`muze-cover-edge grid ${sizeClass} shrink-0 grid-cols-2 grid-rows-2 overflow-hidden ${radiusClass}`}>
        {uniqueCovers.map((url, idx) => (
          <img
            key={`${url}-${idx}`}
            src={url}
            alt=""
            loading="lazy"
            onError={handleCoverError}
            className="h-full w-full object-cover"
          />
        ))}
      </div>
    );
  }

  if (uniqueCovers.length > 0) {
    return (
      <img
        src={uniqueCovers[0]}
        alt=""
        loading="lazy"
        onError={handleCoverError}
        className={`muze-cover-edge ${sizeClass} shrink-0 object-cover ${radiusClass}`}
      />
    );
  }

  return <div className={`muze-cover-edge ${sizeClass} shrink-0 bg-[var(--bg-panel)] ${radiusClass}`} aria-hidden="true" />;
}
