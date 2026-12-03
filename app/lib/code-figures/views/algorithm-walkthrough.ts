// Animated Algorithm & Dataflow Walkthrough: one function's statements as
// steps, each anchored to its exact span, and the values flowing between them.
//
// Dataflow is reaching definitions over the statement tree the extractor
// wrote: a step's use of a name is reached by every definition that can still
// hold when control arrives (both arms of a branch, every handler of a try, a
// loop's own later definitions on its next turn, marked loop-carried). A use of
// `stock.items` is reached by a definition of `stock.items`, else of `stock`.
// Frames walk the steps in source order, depth first; each lights its step and
// the flows into it, with a caption built from the step's own names.

import { byCodePoint } from "../../code-canvas/canonical";
import {
  anchorOf,
  editionOf,
  finalizeFigure,
  formatStageCaption,
  STAGE_CAPTION_MAX_WORDS,
  VIEW_TITLES,
  type ArtifactLinkedFigure,
  type FigureElement,
  type FigureFrame,
} from "../figure";
import { entryKey, spanText, SYMBOL_KINDS, type IndexEntry, type IndexFile, type SymbolIndex } from "../symbol-index";

export type WalkthroughInput = {
  indexes: readonly SymbolIndex[];
  repository: string;
  path: string;
  /** The function or method locator ("reorder_quantity", "Stock.add"). */
  symbol: string;
};

/** A frame lasts this long, longer with every flow it shows, up to the cap. */
export const FRAME_MS = 1400;
export const FRAME_MS_PER_FLOW = 200;
export const FRAME_MS_MAX = 2600;
const LABEL_LIMIT = 72;

type StepNode = { entry: IndexEntry; children: StepNode[] };
type Reaching = Map<string, Set<string>>;
type Flow = { from: string; to: string; name: string; loopCarried: boolean };

const clone = (state: Reaching): Reaching => new Map([...state].map(([name, defs]) => [name, new Set(defs)]));
function union(...states: Reaching[]): Reaching {
  const out: Reaching = new Map();
  for (const state of states) for (const [name, defs] of state) out.set(name, new Set([...(out.get(name) ?? []), ...defs]));
  return out;
}

/** Compare step ordinals numerically, part by part ("2.10" after "2.9"); entry first. */
export function compareOrdinals(a: string, b: string): number {
  if (a === b) return 0;
  if (a === "entry") return -1;
  if (b === "entry") return 1;
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const delta = (left[i] ?? -1) - (right[i] ?? -1);
    if (delta !== 0) return delta;
  }
  return 0;
}

