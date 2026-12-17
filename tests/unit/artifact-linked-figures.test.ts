import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

import { checkFigure } from "../../app/lib/code-figures/anchor";
import { readFigure } from "../../app/lib/code-figures/figure";
import { fingerprintOf, type Columns, type Lines, readSymbolIndex } from "../../app/lib/code-figures/symbol-index";
import { buildAlgorithmWalkthrough } from "../../app/lib/code-figures/views/algorithm-walkthrough";
import { buildBoundaryAtlas } from "../../app/lib/code-figures/views/boundary-atlas";
import { buildCapabilityBridge } from "../../app/lib/code-figures/views/capability-bridge";
import { buildSmellLens } from "../../app/lib/code-figures/views/smell-lens";

function indexSpecimen(path: string, repository: string) {
  const run = spawnSync(process.env.PYTHON || "python", [
    "-B", "-m", "visual_code_editor.symbols", "--repo", resolve("examples/presentation-specimen", path),
    "--name", repository, "--with-text",
  ], { cwd: "src", encoding: "utf8", windowsHide: true });
  assert.equal(run.status, 0, run.error?.message || run.stderr);
  const result = readSymbolIndex(JSON.parse(run.stdout));
  if (!result.ok) assert.fail(result.reason);
  return result.index;
}

test("source fingerprints match the shared vectors", () => {
  const fixture = JSON.parse(readFileSync("tests/fixtures/fingerprint-vectors.json", "utf8"));
  for (const vector of fixture.vectors as { name: string; text: string; lines: Lines; columns: Columns; fingerprint: string }[]) {
    const text = vector.text.replace(/\r\n?/g, "\n");
    assert.equal(fingerprintOf(text, vector.lines, vector.columns), vector.fingerprint, vector.name);
  }
});

test("figure builders preserve verifiable source anchors from the Python index", () => {
  const indexes = [indexSpecimen("inventory-core/a", "inventory-core"), indexSpecimen("order-service", "order-service")];
  const atlas = buildBoundaryAtlas({ indexes });
  const walkthrough = buildAlgorithmWalkthrough({
    indexes, repository: "inventory-core", path: "inventory/reorder.py", symbol: "reorder_quantity",
  });
  const smellLens = buildSmellLens({ indexes });
  const bridge = buildCapabilityBridge({ indexes, capabilities: [] });
  for (const figure of [atlas, walkthrough, smellLens, bridge]) {
    assert.equal(readFigure(JSON.parse(JSON.stringify(figure))).ok, true, figure.view);
    assert.equal(checkFigure(figure, indexes).verdict, "current", figure.view);
  }
  assert(atlas.elements.some(({ anchor }) => anchor?.repository === "order-service"));
  assert(walkthrough.frames.length > 1);
  assert(walkthrough.elements.some(({ anchor }) => anchor?.symbol === "reorder_quantity"));
});
