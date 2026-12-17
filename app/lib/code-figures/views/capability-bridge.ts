// Capability-to-Code Bridge: each capability (read through the shared
// `capability-view/1` contract, so a payload Business would refuse is refused
// here too) joined to the exact symbols that carry it and the tests that
// exercise those symbols.
//
// A carrier named by path and symbol anchors to that AST symbol; by path alone,
// to the module; by symbol alone, to the one symbol of that name in the
// repository. A carrier the index does not hold becomes a visible gap with no
// anchor. A carrier named at another commit than the index is anchored at the
// index's commit and says so. A test verifies a carrier when it calls it, or
// constructs the class a carrier method belongs to (weaker evidence, labelled).

import { byCodePoint } from "../../code-canvas/canonical";
import { codeKey, readCapability, type CodeAssetRef } from "../../code-canvas/capability";
import { anchorOf, editionOf, finalizeFigure, VIEW_TITLES, type ArtifactLinkedFigure, type FigureElement } from "../figure";
import { buildCodeGraph, type CodeGraph, type Located } from "../graph";
import { entryKey, SYMBOL_KINDS, type SymbolIndex } from "../symbol-index";

export type CapabilityBridgeInput = {
  indexes: readonly SymbolIndex[];
  /** `capability-view/1` payloads or `latvor-canvas-object/1` descriptors. */
  capabilities: readonly unknown[];
};

type Carrier = { ref: CodeAssetRef; located: Located | null; reason: string };

function locate(graph: CodeGraph, ref: CodeAssetRef): Carrier {
  const index = graph.indexes.find((candidate) => candidate.repository === ref.repository);
  if (!index) return { ref, located: null, reason: `no index of ${ref.repository} is loaded` };
  const at = (path: string, locator: string) => graph.entries.get(entryKey(index.repository, path, locator)) ?? null;
  if (ref.path) {
    const located = at(ref.path, ref.symbol ?? "");
    if (located && (ref.symbol === null || SYMBOL_KINDS.includes(located.entry.kind))) return { ref, located, reason: "" };
    return { ref, located: null, reason: `${codeKey(ref.repository, ref.path, ref.symbol)} is not in the index at ${index.commit.slice(0, 12)}` };
  }
  if (ref.symbol) {
    const named = index.files.flatMap((file) => {
      const entry = file.byLocator.get(ref.symbol!);
      return entry && SYMBOL_KINDS.includes(entry.kind) ? [graph.entries.get(entryKey(index.repository, file.path, entry.locator))!] : [];
    });
    if (named.length === 1) return { ref, located: named[0]!, reason: "" };
    return { ref, located: null, reason: named.length === 0 ? `${ref.symbol} is not in ${ref.repository}` : `${named.length} symbols are named ${ref.symbol}` };
  }
  return { ref, located: null, reason: `${ref.repository} names no file or symbol` };
}

/** Each test symbol and the carriers it reaches, with the evidence. */
function verifiers(graph: CodeGraph, carriers: ReadonlyMap<string, Located>) {
  const found = new Map<string, Map<string, "call" | "class">>();
  const note = (test: string, carrier: string, evidence: "call" | "class") => {
    const reached = found.get(test) ?? new Map<string, "call" | "class">();
    if (reached.get(carrier) !== "call") reached.set(carrier, evidence);
    found.set(test, reached);
  };
  for (const edge of graph.calls) {
    const caller = graph.entries.get(edge.from);
    if (!caller || !graph.isTest(caller)) continue;
    for (const [key, carrier] of carriers) {
      if (edge.to === key) note(edge.from, key, "call");
      else if (carrier.entry.kind === "method" && edge.to === entryKey(carrier.index.repository, carrier.file.path, carrier.entry.parent ?? "")) {
        note(edge.from, key, "class");
      }
    }
  }
  return found;
}

