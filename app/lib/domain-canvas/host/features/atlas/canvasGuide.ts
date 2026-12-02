import {
  countWords,
  type FieldCounts,
  type FieldGraph,
  type FieldNode,
  neighbours,
  otherEnd,
  stateWords,
} from "../field/fieldGraph";
import type { FieldLayout } from "../field/shapes";

/**
 * The intent bar guiding the canvas. A question about a goal or a hold-up is answered on the map
 * itself: the canvas stays on the big picture (every workspace's islands, L0, or this workspace's
 * islands, L1), the islands, links and the bottleneck the answer names pulse, and one press goes
 * up close (L2, L3) and one press comes back to exactly where the person was.
 */

/** The semantic zoom the canvas is at: L0 all islands, L1 one workspace, L2 a round, L3 a piece. */
export type ZoomLevel = "L0" | "L1" | "L2" | "L3";

/** The deepest a guide frames on its own: under the round threshold, so it stays at L1. */
export const GUIDE_MAX_RATIO = 1.6;
/** The least a drill-down zooms to, past the round threshold, so it always reaches L2 or L3. */
export const DRILL_MIN_RATIO = 1.9;

/** Name the level for a zoom `k`, against the zoom that fits every island (`fitK`). */
export function zoomLevelOf(k: number, fitK: number): ZoomLevel {
  if (!(fitK > 0) || !Number.isFinite(k)) return "L0";
  const ratio = k / fitK;
  if (ratio <= 1.15) return "L0";
  if (ratio < 1.8) return "L1";
  if (ratio < 3.2) return "L2";
  return "L3";
}

export type GuideKind = "blocker" | "goal";

/** A workspace as the guide reads it (the shape `useWorkspaceIslands` gives). */
export interface GuideWorkspace {
  id: string;
  title: string;
  current: boolean;
  /** Null until the workspace has been read. */
  counts: FieldCounts | null;
  goals: readonly string[];
}

const shoreWords = (shore: GuideWorkspace) =>
  shore.counts ? countWords(shore.counts) : "Not read yet";

/** Where one press of "up close" goes: marks on this map, or into a neighbouring workspace. */
export type GuideDrill =
  | { kind: "marks"; ids: readonly string[]; label: string }
  | { kind: "workspace"; id: string; label: string };

export interface CanvasGuide {
  /** New for every question asked, so asking again pulses again. */
  key: number;
  question: string;
  kind: GuideKind;
  /** The answer in one sentence. */
  lead: string;
  /** At most three short lines under it. */
  detail: readonly string[];
  /** Islands of this workspace (layout island ids) the answer is about. */
  islands: readonly string[];
  /** Neighbouring workspaces (ids) the answer is about. */
  shores: readonly string[];
  /** Marks that pulse. */
  marks: readonly string[];
  /** Links drawn strong, as [from, to] in the graph's own direction. */
  edges: readonly (readonly [string, string])[];
  /** The one place holding the most up, if any. */
  bottleneck: string | null;
  drill: GuideDrill | null;
}

