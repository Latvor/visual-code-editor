import {
  DOMAIN_KEY_POOL,
  getToolbarPreset,
  SHARED_ACTIONS,
  TOOLBAR_PRESETS,
  type ToolbarPreset,
} from "./keymap";
import { normalizeModality, type AnchorStatus } from "./rungs";

/**
 * Scene (`toolbar.scene`) and 3D Model (`toolbar.model3d`) interactive contracts:
 * - Strict preset-id validation (rejecting unknown ids like `toolbar.film` / `toolbar.mesh`)
 * - Scene: S1 lenses (1-4; 5 silent no-op), S2 exact SMPTE 25 fps & 29.97 DF stepper,
 *   S3 Space loop & J/K/L shuttle (1x -> 2x -> 4x cap), S4 min-1-on facet guard, S5 single
 *   domain overlay (safe-area guides) + display-space ROI reframe IoU, S6 continuity dual
 *   compare + onion key O (50%), S7 pHash <= 4 / discriminability >= 12, EDL identity
 *   relocation (`moved +/-N frames`), and stale flattened-export banner (`Re-link to edit` first).
 * - Model3d: S1 Rig/Material diagnostics, S2 LOD label arithmetic, S3 turntable 20 deg/s
 *   (reduced motion: no autostart, Space steps 15 deg) + E explode, S4 X-ray 0.15 opacity + W,
 *   S5 single domain overlay (`material slot ids`) + `xN instanced` status badge, S6 non-red
 *   single-hue weight heatmap & LOD-pair matched height (<= 2 px), S7 5-fact evidence drawer,
 *   limiting-FOV 3D framing (`min(fov_v, fov_h)`, slerp/lerp 480 ms), and LOD >= 2 memory guard.
 */

export const SCENE_ONION_OPACITY = 0.5;
export const SCENE_PHASH_MAX_HAMMING = 4;
export const SCENE_MIN_DISCRIMINABILITY_BITS = 12;
export const MODEL3D_XRAY_OTHERS_OPACITY = 0.15;
export const MODEL3D_TURNTABLE_DEG_PER_SEC = 20;
export const MODEL3D_REDUCED_MOTION_STEP_DEG = 15;
export const MODEL3D_CAMERA_MARGIN = 1.1;
export const MODEL3D_MORPH_MS = 480;
export const MODEL3D_REDUCED_MOTION_MORPH_MS = 200;
export const MODEL3D_LOD_HEIGHT_TOLERANCE_PX = 2;
export const MODEL3D_PINNED_MIN_LOD = 2;
export const MODEL3D_PINNED_MAX_GPU_RATIO = 1.3;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

const VALID_PRESET_IDS: Readonly<Record<string, ToolbarPreset>> = {
  "toolbar.code": TOOLBAR_PRESETS.code,
  "toolbar.scene": TOOLBAR_PRESETS.scene,
  "toolbar.model3d": TOOLBAR_PRESETS.model3d,
  "toolbar.image": TOOLBAR_PRESETS.image,
  "toolbar.novel": TOOLBAR_PRESETS.novel,
};

/** Resolve a registered preset ID (`toolbar.<canonical>`) or modality alias; rejects `toolbar.film`, `toolbar.mesh`. */
export function resolveToolbarPresetStrict(presetIdOrAlias: string): ToolbarPreset {
  const key = presetIdOrAlias.trim().toLowerCase();
  if (key.startsWith("toolbar.")) {
    const found = VALID_PRESET_IDS[key];
    if (!found) {
      throw new RangeError(`unregistered toolbar preset id: ${presetIdOrAlias}`);
    }
    return found;
  }
  return getToolbarPreset(normalizeModality(key));
}

// ------------------------------------------------------------------ Scene S1..S7 + Identity + Stale Banner

export type SceneLensState = {
  readonly activeKey: "1" | "2" | "3" | "4";
  readonly lensId: string;
};

/** Select Scene S1 lens 1-4; pressing 5 is a silent no-op (AC-TS02). */
export function selectSceneLens(state: SceneLensState, key: "1" | "2" | "3" | "4" | "5"): SceneLensState {
  if (key === "5") return state;
  const entry = TOOLBAR_PRESETS.scene.lenses.find((l) => l.key === key);
  if (!entry) return state;
  return { activeKey: key, lensId: entry.toolId };
}

export type SmpteRate = {
  readonly fps: number;
  readonly dropFrame: boolean;
};

const pad2 = (n: number): string => String(Math.floor(n)).padStart(2, "0");

