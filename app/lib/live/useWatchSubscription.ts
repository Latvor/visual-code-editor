/** Receives watcher events and refreshes the affected query families. */
import { createSignal, onCleanup, onMount, type Accessor } from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import { WATCHER_URL } from "../watcher-url";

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
    const latestByWatch = new Map<string, { time: number; build: number }>();

    const disconnect = () => {
      listeners?.abort();
      eventSource?.close();
      listeners = undefined;
      eventSource = undefined;
    };

    const connect = () => {
      try {
        const source = new EventSource(`${WATCHER_URL}/api/events`);
        eventSource = source;
        listeners = new AbortController();
        const options = { signal: listeners.signal };

        source.addEventListener("workspace-invalidated", (event) => {
          const update = parseInvalidation(event.data);
          if (!update) return;

          // Build numbering can restart when the watcher service restarts.
          const latest = latestByWatch.get(update.watchId);
          if (latest && (update.time < latest.time ||
            (update.time === latest.time && update.build <= latest.build))) return;
          latestByWatch.set(update.watchId, update);

          setLastInvalidation(update.timestamp);
          setRefreshing(true);
          if (refreshTimer) clearTimeout(refreshTimer);

          queryClient.invalidateQueries({ queryKey: ["workspace"] });
          queryClient.invalidateQueries({ queryKey: ["diagram"] });
          queryClient.invalidateQueries({ queryKey: ["detail"] });

          refreshTimer = setTimeout(() => setRefreshing(false), 2500);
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
