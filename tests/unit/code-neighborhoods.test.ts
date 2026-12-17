// Unit tests for the editor's information layer: diagram assets resolved to
// versioned native information ids, semantic neighbourhoods computed over them
// (independent of file containment), honest verification, and predictions
// compared with the commit that landed. Run with `npm run test:unit`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { DiagramEntity } from "../../app/lib/code-canvas/atlas";
import { diagramEntities, diagramLinks } from "../../app/lib/code-canvas/diagram-field";
import { entityForRef, parseRef } from "../../app/lib/code-canvas/information";
import {
  codeFieldGraph,
  codeIslands,
  codeNeighborhoodInput,
  islandVerificationWords,
  neighborhoodViews,
  type CodeLink,
} from "../../app/lib/code-canvas/islands";
import { buildCodeCanvas, rankHotspots, readCodeCanvas, type LiveDiagramState } from "../../app/lib/code-canvas/model";
import {
  JOIN_PHI,
  SPLIT_PHI,
  computeNeighborhoods,
  neighborhoodOf,
  type NeighborhoodInput,
  type NeighborhoodState,
} from "../../app/lib/code-canvas/neighborhoods";
import { walkSummaries } from "../../app/lib/code-canvas/verification";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => JSON.parse(readFileSync(join(here, "../../e2e/fixtures", name), "utf-8"));
const diagram = fixture("diagram-data.json");
const codeCanvas = fixture("code-canvas.json");
const specimen = fixture("code-walk-specimen.json");

/** The live diagram as the shell reads it: real test results and real code blocks. */
function liveOf(overrides: Partial<LiveDiagramState> = {}): LiveDiagramState {
  return {
    details: diagram.details,
    blocksFor: (entity) =>
      (diagram.code?.byEntity[entity] ?? []).map((id: string) => {
        const block = diagram.code.blocks[id];
        return { path: block.path, lines: `${block.lineStart}-${block.lineEnd}`, ...(block.symbol ? { symbol: block.symbol } : {}) };
      }),
    testStatusFor: (entity) => diagram.tests.byEntity[entity]?.status,
    diffStatusFor: () => undefined,
    healthLabelFor: () => undefined,
    ...overrides,
  };
}

function modelOf(section: Record<string, unknown> = codeCanvas, live = liveOf()) {
  return buildCodeCanvas(readCodeCanvas(section)!, live);
}

// ------------------------------------------------------------------ native information ids

test("every asset and drawn entity resolves to a versioned native information id", () => {
  const model = modelOf();
  const commit = model.commit;
  for (const asset of model.assets) {
    assert.ok(asset.info.id.startsWith("code:replay-service"), asset.record.id);
    assert.equal(asset.info.version, commit);
    assert.equal(asset.info.ref, `${asset.info.id}@${commit}`);
    assert.deepEqual(parseRef(asset.info.ref), { id: asset.info.id, version: commit });
  }
  const router = model.byId.get("file-router.ts")!;
  const routing = model.byId.get("asset-route-replay")!;
  assert.equal(router.info.id, "code:replay-service:src/runtime/router.ts");
  assert.equal(routing.info.id, "code:replay-service:src/runtime/router.ts#routeReplay");
  // The entity is the file; its symbol-level asset still resolves back to the same entity.
  assert.equal(model.information.byEntity.get("file-router.ts")?.id, router.info.id);
  assert.deepEqual(entityForRef(model.information, routing.info.ref), { entity: "file-router.ts", stale: false });
  assert.deepEqual(entityForRef(model.information, `${router.info.id}@0000000`), { entity: "file-router.ts", stale: true });
  assert.equal(entityForRef(model.information, "code:replay-service:src/nowhere.ts"), null);
  // An entity with no source behind it says so rather than borrowing an edition.
  const loose = model.information.byEntity.get("agent-orchestrator")!;
  assert.deepEqual([loose.id, loose.version, loose.mapped], ["diagram:agent-orchestrator", null, false]);
  // A path with an `@` in it is part of the id, not an edition.
  assert.deepEqual(parseRef("code:repo:node_modules/@scope/x.ts"), { id: "code:repo:node_modules/@scope/x.ts", version: null });
});

