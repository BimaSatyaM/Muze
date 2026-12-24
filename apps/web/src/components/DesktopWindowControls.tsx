import { useEffect, useState } from "react";

interface TauriInternals {
  invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

interface DesktopGlobals {
  __TAURI_INTERNALS__?: TauriInternals;
  __MUZE_DESKTOP_PORT__?: number;
  __MUZE_PLATFORM__?: string;
}

export function isAndroidShell(): boolean {
  const g = globalThis as typeof globalThis & DesktopGlobals;
  if (g.__MUZE_PLATFORM__ === "android") return true;
  if (typeof navigator !== "undefined" && /android/i.test(navigator.userAgent)) {
    return (
      typeof g.__TAURI_INTERNALS__?.invoke === "function" ||
      typeof g.__MUZE_DESKTOP_PORT__ === "number"
    );
  }
  return false;
}

export function isTauriDesktopWindow(): boolean {
  if (isAndroidShell()) return false;
  const g = globalThis as typeof globalThis & DesktopGlobals;
  return typeof g.__TAURI_INTERNALS__?.invoke === "function" || typeof g.__MUZE_DESKTOP_PORT__ === "number";
}

function invokeWindowCommand<T = void>(cmd: string): Promise<T | undefined> {
  const invoke = (globalThis as typeof globalThis & DesktopGlobals).__TAURI_INTERNALS__?.invoke;
  if (typeof invoke !== "function") return Promise.resolve(undefined);
  return invoke(`plugin:window|${cmd}`, { label: "main" }) as Promise<T>;
}

export function DesktopWindowControls() {
  const [maximized, setMaximized] = useState(false);
  const desktop = isTauriDesktopWindow();

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    const syncMaximized = () => {
      void invokeWindowCommand<boolean>("is_maximized")
        .then((val) => {
          if (!cancelled && typeof val === "boolean") {
            setMaximized(val);
          }
        })
        .catch(() => {});
    };

    syncMaximized();
    window.addEventListener("resize", syncMaximized);

    const onTopAreaMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || (e.detail !== 1 && e.detail !== 2)) return;
      if (e.clientY > 44 || e.clientX >= window.innerWidth - 132) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      const mainEl = target.closest("main");
      if (mainEl && mainEl.scrollTop > 8) return;
      if (
        target.closest(
          'button, a, input, select, textarea, label, summary, form, aside, h1, h2, p, [role="button"], [role="combobox"], [role="listbox"], [role="menuitem"], [role="tab"], [role="switch"], [data-tauri-drag-region], [data-no-drag]',
        )
      ) {
        return;
      }
      e.preventDefault();
      if (e.detail === 2) {
        void invokeWindowCommand("internal_toggle_maximize").then(() => syncMaximized());
      } else {
        void invokeWindowCommand("start_dragging");
      }
    };

    document.addEventListener("mousedown", onTopAreaMouseDown);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", syncMaximized);
      document.removeEventListener("mousedown", onTopAreaMouseDown);
    };
  }, [desktop]);

  if (!desktop) return null;

  return (
    <>
      <div
        data-tauri-drag-region
        aria-hidden="true"
        className="fixed top-0 right-[132px] left-0 z-[55] h-3.5 select-none"
      />
      <div
        role="group"
        aria-label="Window controls"
        className="fixed top-0 right-0 z-[70] flex h-8 select-none items-stretch"
      >
        <button
          type="button"
          tabIndex={-1}
          onClick={() => void invokeWindowCommand("minimize")}
          aria-label="Minimize window"
          title="Minimize"
          className="flex h-8 w-11 items-center justify-center text-[var(--text-secondary)] transition-colors hover:bg-[var(--raise)] hover:text-[var(--text-primary)] focus:outline-none"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
            <path d="M1 5H9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </button>

        <button
          type="button"
          tabIndex={-1}
          onClick={() => {
            void invokeWindowCommand("toggle_maximize").then(() =>
              invokeWindowCommand<boolean>("is_maximized").then((val) => {
                if (typeof val === "boolean") setMaximized(val);
              }),
            );
          }}
          aria-label={maximized ? "Restore window" : "Maximize window"}
          title={maximized ? "Restore" : "Maximize"}
          className="flex h-8 w-11 items-center justify-center text-[var(--text-secondary)] transition-colors hover:bg-[var(--raise)] hover:text-[var(--text-primary)] focus:outline-none"
        >
          {maximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <rect x="1.2" y="2.8" width="6" height="6" rx="0.8" stroke="currentColor" strokeWidth="1.15" />
              <path
                d="M2.8 2.8V1.8C2.8 1.358 3.158 1 3.6 1H8.2C8.642 1 9 1.358 9 1.8V6.4C9 6.842 8.642 7.2 8.2 7.2H7.2"
                stroke="currentColor"
                strokeWidth="1.15"
              />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <rect x="1.25" y="1.25" width="7.5" height="7.5" rx="1" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          )}
        </button>

        <button
          type="button"
          tabIndex={-1}
          onClick={() => void invokeWindowCommand("close")}
          aria-label="Close window"
          title="Close"
          className="flex h-8 w-11 items-center justify-center text-[var(--text-secondary)] transition-colors hover:bg-[#e81123] hover:text-white focus:outline-none"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
            <path d="M1.5 1.5L8.5 8.5M8.5 1.5L1.5 8.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </>
  );
}
