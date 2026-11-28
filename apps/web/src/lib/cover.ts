import type { SyntheticEvent } from "react";

const GOOGLE_SIZES = [226, 120];

// Step down cover size if an upgraded CDN variant fails so broken-image glyphs never appear
export function handleCoverError(e: SyntheticEvent<HTMLImageElement>): void {
  const img = e.currentTarget;
  const src = img.currentSrc || img.src;
  const step = Number(img.dataset.fallbackStep ?? "0");

  if (src.includes("googleusercontent.com") || src.includes("ggpht.com")) {
    if (step < GOOGLE_SIZES.length) {
      const nextSize = GOOGLE_SIZES[step];
      const nextSrc = src
        .replace(/=w\d+-h\d+/, `=w${nextSize}-h${nextSize}`)
        .replace(/=s\d+/, `=s${nextSize}`);
      img.dataset.fallbackStep = String(step + 1);
      if (nextSrc !== src) {
        img.src = nextSrc;
        return;
      }
    }
  } else if (src.includes("i.ytimg.com/vi/") && step === 0) {
    const nextSrc = src.replace(/\/hqdefault\.jpg(?:\?.*)?$/, "/mqdefault.jpg");
    img.dataset.fallbackStep = "1";
    if (nextSrc !== src) {
      img.src = nextSrc;
      return;
    }
  }

  img.onerror = null;
  img.style.visibility = "hidden";
}
