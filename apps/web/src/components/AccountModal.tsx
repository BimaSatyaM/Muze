import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  CloseIcon,
  HeadphonesLyricsIcon,
  LibraryIcon,
  LockIcon,
  RefreshIcon,
} from "./Icons.tsx";
import {
  isDesktopInProcess,
  logoutYtMusic,
  openYtMusicLoginWindow,
  setYtMusicCookieAuth,
  syncYtMusicAccountLibrary,
} from "../lib/api.ts";
import { usePlayerStore } from "../store/player.ts";
import { isAndroidShell } from "./DesktopWindowControls.tsx";

function formatLastSynced(ts: number | null): string {
  if (!ts) return "Not synced yet";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Synced just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Synced ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Synced ${diffHr}h ago`;
  return `Synced ${new Date(ts).toLocaleDateString()}`;
}

export function AccountModal() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const open = usePlayerStore((s) => s.accountModalOpen);
  const setOpen = usePlayerStore((s) => s.setAccountModalOpen);
  const ytMusicSignedIn = usePlayerStore((s) => s.ytMusicSignedIn);
  const ytMusicAccount = usePlayerStore((s) => s.ytMusicAccount);
  const ytMusicLastSyncedAt = usePlayerStore((s) => s.ytMusicLastSyncedAt);
  const likedCount = usePlayerStore((s) => s.likedTracks.length);
  const syncedPlaylistCount = usePlayerStore(
    (s) => s.playlists.filter((p) => p.id.startsWith("ytm-")).length,
  );
  const setYtMusicAuth = usePlayerStore((s) => s.setYtMusicAuth);
  const mergeYtMusicLibrary = usePlayerStore((s) => s.mergeYtMusicLibrary);

  const isDesktop = isDesktopInProcess() && !isAndroidShell();
  const [loginWaiting, setLoginWaiting] = useState(false);
  const [cookieOpen, setCookieOpen] = useState(!isDesktop);
  const [cookieDraft, setCookieDraft] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const cookieInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (ytMusicSignedIn) {
      setLoginWaiting(false);
      setCookieOpen(false);
      setCookieDraft("");
      setAuthError(null);
    } else if (!isDesktop) {
      setCookieOpen(true);
    }
    setAvatarFailed(false);
  }, [ytMusicSignedIn, ytMusicAccount?.avatarUrl, isDesktop]);

  useEffect(() => {
    if (open && cookieOpen && !ytMusicSignedIn) {
      cookieInputRef.current?.focus();
    }
  }, [open, cookieOpen, ytMusicSignedIn]);

  if (!open) return null;

  const handleSyncLibrary = async (silentError = false) => {
    if (syncing) return;
    setSyncing(true);
    if (!silentError) setAuthError(null);
    try {
      const sync = await syncYtMusicAccountLibrary();
      const { addedLikes, syncedPlaylists } = mergeYtMusicLibrary(sync);
      setSyncNotice(
        addedLikes > 0
          ? `Added ${addedLikes} new liked ${addedLikes === 1 ? "song" : "songs"} and synced ${syncedPlaylists} ${syncedPlaylists === 1 ? "playlist" : "playlists"}.`
          : `Library is up to date (${syncedPlaylists} synced ${syncedPlaylists === 1 ? "playlist" : "playlists"}).`,
      );
    } catch (err) {
      if (!silentError) {
        setAuthError(err instanceof Error ? err.message : "Failed to sync YouTube Music library.");
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleGoogleWindowLogin = async () => {
    setAuthError(null);
    setSyncNotice(null);
    if (!isDesktop) {
      setCookieOpen(true);
      return;
    }
    setAuthBusy(true);
    try {
      const opened = await openYtMusicLoginWindow();
      if (opened) {
        setLoginWaiting(true);
        return;
      }
      setCookieOpen(true);
    } catch {
      setCookieOpen(true);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleConnectCookie = async (e: FormEvent) => {
    e.preventDefault();
    const raw = cookieDraft.trim();
    if (!raw || authBusy) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const status = await setYtMusicCookieAuth(raw);
      setYtMusicAuth(status.signedIn, status.account ?? null);
      void queryClient.invalidateQueries({ queryKey: ["home-feed"] });
      setCookieDraft("");
      setLoginWaiting(false);
      if (status.signedIn) {
        void handleSyncLibrary(true);
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Failed to connect YouTube Music session.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (authBusy || syncing) return;
    setAuthBusy(true);
    setAuthError(null);
    setSyncNotice(null);
    try {
      await logoutYtMusic();
      setYtMusicAuth(false, null);
      void queryClient.invalidateQueries({ queryKey: ["home-feed"] });
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="muze-account-title"
      data-no-drag="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          setOpen(false);
        }
      }}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4"
    >
      <div className="relative flex w-full max-w-[432px] flex-col gap-6 rounded-2xl border border-[var(--panel-edge)] bg-[var(--panel-solid)] p-6 text-[var(--text-primary)] shadow-[var(--glass-shadow)]">
        {ytMusicSignedIn ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <span
                id="muze-account-title"
                className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]"
              >
                YouTube Music Account
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close account dialog"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-4">
              {ytMusicAccount?.avatarUrl && !avatarFailed ? (
                <img
                  src={ytMusicAccount.avatarUrl}
                  alt={ytMusicAccount.name}
                  width={56}
                  height={56}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="muze-cover-edge h-14 w-14 shrink-0 rounded-full object-cover"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="muze-groove flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-lg font-bold text-[var(--text-primary)]"
                >
                  {(ytMusicAccount?.name?.[0] ?? "Y").toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]">
                  {ytMusicAccount?.name || "YouTube Music"}
                </div>
                {ytMusicAccount?.handle && (
                  <div className="truncate text-[13px] text-[var(--text-secondary)]">
                    {ytMusicAccount.handle}
                  </div>
                )}
                <div className="mt-0.5 text-xs font-medium text-[var(--primary)]">
                  High &amp; Hi-Fi audio unlocked
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-1 text-[13px] text-[var(--text-secondary)]">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular-nums">
                <span>
                  <strong className="font-semibold text-[var(--text-primary)]">{likedCount}</strong> liked{" "}
                  {likedCount === 1 ? "song" : "songs"}
                </span>
                <span>
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {syncedPlaylistCount}
                  </strong>{" "}
                  synced {syncedPlaylistCount === 1 ? "playlist" : "playlists"}
                </span>
                <span className="text-xs">{formatLastSynced(ytMusicLastSyncedAt)}</span>
              </div>
              {syncNotice && (
                <div role="status" className="text-xs font-medium text-[var(--primary)]">
                  {syncNotice}
                </div>
              )}
              {authError && (
                <div role="alert" className="text-xs font-medium text-[var(--primary)]">
                  {authError}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-3">
              <button
                type="button"
                disabled={syncing || authBusy}
                onClick={() => void handleSyncLibrary()}
                className="muze-btn-primary flex h-10 w-full items-center justify-center gap-2 rounded-full text-[13px] font-semibold"
              >
                <RefreshIcon className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                <span>{syncing ? "Syncing library..." : "Sync library now"}</span>
              </button>

              <div className="flex items-center justify-between px-1 text-[13px] font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    navigate("/library");
                  }}
                  className="text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                >
                  Open library
                </button>
                <button
                  type="button"
                  disabled={authBusy || syncing}
                  onClick={() => void handleSignOut()}
                  className="text-[var(--text-secondary)] transition-colors hover:text-[var(--primary)] disabled:opacity-50"
                >
                  {authBusy ? "Signing out..." : "Sign out"}
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/muze-logo.svg"
                  alt=""
                  width={36}
                  height={36}
                  draggable={false}
                  className="muze-cover-edge h-9 w-9 shrink-0 rounded-lg object-cover"
                />
                <div>
                  <h2
                    id="muze-account-title"
                    className="text-[18px] font-bold tracking-[-0.02em] text-[var(--text-primary)]"
                  >
                    Connect YouTube Music
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Optional on-device account sync
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close sign-in dialog"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col gap-3.5">
              <div className="flex items-start gap-3">
                <HeadphonesLyricsIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary)]" />
                <div className="text-[13px]">
                  <div className="font-semibold text-[var(--text-primary)]">
                    High &amp; Hi-Fi audio
                  </div>
                  <div className="text-[var(--text-secondary)]">
                    Unlock 160 kbps and 256 kbps adaptive Opus and AAC streaming.
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <LibraryIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary)]" />
                <div className="text-[13px]">
                  <div className="font-semibold text-[var(--text-primary)]">
                    Liked songs &amp; playlists
                  </div>
                  <div className="text-[var(--text-secondary)]">
                    Import your YouTube Music library without overwriting local playlists.
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <LockIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary)]" />
                <div className="text-[13px]">
                  <div className="font-semibold text-[var(--text-primary)]">
                    Private on this PC
                  </div>
                  <div className="text-[var(--text-secondary)]">
                    Sign in directly on Google. Session cookies stay strictly on your device.
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              {isDesktop && (
                <>
                  {loginWaiting && (
                    <p role="status" className="text-xs font-medium text-[var(--primary)]">
                      Complete sign-in in the YouTube Music window. Muze connects automatically once redirected.
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handleGoogleWindowLogin()}
                    className="muze-btn-primary flex h-11 w-full items-center justify-center rounded-full text-sm font-semibold"
                  >
                    {loginWaiting ? "Reopen Google sign-in window" : "Continue with Google"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError(null);
                      setCookieOpen((prev) => !prev);
                    }}
                    className="self-center text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                  >
                    {cookieOpen ? "Hide browser cookie input" : "Use browser cookie instead"}
                  </button>
                </>
              )}

              {cookieOpen && (
                <form onSubmit={(e) => void handleConnectCookie(e)} className="flex flex-col gap-2.5">
                  <input
                    ref={cookieInputRef}
                    type="password"
                    value={cookieDraft}
                    onChange={(e) => setCookieDraft(e.target.value)}
                    placeholder="Paste music.youtube.com Cookie header (SAPISID & SID)"
                    autoComplete="off"
                    spellCheck={false}
                    className="muze-groove w-full rounded-xl px-3.5 py-2.5 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70"
                  />
                  <button
                    type="submit"
                    disabled={authBusy || !cookieDraft.trim()}
                    className={`${
                      isDesktop
                        ? "h-9 rounded-full bg-[var(--bg-card-hover)] text-[13px] font-semibold text-[var(--text-primary)] transition-colors hover:text-[var(--primary)]"
                        : "muze-btn-primary h-10 rounded-full text-[13px] font-semibold"
                    } w-full`}
                  >
                    {authBusy ? "Connecting..." : "Connect with cookie"}
                  </button>
                  <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                    Open music.youtube.com in your browser, inspect any network request in DevTools, and copy the Cookie request header.
                  </p>
                </form>
              )}

              {authError && (
                <p role="alert" className="text-xs font-medium text-[var(--primary)]">
                  {authError}
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
