import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CRUMB_BAR_OVERFLOW_ACTIONS,
  DOMAIN_KEY_POOL,
  POINTER_LAYOUT_METRICS,
  SHARED_ACTIONS,
  TOOLBAR_PRESETS,
  TOOLBAR_SLOT_ORDER,
  TOUCH_PEN_MAP,
  computeToolbarSlotFrames,
  exportAllPresetKeymaps,
  resolveKeyEvent,
  touchDragUnitDelta,
} from "../../app/lib/artifact-zoom/keymap";
import { CANONICAL_MODALITIES, normalizeModality } from "../../app/lib/artifact-zoom/rungs";

test("G4: 17 shared actions are identical across 5/5 presets and disjoint from domain keys", () => {
  assert.equal(SHARED_ACTIONS.length, 17);

  const exported = exportAllPresetKeymaps();
  const baseline = exported.code.shared;
  const sharedKeySet = new Set(
    SHARED_ACTIONS.flatMap((action) => action.keys.map((key) => key.toLowerCase())),
  );
  const domainPool = new Set(DOMAIN_KEY_POOL);

  for (const modality of CANONICAL_MODALITIES) {
    const preset = exported[modality];
    assert.deepEqual(preset.shared, baseline, `${modality}: shared keymap drifted from baseline`);

    const domainKeys = Object.keys(preset.domain);
    const collisions = domainKeys.filter((key) => sharedKeySet.has(key.toLowerCase()));
    assert.deepEqual(collisions, [], `${modality}: domain keys collided with shared keys`);

    const outsidePool = domainKeys.filter((key) => !domainPool.has(key.toLowerCase()));
    assert.deepEqual(outsidePool, [], `${modality}: domain keys outside disjoint pool`);
  }
});

test("G4 + touch/pen parity: every shared action has a non-keyboard path and [ ] / C ? live in crumb-bar overflow", () => {
  for (const action of SHARED_ACTIONS) {
    assert.ok(action.nonKeyboardPath, `${action.id} missing non-keyboard path`);
  }

  const overflowIds = CRUMB_BAR_OVERFLOW_ACTIONS.map((action) => action.id).sort();
  assert.deepEqual(overflowIds, ["ask_region", "copy_deep_link", "cycle_bindings", "guide"]);

  for (const action of CRUMB_BAR_OVERFLOW_ACTIONS) {
    assert.equal(action.nonKeyboardPath.kind, "crumb-bar-overflow");
    if (action.nonKeyboardPath.kind === "crumb-bar-overflow") {
      assert.equal(action.nonKeyboardPath.minTargetPx, 32);
      assert.equal(action.nonKeyboardPath.coarseTargetPx, 44);
    }
  }

  assert.equal(TOUCH_PEN_MAP.double_tap, "zoom_in");
  assert.equal(TOUCH_PEN_MAP.two_finger_tap, "climb");
  assert.equal(TOUCH_PEN_MAP.tap_first_crumb, "return_home");
  assert.equal(TOUCH_PEN_MAP.three_finger_swipe_left_right, "trail_back_forward");
  assert.equal(TOUCH_PEN_MAP.two_finger_horizontal_drag_in_viewer, "unit_prev_next");
  assert.equal(TOUCH_PEN_MAP.long_press_500ms, "reverse_highlight");
  assert.equal(TOUCH_PEN_MAP.pen_barrel_button, "evidence_drawer");
  assert.equal(TOUCH_PEN_MAP.pinch, "continuous_zoom_z3_hysteresis");

  assert.equal(touchDragUnitDelta(23), 0);
  assert.equal(touchDragUnitDelta(24), 1);
  assert.equal(touchDragUnitDelta(50), 2);
  assert.equal(touchDragUnitDelta(-48), -2);
});

test("G5: 7 toolbar slots keep order S1..S7 across 5/5 presets, <= 3 S4 facets, <= 1 S5 domain overlay, S6 starts D P S", () => {
  for (const modality of CANONICAL_MODALITIES) {
    const preset = TOOLBAR_PRESETS[modality];
    assert.equal(preset.presetId, `toolbar.${modality}`);
    assert.deepEqual(preset.slotOrder, TOOLBAR_SLOT_ORDER);
    assert.deepEqual(
      preset.slots.map((slot) => slot.slot),
      TOOLBAR_SLOT_ORDER,
    );
    assert.ok(preset.facets.length <= 3, `${modality}: S4 facets exceeded 3`);
    assert.equal(preset.maxActiveDomainOverlays, 1, `${modality}: S5 active domain overlays must be <= 1`);
    assert.deepEqual(
      preset.compareControls.slice(0, 3),
      ["D", "P", "S"],
      `${modality}: S6 must start with D, P, S`,
    );
  }
});

test("G6: 100% of interactive control frames meet >= 24px targets with 32px fine and 44px coarse frames", () => {
  assert.equal(POINTER_LAYOUT_METRICS.fine.hitTargetMinPx, 24);
  assert.equal(POINTER_LAYOUT_METRICS.fine.controlFramePx, 32);
  assert.equal(POINTER_LAYOUT_METRICS.fine.toolbarHeightPx, 40);
  assert.equal(POINTER_LAYOUT_METRICS.fine.crumbBarHeightPx, 32);

  assert.equal(POINTER_LAYOUT_METRICS.coarse.hitTargetMinPx, 24);
  assert.equal(POINTER_LAYOUT_METRICS.coarse.controlFramePx, 44);
  assert.equal(POINTER_LAYOUT_METRICS.coarse.toolbarHeightPx, 52);
  assert.equal(POINTER_LAYOUT_METRICS.coarse.crumbBarHeightPx, 40);

  for (const pointer of ["fine", "coarse"] as const) {
    const expectedFrame = pointer === "fine" ? 32 : 44;
    for (const modality of CANONICAL_MODALITIES) {
      const slots = computeToolbarSlotFrames(modality, pointer);
      assert.equal(slots.length, 7);
      for (const slot of slots) {
        assert.ok(slot.width >= 24 && slot.height >= 24);
        assert.equal(slot.height, expectedFrame);
      }
    }
  }
});

test("canonical modality normalization and key event resolution work across all aliases and scopes", () => {
  assert.equal(normalizeModality("3d"), "model3d");
  assert.equal(normalizeModality("model"), "model3d");
  assert.equal(normalizeModality("video"), "scene");
  assert.equal(normalizeModality("narrative"), "novel");
  assert.equal(normalizeModality("passage"), "novel");
  assert.equal(normalizeModality("writing"), "novel");
  assert.equal(normalizeModality("texture"), "image");
  assert.throws(() => normalizeModality("unknown-modality"));

  const home = resolveKeyEvent({ key: "Home" }, "model3d", "right");
  assert.equal(home?.kind, "shared");
  assert.equal(home?.targetPane, "trail");

  const altLeft = resolveKeyEvent({ key: "ArrowLeft", altKey: true }, "image", "right");
  assert.equal(altLeft?.kind, "shared");
  if (altLeft?.kind === "shared") {
    assert.equal(altLeft.action, "trail_back_forward");
    assert.equal(altLeft.direction, -1);
    assert.equal(altLeft.targetPane, "trail");
  }

  const domainKey = resolveKeyEvent({ key: "w" }, "model3d", "right");
  assert.equal(domainKey?.kind, "domain");
  if (domainKey?.kind === "domain") {
    assert.equal(domainKey.action, "toggle_wireframe");
    assert.equal(domainKey.targetPane, "right");
  }
});
