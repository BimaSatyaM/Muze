import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  parsePlaylistFileContent,
  type ImportedTrackSeed,
  type Track,
} from "@muze/core";
import { CloseIcon } from "./Icons.tsx";
import { inspectPlaylistImport, matchImportedTrack } from "../lib/api.ts";
import { usePlayerStore } from "../store/player.ts";

type ImportTab = "link" | "file";

interface ImportProgress {
  phase: "inspecting" | "matching";
  done: number;
  total: number;
  matched: number;
  currentLabel?: string;
}

interface ImportSummary {
  playlistId: string;
  name: string;
  matched: number;
  total: number;
  unmatchedLabels: string[];
  truncatedAt100?: boolean;
}

interface ImportPlaylistModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (playlistId: string) => void;
}

async function resolveSeedsWithProgress(
  seeds: ImportedTrackSeed[],
  isCancelled: () => boolean,
  onStep: (done: number, matched: number, label: string) => void,
): Promise<{ tracks: Track[]; unmatched: string[] }> {
  const results: Array<Track | null> = new Array(seeds.length).fill(null);
  let nextIdx = 0;
  let done = 0;
  let matched = 0;
  const concurrency = 4;

  const worker = async () => {
    while (!isCancelled()) {
      const idx = nextIdx++;
      if (idx >= seeds.length) break;
      const seed = seeds[idx]!;
      const label = seed.artist ? `${seed.title} - ${seed.artist}` : seed.title;
      const track = await matchImportedTrack(seed);
      if (isCancelled()) break;
      results[idx] = track;
      done += 1;
      if (track) matched += 1;
      onStep(done, matched, label);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, seeds.length) }, () => worker()));

  const tracks: Track[] = [];
  const unmatched: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < seeds.length; i++) {
    const t = results[i];
    if (t) {
      if (!seen.has(t.id)) {
        seen.add(t.id);
        tracks.push(t);
      }
    } else {
      const s = seeds[i]!;
      unmatched.push(s.artist ? `${s.title} - ${s.artist}` : s.title);
    }
  }
  return { tracks, unmatched };
}

