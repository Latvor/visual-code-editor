import type { Accessor } from "solid-js";

export type PromptSelectionItem = {
  id: string;
  kind: string;
  label: string;
};

export type GraphSelectionApi = {
  selectedNodes: Accessor<PromptSelectionItem[]>;
  toggleSelection: (nodeId: string) => void;
  clearSelection: () => void;
};
