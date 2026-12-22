import { useEffect, useMemo, useState } from "react";
import {
  CURRENT_APP_VERSION,
  RELEASE_CHANGELOG,
  compareSemver,
  getChangelogEntriesSince,
} from "@muze/core";
import { usePlayerStore } from "../store/player.ts";
import { CloseIcon } from "./Icons.tsx";

export function WhatsNewModal() {
  const whatsNewOpen = usePlayerStore((s) => s.whatsNewOpen);
  const hideChangelogOnLaunch = usePlayerStore((s) => s.hideChangelogOnLaunch);
  const setWhatsNewOpen = usePlayerStore((s) => s.setWhatsNewOpen);
  const setHideChangelogOnLaunch = usePlayerStore((s) => s.setHideChangelogOnLaunch);
  const markVersionSeen = usePlayerStore((s) => s.markVersionSeen);

  const [showFullHistory, setShowFullHistory] = useState(false);
  const [dontShowAgain, setDontShowAgain] = useState(hideChangelogOnLaunch);
  const [previousVersionAtOpen, setPreviousVersionAtOpen] = useState<string | null>(null);

  useEffect(() => {
    setDontShowAgain(hideChangelogOnLaunch);
  }, [hideChangelogOnLaunch]);

  // Auto-open once per new version on launch unless the user opted out
  useEffect(() => {
    const state = usePlayerStore.getState();
    if (state.hideChangelogOnLaunch) return;
    if (
      state.lastSeenVersion &&
      compareSemver(state.lastSeenVersion, CURRENT_APP_VERSION) >= 0
    ) {
      return;
    }
    setPreviousVersionAtOpen(state.lastSeenVersion);
    setShowFullHistory(false);
    setWhatsNewOpen(true);
  }, [setWhatsNewOpen]);

  const releases = useMemo(() => {
    if (showFullHistory) return RELEASE_CHANGELOG;
    return getChangelogEntriesSince(previousVersionAtOpen, CURRENT_APP_VERSION);
  }, [previousVersionAtOpen, showFullHistory]);

  if (!whatsNewOpen || releases.length === 0) return null;

  const isUpgradeDiff = Boolean(
    previousVersionAtOpen &&
      compareSemver(previousVersionAtOpen, CURRENT_APP_VERSION) < 0,
  );
  const hasOlderEntries = !showFullHistory && releases.length < RELEASE_CHANGELOG.length;

  const handleClose = () => {
    markVersionSeen(CURRENT_APP_VERSION);
    setHideChangelogOnLaunch(dontShowAgain);
    setWhatsNewOpen(false);
    setShowFullHistory(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`What's new in Muze v${CURRENT_APP_VERSION}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4"
    >
      <div className="relative flex max-h-[82vh] w-full max-w-[490px] flex-col gap-5 rounded-2xl border border-[var(--panel-edge)] bg-[var(--panel-solid)] p-6 text-[var(--text-primary)] shadow-[var(--glass-shadow)]">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--primary)]">
              {isUpgradeDiff
                ? `Updated · v${previousVersionAtOpen} -> v${CURRENT_APP_VERSION}`
                : "What's new"}
            </span>
            <h2 className="mt-1 text-xl font-bold tracking-[-0.02em] text-[var(--text-primary)]">
              Muze v{CURRENT_APP_VERSION}
            </h2>
            {!isUpgradeDiff && releases[0]?.title && (
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                {releases[0].title}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close changelog"
            className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          {releases.map((rel) => (
            <div key={rel.version} className="space-y-3">
              {(releases.length > 1 || showFullHistory) && (
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-xs font-semibold tabular-nums text-[var(--primary)]">
                      v{rel.version}
                    </span>
                    <span className="text-sm font-semibold text-[var(--text-primary)]">
                      {rel.title}
                    </span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                    {rel.date}
                  </span>
                </div>
              )}

              {rel.sections.map((sec) => (
                <div key={`${rel.version}-${sec.heading}`} className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                    {sec.heading}
                  </p>
                  <ul className="space-y-1.5 text-[13px] leading-relaxed text-[var(--text-primary)]/90">
                    {sec.items.map((item, idx) => (
                      <li key={idx} className="flex gap-2.5">
                        <span className="select-none text-[var(--primary)]">·</span>
                        <span className="min-w-0 flex-1">{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ))}

          {hasOlderEntries && (
            <button
              type="button"
              onClick={() => setShowFullHistory(true)}
              className="text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--primary)]"
            >
              Show earlier versions
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <label className="inline-flex cursor-pointer items-center gap-2.5 select-none text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
              className="h-4 w-4 cursor-pointer rounded accent-[var(--primary)]"
            />
            <span>Don&apos;t show on startup again</span>
          </label>

          <button
            type="button"
            onClick={handleClose}
            className="inline-flex items-center justify-center rounded-full bg-[var(--primary)] px-5 py-2 text-xs font-semibold text-[var(--primary-ink)] transition-opacity hover:opacity-90"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
