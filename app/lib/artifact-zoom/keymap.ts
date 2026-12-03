import {
  CANONICAL_MODALITIES,
  normalizeModality,
  STATUS_GLYPHS,
  type AnchorStatus,
  type Modality,
  type Rung,
} from "./rungs";

// ------------------------------------------------------------------ 17 shared actions (G4, D5)

export type SharedActionId =
  | "zoom_in"
  | "climb"
  | "return_home"
  | "trail_back_forward"
  | "unit_prev_next"
  | "structure_parent_child"
  | "transport_fwd_back"
  | "cycle_bindings"
  | "dual_compare"
  | "pin_view"
  | "toggle_snapshot"
  | "reverse_highlight"
  | "evidence_drawer"
  | "ask_region"
  | "copy_deep_link"
  | "guide"
  | "pick_lens";

export type ActionScope =
  | "focused pane"
  | "focused element"
  | "focused region"
  | "region under pointer"
  | "trail"
  | "global";

export type ToolbarSlotId = "S1" | "S2" | "S3" | "S4" | "S5" | "S6" | "S7";

export const TOOLBAR_SLOT_ORDER: readonly ToolbarSlotId[] = [
  "S1",
  "S2",
  "S3",
  "S4",
  "S5",
  "S6",
  "S7",
] as const;

export type TouchOrPenPath =
  | { readonly kind: "gesture"; readonly gesture: TouchPenGestureId; readonly detail?: string }
  | { readonly kind: "toolbar-slot"; readonly slot: ToolbarSlotId }
  | { readonly kind: "crumb-bar"; readonly control: "up" | "first-crumb" | "history" }
  | { readonly kind: "crumb-bar-overflow"; readonly menuLabel: string; readonly minTargetPx: 32; readonly coarseTargetPx: 44 };

export type TouchPenGestureId =
  | "double_tap"
  | "two_finger_tap"
  | "tap_first_crumb"
  | "three_finger_swipe_left_right"
  | "two_finger_horizontal_drag_in_viewer"
  | "long_press_500ms"
  | "pen_barrel_button"
  | "pinch";

export type SharedActionBinding = {
  readonly id: SharedActionId;
  readonly ordinal: number;
  readonly keys: readonly string[];
  readonly label: string;
  readonly meaning: string;
  readonly scope: ActionScope;
  readonly ignoresPaneFocus: boolean;
  readonly toolbarSlot: ToolbarSlotId | "crumb-bar" | null;
  readonly nonKeyboardPath: TouchOrPenPath;
};

/**
 * The 17 shared actions bound identically across all 5 modality presets.
 * Domain presets may never rebind these keys or collide with them.
 */