const BLOCKER =
  /\b(held up|hold(?:s|ing)? (?:it |this |them |us )?up|holdup|hold-up|stuck|block(?:s|ed|ing|er|ers)?|bottlenecks?|waiting|wait(?:s|ing)? on|stall(?:s|ed|ing)?|slow|late|delay(?:s|ed)?|behind|in the way|taking (?:so |this )?long)\b|(?:\bnot|n't) (?:[\w-]+ ){0,3}(?:done|moving|finished|started)\b/;
const GOAL =
  /\b(goals?|progress|how far|on track|left to|remaining|finish(?:ed)?|status|where (?:are|do) we|how close|done yet)\b/;
const INTERROGATIVE =
  /^(why|what|what's|whats|where|which|who|how|when|is|are|does|do|did|has|have|show me|tell me|explain)\b/;
/** A request to an agent, phrased as a question ("Can you fix the stuck test?"), is not one. */
const REQUEST = /^(?:please\b|(?:can|could|would|will) you (?!tell|show|explain|say|see)\w)/;

/** Whether the words are a question the canvas answers, and of which kind. */
export function readQuestion(text: string): GuideKind | null {
  const words = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!words) return null;
  const asked = words.endsWith("?") || INTERROGATIVE.test(words);
  if (!asked || REQUEST.test(words)) return null;
  // "Why" alone is not a hold-up: a why about a decision is the agent's to answer.
  if (BLOCKER.test(words)) return "blocker";
  if (GOAL.test(words)) return "goal";
  return null;
}

const STOP = new Set(
  "the a an and or of to in on at for is are was were be been it its it's this that these those why what whats what's where which who how when does do did has have had held up hold holding stuck block blocked blocking blocker waiting wait slow late delay behind goal goals progress status show tell me us we our my explain there here with from about still yet so any all done left far on track finish".split(
    " ",
  ),
);

function terms(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    out.add(raw.length > 4 && raw.endsWith("s") ? raw.slice(0, -1) : raw);
  }
  return out;
}

function overlap(asked: ReadonlySet<string>, title: string): number {
  let hits = 0;
  for (const term of terms(title)) if (asked.has(term)) hits += 1;
  return hits;
}

/** The items whose title shares the most words with the question (none when nothing does). */
function bestMatches<T>(
  asked: ReadonlySet<string>,
  items: readonly T[],
  titles: (item: T) => string[],
) {
  let best = 0;
  let found: T[] = [];
  for (const item of items) {
    const score = Math.max(0, ...titles(item).map((title) => overlap(asked, title)));
    if (score > best) {
      best = score;
      found = [item];
    } else if (score === best && score > 0) found.push(item);
  }
  return found;
}

const isWork = (node: FieldNode) => node.kind !== "goal" && node.kind !== "wave";
const isOpen = (node: FieldNode) => node.state !== "done" && node.state !== "cancelled";

/** Everything resting on `id`, near first, with the links walked to reach it. */
function heldBy(graph: FieldGraph, id: string) {
  const seen = new Set<string>([id]);
  const order: string[] = [];
  const links: [string, string][] = [];
  const queue = [id];
  while (queue.length > 0) {
    const at = queue.shift() as string;
    for (const edge of neighbours(graph, at).restingOnIt) {
      const next = otherEnd(edge, at);
      links.push([edge.from, edge.to]);
      if (seen.has(next)) continue;
      seen.add(next);
      order.push(next);
      queue.push(next);
    }
  }
  return { held: order, links };
}

function sinceOf(node: FieldNode): number {
  return Date.parse(node.since ?? "") || Number.POSITIVE_INFINITY;
}

/**
 * The bottleneck among the stuck and waiting pieces: what holds the most work up, stuck before
 * waiting, then the oldest, then by id, so the same map always names the same place.
 */
export function chooseBottleneck(graph: FieldGraph, candidates: readonly FieldNode[]) {
  const ranked = candidates
    .filter((node) => isWork(node) && (node.state === "stuck" || node.state === "waiting"))
    .map((node) => ({ node, ...heldBy(graph, node.id) }))
    .sort(
      (a, b) =>
        Number(b.node.state === "stuck") - Number(a.node.state === "stuck") ||
        b.held.length - a.held.length ||
        sinceOf(a.node) - sinceOf(b.node) ||
        a.node.id.localeCompare(b.node.id),
    );
  return ranked[0] ?? null;
}

function list(titles: readonly string[]): string {
  if (titles.length <= 1) return titles.join("");
  return `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}`;
}

function pieces(count: number): string {
  return count === 1 ? "1 piece" : `${count} pieces`;
}

function heldShores(shores: readonly GuideWorkspace[]) {
  return shores.filter((shore) => shore.counts && shore.counts.stuck + shore.counts.waiting > 0);
}

