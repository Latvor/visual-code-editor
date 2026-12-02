import { createQuery, replaceEqualDeep } from "@tanstack/solid-query";
import type { DiagramData } from "./diagram-elements";
import { isDiagramData } from "./diagram-payload";
import { WATCHER_URL } from "./watcher-url";

export class DiagramUnavailable extends Error {
  constructor() {
    super("The bound diagram graph is unavailable.");
  }
}

export async function fetchDiagramData(signal?: AbortSignal): Promise<DiagramData> {
  const response = await fetch(`${WATCHER_URL}/api/diagram`, { signal });
  if (response.status === 503) throw new DiagramUnavailable();
  if (!response.ok) {
    throw new Error(`Failed to fetch diagram data: ${response.status}`);
  }

  const data: unknown = await response.json();
  if (!isDiagramData(data)) {
    throw new Error("Invalid diagram data");
  }
  return data;
}

export function useDiagramData() {
  return createQuery(() => ({
    queryKey: ["diagram"],
    queryFn: async ({ client, queryKey, signal }) => {
      const next = await fetchDiagramData(signal);
      // A file notification can leave the diagram unchanged. Reuse its identity
      // so DiagramView keeps the rendered graph on a successful no-op refresh.
      return replaceEqualDeep(client.getQueryData<DiagramData>(queryKey), next);
    },
    staleTime: 30_000,
    refetchInterval: ({ state }) => state.data?.edition || state.error instanceof DiagramUnavailable ? 5_000 : false,
  }));
}
