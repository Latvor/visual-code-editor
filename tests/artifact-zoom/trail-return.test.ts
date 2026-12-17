import assert from "node:assert/strict";
import { test } from "node:test";
import { zoomIdentity } from "d3-zoom";

import { createFocusStackService } from "../../app/graph/FocusStackService";
import { computeElementScreenBox, createPortalMorphPlan } from "../../app/graph/GraphViewport";
import type { GraphDefinition } from "../../app/graph/layout/types";
import type { DiagramCodeBlock } from "../../app/lib/diagram-elements";
import {
  CANONICAL_MODALITIES,
  Z3_ENTRY_RATIO,
  Z3_EXIT_RATIO,
  climbDurationMs,
  containsLocator,
  crumbJumpDurationMs,
  homeMorphDurationMs,
  homeTotalDurationMs,
  portalMorphDurationMs,
  rungOf,
  stepRung,
  type Modality,
  type Rung,
  type ScreenBox,
} from "../../app/lib/artifact-zoom/rungs";
import {
  MAX_TRAIL_DEPTH,
  WIRE_V2_MAX_BYTES,
  WIRE_V2_PREFIX,
  collapseCrumbs,
  computeCameraDigest,
  createZoomTrail,
  decodeZoomTrailWireV2,
  encodeZoomTrailWireV2,
  encodeZoomTrailWireV2Payload,
  type CameraState,
  type ZoomTrailFrame,
} from "../../app/lib/artifact-zoom/zoomTrail";
import { zoomLevelOf } from "../../app/lib/code-canvas/islands";

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function syntheticCamera(modality: Modality, step: number, rng: () => number): CameraState {
  switch (modality) {
    case "code":
      return {
        kind: "code",
        path: `src/domain/module_${step % 3}/handler.ts`,
        symbol: `computeQuote_${step}`,
        astPath: `body.${step}:ReturnStatement`,
        topLine: 10 + step * 12,
        selection: [14 + step * 12, 22 + step * 12],
      };
    case "scene":
      return {
        kind: "scene",
        shotId: `shot_${100 + step}`,
        tSeconds: Math.round(rng() * 120000) / 1000,
        loop: [step * 2.5, step * 2.5 + 4.125],
        roiVisible: step % 2 === 0,
        playing: true, // intentionally true on input; restore must normalize to paused (false)
      };
    case "model3d":
      return {
        kind: "model3d",
        nodePath: `/assembly/rotor_0${step % 4}/blade_${step}`,
        facet: `lod:${step % 3}`,
        lod: step % 3,
        eye: [rng() * 10 - 5, rng() * 10 - 5, 3 + rng() * 8],
        target: [rng() - 0.5, rng() - 0.5, rng() - 0.5],
        fov: 45,
        isolate: step % 2 === 1,
        explode: Math.round(rng() * 100) / 100,
      };
    case "image":
      return {
        kind: "image",
        layerUid: `layer-paint-${step % 4}`,
        viewportPx: [step * 32, step * 18, 512, 384],
        zoom: step % 3 === 0 ? 4 : step % 2 === 0 ? 2 : 1,
        overlays: ["thirds", "salience"],
      };
    case "novel":
      return {
        kind: "novel",
        sceneId: `ch0${1 + (step % 4)}-scene-${step}`,
        paragraphHint: 2 + step,
        sentenceSpan: [step, step + 2],
        scrollAnchorQuote: `unopened letter ${step}`,
      };
  }
}

function makeDepth8Trail(modality: Modality, seed: number): ZoomTrailFrame[] {
  const rng = mulberry32(seed);
  const cut = "a1b2c3d4e5f6071899aabbccddeeff00112233445566778899aabbccddeeff00";
  const trail = createZoomTrail();
  trail.resetRoot({
    rung: "Z0",
    label: "Canvas Root",
    modality,
    figureId: `fig-${modality}-01`,
    elementId: null,
    binding: null,
    cut,
    status: "exact",
    camera: { kind: "canvas", x: -124.5, y: 88.2, k: 0.7531 },
  });
  for (let d = 1; d <= MAX_TRAIL_DEPTH; d += 1) {
    const rung: Rung = d === 1 ? "Z1" : d === 2 ? "Z2" : d < 7 ? "Z3" : "Z4";
    const camera: CameraState =
      rung === "Z1" || rung === "Z2"
        ? { kind: "canvas", x: -40 * d + 0.3, y: 20 * d - 0.7, k: 1.2 + d * 0.65 }
        : syntheticCamera(modality, d, rng);
    assert.equal(
      trail.dive({
        rung,
        label: `Crumb ${modality} ${d}`,
        modality,
        figureId: `fig-${modality}-01`,
        elementId: `el-${modality}-${d}`,
        binding: `sel:${modality}:${d}`,
        cut,
        status: d === 6 ? "relocated" : "exact",
        camera,
      }),
      true,
    );
  }
  return trail.snapshot();
}

