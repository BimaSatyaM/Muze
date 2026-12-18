import { upgradeThumbnailUrl, type Track } from "@muze/core";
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
        src={upgradeThumbnailUrl(coverUrl)}
        alt=""
        loading="lazy"
        decoding="async"
        onError={handleCoverError}
        className={`muze-cover-edge ${sizeClass} shrink-0 object-cover ${radiusClass}`}
      />
    );
  }

  const validCovers = tracks.map((t) => t.thumbnailUrl).filter(Boolean);
  const uniqueCovers = Array.from(new Set(validCovers));
  const gridCovers =
    uniqueCovers.length >= 4
      ? uniqueCovers.slice(0, 4)
      : validCovers.length >= 4
        ? validCovers.slice(0, 4)
        : [];

  if (gridCovers.length === 4) {
    return (
      <div className={`muze-cover-edge grid ${sizeClass} shrink-0 grid-cols-2 grid-rows-2 overflow-hidden ${radiusClass}`}>
        {gridCovers.map((url, idx) => (
          <img
            key={`${url}-${idx}`}
            src={url}
            alt=""
            loading="lazy"
            decoding="async"
            onError={handleCoverError}
            className="h-full w-full object-cover"
          />
        ))}
      </div>
    );
  }

  if (validCovers.length > 0) {
    return (
      <img
        src={validCovers[0]}
        alt=""
        loading="lazy"
        decoding="async"
        onError={handleCoverError}
        className={`muze-cover-edge ${sizeClass} shrink-0 object-cover ${radiusClass}`}
      />
    );
  }

  return <div className={`muze-cover-edge ${sizeClass} shrink-0 bg-[var(--bg-panel)] ${radiusClass}`} aria-hidden="true" />;
}
