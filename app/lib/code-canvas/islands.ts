// The Code canvas at four scales, read the way the Latvor Atlas canvas guide
// reads the work (managed-ai-coordination `canvasGuide.ts`, carried byte for
// byte in `../domain-canvas/host`):
//
//   L0  every workspace, as broad islands
//   L1  one workspace's domain islands
//   L2  a round up close: the files and symbols inside an island
//   L3  a piece up close
//
// L0 and L1 carry only islands: a Code mark sits on the outermost thing on
// screen that holds code, and rolls up what is inside it. The fine-grained
// marks (one per file or symbol) are kept for L2 and L3, so the far views stay
// a map rather than a scatter of dots.
//
// A piece is done only when something verified it (a passing test run or a
// passing walk with nothing left open). A piece nothing was read about is
// `unknown`, never quietly done: no signal is not a pass.
//
// Islands follow the diagram's containment, which answers "which container
// owns this piece". The semantic neighbourhoods beside them answer "which
// evidence coheres": they are computed over the pieces' versioned native
// information ids and the typed relations between them, so renaming or
// regrouping a container leaves them where they are.
//
// The same reading answers intent-bar questions. A question about a goal or a
// hold-up goes to the host's own `guideFor`, over a field graph the editor
// builds from the diagram: containers are goals, everything else is a piece,
// a failing piece is stuck, what depends on it is held up (waiting), and a
// piece changing now is moving. The answer is then placed on whatever the
// diagram on screen draws, so a file that is not drawn lights its container.
//
// Everything here is a pure read of its inputs, and names nothing about any
// one deployment: workspaces, islands and pieces are whatever the diagram's
// own containment says they are.

import {
  DRILL_MIN_RATIO,
  GUIDE_MAX_RATIO,
  guideFor,
  readQuestion,
  zoomLevelOf,
  type CanvasGuide,
  type GuideDrill,
  type GuideKind,
  type GuideWorkspace,
  type ZoomLevel,
} from "../domain-canvas/host/features/atlas/canvasGuide";
import {
  countField,
  countWords,
  type FieldEdge,
  type FieldGraph,
  type FieldNode,
  type NodeState,
} from "../domain-canvas/host/features/field/fieldGraph";
import type { FieldLayout, IslandLayout, MarkLayout } from "../domain-canvas/host/features/field/shapes";
import type { CanvasObjectDescriptor, DiagramEntity } from "./atlas";
import { diagramInformation, informationOf, type InformationRef } from "./information";
import type { CodeCanvasModel } from "./model";
import type { NeighborhoodInput, NeighborhoodRecord, NeighborhoodRelation, NeighborhoodState } from "./neighborhoods";
import { countVerification, verificationOf, verificationWords } from "./verification";

import {
  RUNGS,
  RUNG_BUDGETS,
  RUNG_WORDS,
  Z3_ENTRY_RATIO,
  Z3_EXIT_RATIO,
  rungFromZoomLevel,
  rungOf,
  stepRung,
  type Rung,
} from "../artifact-zoom/rungs";

// The editor reaches the host's guide only through this module.
export {
  DRILL_MIN_RATIO,
  GUIDE_MAX_RATIO,
  RUNGS,
  RUNG_BUDGETS,
  RUNG_WORDS,
  Z3_ENTRY_RATIO,
  Z3_EXIT_RATIO,
  readQuestion,
  rungFromZoomLevel,
  rungOf,
  stepRung,
  zoomLevelOf,
  type CanvasGuide,
  type GuideDrill,
  type GuideKind,
  type GuideWorkspace,
  type Rung,
  type ZoomLevel,
};

// ------------------------------------------------------------------ scales

/** What each scale shows, in the words the host's answer card uses. */
export const SCALE_WORDS: Record<ZoomLevel, string> = {
  L0: "All workspaces",
  L1: "This workspace",
  L2: "A round, up close",
  L3: "A piece, up close",
};

/** L0 and L1 are the big picture: islands only. */
export function isBroad(level: ZoomLevel): boolean {
  return level === "L0" || level === "L1";
}

/** The deepest zoom a guide frames on its own: under the round threshold, so it stays at L1. */
export function guideMaxZoom(fitK: number): number {
  return fitK * GUIDE_MAX_RATIO;
}

/** The least zoom a drill-down reaches, past the round threshold, so it lands at L2 or L3. */
export function drillMinZoom(fitK: number): number {
  return fitK * DRILL_MIN_RATIO;
}