test("resolving ids keeps source drill, containment, hotspots and debt exactly as they were", () => {
  const model = modelOf();
  const router = model.byId.get("file-router.ts")!;
  assert.ok(router.structure.blocks.some((block) => `${block.path}:${block.lines}` === "src/runtime/router.ts:12-22"));
  assert.ok(router.structure.system, "containment still names the system");
  const ranks = rankHotspots(readCodeCanvas(codeCanvas)!.assets);
  for (const asset of model.assets) {
    assert.equal(asset.hotspotRank, ranks.get(asset.record.id));
    assert.equal(asset.debtScore, asset.record.metrics.debtScore);
  }
  assert.ok(model.debtTrend.points.length > 0);
});

// ------------------------------------------------------------------ neighbourhoods at fixed containment

const SEMANTIC = ["a1", "a2", "a3", "b1", "b2", "b3"];

/**
 * Six files in two containers whose containment deliberately crosses the two
 * semantic groups (a1, a2 and b1 in one system; a3, b2 and b3 in the other).
 * The diagram draws a1-a2-a3 and b1-b2-b3 with one link a1-b1; one typed
 * relation a3-b3 is the qualified relation the tests change.
 */
function synthetic(edition: string, opts: { qualified: boolean; renamed?: boolean }) {
  const first = opts.renamed ? "sys-renamed" : "sys-first";
  const entities: DiagramEntity[] = [
    { id: "ws", label: "Workspace", kind: "cluster", evidence: null, parent: null },
    { id: first, label: opts.renamed ? "Renamed system" : "First system", kind: "system", evidence: null, parent: "ws" },
    { id: "sys-second", label: "Second system", kind: "system", evidence: null, parent: "ws" },
    ...SEMANTIC.map((name) => ({
      id: `f-${name}`,
      label: `${name}.ts`,
      kind: "file",
      evidence: `src/${name}.ts`,
      parent: ["a1", "a2", "b1"].includes(name) ? first : "sys-second",
    })),
  ];
  const links: CodeLink[] = [
    { from: "f-a1", to: "f-a2" },
    { from: "f-a2", to: "f-a3" },
    { from: "f-b1", to: "f-b2" },
    { from: "f-b2", to: "f-b3" },
    { from: "f-a1", to: "f-b1" },
  ];
  const details = Object.fromEntries(entities.map((entity) => [entity.id, { label: entity.label, kind: entity.kind }]));
  const model = buildCodeCanvas(
    readCodeCanvas({
      format: "code-asset-canvas/1",
      repository: "repo",
      commit: edition,
      assets: SEMANTIC.map((name) => ({ id: `asset-${name}`, entity: `f-${name}`, kind: "code.module", title: `${name}.ts`, path: `src/${name}.ts`, live: "steady" })),
      relations: [{ from: "f-a3", to: "asset-b3", predicate: "depends", support: opts.qualified ? "verified" : "unverified", origin: "review" }],
    })!,
    { details, blocksFor: () => [], testStatusFor: () => undefined, diffStatusFor: () => undefined, healthLabelFor: () => undefined },
  );
  const input = codeNeighborhoodInput({ entities, links, model });
  const islands = codeIslands(codeFieldGraph({ entities, links, model, recent: [] }));
  return { input, islands, entities };
}

const members = (state: NeighborhoodState) => state.neighborhoods.map((group) => group.members.map((id) => id.replace("code:repo:src/", "").replace(".ts", "")));
const containment = (islands: ReturnType<typeof codeIslands>) => SEMANTIC.map((name) => islands.islandOf.get(`f-${name}`));

