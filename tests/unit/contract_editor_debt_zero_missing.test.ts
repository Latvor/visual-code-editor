import assert from "node:assert/strict";
import { test } from "node:test";

import { codeFieldGraph, codeIslands } from "../../app/lib/code-canvas/islands";
import { buildCodeCanvas, readCodeCanvas } from "../../app/lib/code-canvas/model";
import { repoHealthScorecard } from "../../app/lib/code-canvas/scorecard";

function debtAxis(...points: (number | null)[]) {
  const assets = points.map((debtScore, index) => ({
    id: `asset-${index}`, kind: "code.module", title: `Module ${index}`, metrics: { debtScore },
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
  const axis = repoHealthScorecard(model, islands).axes.find(({ id }) => id === "debt");
  assert.ok(axis);
  return axis;
}

test("measured zero debt contributes to the mean and missing debt does not", () => {
  const axis = debtAxis(0, 30, null);
  assert.equal(debtAxis(0, 30).score, 67);
  assert.equal(axis.score, 67);
  assert.deepEqual(axis.coverage, { measured: 2, total: 3 });
});

test("zero debt is measured and healthy", () => {
  assert.equal(debtAxis(0).score, 100);
});

test("missing debt remains unscored", () => {
  const axis = debtAxis(null);
  assert.equal(axis.score, null);
  assert.equal(axis.grade, null);
  assert.deepEqual(axis.coverage, { measured: 0, total: 1 });
});