/** A node as the diagram on screen draws it: its id and the node it is drawn inside. */
export type ScreenNode = { id: string; parent?: string | null };

/**
 * The nodes that carry a Code mark at a scale. At L0 and L1 a mark sits only
 * on the outermost node on screen that holds code (its island), so nothing
 * inside an island adds a mark of its own. At L2 and L3 the fine marks come
 * back: every node that holds code, except an area drawn open around nodes
 * that already show their own.
 */
export function markedNodes(
  nodes: readonly ScreenNode[],
  objectFor: (id: string) => Pick<CanvasObjectDescriptor, "kind"> | undefined,
  level: ZoomLevel,
): Set<string> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const open = new Set(nodes.flatMap((node) => (node.parent && byId.has(node.parent) ? [node.parent] : [])));
  const marked = new Set<string>();
  if (!isBroad(level)) {
    for (const node of nodes) {
      const object = objectFor(node.id);
      if (object && !(object.kind === "area" && open.has(node.id))) marked.add(node.id);
    }
    return marked;
  }
  for (const node of nodes) {
    if (!objectFor(node.id)) continue;
    // Walk out to the outermost node on screen that still holds code.
    let island = node.id;
    const seen = new Set([island]);
    let parent = byId.get(island)?.parent ?? null;
    while (parent && byId.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      if (objectFor(parent)) island = parent;
      parent = byId.get(parent)?.parent ?? null;
    }
    marked.add(island);
  }
  return marked;
}

// ------------------------------------------------------------------ the code field

/** A dependency between two entities: `from` rests on `to` (an import, a call, a dispatch). */
export type CodeLink = { from: string; to: string; label?: string };

export type CodeFieldInput = {
  /** Every entity the diagram knows, each with the container it is drawn in. */
  entities: readonly DiagramEntity[];
  links: readonly CodeLink[];
  /** The measured code, or null when there is none to read. */
  model: CodeCanvasModel | null;
  /** Entities the current diff touches: changing now. */
  recent: readonly string[];
};

const CONTAINER_KINDS = new Set([
  "cluster",
  "system",
  "module-group",
  "lifecycle",
  "behavioral-lifecycle",
  "behavioral-lifecycle-group",
  "stage",
  "behavioral-stage",
]);
/** Entities that are themselves links, not places. */
const LINK_KINDS = new Set(["edge"]);

/** What the measured code says about each entity right now. */
function liveByEntity(model: CodeCanvasModel | null): Map<string, "stuck" | "moving"> {
  const out = new Map<string, "stuck" | "moving">();
  for (const asset of model?.assets ?? []) {
    const entity = asset.structure.entity;
    if (!entity) continue;
    if (asset.live === "failing") out.set(entity, "stuck");
    else if (asset.live !== "steady" && out.get(entity) !== "stuck") out.set(entity, "moving");
  }
  return out;
}

/** The entities that are places (not links), and which of them are pieces rather than containers. */
function placesOf(all: readonly DiagramEntity[]) {
  const entities = all.filter((entity) => !LINK_KINDS.has(entity.kind ?? ""));
  const ids = new Set(entities.map((entity) => entity.id));
  const parents = new Set(entities.flatMap((entity) => (entity.parent && ids.has(entity.parent) ? [entity.parent] : [])));
  const isContainer = (entity: DiagramEntity) => parents.has(entity.id) || CONTAINER_KINDS.has(entity.kind ?? "");
  const pieces = new Set(entities.filter((entity) => !isContainer(entity)).map((entity) => entity.id));
  return { entities, ids, pieces };
}

/**
 * The whole diagram as one field graph the host's guide reads. Containers
 * (anything another entity is drawn in) are goals; every other entity is a
 * piece. A failing piece is stuck; a piece changing now is moving; a piece
 * that rests on a stuck one, directly or through others, is held up
 * (waiting); a piece something verified is in use; any other piece is
 * unknown. Links between pieces become `depends` edges, so the guide walks
 * exactly the dependencies the diagram draws.
 */
