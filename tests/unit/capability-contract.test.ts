// Contract test: the editor reads capabilities exactly as Business does.
//
// tests/fixtures/capability-canvas-900a271.json was written by
// business_domain.capability_canvas at managed-ai-domain-business 900a271:
// canonical `latvor-canvas-object/1` descriptors for a Business initiative and
// two Code assets sharing one capability, plus payloads that Business refuses,
// each with Business's own reason. The editor must reproduce every derived
// field and digest byte for byte, and refuse everything Business refuses.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { canonicalJson, sha256Hex } from "../../app/lib/code-canvas/canonical";
import { capabilityCanvasObject, decimalAbove, readCapability } from "../../app/lib/code-canvas/capability";
import { readCapabilityView } from "../../app/lib/code-canvas/section";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, "../fixtures/capability-canvas-900a271.json"), "utf-8"));

test("the fixture comes from the pinned Business contract", () => {
  assert.equal(fixture.source.repository, "managed-ai-domain-business");
  assert.equal(fixture.source.commit, "900a2714b2791599217a320ae492f42903ed15e9");
  assert.equal(fixture.objects.length, 3);
  assert.ok(fixture.refused.length >= 10);
});

test("canonical JSON and SHA-256 match Business byte for byte", () => {
  assert.equal(canonicalJson(fixture.canonical.value), fixture.canonical.json);
  assert.equal(sha256Hex(fixture.canonical.json), fixture.canonical.sha256);
  for (const text of ["", "abc", "é→ ", "x".repeat(55), "y".repeat(56), "z".repeat(119), "w".repeat(1000)]) {
    assert.equal(sha256Hex(text), createHash("sha256").update(text, "utf8").digest("hex"), `sha256 of ${text.length} chars`);
  }
});

test("every Business descriptor reads back unchanged, and its view describes to the same bytes", () => {
  for (const descriptor of fixture.objects) {
    const read = readCapability(descriptor);
    assert.ok(read.ok, read.ok ? "" : read.reason);
    assert.equal(canonicalJson(read.object), canonicalJson(descriptor));
    const fromView = readCapability(descriptor.view);
    assert.ok(fromView.ok);
    assert.equal(fromView.object.object_id, descriptor.object_id);
    assert.equal(fromView.object.view_sha256, descriptor.view_sha256);
    assert.deepEqual(capabilityCanvasObject(fromView.object.view), descriptor);
  }
});

test("the editor refuses every payload Business refuses", () => {
  for (const item of fixture.refused) {
    const read = readCapability(item.payload);
    assert.equal(read.ok, false, `accepted "${item.case}", which Business refuses: ${item.python}`);
    assert.equal(readCapabilityView(item.payload), null, item.case);
  }
});

test("one capability keeps one id per subject, so a Business initiative and a Code asset read side by side", () => {
  const views = fixture.objects.map((descriptor: unknown) => readCapabilityView(descriptor));
  const [business, code, routing] = views;
  assert.equal(business.capability, code.capability);
  assert.equal(business.subjectDomain, "business");
  assert.equal(code.subjectDomain, "code");
  assert.notEqual(business.objectId, code.objectId);
  assert.equal(code.subjectKey, "replay-service:src/runtime/replay-worker.ts#recoverReplay");
  assert.deepEqual(business.boundsPpm, [250000, 750000]);
  // 1/3 floors and 2/3 ceils, exactly as Business rounds proof bounds.
  assert.deepEqual(code.boundsPpm, [333333, 666667]);
  // 0.30000000000000001 is above 0.3 exactly, though not as a float.
  assert.equal(code.overLimitSignals, 2);
  assert.equal(code.activeDeltas, 1);
  assert.equal(routing.boundsPpm, null);
});

test("decimal limits compare exactly", () => {
  assert.equal(decimalAbove("0.30000000000000001", "0.3"), true);
  assert.equal(decimalAbove("0.3", "0.30000000000000001"), false);
  assert.equal(decimalAbove("27", "30"), false);
  assert.equal(decimalAbove("100", "99.9"), true);
  assert.equal(decimalAbove("5", "5"), false);
});
