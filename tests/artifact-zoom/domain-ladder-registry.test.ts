import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

import { createFocusStackService } from "../../app/graph/FocusStackService";
import {
  createDomainLadderRegistry,
  DOMAIN_LADDER_REGISTRY,
  ELEMENT_ZOOM_UNITS,
  ELEMENT_ZOOM_VIEWERS,
  expectedCrumbCountForRung,
  formatRungChip,
  formatRungLiveAnnouncement,
  MODEL3D_Z4_FACET_KINDS,
  planCodeZ3Reveal,
  planImageZ3Viewport,
  rungIndex,
  validateDomainLadderEntry,
  validateImageZ4Zoom,
  verifyNovelQuoteSelector,
} from "../../app/lib/artifact-zoom/ladderRegistry";
import {
  CANONICAL_MODALITIES,
  RUNGS,
  rungOf,
  Z3_ENTRY_RATIO,
  Z3_EXIT_RATIO,
  type Modality,
  type Rung,
} from "../../app/lib/artifact-zoom/rungs";
import {
  formatSmpte,
  frameModel3dBookmark,
  isSphereIn3dFrustum,
  parseSmpteToFrame,
} from "../../app/lib/artifact-zoom/sceneModel3dPresets";
import { ZoomTrail, type CameraState, type ZoomTrailFrame } from "../../app/lib/artifact-zoom/zoomTrail";

test("Task 1: Z0-Z4 thresholds, 5-modality ladder registry, and element.zoom vocabulary validation", () => {
  assert.equal(Z3_ENTRY_RATIO, 4.8);
  assert.equal(Z3_EXIT_RATIO, 4.08);
  assert.equal(rungOf(4.8, 1, "Z2", true), "Z3");
  assert.equal(rungOf(4.08, 1, "Z3", true), "Z3");
  assert.equal(rungOf(4.07, 1, "Z3", true), "Z2");

  const entries = DOMAIN_LADDER_REGISTRY.all();
  assert.deepEqual(
    entries.map((e) => e.modality),
    [...CANONICAL_MODALITIES],
  );
  const viewerSet = new Set<string>(ELEMENT_ZOOM_VIEWERS);
  const unitSet = new Set<string>(ELEMENT_ZOOM_UNITS);
  for (const entry of entries) {
    assert.ok(viewerSet.has(entry.z3Viewer));
    assert.ok(unitSet.has(entry.z4Unit));
    assert.deepEqual(Object.keys(entry.rungs), [...RUNGS]);
  }

  // Negative control: code Z4 'trace-frame' MUST fail validation
  const badUnit = validateDomainLadderEntry({
    modality: "code",
    rungs: DOMAIN_LADDER_REGISTRY.get("code").rungs,
    z3Viewer: "code-reveal",
    z4Unit: "trace-frame",
  });
  assert.equal(badUnit.ok, false);
  assert.throws(
    () =>
      createDomainLadderRegistry([
        {
          modality: "code",
          rungs: DOMAIN_LADDER_REGISTRY.get("code").rungs,
          z3Viewer: "code-reveal",
          z4Unit: "trace-frame",
        },
      ]),
    /trace-frame/,
  );

  // Negative control: unregistered Z3 viewer MUST fail validation
  const badViewer = validateDomainLadderEntry({
    modality: "novel",
    rungs: DOMAIN_LADDER_REGISTRY.get("novel").rungs,
    z3Viewer: "ebook-pane",
    z4Unit: "sentence",
  });
  assert.equal(badViewer.ok, false);
});

test("AC-ZL01..AC-ZL05 + crumb count == rung index + 1 in all 5 modalities", () => {
  // Crumb count == rung index + 1 & rung chip 'Zn' at every rung in all 5 modalities
  for (const modality of CANONICAL_MODALITIES) {
    const trail = new ZoomTrail();
    const rootCam: CameraState = { kind: "canvas", x: 120, y: -40, k: 1.25 };
    for (let i = 0; i < RUNGS.length; i += 1) {
      const rung = RUNGS[i]!;
      const frame: ZoomTrailFrame = {
        rung,
        label: `${modality} ${rung}`,
        modality,
        figureId: `fig-${modality}`,
        elementId: i >= 2 ? `el-${modality}` : null,
        binding: i >= 3 ? `bind-${modality}` : null,
        cut: "cut-01",
        status: "exact",
        camera: rootCam,
      };
      if (i === 0) trail.resetRoot(frame);
      else assert.equal(trail.dive(frame), true);
      assert.equal(trail.size(), expectedCrumbCountForRung(rung));
      assert.equal(trail.size(), rungIndex(rung) + 1);
      assert.equal(formatRungChip(rung), rung);
      assert.ok(formatRungLiveAnnouncement(rung, frame.label, "exact").includes(frame.label));
    }
  }

  // AC-ZL01 code Z3 reveal [l0-3, l1+3] & Z4 ast-node
  const codeReveal = planCodeZ3Reveal(24, 30, 120, 40);
  assert.equal(codeReveal.revealStart, 21);
  assert.equal(codeReveal.revealEnd, 33);
  assert.equal(codeReveal.highlightStart, 24);
  assert.equal(codeReveal.highlightEnd, 30);
  assert.equal(codeReveal.highlightClipped, false);
  assert.equal(DOMAIN_LADDER_REGISTRY.get("code").z4Unit, "ast-node");

  // AC-ZL02 scene 25 fps & 29.97 DF single-frame step
  for (const rate of [
    { fps: 25, dropFrame: false },
    { fps: 29.97, dropFrame: true },
  ]) {
    const f0 = 1798;
    const f1 = f0 + 1;
    assert.equal(parseSmpteToFrame(formatSmpte(f0, rate), rate), f0);
    assert.equal(parseSmpteToFrame(formatSmpte(f1, rate), rate), f1);
  }

  // AC-ZL03 model3d Z3 frustum containment & Z4 4 facet kinds
  const camPortrait = frameModel3dBookmark({
    center: [1, 2, 3],
    radius: 2,
    dir: [1, 0.2, 1],
    fovVDeg: 50,
    aspect: 0.6,
  });
  assert.equal(isSphereIn3dFrustum(camPortrait, 2), true);
  assert.deepEqual(DOMAIN_LADDER_REGISTRY.get("model3d").z4FacetKinds, [...MODEL3D_Z4_FACET_KINDS]);

  // AC-ZL04 image ROI + 12% clamped & Z4 {1, 2, 4} pixelated
  const vp = planImageZ3Viewport({ x: 100, y: 100, width: 200, height: 100 }, 500, 400);
  assert.deepEqual(vp, { x: 76, y: 88, width: 248, height: 124 });
  for (const s of [1, 2, 4]) assert.equal(validateImageZ4Zoom(s, "pixelated").ok, true);
  assert.equal(validateImageZ4Zoom(3, "pixelated").ok, false);
  assert.equal(validateImageZ4Zoom(2, "auto").ok, false);

  // AC-ZL05 novel Z4 quote prefix/suffix selector re-finds exact span
  const prose = "The lantern guttered. Mara stepped over the threshold and locked the gate behind her.";
  const q = verifyNovelQuoteSelector(prose, {
    prefix: "The lantern guttered. ",
    exact: "Mara stepped over the threshold",
    suffix: " and locked",
  });
  assert.equal(q.ok, true);
  assert.equal(prose.slice(q.start, q.end), "Mara stepped over the threshold");
});