export function codeFieldGraph(input: CodeFieldInput): FieldGraph {
  const { entities, ids, pieces } = placesOf(input.entities);

  const edges: FieldEdge[] = [];
  const seenEdge = new Set<string>();
  for (const link of input.links) {
    if (link.from === link.to || !pieces.has(link.from) || !pieces.has(link.to)) continue;
    const key = `${link.from}\u0000${link.to}`;
    if (seenEdge.has(key)) continue;
    seenEdge.add(key);
    edges.push({ from: link.from, to: link.to, kind: "depends", label: link.label ?? "depends on" });
  }

  const live = liveByEntity(input.model);
  const recent = new Set(input.recent);
  // Everything resting on a stuck piece, however far down the chain, is held up by it.
  const restingOn = new Map<string, string[]>();
  for (const edge of edges) restingOn.set(edge.to, [...(restingOn.get(edge.to) ?? []), edge.from]);
  const held = new Set<string>();
  const queue = [...pieces].filter((id) => live.get(id) === "stuck");
  while (queue.length > 0) {
    const at = queue.shift() as string;
    for (const next of restingOn.get(at) ?? []) {
      if (held.has(next)) continue;
      held.add(next);
      queue.push(next);
    }
  }

  const stateOf = (id: string): NodeState => {
    if (!pieces.has(id)) return "quiet";
    if (live.get(id) === "stuck") return "stuck";
    if (live.get(id) === "moving" || recent.has(id)) return "moving";
    if (held.has(id)) return "waiting";
    // Only evidence makes a piece done; with none read it is unknown, not green.
    return verificationOf(input.model?.verification, id).state === "verified" ? "done" : "unknown";
  };

  const nodes: FieldNode[] = entities.map((entity) => {
    const state = stateOf(entity.id);
    return {
      id: entity.id,
      kind: pieces.has(entity.id) ? "artifact" : "goal",
      title: entity.label || entity.id,
      state,
      rung: state === "done" ? "in_use" : null,
      owner: null,
      agent: null,
      goal: entity.parent && ids.has(entity.parent) ? entity.parent : null,
      wave: null,
      since: null,
      evidence: entity.evidence ?? null,
    };
  });
  return { nodes, edges, waves: [], unknowns: [], derived: false };
}

// ------------------------------------------------------------------ islands

/** One domain island: a container directly inside a workspace, or a workspace with loose pieces. */
export type CodeIsland = {
  id: string;
  title: string;
  workspace: string;
  pieces: readonly string[];
};

export type CodeIslands = {
  graph: FieldGraph;
  /** Every workspace (a container nothing contains), in diagram order. */
  workspaces: readonly GuideWorkspace[];
  islands: readonly CodeIsland[];
  /** The workspace and island each piece (and each container inside an island) belongs to. */
  workspaceOf: ReadonlyMap<string, string>;
  islandOf: ReadonlyMap<string, string>;
  /** The container each node is drawn in, for placing an answer on the diagram on screen. */
  parentOf: ReadonlyMap<string, string>;
};

/**
 * Read the field as islands: a workspace is a container nothing contains; an
 * island is a container directly inside a workspace (or the workspace itself,
 * for pieces drawn loose in it); every piece belongs to the island it is
 * inside. Pieces outside every workspace stay off the map.
 */
export function codeIslands(graph: FieldGraph): CodeIslands {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const parentOf = new Map<string, string>();
  for (const node of graph.nodes) if (node.goal && byId.has(node.goal)) parentOf.set(node.id, node.goal);

  /** The chain from a node out to its workspace, nearest first. */
  const chain = (id: string) => {
    const out: string[] = [];
    const seen = new Set([id]);
    let at = parentOf.get(id);
    while (at && !seen.has(at)) {
      seen.add(at);
      out.push(at);
      at = parentOf.get(at);
    }
    return out;
  };

  const workspaceOf = new Map<string, string>();
  const islandOf = new Map<string, string>();
  const islandPieces = new Map<string, string[]>();
  for (const node of graph.nodes) {
    const out = chain(node.id);
    const workspace = out.at(-1);
    if (!workspace) continue;
    const island = out.length >= 2 ? (out.at(-2) as string) : workspace;
    workspaceOf.set(node.id, workspace);
    if (node.kind === "goal") {
      // A container inside an island (a module group in a system) belongs to it; an island does not belong to itself.
      if (out.length >= 2) islandOf.set(node.id, island);
      continue;
    }
    islandOf.set(node.id, island);
    islandPieces.set(island, [...(islandPieces.get(island) ?? []), node.id]);
  }

  // A workspace is a container nothing contains that holds something; its islands are the
  // containers directly inside it, and the workspace itself when pieces sit loose in it.
  const holds = new Set(parentOf.values());
  const roots = graph.nodes.filter((node) => node.kind === "goal" && !parentOf.has(node.id) && holds.has(node.id));
  const rootIds = new Set(roots.map((node) => node.id));
  const islands: CodeIsland[] = graph.nodes
    .filter((node) => {
      if (node.kind !== "goal") return false;
      const parent = parentOf.get(node.id);
      return (parent !== undefined && rootIds.has(parent)) || (rootIds.has(node.id) && islandPieces.has(node.id));
    })
    .map((node) => ({
      id: node.id,
      title: node.title,
      workspace: rootIds.has(node.id) ? node.id : (parentOf.get(node.id) as string),
      pieces: islandPieces.get(node.id) ?? [],
    }));

  const workspaces: GuideWorkspace[] = roots.map((node) => {
    const own = islands.filter((island) => island.workspace === node.id);
    const members = new Set(own.flatMap((island) => island.pieces));
    return {
      id: node.id,
      title: node.title,
      current: false,
      counts: countField({ ...graph, nodes: graph.nodes.filter((piece) => members.has(piece.id)) }),
      goals: own.filter((island) => island.id !== node.id).map((island) => island.title),
    };
  });

  return { graph, workspaces, islands, workspaceOf, islandOf, parentOf };
}

