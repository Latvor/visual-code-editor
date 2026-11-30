import { createQuery, replaceEqualDeep } from "@tanstack/solid-query";
import type { DiagramData } from "./diagram-elements";
import { WATCHER_URL } from "./watcher-url";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSlice(value: unknown): boolean {
  return isRecord(value) &&
    (value.label === undefined || typeof value.label === "string") &&
    (value.mermaid === undefined || typeof value.mermaid === "string") &&
    Array.isArray(value.elements) &&
    value.elements.every((element: unknown) => isRecord(element) &&
      (element.data === undefined || isRecord(element.data)));
}

function isView(value: unknown, sections: string[]): boolean {
  return isRecord(value) && isSlice(value.root) && sections.every((name) => {
    const slices = value[name];
    return isRecord(slices) && Object.values(slices).every(isSlice);
  });
}

export async function fetchDiagramData(signal?: AbortSignal): Promise<DiagramData> {
  const response = await fetch(`${WATCHER_URL}/api/diagram`, { signal });
  if (!response.ok) {
    throw new Error(`Failed to fetch diagram data: ${response.status}`);
  }

  const data: unknown = await response.json();
  if (!isRecord(data) ||
    !isView(data.organizational, ["clusters", "systems"]) ||
    !isView(data.behavioral, ["lifecycles", "stages"]) ||
    (data.ui !== undefined && !isView(data.ui, ["screens"])) ||
    !isRecord(data.details)) {
    throw new Error("Invalid diagram data");
  }
  return data as DiagramData;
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
  }));
}