test("at fixed file containment, one qualified relation changing splits an island and changing it back rejoins it", () => {
  const cuts = [
    synthetic("c1", { qualified: true }),
    synthetic("c2", { qualified: false }),
    synthetic("c3", { qualified: false }),
    synthetic("c4", { qualified: true }),
    synthetic("c5", { qualified: true }),
  ];
  // Containment is the same at every cut: only the one relation changes.
  for (const cut of cuts) assert.deepEqual(containment(cut.islands), containment(cuts[0]!.islands));
  assert.equal(cuts[0]!.input.records.length, 6);
  assert.ok(cuts[0]!.input.records.every((record) => record.ref.endsWith("@c1")));

  const seeded = computeNeighborhoods(cuts[0]!.input).state;
  assert.deepEqual(members(seeded), [SEMANTIC]);
  const original = seeded.neighborhoods[0]!;

  // The first weak cut only marks the split as pending.
  const pending = computeNeighborhoods(cuts[1]!.input, seeded);
  assert.deepEqual(pending.events, []);
  assert.deepEqual(members(pending.state), [SEMANTIC]);
  assert.match(pending.state.neighborhoods[0]!.choice_reason, /Split pending: phi 0\.200 <= 0\.21 on 1 of 2 cuts/);

  // A repeat delivery of the same cut is not a second cut.
  assert.equal(computeNeighborhoods(cuts[1]!.input, pending.state).state, pending.state);

  // The second consecutive weak cut splits it; the larger (here, first) child keeps the id.
  const split = computeNeighborhoods(cuts[2]!.input, pending.state);
  assert.deepEqual(members(split.state), [
    ["a1", "a2", "a3"],
    ["b1", "b2", "b3"],
  ]);
  assert.equal(split.events.length, 1);
  const event = split.events[0]!;
  assert.equal(event.kind, "split");
  assert.ok(event.new_score! <= SPLIT_PHI);
  assert.deepEqual(event.from, [original.id]);
  assert.equal(event.to[0], original.id);
  assert.deepEqual(event.witnesses.map((w) => [w.from, w.to, w.origin]), [["code:repo:src/a1.ts", "code:repo:src/b1.ts", "diagram"]]);
  const [kept, child] = split.state.neighborhoods;
  assert.equal(kept!.id, original.id);
  assert.deepEqual(child!.lineage, [{ event: "split", edition: "c3", parents: [original.id] }]);
  // The one remaining bridge stays visible on both sides without merging them.
  assert.deepEqual(kept!.qualified_bridges.map((bridge) => [bridge.from, bridge.to, bridge.neighborhood]), [["code:repo:src/a1.ts", "code:repo:src/b1.ts", child!.id]]);

  // The relation qualifies again: one cut marks the join, the next makes it.
  const joining = computeNeighborhoods(cuts[3]!.input, split.state);
  assert.deepEqual(joining.events, []);
  assert.equal(joining.state.neighborhoods.length, 2);
  const joined = computeNeighborhoods(cuts[4]!.input, joining.state);
  assert.deepEqual(members(joined.state), [SEMANTIC]);
  assert.equal(joined.events[0]!.kind, "join");
  assert.ok(joined.events[0]!.new_score! >= JOIN_PHI);
  const rejoined = joined.state.neighborhoods[0]!;
  assert.equal(rejoined.id, original.id, "the rejoined island is the original island");
  assert.deepEqual(rejoined.lineage.map((entry) => entry.event), ["seeded", "split", "join"]);
  assert.deepEqual(rejoined.lineage[2]!.parents, [original.id, child!.id].sort());
  assert.match(rejoined.choice_reason, /Joined: phi 0\.333 >= 0\.3 with 2 independent pairs/);
  assert.ok(rejoined.member_refs.every((ref) => ref.endsWith("@c5")));
});