export const SHARED_ACTIONS: readonly SharedActionBinding[] = [
  {
    id: "zoom_in",
    ordinal: 1,
    keys: ["Enter", "dblclick"],
    label: "Enter / double-click",
    meaning: "zoom one rung in (double-click on an element jumps straight to Z3)",
    scope: "focused pane",
    ignoresPaneFocus: false,
    toolbarSlot: null,
    nonKeyboardPath: { kind: "gesture", gesture: "double_tap" },
  },
  {
    id: "climb",
    ordinal: 2,
    keys: ["Escape", "Backspace"],
    label: "Esc / Backspace",
    meaning: "climb one rung (reverse portal morph)",
    scope: "focused pane",
    ignoresPaneFocus: false,
    toolbarSlot: "crumb-bar",
    nonKeyboardPath: { kind: "gesture", gesture: "two_finger_tap" },
  },
  {
    id: "return_home",
    ordinal: 3,
    keys: ["Home"],
    label: "Home",
    meaning: "return to canvas: restore the Z0 camera saved at dive entry",
    scope: "trail",
    ignoresPaneFocus: true,
    toolbarSlot: "crumb-bar",
    nonKeyboardPath: { kind: "gesture", gesture: "tap_first_crumb" },
  },
  {
    id: "trail_back_forward",
    ordinal: 4,
    keys: ["Alt+ArrowLeft", "Alt+ArrowRight"],
    label: "Alt+Left / Alt+Right",
    meaning: "trail back / forward (re-dive the popped trail, cap 8)",
    scope: "trail",
    ignoresPaneFocus: true,
    toolbarSlot: "crumb-bar",
    nonKeyboardPath: { kind: "gesture", gesture: "three_finger_swipe_left_right" },
  },
  {
    id: "unit_prev_next",
    ordinal: 5,
    keys: ["ArrowLeft", "ArrowRight"],
    label: "Left / Right",
    meaning: "previous / next unit (line-symbol | frame | sibling node | stroke | sentence)",
    scope: "focused pane",
    ignoresPaneFocus: false,
    toolbarSlot: "S2",
    nonKeyboardPath: {
      kind: "gesture",
      gesture: "two_finger_horizontal_drag_in_viewer",
      detail: "1 unit per 24 px",
    },
  },
  {
    id: "structure_parent_child",
    ordinal: 6,
    keys: ["ArrowUp", "ArrowDown"],
    label: "Up / Down",
    meaning: "structural parent / child (AST parent, shot boundary, scene-graph parent, layer stack, scene boundary)",
    scope: "focused pane",
    ignoresPaneFocus: false,
    toolbarSlot: "S2",
    nonKeyboardPath: { kind: "toolbar-slot", slot: "S2" },
  },
  {
    id: "transport_fwd_back",
    ordinal: 7,
    keys: ["Space", "Shift+Space"],
    label: "Space / Shift+Space",
    meaning: "play or step the domain movement mode forward / backward",
    scope: "focused pane",
    ignoresPaneFocus: false,
    toolbarSlot: "S3",
    nonKeyboardPath: { kind: "toolbar-slot", slot: "S3" },
  },
  {
    id: "cycle_bindings",
    ordinal: 8,
    keys: ["[", "]"],
    label: "[ / ]",
    meaning: "cycle the element's bindings: primary -> evidence -> context, shown as 'n/N'",
    scope: "focused element",
    ignoresPaneFocus: false,
    toolbarSlot: null,
    nonKeyboardPath: {
      kind: "crumb-bar-overflow",
      menuLabel: "Cycle bindings ([ / ])",
      minTargetPx: 32,
      coarseTargetPx: 44,
    },
  },
  {
    id: "dual_compare",
    ordinal: 9,
    keys: ["d"],
    label: "D",
    meaning: "dual-region compare (edges; on nodes compares authored cut vs current)",
    scope: "focused element",
    ignoresPaneFocus: false,
    toolbarSlot: "S6",
    nonKeyboardPath: { kind: "toolbar-slot", slot: "S6" },
  },
  {
    id: "pin_view",
    ordinal: 10,
    keys: ["p"],
    label: "P",
    meaning: "pin the current view into a split (max 2 pins)",
    scope: "focused pane",
    ignoresPaneFocus: false,
    toolbarSlot: "S6",
    nonKeyboardPath: { kind: "toolbar-slot", slot: "S6" },
  },
  {
    id: "toggle_snapshot",
    ordinal: 11,
    keys: ["s"],
    label: "S",
    meaning: "toggle pinned authored snapshot vs current cut",
    scope: "focused pane",
    ignoresPaneFocus: false,
    toolbarSlot: "S6",
    nonKeyboardPath: { kind: "toolbar-slot", slot: "S6" },
  },
  {
    id: "reverse_highlight",
    ordinal: 12,
    keys: ["r", "Alt+click"],
    label: "R",
    meaning: "reverse highlight: light every figure element and graph relation bound at the clicked region",
    scope: "region under pointer",
    ignoresPaneFocus: false,
    toolbarSlot: null,
    nonKeyboardPath: { kind: "gesture", gesture: "long_press_500ms" },
  },
  {
    id: "evidence_drawer",
    ordinal: 13,
    keys: ["."],
    label: ".",
    meaning: "evidence drawer (agent-depth: fingerprint, cascade path, confidence, reason)",
    scope: "focused element",
    ignoresPaneFocus: false,
    toolbarSlot: "S7",
    nonKeyboardPath: { kind: "gesture", gesture: "pen_barrel_button" },
  },
  {
    id: "ask_region",
    ordinal: 14,
    keys: ["/"],
    label: "/",
    meaning: "ask about this region in the intent bar, region context prefilled",
    scope: "focused region",
    ignoresPaneFocus: false,
    toolbarSlot: null,
    nonKeyboardPath: {
      kind: "crumb-bar-overflow",
      menuLabel: "Ask about region (/)",
      minTargetPx: 32,
      coarseTargetPx: 44,
    },
  },
  {
    id: "copy_deep_link",
    ordinal: 15,
    keys: ["c"],
    label: "C",
    meaning: "copy deep link (artifact URI + ZoomTrail)",
    scope: "trail",
    ignoresPaneFocus: true,
    toolbarSlot: null,
    nonKeyboardPath: {
      kind: "crumb-bar-overflow",
      menuLabel: "Copy deep link (C)",
      minTargetPx: 32,
      coarseTargetPx: 44,
    },
  },
  {
    id: "guide",
    ordinal: 16,
    keys: ["?"],
    label: "?",
    meaning: "guide on demand",
    scope: "global",
    ignoresPaneFocus: true,
    toolbarSlot: null,
    nonKeyboardPath: {
      kind: "crumb-bar-overflow",
      menuLabel: "Guide (?)",
      minTargetPx: 32,
      coarseTargetPx: 44,
    },
  },
  {
    id: "pick_lens",
    ordinal: 17,
    keys: ["1", "2", "3", "4", "5"],
    label: "1-5",
    meaning: "pick lens slot entries in toolbar S1",
    scope: "focused pane",
    ignoresPaneFocus: false,
    toolbarSlot: "S1",
    nonKeyboardPath: { kind: "toolbar-slot", slot: "S1" },
  },
] as const;