test("G1: 10,000 random dives depth 1-8 across 5 modalities restore exact canvas transform on Home", () => {
  // Deterministic LCG PRNG for reproducible 10,000-trial proof
  let seed = 0x59a64b61;
  const nextRand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  for (let trial = 0; trial < 10_000; trial += 1) {
    const trail = new ZoomTrail();
    const x = (nextRand() - 0.5) * 4000;
    const y = (nextRand() - 0.5) * 4000;
    const k = 0.2 + nextRand() * 4.5;
    const rootModality: Modality = CANONICAL_MODALITIES[trial % 5]!;
    trail.resetRoot({
      rung: "Z0",
      label: `root ${trial}`,
      modality: rootModality,
      figureId: "fig-root",
      elementId: null,
      binding: null,
      cut: "cut-0",
      status: "exact",
      camera: { kind: "canvas", x, y, k },
    });

    const depth = 1 + (trial % 8);
    for (let d = 1; d <= depth; d += 1) {
      const m = CANONICAL_MODALITIES[(trial + d) % 5]!;
      const rung: Rung = RUNGS[Math.min(4, d)]!;
      const ok = trail.dive({
        rung,
        label: `dive ${d}`,
        modality: m,
        figureId: `fig-${d}`,
        elementId: `el-${d}`,
        binding: `bind-${d}`,
        cut: `cut-${d}`,
        status: "exact",
        camera: { kind: "canvas", x: x + d * 10, y: y - d * 10, k: k + d * 0.5 },
      });
      assert.equal(ok, true);
    }

    const returned = trail.home();
    assert.ok(returned !== null);
    assert.equal(returned.frame.camera.kind, "canvas");
    if (returned.frame.camera.kind === "canvas") {
      assert.equal(returned.frame.camera.x, x);
      assert.equal(returned.frame.camera.y, y);
      assert.equal(returned.frame.camera.k, k);
    }
    assert.equal(trail.size(), 1);
  }
});

test("FocusStackService preserves FocusFrame.rung and rungChip, and vendored canvasGuide.ts provenance stays byte-identical", () => {
  const stack = createFocusStackService();
  assert.equal(
    stack.pushChild({
      scenarioId: "s-root",
      title: "Root Canvas",
      parentScenarioId: null,
      parentBeatIndex: 0,
      resumeBeatIndex: 0,
      entryNodeId: "n0",
      rung: "Z0",
      modality: "code",
    }),
    true,
  );
  assert.equal(
    stack.pushChild({
      scenarioId: "s-z3",
      title: "Portal Viewer",
      parentScenarioId: "s-root",
      parentBeatIndex: 1,
      resumeBeatIndex: 1,
      entryNodeId: "n1",
      rung: "Z3",
      modality: "model3d",
    }),
    true,
  );
  const crumbs = stack.breadcrumbs();
  assert.equal(crumbs.length, 2);
  assert.equal(crumbs[0]?.rungChip, "Z0");
  assert.equal(crumbs[1]?.rungChip, "Z3");

  // Verify vendored canvasGuide.ts SHA-256 matches PROVENANCE.json byte-for-byte
  const provPath = resolve("app/lib/domain-canvas/host/PROVENANCE.json");
  const guidePath = resolve("app/lib/domain-canvas/host/features/atlas/canvasGuide.ts");
  const prov = JSON.parse(readFileSync(provPath, "utf8")) as { files: Record<string, string> };
  const digest = createHash("sha256").update(readFileSync(guidePath)).digest("hex");
  assert.equal(digest, prov.files["features/atlas/canvasGuide.ts"]);
});