test("renaming a container leaves every neighbourhood's membership and identity where it was", () => {
  const before = synthetic("c1", { qualified: false });
  const after = synthetic("c1", { qualified: false, renamed: true });
  // Containment islands follow the rename; neighbourhoods do not.
  assert.notDeepEqual(containment(before.islands), containment(after.islands));
  assert.deepEqual(after.input.records.map((record) => record.id), before.input.records.map((record) => record.id));

  const seeded = computeNeighborhoods(before.input).state;
  const renamed = computeNeighborhoods(after.input, seeded);
  assert.deepEqual(renamed.events, []);
  assert.deepEqual(
    renamed.state.neighborhoods.map((group) => [group.id, group.members]),
    seeded.neighborhoods.map((group) => [group.id, group.members]),
  );
  // Only the facets, which weigh nothing, read the new name.
  assert.ok(renamed.state.neighborhoods.some((group) => group.domain_facets.includes("Renamed system")));
  assert.ok(!renamed.state.neighborhoods.some((group) => group.domain_facets.includes("First system")));

  // The same holds from a freshly seeded state, at a split island.
  const split = computeNeighborhoods(synthetic("c3", { qualified: false }).input, computeNeighborhoods(synthetic("c2", { qualified: false }).input, computeNeighborhoods(synthetic("c1", { qualified: true }).input).state).state).state;
  const splitRenamed = computeNeighborhoods(synthetic("c3", { qualified: false, renamed: true }).input, split).state;
  assert.deepEqual(members(splitRenamed), members(split));
  assert.deepEqual(splitRenamed.neighborhoods.map((group) => group.id), split.neighborhoods.map((group) => group.id));
});

test("input order, repeated assertions and facet changes alone change no membership", () => {
  const { input } = synthetic("c1", { qualified: false });
  const base = computeNeighborhoods(input).state;
  const shuffled: NeighborhoodInput = {
    ...input,
    records: [...input.records].reverse(),
    relations: [...input.relations, ...input.relations].reverse(),
  };
  const again = computeNeighborhoods(shuffled).state;
  assert.deepEqual(again.neighborhoods, base.neighborhoods);
  const relabelled = computeNeighborhoods({ ...input, records: input.records.map((record) => ({ ...record, facets: ["Another domain label"] })) }, base).state;
  assert.deepEqual(members(relabelled), members(base));
  assert.deepEqual(relabelled.neighborhoods.map((group) => group.id), base.neighborhoods.map((group) => group.id));
});

const node = (id: string) => ({ id, ref: `${id}@e`, facets: [] });
const rel = (from: string, to: string) => ({ from, to, predicate: "depends" as const, support: "verified" as const, origin: "test" });

test("many relations sharing one endpoint never collapse two neighbourhoods", () => {
  const records = ["a1", "a2", "a3", "b1", "b2", "b3"].map(node);
  const inner = [rel("a1", "a2"), rel("a2", "a3"), rel("b1", "b2"), rel("b2", "b3")];
  let state = computeNeighborhoods({ edition: "e1", records, relations: inner }).state;
  assert.equal(state.neighborhoods.length, 2);
  // Three relations, all from a1: strong by conductance, but only one independent endpoint pair.
  const star = [...inner, rel("a1", "b1"), rel("a1", "b2"), rel("a1", "b3")];
  for (const edition of ["e2", "e3", "e4"]) state = computeNeighborhoods({ edition, records, relations: star }, state).state;
  assert.equal(state.neighborhoods.length, 2);
  assert.equal(state.neighborhoods[0]!.qualified_bridges.length, 3);
});

test("a partial cut changes nothing, and isolated records stay unplaced", () => {
  const { input } = synthetic("c1", { qualified: true });
  const seeded = computeNeighborhoods(input).state;
  let state = seeded;
  for (const edition of ["p1", "p2", "p3"]) {
    const weak = synthetic(edition, { qualified: false }).input;
    state = computeNeighborhoods({ ...weak, complete: false }, state).state;
  }
  assert.deepEqual(members(state), members(seeded));
  assert.equal(state.partial, true);
  assert.ok(state.neighborhoods.every((group) => group.coverage.partial));

  const lone = computeNeighborhoods({ edition: "e", records: [node("x"), node("y"), node("z")], relations: [rel("x", "y")] }).state;
  assert.deepEqual(lone.unplaced, ["z"]);
  assert.equal(neighborhoodOf(lone, "z"), null);
  assert.deepEqual(neighborhoodOf(lone, "x")?.members, ["x", "y"]);
});

