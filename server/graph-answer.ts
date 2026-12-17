import type { DiagramData } from "../app/lib/diagram-elements";
import { diagramEntities, diagramLinks } from "../app/lib/code-canvas/diagram-field";
import { isRecord } from "../app/lib/diagram-payload";
import { diagramEdition } from "./diagram-source";

const terms = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export function graphAnswer(data: DiagramData, request: unknown) {
  const edition = diagramEdition(data);
  const result = (response: string) => ({ edition, response: `${response}\n\nGraph edition ${edition}` });
  if (!isRecord(request) || typeof request.prompt !== "string" || !request.prompt.trim()) {
    return result("Enter a question about the selected graph evidence.");
  }
  if (typeof request.edition === "string" && request.edition !== edition) {
    return result("The selected graph edition has changed. Refresh the diagram and ask again.");
  }

  const ids = new Set((Array.isArray(request.selection) ? request.selection : [])
    .filter(isRecord).map((item) => item.id).filter((id): id is string => typeof id === "string"));
  const entities = new Map(diagramEntities(data).map((entity) => [entity.id, entity]));
  const labelOf = (id: string) => entities.get(id)?.label ?? id;
  const selection = [...ids].filter((id) => entities.has(id));
  if (!selection.length || selection.length !== ids.size) {
    return result("Graph evidence is unavailable for the requested selection.");
  }

  const question = request.prompt.trim();
  const query = terms(question).join(" ");
  const mentioned = selection.filter((id) => [id, labelOf(id)].some((name) =>
    ` ${query} `.includes(` ${terms(name).join(" ")} `),
  ));
  const focus = new Set(mentioned.length ? mentioned : selection);
  const interrogative = /^(?:what|which|who)\b/i.test(question);
  const outgoing = interrogative && /\b(?:does|do)\b/i.test(question);
  const incoming = interrogative && !outgoing && mentioned.length > 0 && !/\b(?:is|are|was|were)\b/i.test(question);
  const names = [...focus].map(labelOf).join(", ");
  const links = diagramLinks(data, true).filter(({ from, to }) =>
    (outgoing ? focus.has(from) : incoming ? focus.has(to) : focus.has(from) || focus.has(to)),
  );
  const words = new Set(terms(question));
  const evidence = new Map<string, number>();
  const add = (line: string, searchText: string) => {
    const score = [...new Set(terms(searchText))].filter((word) => words.has(word)).length;
    evidence.set(line, Math.max(evidence.get(line) ?? 0, score));
  };
  for (const { from, to, label } of links) {
    add(`${labelOf(from)} → ${labelOf(to)}${label ? ` (${label})` : ""}`, `${labelOf(from)} ${labelOf(to)} ${label ?? ""}`);
  }
  if (!outgoing && !incoming) {
    for (const id of focus) {
      const description = data.details[id]?.description;
      if (typeof description === "string" && description.trim()) add(`${labelOf(id)}: ${description}`, description);
    }
  }
  const direction = outgoing ? "Outgoing edges" : incoming ? "Incoming edges" : "Graph evidence";
  const ordered = [...evidence].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([line]) => line);
  if (!ordered.length) return result(`No ${direction.toLowerCase()} recorded for ${names}.`);
  return result(`${direction} for ${names}\n${ordered.join("\n")}`);
}