/** An island's counts in the host's few words: "1 stuck · 2 moving · 3 usable". */
export function islandWords(islands: CodeIslands, islandId: string): string {
  const island = islands.islands.find((item) => item.id === islandId);
  const members = new Set(island?.pieces ?? []);
  return countWords(countField({ ...islands.graph, nodes: islands.graph.nodes.filter((node) => members.has(node.id)) }));
}

/** The pieces inside an island, or inside every island of a workspace. */
export function piecesUnder(islands: CodeIslands, id: string): string[] {
  const own = islands.islands.filter((island) => island.id === id || island.workspace === id);
  return [...new Set(own.flatMap((island) => island.pieces))];
}

/**
 * How verified the pieces under an island or workspace are, and every gap a
 * walk left open in them: "2 verified · 5 unknown · 1 unread route · 1 unexercised".
 */
export function islandVerificationWords(islands: CodeIslands, model: CodeCanvasModel | null, id: string): string {
  return verificationWords(countVerification(model?.verification, piecesUnder(islands, id)));
}

/** The workspace a diagram node sits in (itself, for a workspace), or null. */
export function workspaceFor(islands: CodeIslands, id: string | null): string | null {
  if (!id) return null;
  if (islands.workspaces.some((workspace) => workspace.id === id)) return id;
  let at = islands.parentOf.get(id);
  const seen = new Set<string>();
  while (at && !seen.has(at)) {
    seen.add(at);
    if (islands.workspaces.some((workspace) => workspace.id === at)) return at;
    at = islands.parentOf.get(at);
  }
  return islands.workspaceOf.get(id) ?? null;
}

/**
 * What the guide reads for one place: the open workspace's own pieces and
 * islands as `layout`, and every workspace as the islands around it. With no
 * open workspace (the farthest view), every island is here and nothing is
 * elsewhere. The layout's coordinates are not read by the guide; the editor
 * places the answer on its own diagram (`placeGuide`).
 */
export function guideScope(islands: CodeIslands, current: string | null) {
  const open = current && islands.workspaces.some((workspace) => workspace.id === current) ? current : null;
  const here = islands.islands.filter((island) => open === null || island.workspace === open);
  const hereIds = new Set(here.map((island) => island.id));
  const members = new Set(here.flatMap((island) => island.pieces));
  const graph: FieldGraph = {
    ...islands.graph,
    nodes: islands.graph.nodes.filter((node) => open === null || workspaceFor(islands, node.id) === open),
    edges: islands.graph.edges.filter((edge) => members.has(edge.from) && members.has(edge.to)),
  };
  const layoutIslands: IslandLayout[] = here.map((island, index) => ({
    id: island.id,
    goalId: island.id,
    title: island.title,
    x: index,
    y: 0,
    r: 1,
    seed: index,
    rings: [],
    usable: graph.nodes.filter((node) => island.pieces.includes(node.id) && node.rung === "in_use").length,
    unreadResults: false,
  }));
  const marks = new Map<string, MarkLayout>();
  // Every piece, and every container inside an island (so naming one scopes the answer to its island).
  for (const [id, island] of islands.islandOf) {
    if (hereIds.has(island) && id !== island) marks.set(id, { id, x: 0, y: 0, angle: 0, island, place: "land" });
  }
  const layout: FieldLayout = {
    islands: layoutIslands,
    marks,
    unknowns: [],
    bounds: { minX: 0, minY: 0, maxX: Math.max(1, here.length), maxY: 1 },
  };
  const workspaces = open === null ? [] : islands.workspaces.map((workspace) => ({ ...workspace, current: workspace.id === open }));
  return { graph, layout, workspaces };
}

