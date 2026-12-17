/** Receives watcher events and refreshes the affected query families. */
import { createSignal, onCleanup, onMount, type Accessor } from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import { WATCHER_URL, eventsUrl } from "../watcher-url";

export type WatcherStatus = "connected" | "reconnecting" | "disconnected";

export type WatcherState = {
  status: Accessor<WatcherStatus>;
  lastInvalidation: Accessor<string | null>;
  refreshing: Accessor<boolean>;
};

function parseInvalidation(raw: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }

  if (parsed === null || typeof parsed !== "object") return;
  const { watchId, buildId, changedPath, eventType, timestamp } = parsed as Record<string, unknown>;
  if (
    typeof watchId !== "string" || !watchId ||
    typeof buildId !== "string" ||
    typeof changedPath !== "string" || !changedPath ||
    typeof eventType !== "string" || !eventType ||
    typeof timestamp !== "string"
  ) return;

  const match = /^build-([1-9]\d*)$/.exec(buildId);
  const build = Number(match?.[1]);
  const time = Date.parse(timestamp);
  if (!Number.isSafeInteger(build) || !Number.isFinite(time) || new Date(time).toISOString() !== timestamp) return;
  return { watchId, build, time, timestamp };
}

/** The stream id the watcher names in its `connected` event, or null. */
function parseStream(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    const stream = parsed && typeof parsed === "object" ? (parsed as { stream?: unknown }).stream : undefined;
    return typeof stream === "string" && stream.length > 0 ? stream : null;
  } catch {
    return null;
  }
}

export function useWatchSubscription(): WatcherState {
  const queryClient = useQueryClient();
  const [status, setStatus] = createSignal<WatcherStatus>("disconnected");
  const [lastInvalidation, setLastInvalidation] = createSignal<string | null>(null);
  const [refreshing, setRefreshing] = createSignal(false);

  onMount(() => {
    let eventSource: EventSource | undefined;
    let listeners: AbortController | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let wasConnected = false;
    let stream: string | null = null;
    let lastSeq = 0;
    const latestByWatch = new Map<string, { time: number; build: number }>();

    const disconnect = () => {
      listeners?.abort();
      eventSource?.close();
      listeners = undefined;
      eventSource = undefined;
    };

    const connect = () => {
      try {
        const source = new EventSource(eventsUrl(WATCHER_URL, stream && lastSeq > 0 ? { stream, seq: lastSeq } : null));
        eventSource = source;
        listeners = new AbortController();
        const options = { signal: listeners.signal };

        const refresh = (timestamp: string | null) => {
          if (timestamp) setLastInvalidation(timestamp);
          setRefreshing(true);
          if (refreshTimer) clearTimeout(refreshTimer);

          queryClient.invalidateQueries({ queryKey: ["workspace"] });
          queryClient.invalidateQueries({ queryKey: ["diagram"] });
          queryClient.invalidateQueries({ queryKey: ["detail"] });

          refreshTimer = setTimeout(() => setRefreshing(false), 2500);
        };

        source.addEventListener("workspace-invalidated", (event) => {
          const seq = Number(event.lastEventId);
          if (Number.isSafeInteger(seq) && seq > lastSeq) lastSeq = seq;
          const update = parseInvalidation(event.data);
          if (!update) return;

          // Build numbering can restart when the watcher service restarts.
          const latest = latestByWatch.get(update.watchId);
          if (latest && (update.time < latest.time ||
            (update.time === latest.time && update.build <= latest.build))) return;
          latestByWatch.set(update.watchId, update);
          refresh(update.timestamp);
        }, options);

        // More was missed than the watcher replays (or it restarted): refresh everything once.
        source.addEventListener("replay-truncated", () => refresh(null), options);

        source.addEventListener("connected", (event) => {
          const next = parseStream((event as MessageEvent).data);
          if (next && next !== stream) {
            stream = next;
            lastSeq = 0;
          }
        }, options);

        const connected = () => {
          wasConnected = true;
          setStatus("connected");
        };
        source.addEventListener("connected", connected, options);
        source.addEventListener("open", connected, options);
        source.addEventListener("error", () => {
          disconnect();
          setStatus(wasConnected ? "reconnecting" : "disconnected");
          reconnectTimer = setTimeout(connect, 5000);
        }, options);
      } catch {
        disconnect();
        setStatus("disconnected");
        reconnectTimer = setTimeout(connect, 5000);
      }
    };

    connect();

    onCleanup(() => {
      disconnect();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (refreshTimer) clearTimeout(refreshTimer);
    });
  });

  return { status, lastInvalidation, refreshing };
}