/**
 * Format a 0-based decoded frame index as SMPTE `HH:MM:SS:FF` (non-DF) or `HH:MM:SS;FF` (29.97 DF).
 * Drop-frame skips frames `;00` and `;01` at the start of every minute except multiples of 10 (AC-TS03).
 */
export function formatSmpte(frameIndex: number, rate: SmpteRate): string {
  const idx = Math.max(0, Math.floor(frameIndex));
  const nominal = Math.round(rate.fps);
  if (!rate.dropFrame) {
    const ff = idx % nominal;
    const totalSec = Math.floor(idx / nominal);
    const ss = totalSec % 60;
    const totalMin = Math.floor(totalSec / 60);
    const mm = totalMin % 60;
    const hh = Math.floor(totalMin / 60);
    return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}:${pad2(ff)} @ ${rate.fps}`;
  }
  // Exact SMPTE 29.97 drop-frame conversion (drops 2 frames/min except every 10th minute)
  const dropFrames = 2;
  const framesPer10Min = nominal * 60 * 10 - dropFrames * 9; // 17982
  const framesPerMin = nominal * 60 - dropFrames; // 1798
  const d = Math.floor(idx / framesPer10Min);
  const m = idx % framesPer10Min;
  let adjusted = idx + dropFrames * 9 * d;
  if (m >= dropFrames) {
    adjusted += dropFrames * Math.floor((m - dropFrames) / framesPerMin);
  }
  const ff = adjusted % nominal;
  const ss = Math.floor(adjusted / nominal) % 60;
  const mm = Math.floor(adjusted / (nominal * 60)) % 60;
  const hh = Math.floor(adjusted / (nominal * 3600));
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)};${pad2(ff)} @ ${rate.fps} DF`;
}

/** Inverse of `formatSmpte` returning exact 0-based decoded frame index (0 mismatches over 10+ min 29.97 DF). */
export function parseSmpteToFrame(label: string, rate: SmpteRate): number {
  const match = label.match(/(\d{2}):(\d{2}):(\d{2})([:;])(\d{2})/);
  if (!match) throw new RangeError(`invalid SMPTE label: ${label}`);
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = Number(match[3]);
  const sep = match[4];
  const ff = Number(match[5]);
  if (rate.dropFrame && sep !== ";") {
    throw new RangeError(`drop-frame SMPTE must use ';' before FF, got ${label}`);
  }
  if (!rate.dropFrame && sep !== ":") {
    throw new RangeError(`non-drop-frame SMPTE must use ':' before FF, got ${label}`);
  }
  const nominal = Math.round(rate.fps);
  const totalMinutes = hh * 60 + mm;
  const raw = ((hh * 3600 + mm * 60 + ss) * nominal) + ff;
  if (!rate.dropFrame) return raw;
  const dropped = 2 * (totalMinutes - Math.floor(totalMinutes / 10));
  return raw - dropped;
}

export type SceneShotBoundary = {
  readonly shotId: string;
  readonly startFrame: number;
  readonly endFrame: number;
};

/** Step scene frame (Left/Right ±1, Shift ±round(fps), Up/Down shot boundary) (AC-TS03). */
export function stepSceneFrame(
  currentFrame: number,
  key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
  options: { readonly shiftKey?: boolean; readonly rate: SmpteRate; readonly shots: readonly SceneShotBoundary[] },
): number {
  const maxFrame = options.shots.length > 0 ? options.shots[options.shots.length - 1]!.endFrame : currentFrame;
  const step = options.shiftKey ? Math.round(options.rate.fps) : 1;
  if (key === "ArrowLeft") return Math.max(0, currentFrame - step);
  if (key === "ArrowRight") return Math.min(maxFrame, currentFrame + step);
  if (key === "ArrowDown") {
    const next = options.shots.find((s) => s.startFrame > currentFrame);
    return next ? next.startFrame : currentFrame;
  }
  const prevShots = options.shots.filter((s) => s.startFrame < currentFrame);
  return prevShots.length > 0 ? prevShots[prevShots.length - 1]!.startFrame : 0;
}

export type SceneShuttleState = {
  readonly playing: boolean;
  readonly direction: -1 | 0 | 1;
  readonly rate: 0 | 1 | 2 | 4;
  readonly loop: readonly [number, number];
};

