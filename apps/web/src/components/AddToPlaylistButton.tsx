import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { Track } from "@muze/core";
import { usePlayerStore } from "../store/player.ts";
import { CheckIcon, PlusIcon } from "./Icons.tsx";
import { PlaylistCover } from "./PlaylistCover.tsx";

interface AddToPlaylistButtonProps {
  track: Track;
  hoverReveal?: boolean;
}

interface PopoverPos {
  left: number;
  top?: number;
  bottom?: number;
}

const POPOVER_WIDTH = 264;
const VIEWPORT_MARGIN = 12;

export function AddToPlaylistButton({ track, hoverReveal = false }: AddToPlaylistButtonProps) {
  const playlists = usePlayerStore((s) => s.playlists);
  const createPlaylist = usePlayerStore((s) => s.createPlaylist);
  const addTrackToPlaylist = usePlayerStore((s) => s.addTrackToPlaylist);
  const removeTrackFromPlaylist = usePlayerStore((s) => s.removeTrackFromPlaylist);

  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [pos, setPos] = useState<PopoverPos>({ left: VIEWPORT_MARGIN, top: 80 });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const savedPlaylists = playlists.filter((pl) => pl.tracks.some((t) => t.id === track.id));
  const otherPlaylists = playlists.filter((pl) => !pl.tracks.some((t) => t.id === track.id));
  const inAnyPlaylist = savedPlaylists.length > 0;

  useEffect(() => {
    setOpen(false);
    setCreating(false);
    setNewName("");
  }, [track.id]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        setOpen(false);
      }
    };

    const onViewportChange = (e: Event) => {
      if (e.type === "scroll" && e.target instanceof Node && popoverRef.current?.contains(e.target)) {
        return;
      }
      setOpen(false);
    };

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open]);

  const toggleOpen = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const trigger = triggerRef.current;
    if (trigger) {
      const rect = trigger.getBoundingClientRect();
      const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - POPOVER_WIDTH - VIEWPORT_MARGIN);
      const left = Math.min(maxLeft, Math.max(VIEWPORT_MARGIN, rect.left));
      if (rect.top > 280) {
        setPos({ left, bottom: window.innerHeight - rect.top + 10 });
      } else {
        setPos({ left, top: rect.bottom + 8 });
      }
    }
    setCreating(playlists.length === 0);
    setNewName("");
    setOpen(true);
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const id = createPlaylist(trimmed);
    addTrackToPlaylist(id, track);
    setNewName("");
    setCreating(false);
  };

  const visibilityClass =
    hoverReveal && !open && !inAnyPlaylist
      ? "opacity-75 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100"
      : "opacity-100";

  const renderPlaylistRow = (pl: (typeof playlists)[number], hasTrack: boolean) => (
    <button
      key={pl.id}
      type="button"
      onClick={() =>
        hasTrack
          ? removeTrackFromPlaylist(pl.id, track.id)
          : addTrackToPlaylist(pl.id, track)
      }
      className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--bg-card-hover)]"
    >
      <PlaylistCover
        tracks={pl.tracks}
        coverUrl={pl.coverUrl}
        sizeClass="h-7 w-7"
        radiusClass="rounded"
      />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
          {pl.name}
        </div>
        <div className="text-[11px] tabular-nums text-[var(--text-secondary)]">
          {pl.tracks.length} {pl.tracks.length === 1 ? "song" : "songs"}
        </div>
      </div>
      {hasTrack && <CheckIcon className="h-4 w-4 text-[var(--primary)]" />}
    </button>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        aria-label={inAnyPlaylist ? `Manage playlists for ${track.title}` : `Add ${track.title} to playlist`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={inAnyPlaylist ? "Saved in playlist" : "Add to playlist"}
        className={`shrink-0 p-1.5 transition-colors ${visibilityClass} ${
          open || inAnyPlaylist
            ? "text-[var(--primary)]"
            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        }`}
      >
        {inAnyPlaylist ? <CheckIcon className="h-4 w-4" /> : <PlusIcon className="h-4 w-4" />}
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            data-muze-playlist-popover="true"
            role="dialog"
            aria-label={`Add ${track.title} to playlist`}
            style={{
              left: `${pos.left}px`,
              ...(pos.top !== undefined ? { top: `${pos.top}px` } : {}),
              ...(pos.bottom !== undefined ? { bottom: `${pos.bottom}px` } : {}),
              width: `${POPOVER_WIDTH}px`,
            }}
            className="fixed z-[70] flex flex-col gap-2.5 rounded-xl border border-[var(--panel-edge)] bg-[var(--panel-solid)] p-3 text-[var(--text-primary)] shadow-[var(--glass-shadow)]"
          >
            <div className="min-w-0">
              <div className="text-xs font-bold text-[var(--text-primary)]">Add to playlist</div>
              <div className="truncate text-[11px] text-[var(--text-secondary)]">{track.title}</div>
            </div>

            {playlists.length > 0 ? (
              <div className="flex max-h-52 flex-col gap-2.5 overflow-y-auto">
                {savedPlaylists.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    <span className="px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                      Saved in
                    </span>
                    {savedPlaylists.map((pl) => renderPlaylistRow(pl, true))}
                  </div>
                )}
                {otherPlaylists.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    {savedPlaylists.length > 0 && (
                      <span className="px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                        Add to
                      </span>
                    )}
                    {otherPlaylists.map((pl) => renderPlaylistRow(pl, false))}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-[var(--text-secondary)]">Create your first playlist</p>
            )}

            {creating ? (
              <form onSubmit={handleCreate} className="flex items-center gap-2 pt-0.5">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Playlist name..."
                  autoFocus
                  className="muze-groove min-w-0 flex-1 rounded-lg bg-[var(--bg-panel)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!newName.trim()}
                  className="muze-btn-primary shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold"
                >
                  Create
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="self-start text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--primary)]"
              >
                + New playlist
              </button>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