/**
 * Answer an intent-bar question about goals or hold-ups from the code as it
 * stands, through the host's own guide. Null when the words are not such a
 * question, so they go on to the agent as usual.
 */
export function codeGuide(question: string, key: number, islands: CodeIslands, current: string | null): CanvasGuide | null {
  if (!readQuestion(question)) return null;
  return guideFor({ question, key, ...guideScope(islands, current) });
}

// ------------------------------------------------------------------ the answer on screen

/** How a node on screen takes part in an answer, loudest first. */
export type GuideRole = "bottleneck" | "held" | "active" | "focus" | "mark" | "island" | "shore";
const ROLE_RANK: Record<GuideRole, number> = { bottleneck: 0, held: 1, active: 2, focus: 3, mark: 4, island: 5, shore: 6 };

export type PlacedGuide = {
  key: number;
  /** Each node on screen the answer names, with the loudest part it plays. */
  roles: ReadonlyMap<string, GuideRole>;
  /** The links the answer draws strong, between nodes on screen. */
  links: readonly (readonly [string, string])[];
  /** Where "up close" goes: nodes on screen to zoom to, or a container to open. */
  drill: { kind: "zoom"; ids: readonly string[] } | { kind: "open"; id: string } | null;
};

/** The node on screen that stands for `id`: itself, or the nearest container drawn. */
export function standIn(islands: CodeIslands, onScreen: ReadonlySet<string>, id: string): string | null {
  let at: string | undefined = id;
  const seen = new Set<string>();
  while (at && !seen.has(at)) {
    if (onScreen.has(at)) return at;
    seen.add(at);
    at = islands.parentOf.get(at);
  }
  return null;
}

/**
 * Place an answer on the diagram on screen. Anything the answer names that is
 * not drawn lights the nearest container that is, so the farthest view still
 * shows which island holds the hold-up. A focused object (`focus`) is placed
 * the same way, so the bar and the canvas name the same thing.
 */
