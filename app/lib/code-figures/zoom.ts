// Bi-directional zoom between a figure and the code it stands for.
//
// Zooming in goes from a drawn element to its exact AST symbol and span: the
// element's own anchor, or (for a region or capability with no source of its
// own) the anchored elements nested under it. Zooming out goes from a place in
// the source (repository, path, line, optional column) to every figure element
// whose anchor covers it, innermost span first, and the figure's own nesting
// above the innermost one. Both directions are pure lookups over the figure,
// so they give the same answer for the same figure every time.

import { byCodePoint } from "../code-canvas/canonical";
import { elementById, type ArtifactAnchor, type ArtifactLinkedFigure, type FigureElement, type FigureRole } from "./figure";
import { spanContains, spanSize } from "./symbol-index";

export type ZoomIn = {
  element: FigureElement;
  /** The exact source, when the element has one. */
  anchor: ArtifactAnchor | null;
  /** The figure's nesting from its outermost region down to the element. */
  chain: FigureElement[];
  /** Anchored elements nested under it, outermost first, when it has no source of its own. */
  members: FigureElement[];
};

export type SourcePlace = { repository: string; path: string; line: number; column?: number };

export type ZoomOut = {
  /** Anchored elements covering the place, innermost first. */
  hits: FigureElement[];
  /** The innermost hit and the elements it nests in, innermost first. */
  chain: FigureElement[];
};

const ROLE_ORDER: Record<FigureRole, number> = { step: 0, edge: 1, node: 2, finding: 3, region: 4 };

function chainOf(byId: ReadonlyMap<string, FigureElement>, element: FigureElement): FigureElement[] {
  const chain: FigureElement[] = [];
  let at: FigureElement | undefined = element;
  while (at) {
    chain.push(at);
    at = at.parent === null ? undefined : byId.get(at.parent);
  }
  return chain;
}

function descendants(figure: ArtifactLinkedFigure, id: string): FigureElement[] {
  const children = new Map<string, FigureElement[]>();
  for (const element of figure.elements) {
    if (element.parent === null) continue;
    children.set(element.parent, [...(children.get(element.parent) ?? []), element]);
  }
  const out: FigureElement[] = [];
  const queue = [...(children.get(id) ?? [])];
  while (queue.length > 0) {
    const next = queue.shift()!;
    out.push(next);
    queue.push(...(children.get(next.id) ?? []));
  }
  return out;
}

/** From a drawn element to the exact source it stands for. Null when the figure has no such element. */
export function zoomIn(figure: ArtifactLinkedFigure, id: string): ZoomIn | null {
  const byId = elementById(figure);
  const element = byId.get(id);
  if (!element) return null;
  let members: FigureElement[] = [];
  if (!element.anchor) {
    // An edge with no source of its own stands for its two ends.
    const ends = [element.from, element.to].flatMap((end) => (end && byId.get(end)?.anchor ? [byId.get(end)!] : []));
    members = ends.length > 0 ? ends : descendants(figure, id).filter((member) => member.anchor !== null);
  }
  return { element, anchor: element.anchor, chain: chainOf(byId, element).reverse(), members };
}

function covers(anchor: ArtifactAnchor, place: SourcePlace): boolean {
  return anchor.repository === place.repository && anchor.path === place.path && spanContains(anchor.lines, anchor.columns, place.line, place.column);
}

/** From a place in the source to every element whose anchor covers it, innermost first. */
export function zoomOut(figure: ArtifactLinkedFigure, place: SourcePlace): ZoomOut {
  const hits = figure.elements
    .filter((element) => element.anchor !== null && covers(element.anchor, place))
    .sort(
      (a, b) =>
        spanSize(a.anchor!.lines, a.anchor!.columns) - spanSize(b.anchor!.lines, b.anchor!.columns) ||
        ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
        byCodePoint(a.id, b.id),
    );
  const innermost = hits[0];
  return { hits, chain: innermost ? chainOf(elementById(figure), innermost) : [] };
}

/** Every anchored place a figure draws in one file, for marking the gutter of a source view. */
export function anchoredLines(figure: ArtifactLinkedFigure, repository: string, path: string): Map<number, FigureElement[]> {
  const lines = new Map<number, FigureElement[]>();
  for (const element of figure.elements) {
    const anchor = element.anchor;
    if (!anchor || anchor.repository !== repository || anchor.path !== path) continue;
    for (let line = anchor.lines[0]; line <= anchor.lines[1]; line += 1) lines.set(line, [...(lines.get(line) ?? []), element]);
  }
  return lines;
}