function stepTree(file: IndexFile, symbol: IndexEntry): { entry: IndexEntry | null; steps: StepNode[] } {
  const statements = file.entries.filter((entry) => entry.kind === "statement" && entry.step && entry.locator.startsWith(`${symbol.locator}/`));
  const nodes = new Map(statements.map((entry) => [entry.locator, { entry, children: [] as StepNode[] }]));
  const roots: StepNode[] = [];
  let entryStep: IndexEntry | null = null;
  for (const node of [...nodes.values()].sort((a, b) => compareOrdinals(a.entry.step!.ordinal, b.entry.step!.ordinal))) {
    if (node.entry.step!.ordinal === "entry") {
      entryStep = node.entry;
      continue;
    }
    const parent = node.entry.parent ? nodes.get(node.entry.parent) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  return { entry: entryStep, steps: roots };
}

/** Each definition reaching a use: the longest dotted prefix of the name that has any. */
function reachingFor(state: Reaching, name: string): { name: string; defs: Set<string> } | null {
  const parts = name.split(".");
  for (let keep = parts.length; keep >= 1; keep -= 1) {
    const prefix = parts.slice(0, keep).join(".");
    const defs = state.get(prefix);
    if (defs && defs.size > 0) return { name: prefix, defs };
  }
  return null;
}

function dataflow(entry: IndexEntry | null, steps: StepNode[]): Flow[] {
  const flows = new Map<string, Flow>();
  let carrying = false;
  const use = (step: IndexEntry, state: Reaching) => {
    for (const name of step.step!.uses) {
      const reached = reachingFor(state, name);
      if (!reached) continue;
      for (const def of reached.defs) {
        if (def === step.locator && !carrying) continue;
        const id = `${def}->${step.locator}:${reached.name}`;
        if (!flows.has(id)) flows.set(id, { from: def, to: step.locator, name: reached.name, loopCarried: carrying });
      }
    }
  };
  const define = (step: IndexEntry, state: Reaching) => {
    for (const name of step.step!.defines) state.set(name, new Set([step.locator]));
  };
  const block = (node: StepNode, which: (name: string) => boolean) => node.children.filter((child) => which(child.entry.step!.block));

  function run(nodes: StepNode[], start: Reaching): Reaching {
    let state = start;
    for (const node of nodes) {
      const step = node.entry;
      use(step, state);
      const kind = step.step!.kind;
      if (node.children.length === 0) {
        define(step, state);
        continue;
      }
      if (kind === "branch") {
        const taken = run(block(node, (b) => b === "body"), clone(state));
        const other = run(block(node, (b) => b === "orelse"), clone(state));
        state = union(taken, other);
      } else if (kind === "loop") {
        define(step, state);
        const body = block(node, (b) => b === "body");
        const once = run(body, clone(state));
        // The next turn sees what the last turn left: those flows are loop-carried.
        const wasCarrying = carrying;
        carrying = true;
        use(step, union(state, once));
        run(body, union(state, once));
        carrying = wasCarrying;
        const after = union(state, once);
        state = run(block(node, (b) => b === "orelse"), after);
      } else if (kind === "try") {
        const body = run(block(node, (b) => b === "body"), clone(state));
        const handlers = [...new Set(node.children.map((child) => child.entry.step!.block).filter((b) => b.startsWith("handler:")))].sort(byCodePoint);
        const caught = handlers.map((name) => run(block(node, (b) => b === name), union(state, body)));
        const orelse = run(block(node, (b) => b === "orelse"), clone(body));
        state = run(block(node, (b) => b === "finally"), union(orelse, ...caught));
      } else if (kind === "match") {
        define(step, state);
        const cases = [...new Set(node.children.map((child) => child.entry.step!.block))].sort(byCodePoint);
        state = union(state, ...cases.map((name) => run(block(node, (b) => b === name), clone(state))));
      } else {
        define(step, state);
        state = run(node.children, state);
      }
    }
    return state;
  }

  const start: Reaching = new Map();
  if (entry) define(entry, start);
  run(steps, start);
  return [...flows.values()].sort((a, b) => byCodePoint(a.from, b.from) || byCodePoint(a.to, b.to) || byCodePoint(a.name, b.name));
}

const list = (names: readonly string[]) => (names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`);

function caption(entry: IndexEntry, params: readonly string[]): string {
  const step = entry.step!;
  const { defines, uses, calls } = step;
  switch (step.kind) {
    case "entry":
      return params.length > 0 ? `Takes ${list(params)}.` : "Takes no arguments.";
    case "assign":
      return uses.length > 0 ? `Sets ${list(defines)} from ${list(uses)}.` : `Sets ${list(defines)}.`;
    case "return":
      return uses.length > 0 ? `Returns ${list(uses)}.` : "Returns.";
    case "branch":
      return `Checks ${list(uses) || "a condition"}.`;
    case "loop":
      return defines.length > 0 ? `Loops over ${list(uses) || "a sequence"}, one ${list(defines)} at a time.` : `Repeats while ${list(uses) || "a condition holds"}.`;
    case "call":
      return `Calls ${list(calls) || "a function"}.`;
    case "raise":
      return `Raises ${list(calls) || list(uses) || "an error"}.`;
    default:
      return `${step.kind[0]?.toUpperCase()}${step.kind.slice(1)}${uses.length + defines.length > 0 ? ` ${list([...defines, ...uses])}` : ""}.`;
  }
}

function firstLine(file: IndexFile, entry: IndexEntry): string | null {
  if (file.text === null) return null;
  const text = spanText(file.text, entry.lines, entry.columns);
  const line = text?.split("\n")[0]?.trim() ?? "";
  if (!line) return null;
  return line.length > LABEL_LIMIT ? `${line.slice(0, LABEL_LIMIT - 1)}…` : line;
}

export function buildAlgorithmWalkthrough(input: WalkthroughInput): ArtifactLinkedFigure {
  const index = input.indexes.find((candidate) => candidate.repository === input.repository);
  const file = index?.byPath.get(input.path);
  const symbol = file?.byLocator.get(input.symbol);
  const subject = `${input.repository}:${input.path}#${input.symbol}`;
  if (!index || !file || !symbol || !SYMBOL_KINDS.includes(symbol.kind) || symbol.kind === "class") {
    return finalizeFigure({
      view: "algorithm-dataflow-walkthrough",
      title: VIEW_TITLES["algorithm-dataflow-walkthrough"],
      subject,
      editions: index ? [editionOf(index)] : [],
      elements: [
        { id: `gap:${subject}`, role: "finding", kind: "unanchored", label: `${subject} is not a function in the loaded index`, parent: null, from: null, to: null, anchor: null, attributes: {} },
      ],
      notes: [index ? `${subject} is not a function at ${index.commit.slice(0, 12)}` : `no index of ${input.repository} is loaded`],
    });
  }

  const key = entryKey(index.repository, file.path, symbol.locator);
  const algorithmId = `algorithm:${key}`;
  const stepId = (entry: IndexEntry) => `step:${key}/${entry.step!.ordinal}`;
  const tree = stepTree(file, symbol);
  const flows = dataflow(tree.entry, tree.steps);
  const params = symbol.params ?? [];
  const elements: FigureElement[] = [
    {
      id: algorithmId,
      role: "node",
      kind: symbol.kind,
      label: symbol.locator,
      parent: null,
      from: null,
      to: null,
      anchor: anchorOf(index, file, symbol),
      attributes: { params: params.join(", "), path: file.path },
    },
  ];
  const ordered: IndexEntry[] = [];
  const visit = (nodes: StepNode[], depth: number) => {
    for (const node of nodes) {
      ordered.push(node.entry);
      const step = node.entry.step!;
      elements.push({
        id: stepId(node.entry),
        role: "step",
        kind: `step.${step.kind}`,
        label: firstLine(file, node.entry) ?? caption(node.entry, params),
        parent: node.entry.parent === symbol.locator ? algorithmId : `step:${key}/${file.byLocator.get(node.entry.parent!)!.step!.ordinal}`,
        from: null,
        to: null,
        anchor: anchorOf(index, file, node.entry),
        attributes: { ordinal: step.ordinal, depth, block: step.block, defines: step.defines.join(", "), uses: step.uses.join(", "), calls: step.calls.join(", ") },
      });
      visit(node.children, depth + 1);
    }
  };
  if (tree.entry) {
    ordered.push(tree.entry);
    elements.push({
      id: stepId(tree.entry),
      role: "step",
      kind: "step.entry",
      label: firstLine(file, tree.entry) ?? caption(tree.entry, params),
      parent: algorithmId,
      from: null,
      to: null,
      anchor: anchorOf(index, file, tree.entry),
      attributes: { ordinal: "entry", depth: 0, block: "entry", defines: params.join(", "), uses: "", calls: "" },
    });
  }
  visit(tree.steps, 0);

  const byLocator = new Map(ordered.map((entry) => [entry.locator, entry]));
  const flowId = (flow: Flow) => `flow:${key}/${byLocator.get(flow.from)!.step!.ordinal}->${byLocator.get(flow.to)!.step!.ordinal}:${flow.name}`;
  for (const flow of flows) {
    elements.push({
      id: flowId(flow),
      role: "edge",
      kind: flow.loopCarried ? "dataflow.loop-carried" : "dataflow",
      label: flow.name,
      parent: null,
      from: stepId(byLocator.get(flow.from)!),
      to: stepId(byLocator.get(flow.to)!),
      anchor: null,
      attributes: { name: flow.name, loopCarried: flow.loopCarried },
    });
  }

  const frames: FigureFrame[] = ordered.map((entry, position) => {
    const incoming = flows.filter((flow) => flow.to === entry.locator);
    const sources = incoming.map((flow) => `${flow.name} from step ${byLocator.get(flow.from)!.step!.ordinal}${flow.loopCarried ? " (last turn)" : ""}`);
    const reads = sources.length > 0 ? ` Reads ${list(sources)}.` : "";
    const fullCaption = `${entry.step!.ordinal === "entry" ? "Entry" : `Step ${entry.step!.ordinal}`}: ${caption(entry, params)}${reads}`;
    const stageCaption = formatStageCaption(fullCaption, STAGE_CAPTION_MAX_WORDS);
    const frame: FigureFrame = {
      index: position,
      focus: stepId(entry),
      highlight: [stepId(entry), ...incoming.map(flowId), ...incoming.map((flow) => stepId(byLocator.get(flow.from)!))],
      caption: stageCaption,
      durationMs: Math.min(FRAME_MS_MAX, FRAME_MS + FRAME_MS_PER_FLOW * incoming.length),
      motion: "narrated-frame",
    };
    if (stageCaption !== fullCaption) frame.fullCaption = fullCaption;
    return frame;
  });

  const notes: string[] = [];
  if (ordered.length <= 1) notes.push(`${symbol.locator} has no statements to walk through`);
  if (file.text === null) notes.push("the index carries no source text, so step labels are captions");
  return finalizeFigure({
    view: "algorithm-dataflow-walkthrough",
    title: VIEW_TITLES["algorithm-dataflow-walkthrough"],
    subject: `${symbol.locator} (${index.repository}:${file.path})`,
    editions: [editionOf(index)],
    elements,
    frames,
    notes,
  });
}