export function placeGuide(
  guide: CanvasGuide | null,
  islands: CodeIslands,
  onScreen: ReadonlySet<string>,
  focus: readonly string[] = [],
): PlacedGuide | null {
  if (!guide && focus.length === 0) return null;
  const roles = new Map<string, GuideRole>();
  const give = (id: string, role: GuideRole) => {
    const at = standIn(islands, onScreen, id);
    if (!at) return;
    const now = roles.get(at);
    if (now === undefined || ROLE_RANK[role] < ROLE_RANK[now]) roles.set(at, role);
  };
  const byId = new Map(islands.graph.nodes.map((node) => [node.id, node]));
  for (const id of focus) give(id, "focus");
  if (!guide) return { key: 0, roles, links: [], drill: null };

  for (const id of guide.shores) give(id, "shore");
  for (const id of guide.islands) give(id, "island");
  for (const id of guide.marks) {
    const node = byId.get(id);
    const role: GuideRole =
      id === guide.bottleneck
        ? "bottleneck"
        : node?.state === "stuck" || node?.state === "waiting"
          ? "held"
          : node?.state === "moving"
            ? "active"
            : node?.kind === "goal"
              ? "island"
              : "mark";
    give(id, role);
  }
  if (guide.bottleneck) give(guide.bottleneck, "bottleneck");

  const links: [string, string][] = [];
  const seen = new Set<string>();
  for (const [from, to] of guide.edges) {
    const a = standIn(islands, onScreen, from);
    const b = standIn(islands, onScreen, to);
    if (!a || !b || a === b) continue;
    const key = `${a}\u0000${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push([a, b]);
  }

  let drill: PlacedGuide["drill"] = null;
  if (guide.drill?.kind === "workspace") {
    drill = { kind: "open", id: guide.drill.id };
  } else if (guide.drill?.kind === "marks") {
    const drawn = guide.drill.ids.filter((id) => onScreen.has(id));
    const first = guide.drill.ids[0];
    const holder = first ? standIn(islands, onScreen, first) : null;
    // Drawn here: zoom to them. Not drawn: open the container that holds them, one level down.
    if (drawn.length > 0) drill = { kind: "zoom", ids: drawn };
    else if (holder) drill = { kind: "open", id: holder };
  }
  return { key: guide.key, roles, links, drill };
}

/** The diagram entities a Code object stands for: its asset's entity, or every asset a change touches. */
export function entitiesOfObject(model: CodeCanvasModel | null, objectId: string | null): string[] {
  if (!model || !objectId) return [];
  const asset = model.byId.get(objectId);
  if (asset) return asset.structure.entity ? [asset.structure.entity] : [];
  const change = model.trending.find((item) => item.id === objectId);
  if (!change) return [];
  return change.assets.flatMap((id) => {
    const entity = model.byId.get(id)?.structure.entity;
    return entity ? [entity] : [];
  });
}

// ------------------------------------------------------------------ semantic neighbourhoods

export type CodeNeighborhoodSource = {
  entities: readonly DiagramEntity[];
  links: readonly CodeLink[];
  model: CodeCanvasModel | null;
};

export type CodeNeighborhoodInput = NeighborhoodInput & {
  /** The entity that draws each native id taking part. */
  entityOf: ReadonlyMap<string, string>;
};

/**
 * What the semantic neighbourhoods read from the editor: one record per piece,
 * by its versioned native information id; every link the diagram draws between
 * two pieces as a `depends` relation (verified when both ends map to source);
 * and every typed relation the measured code carries. Containers only give a
 * piece its facets, which weigh nothing.
 */
export function codeNeighborhoodInput(source: CodeNeighborhoodSource): CodeNeighborhoodInput {
  const { entities, pieces } = placesOf(source.entities);
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const infoOf = (id: string): InformationRef | undefined =>
    source.model ? informationOf(source.model.information, id) : pieces.has(id) ? diagramInformation(id) : undefined;

  const records = new Map<string, NeighborhoodRecord>();
  const entityOf = new Map<string, string>();
  for (const id of [...pieces].sort()) {
    const info = infoOf(id) ?? diagramInformation(id);
    if (records.has(info.id)) continue;
    // A piece's facets are the titles of the containers it is drawn in: a lens, never a weight.
    const facets: string[] = [];
    const seen = new Set([id]);
    let at = byId.get(id)?.parent ?? null;
    while (at && byId.has(at) && !seen.has(at)) {
      seen.add(at);
      facets.push(byId.get(at)?.label || at);
      at = byId.get(at)?.parent ?? null;
    }
    records.set(info.id, { id: info.id, ref: info.ref, facets });
    entityOf.set(info.id, id);
  }

  const relations: NeighborhoodRelation[] = [];
  for (const link of source.links) {
    if (!pieces.has(link.from) || !pieces.has(link.to)) continue;
    const from = infoOf(link.from);
    const to = infoOf(link.to);
    if (!from || !to || from.id === to.id) continue;
    relations.push({ from: from.id, to: to.id, predicate: "depends", support: from.mapped && to.mapped ? "verified" : "asserted", origin: "diagram" });
  }
  for (const relation of source.model?.relations ?? []) {
    const from = infoOf(relation.from);
    const to = infoOf(relation.to);
    if (!from || !to || !records.has(from.id) || !records.has(to.id)) continue;
    relations.push({ ...relation, from: from.id, to: to.id });
  }
  return {
    edition: source.model?.commit ?? "unversioned",
    records: [...records.values()],
    relations,
    complete: true,
    ...(source.model?.measuredAt ? { asOf: source.model.measuredAt } : {}),
    entityOf,
  };
}

/** One neighbourhood as the overview shows it: who is in it, by the entities that draw them. */
export type NeighborhoodView = {
  id: string;
  title: string;
  entities: string[];
  bridges: number;
  reason: string;
};

/** The neighbourhoods in the order they read, each titled by its first member and how many more. */
export function neighborhoodViews(
  state: NeighborhoodState | null,
  entityOf: ReadonlyMap<string, string>,
  labelOf: (entity: string) => string,
): NeighborhoodView[] {
  if (!state) return [];
  return state.neighborhoods.map((group) => {
    const entities = group.members.map((id) => entityOf.get(id)).filter((id): id is string => !!id);
    const first = entities[0] ? labelOf(entities[0]) : group.id;
    return {
      id: group.id,
      title: entities.length > 1 ? `${first} +${entities.length - 1}` : first,
      entities,
      bridges: group.qualified_bridges.length,
      reason: group.decision_reason,
    };
  });
}
