import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import type { Track } from "@muze/core";
import { CameraIcon, CloseIcon, HeartIcon, PauseIcon, PlayIcon, ShuffleIcon } from "../components/Icons.tsx";
import { ImportPlaylistModal } from "../components/ImportPlaylistModal.tsx";
import { PlaylistCover } from "../components/PlaylistCover.tsx";
import { TrackRow } from "../components/TrackRow.tsx";
import { handleCoverError } from "../lib/cover.ts";
import { usePlayerStore } from "../store/player.ts";

// Keep custom covers small so persisted playlist state fits well within localStorage limits
function resizeSquareCover(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const size = 320;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable");

        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not read selected image."));
    };
    img.src = objectUrl;
  });
}

type LibraryTab = "all" | "playlists" | "liked" | "albums";

const TABS: Array<{ id: LibraryTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "playlists", label: "Playlists" },
  { id: "liked", label: "Liked songs" },
  { id: "albums", label: "Albums" },
];

export function LibraryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const likedTracks = usePlayerStore((s) => s.likedTracks);
  const recentlyPlayed = usePlayerStore((s) => s.recentlyPlayed);
  const playlists = usePlayerStore((s) => s.playlists);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const queueContext = usePlayerStore((s) => s.queueContext);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const createPlaylist = usePlayerStore((s) => s.createPlaylist);
  const updatePlaylist = usePlayerStore((s) => s.updatePlaylist);
  const deletePlaylist = usePlayerStore((s) => s.deletePlaylist);
  const removeTrackFromPlaylist = usePlayerStore((s) => s.removeTrackFromPlaylist);

  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editCoverUrl, setEditCoverUrl] = useState<string | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  const activePlaylistId = searchParams.get("playlist");
  const rawTab = searchParams.get("tab");
  const activeTab: LibraryTab =
    rawTab === "playlists" || rawTab === "liked" || rawTab === "albums" ? rawTab : "all";

  const selectedPlaylist = activePlaylistId
    ? playlists.find((p) => p.id === activePlaylistId) ?? null
    : null;
  const isSelectedActive = Boolean(
    selectedPlaylist && currentTrack && queueContext?.playlistId === selectedPlaylist.id,
  );
  const isLikedActive = Boolean(currentTrack && queueContext?.kind === "liked");

  const albums = useMemo(() => {
    const map = new Map<
      string,
      { albumId?: string; name: string; artist: string; cover: string; tracks: Track[] }
    >();
    for (const track of [...likedTracks, ...recentlyPlayed]) {
      const albumName = track.album?.trim() || track.title;
      const key = `${albumName.toLowerCase()}::${track.artist.toLowerCase()}`;
      const existing = map.get(key);
      if (existing) {
        if (!existing.albumId && track.albumId) existing.albumId = track.albumId;
        if (!existing.tracks.some((t) => t.id === track.id)) existing.tracks.push(track);
      } else {
        map.set(key, {
          albumId: track.albumId,
          name: albumName,
          artist: track.artist,
          cover: track.thumbnailUrl,
          tracks: [track],
        });
      }
    }
    return Array.from(map.values());
  }, [likedTracks, recentlyPlayed]);

  const handleCreatePlaylist = (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const id = createPlaylist(newName);
    setNewName("");
    setCreating(false);
    setSearchParams({ playlist: id });
  };

  const startEditingPlaylist = () => {
    if (!selectedPlaylist) return;
    setEditName(selectedPlaylist.name);
    setEditCoverUrl(selectedPlaylist.coverUrl ?? null);
    setCoverError(null);
    setEditing(true);
  };

  const handleCoverPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      setCoverError(null);
      const dataUrl = await resizeSquareCover(file);
      if (editing) {
        setEditCoverUrl(dataUrl);
      } else if (selectedPlaylist) {
        updatePlaylist(selectedPlaylist.id, { coverUrl: dataUrl });
      }
    } catch (err) {
      setCoverError(err instanceof Error ? err.message : "Unable to load cover image.");
    }
  };

  const handleSavePlaylist = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPlaylist || !editName.trim()) return;
    updatePlaylist(selectedPlaylist.id, {
      name: editName,
      coverUrl: editCoverUrl,
    });
    setEditing(false);
  };

  if (selectedPlaylist) {
    return (
      <div className="muze-right-pad flex flex-col gap-6 px-4 pt-5 pb-40 md:gap-7 md:px-10 md:pt-9 md:pb-36 md:pl-[268px]">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => {
              setEditing(false);
              setSearchParams({ tab: "playlists" });
            }}
            className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Back to Library
          </button>
          <div className="flex items-center gap-5">
            {!editing && selectedPlaylist.coverUrl && (
              <button
                type="button"
                onClick={() => updatePlaylist(selectedPlaylist.id, { coverUrl: null })}
                className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--primary)]"
              >
                Reset cover
              </button>
            )}
            <button
              type="button"
              onClick={() => (editing ? setEditing(false) : startEditingPlaylist())}
              className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {editing ? "Cancel" : "Edit"}
            </button>
            <button
              type="button"
              onClick={() => {
                deletePlaylist(selectedPlaylist.id);
                setSearchParams({ tab: "playlists" });
              }}
              className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--primary)]"
            >
              Delete playlist
            </button>
          </div>
        </div>

        <input
          ref={coverInputRef}
          type="file"
          accept="image/*"
          onChange={handleCoverPick}
          className="hidden"
        />

        <header className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-end sm:gap-5 sm:text-left">
          <button
            type="button"
            onClick={() => coverInputRef.current?.click()}
            aria-label="Change playlist cover photo"
            title="Choose custom cover photo"
            className="group relative shrink-0 overflow-hidden rounded-xl text-left shadow-[0_14px_36px_rgba(0,0,0,0.3)] sm:shadow-none"
          >
            <PlaylistCover
              tracks={selectedPlaylist.tracks}
              coverUrl={editing ? (editCoverUrl ?? undefined) : selectedPlaylist.coverUrl}
              sizeClass="h-44 w-44 sm:h-36 sm:w-36"
              radiusClass="rounded-xl"
            />
            <span className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/55 text-[#f6ede4] opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <CameraIcon className="h-6 w-6" />
              <span className="text-xs font-semibold">
                {(editing ? editCoverUrl : selectedPlaylist.coverUrl) ? "Change photo" : "Choose photo"}
              </span>
            </span>
          </button>
          {editing ? (
            <form onSubmit={handleSavePlaylist} className="flex max-w-md flex-1 flex-col gap-3">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                Edit playlist
              </span>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder="Playlist name..."
                aria-label="Playlist name"
                autoFocus
                className="muze-groove rounded-xl bg-[var(--bg-panel)] px-4 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-4 pt-1">
                <button
                  type="submit"
                  disabled={!editName.trim()}
                  className="muze-btn-primary rounded-full px-4 py-1.5 text-sm font-semibold"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => coverInputRef.current?.click()}
                  className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Choose cover
                </button>
                {editCoverUrl && (
                  <button
                    type="button"
                    onClick={() => setEditCoverUrl(null)}
                    className="text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--primary)]"
                  >
                    Reset cover
                  </button>
                )}
              </div>
              {coverError && <p className="text-xs text-[var(--primary)]">{coverError}</p>}
            </form>
          ) : (
            <div className="flex w-full flex-1 flex-col items-center gap-1.5 sm:items-start sm:gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                Playlist
              </span>
              <h1 className="text-2xl font-bold tracking-[-0.03em] sm:text-[30px]">{selectedPlaylist.name}</h1>
              <span className="text-sm tabular-nums text-[var(--text-secondary)]">
                {selectedPlaylist.tracks.length} {selectedPlaylist.tracks.length === 1 ? "song" : "songs"}
              </span>
              {coverError && <p className="text-xs text-[var(--primary)]">{coverError}</p>}
              {selectedPlaylist.tracks.length > 0 && (
                <div className="flex items-center justify-center gap-4 pt-1.5 sm:justify-start sm:pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      isSelectedActive
                        ? togglePlay()
                        : playQueue(selectedPlaylist.tracks, {
                            context: {
                              name: selectedPlaylist.name,
                              kind: "playlist",
                              playlistId: selectedPlaylist.id,
                              ...(selectedPlaylist.coverUrl ? { thumbnailUrl: selectedPlaylist.coverUrl } : {}),
                              to: `/library?playlist=${encodeURIComponent(selectedPlaylist.id)}`,
                            },
                          })
                    }
                    className="muze-btn-primary inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold"
                  >
                    {isSelectedActive && isPlaying ? (
                      <PauseIcon className="h-4 w-4" />
                    ) : (
                      <PlayIcon className="h-4 w-4" />
                    )}
                    <span>{isSelectedActive ? (isPlaying ? "Pause" : "Resume") : "Play all"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      playQueue(selectedPlaylist.tracks, {
                        shuffle: true,
                        context: {
                          name: selectedPlaylist.name,
                          kind: "playlist",
                          playlistId: selectedPlaylist.id,
                          ...(selectedPlaylist.coverUrl ? { thumbnailUrl: selectedPlaylist.coverUrl } : {}),
                          to: `/library?playlist=${encodeURIComponent(selectedPlaylist.id)}`,
                        },
                      })
                    }
                    className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <ShuffleIcon className="h-4 w-4" />
                    <span>Shuffle</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </header>

        {selectedPlaylist.tracks.length === 0 ? (
          <div className="flex max-w-md flex-col items-start gap-3">
            <p className="text-sm text-[var(--text-secondary)]">
              This playlist is empty. Click + next to any song or in the player bar to add tracks here.
            </p>
            <Link to="/search" className="text-sm font-semibold text-[var(--primary)] hover:underline">
              Browse songs in Search
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {selectedPlaylist.tracks.map((track, idx) => (
              <div key={track.id} className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <TrackRow
                    track={track}
                    index={idx}
                    queue={selectedPlaylist.tracks}
                    context={{
                      name: selectedPlaylist.name,
                      kind: "playlist",
                      playlistId: selectedPlaylist.id,
                      ...(selectedPlaylist.coverUrl ? { thumbnailUrl: selectedPlaylist.coverUrl } : {}),
                      to: `/library?playlist=${encodeURIComponent(selectedPlaylist.id)}`,
                    }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => removeTrackFromPlaylist(selectedPlaylist.id, track.id)}
                  aria-label={`Remove ${track.title} from ${selectedPlaylist.name}`}
                  className="p-2 text-[var(--text-secondary)] hover:text-[var(--primary)]"
                >
                  <CloseIcon className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="muze-right-pad flex flex-col gap-6 px-4 pt-5 pb-40 md:gap-8 md:px-10 md:pt-9 md:pb-36 md:pl-[268px]">
      <header className="flex flex-col gap-3.5 sm:gap-4">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-2xl font-bold tracking-[-0.02em] sm:text-[28px]">Library</h1>
          <div className="flex items-center gap-4 sm:gap-5">
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                setImporting(true);
              }}
              className="text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--primary)] sm:text-sm"
            >
              Import
            </button>
            <button
              type="button"
              onClick={() => setCreating((v) => !v)}
              className="text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] sm:text-sm"
            >
              {creating ? "Cancel" : "+ New playlist"}
            </button>
          </div>
        </div>

        {creating && (
          <form onSubmit={handleCreatePlaylist} className="flex max-w-md items-center gap-3">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Playlist name..."
              autoFocus
              className="muze-groove flex-1 rounded-xl bg-[var(--bg-panel)] px-4 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newName.trim()}
              className="muze-btn-primary rounded-full px-4 py-2 text-sm font-semibold"
            >
              Create
            </button>
          </form>
        )}

        <div className="flex items-center gap-5 overflow-x-auto whitespace-nowrap text-sm font-semibold sm:gap-6">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSearchParams(tab.id === "all" ? {} : { tab: tab.id })}
                className={`relative pb-1.5 transition-colors ${
                  active
                    ? "text-[var(--primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[var(--primary)]" />
                )}
              </button>
            );
          })}
        </div>
      </header>

      {(activeTab === "all" || activeTab === "playlists") && (
        <section className="flex flex-col gap-4">
          <h2 className="text-[18px] font-bold tracking-[-0.02em]">Playlists</h2>
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-5 lg:grid-cols-5 xl:grid-cols-6">
            <button
              type="button"
              onClick={() => setSearchParams({ tab: "liked" })}
              className="group text-left"
            >
              <div className="muze-cover-edge flex aspect-square w-full items-center justify-center rounded-md bg-[#3d1c12] text-[#f6ede4] transition-transform duration-150 group-hover:scale-[1.02]">
                <HeartIcon className="h-10 w-10" filled />
              </div>
              <div className="mt-2.5 truncate text-sm font-semibold text-[var(--text-primary)]">
                Liked songs
              </div>
              <div className="text-[13px] tabular-nums text-[var(--text-secondary)]">
                {likedTracks.length} {likedTracks.length === 1 ? "song" : "songs"}
              </div>
            </button>

            {playlists.map((playlist) => (
              <button
                key={playlist.id}
                type="button"
                onClick={() => setSearchParams({ playlist: playlist.id })}
                className="group text-left"
              >
                <div className="transition-transform duration-150 group-hover:scale-[1.02]">
                  <PlaylistCover
                    tracks={playlist.tracks}
                    coverUrl={playlist.coverUrl}
                    sizeClass="aspect-square w-full"
                  />
                </div>
                <div className="mt-2.5 truncate text-sm font-semibold text-[var(--text-primary)]">
                  {playlist.name}
                </div>
                <div className="text-[13px] tabular-nums text-[var(--text-secondary)]">
                  {playlist.tracks.length} {playlist.tracks.length === 1 ? "song" : "songs"}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {(activeTab === "all" || activeTab === "liked") && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-[18px] font-bold tracking-[-0.02em]">Liked songs</h2>
              <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                {likedTracks.length}
              </span>
            </div>
            {likedTracks.length > 0 && (
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() =>
                    playQueue(likedTracks, {
                      shuffle: true,
                      context: { name: "Liked songs", kind: "liked", to: "/library?tab=liked" },
                    })
                  }
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <ShuffleIcon className="h-4 w-4" />
                  <span>Shuffle</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    isLikedActive
                      ? togglePlay()
                      : playQueue(likedTracks, {
                          context: { name: "Liked songs", kind: "liked", to: "/library?tab=liked" },
                        })
                  }
                  className="muze-btn-primary inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-semibold"
                >
                  {isLikedActive && isPlaying ? (
                    <PauseIcon className="h-4 w-4" />
                  ) : (
                    <PlayIcon className="h-4 w-4" />
                  )}
                  <span>{isLikedActive ? (isPlaying ? "Pause" : "Resume") : "Play all"}</span>
                </button>
              </div>
            )}
          </div>

          {likedTracks.length === 0 ? (
            <div className="flex max-w-md flex-col items-start gap-2">
              <p className="text-sm text-[var(--text-secondary)]">
                Songs you like appear here and stay saved locally in your browser.
              </p>
              <Link to="/search" className="text-sm font-semibold text-[var(--primary)] hover:underline">
                Find songs in Search
              </Link>
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {likedTracks.map((track, idx) => (
                <TrackRow
                  key={track.id}
                  track={track}
                  index={idx}
                  queue={likedTracks}
                  context={{ name: "Liked songs", kind: "liked", to: "/library?tab=liked" }}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === "albums" && (
        <section className="flex flex-col gap-4">
          <h2 className="text-[18px] font-bold tracking-[-0.02em]">Albums</h2>
          {albums.length === 0 ? (
            <p className="text-sm text-[var(--text-secondary)]">
              Play or like songs to populate your local album collection.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-5 lg:grid-cols-5 xl:grid-cols-6">
              {albums.map((album) => {
                const body = (
                  <>
                    <img
                      src={album.cover}
                      alt={album.name}
                      width={240}
                      height={240}
                      loading="lazy"
                      onError={handleCoverError}
                      className="muze-cover-edge aspect-square w-full rounded-md object-cover transition-transform duration-150 group-hover:scale-[1.02]"
                    />
                    <div className="mt-2.5 truncate text-sm font-semibold text-[var(--text-primary)]">
                      {album.name}
                    </div>
                    <div className="truncate text-[13px] text-[var(--text-secondary)]">
                      {album.artist}
                    </div>
                  </>
                );
                return album.albumId ? (
                  <Link
                    key={`${album.name}-${album.artist}`}
                    to={`/album/${encodeURIComponent(album.albumId)}`}
                    className="group text-left"
                  >
                    {body}
                  </Link>
                ) : (
                  <button
                    key={`${album.name}-${album.artist}`}
                    type="button"
                    onClick={() => playQueue(album.tracks)}
                    className="group text-left"
                  >
                    {body}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      <ImportPlaylistModal
        open={importing}
        onClose={() => setImporting(false)}
        onImported={(playlistId) => {
          setImporting(false);
          setSearchParams({ playlist: playlistId });
        }}
      />
    </div>
  );
}
