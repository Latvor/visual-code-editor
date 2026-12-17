const DEFAULT_WATCHER_URL = "http://localhost:3001";

export const WATCHER_URL =
  typeof window !== "undefined"
    ? ((window as Window & typeof globalThis & { __WATCHER_URL?: string }).__WATCHER_URL ??
      DEFAULT_WATCHER_URL)
    : DEFAULT_WATCHER_URL;

/**
 * Where the stream is read from. A viewer that saw events before names the last
 * one and the stream it came from, so the watcher replays what it missed, within
 * its replay budget, rather than nothing.
 */
export function eventsUrl(base: string, resume: { stream: string; seq: number } | null): string {
  const url = `${base}/api/events`;
  if (!resume) return url;
  return `${url}?stream=${encodeURIComponent(resume.stream)}&after=${resume.seq}`;
}
