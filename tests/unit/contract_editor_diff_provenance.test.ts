import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { diagramDiffControl } from "../../app/lib/diagram-controls";
import type { DiagramDiffs } from "../../app/lib/diagram-elements";
import { buildDiffStatusMap } from "../../app/graph/diff-overlay";
import { standardExport } from "./diagram-contract-fixture";

test("the standard export carries a Git before/after diff and gates the toolbar control", () => {
  const added = "app/components/code-canvas/WalkEvidence.tsx";
  const removed = "app/graph/DeepCardOverlay.tsx";
  const scratch = mkdtempSync(join(tmpdir(), "diff-provenance-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", scratch, "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, GIT_AUTHOR_NAME: "fixture", GIT_COMMITTER_NAME: "fixture", GIT_AUTHOR_EMAIL: "", GIT_COMMITTER_EMAIL: "" },
  }).trim();
  let baseRevision = "";
  let headRevision = "";
  let changes = "";
  try {
    git("init", "-q");
    mkdirSync(join(scratch, "app/graph"), { recursive: true });
    mkdirSync(join(scratch, "app/components/code-canvas"), { recursive: true });
    writeFileSync(join(scratch, removed), "export const overlay = 1;\n");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    baseRevision = git("rev-parse", "HEAD");
    rmSync(join(scratch, removed));
    writeFileSync(join(scratch, added), "export const evidence = 1;\n");
    git("add", "-A");
    git("commit", "-q", "-m", "head");
    headRevision = git("rev-parse", "HEAD");
    changes = git("diff", "--name-status", "--no-renames", baseRevision, headRevision, "--", added, removed);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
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