/** The 4 shared actions exposed in the crumb-bar overflow menu for touch/pen reachability. */
export const CRUMB_BAR_OVERFLOW_ACTIONS: readonly SharedActionBinding[] = SHARED_ACTIONS.filter(
  (action) => action.nonKeyboardPath.kind === "crumb-bar-overflow",
);

/** Direct touch and pen gesture bindings (rev2 C2). */
export const TOUCH_PEN_MAP: Readonly<Record<TouchPenGestureId, SharedActionId | "continuous_zoom_z3_hysteresis">> = {
  double_tap: "zoom_in",
  two_finger_tap: "climb",
  tap_first_crumb: "return_home",
  three_finger_swipe_left_right: "trail_back_forward",
  two_finger_horizontal_drag_in_viewer: "unit_prev_next",
  long_press_500ms: "reverse_highlight",
  pen_barrel_button: "evidence_drawer",
  pinch: "continuous_zoom_z3_hysteresis",
};

/** Pixel stride for two-finger horizontal unit stepping in viewers. */
export const TOUCH_UNIT_STEP_PX = 24;

/** Disjoint pool of domain-local keys; none may ever collide with any shared key. */
export const DOMAIN_KEY_POOL: readonly string[] = [
  "j",
  "k",
  "l",
  "e",
  "w",
  "x",
  "v",
  "g",
  "t",
  "f",
  "o",
] as const;

// ------------------------------------------------------------------ pointer / hit-target sizing (G6)

export type PointerPrecision = "fine" | "coarse";

export type LayoutSizingTokens = {
  readonly hitTargetMinPx: number;
  readonly controlFramePx: number;
  readonly toolbarHeightPx: number;
  readonly crumbBarHeightPx: number;
  readonly unfocusedChipHeightPx: number;
  readonly slotGapPx: number;
  readonly toolbarPaddingPx: number;
};

export const POINTER_LAYOUT_METRICS: Readonly<Record<PointerPrecision, LayoutSizingTokens>> = {
  fine: {
    hitTargetMinPx: 24,
    controlFramePx: 32,
    toolbarHeightPx: 40,
    crumbBarHeightPx: 32,
    unfocusedChipHeightPx: 24,
    slotGapPx: 6,
    toolbarPaddingPx: 8,
  },
  coarse: {
    hitTargetMinPx: 24,
    controlFramePx: 44,
    toolbarHeightPx: 52,
    crumbBarHeightPx: 40,
    unfocusedChipHeightPx: 24,
    slotGapPx: 6,
    toolbarPaddingPx: 8,
  },
};

// ------------------------------------------------------------------ 7-slot toolbar presets (G5, G16)

export type DomainKeyBinding = {
  readonly key: string;
  readonly action: string;
  readonly label: string;
  readonly slot: ToolbarSlotId;
};