test("a large group is cut by a bounded spectral sweep", () => {
  const left = Array.from({ length: 10 }, (_, i) => `l${String(i).padStart(2, "0")}`);
  const right = Array.from({ length: 10 }, (_, i) => `r${String(i).padStart(2, "0")}`);
  const relations = [left, right].flatMap((side) => side.flatMap((a, i) => side.slice(i + 1).map((b) => rel(a, b))));
  relations.push(rel("l00", "r00"));
  const state = computeNeighborhoods({ edition: "e", records: [...left, ...right].map(node), relations }).state;
  assert.deepEqual(state.neighborhoods.map((group) => group.members), [left, right]);
});

test("the editor's own diagram reads as neighbourhoods of native ids, titled by what draws them", () => {
  const model = modelOf();
  const input = codeNeighborhoodInput({ entities: diagramEntities(diagram), links: diagramLinks(diagram), model });
  const state = computeNeighborhoods(input).state;
  assert.ok(state.neighborhoods.length > 0);
  const views = neighborhoodViews(state, input.entityOf, (entity) => diagram.details[entity]?.label ?? entity);
  const router = views.find((view) => view.entities.includes("file-router.ts"));
  assert.ok(router, "the router sits in a neighbourhood");
  assert.ok(state.neighborhoods.every((group) => group.members.every((id) => id.startsWith("code:") || id.startsWith("diagram:"))));
});

// ------------------------------------------------------------------ verification

test("a leaf with no verification evidence is unknown, never done", () => {
  const model = modelOf();
  const graph = codeFieldGraph({ entities: diagramEntities(diagram), links: diagramLinks(diagram), model, recent: [] });
  const state = (id: string) => graph.nodes.find((item) => item.id === id)!;
  // No test and no walk read this file: unknown, with no rung.
  assert.equal(model.verification.byEntity.get("file-1.py")?.state, "unknown");
  assert.deepEqual([state("file-1.py").state, state("file-1.py").rung], ["unknown", null]);
  assert.equal(model.byId.get("asset-replay-normalizer")!.verification.state, "unknown");
  assert.ok(!graph.nodes.some((item) => item.kind === "artifact" && item.state === "done" && model.verification.byEntity.get(item.id)?.state !== "verified"));

  // A passing run makes the same leaf done.
  const passing = modelOf(codeCanvas, liveOf({ testStatusFor: (entity) => (entity === "file-1.py" ? "passed" : diagram.tests.byEntity[entity]?.status) }));
  const verified = codeFieldGraph({ entities: diagramEntities(diagram), links: diagramLinks(diagram), model: passing, recent: [] });
  const leaf = verified.nodes.find((item) => item.id === "file-1.py")!;
  assert.deepEqual([leaf.state, leaf.rung], ["done", "in_use"]);
  assert.equal(passing.verification.byEntity.get("file-1.py")?.state, "verified");

  // With no code measured at all, nothing is done.
  const bare = codeFieldGraph({ entities: diagramEntities(diagram), links: diagramLinks(diagram), model: null, recent: [] });
  assert.ok(!bare.nodes.some((item) => item.state === "done"));
});

// ------------------------------------------------------------------ predictions

