import { useEffect, useMemo, useRef, useState } from "react";
import {
  checkDesktopUpdate,
  getDesktopUpdateStatus,
  isDesktopInProcess,
  startDesktopUpdateInstall,
  type DesktopUpdateInfo,
  type DesktopUpdateInstallStatus,
} from "../lib/api.ts";
import { usePlayerStore } from "../store/player.ts";
import { isAndroidShell } from "./DesktopWindowControls.tsx";
import { CloseIcon } from "./Icons.tsx";

const OPEN_UPDATE_EVENT = "muze:open-update-notice";

export function triggerDesktopUpdateCheck(info: DesktopUpdateInfo): void {
  window.dispatchEvent(new CustomEvent<DesktopUpdateInfo>(OPEN_UPDATE_EVENT, { detail: info }));
}

interface ChangelogSection {
  heading?: string;
  items: string[];
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim();
}

function parseReleaseChangelog(notes: string): ChangelogSection[] {
  const sections: ChangelogSection[] = [];
  let current: ChangelogSection = { items: [] };
  let skipSection = false;

  for (const rawLine of notes.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^#{1,3}\s+/.test(line)) {
      const heading = stripInlineMarkdown(line.replace(/^#{1,3}\s+/, ""));
      if (/^what'?s new/i.test(heading)) continue;
      if (/checksum|sha-?256/i.test(heading)) {
        skipSection = true;
        continue;
      }
      skipSection = false;
      if (current.items.length > 0) sections.push(current);
      current = { heading, items: [] };
      continue;
    }

    if (skipSection) continue;
    if (/^[-*]\s+/.test(line)) {
      const cleaned = stripInlineMarkdown(line.replace(/^[-*]\s+/, ""));
      if (cleaned) current.items.push(cleaned);
    } else if (current.items.length < 6) {
      const cleaned = stripInlineMarkdown(line);
      if (cleaned) current.items.push(cleaned);
    }
  }

  if (current.items.length > 0) sections.push(current);
  return sections;
}

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0.0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdateNotice() {
  const nowPlayingOpen = usePlayerStore((s) => s.nowPlayingOpen);
  const whatsNewOpen = usePlayerStore((s) => s.whatsNewOpen);
  const [info, setInfo] = useState<DesktopUpdateInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [status, setStatus] = useState<DesktopUpdateInstallStatus | null>(null);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isDesktopInProcess()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void checkDesktopUpdate().then((res) => {
        if (!cancelled && res?.updateAvailable) {
          setInfo(res);
          setDismissed(false);
        }
      });
    }, 2500);

    const onOpenManual = (ev: Event) => {
      const detail = (ev as CustomEvent<DesktopUpdateInfo>).detail;
      if (detail?.updateAvailable) {
        setInfo(detail);
        setDismissed(false);
      }
    };
    window.addEventListener(OPEN_UPDATE_EVENT, onOpenManual);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener(OPEN_UPDATE_EVENT, onOpenManual);
    };
  }, []);

  useEffect(() => {
    const activePhase = status?.phase;
    const shouldPoll =
      activePhase === "downloading" ||
      activePhase === "verifying" ||
      activePhase === "installing";

    if (!shouldPoll) {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return;
    }

    pollRef.current = window.setInterval(() => {
      void getDesktopUpdateStatus().then((next) => {
        if (next) setStatus(next);
      });
    }, 250);

    return () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [status?.phase]);

  const sections = useMemo(() => (info ? parseReleaseChangelog(info.notes) : []), [info]);

  if (!info || !info.updateAvailable || dismissed || whatsNewOpen) return null;

  const isBusy =
    status?.phase === "downloading" ||
    status?.phase === "verifying" ||
    status?.phase === "installing";
  const totalBytes = status?.totalBytes || info.assetSize || 0;
  const downloadedBytes = status?.downloadedBytes ?? 0;
  const progressPct =
    totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;

  const handleInstall = async () => {
    if (!info.downloadUrl || isBusy) return;
    setStatus({
      phase: "downloading",
      downloadedBytes: 0,
      totalBytes: info.assetSize ?? 0,
      error: null,
    });
    const started = await startDesktopUpdateInstall({
      downloadUrl: info.downloadUrl,
      assetName: info.assetName,
      sha256: info.sha256,
    });
    if (!started) {
      setStatus({
        phase: "error",
        downloadedBytes: 0,
        totalBytes: info.assetSize ?? 0,
        error: "Could not start the in-app updater. Try downloading from GitHub instead.",
      });
    }
  };

  return (
    <aside
      role="status"
      aria-live="polite"
      className={`fixed bottom-[152px] z-[60] w-[min(370px,calc(100vw-32px))] rounded-2xl border border-[var(--panel-edge)] bg-[var(--panel-solid)] p-4 text-[var(--text-primary)] shadow-[var(--glass-shadow)] transition-[right] duration-300 md:bottom-[124px] ${
        nowPlayingOpen ? "right-4 lg:right-[364px]" : "right-4 md:right-6"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              Update available
            </h2>
            <span className="font-mono text-xs tabular-nums text-[var(--text-secondary)]">
              v{info.currentVersion} {"->"} v{info.latestVersion}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            {info.title || `Muze v${info.latestVersion}`}
          </p>
        </div>
        {!isBusy && (
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Close update notification"
            className="-mr-1 -mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {sections.length > 0 && (
        <div className="mt-3 max-h-44 space-y-2.5 overflow-y-auto pr-1 text-xs leading-relaxed text-[var(--text-secondary)]">
          {sections.map((sec, idx) => (
            <div key={idx} className="space-y-1">
              {sec.heading && (
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-primary)] opacity-85">
                  {sec.heading}
                </p>
              )}
              <ul className="space-y-1">
                {sec.items.map((item, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="select-none text-[var(--primary)]">·</span>
                    <span className="min-w-0 flex-1">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {isBusy && (
        <div className="mt-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--text-primary)]">
              {status?.phase === "downloading"
                ? `Downloading update... ${progressPct}%`
                : status?.phase === "verifying"
                  ? "Verifying checksum..."
                  : "Installing & restarting Muze..."}
            </span>
            {status?.phase === "downloading" && totalBytes > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                {formatMegabytes(downloadedBytes)} / {formatMegabytes(totalBytes)}
              </span>
            )}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--track)]">
            <div
              className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-200"
              style={{
                width:
                  status?.phase === "downloading"
                    ? `${Math.max(4, progressPct)}%`
                    : "100%",
              }}
            />
          </div>
        </div>
      )}

      {status?.phase === "error" && status.error && (
        <p className="mt-3 text-xs text-red-400">{status.error}</p>
      )}

      <div className="mt-4 flex items-center gap-4">
        {isAndroidShell() ? (
          <a
            href={info.releaseUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center rounded-full bg-[var(--primary)] px-4 py-1.5 text-xs font-semibold text-[var(--primary-ink)] transition-opacity hover:opacity-90"
          >
            Download APK on GitHub
          </a>
        ) : (
          info.downloadUrl && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleInstall()}
              className="inline-flex items-center justify-center rounded-full bg-[var(--primary)] px-4 py-1.5 text-xs font-semibold text-[var(--primary-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {isBusy
                ? "Updating..."
                : status?.phase === "error"
                  ? "Retry update"
                  : "Download & update"}
            </button>
          )
        )}

        {!isBusy && (
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
          >
            Later
          </button>
        )}

        <a
          href={info.releaseUrl}
          target="_blank"
          rel="noreferrer"
          className="ml-auto text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--primary)]"
        >
          GitHub
        </a>
      </div>
    </aside>
  );
}