test("G1: 10,000 seeded dives (depth 1-8, 5 modalities) restore Z0 canvas transform bit-identically", () => {
  const rng = mulberry32(40055);
  let exactMatches = 0;

  for (let run = 0; run < 10_000; run += 1) {
    const modality = CANONICAL_MODALITIES[run % CANONICAL_MODALITIES.length];
    const depth = 1 + Math.floor(rng() * MAX_TRAIL_DEPTH);
    const rootCamera = {
      kind: "canvas" as const,
      x: (rng() - 0.5) * 2400,
      y: (rng() - 0.5) * 1800,
      k: 0.25 + rng() * 3.5,
    };
    const expectedX = rootCamera.x;
    const expectedY = rootCamera.y;
    const expectedK = rootCamera.k;

    const trail = createZoomTrail();
    trail.resetRoot({
      rung: "Z0",
      label: "Big Picture",
      modality,
      figureId: `fig-${run}`,
      elementId: null,
      binding: null,
      cut: "0123456789abcdef0123456789abcdef",
      status: "exact",
      camera: rootCamera,
    });

    // Mutate caller's camera reference to verify store-by-value isolation.
    (rootCamera as { x: number }).x += 999;

    for (let d = 1; d <= depth; d += 1) {
      const camera =
        d <= 2
          ? {
              kind: "canvas" as const,
              x: expectedX * (1.2 + rng() * 2.8) + (rng() - 0.5) * 500,
              y: expectedY * (1.2 + rng() * 2.8) + (rng() - 0.5) * 500,
              k: expectedK * (1.2 + rng() * 2.8),
            }
          : syntheticCamera(modality, d, rng);
      const pushed = trail.dive({
        rung: d === 1 ? "Z1" : d === 2 ? "Z2" : d === depth ? "Z4" : "Z3",
        label: `Step ${d}`,
        modality,
        figureId: `fig-${run}`,
        elementId: `el-${d}`,
        binding: `bind-${d}`,
        cut: "0123456789abcdef0123456789abcdef",
        status: "exact",
        camera,
      });
      assert.equal(pushed, true);
    }

    assert.equal(trail.depth(), depth);
    const returned = trail.home();
    assert.ok(returned);
    assert.equal(returned.frame.camera.kind, "canvas");
    if (
      returned.frame.camera.kind === "canvas" &&
      Object.is(returned.frame.camera.x, expectedX) &&
      Object.is(returned.frame.camera.y, expectedY) &&
      Object.is(returned.frame.camera.k, expectedK)
    ) {
      exactMatches += 1;
    }
  }

  assert.equal(exactMatches, 10_000, "G1 requires 10,000/10,000 bit-identical restores");
});

test("WP1: ZoomTrail enforces cap 8, Alt+Left/Alt+Right history, collapse > 5, and reresolve", () => {
  const frames = makeDepth8Trail("scene", 40056);
  const trail = createZoomTrail(frames);
  assert.equal(trail.depth(), MAX_TRAIL_DEPTH);

  // Depth 9 is rejected cleanly.
  assert.equal(
    trail.dive({
      ...frames[frames.length - 1],
      label: "Overflow Dive Nine",
    }),
    false,
  );

  // Playback is always restored paused on scene frames.
  const sceneFrame = trail.current();
  assert.ok(sceneFrame && sceneFrame.camera.kind === "scene");
  assert.equal(sceneFrame.camera.playing, false);

  // Alt+Left climbs and Alt+Right re-dives in order; new dive clears forward stack.
  const climbed = trail.back();
  assert.ok(climbed);
  assert.equal(trail.depth(), 7);
  assert.equal(trail.canForward(), true);
  const redove = trail.forward();
  assert.ok(redove);
  assert.equal(trail.depth(), 8);
  assert.equal(trail.canForward(), false);

  trail.back();
  assert.equal(trail.canForward(), true);
  trail.dive({ ...frames[8], label: "Fresh Branch" });
  assert.equal(trail.canForward(), false);

  // More than 5 crumbs collapse to first + overflow + last 3.
  const collapsed = collapseCrumbs(trail.snapshot());
  assert.equal(collapsed.length, 5);
  assert.equal(collapsed[0].kind, "crumb");
  assert.equal(collapsed[1].kind, "overflow");
  if (collapsed[1].kind === "overflow") {
    assert.equal(collapsed[1].count, trail.size() - 4);
  }
  assert.equal(collapsed[4].kind, "crumb");
  if (collapsed[4].kind === "crumb") assert.equal(collapsed[4].current, true);

  // Reresolve updates status while preserving labels and stale snapshot restoration.
  const labelBefore = trail.current()!.label;
  trail.reresolve((frame, idx) =>
    idx === trail.size() - 1 ? { status: "stale" } : { status: frame.status },
  );
  assert.equal(trail.current()!.status, "stale");
  assert.equal(trail.current()!.label, labelBefore);
});

