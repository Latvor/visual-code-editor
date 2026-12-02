// Architecture & Boundary Atlas: the code's boundaries as regions, its modules
// and top-level symbols inside them, and every import between modules as an
// edge anchored to the exact import statement.
//
// Boundaries come from declared rules when there are any (a rule names path
// prefixes and the boundaries it may depend on); otherwise each folder of each
// repository is one. With rules, every import edge says whether it is allowed,
// and a module no rule covers sits in a visible "no boundary" region rather
// than in a guessed one. Tests are left out unless asked for.

import { byCodePoint } from "../../code-canvas/canonical";
import { anchorOf, editionOf, finalizeFigure, VIEW_TITLES, type ArtifactLinkedFigure, type FigureElement } from "../figure";
import { buildCodeGraph, instability, moduleCoupling, type CodeGraph, type Located } from "../graph";
import { SYMBOL_KINDS, type SymbolIndex } from "../symbol-index";

export type BoundaryRule = {
  id: string;
  title: string;
  /** Limit the rule to one repository; it applies to every repository when absent. */
  repository?: string;
  /** Path prefixes ("inventory/storage.py", "inventory/adapters/"). */
  paths: string[];
  /** Rule ids this boundary may import from; its own id is always allowed. */
  mayDependOn: string[];
};

export type BoundaryAtlasInput = {
  indexes: readonly SymbolIndex[];
  boundaries?: readonly BoundaryRule[];
  includeTests?: boolean;
};

export type Boundary = { id: string; title: string; repository: string; rule: BoundaryRule | null };

const UNASSIGNED = "unassigned";

/** The boundary a module sits in: the first matching rule, its folder when there are no rules. */
export function boundaryOf(located: Located, rules: readonly BoundaryRule[]): Boundary {
  const { repository } = located.index;
  const path = located.file.path;
  if (rules.length === 0) {
    const slash = path.lastIndexOf("/");
    const folder = slash < 0 ? "." : path.slice(0, slash);
    return { id: `boundary:${repository}:${folder}`, title: folder === "." ? repository : folder, repository, rule: null };
  }
  const rule = rules.find((candidate) => (!candidate.repository || candidate.repository === repository) && candidate.paths.some((prefix) => path === prefix || path.startsWith(prefix)));
  if (!rule) return { id: `boundary:${repository}:${UNASSIGNED}`, title: `${repository} (no boundary)`, repository, rule: null };
  return { id: `boundary:${repository}:${rule.id}`, title: rule.title, repository, rule };
}

/** Allowed (true), forbidden (false) or unruled (null) for an import between two boundaries. */
export function dependencyAllowed(from: Boundary, to: Boundary, rules: readonly BoundaryRule[]): boolean | null {
  if (rules.length === 0 || !from.rule || !to.rule) return null;
  if (from.rule.id === to.rule.id) return true;
  return from.rule.mayDependOn.includes(to.rule.id);
}

export function modulesInScope(graph: CodeGraph, includeTests: boolean): Located[] {
  return graph.modules.filter((module) => includeTests || !graph.isTest(module));
}

