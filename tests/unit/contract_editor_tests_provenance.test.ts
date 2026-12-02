import assert from "node:assert/strict";
import { test } from "node:test";
import { diagramTestControl } from "../../app/lib/diagram-controls";
import type { DiagramTests } from "../../app/lib/diagram-elements";
import { standardExport } from "./diagram-contract-fixture";

test("the standard export drives a test control with exact live run provenance", () => {
  const tests: DiagramTests = {
    run: {
      id: "ci-run-42", revision: "0ed61fff57e9d89430c6b0e6ba09bd7c825f2c5f", source: "live",
      generatedAt: "2026-12-02T08:00:00Z", status: "failed", passed: 2, failed: 1, skipped: 0,
    },
    byEntity: { "cluster-app": { status: "failed", passing: 2, failing: 1 } },
  };
  const present = standardExport({ tests });
  const absent = standardExport();
  assert.deepEqual(present.tests, tests);
  assert.deepEqual(diagramTestControl(present.tests), {
    status: "failed", title: `Tests · live · ci-run-42 · ${tests.run.revision} · failed`,
  });
  assert.equal(Object.hasOwn(absent, "tests"), false);
  assert.equal(diagramTestControl(absent.tests), null);
});
