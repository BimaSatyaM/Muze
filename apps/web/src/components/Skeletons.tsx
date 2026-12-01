const TITLE_WIDTHS = ["58%", "72%", "48%", "66%", "54%", "78%", "62%", "50%"];
const SUBTITLE_WIDTHS = ["36%", "46%", "32%", "42%", "38%", "50%", "34%", "44%"];
const ALBUM_WIDTHS = ["44%", "60%", "38%", "52%", "48%", "64%", "40%", "56%"];
const LYRICS_WIDTHS = ["74%", "56%", "84%", "64%", "48%", "78%", "60%"];

function pickWidth(list: string[], idx: number): string {
  return list[idx % list.length] ?? "60%";
}

export function TrackRowSkeletonList({ count = 8 }: { count?: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col gap-0.5">
      {Array.from({ length: count }, (_, idx) => (
        <div
          key={idx}
          className="grid grid-cols-[28px_44px_1fr_48px] items-center gap-3.5 rounded-lg px-3 py-2 md:grid-cols-[28px_44px_1.4fr_1fr_48px]"
        >
          <div className="mx-auto h-3 w-4 rounded muze-skeleton" />
          <div className="h-11 w-11 rounded muze-skeleton" />
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="h-3.5 rounded muze-skeleton" style={{ width: pickWidth(TITLE_WIDTHS, idx) }} />
            <div className="h-3 rounded muze-skeleton" style={{ width: pickWidth(SUBTITLE_WIDTHS, idx) }} />
          </div>
          <div
            className="hidden h-3 rounded muze-skeleton md:block"
            style={{ width: pickWidth(ALBUM_WIDTHS, idx) }}
          />
          <div className="h-3 w-9 justify-self-end rounded muze-skeleton" />
        </div>
      ))}
    </div>
  );
}

export function CompactTrackGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div aria-hidden="true" className="grid grid-cols-1 gap-x-6 gap-y-1 xl:grid-cols-2">
      {Array.from({ length: count }, (_, idx) => (
        <div key={idx} className="flex items-center gap-3 rounded-lg px-2.5 py-2">
          <div className="h-12 w-12 shrink-0 rounded-md muze-skeleton" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="h-3.5 rounded muze-skeleton" style={{ width: pickWidth(TITLE_WIDTHS, idx) }} />
            <div className="h-3 rounded muze-skeleton" style={{ width: pickWidth(SUBTITLE_WIDTHS, idx) }} />
          </div>
          <div className="h-3 w-9 shrink-0 rounded muze-skeleton" />
        </div>
      ))}
    </div>
  );
}

export function CardShelfSkeleton({ count = 6, title }: { count?: number; title?: string }) {
  return (
    <section aria-hidden="true" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        {title ? (
          <h2 className="text-[22px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">{title}</h2>
        ) : (
          <div className="h-6 w-48 rounded-md muze-skeleton" />
        )}
        <div className="h-3.5 w-64 max-w-full rounded muze-skeleton" />
      </div>
      <div className="flex gap-5 overflow-hidden pb-1">
        {Array.from({ length: count }, (_, idx) => (
          <div key={idx} className="w-[152px] shrink-0 sm:w-[168px]">
            <div className="aspect-square w-full rounded-xl muze-skeleton" />
            <div className="mt-2.5 h-3.5 w-4/5 rounded muze-skeleton" />
            <div className="mt-1.5 h-3 w-3/5 rounded muze-skeleton" />
          </div>
        ))}
      </div>
    </section>
  );
}

interface DetailPageSkeletonProps {
  shape?: "square" | "circle";
  showAlbums?: boolean;
  label?: string;
}

