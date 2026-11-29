import { createQuery } from "@tanstack/solid-query";
import type { DiagramData } from "./diagram-elements";
import { WATCHER_URL } from "./watcher-url";

export async function fetchDiagramData(): Promise<DiagramData> {
  const response = await fetch(`${WATCHER_URL}/api/diagram`);
  if (!response.ok) {
    throw new Error(`Failed to fetch diagram data: ${response.status}`);
  }
  return response.json();
}

export function useDiagramData() {
  return createQuery(() => ({
    queryKey: ["diagram"],
    queryFn: fetchDiagramData,
    staleTime: 30_000,
  }));
}
