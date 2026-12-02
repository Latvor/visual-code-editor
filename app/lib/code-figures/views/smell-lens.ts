// Architectural Smell & Misplacement Lens: findings about the shape of the
// code, each anchored to the exact source that shows it, with the evidence
// drawn as edges under it.
//
//   smell.cycle               modules that import each other (Tarjan SCC);
//                             anchored to the cycle's first import statement
//   smell.boundary-violation  an import a declared boundary forbids
//   smell.misplaced-symbol    a function or class whose calls go mostly to one
//                             other module: it likely belongs there
//   smell.misplaced-module    a module coupled mostly to another boundary
//   smell.hub                 a module many depend on that depends on many
//   smell.god-module          a module too large and too outward-coupled
//   smell.unstable-dependency a stable module depending on a much less stable one
//
// Every threshold is a named constant and can be overridden, so the same code
// and thresholds always give the same findings.

import { byCodePoint } from "../../code-canvas/canonical";
import { anchorOf, editionOf, finalizeFigure, VIEW_TITLES, type ArtifactLinkedFigure, type AttributeValue, type FigureElement } from "../figure";
import { buildCodeGraph, instability, moduleCoupling, type CodeGraph, type Located, type ModuleDependency } from "../graph";
import { SYMBOL_KINDS, type SymbolIndex } from "../symbol-index";
import { boundaryOf, dependencyAllowed, modulesInScope, type BoundaryRule } from "./boundary-atlas";

export type SmellThresholds = {
  /** Calls into one other module at or above which a symbol may be misplaced. */
  misplacedCalls: number;
  /** ...when they are at least this many times its calls into its own module. */
  misplacedRatio: number;
  /** Imports to and from one other boundary at or above which a module may be misplaced. */
  misplacedModuleEdges: number;
  hubFanIn: number;
  hubFanOut: number;
  godSymbols: number;
  godLines: number;
  godFanOut: number;
  /** Instability gap at or above which a dependency points the wrong way. */
  unstableGap: number;
};

export const SMELL_THRESHOLDS: SmellThresholds = {
  misplacedCalls: 3,
  misplacedRatio: 2,
  misplacedModuleEdges: 3,
  hubFanIn: 5,
  hubFanOut: 5,
  godSymbols: 20,
  godLines: 500,
  godFanOut: 8,
  unstableGap: 0.5,
};

export type SmellLensInput = {
  indexes: readonly SymbolIndex[];
  boundaries?: readonly BoundaryRule[];
  thresholds?: Partial<SmellThresholds>;
  includeTests?: boolean;
};

type Severity = "high" | "medium" | "low";
const SEVERITY_RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** Strongly connected components of the module graph, each sorted, the list sorted by first member. */
export function moduleCycles(nodes: readonly string[], edges: ReadonlyMap<string, readonly string[]>): string[][] {
  let counter = 0;
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  const connect = (node: string) => {
    order.set(node, counter);
    low.set(node, counter);
    counter += 1;
    stack.push(node);
    onStack.add(node);
    for (const next of edges.get(node) ?? []) {
      if (!order.has(next)) {
        connect(next);
        low.set(node, Math.min(low.get(node)!, low.get(next)!));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node)!, order.get(next)!));
      }
    }
    if (low.get(node) === order.get(node)) {
      const component: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      if (component.length > 1) components.push(component.sort(byCodePoint));
    }
  };
  for (const node of [...nodes].sort(byCodePoint)) if (!order.has(node)) connect(node);
  return components.sort((a, b) => byCodePoint(a[0]!, b[0]!));
}