export function buildCapabilityBridge(input: CapabilityBridgeInput): ArtifactLinkedFigure {
  const graph = buildCodeGraph(input.indexes);
  const elements: FigureElement[] = [];
  const notes: string[] = [];
  const carriers = new Map<string, Located>();
  const drawn = new Set<string>();

  const capabilities = input.capabilities.flatMap((payload, position) => {
    const read = readCapability(payload);
    if (!read.ok) {
      notes.push(`capability payload ${position + 1} refused: ${read.reason}`);
      return [];
    }
    return [read.object];
  });
  capabilities.sort((a, b) => byCodePoint(a.object_id, b.object_id));

  for (const object of capabilities) {
    const { view } = object;
    const id = `capability:${object.object_id}`;
    const refs = [...view.assets];
    if (view.subject.domain === "code" && !refs.some((ref) => codeKey(ref.repository, ref.path, ref.symbol) === subjectCode(view.subject))) {
      refs.push({ repository: view.subject.repository, commit: view.subject.commit, path: view.subject.path, symbol: view.subject.symbol });
    }
    let anchored = 0;
    for (const ref of refs) {
      const carrier = locate(graph, ref);
      const named = codeKey(ref.repository, ref.path, ref.symbol);
      if (!carrier.located) {
        if (drawn.has(`gap:${object.object_id}:${named}`)) continue;
        drawn.add(`gap:${object.object_id}:${named}`);
        elements.push({
          id: `gap:${object.object_id}:${named}`,
          role: "finding",
          kind: "unanchored",
          label: carrier.reason,
          parent: id,
          from: null,
          to: null,
          anchor: null,
          attributes: { named, commit: ref.commit },
        });
        continue;
      }
      anchored += 1;
      const located = carrier.located;
      const nodeId = `symbol:${located.key}`;
      if (!carriers.has(located.key)) {
        carriers.set(located.key, located);
        elements.push({
          id: nodeId,
          role: "node",
          kind: located.entry.kind,
          label: located.entry.locator || located.file.module,
          parent: `repository:${located.index.repository}`,
          from: null,
          to: null,
          anchor: anchorOf(located.index, located.file, located.entry),
          attributes: { path: located.file.path },
        });
      }
      const carries = `carries:${object.object_id}->${located.key}`;
      if (drawn.has(carries)) continue;
      drawn.add(carries);
      elements.push({
        id: carries,
        role: "edge",
        kind: "carries",
        label: "carries",
        parent: null,
        from: id,
        to: nodeId,
        anchor: null,
        attributes: { namedAt: ref.commit, anchoredAt: located.index.commit, commitMatches: ref.commit === located.index.commit },
      });
    }
    elements.push({
      id,
      role: "node",
      kind: "capability",
      label: view.title,
      parent: null,
      from: null,
      to: null,
      anchor: null,
      attributes: {
        capability: view.capability,
        owner: view.owner,
        maturity: view.maturity,
        state: view.state,
        subject: view.subject.domain,
        carriers: refs.length,
        anchored,
        gaps: refs.length - anchored,
      },
    });
  }

  // ---- Tests that reach the carriers.
  const reached = verifiers(graph, carriers);
  const verified = new Set<string>();
  for (const [testKey, targets] of [...reached.entries()].sort(([a], [b]) => byCodePoint(a, b))) {
    const test = graph.entries.get(testKey)!;
    elements.push({
      id: `test:${testKey}`,
      role: "node",
      kind: "test",
      label: test.entry.locator,
      parent: `repository:${test.index.repository}`,
      from: null,
      to: null,
      anchor: anchorOf(test.index, test.file, test.entry),
      attributes: { path: test.file.path },
    });
    for (const [carrier, evidence] of [...targets.entries()].sort(([a], [b]) => byCodePoint(a, b))) {
      verified.add(carrier);
      elements.push({
        id: `verifies:${testKey}->${carrier}`,
        role: "edge",
        kind: evidence === "call" ? "verifies" : "verifies.via-class",
        label: evidence === "call" ? "calls" : "constructs its class",
        parent: null,
        from: `test:${testKey}`,
        to: `symbol:${carrier}`,
        anchor: null,
        attributes: { evidence },
      });
    }
  }

  // Each capability counts the carriers some test reaches.
  for (const element of elements) {
    if (element.kind !== "capability") continue;
    const own = elements.filter((edge) => edge.kind === "carries" && edge.from === element.id).map((edge) => edge.to!.slice("symbol:".length));
    element.attributes.verified = own.filter((key) => verified.has(key)).length;
  }
  for (const [key, located] of carriers) {
    if (!verified.has(key)) notes.push(`no loaded test reaches ${located.entry.locator || located.file.module} (${located.index.repository})`);
  }

  const repositories = new Set([...carriers.values(), ...[...reached.keys()].map((key) => graph.entries.get(key)!)].map((located) => located.index.repository));
  for (const repository of [...repositories].sort(byCodePoint)) {
    const index = graph.indexes.find((candidate) => candidate.repository === repository)!;
    elements.push({
      id: `repository:${repository}`,
      role: "region",
      kind: "repository",
      label: repository,
      parent: null,
      from: null,
      to: null,
      anchor: null,
      attributes: { commit: index.commit },
    });
  }
  if (capabilities.length === 0) notes.push("no capability payload was read");
  return finalizeFigure({
    view: "capability-code-bridge",
    title: VIEW_TITLES["capability-code-bridge"],
    subject: capabilities.map((object) => object.view.title).join(", ") || "No capabilities",
    editions: graph.indexes.filter((index) => repositories.has(index.repository)).map(editionOf),
    elements,
    notes,
  });
}

function subjectCode(subject: { domain: "code"; repository: string; path: string | null; symbol: string | null } | { domain: "business" }): string {
  return subject.domain === "code" ? codeKey(subject.repository, subject.path, subject.symbol) : "";
}