export function DetailPageSkeleton({
  shape = "square",
  showAlbums = false,
  label = "Loading content",
}: DetailPageSkeletonProps) {
  const avatarClass =
    shape === "circle" ? "h-36 w-36 shrink-0 rounded-full muze-skeleton" : "h-40 w-40 shrink-0 rounded-xl muze-skeleton";

  return (
    <div
      role="status"
      className="muze-right-pad flex flex-col gap-8 px-6 pt-9 pb-36 md:px-10 md:pl-[268px]"
    >
      <span className="sr-only">{label}</span>
      <header aria-hidden="true" className="flex flex-col gap-6 sm:flex-row sm:items-end">
        <div className={avatarClass} />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-2.5">
          <div className="h-3 w-14 rounded muze-skeleton" />
          <div className="h-8 w-64 max-w-full rounded-lg muze-skeleton" />
          <div className="h-4 w-44 max-w-full rounded muze-skeleton" />
          <div className="flex items-center gap-4 pt-2">
            <div className="h-9 w-28 rounded-full muze-skeleton" />
            <div className="h-4 w-16 rounded muze-skeleton" />
          </div>
        </div>
      </header>

      <TrackRowSkeletonList count={8} />

      {showAlbums && (
        <section aria-hidden="true" className="flex flex-col gap-4">
          <div className="h-5 w-36 rounded-md muze-skeleton" />
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {Array.from({ length: 6 }, (_, idx) => (
              <div key={idx}>
                <div className="aspect-square w-full rounded-md muze-skeleton" />
                <div className="mt-2.5 h-3.5 w-4/5 rounded muze-skeleton" />
                <div className="mt-1.5 h-3 w-2/5 rounded muze-skeleton" />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function SearchResultsSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-8">
      <span className="sr-only">Searching...</span>
      <section aria-hidden="true" className="grid grid-cols-1 gap-8 lg:grid-cols-[310px_1fr]">
        <div className="flex flex-col gap-3">
          <div className="h-4 w-20 rounded muze-skeleton" />
          <div className="flex flex-col gap-4 rounded-xl bg-[var(--bg-panel)] p-5">
            <div className="h-[88px] w-[88px] rounded-lg muze-skeleton" />
            <div className="flex flex-col gap-2">
              <div className="h-5 w-40 max-w-full rounded muze-skeleton" />
              <div className="h-3.5 w-28 max-w-full rounded muze-skeleton" />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="h-4 w-16 rounded muze-skeleton" />
          <TrackRowSkeletonList count={6} />
        </div>
      </section>

      <section aria-hidden="true" className="flex flex-col gap-4">
        <div className="h-5 w-20 rounded muze-skeleton" />
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, idx) => (
            <div key={idx}>
              <div className="aspect-square w-full rounded-full muze-skeleton" />
              <div className="mt-2.5 h-3.5 w-3/4 rounded muze-skeleton" />
              <div className="mt-1.5 h-3 w-1/2 rounded muze-skeleton" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function LyricsSkeleton({ variant }: { variant: "compact" | "fullscreen" | "cinema" }) {
  const count = variant === "compact" ? 5 : 7;
  const gapClass = variant === "compact" ? "gap-2.5" : variant === "fullscreen" ? "gap-5" : "gap-6";
  const barClass =
    variant === "compact"
      ? "h-3.5 rounded muze-skeleton-soft"
      : variant === "fullscreen"
        ? "h-6 rounded-md muze-skeleton-soft md:h-7"
        : "h-7 rounded-md muze-skeleton-soft md:h-8";

  return (
    <div role="status" className={`flex flex-col ${gapClass}`}>
      <span className="sr-only">Loading lyrics...</span>
      {Array.from({ length: count }, (_, idx) => {
        const opacity = variant === "compact" ? 1 : Math.max(0.32, 1 - idx * 0.11);
        return (
          <div
            key={idx}
            aria-hidden="true"
            className={barClass}
            style={{ width: pickWidth(LYRICS_WIDTHS, idx), opacity }}
          />
        );
      })}
    </div>
  );
}

export function PageRouteFallback() {
  return (
    <div
      role="status"
      className="muze-right-pad flex flex-col gap-6 px-6 pt-9 pb-36 md:px-10 md:pl-[268px]"
    >
      <span className="sr-only">Loading page...</span>
      <div aria-hidden="true" className="h-7 w-40 rounded-lg muze-skeleton" />
      <TrackRowSkeletonList count={6} />
    </div>
  );
}
