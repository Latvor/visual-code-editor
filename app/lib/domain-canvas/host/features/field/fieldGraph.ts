/**
 * The field's model of the work, kept free of imports so every view can share it directly.
 * Its shapes mirror the snapshot contract's graph (`services/contract.ts`) structurally.
 */
export type NodeKind = "goal" | "wave" | "task" | "artifact" | "decision" | "guess";
export type NodeState = "moving" | "waiting" | "stuck" | "quiet" | "done" | "cancelled" | "unknown";
export type NodeRung = "guessed" | "sent" | "came_back" | "read" | "accepted" | "in_use";
export type EdgeKind = "blocks" | "depends" | "informs" | "decides" | "delivered" | "part_of";

export interface FieldNode {
  id: string;
  kind: NodeKind;
  title: string;
  state: NodeState;
  rung: NodeRung | null;
  owner: string | null;
  agent: string | null;
  goal: string | null;
  wave: string | null;
  since: string | null;
  evidence: string | null;
}

export interface FieldEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  label: string;
}

export interface FieldWave {
  id: string;
  revision: number;
  opened: string | null;
  closed: string | null;
  gained: number;
}

export interface FieldUnknown {
  id: string;
  kind: string;
  title: string;
  reason: string;
}

/** The graph the field draws: the snapshot's own graph, or the card list read as one island. */
export interface FieldGraph {
  nodes: FieldNode[];
  edges: FieldEdge[];
  waves: FieldWave[];
  unknowns: FieldUnknown[];
  /** True when the server sent no graph and the field is drawing the card list instead. */
  derived: boolean;
}

type Tone = "positive" | "attention" | "neutral" | "active" | "unknown";
type CardKind = "check" | "decision" | "machine";

interface CardLike {
  id: string;
  kind: CardKind;
  title: string;
  tone: Tone;
  reference: string | null;
}

/** The parts of a room snapshot the field reads. */
export interface SnapshotLike {
  task: { title: string; state: string; recipient: string };
  observedAt: string;
  cards: CardLike[];
  composition: { relations: { from: string; to: string; label: string }[] };
  graph?: { nodes: FieldNode[]; edges: FieldEdge[]; waves: FieldWave[]; unknowns: FieldUnknown[] };
}

const toneState: Record<Tone, NodeState> = {
  positive: "done",
  attention: "waiting",
  active: "moving",
  neutral: "quiet",
  unknown: "unknown",
};

const cardKind: Record<CardKind, NodeKind> = {
  check: "task",
  decision: "decision",
  machine: "artifact",
};

export const derivedGoalId = "goal:workspace";

function nodeFromCard(card: CardLike, recipient: string): FieldNode {
  return {
    id: card.id,
    kind: cardKind[card.kind],
    title: card.title,
    state: toneState[card.tone],
    rung: card.kind === "machine" ? "in_use" : card.tone === "positive" ? "accepted" : null,
    owner: null,
    // A workspace read from its cards has one addressed agent: the one its task is sent to.
    agent: recipient || null,
    goal: derivedGoalId,
    wave: null,
    since: null,
    evidence: card.reference,
  };
}

export function fieldGraphFrom(snapshot: SnapshotLike): FieldGraph {
  const graph = snapshot.graph;
  if (graph && graph.nodes.length > 0) {
    return {
      nodes: graph.nodes,
      edges: graph.edges,
      waves: graph.waves,
      unknowns: graph.unknowns,
      derived: false,
    };
  }
  const goal: FieldNode = {
    id: derivedGoalId,
    kind: "goal",
    title: snapshot.task.title,
    state: snapshot.task.state === "running" ? "moving" : "quiet",
    rung: null,
    owner: null,
    agent: snapshot.task.recipient,
    goal: null,
    wave: null,
    since: snapshot.observedAt,
    evidence: null,
  };
  return {
    nodes: [goal, ...snapshot.cards.map((card) => nodeFromCard(card, snapshot.task.recipient))],
    edges: snapshot.composition.relations.map((relation) => ({
      from: relation.from,
      to: relation.to,
      kind: "depends" as const,
      label: relation.label,
    })),
    waves: [],
    unknowns: graph?.unknowns ?? [],
    derived: true,
  };
}

