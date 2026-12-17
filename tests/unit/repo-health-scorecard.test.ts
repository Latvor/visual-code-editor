// Unit tests for the repository health scorecard (`app/lib/code-canvas/scorecard.ts`):
// three scores read from the measured code, the three actions that would lift
// them most, and where the camera goes for each. Run with `npm run test:unit`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { diagramEntities, diagramLinks } from "../../app/lib/code-canvas/diagram-field";
import { codeFieldGraph, codeIslands } from "../../app/lib/code-canvas/islands";
import { buildCodeCanvas, readCodeCanvas, type LiveDiagramState } from "../../app/lib/code-canvas/model";
import {
  MAX_ACTIONS,
  bugRiskOf,
  focusTarget,
  gradeOf,
  repoHealthScorecard,
  structuralPenaltyOf,
} from "../../app/lib/code-canvas/scorecard";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const diagram = JSON.parse(readFileSync(join(root, "e2e/fixtures/diagram-data.json"), "utf-8"));
const raw = JSON.parse(readFileSync(join(root, "e2e/fixtures/code-canvas.json"), "utf-8"));
const section = readCodeCanvas(raw)!;

function read(overrides: Partial<LiveDiagramState> = {}) {
  const model = buildCodeCanvas(section, {
    details: diagram.details,
    blocksFor: () => [],
    testStatusFor: (entity) => (entity === "file-replay-worker.ts" ? "failed" : undefined),
    diffStatusFor: () => undefined,
    healthLabelFor: (entity) => (entity === "file-router.ts" ? "god_node" : undefined),
    ...overrides,
  });
  const islands = codeIslands(codeFieldGraph({ entities: diagramEntities(diagram), links: diagramLinks(diagram), model, recent: [] }));
  return { model, islands, card: repoHealthScorecard(model, islands) };
}

test("three scores, each 0 to 100 with a grade, a status word and what it rests on", () => {
  const { card } = read();
  assert.deepEqual(card.axes.map((axis) => [axis.id, axis.label]), [
    ["debt", "Technical debt"],
    ["risk", "Bug risk"],
    ["structure", "Structural health"],
  ]);
  for (const axis of card.axes) {
    assert.ok(axis.score !== null && axis.score >= 0 && axis.score <= 100, axis.id);
    assert.equal(axis.grade, gradeOf(axis.score));
    assert.ok(["Healthy", "Watch", "At risk", "Critical"].includes(axis.status));
    assert.ok(axis.words.length > 0);
  }
  const [debt, risk, structure] = card.axes;
  // Three assets hold 86 debt points in all (27, 38 and 21); one of them is rising.
  assert.equal(debt?.words, "3 assets, 86 points, 1 rising");
  assert.equal(debt?.score, Math.round((100 * 30) / (30 + 86 / 3)));
  assert.match(risk?.words ?? "", /^1 failing · 1 hotspot · \d+ held up$/);
  assert.equal(structure?.words, "2 flagged by Graph Health");
  assert.equal(card.overall, Math.round(card.axes.reduce((sum, axis) => sum + (axis.score ?? 0), 0) / 3));
  assert.equal(card.overallGrade, gradeOf(card.overall ?? 0));
  assert.equal(card.assetCount, section.assets.length);
});

test("the top three actions are the weightiest, one per place on the map, each tied to its island", () => {
  const { card, islands } = read();
  assert.equal(card.actions.length, MAX_ACTIONS);
  assert.deepEqual(
    card.actions.map((action) => [action.axis, action.entity, action.title, action.reason]),
    [
      ["risk", "file-replay-worker.ts", "Fix failing tests in Replay recovery", "Tests failing now"],
      ["structure", "file-router.ts", "Split Replay routing", "Graph Health: god node"],
      ["debt", "file-adapter-registry.ts", "Pay down debt in Adapter registry", "Debt 38, rising"],
    ],
  );
  for (const [i, action] of card.actions.entries()) {
    assert.equal(action.island, islands.islandOf.get(action.entity));
    assert.equal(action.islandTitle, islands.graph.nodes.find((node) => node.id === action.island)?.title);
    if (i > 0) assert.ok(action.impact <= (card.actions[i - 1]?.impact ?? 0));
  }
  assert.equal(new Set(card.actions.map((action) => action.entity)).size, card.actions.length);
});

test("fixing what an action names lifts its score and drops the action", () => {
  const before = read().card;
  const after = read({ testStatusFor: () => undefined, healthLabelFor: () => undefined }).card;
  const score = (card: typeof before, id: string) => card.axes.find((axis) => axis.id === id)?.score ?? 0;
  assert.ok(score(after, "risk") > score(before, "risk"));
  assert.ok(score(after, "structure") > score(before, "structure"));
  assert.ok(!after.actions.some((action) => action.reason === "Tests failing now"));
  assert.ok(!after.actions.some((action) => action.reason.startsWith("Graph Health")));
});

test("nothing measured reads as not measured, never as healthy", () => {
  const { islands } = read();
  const card = repoHealthScorecard(null, islands);
  assert.deepEqual(card.axes.map((axis) => [axis.score, axis.grade, axis.status]), [
    [null, null, "Not measured"],
    [null, null, "Not measured"],
    [null, null, "Not measured"],
  ]);
  assert.equal(card.overall, null);
  assert.deepEqual(card.actions, []);
});

test("measured per-asset risk and structure stay between 0 and 1", () => {
  const { model, islands } = read();
  for (const asset of model.assets) {
    const held = islands.graph.nodes.find((node) => node.id === asset.structure.entity)?.state === "waiting";
    const risk = bugRiskOf(asset, held);
    const penalty = structuralPenaltyOf(asset);
    assert.ok(risk === null || (risk >= 0 && risk <= 1), asset.record.id);
    assert.ok(penalty === null || (penalty >= 0 && penalty <= 1), asset.record.id);
    if (asset.live === "failing") assert.equal(risk, 1);
    if (held) assert.ok(risk !== null && risk >= 0.5);
  }
});

test("an action frames its place when drawn, its island from far out, and opens the island otherwise", () => {
  const { islands } = read();
  // Up close in the system: the file itself is drawn.
  assert.deepEqual(focusTarget(islands, new Set(["file-router.ts", "mod-group-runtime"]), "file-router.ts"), {
    kind: "zoom",
    id: "file-router.ts",
  });
  // From the cluster: the island that holds it stands in.
  assert.deepEqual(focusTarget(islands, new Set(["system-a3", "system-a1"]), "file-router.ts"), { kind: "zoom", id: "system-a3" });
  // Elsewhere (another view): open its island, one level down.
  assert.deepEqual(focusTarget(islands, new Set(), "file-router.ts"), { kind: "open", id: "system-a3" });
  assert.equal(focusTarget(islands, new Set(), "not-on-any-map"), null);
});

test("the scorecard is tenant-agnostic: its code names nothing from any one repository", () => {
  const names = [
    section.repository,
    section.workspace,
    ...section.assets.flatMap((asset) => [asset.id, asset.title, asset.entity ?? ""]),
    ...diagramEntities(diagram).map((entity) => entity.id),
  ].filter((name) => name.length > 3);
  for (const file of ["app/lib/code-canvas/scorecard.ts", "app/components/code-canvas/RepoHealthScorecard.tsx"]) {
    const source = readFileSync(join(root, file), "utf-8");
    assert.deepEqual(names.filter((name) => source.includes(name)), [], file);
  }
});
