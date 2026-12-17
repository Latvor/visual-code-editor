import type { DiagramData } from "./diagram-elements";

export function isRecord(value: unknown): value is Record<string, unknown> {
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

export function isDiagramData(value: unknown): value is DiagramData {
  return isRecord(value) &&
    (value.edition === undefined || (typeof value.edition === "string" && !!value.edition.trim())) &&
    isView(value.organizational, ["clusters", "systems"]) &&
    isView(value.behavioral, ["lifecycles", "stages"]) &&
    (value.ui === undefined || isView(value.ui, ["screens"])) && isRecord(value.details);
}