/** Plain words for what a node is (REDESIGN section 10 glossary, section 12.5 wording). */
export const kindWords: Record<NodeKind, string> = {
  goal: "Goal",
  wave: "Round",
  task: "Piece of work",
  artifact: "Result",
  decision: "Decision",
  guess: "An idea nobody has taken on yet",
};

export const rungWords: Record<NodeRung, string> = {
  guessed: "an idea",
  sent: "sent out",
  came_back: "came back",
  read: "read",
  accepted: "accepted",
  in_use: "in use",
};

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

export function sinceWords(since: string | null): string {
  if (!since || !Number.isFinite(Date.parse(since))) return "";
  return clock.format(new Date(since));
}

export function stateWords(node: Pick<FieldNode, "state" | "since">): string {
  const at = sinceWords(node.since);
  switch (node.state) {
    case "moving":
      return "Moving";
    case "waiting":
      return at ? `Waiting since ${at}` : "Waiting";
    case "stuck":
      return at ? `Stuck since ${at}` : "Stuck";
    case "quiet":
      return at ? `No sign of work since ${at}` : "No sign of work yet";
    case "done":
      return "Done";
    case "cancelled":
      return "Cancelled";
    default:
      return "State unknown";
  }
}

/**
 * Who or what is on a piece of work, in plain words (REDESIGN section 12.5, item 6): every item
 * says who holds it, and an item nobody holds says so rather than staying silent.
 */
export function whoWords(node: Pick<FieldNode, "kind" | "state" | "owner" | "agent">): string {
  if (node.kind === "guess") return "Nobody has taken this on yet";
  const finished = node.state === "done" || node.state === "cancelled";
  if (node.agent && node.owner) {
    return finished
      ? `Handled by ${node.agent} for ${node.owner}`
      : `${node.agent} is on it for ${node.owner}`;
  }
  if (node.agent) return finished ? `Handled by ${node.agent}` : `${node.agent} is on it`;
  if (node.owner) return `${node.owner} owns it`;
  return finished ? "Nobody is on it now" : "Nobody is on it yet";
}

export function isUsable(node: FieldNode): boolean {
  return node.kind === "artifact" && (node.rung === "accepted" || node.rung === "in_use");
}

export interface FieldCounts {
  usable: number;
  moving: number;
  stuck: number;
  waiting: number;
  guessed: number;
}

/** A workspace's counts in a few words: "2 stuck · 1 moving · 0 usable". */
export function countWords({ stuck, moving, usable }: FieldCounts): string {
  return `${stuck} stuck · ${moving} moving · ${usable} usable`;
}

export function countField(graph: FieldGraph): FieldCounts {
  const counts: FieldCounts = { usable: 0, moving: 0, stuck: 0, waiting: 0, guessed: 0 };
  for (const node of graph.nodes) {
    if (node.kind === "goal" || node.kind === "wave") continue;
    if (isUsable(node)) counts.usable += 1;
    if (node.kind === "guess") counts.guessed += 1;
    else if (node.state === "moving") counts.moving += 1;
    else if (node.state === "stuck") counts.stuck += 1;
    else if (node.state === "waiting") counts.waiting += 1;
  }
  return counts;
}

/**
 * Every node joined to `id` by an edge, split by direction. A `depends` edge points from the
 * dependent to what it rests on; `blocks`, `decides`, `delivered` and `informs` point from the
 * thing that shapes the work to the work that rests on it.
 */
