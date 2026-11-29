const DEFAULT_WATCHER_URL = "http://localhost:3001";

export const WATCHER_URL =
  typeof window !== "undefined"
    ? ((window as Window & typeof globalThis & { __WATCHER_URL?: string }).__WATCHER_URL ??
      DEFAULT_WATCHER_URL)
    : DEFAULT_WATCHER_URL;