/** Scene S3 J/K/L shuttle + Space loop reducer: repeated L doubles 1x -> 2x -> 4x capped at 4x (AC-TS04). */
export function reduceSceneShuttle(
  state: SceneShuttleState,
  key: "Space" | "j" | "k" | "l",
): SceneShuttleState {
  if (key === "Space") {
    return state.playing
      ? { ...state, playing: false, direction: 0, rate: 0 }
      : { ...state, playing: true, direction: 1, rate: 1 };
  }
  if (key === "k") {
    return { ...state, playing: false, direction: 0, rate: 0 };
  }
  if (key === "l") {
    const nextRate: 1 | 2 | 4 = state.direction === 1 ? (state.rate === 1 ? 2 : 4) : 1;
    return { ...state, playing: true, direction: 1, rate: nextRate };
  }
  const nextRev: 1 | 2 | 4 = state.direction === -1 ? (state.rate === 1 ? 2 : 4) : 1;
  return { ...state, playing: true, direction: -1, rate: nextRev };
}

export type SceneFacet = "Picture" | "Audio" | "Lighting";

export type SceneFacetToggleResult = {
  readonly active: readonly SceneFacet[];
  readonly refused: boolean;
  readonly reason: string | null;
};

/** Scene S4 facet toggles (max 3, min 1 on: refuses turning off last active facet) (AC-TS05). */
export function toggleSceneFacet(active: readonly SceneFacet[], target: SceneFacet): SceneFacetToggleResult {
  const has = active.includes(target);
  if (!has) {
    return { active: [...active, target], refused: false, reason: null };
  }
  if (active.length <= 1) {
    return {
      active: [...active],
      refused: true,
      reason: `Cannot disable ${target}: at least one scene facet must remain active.`,
    };
  }
  return {
    active: active.filter((f) => f !== target),
    refused: false,
    reason: null,
  };
}

export type Rect2D = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

/** Transform a source-space ROI into display space under a crop + uniform scale reframe (AC-TS06). */
export function transformRoiToDisplaySpace(
  roi: Rect2D,
  reframe: { readonly cropX: number; readonly cropY: number; readonly scaleX: number; readonly scaleY: number },
): Rect2D {
  return {
    x: (roi.x - reframe.cropX) * reframe.scaleX,
    y: (roi.y - reframe.cropY) * reframe.scaleY,
    width: roi.width * reframe.scaleX,
    height: roi.height * reframe.scaleY,
  };
}

