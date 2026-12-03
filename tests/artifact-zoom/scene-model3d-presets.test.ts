import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createToolbarFocusController,
  exportAllPresetKeymaps,
  TOOLBAR_PRESETS,
  TOOLBAR_SLOT_ORDER,
} from "../../app/lib/artifact-zoom/keymap";
import {
  auditPresetDomainKeys,
  buildSceneContinuityCompare,
  buildSceneStaleBannerActions,
  createTurntableState,
  diagnoseModel3dMaterial,
  diagnoseModel3dRig,
  evaluateSceneEvidence,
  formatModel3dInstanceBadge,
  formatModel3dLodLabel,
  formatSmpte,
  frameModel3dBookmark,
  frameModel3dBookmarkFovVOnly,
  handleModel3dTurntableSpace,
  isRedHueHex,
  isSphereIn3dFrustum,
  matchModel3dLodProjectedHeight,
  MODEL3D_MORPH_MS,
  MODEL3D_REDUCED_MOTION_STEP_DEG,
  MODEL3D_TURNTABLE_DEG_PER_SEC,
  MODEL3D_WEIGHT_HEATMAP_STOPS,
  MODEL3D_XRAY_OTHERS_OPACITY,
  morphModel3dCamera,
  parseSmpteToFrame,
  planModel3dPinnedCompareMemory,
  rectIoU,
  reduceSceneShuttle,
  resolveSceneEdlIdentity,
  resolveToolbarPresetStrict,
  SCENE_ONION_OPACITY,
  selectSceneLens,
  stepSceneFrame,
  toggleSceneFacet,
  transformRoiToDisplaySpace,
} from "../../app/lib/domain-canvas/host/features/atlas/toolbarPresets";

test("AC-TS01 & AC-TM01: preset resolution accepts aliases and rejects unknown preset ids", () => {
  const scene = resolveToolbarPresetStrict("toolbar.scene");
  assert.equal(scene.presetId, "toolbar.scene");
  assert.equal(scene.slots.length, 7);
  assert.equal(resolveToolbarPresetStrict("video").presetId, "toolbar.scene");
  assert.throws(() => resolveToolbarPresetStrict("toolbar.film"), /unregistered/);

  const m3d = resolveToolbarPresetStrict("toolbar.model3d");
  assert.equal(m3d.presetId, "toolbar.model3d");
  assert.equal(m3d.slots.length, 7);
  assert.equal(resolveToolbarPresetStrict("model").presetId, "toolbar.model3d");
  assert.equal(resolveToolbarPresetStrict("3d").presetId, "toolbar.model3d");
  assert.throws(() => resolveToolbarPresetStrict("toolbar.mesh"), /unregistered/);
});

