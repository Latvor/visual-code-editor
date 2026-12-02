import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { diagramDiffControl } from "../../app/lib/diagram-controls";
import type { DiagramDiffs } from "../../app/lib/diagram-elements";
import { buildDiffStatusMap } from "../../app/graph/diff-overlay";
import { standardExport } from "./diagram-contract-fixture";

test("the standard export carries a Git before/after diff and gates the toolbar control", () => {
  const baseRevision = "62160f3a083eaf48e7c52f0f5a9c6690bed110a4";
  const headRevision = "dce878b6bed0bdeabe4636881140831203108f89";
  const changes = execFileSync("git", ["diff", "--name-status", "--no-renames", baseRevision, headRevision, "--",
    "app/components/code-canvas/WalkEvidence.tsx", "app/graph/DeepCardOverlay.tsx"], { encoding: "utf8", windowsHide: true });
  const added = "app/components/code-canvas/WalkEvidence.tsx";
  const removed = "app/graph/DeepCardOverlay.tsx";
  assert(changes.includes(`A\t${added}`));
  assert(changes.includes(`D\t${removed}`));

  const comparison: DiagramDiffs = { defaultDiffId: "comparison", byId: { comparison: {
    id: "comparison", title: "Revision comparison", source: "live", baseRevision, headRevision,
    summary: { addedNodes: 1, removedNodes: 1 },
    addedNodes: [{ id: added, status: "added" }], removedNodes: [{ id: removed, status: "removed" }],
  } } };
  const present = standardExport({ diffs: comparison });
  const absent = standardExport();
  const control = diagramDiffControl(present.diffs);
  assert.equal(control?.title, `Revision comparison · live · ${baseRevision} → ${headRevision}`);
  assert.deepEqual(buildDiffStatusMap(control?.diff ?? null), new Map([[added, "added"], [removed, "removed"]]));
  assert.equal(Object.hasOwn(absent, "diffs"), false);
  assert.equal(diagramDiffControl(absent.diffs), null);
});