/** Axis-aligned rectangle Intersection-over-Union (IoU) for AC-TS06 display-space ROI check (>= 0.99). */
export function rectIoU(a: Rect2D, b: Rect2D): number {
  const ix0 = Math.max(a.x, b.x);
  const iy0 = Math.max(a.y, b.y);
  const ix1 = Math.min(a.x + a.width, b.x + b.width);
  const iy1 = Math.min(a.y + a.height, b.y + b.height);
  const iw = Math.max(0, ix1 - ix0);
  const ih = Math.max(0, iy1 - iy0);
  const inter = iw * ih;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

export type SceneContinuityDualPlan = {
  readonly leftFrameIndex: number;
  readonly rightFrameIndex: number;
  readonly leftStatus: AnchorStatus;
  readonly rightStatus: AnchorStatus;
  readonly onionKey: "o";
  readonly onionActive: boolean;
  readonly onionOpacity: number;
};

/** Scene S6 dual compare on a continuity edge: last frame of shot A | first frame of shot B + O onion 50% (AC-TS07). */
export function buildSceneContinuityCompare(input: {
  readonly shotA: SceneShotBoundary;
  readonly shotB: SceneShotBoundary;
  readonly leftStatus: AnchorStatus;
  readonly rightStatus: AnchorStatus;
  readonly onionActive?: boolean;
}): SceneContinuityDualPlan {
  return {
    leftFrameIndex: input.shotA.endFrame,
    rightFrameIndex: input.shotB.startFrame,
    leftStatus: input.leftStatus,
    rightStatus: input.rightStatus,
    onionKey: "o",
    onionActive: Boolean(input.onionActive),
    onionOpacity: SCENE_ONION_OPACITY,
  };
}

/** Scene S7 evidence acceptance: pHash Hamming <= 4 bits and discriminability >= 12 bits (AC-TS08). */
export function evaluateSceneEvidence(input: {
  readonly sourceClip: string;
  readonly sourceTc: string;
  readonly phashHammingBits: number;
  readonly discriminabilityBits: number;
}): {
  readonly accepted: boolean;
  readonly facts: readonly [string, string, string];
  readonly phashAccepted: boolean;
  readonly discriminabilityAccepted: boolean;
} {
  const phashAccepted = input.phashHammingBits <= SCENE_PHASH_MAX_HAMMING;
  const discriminabilityAccepted = input.discriminabilityBits >= SCENE_MIN_DISCRIMINABILITY_BITS;
  return {
    accepted: phashAccepted && discriminabilityAccepted,
    phashAccepted,
    discriminabilityAccepted,
    facts: [
      `EDL ${input.sourceClip} @ ${input.sourceTc}`,
      `pHash Hamming ${input.phashHammingBits} bits (<= ${SCENE_PHASH_MAX_HAMMING})`,
      `discriminability ${input.discriminabilityBits} bits (>= ${SCENE_MIN_DISCRIMINABILITY_BITS})`,
    ],
  };
}

export type SceneEdlCutEntry = {
  readonly sourceClip: string;
  readonly sourceStartFrame: number;
  readonly sourceEndFrame: number;
  readonly timelineStartFrame: number;
};

/**
 * Resolve a scene binding by identity `(sourceClip, sourceFrame)` rather than absolute timeline hint.
 * Trims/reorders return `status: "relocated"` with `"moved +/-N frames"` instead of opening a wrong frame (AC-TS09).
 */
export function resolveSceneEdlIdentity(
  binding: { readonly sourceClip: string; readonly sourceFrame: number; readonly timelineHintFrame: number },
  currentEdl: readonly SceneEdlCutEntry[],
): {
  readonly status: AnchorStatus;
  readonly resolvedTimelineFrame: number | null;
  readonly deltaFrames: number | null;
  readonly detail: string;
} {
  const seg = currentEdl.find(
    (e) =>
      e.sourceClip === binding.sourceClip &&
      binding.sourceFrame >= e.sourceStartFrame &&
      binding.sourceFrame <= e.sourceEndFrame,
  );
  if (!seg) {
    return {
      status: "stale",
      resolvedTimelineFrame: null,
      deltaFrames: null,
      detail: "pinned frame (source clip/TC absent from flattened export)",
    };
  }
  const resolvedTimelineFrame = seg.timelineStartFrame + (binding.sourceFrame - seg.sourceStartFrame);
  const deltaFrames = resolvedTimelineFrame - binding.timelineHintFrame;
  if (deltaFrames === 0) {
    return { status: "exact", resolvedTimelineFrame, deltaFrames: 0, detail: "exact" };
  }
  const sign = deltaFrames > 0 ? "+" : "";
  return {
    status: "relocated",
    resolvedTimelineFrame,
    deltaFrames,
    detail: `moved ${sign}${deltaFrames} frames`,
  };
}

/** Stale flattened-export banner action order: 'Re-link to edit' is ALWAYS first focusable action (AC-TS11). */
export function buildSceneStaleBannerActions(): readonly ["Re-link to edit", "Rebind", "Retire task"] {
  return ["Re-link to edit", "Rebind", "Retire task"] as const;
}

// ------------------------------------------------------------------ Model3d S1..S7 + Limiting-FOV + Memory Guard

export function diagnoseModel3dRig(
  joints: readonly { readonly name: string; readonly drivenVertexCount: number }[],
): readonly string[] {
  return joints.filter((j) => j.drivenVertexCount <= 0).map((j) => j.name);
}

export function diagnoseModel3dMaterial(input: {
  readonly textures: readonly { readonly id: string; readonly present: boolean }[];
  readonly shaderNodes: readonly { readonly id: string; readonly reachableFromOutput: boolean }[];
}): { readonly missingTextures: readonly string[]; readonly deadShaderNodes: readonly string[] } {
  return {
    missingTextures: input.textures.filter((t) => !t.present).map((t) => t.id),
    deadShaderNodes: input.shaderNodes.filter((n) => !n.reachableFromOutput).map((n) => n.id),
  };
}

/** Format 3D S2 LOD label: `{node} > {facet} - {trisK}k tris ({pct}%)` (AC-TM03). */
export function formatModel3dLodLabel(
  node: string,
  facet: string,
  tris: number,
  trisLod0: number,
): string {
  const trisK = (tris / 1000).toFixed(1).replace(/\.0$/, "");
  const pct = Math.round(100 * (tris / trisLod0 - 1));
  const sign = pct > 0 ? "+" : "";
  return `${node} > ${facet} - ${trisK}k tris (${sign}${pct}%)`;
}

export type TurntableState = {
  readonly running: boolean;
  readonly angleDeg: number;
  readonly degPerSec: number;
  readonly reducedMotion: boolean;
};

export function createTurntableState(reducedMotion: boolean): TurntableState {
  return {
    running: false,
    angleDeg: 0,
    degPerSec: MODEL3D_TURNTABLE_DEG_PER_SEC,
    reducedMotion,
  };
}

/** Model3d S3 Space handler: toggles 20 deg/s orbit normally; under reduced motion steps 15 deg with no autostart (AC-TM04). */
export function handleModel3dTurntableSpace(state: TurntableState): TurntableState {
  if (state.reducedMotion) {
    return {
      ...state,
      running: false,
      angleDeg: (state.angleDeg + MODEL3D_REDUCED_MOTION_STEP_DEG) % 360,
    };
  }
  return { ...state, running: !state.running };
}

export function formatModel3dInstanceBadge(instancesAtCut: number): string {
  return `x${Math.max(1, Math.floor(instancesAtCut))} instanced`;
}

export type Vec3 = readonly [number, number, number];

export type Framed3dCamera = {
  readonly eye: Vec3;
  readonly target: Vec3;
  readonly dir: Vec3;
  readonly distance: number;
  readonly fovVDeg: number;
  readonly fovHDeg: number;
  readonly limitingFovDeg: number;
  readonly aspect: number;
};

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 1];
}