export function buildSmellLens(input: SmellLensInput): ArtifactLinkedFigure {
  const limits = { ...SMELL_THRESHOLDS, ...input.thresholds };
  const rules = input.boundaries ?? [];
  const graph = buildCodeGraph(input.indexes);
  const modules = modulesInScope(graph, input.includeTests === true);
  const inScope = new Set(modules.map((module) => module.key));
  const coupling = moduleCoupling(graph, (key) => inScope.has(key));
  const dependencies = graph.dependencies.filter((dependency) => inScope.has(dependency.from) && inScope.has(dependency.to));
  const boundary = new Map(modules.map((module) => [module.key, boundaryOf(module, rules)]));
  const elements: FigureElement[] = [];
  const drawnModules = new Set<string>();
  const findings: { id: string; severity: Severity }[] = [];

  const moduleNode = (key: string) => {
    const id = `module:${key}`;
    if (!drawnModules.has(key)) {
      drawnModules.add(key);
      const module = graph.entries.get(key)!;
      elements.push({
        id,
        role: "node",
        kind: "module",
        label: module.file.module,
        parent: null,
        from: null,
        to: null,
        anchor: anchorOf(module.index, module.file, module.entry),
        attributes: { repository: module.index.repository, path: module.file.path, fanIn: coupling.fanIn(key), fanOut: coupling.fanOut(key), instability: instability(coupling.fanIn(key), coupling.fanOut(key)) },
      });
    }
    return id;
  };
  const finding = (
    id: string,
    kind: string,
    severity: Severity,
    label: string,
    anchorAt: Located,
    attributes: Record<string, AttributeValue>,
  ) => {
    findings.push({ id, severity });
    elements.push({ id, role: "finding", kind, label, parent: null, from: null, to: null, anchor: anchorOf(anchorAt.index, anchorAt.file, anchorAt.entry), attributes: { severity, rule: kind.slice("smell.".length), ...attributes } });
  };
  const importEvidence = (findingId: string, dependency: ModuleDependency) => {
    elements.push({
      id: `${findingId}/import:${dependency.importer.key}->${dependency.to}`,
      role: "edge",
      kind: "evidence.import",
      label: dependency.names.join(", ") || graph.entries.get(dependency.to)!.file.module,
      parent: findingId,
      from: moduleNode(dependency.from),
      to: moduleNode(dependency.to),
      anchor: anchorOf(dependency.importer.index, dependency.importer.file, dependency.importer.entry),
      attributes: {},
    });
  };
  const moduleName = (key: string) => graph.entries.get(key)!.file.module;

  // ---- Import cycles.
  const out = new Map<string, string[]>();
  for (const dependency of dependencies) out.set(dependency.from, [...new Set([...(out.get(dependency.from) ?? []), dependency.to])].sort(byCodePoint));
  for (const cycle of moduleCycles([...inScope], out)) {
    const members = new Set(cycle);
    const inside = dependencies.filter((dependency) => members.has(dependency.from) && members.has(dependency.to));
    const first = [...inside].sort((a, b) => byCodePoint(a.importer.key, b.importer.key) || byCodePoint(a.to, b.to))[0]!;
    const id = `smell:cycle:${cycle.join("+")}`;
    const names = cycle.map(moduleName);
    finding(id, "smell.cycle", cycle.length > 2 ? "high" : "medium", `Import cycle: ${[...names, names[0]].join(" → ")}`, first.importer, {
      modules: cycle.length,
      imports: inside.length,
      suggestion: "Move the shared definitions into a module both can import, or invert one import.",
    });
    for (const dependency of inside) importEvidence(id, dependency);
  }

  // ---- Boundary violations.
  for (const dependency of dependencies) {
    const from = boundary.get(dependency.from)!;
    const to = boundary.get(dependency.to)!;
    if (dependencyAllowed(from, to, rules) !== false) continue;
    const id = `smell:boundary:${dependency.importer.key}->${dependency.to}`;
    finding(id, "smell.boundary-violation", "high", `${from.title} imports ${to.title}: ${moduleName(dependency.from)} → ${moduleName(dependency.to)}`, dependency.importer, {
      from: from.rule!.id,
      to: to.rule!.id,
      suggestion: `Depend on ${to.title} through a boundary ${from.title} may use (${from.rule!.mayDependOn.join(", ") || "none"}), or revise the rule.`,
    });
    importEvidence(id, dependency);
  }

  // ---- Misplaced symbols: calls leaning on one other module.
  const callsBySymbol = new Map<string, typeof graph.calls>();
  for (const edge of graph.calls) {
    const caller = graph.entries.get(edge.from)!;
    // A method's calls count for its top-level class.
    let top = caller.entry;
    while (top.parent) top = caller.file.byLocator.get(top.parent)!;
    const owner = top.kind === "module" ? caller : { ...caller, entry: top, key: `${graph.moduleOf(caller.key)}#${top.locator}` };
    if (!SYMBOL_KINDS.includes(owner.entry.kind)) continue;
    callsBySymbol.set(owner.key, [...(callsBySymbol.get(owner.key) ?? []), edge]);
  }
  for (const [symbolKey, edges] of [...callsBySymbol.entries()].sort(([a], [b]) => byCodePoint(a, b))) {
    const home = graph.moduleOf(symbolKey);
    if (!inScope.has(home)) continue;
    const perModule = new Map<string, number>();
    for (const edge of edges) {
      const target = graph.moduleOf(edge.to);
      if (target === home || inScope.has(target)) perModule.set(target, (perModule.get(target) ?? 0) + edge.lines.length);
    }
    const own = perModule.get(home) ?? 0;
    const [best, count] = [...perModule.entries()].filter(([key]) => key !== home).sort(([a, x], [b, y]) => y - x || byCodePoint(a, b))[0] ?? ["", 0];
    if (!best || count < limits.misplacedCalls || count < limits.misplacedRatio * Math.max(own, 1)) continue;
    const symbol = graph.entries.get(symbolKey)!;
    const id = `smell:misplaced:${symbolKey}`;
    finding(id, "smell.misplaced-symbol", count >= 2 * limits.misplacedCalls ? "medium" : "low", `${symbol.entry.locator} leans on ${moduleName(best)} (${count} calls) more than on ${moduleName(home)} (${own})`, symbol, {
      home: moduleName(home),
      suggested: moduleName(best),
      callsHome: own,
      callsSuggested: count,
      suggestion: `Move ${symbol.entry.locator} into ${moduleName(best)}.`,
    });
    for (const edge of edges.filter((item) => graph.moduleOf(item.to) === best)) {
      const target = graph.entries.get(edge.to)!;
      const targetId = `symbol:${edge.to}`;
      if (!elements.some((element) => element.id === targetId)) {
        elements.push({ id: targetId, role: "node", kind: target.entry.kind, label: target.entry.locator, parent: moduleNode(best), from: null, to: null, anchor: anchorOf(target.index, target.file, target.entry), attributes: {} });
      }
      elements.push({ id: `${id}/call:${edge.from}->${edge.to}`, role: "edge", kind: "evidence.call", label: `${edge.lines.length} call${edge.lines.length === 1 ? "" : "s"}`, parent: id, from: id, to: targetId, anchor: null, attributes: { lines: edge.lines.join(", ") } });
    }
  }

  // ---- Misplaced modules: coupled mostly to another boundary.
  if (new Set(boundary.values()).size > 1) {
    for (const module of modules) {
      const own = boundary.get(module.key)!;
      const tally = new Map<string, number>();
      for (const dependency of dependencies) {
        const other = dependency.from === module.key ? dependency.to : dependency.to === module.key ? dependency.from : null;
        if (!other) continue;
        const id = boundary.get(other)!.id;
        tally.set(id, (tally.get(id) ?? 0) + 1);
      }
      const home = tally.get(own.id) ?? 0;
      const [best, count] = [...tally.entries()].filter(([id]) => id !== own.id).sort(([a, x], [b, y]) => y - x || byCodePoint(a, b))[0] ?? ["", 0];
      if (!best || count < limits.misplacedModuleEdges || count < limits.misplacedRatio * Math.max(home, 1)) continue;
      const target = [...boundary.values()].find((item) => item.id === best)!;
      finding(`smell:misplaced-module:${module.key}`, "smell.misplaced-module", "low", `${module.file.module} is coupled to ${target.title} (${count} imports) more than to ${own.title} (${home})`, module, {
        home: own.title,
        suggested: target.title,
        edgesHome: home,
        edgesSuggested: count,
        suggestion: `Move ${module.file.module} into ${target.title}.`,
      });
    }
  }

  // ---- Hubs, god modules and unstable dependencies.
  for (const module of modules) {
    const fanIn = coupling.fanIn(module.key);
    const fanOut = coupling.fanOut(module.key);
    if (fanIn >= limits.hubFanIn && fanOut >= limits.hubFanOut) {
      finding(`smell:hub:${module.key}`, "smell.hub", "medium", `${module.file.module} is a hub: ${fanIn} modules depend on it and it depends on ${fanOut}`, module, {
        fanIn,
        fanOut,
        suggestion: "Split what its dependents use from what it uses.",
      });
    }
    const symbols = module.file.entries.filter((entry) => SYMBOL_KINDS.includes(entry.kind)).length;
    const lines = module.entry.lines[1];
    if ((symbols >= limits.godSymbols || lines >= limits.godLines) && fanOut >= limits.godFanOut) {
      finding(`smell:god:${module.key}`, "smell.god-module", "medium", `${module.file.module} holds ${symbols} symbols in ${lines} lines and reaches ${fanOut} modules`, module, {
        symbols,
        lines,
        fanOut,
        suggestion: "Split it along the groups of symbols that change together.",
      });
    }
  }
  const unstable = new Set<string>();
  for (const dependency of dependencies) {
    const from = instability(coupling.fanIn(dependency.from), coupling.fanOut(dependency.from));
    const to = instability(coupling.fanIn(dependency.to), coupling.fanOut(dependency.to));
    if (from === null || to === null || to - from < limits.unstableGap) continue;
    const id = `smell:unstable:${dependency.from}->${dependency.to}`;
    if (unstable.has(id)) continue;
    unstable.add(id);
    finding(id, "smell.unstable-dependency", "low", `${moduleName(dependency.from)} (instability ${from.toFixed(2)}) depends on less stable ${moduleName(dependency.to)} (${to.toFixed(2)})`, dependency.importer, {
      instabilityFrom: from,
      instabilityTo: to,
      suggestion: `Depend on an abstraction ${moduleName(dependency.from)} owns, or make ${moduleName(dependency.to)} more stable.`,
    });
    importEvidence(id, dependency);
  }

  const counts = { high: 0, medium: 0, low: 0 };
  for (const item of findings) counts[item.severity] += 1;
  const ranked = [...findings].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || byCodePoint(a.id, b.id));
  ranked.forEach((item, position) => {
    const element = elements.find((candidate) => candidate.id === item.id)!;
    element.attributes.rank = position + 1;
  });
  const notes = findings.length === 0 ? ["no smell crossed its threshold"] : [`${counts.high} high, ${counts.medium} medium and ${counts.low} low finding(s)`];
  if (rules.length === 0) notes.push("no boundary rules were given, so folders stand in for boundaries and no import is forbidden");
  return finalizeFigure({
    view: "architectural-smell-lens",
    title: VIEW_TITLES["architectural-smell-lens"],
    subject: graph.indexes.map((index) => index.repository).join(", "),
    editions: graph.indexes.map(editionOf),
    elements,
    notes,
  });
}