test("a selected prediction opens its base, expected symbol, confirming or drifting commit and exact source range", () => {
  const model = modelOf({ ...codeCanvas, ...specimen });
  const confirmed = model.predictionById.get("pred-route-replay")!;
  assert.equal(confirmed.verdict, "confirmed");
  assert.equal(confirmed.record.base, "9d2e4b1c0a7f63e58b14c2d9f0e7a6b5c4d3e2f1");
  assert.deepEqual(confirmed.record.expected, { path: "src/runtime/router.ts", symbol: "routeReplay" });
  assert.equal(confirmed.commit, model.commit);
  assert.deepEqual(confirmed.range, { path: "src/runtime/router.ts", start: 12, end: 22 });
  assert.deepEqual(confirmed.paths.map((item) => item.outcome), Array(6).fill("landed"));
  assert.equal(confirmed.info.ref, "code:replay-service:src/runtime/router.ts#routeReplay@9d2e4b1c0a7f63e58b14c2d9f0e7a6b5c4d3e2f1");
  assert.equal(confirmed.object.hover.kindLabel, "Prediction (code replay)");
  assert.deepEqual(model.byId.get("asset-route-replay")!.predictions.map((item) => item.record.id), ["pred-route-replay"]);

  const drifted = model.predictionById.get("pred-replay-recovery")!;
  assert.equal(drifted.verdict, "drifted");
  assert.equal(drifted.commit, "7a41c0e2d9b8f6a5e4c3b2a1908f7e6d5c4b3a29");
  assert.deepEqual(drifted.range, { path: "src/runtime/replay-recovery.ts", start: 8, end: 41 });
  assert.deepEqual(drifted.drift, [
    "Expected src/runtime/replay-worker.ts#recoverBatch, landed as src/runtime/replay-recovery.ts#recoverBatch",
    "1 expected path not touched",
    "1 path touched that it did not expect",
  ]);

  const open = model.predictionById.get("pred-adapter-split")!;
  assert.deepEqual([open.verdict, open.commit, open.range], ["open", null, null]);
});

// ------------------------------------------------------------------ the dated walk specimen

test("the dated walk keeps its outcomes apart, and its unread route and unexercised drag stay visible at overview and close zoom", () => {
  const model = modelOf({ ...codeCanvas, ...specimen });
  const [walk] = walkSummaries(model.walks, model.verification);
  assert.deepEqual([walk!.date, walk!.passed, walk!.failed, walk!.timeouts], ["2026-11-24", 8, 0, 19]);
  assert.deepEqual(walk!.gaps.map((gap) => [gap.kind, gap.what, gap.entity]), [
    ["unread", "/desk", "file-router.ts"],
    ["unexercised", "drag", "file-entry.ts"],
  ]);

  const islands = codeIslands(codeFieldGraph({ entities: diagramEntities(diagram), links: diagramLinks(diagram), model, recent: [] }));
  // Overview, L0 (the workspace) and L1 (its domain island): both gaps are counted where they sit.
  for (const id of ["cluster-alpha", "system-a3"]) {
    const words = islandVerificationWords(islands, model, id);
    assert.ok(words.includes("1 unread route"), id);
    assert.match(words, /1 unexercised/, id);
    assert.match(words, /unknown/, id);
  }
  assert.doesNotMatch(islandVerificationWords(islands, model, "cluster-beta"), /unread|unexercised/);

  // Close zoom: the pieces themselves carry the gaps, and passing runs do not make them verified.
  const router = model.byId.get("file-router.ts")!.verification;
  const entry = model.byId.get("file-entry.ts")!.verification;
  assert.deepEqual([router.state, router.gaps.map((gap) => gap.kind)], ["partial", ["unread"]]);
  assert.deepEqual([entry.state, entry.gaps.map((gap) => gap.kind)], ["partial", ["unexercised"]]);
  assert.ok(router.evidence.some((item) => item.outcome === "timeout" && item.count === 19));
  const graph = islands.graph;
  assert.notEqual(graph.nodes.find((item) => item.id === "file-entry.ts")?.state, "done");
});

test("nothing in the information layer names a deployment", () => {
  for (const file of ["information.ts", "neighborhoods.ts", "verification.ts"]) {
    const source = readFileSync(join(here, "../../app/lib/code-canvas", file), "utf-8").toLowerCase();
    for (const word of ["replay", "alpha", "beta", "desk", "cluster-", "system-a"]) assert.ok(!source.includes(word), `${file}: ${word}`);
  }
});
