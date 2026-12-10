import { normalizeYtMusicCookie } from "./types.ts";

export type EngineFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

let customFetch: EngineFetch | null = null;
let useServerHeaders = false;
let engineCookie: string | undefined;

export class UnrestrictedHeaders {
  private map = new Map<string, { name: string; value: string }>();

  constructor(init?: HeadersInit | UnrestrictedHeaders) {
    if (!init) return;
    if (init instanceof UnrestrictedHeaders) {
      for (const [name, value] of init.entries()) {
        this.set(name, value);
      }
    } else if (typeof Headers !== "undefined" && init instanceof Headers) {
      init.forEach((value, name) => this.set(name, value));
    } else if (Array.isArray(init)) {
      for (const [name, value] of init) {
        this.append(name, value);
      }
    } else {
      for (const [name, value] of Object.entries(init)) {
        if (value !== undefined) this.set(name, String(value));
      }
    }
  }

  append(name: string, value: string): void {
    const key = name.toLowerCase();
    const prev = this.map.get(key);
    this.map.set(key, {
      name: prev?.name ?? name,
      value: prev ? `${prev.value}, ${value}` : String(value),
    });
  }

  set(name: string, value: string): void {
    this.map.set(name.toLowerCase(), { name, value: String(value) });
  }

  get(name: string): string | null {
    return this.map.get(name.toLowerCase())?.value ?? null;
  }

  has(name: string): boolean {
    return this.map.has(name.toLowerCase());
  }

  delete(name: string): void {
    this.map.delete(name.toLowerCase());
  }

  forEach(cb: (value: string, key: string, parent: this) => void): void {
    for (const [key, entry] of this.map) {
      cb(entry.value, key, this);
    }
  }

  *entries(): IterableIterator<[string, string]> {
    for (const [key, entry] of this.map) {
      yield [key, entry.value];
    }
  }

  *keys(): IterableIterator<string> {
    for (const key of this.map.keys()) {
      yield key;
    }
  }

  *values(): IterableIterator<string> {
    for (const entry of this.map.values()) {
      yield entry.value;
    }
  }

  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.entries();
  }
}

export function configureMuzeEngine(options: {
  fetch?: EngineFetch;
  serverHeaders?: boolean;
}): void {
  if (options.fetch) {
    customFetch = options.fetch;
  }
  if (options.serverHeaders !== undefined) {
    useServerHeaders = options.serverHeaders;
  }
}

export function getCustomEngineFetch(): EngineFetch | undefined {
  return customFetch ?? undefined;
}

export function engineFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return (customFetch ?? globalThis.fetch)(input, init);
}

export function shouldUseServerHeaders(): boolean {
  return useServerHeaders;
}

export function setEngineCookie(cookie: string | null | undefined): boolean {
  const next = normalizeYtMusicCookie(cookie) ?? undefined;
  if (next === engineCookie) return false;
  engineCookie = next;
  return true;
}

export function getEngineCookie(): string | undefined {
  return engineCookie;
}