export function ImportPlaylistModal({ open, onClose, onImported }: ImportPlaylistModalProps) {
  const importPlaylist = usePlayerStore((s) => s.importPlaylist);

  const [tab, setTab] = useState<ImportTab>("link");
  const [urlInput, setUrlInput] = useState("");
  const [nameOverride, setNameOverride] = useState("");
  const [fileText, setFileText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cancelledRef = useRef(false);

  const parsedFile = useMemo(
    () => (fileText.trim() ? parsePlaylistFileContent(fileText, fileName ?? undefined) : null),
    [fileText, fileName],
  );

  const fileTrackCount =
    (parsedFile?.entries.length ?? 0) + (parsedFile?.resolvedTracks?.length ?? 0);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !progress) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, progress, onClose]);

  useEffect(() => {
    if (!open) {
      cancelledRef.current = true;
      setProgress(null);
      setError(null);
      setSummary(null);
      setUrlInput("");
      setNameOverride("");
      setFileText("");
      setFileName(null);
    }
  }, [open]);

  if (!open) return null;

  const finishSave = (
    playlistName: string,
    tracks: Track[],
    total: number,
    unmatchedLabels: string[],
    coverUrl?: string,
    truncatedAt100?: boolean,
  ) => {
    if (tracks.length === 0) {
      setError("Could not match any playable songs from that playlist.");
      return;
    }
    const id = importPlaylist(playlistName, tracks, coverUrl);
    if (unmatchedLabels.length === 0 && !truncatedAt100) {
      onImported(id);
      return;
    }
    setSummary({
      playlistId: id,
      name: playlistName,
      matched: tracks.length,
      total,
      unmatchedLabels,
      truncatedAt100,
    });
  };

  const handleLinkImport = async (e: FormEvent) => {
    e.preventDefault();
    const raw = urlInput.trim();
    if (!raw || progress) return;

    cancelledRef.current = false;
    setError(null);
    setSummary(null);
    setProgress({ phase: "inspecting", done: 0, total: 0, matched: 0 });

    try {
      const inspected = await inspectPlaylistImport(raw);
      if (cancelledRef.current) return;

      const finalName = nameOverride.trim() || inspected.name;
      if (inspected.tracks && inspected.tracks.length > 0) {
        setProgress(null);
        finishSave(
          finalName,
          inspected.tracks,
          inspected.tracks.length,
          [],
          inspected.coverUrl,
        );
        return;
      }

      const seeds = inspected.entries ?? [];
      if (seeds.length === 0) {
        setProgress(null);
        setError("No tracks found in that playlist.");
        return;
      }

      setProgress({ phase: "matching", done: 0, total: seeds.length, matched: 0 });
      const { tracks, unmatched } = await resolveSeedsWithProgress(
        seeds,
        () => cancelledRef.current,
        (done, matched, currentLabel) => {
          setProgress({
            phase: "matching",
            done,
            total: seeds.length,
            matched,
            currentLabel,
          });
        },
      );
      if (cancelledRef.current) return;

      setProgress(null);
      finishSave(
        finalName,
        tracks,
        seeds.length,
        unmatched,
        inspected.coverUrl,
        inspected.truncatedAt100,
      );
    } catch (err) {
      if (!cancelledRef.current) {
        setProgress(null);
        setError(err instanceof Error ? err.message : "Failed to import playlist.");
      }
    }
  };

  const handleFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      setError(null);
      const text = await file.text();
      setFileName(file.name);
      setFileText(text);
      const parsed = parsePlaylistFileContent(text, file.name);
      if (parsed?.name && !nameOverride.trim()) {
        setNameOverride(parsed.name);
      }
    } catch {
      setError("Could not read the selected file.");
    }
  };

  const handleFileImport = async (e: FormEvent) => {
    e.preventDefault();
    if (!parsedFile || fileTrackCount === 0 || progress) return;

    cancelledRef.current = false;
    setError(null);
    setSummary(null);

    const finalName = nameOverride.trim() || parsedFile.name || "Imported playlist";
    const presetTracks = parsedFile.resolvedTracks ?? [];
    const seeds = parsedFile.entries;

    if (seeds.length === 0) {
      finishSave(finalName, presetTracks, presetTracks.length, [], parsedFile.coverUrl);
      return;
    }

    setProgress({ phase: "matching", done: 0, total: seeds.length, matched: 0 });
    try {
      const { tracks, unmatched } = await resolveSeedsWithProgress(
        seeds,
        () => cancelledRef.current,
        (done, matched, currentLabel) => {
          setProgress({
            phase: "matching",
            done,
            total: seeds.length,
            matched,
            currentLabel,
          });
        },
      );
      if (cancelledRef.current) return;

      setProgress(null);
      const combined = [...presetTracks, ...tracks];
      finishSave(
        finalName,
        combined,
        presetTracks.length + seeds.length,
        unmatched,
        parsedFile.coverUrl,
      );
    } catch (err) {
      if (!cancelledRef.current) {
        setProgress(null);
        setError(err instanceof Error ? err.message : "Failed to import playlist.");
      }
    }
  };

  const handleCancelImport = () => {
    cancelledRef.current = true;
    setProgress(null);
  };

  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="muze-import-playlist-title"
      data-no-drag="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !progress) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4"
    >
      <div className="relative flex w-full max-w-[468px] flex-col gap-5 rounded-2xl border border-[var(--panel-edge)] bg-[var(--panel-solid)] p-6 text-[var(--text-primary)] shadow-[var(--glass-shadow)]">
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <span
              id="muze-import-playlist-title"
              className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]"
            >
              Import playlist
            </span>
            <h2 className="text-lg font-bold tracking-[-0.015em] text-[var(--text-primary)]">
              Bring your playlists into Muze
            </h2>
          </div>
          <button
            type="button"
            disabled={Boolean(progress)}
            onClick={onClose}
            aria-label="Close import dialog"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {summary ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <div className="text-base font-semibold text-[var(--text-primary)]">
                {summary.name}
              </div>
              <p className="text-[13px] tabular-nums text-[var(--text-secondary)]">
                Imported <strong className="font-semibold text-[var(--text-primary)]">{summary.matched}</strong> of{" "}
                <strong className="font-semibold text-[var(--text-primary)]">{summary.total}</strong> songs into your local library.
              </p>
            </div>

            {summary.truncatedAt100 && (
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                Spotify public links expose up to 100 tracks. To import a larger or private Spotify playlist, export a CSV (for example via Exportify) and use the File tab.
              </p>
            )}

            {summary.unmatchedLabels.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                  Could not match ({summary.unmatchedLabels.length})
                </span>
                <ul className="flex max-h-32 flex-col gap-1 overflow-y-auto text-xs text-[var(--text-secondary)]">
                  {summary.unmatchedLabels.slice(0, 8).map((label, idx) => (
                    <li key={`${label}-${idx}`} className="truncate">
                      {label}
                    </li>
                  ))}
                  {summary.unmatchedLabels.length > 8 && (
                    <li className="text-[11px] opacity-75">
                      +{summary.unmatchedLabels.length - 8} more
                    </li>
                  )}
                </ul>
              </div>
            )}

            <div className="flex items-center justify-end gap-5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => onImported(summary.playlistId)}
                className="muze-btn-primary rounded-full px-5 py-2 text-sm font-semibold"
              >
                Open playlist
              </button>
            </div>
          </div>
        ) : progress ? (
          <div className="flex flex-col gap-4 py-2">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                {progress.phase === "inspecting"
                  ? "Reading playlist..."
                  : `Matching songs (${progress.done} / ${progress.total})`}
              </span>
              {progress.phase === "matching" && (
                <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                  {pct}%
                </span>
              )}
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--raise)]">
              <div
                className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-150"
                style={{
                  width: progress.phase === "inspecting" ? "28%" : `${Math.max(4, pct)}%`,
                }}
              />
            </div>

            <div className="min-h-[18px] truncate text-xs text-[var(--text-secondary)]">
              {progress.currentLabel || "Fetching track list from source..."}
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-xs tabular-nums text-[var(--text-secondary)]">
                {progress.phase === "matching" ? `${progress.matched} matched so far` : ""}
              </span>
              <button
                type="button"
                onClick={handleCancelImport}
                className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--primary)]"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-6 text-sm font-semibold">
              {(
                [
                  { id: "link", label: "From link" },
                  { id: "file", label: "From file or text" },
                ] as const
              ).map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setError(null);
                    }}
                    className={`relative pb-1.5 transition-colors ${
                      active
                        ? "text-[var(--primary)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {item.label}
                    {active && (
                      <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[var(--primary)]" />
                    )}
                  </button>
                );
              })}
            </div>

            {tab === "link" ? (
              <form onSubmit={handleLinkImport} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="muze-import-url"
                    className="text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Spotify or YouTube Music playlist URL
                  </label>
                  <input
                    id="muze-import-url"
                    type="text"
                    value={urlInput}
                    onChange={(e) => {
                      setUrlInput(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="https://open.spotify.com/playlist/... or music.youtube.com/playlist?list=..."
                    autoFocus
                    className="muze-groove rounded-xl bg-[var(--bg-panel)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="muze-import-link-name"
                    className="text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Playlist name (optional)
                  </label>
                  <input
                    id="muze-import-link-name"
                    type="text"
                    value={nameOverride}
                    onChange={(e) => setNameOverride(e.target.value)}
                    placeholder="Leave blank to keep original title"
                    className="muze-groove rounded-xl bg-[var(--bg-panel)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:outline-none"
                  />
                </div>

                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  Public YouTube Music playlists import instantly. Public Spotify playlists match up to 100 songs automatically with no login required.
                </p>

                {error && (
                  <p role="alert" className="text-xs font-medium text-[var(--primary)]">
                    {error}
                  </p>
                )}

                <div className="flex items-center justify-end gap-5 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!urlInput.trim()}
                    className="muze-btn-primary rounded-full px-5 py-2 text-sm font-semibold disabled:opacity-45"
                  >
                    Import playlist
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleFileImport} className="flex flex-col gap-4">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.m3u,.m3u8,.txt,.json,text/csv,text/plain,application/json"
                  onChange={handleFilePick}
                  className="hidden"
                />

                <div className="flex items-baseline justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-sm font-semibold text-[var(--primary)] hover:underline"
                  >
                    {fileName ? `Replace file (${fileName})` : "Choose .csv, .m3u, .txt, or .json file"}
                  </button>
                  {fileTrackCount > 0 && (
                    <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                      {fileTrackCount} {fileTrackCount === 1 ? "song" : "songs"} detected
                    </span>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="muze-import-text"
                    className="text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Or paste a tracklist (one song per line, e.g. Artist - Title)
                  </label>
                  <textarea
                    id="muze-import-text"
                    rows={5}
                    value={fileText}
                    onChange={(e) => {
                      setFileText(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={"NIKI - Backburner\nThe 1975 - About You\nDaniel Caesar - Who Knows"}
                    className="muze-groove resize-none rounded-xl bg-[var(--bg-panel)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="muze-import-file-name"
                    className="text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Playlist name
                  </label>
                  <input
                    id="muze-import-file-name"
                    type="text"
                    value={nameOverride}
                    onChange={(e) => setNameOverride(e.target.value)}
                    placeholder={parsedFile?.name || "Imported playlist"}
                    className="muze-groove rounded-xl bg-[var(--bg-panel)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:outline-none"
                  />
                </div>

                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  Supports Spotify Exportify CSVs (unlimited songs), TuneMyMusic CSVs, M3U playlists, Muze JSON backups, and plain text lists.
                </p>

                {error && (
                  <p role="alert" className="text-xs font-medium text-[var(--primary)]">
                    {error}
                  </p>
                )}

                <div className="flex items-center justify-end gap-5 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={fileTrackCount === 0}
                    className="muze-btn-primary rounded-full px-5 py-2 text-sm font-semibold disabled:opacity-45"
                  >
                    Import {fileTrackCount > 0 ? `${fileTrackCount} ${fileTrackCount === 1 ? "song" : "songs"}` : "playlist"}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