test("G10: identical trail and cut produce identical camera digests across two runs", async () => {
  const trailA = makeDepth8Trail("model3d", 77001);
  const trailB = makeDepth8Trail("model3d", 77001);
  assert.equal(computeCameraDigest(trailA), computeCameraDigest(trailB));

  const wire = await encodeZoomTrailWireV2(trailA);
  const decoded1 = await decodeZoomTrailWireV2(wire, { knownCuts: [trailA[0].cut] });
  const decoded2 = await decodeZoomTrailWireV2(wire, { knownCuts: [trailA[0].cut] });
  assert.equal(computeCameraDigest(decoded1), computeCameraDigest(decoded2));
});

test("G11: depth-8 trails across all 5 modalities fit in ZoomTrail wire v2 <= 2048 bytes", async () => {
  for (let i = 0; i < CANONICAL_MODALITIES.length; i += 1) {
    const modality = CANONICAL_MODALITIES[i];
    const frames = makeDepth8Trail(modality, 5000 + i);
    const uncompressed = encodeZoomTrailWireV2Payload(frames);
    const uncompressedBytes = new TextEncoder().encode(uncompressed).byteLength;
    const wire = await encodeZoomTrailWireV2(frames);
    const wireBytes = new TextEncoder().encode(wire).byteLength;

    assert.ok(wire.startsWith(WIRE_V2_PREFIX), `${modality}: wire must start with #zt2=`);
    assert.ok(
      uncompressedBytes <= WIRE_V2_MAX_BYTES,
      `${modality}: uncompressed wire v2 (${uncompressedBytes} B) exceeded ${WIRE_V2_MAX_BYTES} B`,
    );
    assert.ok(
      wireBytes <= WIRE_V2_MAX_BYTES,
      `${modality}: deflate-raw wire v2 (${wireBytes} B) exceeded ${WIRE_V2_MAX_BYTES} B`,
    );

    // Round-trip decode with matching cut vs mismatched cut (stale).
    const decodedOk = await decodeZoomTrailWireV2(wire, { knownCuts: [frames[0].cut] });
    assert.equal(decodedOk.length, frames.length);
    assert.equal(decodedOk[0].status, "exact");

    const decodedStale = await decodeZoomTrailWireV2(wire, { knownCuts: ["ffffffffffffffff0000000000000000"] });
    assert.ok(decodedStale.every((frame) => frame.status === "stale"));
  }
});

test("G8: portal morph, climb, crumb jump, Home (d=1..8), and reduced-motion timings stay within budget", () => {
  assert.ok(portalMorphDurationMs(false) <= 480);
  assert.equal(portalMorphDurationMs(true), 200);

  assert.ok(climbDurationMs(false) <= 360);
  assert.equal(climbDurationMs(true), 200);

  for (let d = 1; d <= MAX_TRAIL_DEPTH; d += 1) {
    const expectedHomeMorph = Math.min(550, 240 + 120 * d);
    assert.equal(homeMorphDurationMs(d, false), expectedHomeMorph);
    assert.ok(homeTotalDurationMs(d, false) <= 1050, `depth ${d} exceeded 1050 ms total`);
    assert.equal(homeMorphDurationMs(d, true), 200);
    assert.equal(homeTotalDurationMs(d, true), 200);

    for (let k = 0; k < d; k += 1) {
      assert.ok(crumbJumpDurationMs(d, k, false) <= 600);
      assert.equal(crumbJumpDurationMs(d, k, true), 200);
    }
  }
});