export type ToolbarLensEntry = {
  readonly key: "1" | "2" | "3" | "4" | "5";
  readonly label: string;
  readonly toolId: string;
};

export type ToolbarSlotDefinition = {
  readonly slot: ToolbarSlotId;
  readonly role: "lens" | "unit-stepper" | "transport" | "facets" | "overlay" | "compare" | "evidence";
  readonly visibleRungs: readonly Rung[];
  readonly controls: readonly string[];
  readonly maxActive?: number;
};

export type ToolbarPreset = {
  readonly presetId: `toolbar.${Modality}`;
  readonly modality: Modality;
  readonly slotOrder: readonly ToolbarSlotId[];
  readonly lenses: readonly ToolbarLensEntry[];
  readonly unitLabel: string;
  readonly structureLabel: string;
  readonly transportLabel: string;
  readonly facets: readonly string[];
  readonly statusOverlayLabel: string;
  readonly domainOverlays: readonly string[];
  readonly maxActiveDomainOverlays: 1;
  readonly compareControls: readonly string[];
  readonly evidenceFields: readonly string[];
  readonly domainKeys: readonly DomainKeyBinding[];
  readonly slots: readonly ToolbarSlotDefinition[];
};

const ALL_RUNGS: readonly Rung[] = ["Z0", "Z1", "Z2", "Z3", "Z4"];
const DETAIL_RUNGS: readonly Rung[] = ["Z2", "Z3", "Z4"];

function buildSlots(preset: Omit<ToolbarPreset, "slots" | "slotOrder">): readonly ToolbarSlotDefinition[] {
  return [
    { slot: "S1", role: "lens", visibleRungs: ALL_RUNGS, controls: preset.lenses.map((l) => `${l.key} ${l.label}`) },
    { slot: "S2", role: "unit-stepper", visibleRungs: DETAIL_RUNGS, controls: [preset.unitLabel, preset.structureLabel] },
    { slot: "S3", role: "transport", visibleRungs: DETAIL_RUNGS, controls: [preset.transportLabel] },
    { slot: "S4", role: "facets", visibleRungs: DETAIL_RUNGS, controls: preset.facets, maxActive: 3 },
    {
      slot: "S5",
      role: "overlay",
      visibleRungs: DETAIL_RUNGS,
      controls: [preset.statusOverlayLabel, ...preset.domainOverlays],
      maxActive: preset.maxActiveDomainOverlays,
    },
    { slot: "S6", role: "compare", visibleRungs: DETAIL_RUNGS, controls: preset.compareControls },
    { slot: "S7", role: "evidence", visibleRungs: DETAIL_RUNGS, controls: preset.evidenceFields },
  ];
}

function makePreset(spec: Omit<ToolbarPreset, "slots" | "slotOrder">): ToolbarPreset {
  return {
    ...spec,
    slotOrder: TOOLBAR_SLOT_ORDER,
    slots: buildSlots(spec),
  };
}

