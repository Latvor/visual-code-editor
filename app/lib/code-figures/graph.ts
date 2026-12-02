// The code graph the five views read: modules, the imports between them and
// the calls between symbols, resolved across every loaded repository.
//
// A dotted module name resolves to the file that declares it. When several
// repositories declare one, the importer's own repository wins, then the one
// whose `provides` lists the module's root; anything still tied is left
// unresolved rather than picked. A dotted target (`inventory.pricing.unit_price`)
// resolves to its longest module prefix and the symbol the rest names.
//
// Calls resolve by the names a file binds: `self.x` and `cls.x` to the method
// of the enclosing class, a name defined in the file (innermost scope first),
// then a name an import binds. Calls through other objects stay unresolved;
// they are counted, never guessed.

import { byCodePoint } from "../code-canvas/canonical";
import { entryKey, isTestPath, SYMBOL_KINDS, type IndexEntry, type IndexFile, type SymbolIndex } from "./symbol-index";

export type Located = { index: SymbolIndex; file: IndexFile; entry: IndexEntry; key: string };

export type ModuleDependency = {
  /** Module key of the importing file. */
  from: string;
  /** Module key of the imported file. */
  to: string;
  /** The import entry that creates it. */
  importer: Located;
  /** Local names it binds that resolve into the target, sorted. */
  names: string[];
};

export type CallEdge = {
  from: string;
  to: string;
  via: "self" | "local" | "import";
  /** Lines of the call sites, ascending. */
  lines: number[];
};

export type CodeGraph = {
  indexes: readonly SymbolIndex[];
  /** Every entry by `repository:path#locator`. */
  entries: ReadonlyMap<string, Located>;
  modules: Located[];
  dependencies: ModuleDependency[];
  calls: CallEdge[];
  /** Per module key: imports that left the loaded code (standard library, third party). */
  externalImports: ReadonlyMap<string, number>;
  /** Per symbol key: calls that resolved to nothing loaded. */
  unresolvedCalls: ReadonlyMap<string, number>;
  /** Resolve a dotted target as seen from one repository. */
  resolveTarget(target: string, from: SymbolIndex): Located | null;
  /** The module key of an entry key. */
  moduleOf(key: string): string;
  isTest(located: Located): boolean;
};

const keyOf = (index: SymbolIndex, file: IndexFile, entry: IndexEntry) => entryKey(index.repository, file.path, entry.locator);

/** Index every file of every repository by the dotted module it declares. */
function moduleTable(indexes: readonly SymbolIndex[]) {
  const table = new Map<string, { index: SymbolIndex; file: IndexFile }[]>();
  for (const index of indexes) {
    for (const file of index.files) table.set(file.module, [...(table.get(file.module) ?? []), { index, file }]);
  }
  return table;
}

