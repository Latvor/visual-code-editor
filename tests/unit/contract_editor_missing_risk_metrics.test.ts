import assert from "node:assert/strict";
import { test } from "node:test";

import { codeFieldGraph, codeIslands } from "../../app/lib/code-canvas/islands";
import { buildCodeCanvas, readCodeCanvas } from "../../app/lib/code-canvas/model";
import { repoHealthScorecard } from "../../app/lib/code-canvas/scorecard";

import type { CodeLiveState, CodeMetrics } from "../../app/lib/code-canvas/section";

function riskAxis(...observations: { metrics: CodeMetrics; live?: CodeLiveState }[]) {
  const assets = observations.map((observation, index) => ({
    id: `asset-${index}`, kind: "code.module", title: `Module ${index}`, ...observation,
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
    healthLabelFor: () => undefined,
  });
  const islands = codeIslands(codeFieldGraph({ entities: [], links: [], model, recent: [] }));
  const axis = repoHealthScorecard(model, islands).axes.find(({ id }) => id === "risk");
  assert.ok(axis);
  return axis;
}

test("missing heat and test status leave an unscored asset", () => {
  const axis = riskAxis({ metrics: {} });
  assert.equal(axis.score, null);
  assert.equal(axis.grade, null);
  assert.deepEqual(axis.coverage, { measured: 0, total: 1 });
  assert.equal(riskAxis({ metrics: { churn30d: 0 } }).score, null);
});

test("measured zero heat scores 100", () => {
  assert.equal(riskAxis({ metrics: { churn30d: 0, complexity: 0 } }).score, 100);
});

test("observed failing status lowers risk health and missing assets do not dilute it", () => {
  const axis = riskAxis({ metrics: {}, live: "failing" });
  assert.ok(axis.score !== null && axis.score < 100);
  assert.equal(riskAxis({ metrics: {}, live: "failing" }, { metrics: {} }).score, axis.score);
});