export const TOOLBAR_PRESETS: Readonly<Record<Modality, ToolbarPreset>> = {
  code: makePreset({
    presetId: "toolbar.code",
    modality: "code",
    lenses: [
      { key: "1", label: "Architecture", toolId: "code.boundary-atlas" },
      { key: "2", label: "Capability", toolId: "code.capability-bridge" },
      { key: "3", label: "Algorithm", toolId: "code.algorithm-walkthrough" },
      { key: "4", label: "Blast radius", toolId: "code.blast-radius" },
      { key: "5", label: "Smells", toolId: "code.smell-lens" },
    ],
    unitLabel: "previous / next sibling AST node",
    structureLabel: "AST parent / child",
    transportLabel: "trace frame / hop step-through",
    facets: ["Callers", "Callees", "Tests"],
    statusOverlayLabel: "status gutter + line delta",
    domainOverlays: ["smell pins"],
    maxActiveDomainOverlays: 1,
    compareControls: ["D", "P", "S"],
    evidenceFields: ["region_hash", "symbol shingle Jaccard", "cascade path", "confidence"],
    domainKeys: [
      { key: "f", action: "flip_callers_callees", label: "Flip Callers / Callees", slot: "S4" },
      { key: "t", action: "toggle_tests", label: "Toggle Tests", slot: "S4" },
    ],
  }),
  scene: makePreset({
    presetId: "toolbar.scene",
    modality: "scene",
    lenses: [
      { key: "1", label: "Pacing", toolId: "scene.pacing" },
      { key: "2", label: "Blocking", toolId: "scene.blocking" },
      { key: "3", label: "Continuity", toolId: "scene.storyboard-continuity" },
      { key: "4", label: "Light/Audio", toolId: "scene.light-audio" },
    ],
    unitLabel: "previous / next frame",
    structureLabel: "previous / next shot boundary",
    transportLabel: "play / pause shot loop [t0, t1]",
    facets: ["Picture", "Audio", "Lighting"],
    statusOverlayLabel: "ROI polygon + frame drift",
    domainOverlays: ["safe-area guides"],
    maxActiveDomainOverlays: 1,
    compareControls: ["D", "P", "S"],
    evidenceFields: ["EDL source clip + source TC", "pHash Hamming", "discriminability"],
    domainKeys: [
      { key: "j", action: "shuttle_reverse", label: "Shuttle Reverse", slot: "S3" },
      { key: "k", action: "shuttle_pause", label: "Shuttle Pause", slot: "S3" },
      { key: "l", action: "shuttle_forward", label: "Shuttle Forward (1x/2x/4x)", slot: "S3" },
      { key: "o", action: "toggle_onion_skin", label: "Onion Skin 50%", slot: "S6" },
    ],
  }),
  model3d: makePreset({
    presetId: "toolbar.model3d",
    modality: "model3d",
    lenses: [
      { key: "1", label: "Assembly", toolId: "model3d.assembly" },
      { key: "2", label: "Topology", toolId: "model3d.topology" },
      { key: "3", label: "Rig", toolId: "model3d.rig" },
      { key: "4", label: "Material", toolId: "model3d.material" },
      { key: "5", label: "LOD", toolId: "model3d.lod" },
    ],
    unitLabel: "previous / next sibling node or facet",
    structureLabel: "scene-graph parent / child",
    transportLabel: "turntable orbit / pose scrub",
    facets: ["Isolate", "X-ray", "Wireframe"],
    statusOverlayLabel: "drift + instance badge",
    domainOverlays: ["material slot ids"],
    maxActiveDomainOverlays: 1,
    compareControls: ["D", "P", "S"],
    evidenceFields: ["geometry hash", "topology [v, f]", "world_center", "instances_at_cut", "cascade path"],
    domainKeys: [
      { key: "e", action: "explode_assembly", label: "Explode Slider", slot: "S3" },
      { key: "x", action: "toggle_xray", label: "X-ray (15% others)", slot: "S4" },
      { key: "w", action: "toggle_wireframe", label: "Wireframe", slot: "S4" },
    ],
  }),
  image: makePreset({
    presetId: "toolbar.image",
    modality: "image",
    lenses: [
      { key: "1", label: "Composition", toolId: "image.composition" },
      { key: "2", label: "Lighting/Value", toolId: "image.lighting-value" },
      { key: "3", label: "Palette", toolId: "image.palette" },
      { key: "4", label: "Layers", toolId: "image.composition-layers" },
      { key: "5", label: "Brush history", toolId: "image.brush-history" },
    ],
    unitLabel: "previous / next stroke in pass order",
    structureLabel: "layer stack up / down",
    transportLabel: "replay strokes inside ROI",
    facets: ["Solo layer", "Value view", "Mask outline"],
    statusOverlayLabel: "drift: ROI IoU + % area kept",
    domainOverlays: ["focal salience heat", "thirds grid"],
    maxActiveDomainOverlays: 1,
    compareControls: ["D", "P", "S", "wipe"],
    evidenceFields: ["layer uid + lineage ops", "masked pixel multiset hash", "template_unique"],
    domainKeys: [
      { key: "v", action: "toggle_value_view", label: "Value View (3/5/9-band)", slot: "S4" },
      { key: "g", action: "toggle_thirds_grid", label: "Thirds Grid", slot: "S5" },
    ],
  }),
  novel: makePreset({
    presetId: "toolbar.novel",
    modality: "novel",
    lenses: [
      { key: "1", label: "Characters", toolId: "novel.characters" },
      { key: "2", label: "Plot", toolId: "novel.plot" },
      { key: "3", label: "Theme", toolId: "novel.theme" },
      { key: "4", label: "Foreshadowing", toolId: "novel.foreshadowing" },
      { key: "5", label: "Continuity", toolId: "novel.continuity" },
    ],
    unitLabel: "previous / next sentence",
    structureLabel: "previous / next scene boundary",
    transportLabel: "reading-position scrub",
    facets: ["Characters", "Motifs", "Setups/Payoffs"],
    statusOverlayLabel: "drift: token ratio",
    domainOverlays: ["entity tags inline", "POV marker"],
    maxActiveDomainOverlays: 1,
    compareControls: ["D", "P", "S"],
    evidenceFields: ["scene_id", "quote + prefix/suffix", "sentence_work_occurrences"],
    domainKeys: [
      { key: "t", action: "follow_thread", label: "Follow Thread", slot: "S3" },
    ],
  }),
};

