import assert from "node:assert/strict";
import { test } from "node:test";

import {
  TOOLBAR_SLOT_ORDER,
  createToolbarFocusController,
  formatPaneRegionLabel,
  type PointerPrecision,
} from "../../app/lib/artifact-zoom/keymap";
import { CANONICAL_MODALITIES, type Modality } from "../../app/lib/artifact-zoom/rungs";

function allCrossModalPairs(): Array<[Modality, Modality]> {
  const pairs: Array<[Modality, Modality]> = [];
  for (let i = 0; i < CANONICAL_MODALITIES.length; i += 1) {
    for (let j = i + 1; j < CANONICAL_MODALITIES.length; j += 1) {
      pairs.push([CANONICAL_MODALITIES[i], CANONICAL_MODALITIES[j]]);
    }
  }
  return pairs;
}

test("G16: Tab / Shift+Tab focus swap across all 10 cross-modal splits keeps 0 slot-frame pixel diff", () => {
  const pairs = allCrossModalPairs();
  assert.equal(pairs.length, 10);

  for (const pointer of ["fine", "coarse"] as readonly PointerPrecision[]) {
    for (const [leftModality, rightModality] of pairs) {
      const controller = createToolbarFocusController({
        panes: [
          { side: "left", modality: leftModality, status: "exact" },
          { side: "right", modality: rightModality, status: "fuzzy", driftPct: 12 },
        ],
        initialFocused: "left",
        pointer,
        rung: "Z3",
      });

      const before = controller.snapshot();
      assert.equal(before.focusedSide, "left");
      assert.equal(before.presetId, `toolbar.${leftModality}`);
      assert.equal(before.unfocusedChip?.side, "right");
      assert.equal(before.unfocusedChip?.heightPx, 24);
      assert.equal(before.unfocusedChip?.statusWord, "drifted");

      const swapped = controller.handleKey({ key: "Tab" });
      assert.equal(swapped.swapped, true);
      assert.equal(swapped.action, null);
      const after = swapped.layout;
      assert.equal(after.focusedSide, "right");
      assert.equal(after.presetId, `toolbar.${rightModality}`);
      assert.equal(after.unfocusedChip?.side, "left");
      assert.equal(after.unfocusedChip?.heightPx, 24);
      assert.equal(after.ariaAnnouncement, `${rightModality}, drifted`);

      // Verify exact 0 pixel diff across all 7 slot frames S1..S7.
      assert.deepEqual(
        before.slots.map((slot) => slot.slot),
        TOOLBAR_SLOT_ORDER,
      );
      assert.deepEqual(
        after.slots.map((slot) => slot.slot),
        TOOLBAR_SLOT_ORDER,
      );
      for (let idx = 0; idx < TOOLBAR_SLOT_ORDER.length; idx += 1) {
        const prev = before.slots[idx];
        const next = after.slots[idx];
        assert.equal(next.x - prev.x, 0, `${leftModality}|${rightModality} ${prev.slot} x drifted`);
        assert.equal(next.y - prev.y, 0, `${leftModality}|${rightModality} ${prev.slot} y drifted`);
        assert.equal(next.width - prev.width, 0, `${leftModality}|${rightModality} ${prev.slot} width drifted`);
        assert.equal(next.height - prev.height, 0, `${leftModality}|${rightModality} ${prev.slot} height drifted`);
      }

      // Shift+Tab returns focus cleanly back to left pane with 0 frame diff.
      const back = controller.handleKey({ key: "Tab", shiftKey: true });
      assert.equal(back.swapped, true);
      assert.equal(back.layout.focusedSide, "left");
      assert.equal(back.layout.presetId, `toolbar.${leftModality}`);
    }
  }
});

test("G16 + C1/C3: focused pane owns domain keys, trail keys ignore focus, Z0-Z2 uses figure preset, and pane labels match C3", () => {
  const controller = createToolbarFocusController({
    panes: [
      { side: "left", modality: "code", status: "exact" },
      { side: "right", modality: "model3d", status: "fuzzy", driftPct: 12 },
    ],
    initialFocused: "left",
    rung: "Z3",
    figurePresetModality: "code",
  });

  assert.equal(formatPaneRegionLabel(controller.focusedPane()), "left: code, exact");
  assert.equal(formatPaneRegionLabel(controller.unfocusedPane()!), "right: model3d, drifted 12%");

  // While left (code) is focused, 'f' resolves to code domain action and 'w' is unbound.
  const codeDomain = controller.handleKey({ key: "f" });
  assert.equal(codeDomain.action?.kind, "domain");
  assert.equal(controller.handleKey({ key: "w" }).action, null);

  // Swap focus to right (model3d): 'w' now resolves to model3d wireframe, 'f' is unbound.
  controller.handleKey({ key: "Tab" });
  const modelDomain = controller.handleKey({ key: "w" });
  assert.equal(modelDomain.action?.kind, "domain");
  if (modelDomain.action?.kind === "domain") {
    assert.equal(modelDomain.action.action, "toggle_wireframe");
    assert.equal(modelDomain.action.targetPane, "right");
  }
  assert.equal(controller.handleKey({ key: "f" }).action, null);

  // Trail-scoped keys (Home, Alt+Left, C) ignore pane focus.
  const home = controller.handleKey({ key: "Home" });
  assert.equal(home.action?.kind, "shared");
  assert.equal(home.action?.targetPane, "trail");

  const copyLink = controller.handleKey({ key: "c" });
  assert.equal(copyLink.action?.kind, "shared");
  assert.equal(copyLink.action?.targetPane, "trail");

  // At Z0-Z2 the toolbar preset follows figure.zoom.toolbar_preset instead of focused pane modality.
  const z1 = controller.setRung("Z1");
  assert.equal(z1.presetId, "toolbar.code");
  const z3 = controller.setRung("Z3");
  assert.equal(z3.presetId, "toolbar.model3d");
});