export function buildCodeGraph(indexes: readonly SymbolIndex[]): CodeGraph {
  const ordered = [...indexes].sort((a, b) => byCodePoint(a.repository, b.repository));
  const entries = new Map<string, Located>();
  const modules: Located[] = [];
  for (const index of ordered) {
    for (const file of index.files) {
      for (const entry of file.entries) {
        const located = { index, file, entry, key: keyOf(index, file, entry) };
        entries.set(located.key, located);
        if (entry.kind === "module") modules.push(located);
      }
    }
  }
  const table = moduleTable(ordered);

  function moduleFile(name: string, from: SymbolIndex): { index: SymbolIndex; file: IndexFile } | null {
    const all = table.get(name) ?? [];
    if (all.length <= 1) return all[0] ?? null;
    const own = all.filter((item) => item.index.repository === from.repository);
    if (own.length === 1) return own[0]!;
    const root = name.split(".")[0]!;
    const providers = all.filter((item) => item.index.provides.includes(root));
    return providers.length === 1 ? providers[0]! : null;
  }

  function resolveTarget(target: string, from: SymbolIndex): Located | null {
    const parts = target.split(".");
    for (let cut = parts.length; cut >= 1; cut -= 1) {
      const home = moduleFile(parts.slice(0, cut).join("."), from);
      if (!home) continue;
      const rest = parts.slice(cut);
      // The longest named symbol under the module: `Stock.add`, else `Stock`.
      for (let keep = rest.length; keep >= 1; keep -= 1) {
        const entry = home.file.byLocator.get(rest.slice(0, keep).join("."));
        if (entry && SYMBOL_KINDS.includes(entry.kind)) return { ...home, entry, key: keyOf(home.index, home.file, entry) };
      }
      const module = home.file.byLocator.get("");
      return module ? { ...home, entry: module, key: keyOf(home.index, home.file, module) } : null;
    }
    return null;
  }

  const moduleOf = (key: string) => {
    const hash = key.indexOf("#");
    return hash < 0 ? key : key.slice(0, hash);
  };

  // ---- Module dependencies, one per import entry and target file.
  const dependencies: ModuleDependency[] = [];
  const externalImports = new Map<string, number>();
  for (const module of modules) {
    const { index, file } = module;
    for (const entry of file.entries) {
      if (entry.kind !== "import") continue;
      const importer: Located = { index, file, entry, key: keyOf(index, file, entry) };
      const targets = new Map<string, Set<string>>();
      const add = (located: Located | null, name: string | null) => {
        if (!located) return;
        const to = moduleOf(located.key);
        if (to === module.key) return;
        const names = targets.get(to) ?? new Set<string>();
        if (name) names.add(name);
        targets.set(to, names);
      };
      const bindings = entry.bindings ?? [];
      if (entry.star || bindings.length === 0) add(resolveTarget(entry.module ?? "", index), null);
      for (const binding of bindings) {
        // `import a.b` binds `a` but loads `a.b`; a from-import loads each target.
        const loads = binding.target === binding.local && entry.module && entry.module !== binding.target ? entry.module : binding.target;
        add(resolveTarget(loads, index), binding.local);
      }
      if (targets.size === 0) externalImports.set(module.key, (externalImports.get(module.key) ?? 0) + 1);
      for (const [to, names] of [...targets.entries()].sort(([a], [b]) => byCodePoint(a, b))) {
        dependencies.push({ from: module.key, to, importer, names: [...names].sort(byCodePoint) });
      }
    }
  }

  // ---- Calls between symbols.
  const calls = new Map<string, CallEdge>();
  const unresolvedCalls = new Map<string, number>();
  for (const index of ordered) {
    for (const file of index.files) {
      const bindingsIn = (scope: string | null) =>
        file.entries.filter((entry) => entry.kind === "import" && (entry.parent === "" || entry.parent === scope || (scope !== null && entry.parent !== null && scope.startsWith(`${entry.parent}.`))));
      for (const entry of file.entries) {
        if (!SYMBOL_KINDS.includes(entry.kind) || !entry.calls) continue;
        const from = keyOf(index, file, entry);
        const enclosingClass = (() => {
          let at: IndexEntry | undefined = entry;
          while (at) {
            if (at.kind === "class") return at;
            at = at.parent === null ? undefined : file.byLocator.get(at.parent);
          }
          return undefined;
        })();
        const imports = bindingsIn(entry.locator);
        for (const call of entry.calls) {
          const parts = call.name.split(".");
          let target: Located | null = null;
          let via: CallEdge["via"] = "local";
          if ((parts[0] === "self" || parts[0] === "cls") && parts.length > 1 && enclosingClass) {
            const method = file.byLocator.get(`${enclosingClass.locator}.${parts[1]}`);
            if (method) {
              target = { index, file, entry: method, key: keyOf(index, file, method) };
              via = "self";
            }
          } else {
            // A name defined in the file, innermost enclosing scope first.
            const scopes: string[] = [];
            for (let scope: string | null = entry.locator; scope; scope = file.byLocator.get(scope)?.parent ?? null) scopes.push(scope);
            scopes.push("");
            for (const scope of scopes) {
              for (let keep = parts.length; keep >= 1 && !target; keep -= 1) {
                const name = parts.slice(0, keep).join(".");
                const local = file.byLocator.get(scope ? `${scope}.${name}` : name);
                if (local && SYMBOL_KINDS.includes(local.kind) && local !== entry) target = { index, file, entry: local, key: keyOf(index, file, local) };
              }
              if (target) break;
            }
            if (!target) {
              const binding = imports.flatMap((item) => item.bindings ?? []).find((item) => item.local === parts[0]);
              if (binding) {
                target = resolveTarget([binding.target, ...parts.slice(1)].join("."), index);
                via = "import";
              }
            }
          }
          if (!target || target.key === from) {
            if (!target) unresolvedCalls.set(from, (unresolvedCalls.get(from) ?? 0) + 1);
            continue;
          }
          const id = `${from}->${target.key}`;
          const edge = calls.get(id) ?? { from, to: target.key, via, lines: [] };
          edge.lines.push(call.lines[0]);
          calls.set(id, edge);
        }
      }
    }
  }
  const callList = [...calls.values()]
    .map((edge) => ({ ...edge, lines: [...new Set(edge.lines)].sort((a, b) => a - b) }))
    .sort((a, b) => byCodePoint(a.from, b.from) || byCodePoint(a.to, b.to));

  return {
    indexes: ordered,
    entries,
    modules,
    dependencies,
    calls: callList,
    externalImports,
    unresolvedCalls,
    resolveTarget,
    moduleOf,
    isTest: (located) => located.entry.test === true || isTestPath(located.file.path),
  };
}

/** Instability (Martin): efferent over all couplings, null with none. */
export function instability(afferent: number, efferent: number): number | null {
  return afferent + efferent === 0 ? null : efferent / (afferent + efferent);
}

/** Distinct modules each module depends on and is depended on by. */
export function moduleCoupling(graph: CodeGraph, keep: (moduleKey: string) => boolean = () => true) {
  const fanOut = new Map<string, Set<string>>();
  const fanIn = new Map<string, Set<string>>();
  for (const dependency of graph.dependencies) {
    if (!keep(dependency.from) || !keep(dependency.to)) continue;
    fanOut.set(dependency.from, (fanOut.get(dependency.from) ?? new Set()).add(dependency.to));
    fanIn.set(dependency.to, (fanIn.get(dependency.to) ?? new Set()).add(dependency.from));
  }
  return {
    fanOut: (key: string) => fanOut.get(key)?.size ?? 0,
    fanIn: (key: string) => fanIn.get(key)?.size ?? 0,
    outOf: (key: string) => [...(fanOut.get(key) ?? [])].sort(byCodePoint),
  };
}