export function getToolbarPreset(modalityOrAlias: string): ToolbarPreset {
  return TOOLBAR_PRESETS[normalizeModality(modalityOrAlias)];
}

export type PresetKeymapExport = {
  readonly modality: Modality;
  readonly presetId: `toolbar.${Modality}`;
  readonly shared: Readonly<Record<SharedActionId, readonly string[]>>;
  readonly domain: Readonly<Record<string, string>>;
};

/** Export the complete keymap (17 shared + domain keys) for a modality preset. */
export function exportPresetKeymap(modalityOrAlias: string): PresetKeymapExport {
  const modality = normalizeModality(modalityOrAlias);
  const preset = TOOLBAR_PRESETS[modality];
  const shared = {} as Record<SharedActionId, readonly string[]>;
  for (const binding of SHARED_ACTIONS) {
    shared[binding.id] = [...binding.keys];
  }
  const domain: Record<string, string> = {};
  for (const item of preset.domainKeys) {
    domain[item.key.toLowerCase()] = item.action;
  }
  return {
    modality,
    presetId: preset.presetId,
    shared,
    domain,
  };
}

/** Export all 5 preset keymaps for G4 parity verification. */
export function exportAllPresetKeymaps(): Record<Modality, PresetKeymapExport> {
  const out = {} as Record<Modality, PresetKeymapExport>;
  for (const modality of CANONICAL_MODALITIES) {
    out[modality] = exportPresetKeymap(modality);
  }
  return out;
}

// ------------------------------------------------------------------ key & gesture resolution

export type KeyInput = {
  readonly key: string;
  readonly altKey?: boolean;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
};

export type ResolvedAction =
  | {
      readonly kind: "shared";
      readonly action: SharedActionId;
      readonly binding: SharedActionBinding;
      readonly targetPane: PaneSide | "trail" | "global";
      readonly lensIndex?: number;
      readonly direction?: -1 | 1;
    }
  | {
      readonly kind: "domain";
      readonly action: string;
      readonly key: string;
      readonly modality: Modality;
      readonly targetPane: PaneSide;
    };

function normalizeKeyDescriptor(input: KeyInput): string {
  const key = input.key === " " ? "Space" : input.key;
  if (input.altKey && (key === "ArrowLeft" || key === "ArrowRight")) {
    return `Alt+${key}`;
  }
  if (input.shiftKey && key === "Space") {
    return "Shift+Space";
  }
  if (key.length === 1 && /^[a-zA-Z]$/.test(key)) {
    return key.toLowerCase();
  }
  return key;
}

/**
 * Resolve a keyboard input against the 17 shared actions first, then the focused
 * pane's disjoint domain keys. Trail/global actions ignore pane focus.
 */
