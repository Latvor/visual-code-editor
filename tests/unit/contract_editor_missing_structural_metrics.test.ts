import assert from "node:assert/strict";
import { test } from "node:test";

import { codeFieldGraph, codeIslands } from "../../app/lib/code-canvas/islands";
import { buildCodeCanvas, readCodeCanvas } from "../../app/lib/code-canvas/model";
import { repoHealthScorecard } from "../../app/lib/code-canvas/scorecard";

import type { CodeMetrics } from "../../app/lib/code-canvas/section";

function structuralAxis(...observations: { metrics: CodeMetrics; health?: string }[]) {
  const labels = new Map(observations.map(({ health }, index) => [`asset-${index}`, health]));
  const assets = observations.map(({ metrics }, index) => ({
    id: `asset-${index}`, kind: "code.module", title: `Module ${index}`, metrics,
  }));
  const section = readCodeCanvas({
    format: "code-asset-canvas/1", repository: "sample-repo", workspace: "sample-workspace", commit: "sample-commit",
    assets,
  });
  assert.ok(section);
  const model = buildCodeCanvas(section, {
    details: {},
    blocksFor: () => [],
    testStatusFor: () => undefined,
    diffStatusFor: () => undefined,
    healthLabelFor: (entity) => labels.get(entity),
  });
  const islands = codeIslands(codeFieldGraph({ entities: [], links: [], model, recent: [] }));
  const axis = repoHealthScorecard(model, islands).axes.find(({ id }) => id === "structure");
  assert.ok(axis);
  return axis;
}

test("missing topology and health status leave structure unscored", () => {
  const axis = structuralAxis({ metrics: {} });
  assert.equal(axis.score, null);
  assert.equal(axis.grade, null);
  assert.deepEqual(axis.coverage, { measured: 0, total: 1 });
  assert.equal(structuralAxis({ metrics: { fanIn: 0 } }).score, null);
});

test("measured fan-in and fan-out of zero score 100", () => {
  assert.equal(structuralAxis({ metrics: { fanIn: 0, fanOut: 0 }, health: "healthy" }).score, 100);
  assert.equal(structuralAxis({ metrics: { fanIn: 0, fanOut: 0 } }).score, 100);
});

test("unknown topology does not dilute a measured structural penalty", () => {
  const flagged = { metrics: {}, health: "god_node" };
  const axis = structuralAxis(flagged);
  assert.equal(axis.score, 0);
  assert.equal(structuralAxis(flagged, { metrics: {} }).score, axis.score);
});
