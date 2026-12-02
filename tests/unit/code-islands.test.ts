// Unit tests for the Code canvas at four scales and the intent bar's answers
// on it. The answers come from the host's own `guideFor` (managed-ai-coordination
// b2eb80c `canvasGuide.ts`, carried byte for byte), over the field graph the
// editor reads from its diagram. Run with `npm run test:unit`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { diagramEntities, diagramLinks } from "../../app/lib/code-canvas/diagram-field";
import {
  DRILL_MIN_RATIO,
  GUIDE_MAX_RATIO,
  codeFieldGraph,
  codeGuide,
  codeIslands,
  drillMinZoom,
  entitiesOfObject,
  guideMaxZoom,
  guideScope,
  isBroad,
  islandWords,
  markedNodes,
  placeGuide,
  workspaceFor,
  zoomLevelOf,
} from "../../app/lib/code-canvas/islands";
import { buildCodeCanvas, readCodeCanvas, type LiveDiagramState } from "../../app/lib/code-canvas/model";
import * as hostGuide from "../../app/lib/domain-canvas/host/features/atlas/canvasGuide";

const here = dirname(fileURLToPath(import.meta.url));
const diagram = JSON.parse(readFileSync(join(here, "../../e2e/fixtures/diagram-data.json"), "utf-8"));
const section = readCodeCanvas(JSON.parse(readFileSync(join(here, "../../e2e/fixtures/code-canvas.json"), "utf-8")))!;

function live(overrides: Partial<LiveDiagramState> = {}): LiveDiagramState {
  return {
    details: diagram.details,
    blocksFor: () => [],
    testStatusFor: (entity) => (entity === "file-replay-worker.ts" ? "failed" : undefined),
    diffStatusFor: () => undefined,
    healthLabelFor: () => undefined,
    ...overrides,
  };
}

function field(overrides: Partial<LiveDiagramState> = {}, recent: string[] = []) {
  const model = buildCodeCanvas(section, live(overrides));
  const graph = codeFieldGraph({ entities: diagramEntities(diagram), links: diagramLinks(diagram), model, recent });
  return { model, graph, islands: codeIslands(graph) };
}

const SYSTEM_SCREEN = new Set([
  "mod-group-runtime",
  "mod-group-connectors",
  "file-entry.ts",
  "file-router.ts",
  "file-replay-normalizer.ts",
  "file-replay-worker.ts",
  "file-adapter-registry.ts",
  "file-slack-adapter.ts",
  "file-dead-letter.ts",
  "agent-replay",
]);
const CLUSTER_SCREEN = new Set(["system-a1", "system-a2", "system-a3", "system-ext"]);
const ROOT_SCREEN = new Set(["cluster-alpha", "cluster-beta", "store-config", "agent-orchestrator", "external-api"]);

test("the scales are the host's own: L0 and L1 the big picture, L2 and L3 up close", () => {
  assert.equal(zoomLevelOf, hostGuide.zoomLevelOf);
  assert.equal(GUIDE_MAX_RATIO, hostGuide.GUIDE_MAX_RATIO);
  assert.equal(DRILL_MIN_RATIO, hostGuide.DRILL_MIN_RATIO);
  const fit = 0.5;
  assert.equal(zoomLevelOf(fit, fit), "L0");
  assert.equal(zoomLevelOf(guideMaxZoom(fit), fit), "L1");
  assert.equal(zoomLevelOf(drillMinZoom(fit), fit), "L2");
  assert.equal(zoomLevelOf(fit * 4, fit), "L3");
  assert.deepEqual((["L0", "L1", "L2", "L3"] as const).map(isBroad), [true, true, false, false]);
});

test("far out only islands carry a mark; up close every piece does, and an open area leaves it to them", () => {
  const nodes = [
    { id: "group", parent: null },
    { id: "a", parent: "group" },
    { id: "b", parent: "group" },
    { id: "loose", parent: null },
    { id: "plain", parent: "group" },
  ];
  const objects: Record<string, { kind: string }> = { group: { kind: "area" }, a: { kind: "module" }, b: { kind: "hotspot" }, loose: { kind: "debt" } };
  const objectFor = (id: string) => objects[id];
  for (const level of ["L0", "L1"] as const) assert.deepEqual([...markedNodes(nodes, objectFor, level)].sort(), ["group", "loose"]);
  for (const level of ["L2", "L3"] as const) assert.deepEqual([...markedNodes(nodes, objectFor, level)].sort(), ["a", "b", "loose"]);
  // An island whose container holds no code itself still marks its own pieces far out.
  const bare = (id: string) => (id === "group" ? undefined : objects[id]);
  assert.deepEqual([...markedNodes(nodes, bare, "L0")].sort(), ["a", "b", "loose"]);
});