export function resolveKeyEvent(
  input: KeyInput,
  focusedModality: Modality,
  focusedPane: PaneSide = "left",
): ResolvedAction | null {
  if (input.ctrlKey || input.metaKey) return null;
  const descriptor = normalizeKeyDescriptor(input);

  for (const binding of SHARED_ACTIONS) {
    if (binding.keys.includes(descriptor)) {
      const targetPane =
        binding.scope === "trail"
          ? "trail"
          : binding.scope === "global"
            ? "global"
            : focusedPane;
      const lensIndex = binding.id === "pick_lens" ? Number(descriptor) : undefined;
      let direction: -1 | 1 | undefined;
      if (descriptor === "ArrowLeft" || descriptor === "Alt+ArrowLeft" || descriptor === "ArrowUp" || descriptor === "[" || descriptor === "Shift+Space") {
        direction = -1;
      } else if (descriptor === "ArrowRight" || descriptor === "Alt+ArrowRight" || descriptor === "ArrowDown" || descriptor === "]" || descriptor === "Space") {
        direction = 1;
      }
      return { kind: "shared", action: binding.id, binding, targetPane, lensIndex, direction };
    }
  }

  const preset = TOOLBAR_PRESETS[focusedModality];
  const domainMatch = preset.domainKeys.find((item) => item.key.toLowerCase() === descriptor);
  if (domainMatch) {
    return {
      kind: "domain",
      action: domainMatch.action,
      key: domainMatch.key,
      modality: focusedModality,
      targetPane: focusedPane,
    };
  }
  return null;
}

/** Compute discrete unit step count from a two-finger horizontal drag delta in CSS px. */
export function touchDragUnitDelta(deltaX: number): number {
  if (!Number.isFinite(deltaX)) return 0;
  return deltaX >= 0
    ? Math.floor(deltaX / TOUCH_UNIT_STEP_PX)
    : Math.ceil(deltaX / TOUCH_UNIT_STEP_PX);
}

// ------------------------------------------------------------------ focused-pane 7-slot toolbar (G16)

export type PaneSide = "left" | "right";

export type ViewerPaneState = {
  readonly side: PaneSide;
  readonly modality: Modality;
  readonly status: AnchorStatus;
  readonly driftPct?: number;
  readonly unitLabel?: string;
};

export type ToolbarSlotFrame = {
  readonly slot: ToolbarSlotId;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly content: ToolbarSlotDefinition;
};

export type ToolbarLayoutSnapshot = {
  readonly focusedSide: PaneSide;
  readonly presetId: `toolbar.${Modality}`;
  readonly modality: Modality;
  readonly pointer: PointerPrecision;
  readonly heightPx: number;
  readonly controlFramePx: number;
  readonly crossfadeMs: number;
  readonly slots: readonly ToolbarSlotFrame[];
  readonly unfocusedChip: {
    readonly side: PaneSide;
    readonly modality: Modality;
    readonly status: AnchorStatus;
    readonly statusWord: string;
    readonly heightPx: number;
  } | null;
  readonly ariaAnnouncement: string;
};

/**
 * Fixed width allocation per slot S1..S7 (independent of modality preset) so
 * swapping focus in any split keeps identical slot-frame pixel coordinates (G16: diff == 0).
 */
const FIXED_SLOT_WIDTHS_PX: Readonly<Record<PointerPrecision, Readonly<Record<ToolbarSlotId, number>>>> = {
  fine: { S1: 112, S2: 120, S3: 84, S4: 116, S5: 92, S6: 108, S7: 64 },
  coarse: { S1: 140, S2: 148, S3: 104, S4: 140, S5: 112, S6: 132, S7: 80 },
};

/** Compute deterministic slot frame rects for S1..S7; positions depend only on pointer precision, never modality. */
export function computeToolbarSlotFrames(
  modalityOrAlias: string,
  pointer: PointerPrecision = "fine",
): readonly ToolbarSlotFrame[] {
  const preset = getToolbarPreset(modalityOrAlias);
  const metrics = POINTER_LAYOUT_METRICS[pointer];
  const widths = FIXED_SLOT_WIDTHS_PX[pointer];
  const y = Math.floor((metrics.toolbarHeightPx - metrics.controlFramePx) / 2);

  let cursorX = metrics.toolbarPaddingPx;
  return preset.slots.map((slotDef) => {
    const width = widths[slotDef.slot];
    const frame: ToolbarSlotFrame = {
      slot: slotDef.slot,
      x: cursorX,
      y,
      width,
      height: metrics.controlFramePx,
      content: slotDef,
    };
    cursorX += width + metrics.slotGapPx;
    return frame;
  });
}

/** Format the accessible region label for a dual-compare pane (rev2 C3). */
export function formatPaneRegionLabel(pane: ViewerPaneState): string {
  const word = STATUS_GLYPHS[pane.status].word;
  const suffix =
    pane.status === "fuzzy" && typeof pane.driftPct === "number"
      ? `${word} ${Math.round(pane.driftPct)}%`
      : word;
  return `${pane.side}: ${pane.modality}, ${suffix}`;
}