export function buildBoundaryAtlas(input: BoundaryAtlasInput): ArtifactLinkedFigure {
  const rules = input.boundaries ?? [];
  const graph = buildCodeGraph(input.indexes);
  const modules = modulesInScope(graph, input.includeTests === true);
  const inScope = new Set(modules.map((module) => module.key));
  const coupling = moduleCoupling(graph, (key) => inScope.has(key));
  const boundaryOfModule = new Map(modules.map((module) => [module.key, boundaryOf(module, rules)]));
  const elements: FigureElement[] = [];
  const notes: string[] = [];

  for (const index of graph.indexes) {
    elements.push({
      id: `repository:${index.repository}`,
      role: "region",
      kind: "repository",
      label: index.repository,
      parent: null,
      from: null,
      to: null,
      anchor: null,
      attributes: { commit: index.commit, files: index.files.length },
    });
  }

  // ---- Boundaries, with their coupling to other boundaries.
  const boundaries = new Map<string, Boundary>();
  for (const boundary of boundaryOfModule.values()) boundaries.set(boundary.id, boundary);
  const boundaryEdges = new Map<string, { from: Boundary; to: Boundary; imports: number; forbidden: number }>();
  for (const dependency of graph.dependencies) {
    const from = boundaryOfModule.get(dependency.from);
    const to = boundaryOfModule.get(dependency.to);
    if (!from || !to || from.id === to.id) continue;
    const id = `${from.id}->${to.id}`;
    const edge = boundaryEdges.get(id) ?? { from, to, imports: 0, forbidden: 0 };
    edge.imports += 1;
    if (dependencyAllowed(from, to, rules) === false) edge.forbidden += 1;
    boundaryEdges.set(id, edge);
  }
  for (const boundary of [...boundaries.values()].sort((a, b) => byCodePoint(a.id, b.id))) {
    const members = modules.filter((module) => boundaryOfModule.get(module.key)?.id === boundary.id);
    const efferent = new Set([...boundaryEdges.values()].filter((edge) => edge.from.id === boundary.id).map((edge) => edge.to.id)).size;
    const afferent = new Set([...boundaryEdges.values()].filter((edge) => edge.to.id === boundary.id).map((edge) => edge.from.id)).size;
    elements.push({
      id: boundary.id,
      role: "region",
      kind: boundary.rule ? "boundary" : rules.length > 0 ? "boundary.unassigned" : "folder",
      label: boundary.title,
      parent: `repository:${boundary.repository}`,
      from: null,
      to: null,
      anchor: null,
      attributes: {
        modules: members.length,
        symbols: members.reduce((total, module) => total + module.file.entries.filter((entry) => SYMBOL_KINDS.includes(entry.kind) && entry.parent === "").length, 0),
        fanIn: afferent,
        fanOut: efferent,
        instability: instability(afferent, efferent),
        mayDependOn: boundary.rule ? [...boundary.rule.mayDependOn].sort(byCodePoint).join(", ") : null,
      },
    });
    if (rules.length > 0 && !boundary.rule) notes.push(`${members.length} module(s) of ${boundary.repository} sit outside every declared boundary`);
  }
  for (const [id, edge] of [...boundaryEdges.entries()].sort(([a], [b]) => byCodePoint(a, b))) {
    elements.push({
      id: `boundary-dependency:${id}`,
      role: "edge",
      kind: "boundary-dependency",
      label: `${edge.imports} import${edge.imports === 1 ? "" : "s"}`,
      parent: null,
      from: edge.from.id,
      to: edge.to.id,
      anchor: null,
      attributes: { imports: edge.imports, forbidden: edge.forbidden, allowed: dependencyAllowed(edge.from, edge.to, rules) },
    });
  }

  // ---- Modules and their top-level symbols.
  for (const module of modules) {
    const symbols = module.file.entries.filter((entry) => SYMBOL_KINDS.includes(entry.kind) && entry.parent === "");
    elements.push({
      id: `module:${module.key}`,
      role: "node",
      kind: "module",
      label: module.file.module,
      parent: boundaryOfModule.get(module.key)!.id,
      from: null,
      to: null,
      anchor: anchorOf(module.index, module.file, module.entry),
      attributes: {
        path: module.file.path,
        lines: module.entry.lines[1],
        symbols: symbols.length,
        fanIn: coupling.fanIn(module.key),
        fanOut: coupling.fanOut(module.key),
        instability: instability(coupling.fanIn(module.key), coupling.fanOut(module.key)),
        externalImports: graph.externalImports.get(module.key) ?? 0,
      },
    });
    for (const entry of symbols) {
      elements.push({
        id: `symbol:${module.key}#${entry.locator}`,
        role: "node",
        kind: entry.kind,
        label: entry.locator,
        parent: `module:${module.key}`,
        from: null,
        to: null,
        anchor: anchorOf(module.index, module.file, entry),
        attributes: { lines: entry.lines[1] - entry.lines[0] + 1, calls: entry.calls?.length ?? 0 },
      });
    }
  }

  // ---- One edge per import statement and the module it reaches.
  for (const dependency of graph.dependencies) {
    if (!inScope.has(dependency.from) || !inScope.has(dependency.to)) continue;
    const from = boundaryOfModule.get(dependency.from)!;
    const to = boundaryOfModule.get(dependency.to)!;
    const allowed = dependencyAllowed(from, to, rules);
    const target = graph.entries.get(dependency.to)!;
    elements.push({
      id: `dependency:${dependency.importer.key}->${dependency.to}`,
      role: "edge",
      kind: allowed === false ? "dependency.forbidden" : "dependency",
      label: dependency.names.length > 0 ? dependency.names.join(", ") : target.file.module,
      parent: null,
      from: `module:${dependency.from}`,
      to: `module:${dependency.to}`,
      anchor: anchorOf(dependency.importer.index, dependency.importer.file, dependency.importer.entry),
      attributes: {
        crossesBoundary: from.id !== to.id,
        crossesRepository: from.repository !== to.repository,
        allowed,
        rule: allowed === false ? `${from.rule!.id} may not depend on ${to.rule!.id}` : null,
      },
    });
  }

  const external = [...graph.externalImports.entries()].filter(([key]) => inScope.has(key)).reduce((total, [, n]) => total + n, 0);
  if (external > 0) notes.push(`${external} import(s) reach code outside the loaded repositories and are not drawn`);
  const repositories = graph.indexes.map((index) => index.repository);
  return finalizeFigure({
    view: "architecture-boundary-atlas",
    title: VIEW_TITLES["architecture-boundary-atlas"],
    subject: repositories.join(", "),
    editions: graph.indexes.map(editionOf),
    elements,
    notes,
  });
}