test("AC-TS02..AC-TS09 & AC-TS11: full toolbar.scene contract", () => {
  // AC-TS02: S1 lenses 1-4 select, key 5 is silent no-op
  let lens = { activeKey: "1" as const, lensId: "scene.pacing" };
  lens = selectSceneLens(lens, "3");
  assert.equal(lens.activeKey, "3");
  assert.equal(lens.lensId, "scene.storyboard-continuity");
  const after5 = selectSceneLens(lens, "5");
  assert.deepEqual(after5, lens);

  // AC-TS03: 29.97 DF SMPTE crossing 00:00:59;29 -> 00:01:00;02 + 0 mismatches over 10 min (17,982 frames)
  const df = { fps: 29.97, dropFrame: true };
  const fBefore = parseSmpteToFrame("00:00:59;29", df);
  assert.equal(formatSmpte(fBefore, df).startsWith("00:00:59;29"), true);
  assert.equal(formatSmpte(fBefore + 1, df).startsWith("00:01:00;02"), true);
  for (let idx = 0; idx < 17_982; idx += 1) {
    assert.equal(parseSmpteToFrame(formatSmpte(idx, df), df), idx);
  }
  const pal = { fps: 25, dropFrame: false };
  assert.equal(formatSmpte(25, pal).includes(";"), false);
  const shots = [
    { shotId: "s1", startFrame: 0, endFrame: 99 },
    { shotId: "s2", startFrame: 100, endFrame: 249 },
  ];
  assert.equal(stepSceneFrame(50, "ArrowDown", { rate: df, shots }), 100);
  assert.equal(stepSceneFrame(50, "ArrowRight", { shiftKey: true, rate: df, shots }), 80);

  // AC-TS04: J/K/L shuttle doubles 1x -> 2x -> 4x capped at 4x
  let sh = { playing: false, direction: 0 as const, rate: 0 as const, loop: [10, 80] as const };
  const rates: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    sh = reduceSceneShuttle(sh, "l");
    rates.push(sh.rate);
  }
  assert.deepEqual(rates, [1, 2, 4, 4]);
  assert.equal(reduceSceneShuttle(sh, "k").playing, false);

  // AC-TS05: S4 facets min-1-on guard
  let facets = toggleSceneFacet(["Picture", "Audio", "Lighting"], "Audio");
  assert.equal(facets.refused, false);
  facets = toggleSceneFacet(facets.active, "Lighting");
  assert.equal(facets.refused, false);
  const lastAttempt = toggleSceneFacet(facets.active, "Picture");
  assert.equal(lastAttempt.refused, true);
  assert.deepEqual(lastAttempt.active, ["Picture"]);
  assert.ok(lastAttempt.reason && lastAttempt.reason.length > 0);

  // AC-TS06: S5 has exactly 1 domain overlay (safe-area guides) & reframed ROI IoU >= 0.99
  assert.deepEqual(TOOLBAR_PRESETS.scene.domainOverlays, ["safe-area guides"]);
  const roi = { x: 120, y: 80, width: 200, height: 100 };
  const displayRoi = transformRoiToDisplaySpace(roi, { cropX: 20, cropY: 10, scaleX: 1.5, scaleY: 1.5 });
  const groundTruth = { x: 150, y: 105, width: 300, height: 150 };
  assert.ok(rectIoU(displayRoi, groundTruth) >= 0.99);

  // AC-TS07: D continuity dual compare + onion O 50% + per-pane status chips
  const dual = buildSceneContinuityCompare({
    shotA: shots[0]!,
    shotB: shots[1]!,
    leftStatus: "exact",
    rightStatus: "relocated",
    onionActive: true,
  });
  assert.equal(dual.leftFrameIndex, 99);
  assert.equal(dual.rightFrameIndex, 100);
  assert.equal(dual.leftStatus, "exact");
  assert.equal(dual.rightStatus, "relocated");
  assert.equal(dual.onionKey, "o");
  assert.equal(dual.onionOpacity, SCENE_ONION_OPACITY);

  // AC-TS08: pHash Hamming <= 4 accepted, 5 rejected; discriminability >= 12
  assert.equal(
    evaluateSceneEvidence({ sourceClip: "A001C004", sourceTc: "01:02:03:04", phashHammingBits: 4, discriminabilityBits: 14 }).accepted,
    true,
  );
  assert.equal(
    evaluateSceneEvidence({ sourceClip: "A001C004", sourceTc: "01:02:03:04", phashHammingBits: 5, discriminabilityBits: 14 }).accepted,
    false,
  );

  // AC-TS09: EDL identity trim -12 frames -> 'moved -12 frames' & reorder
  const trimmedEdl = [
    { sourceClip: "clipA", sourceStartFrame: 12, sourceEndFrame: 120, timelineStartFrame: 0 },
    { sourceClip: "clipB", sourceStartFrame: 0, sourceEndFrame: 90, timelineStartFrame: 109 },
  ];
  const reloc = resolveSceneEdlIdentity({ sourceClip: "clipA", sourceFrame: 40, timelineHintFrame: 40 }, trimmedEdl);
  assert.equal(reloc.status, "relocated");
  assert.equal(reloc.resolvedTimelineFrame, 28);
  assert.equal(reloc.detail, "moved -12 frames");

  // AC-TS11: Stale flattened-export banner offers 'Re-link to edit' first
  const actions = buildSceneStaleBannerActions();
  assert.equal(actions[0], "Re-link to edit");
  assert.deepEqual(actions, ["Re-link to edit", "Rebind", "Retire task"]);
});