/**
 * Controller binding the single 7-slot toolbar to the focused pane in single or
 * dual/cross-modal splits. At Z0-Z2 `figurePreset` supplies S1 lenses; at Z3-Z4
 * the focused pane's modality chooses the active toolbar preset.
 */
export function createToolbarFocusController(options: {
  readonly panes: readonly [ViewerPaneState] | readonly [ViewerPaneState, ViewerPaneState];
  readonly initialFocused?: PaneSide;
  readonly pointer?: PointerPrecision;
  readonly rung?: Rung;
  readonly figurePresetModality?: Modality;
  readonly reducedMotion?: boolean;
}) {
  let panes = [...options.panes];
  let focusedSide: PaneSide = options.initialFocused ?? panes[0].side;
  let pointer: PointerPrecision = options.pointer ?? "fine";
  let rung: Rung = options.rung ?? "Z3";
  const figureModality = options.figurePresetModality ?? panes[0].modality;
  const reducedMotion = options.reducedMotion ?? false;

  function focusedPane(): ViewerPaneState {
    return panes.find((p) => p.side === focusedSide) ?? panes[0];
  }

  function unfocusedPane(): ViewerPaneState | null {
    return panes.find((p) => p.side !== focusedSide) ?? null;
  }

  function activeModality(): Modality {
    if (rung === "Z0" || rung === "Z1" || rung === "Z2") {
      return figureModality;
    }
    return focusedPane().modality;
  }

  function snapshot(): ToolbarLayoutSnapshot {
    const focused = focusedPane();
    const unfocused = unfocusedPane();
    const modality = activeModality();
    const preset = TOOLBAR_PRESETS[modality];
    const metrics = POINTER_LAYOUT_METRICS[pointer];
    return {
      focusedSide: focused.side,
      presetId: preset.presetId,
      modality,
      pointer,
      heightPx: metrics.toolbarHeightPx,
      controlFramePx: metrics.controlFramePx,
      crossfadeMs: reducedMotion ? 200 : 120,
      slots: computeToolbarSlotFrames(modality, pointer),
      unfocusedChip: unfocused
        ? {
            side: unfocused.side,
            modality: unfocused.modality,
            status: unfocused.status,
            statusWord: STATUS_GLYPHS[unfocused.status].word,
            heightPx: metrics.unfocusedChipHeightPx,
          }
        : null,
      ariaAnnouncement: `${focused.modality}, ${STATUS_GLYPHS[focused.status].word}`,
    };
  }

  function swapFocus(direction: 1 | -1 = 1): ToolbarLayoutSnapshot {
    if (panes.length < 2) return snapshot();
    const currentIndex = panes.findIndex((p) => p.side === focusedSide);
    const nextIndex = (currentIndex + direction + panes.length) % panes.length;
    focusedSide = panes[nextIndex].side;
    return snapshot();
  }

  function handleKey(input: KeyInput): { swapped: boolean; action: ResolvedAction | null; layout: ToolbarLayoutSnapshot } {
    if (input.key === "Tab" && !input.ctrlKey && !input.metaKey && !input.altKey) {
      const layout = swapFocus(input.shiftKey ? -1 : 1);
      return { swapped: true, action: null, layout };
    }
    const action = resolveKeyEvent(input, activeModality(), focusedSide);
    return { swapped: false, action, layout: snapshot() };
  }

  function setRung(nextRung: Rung): ToolbarLayoutSnapshot {
    rung = nextRung;
    return snapshot();
  }

  function setPointer(nextPointer: PointerPrecision): ToolbarLayoutSnapshot {
    pointer = nextPointer;
    return snapshot();
  }

  function setPanes(nextPanes: readonly [ViewerPaneState] | readonly [ViewerPaneState, ViewerPaneState]): ToolbarLayoutSnapshot {
    panes = [...nextPanes];
    if (!panes.some((p) => p.side === focusedSide)) {
      focusedSide = panes[0].side;
    }
    return snapshot();
  }

  return {
    snapshot,
    swapFocus,
    handleKey,
    setRung,
    setPointer,
    setPanes,
    focusedPane,
    unfocusedPane,
  };
}