export function frameModel3dBookmark(input: {
  readonly center: Vec3;
  readonly radius: number;
  readonly dir: Vec3;
  readonly fovVDeg: number;
  readonly aspect: number;
}): Framed3dCamera {
  const dir = norm3(input.dir);
  const fovVRad = input.fovVDeg * DEG_TO_RAD;
  const fovHRad = 2 * Math.atan(Math.tan(fovVRad / 2) * input.aspect);
  const limRad = Math.min(fovVRad, fovHRad);
  const distance = (input.radius / Math.sin(limRad / 2)) * MODEL3D_CAMERA_MARGIN;
  return {
    eye: [
      input.center[0] + dir[0] * distance,
      input.center[1] + dir[1] * distance,
      input.center[2] + dir[2] * distance,
    ],
    target: [input.center[0], input.center[1], input.center[2]],
    dir,
    distance,
    fovVDeg: input.fovVDeg,
    fovHDeg: fovHRad * RAD_TO_DEG,
    limitingFovDeg: limRad * RAD_TO_DEG,
    aspect: input.aspect,
  };
}

export function frameModel3dBookmarkFovVOnly(input: {
  readonly center: Vec3;
  readonly radius: number;
  readonly dir: Vec3;
  readonly fovVDeg: number;
  readonly aspect: number;
}): Framed3dCamera {
  const dir = norm3(input.dir);
  const fovVRad = input.fovVDeg * DEG_TO_RAD;
  const fovHRad = 2 * Math.atan(Math.tan(fovVRad / 2) * input.aspect);
  const distance = (input.radius / Math.sin(fovVRad / 2)) * MODEL3D_CAMERA_MARGIN;
  return {
    eye: [
      input.center[0] + dir[0] * distance,
      input.center[1] + dir[1] * distance,
      input.center[2] + dir[2] * distance,
    ],
    target: [input.center[0], input.center[1], input.center[2]],
    dir,
    distance,
    fovVDeg: input.fovVDeg,
    fovHDeg: fovHRad * RAD_TO_DEG,
    limitingFovDeg: input.fovVDeg,
    aspect: input.aspect,
  };
}

export function isSphereIn3dFrustum(cam: Framed3dCamera, radius: number): boolean {
  if (!(cam.distance > radius)) return false;
  const halfAng = Math.asin(radius / cam.distance);
  return (
    halfAng <= (cam.fovVDeg * DEG_TO_RAD) / 2 + 1e-12 &&
    halfAng <= (cam.fovHDeg * DEG_TO_RAD) / 2 + 1e-12
  );
}