test("AC-TM02..AC-TM09, AC-TM12 & PRED-TM09-portrait: full toolbar.model3d contract", () => {
  // AC-TM02: Rig flags Arm.R; Material flags missing texture & dead shader node
  assert.deepEqual(
    diagnoseModel3dRig([
      { name: "Root", drivenVertexCount: 400 },
      { name: "Arm.R", drivenVertexCount: 0 },
    ]),
    ["Arm.R"],
  );
  assert.deepEqual(
    diagnoseModel3dMaterial({
      textures: [
        { id: "tex-rotor-albedo", present: false },
        { id: "tex-rotor-normal", present: true },
      ],
      shaderNodes: [
        { id: "bsdf_main", reachableFromOutput: true },
        { id: "noise_unused_01", reachableFromOutput: false },
      ],
    }),
    { missingTextures: ["tex-rotor-albedo"], deadShaderNodes: ["noise_unused_01"] },
  );

  // AC-TM03: rotor_03 LOD2 label arithmetic
  assert.equal(formatModel3dLodLabel("rotor_03", "LOD2", 4800, 19200), "rotor_03 > LOD2 - 4.8k tris (-75%)");

  // AC-TM04: turntable 20 deg/s normal; reduced motion never autostarts, steps 15 deg per press
  let tt = createTurntableState(false);
  assert.equal(tt.degPerSec, MODEL3D_TURNTABLE_DEG_PER_SEC);
  tt = handleModel3dTurntableSpace(tt);
  assert.equal(tt.running, true);
  tt = handleModel3dTurntableSpace(tt);
  assert.equal(tt.running, false);

  let ttRed = createTurntableState(true);
  assert.equal(ttRed.running, false);
  ttRed = handleModel3dTurntableSpace(ttRed);
  assert.equal(ttRed.running, false);
  assert.equal(ttRed.angleDeg, MODEL3D_REDUCED_MOTION_STEP_DEG);

  // AC-TM05 & AC-TM06: X-ray opacity 0.15, single domain overlay 'material slot ids', x4 instanced badge
  assert.equal(MODEL3D_XRAY_OTHERS_OPACITY, 0.15);
  assert.deepEqual(TOOLBAR_PRESETS.model3d.domainOverlays, ["material slot ids"]);
  assert.equal(formatModel3dInstanceBadge(4), "x4 instanced");

  // AC-TM07: LOD pair projected height <= 2 px & single-hue non-red heatmap
  const lodMatch = matchModel3dLodProjectedHeight({
    lod0Radius: 3.5,
    lodKRadius: 3.4,
    fovVDeg: 50,
    viewportHeightPx: 1080,
    lod0Distance: 9.0,
  });
  assert.equal(lodMatch.matched, true);
  assert.ok(lodMatch.heightDiffPx <= 2);
  for (const hex of MODEL3D_WEIGHT_HEATMAP_STOPS) {
    assert.equal(isRedHueHex(hex), false);
  }

  // AC-TM08: all 5 S7 evidence fields declared
  assert.equal(TOOLBAR_PRESETS.model3d.evidenceFields.length, 5);

  // AC-TM09 & PRED-TM09-portrait: fov_v-only clips at aspect 0.6 while limiting fov has 0 clips over 2,000 resolves
  const naive = frameModel3dBookmarkFovVOnly({
    center: [0, 0, 0],
    radius: 2.0,
    dir: [1, 0.4, 1],
    fovVDeg: 50,
    aspect: 0.6,
  });
  assert.equal(isSphereIn3dFrustum(naive, 2.0), false);

  let clipped = 0;
  for (let i = 0; i < 2000; i += 1) {
    const aspect = 0.6 + ((i % 121) / 120) * 1.2;
    const fovVDeg = 35 + (i % 35);
    const radius = 0.5 + (i % 50) * 0.1;
    const cam = frameModel3dBookmark({
      center: [i * 0.02, 0, -i * 0.01],
      radius,
      dir: [Math.cos(i * 0.25), 0.3, Math.sin(i * 0.25)],
      fovVDeg,
      aspect,
    });
    if (!isSphereIn3dFrustum(cam, radius)) clipped += 1;
  }
  assert.equal(clipped, 0);

  const cA = frameModel3dBookmark({ center: [0, 0, 0], radius: 2, dir: [1, 0, 0], fovVDeg: 50, aspect: 1.4 });
  const cB = frameModel3dBookmark({ center: [2, 1, 0], radius: 2, dir: [0, 0, 1], fovVDeg: 50, aspect: 1.4 });
  const sample = morphModel3dCamera(cA, cB, 0.5, false);
  assert.equal(sample.durationMs, MODEL3D_MORPH_MS);
  assert.equal(sample.hardCut, false);

  // AC-TM12: pinned-snapshot compare memory <= 1.3x using LOD >= 2
  const mem = planModel3dPinnedCompareMemory(19200, [
    { lod: 0, triangles: 19200 },
    { lod: 1, triangles: 9600 },
    { lod: 2, triangles: 4800 },
  ]);
  assert.equal(mem.oldCutLod, 2);
  assert.equal(mem.withinBudget, true);
  assert.ok(mem.gpuMemoryRatio <= 1.3);
});

test("G4 & G5/G16: empty shared-keymap diff across presets, domain pool clean, and 0-px scene|model3d swap", () => {
  const allMaps = exportAllPresetKeymaps();
  const baseShared = JSON.stringify(allMaps.code.shared);
  for (const preset of Object.values(TOOLBAR_PRESETS)) {
    assert.equal(JSON.stringify(allMaps[preset.modality].shared), baseShared);
    const audit = auditPresetDomainKeys(preset);
    assert.equal(audit.ok, true, `${preset.presetId} key audit failed: ${JSON.stringify(audit)}`);
  }

  const ctrl = createToolbarFocusController({
    panes: [
      { side: "left", modality: "scene", status: "exact" },
      { side: "right", modality: "model3d", status: "relocated" },
    ],
    initialFocused: "left",
    pointer: "fine",
    rung: "Z3",
  });
  const before = ctrl.snapshot();
  const after = ctrl.handleKey({ key: "Tab" }).layout;
  assert.equal(before.presetId, "toolbar.scene");
  assert.equal(after.presetId, "toolbar.model3d");
  for (let i = 0; i < TOOLBAR_SLOT_ORDER.length; i += 1) {
    assert.equal(after.slots[i]!.x - before.slots[i]!.x, 0);
    assert.equal(after.slots[i]!.y - before.slots[i]!.y, 0);
    assert.equal(after.slots[i]!.width - before.slots[i]!.width, 0);
    assert.equal(after.slots[i]!.height - before.slots[i]!.height, 0);
  }
});