test("the code field: failing is stuck, what rests on it is held up, changing is moving, the rest is in use", () => {
  const { graph } = field({}, ["file-entry.ts"]);
  const state = (id: string) => graph.nodes.find((node) => node.id === id)?.state;
  assert.equal(state("file-replay-worker.ts"), "stuck");
  assert.equal(state("file-replay-normalizer.ts"), "moving");
  assert.equal(state("file-entry.ts"), "moving");
  for (const id of ["file-router.ts", "file-slack-adapter.ts", "agent-replay"]) assert.equal(state(id), "waiting", id);
  assert.equal(graph.nodes.find((node) => node.id === "system-a3")?.kind, "goal");
  assert.ok(graph.edges.every((edge) => edge.kind === "depends"));
  assert.ok(graph.edges.some((edge) => edge.from === "file-replay-normalizer.ts" && edge.to === "file-replay-worker.ts"));
  // Links between containers summarise their pieces and stay out of the field.
  assert.ok(!graph.edges.some((edge) => edge.from === "cluster-alpha"));

  const calm = field({ testStatusFor: () => undefined }).graph;
  assert.ok(!calm.nodes.some((node) => node.state === "stuck" || node.state === "waiting"));
});

test("every workspace is an island at L0, and its domain islands at L1, each with the host's count words", () => {
  const { islands } = field();
  assert.deepEqual(
    islands.workspaces.map((workspace) => [workspace.id, workspace.title]),
    [
      ["cluster-alpha", "Alpha"],
      ["cluster-beta", "Beta"],
    ],
  );
  const alpha = islands.workspaces[0]!;
  assert.deepEqual([alpha.counts?.stuck, alpha.counts?.moving], [1, 1]);
  assert.ok(alpha.goals.includes("Telemetry & Replay"));
  assert.deepEqual(
    islands.islands.filter((island) => island.workspace === "cluster-beta").map((island) => island.id),
    ["system-b1", "system-b2"],
  );
  assert.equal(islands.islandOf.get("file-replay-worker.ts"), "system-a3");
  assert.equal(islands.islandOf.get("mod-group-runtime"), "system-a3");
  assert.equal(islandWords(islands, "system-a3"), "1 stuck · 1 moving · 0 usable");
  assert.equal(workspaceFor(islands, "system-a3"), "cluster-alpha");
  assert.equal(workspaceFor(islands, "file-router.ts"), "cluster-alpha");
  assert.equal(workspaceFor(islands, "cluster-beta"), "cluster-beta");
  assert.equal(workspaceFor(islands, null), null);
});

test("the guide's scope is the open workspace; the farthest view holds every island and nothing elsewhere", () => {
  const { islands } = field();
  const open = guideScope(islands, "cluster-alpha");
  assert.deepEqual(open.workspaces.map((workspace) => [workspace.id, workspace.current]), [
    ["cluster-alpha", true],
    ["cluster-beta", false],
  ]);
  assert.deepEqual(open.layout.islands.map((island) => island.id), ["system-a1", "system-a2", "system-a3", "system-ext"]);
  assert.ok(open.layout.marks.has("file-replay-worker.ts"));
  assert.ok(!open.graph.nodes.some((node) => node.id === "system-b1"));
  const all = guideScope(islands, null);
  assert.deepEqual(all.workspaces, []);
  assert.ok(all.layout.islands.some((island) => island.id === "system-b1"));
});