export function morphModel3dCamera(
  from: Framed3dCamera,
  to: Framed3dCamera,
  rawT: number,
  reducedMotion = false,
): {
  readonly eye: Vec3;
  readonly target: Vec3;
  readonly dir: Vec3;
  readonly distance: number;
  readonly durationMs: number;
  readonly hardCut: false;
} {
  const t = Math.max(0, Math.min(1, rawT));
  const u = norm3(from.dir);
  const v = norm3(to.dir);
  const dot = Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]));
  let dir: Vec3;
  if (dot > 0.9995) {
    dir = norm3([u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t, u[2] + (v[2] - u[2]) * t]);
  } else {
    const theta = Math.acos(dot);
    const s = Math.sin(theta);
    const w0 = Math.sin((1 - t) * theta) / s;
    const w1 = Math.sin(t * theta) / s;
    dir = norm3([u[0] * w0 + v[0] * w1, u[1] * w0 + v[1] * w1, u[2] * w0 + v[2] * w1]);
  }
  const distance = from.distance + (to.distance - from.distance) * t;
  const target: Vec3 = [
    from.target[0] + (to.target[0] - from.target[0]) * t,
    from.target[1] + (to.target[1] - from.target[1]) * t,
    from.target[2] + (to.target[2] - from.target[2]) * t,
  ];
  return {
    eye: [target[0] + dir[0] * distance, target[1] + dir[1] * distance, target[2] + dir[2] * distance],
    target,
    dir,
    distance,
    durationMs: reducedMotion ? MODEL3D_REDUCED_MOTION_MORPH_MS : MODEL3D_MORPH_MS,
    hardCut: false,
  };
}

export function matchModel3dLodProjectedHeight(input: {
  readonly lod0Radius: number;
  readonly lodKRadius: number;
  readonly fovVDeg: number;
  readonly viewportHeightPx: number;
  readonly lod0Distance: number;
}): { readonly lodKDistance: number; readonly heightDiffPx: number; readonly matched: boolean } {
  const lodKDistance = input.lod0Distance * (input.lodKRadius / input.lod0Radius);
  const halfTan = Math.tan((input.fovVDeg * DEG_TO_RAD) / 2);
  const h0 = (input.lod0Radius / (input.lod0Distance * halfTan)) * input.viewportHeightPx;
  const hK = (input.lodKRadius / (lodKDistance * halfTan)) * input.viewportHeightPx;
  const heightDiffPx = Math.abs(h0 - hK);
  return { lodKDistance, heightDiffPx, matched: heightDiffPx <= MODEL3D_LOD_HEIGHT_TOLERANCE_PX };
}

export const MODEL3D_WEIGHT_HEATMAP_STOPS = [
  "#eef6fb",
  "#cfe6f5",
  "#96c9e8",
  "#52a4d6",
  "#1f7bb8",
  "#0f4f80",
] as const;

export function isRedHueHex(hex: string): boolean {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length !== 6) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0 || max === 0 || d / max <= 0.25) return false;
  let hue = max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  if (hue < 0) hue += 360;
  return hue <= 25 || hue >= 335;
}

export function planModel3dPinnedCompareMemory(
  currentLod0Tris: number,
  oldCutLods: readonly { readonly lod: number; readonly triangles: number }[],
): { readonly oldCutLod: number; readonly gpuMemoryRatio: number; readonly withinBudget: boolean } {
  const eligible = oldCutLods
    .filter((entry) => entry.lod >= MODEL3D_PINNED_MIN_LOD && entry.triangles > 0)
    .sort((a, b) => a.lod - b.lod);
  if (eligible.length === 0) {
    throw new RangeError("pinned-snapshot compare requires an old-cut proxy at LOD >= 2");
  }
  const chosen = eligible[0]!;
  const gpuMemoryRatio = (currentLod0Tris + chosen.triangles) / currentLod0Tris;
  return {
    oldCutLod: chosen.lod,
    gpuMemoryRatio,
    withinBudget: gpuMemoryRatio <= MODEL3D_PINNED_MAX_GPU_RATIO,
  };
}

/** Verify G4 keymap discipline for a preset: 0 collisions with 17 shared actions and every domain key in DOMAIN_KEY_POOL. */
export function auditPresetDomainKeys(preset: ToolbarPreset): {
  readonly ok: boolean;
  readonly collisions: readonly string[];
  readonly outOfPool: readonly string[];
} {
  const sharedKeys = new Set(SHARED_ACTIONS.flatMap((a) => a.keys.map((k) => k.toLowerCase())));
  const pool = new Set(DOMAIN_KEY_POOL.map((k) => k.toLowerCase()));
  const collisions: string[] = [];
  const outOfPool: string[] = [];
  for (const binding of preset.domainKeys) {
    const key = binding.key.toLowerCase();
    if (sharedKeys.has(key)) collisions.push(key);
    if (!pool.has(key)) outOfPool.push(key);
  }
  return { ok: collisions.length === 0 && outOfPool.length === 0, collisions, outOfPool };
}
