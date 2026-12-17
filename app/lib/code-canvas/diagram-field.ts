// The editor's diagram payload read as what the Code domain and the canvas
// guide need: one entity per detail record with the container it is drawn
// in, and every dependency the diagram draws between them.

import type { DiagramData, DiagramElementDefinition } from "../diagram-elements";
import type { DiagramEntity } from "./atlas";
import type { CodeLink } from "./islands";

const text = (value: unknown) => (typeof value === "string" && value ? value : null);

/** One entity per detail record: its first code block as evidence, its nearest known container as its parent. */
export function diagramEntities(data: DiagramData | undefined): DiagramEntity[] {
  if (!data) return [];
  return Object.entries(data.details ?? {}).map(([id, detail]) => {
    const block = data.code?.byEntity[id]?.map((ref) => data.code?.blocks[ref]).find((item) => item !== undefined);
    // The nearest container the diagram actually knows: a module, else a system, else a cluster.
    const parent =
      [text(detail.moduleId), text(detail.systemId), text(data.organizational?.systems?.[id]?.clusterId)].find(
        (candidate) => candidate !== null && candidate !== id && candidate in data.details,
      ) ?? null;
    return { id, label: detail.label, kind: detail.kind, evidence: block?.path ?? null, parent };
  });
}

function slices(data: DiagramData): { elements: DiagramElementDefinition[] }[] {
  const out: { elements: DiagramElementDefinition[] }[] = [];
  const add = (slice: unknown) => {
    const elements = (slice as { elements?: unknown } | undefined)?.elements;
    if (Array.isArray(elements)) out.push({ elements: elements as DiagramElementDefinition[] });
  };
  add(data.organizational?.root);
  for (const slice of Object.values(data.organizational?.clusters ?? {})) add(slice);
  for (const slice of Object.values(data.organizational?.systems ?? {})) add(slice);
  add(data.behavioral?.root);
  for (const slice of Object.values(data.behavioral?.lifecycles ?? {})) add(slice);
  for (const slice of Object.values(data.behavioral?.stages ?? {})) add(slice);
  return out;
}

/** Every link the diagram draws, read as "source rests on target", once each. */
export function diagramLinks(data: DiagramData | undefined, useKindAsLabel = false): CodeLink[] {
  if (!data) return [];
  const seen = new Set<string>();
  const links: CodeLink[] = [];
  for (const slice of slices(data)) {
    for (const element of slice.elements) {
      const from = text(element.data?.source);
      const to = text(element.data?.target);
      if (!from || !to) continue;
      const key = `${from}\u0000${to}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const label = text(element.data?.label) ?? (useKindAsLabel ? text(element.data?.kind) : null);
      links.push({ from, to, label: label ?? undefined });
    }
  }
  return links;
}