function shoreLine(shores: readonly GuideWorkspace[]): string | null {
  if (shores.length === 0) return null;
  const named = shores.slice(0, 3).map((shore) => `${shore.title} (${shoreWords(shore)})`);
  const more = shores.length > 3 ? `, and ${shores.length - 3} more` : "";
  return `Also held up in ${named.join("; ")}${more}.`;
}

export interface GuideInput {
  question: string;
  key: number;
  graph: FieldGraph;
  layout: FieldLayout;
  /** Every workspace the session can open, the open one marked `current`. */
  workspaces?: readonly GuideWorkspace[];
}

/**
 * Answer a goal or hold-up question from the map as it stands. Returns null when the words are
 * not such a question, so they go on to be drafted for the agent as usual.
 */
export function guideFor({
  question,
  key,
  graph,
  layout,
  workspaces = [],
}: GuideInput): CanvasGuide | null {
  const kind = readQuestion(question);
  if (!kind) return null;
  const asked = terms(question);
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const islandOf = (id: string) => layout.marks.get(id)?.island;
  const others = workspaces.filter((island) => !island.current);

  // What the question names: a goal here, or a neighbouring workspace (by its name or a goal).
  const goals = graph.nodes.filter((node) => node.kind === "goal");
  const namedGoals = bestMatches(asked, goals, (goal) => [goal.title]);
  const namedIslands = bestMatches(asked, layout.islands, (island) => [island.title]);
  const namedShores = bestMatches(asked, others, (shore) => [shore.title, ...shore.goals]);
  const scopeIslands = new Set<string>([
    ...namedGoals.flatMap((goal) => islandOf(goal.id) ?? []),
    ...namedIslands.map((island) => island.id),
  ]);
  const onlyElsewhere = scopeIslands.size === 0 && namedShores.length > 0;
  const inScope = (node: FieldNode) => {
    if (onlyElsewhere) return false;
    if (scopeIslands.size === 0) return true;
    const island = islandOf(node.id);
    return island !== undefined && scopeIslands.has(island);
  };
  const scoped = graph.nodes.filter((node) => layout.marks.has(node.id) && inScope(node));
  const shoresInScope = namedShores.length > 0 ? namedShores : others;
  const title = (id: string) => byId.get(id)?.title ?? id;

  if (onlyElsewhere) {
    const shore = namedShores[0] as GuideWorkspace;
    const lead =
      kind === "blocker"
        ? `That is in ${shore.title}: ${shoreWords(shore)}.`
        : `${shore.title}: ${shoreWords(shore)}${shore.goals.length ? `, working toward ${list(shore.goals.slice(0, 2))}` : ""}.`;
    return {
      key,
      question: question.trim(),
      kind,
      lead,
      detail:
        namedShores.length > 1
          ? [`Also named: ${list(namedShores.slice(1, 4).map((s) => s.title))}.`]
          : [],
      islands: [],
      shores: namedShores.map((s) => s.id),
      marks: [],
      edges: [],
      bottleneck: null,
      drill: { kind: "workspace", id: shore.id, label: `Open ${shore.title}` },
    };
  }

  if (kind === "blocker") {
    const pick = chooseBottleneck(graph, scoped);
    const elsewhere = heldShores(shoresInScope);
    if (!pick) {
      const line = shoreLine(elsewhere);
      return {
        key,
        question: question.trim(),
        kind,
        lead: "Nothing here is held up: no piece is stuck or waiting.",
        detail: line ? [line] : [],
        islands: [...new Set(scoped.flatMap((node) => islandOf(node.id) ?? []))],
        shores: elsewhere.map((shore) => shore.id),
        marks: [],
        edges: [],
        bottleneck: null,
        drill: elsewhere[0]
          ? { kind: "workspace", id: elsewhere[0].id, label: `Open ${elsewhere[0].title}` }
          : null,
      };
    }
    const { node, held, links } = pick;
    const { restsOn } = neighbours(graph, node.id);
    const causes = restsOn.map((edge) => otherEnd(edge, node.id));
    const goal = node.goal ? byId.get(node.goal) : undefined;
    const alsoHeld = scoped.filter(
      (other) =>
        other.id !== node.id &&
        isWork(other) &&
        (other.state === "stuck" || other.state === "waiting") &&
        !held.includes(other.id),
    );
    const marks = [node.id, ...causes, ...held, ...alsoHeld.map((other) => other.id)].filter((id) =>
      layout.marks.has(id),
    );
    const edges: [string, string][] = [
      ...restsOn.map((edge): [string, string] => [edge.from, edge.to]),
      ...links,
    ];
    const waits = held.length
      ? ` ${pieces(held.length)} ${held.length === 1 ? "waits" : "wait"} on it${goal ? `, toward ${goal.title}` : ""}.`
      : goal
        ? ` It is part of ${goal.title}.`
        : "";
    const lead = `Held up at ${node.title}: ${stateWords(node).toLowerCase()}.${waits}`;
    const detail = [
      causes.length ? `It rests on ${list(causes.slice(0, 3).map(title))}.` : null,
      alsoHeld.length
        ? `${alsoHeld.length === 1 ? "1 other place is" : `${alsoHeld.length} other places are`} stuck or waiting here.`
        : null,
      shoreLine(elsewhere),
    ].filter((line): line is string => line !== null);
    return {
      key,
      question: question.trim(),
      kind,
      lead,
      detail,
      islands: [...new Set(marks.flatMap((id) => islandOf(id) ?? []))],
      shores: elsewhere.map((shore) => shore.id),
      marks,
      edges,
      bottleneck: node.id,
      drill: {
        kind: "marks",
        ids: [node.id, ...causes, ...held.slice(0, 3)],
        label: `Show ${node.title} up close`,
      },
    };
  }

  // A goal question: where each named goal (or every goal here) stands, and what holds it up.
  const inGoals = scopeIslands.size > 0 ? [...scopeIslands] : layout.islands.map((i) => i.id);
  const goalIslands = layout.islands.filter((island) => inGoals.includes(island.id));
  const work = scoped.filter(isWork);
  const done = work.filter((node) => !isOpen(node)).length;
  const open = work.filter(isOpen);
  const pick = chooseBottleneck(graph, open);
  const headline =
    goalIslands.length === 1
      ? (goalIslands[0] as (typeof goalIslands)[number]).title
      : `${goalIslands.length} goals`;
  const lead = `${headline}: ${done} of ${work.length} ${work.length === 1 ? "piece" : "pieces"} done.${
    pick ? ` The hold-up is ${pick.node.title}.` : open.length ? " Nothing holds it up." : ""
  }`;
  const shores = shoresInScope.filter((shore) => shore.goals.length > 0);
  const marks = [
    ...scoped.filter((node) => node.kind === "goal").map((node) => node.id),
    ...open.map((node) => node.id),
  ];
  const edges: [string, string][] = pick
    ? [
        ...neighbours(graph, pick.node.id).restsOn.map((edge): [string, string] => [
          edge.from,
          edge.to,
        ]),
        ...pick.links,
      ]
    : [];
  const moving = open.filter((node) => node.state === "moving").length;
  const detail = [
    open.length ? `${moving} moving, ${open.length - moving} not moving.` : null,
    namedShores.length > 0 && shores.length > 0
      ? `Also in ${list(shores.slice(0, 3).map((shore) => shore.title))}.`
      : null,
  ].filter((line): line is string => line !== null);
  const drillIds = pick
    ? [pick.node.id, ...pick.held.slice(0, 3)]
    : open.slice(0, 4).map((n) => n.id);
  return {
    key,
    question: question.trim(),
    kind,
    lead,
    detail,
    islands: goalIslands.map((island) => island.id),
    shores: namedShores.length > 0 ? shores.map((shore) => shore.id) : [],
    marks,
    edges,
    bottleneck: pick?.node.id ?? null,
    drill: drillIds.length
      ? {
          kind: "marks",
          ids: drillIds,
          label: pick ? `Show ${pick.node.title} up close` : "Show the open work up close",
        }
      : null,
  };
}