test("WP2 + G2: Rung Z0-Z4 hysteresis (4.8 / 4.08), stepRung handoff, screenBoxOf, portal morph, and locator containment", () => {
  const fitK = 0.5;
  assert.equal(zoomLevelOf(fitK * 1.1, fitK), "L0");
  assert.equal(zoomLevelOf(fitK * 1.5, fitK), "L1");
  assert.equal(zoomLevelOf(fitK * 2.5, fitK), "L2");
  assert.equal(zoomLevelOf(fitK * 3.5, fitK), "L3");

  assert.equal(rungOf(fitK * 1.5, fitK, "Z0", false), "Z0");
  assert.equal(rungOf(fitK * 2.5, fitK, "Z0", false), "Z1");
  assert.equal(rungOf(fitK * 3.5, fitK, "Z1", true), "Z2");
  assert.equal(rungOf(fitK * (Z3_ENTRY_RATIO - 0.01), fitK, "Z2", true), "Z2");
  assert.equal(rungOf(fitK * Z3_ENTRY_RATIO, fitK, "Z2", true), "Z3");
  // Hysteresis: staying >= 4.08 holds Z3; dropping strictly below 4.08 exits back to Z2.
  assert.equal(rungOf(fitK * 4.4, fitK, "Z3", true), "Z3");
  assert.equal(rungOf(fitK * Z3_EXIT_RATIO, fitK, "Z3", true), "Z3");
  assert.equal(rungOf(fitK * (Z3_EXIT_RATIO - 0.01), fitK, "Z3", true), "Z2");

  // stepRung at Z2 (L3) hands off to Z3 portal when focused element exists.
  assert.deepEqual(stepRung("Z2", 1, true), { rung: "Z3", portalHandoff: true });
  assert.deepEqual(stepRung("Z3", 1, true), { rung: "Z4", portalHandoff: false });
  assert.deepEqual(stepRung("Z3", -1, true), { rung: "Z2", portalHandoff: false });

  // screenBoxOf & portal morph origin/monotone/containment
  const graph: GraphDefinition = {
    id: "g-demo",
    nodes: [
      { id: "n1", kind: "file", label: "Router", data: {}, position: { x: 200, y: 120 }, size: { width: 160, height: 64 } },
      { id: "n2", kind: "file", label: "Worker", data: {}, position: { x: 460, y: 260 }, size: { width: 140, height: 60 } },
    ],
    edges: [
      { id: "e1", source: "n1", target: "n2", kind: "default", bendPoints: [{ x: 320, y: 180 }] },
    ],
  };
  const transform = zoomIdentity.translate(40, 20).scale(1.5);
  const nodeBox = computeElementScreenBox(graph, "n1", transform);
  assert.ok(nodeBox);
  assert.deepEqual(nodeBox, { x: 220, y: 152, width: 240, height: 96 });
  assert.ok(computeElementScreenBox(graph, "e1", transform));

  const viewerRect: ScreenBox = { x: 48, y: 56, width: 920, height: 620 };
  const locator: ScreenBox = { x: 300, y: 220, width: 180, height: 48 };
  const plan = createPortalMorphPlan("n1", nodeBox, viewerRect, { locator });
  assert.equal(plan.durationMs, 480);
  assert.deepEqual(plan.rectAt(0), nodeBox);
  assert.deepEqual(plan.rectAt(1), viewerRect);

  // Monotone width growth across [0, 1] (zero zoom-out bounce).
  let prevWidth = plan.rectAt(0).width;
  for (let i = 1; i <= 20; i += 1) {
    const w = plan.rectAt(i / 20).width;
    assert.ok(w >= prevWidth, `portal morph width regressed at step ${i}`);
    prevWidth = w;
  }

  // G2 containment across 500 synthetic locators.
  const rng = mulberry32(9001);
  let failures = 0;
  for (let i = 0; i < 500; i += 1) {
    const loc: ScreenBox = {
      x: rng() * 1000,
      y: rng() * 1000,
      width: 20 + rng() * 400,
      height: 16 + rng() * 300,
    };
    const framed = createPortalMorphPlan("n1", nodeBox, viewerRect, { locator: loc }).locatorFrame!;
    if (!containsLocator(framed, loc)) failures += 1;
  }
  assert.equal(failures, 0);

  // FocusStackService carries rung/cut/status/camera and DiagramCodeBlock accepts Z4 identity fields.
  const focus = createFocusStackService();
  assert.equal(
    focus.pushChild({
      scenarioId: "sc-1",
      title: "Quote Flow",
      parentScenarioId: null,
      parentBeatIndex: 0,
      resumeBeatIndex: 0,
      entryNodeId: "n1",
      rung: "Z3",
      modality: "code",
      cut: "abc1234",
      status: "relocated",
      camera: { kind: "canvas", x: 10, y: 20, k: 2 },
    }),
    true,
  );
  const crumbs = focus.breadcrumbs();
  assert.equal(crumbs.length, 1);
  assert.equal(crumbs[0].rung, "Z3");
  assert.equal(crumbs[0].cut, "abc1234");
  assert.equal(crumbs[0].status, "relocated");
  assert.deepEqual(crumbs[0].camera, { kind: "canvas", x: 10, y: 20, k: 2 });

  const block: DiagramCodeBlock = {
    id: "blk-1",
    path: "src/pricing.ts",
    lineStart: 12,
    lineEnd: 28,
    symbol: "quoteTotal",
    cut: "abc1234def567890",
    astPath: "body.0:Assign",
    contentSha256: "deadbeef",
  };
  assert.equal(block.astPath, "body.0:Assign");
});