export function neighbours(graph: Pick<FieldGraph, "edges">, id: string) {
  const restsOn: FieldEdge[] = [];
  const restingOnIt: FieldEdge[] = [];
  for (const edge of graph.edges) {
    if (edge.kind === "part_of") continue;
    const forward = edge.kind === "depends";
    if (edge.from === id) (forward ? restsOn : restingOnIt).push(edge);
    else if (edge.to === id) (forward ? restingOnIt : restsOn).push(edge);
  }
  return { restsOn, restingOnIt };
}

export function otherEnd(edge: FieldEdge, id: string): string {
  return edge.from === id ? edge.to : edge.from;
}

const severity: Record<FieldNode["state"], number> = {
  stuck: 0,
  waiting: 1,
  moving: 2,
  unknown: 3,
  quiet: 4,
  done: 5,
  cancelled: 6,
};

function oldestFirst(a: FieldNode, b: FieldNode): number {
  const at = Date.parse(a.since ?? "") || Number.POSITIVE_INFINITY;
  const bt = Date.parse(b.since ?? "") || Number.POSITIVE_INFINITY;
  return at - bt || a.id.localeCompare(b.id);
}

export interface Arrival {
  /** The one place put in front at arrival. */
  nodeId: string;
  /** Why it is in front, as a line of information for the opening above the bar. */
  reason: string;
  /** The nodes framed with it: what it rests on and what rests on it. */
  frame: string[];
  stuck: boolean;
}

/**
 * Choose what is in front at arrival (REDESIGN section 3.3): the oldest stuck piece with its
 * dependents, else a waiting piece, else the presenter's suggested card, else the first goal.
 */
export function chooseArrival(graph: FieldGraph, suggestedId: string | null): Arrival | null {
  const work = graph.nodes.filter((node) => node.kind !== "goal" && node.kind !== "wave");
  const stuck = work.filter((node) => node.state === "stuck").sort(oldestFirst);
  const pick =
    stuck[0] ??
    work.filter((node) => node.state === "waiting").sort(oldestFirst)[0] ??
    graph.nodes.find((node) => node.id === suggestedId) ??
    work.sort((a, b) => severity[a.state] - severity[b.state] || oldestFirst(a, b))[0] ??
    graph.nodes[0];
  if (!pick) return null;
  const { restsOn, restingOnIt } = neighbours(graph, pick.id);
  const waiting = restingOnIt.length;
  const pieces = waiting === 1 ? "1 piece waits on it" : `${waiting} pieces wait on it`;
  const reason =
    pick.state === "stuck"
      ? `${pick.title}: ${stateWords(pick).toLowerCase()}.${waiting ? ` ${pieces}.` : ""}`
      : pick.state === "waiting"
        ? `${pick.title} is waiting.${waiting ? ` ${pieces}.` : ""}`
        : `Nothing is stuck. In front: ${pick.title}.`;
  return {
    nodeId: pick.id,
    reason,
    frame: [
      pick.id,
      ...restsOn.map((edge) => otherEnd(edge, pick.id)),
      ...restingOnIt.map((edge) => otherEnd(edge, pick.id)),
    ],
    stuck: pick.state === "stuck",
  };
}

/** Shorten a label to fit instead of clipping it (REDESIGN section 12.5, item 7). */
export function shorten(text: string, max = 28): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Up to three links from a mark: what it comes from first, then what it leads to. */
export function calloutLinks(graph: FieldGraph, id: string) {
  const { restsOn, restingOnIt } = neighbours(graph, id);
  const rows = [
    ...restsOn.map((edge) => ({ edge, label: "Comes from" as const })),
    ...restingOnIt.map((edge) => ({ edge, label: "Leads to" as const })),
  ];
  return {
    shown: rows.slice(0, 3).map(({ edge, label }) => ({ id: otherEnd(edge, id), label, edge })),
    more: Math.max(0, rows.length - 3),
    from: restsOn.map((edge) => otherEnd(edge, id)),
    to: restingOnIt.map((edge) => otherEnd(edge, id)),
  };
}
