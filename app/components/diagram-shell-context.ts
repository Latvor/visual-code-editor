import { createContext, useContext } from "solid-js";

import type { DiagramElementDefinition } from "../lib/diagram-elements";

export type DiagramShellData = {
  elements: () => DiagramElementDefinition[];
  mermaidText: () => string | undefined;
  onNodeTap: (nodeId: string, kind: string, label: string) => void;
  onEdgeTap: (edgeId: string, kind: string, label: string) => void;
};

export const DiagramShellContext = createContext<{
  publish: (data: DiagramShellData) => void;
}>();

export function useDiagramShellContext() {
  const context = useContext(DiagramShellContext);
  if (!context) {
    throw new Error("DiagramShellContext is only available inside AppShell.");
  }
  return context;
}