test("a hold-up question names the bottleneck, what it holds up and the links between them", () => {
  const { islands } = field();
  const guide = codeGuide("Why is replay held up?", 7, islands, "cluster-alpha")!;
  assert.equal(guide.kind, "blocker");
  assert.equal(guide.key, 7);
  assert.equal(guide.bottleneck, "file-replay-worker.ts");
  assert.match(guide.lead, /^Held up at replay-worker\.ts: stuck\. 7 pieces wait on it, toward Runtime Core\.$/);
  assert.deepEqual(guide.islands, ["system-a3"]);
  assert.ok(guide.marks.includes("file-replay-normalizer.ts"));
  assert.ok(guide.edges.some(([from, to]) => from === "file-replay-normalizer.ts" && to === "file-replay-worker.ts"));
  assert.equal(guide.drill?.kind, "marks");
});

test("a goal question counts what is done and names the hold-up; a request or a plain remark is not a question", () => {
  const { islands } = field();
  const guide = codeGuide("What's the status of Telemetry & Replay?", 1, islands, "cluster-alpha")!;
  assert.equal(guide.kind, "goal");
  assert.match(guide.lead, /^Telemetry & Replay: \d+ of \d+ pieces done\. The hold-up is replay-worker\.ts\.$/);
  assert.deepEqual(guide.islands, ["system-a3"]);
  assert.equal(codeGuide("Can you fix the router?", 2, islands, "cluster-alpha"), null);
  assert.equal(codeGuide("Rename the adapter registry", 3, islands, "cluster-alpha"), null);
});

test("a question about another workspace answers there and opens it", () => {
  const { islands } = field();
  const guide = codeGuide("Why is Beta stuck?", 4, islands, "cluster-alpha")!;
  assert.deepEqual(guide.shores, ["cluster-beta"]);
  assert.deepEqual(guide.drill, { kind: "workspace", id: "cluster-beta", label: "Open Beta" });
  const placed = placeGuide(guide, islands, CLUSTER_SCREEN)!;
  assert.deepEqual(placed.drill, { kind: "open", id: "cluster-beta" });
});

test("an answer lights what the diagram draws: pieces up close, their island further out, their workspace farthest", () => {
  const { islands } = field();
  const guide = codeGuide("Why is replay held up?", 9, islands, "cluster-alpha")!;

  const close = placeGuide(guide, islands, SYSTEM_SCREEN)!;
  assert.equal(close.roles.get("file-replay-worker.ts"), "bottleneck");
  assert.equal(close.roles.get("file-replay-normalizer.ts"), "active");
  assert.equal(close.roles.get("file-router.ts"), "held");
  assert.ok(close.links.some(([a, b]) => a === "file-replay-normalizer.ts" && b === "file-replay-worker.ts"));
  assert.equal(close.drill?.kind, "zoom");

  const island = placeGuide(guide, islands, CLUSTER_SCREEN)!;
  assert.deepEqual([...island.roles], [["system-a3", "bottleneck"]]);
  assert.deepEqual(island.links, []);
  assert.deepEqual(island.drill, { kind: "open", id: "system-a3" });

  const far = placeGuide(guide, islands, ROOT_SCREEN)!;
  assert.deepEqual([...far.roles], [["cluster-alpha", "bottleneck"]]);
  assert.deepEqual(far.drill, { kind: "open", id: "cluster-alpha" });
});

test("the bar's focus lights the object it is about, even with no answer on the map", () => {
  const { model, islands } = field();
  const hotspot = model.assets.find((asset) => asset.structure.entity === "file-replay-normalizer.ts")!;
  const entities = entitiesOfObject(model, hotspot.record.id);
  assert.deepEqual(entities, ["file-replay-normalizer.ts"]);
  const placed = placeGuide(null, islands, SYSTEM_SCREEN, entities)!;
  assert.deepEqual([...placed.roles], [["file-replay-normalizer.ts", "focus"]]);
  assert.equal(placed.key, 0);
  assert.equal(placeGuide(null, islands, SYSTEM_SCREEN), null);
  const change = model.trending[0]!;
  assert.ok(entitiesOfObject(model, change.id).length > 0);
  assert.deepEqual(entitiesOfObject(model, "no-such-object"), []);
});

test("nothing here names a deployment: the islands come only from the diagram's own containment", () => {
  const source = readFileSync(join(here, "../../app/lib/code-canvas/islands.ts"), "utf-8");
  for (const fixtureWord of ["replay", "alpha", "beta", "telemetry", "cluster-", "system-a"]) {
    assert.ok(!source.toLowerCase().includes(fixtureWord), fixtureWord);
  }
});
