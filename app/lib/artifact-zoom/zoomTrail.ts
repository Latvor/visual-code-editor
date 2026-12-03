import {
  climbDurationMs,
  crumbJumpDurationMs,
  homeMorphDurationMs,
  homeTotalDurationMs,
  normalizeModality,
  RUNG_WORDS,
  RUNGS,
  STATUS_GLYPHS,
  type AnchorStatus,
  type Modality,
  type Rung,
} from "./rungs";

export const MAX_TRAIL_DEPTH = 8;
export const WIRE_V2_PREFIX = "#zt2=";
export const WIRE_V2_MAX_BYTES = 2048;

export type CanvasCamera = {
  readonly kind: "canvas";
  readonly x: number;
  readonly y: number;
  readonly k: number;
};

export type CodeCamera = {
  readonly kind: "code";
  readonly path: string;
  readonly symbol: string;
  readonly astPath: string;
  readonly topLine: number;
  readonly selection: readonly [number, number];
};

export type SceneCamera = {
  readonly kind: "scene";
  readonly shotId: string;
  readonly tSeconds: number;
  readonly loop: readonly [number, number];
  readonly roiVisible: boolean;
  readonly playing: boolean;
};

export type Model3dCamera = {
  readonly kind: "model3d";
  readonly nodePath: string;
  readonly facet: string;
  readonly lod: number;
  readonly eye: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov: number;
  readonly isolate: boolean;
  readonly explode: number;
};

export type ImageCamera = {
  readonly kind: "image";
  readonly layerUid: string;
  readonly viewportPx: readonly [number, number, number, number];
  readonly zoom: 1 | 2 | 4;
  readonly overlays: readonly string[];
};

export type NovelCamera = {
  readonly kind: "novel";
  readonly sceneId: string;
  readonly paragraphHint: number;
  readonly sentenceSpan: readonly [number, number];
  readonly scrollAnchorQuote: string;
};

export type CameraState =
  | CanvasCamera
  | CodeCamera
  | SceneCamera
  | Model3dCamera
  | ImageCamera
  | NovelCamera;

export type ZoomTrailFrame = {
  readonly rung: Rung;
  readonly label: string;
  readonly modality: Modality;
  readonly figureId: string;
  readonly elementId: string | null;
  readonly binding: string | null;
  readonly cut: string;
  readonly status: AnchorStatus;
  readonly camera: CameraState;
};

export type TrailTransitionResult = {
  readonly frame: ZoomTrailFrame;
  readonly durationMs: number;
  readonly totalDurationMs: number;
  readonly pulseMs: number;
  readonly originElementId: string | null;
};

export type CrumbRenderItem =
  | { readonly kind: "crumb"; readonly index: number; readonly frame: ZoomTrailFrame; readonly current: boolean }
  | { readonly kind: "overflow"; readonly count: number; readonly hidden: readonly { readonly index: number; readonly frame: ZoomTrailFrame }[] };

export type CrumbReresolveResult = {
  readonly status: AnchorStatus;
  readonly cut?: string;
  readonly binding?: string | null;
  readonly camera?: CameraState;
};

/** Clamp a crumb label to at most 3 words as required by ZoomTrail/v1. */
export function formatCrumbLabel(raw: string): string {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 3).join(" ");
}

/**
 * Deep store-by-value clone of a CameraState.
 * Numeric components are copied verbatim (zero rounding/recomputation).
 * Playback is always restored paused (`playing: false`).
 */
export function cloneCameraState(camera: CameraState): CameraState {
  switch (camera.kind) {
    case "canvas":
      return { kind: "canvas", x: camera.x, y: camera.y, k: camera.k };
    case "code":
      return {
        kind: "code",
        path: camera.path,
        symbol: camera.symbol,
        astPath: camera.astPath,
        topLine: camera.topLine,
        selection: [camera.selection[0], camera.selection[1]],
      };
    case "scene":
      return {
        kind: "scene",
        shotId: camera.shotId,
        tSeconds: camera.tSeconds,
        loop: [camera.loop[0], camera.loop[1]],
        roiVisible: camera.roiVisible,
        playing: false,
      };
    case "model3d":
      return {
        kind: "model3d",
        nodePath: camera.nodePath,
        facet: camera.facet,
        lod: camera.lod,
        eye: [camera.eye[0], camera.eye[1], camera.eye[2]],
        target: [camera.target[0], camera.target[1], camera.target[2]],
        fov: camera.fov,
        isolate: camera.isolate,
        explode: camera.explode,
      };
    case "image":
      return {
        kind: "image",
        layerUid: camera.layerUid,
        viewportPx: [
          camera.viewportPx[0],
          camera.viewportPx[1],
          camera.viewportPx[2],
          camera.viewportPx[3],
        ],
        zoom: camera.zoom,
        overlays: [...camera.overlays],
      };
    case "novel":
      return {
        kind: "novel",
        sceneId: camera.sceneId,
        paragraphHint: camera.paragraphHint,
        sentenceSpan: [camera.sentenceSpan[0], camera.sentenceSpan[1]],
        scrollAnchorQuote: camera.scrollAnchorQuote,
      };
  }
}

export function cloneTrailFrame(frame: ZoomTrailFrame): ZoomTrailFrame {
  return {
    rung: frame.rung,
    label: formatCrumbLabel(frame.label),
    modality: normalizeModality(frame.modality),
    figureId: frame.figureId,
    elementId: frame.elementId,
    binding: frame.binding,
    cut: frame.cut,
    status: frame.status,
    camera: cloneCameraState(frame.camera),
  };
}

/** Format the polite aria-live announcement for a rung/crumb change. */
export function formatRungAnnouncement(frame: ZoomTrailFrame): string {
  return `${RUNG_WORDS[frame.rung]}, ${frame.label}, ${STATUS_GLYPHS[frame.status].word}`;
}

/**
 * Collapse crumbs when more than 5 exist: keep first (index 0), collapse middle
 * into one overflow item `... (n)`, and keep the last 3 crumbs.
 */
export function collapseCrumbs(frames: readonly ZoomTrailFrame[]): CrumbRenderItem[] {
  const n = frames.length;
  if (n <= 5) {
    return frames.map((frame, index) => ({
      kind: "crumb",
      index,
      frame,
      current: index === n - 1,
    }));
  }
  const hidden = frames.slice(1, n - 3).map((frame, offset) => ({
    index: offset + 1,
    frame,
  }));
  return [
    { kind: "crumb", index: 0, frame: frames[0], current: false },
    { kind: "overflow", count: hidden.length, hidden },
    ...frames.slice(n - 3).map((frame, offset) => {
      const index = n - 3 + offset;
      return { kind: "crumb" as const, index, frame, current: index === n - 1 };
    }),
  ];
}

/**
 * ZoomTrail/v1: camera-carrying trail (cap 8 dives past root) with store-by-value
 * semantics, verbatim return restoration, and Alt+Left/Alt+Right history.
 */
export class ZoomTrail {
  private frames: ZoomTrailFrame[];
  private forwardStack: ZoomTrailFrame[];
  readonly maxDepth: number;

  constructor(initialFrames: readonly ZoomTrailFrame[] = [], maxDepth = MAX_TRAIL_DEPTH) {
    this.maxDepth = Math.max(1, Math.min(MAX_TRAIL_DEPTH, maxDepth));
    this.frames = initialFrames.slice(0, this.maxDepth + 1).map(cloneTrailFrame);
    this.forwardStack = [];
  }

  /** Number of dive levels below the root (Z0) frame: 0..maxDepth. */
  depth(): number {
    return Math.max(0, this.frames.length - 1);
  }

  /** Total stored frames (root + dives). */
  size(): number {
    return this.frames.length;
  }

  current(): ZoomTrailFrame | null {
    const top = this.frames[this.frames.length - 1];
    return top ? cloneTrailFrame(top) : null;
  }

  root(): ZoomTrailFrame | null {
    const first = this.frames[0];
    return first ? cloneTrailFrame(first) : null;
  }

  snapshot(): ZoomTrailFrame[] {
    return this.frames.map(cloneTrailFrame);
  }

  canClimb(): boolean {
    return this.frames.length > 1;
  }

  canForward(): boolean {
    return this.forwardStack.length > 0 && this.depth() < this.maxDepth;
  }

  /** Set or replace the root Z0 canvas frame and reset dive/forward stacks. */
  resetRoot(rootFrame: ZoomTrailFrame): void {
    this.frames = [cloneTrailFrame(rootFrame)];
    this.forwardStack = [];
  }

  /** Clear all stored trail and forward-history frames. */
  clear(): void {
    this.frames = [];
    this.forwardStack = [];
  }

  /**
   * Push a new dive frame (store-by-value). Clears the forward stack.
   * Returns false if already at `maxDepth` (8).
   */
  dive(frame: ZoomTrailFrame): boolean {
    if (this.frames.length === 0) {
      this.frames.push(cloneTrailFrame(frame));
      this.forwardStack = [];
      return true;
    }
    if (this.depth() >= this.maxDepth) return false;
    this.frames.push(cloneTrailFrame(frame));
    this.forwardStack = [];
    return true;
  }

  /** Climb one rung (Esc / Backspace / Alt+Left). Preserves popped frame for forward(). */
  climb(reducedMotion = false): TrailTransitionResult | null {
    if (this.frames.length <= 1) return null;
    const popped = this.frames.pop()!;
    this.forwardStack.push(popped);
    const target = cloneTrailFrame(this.frames[this.frames.length - 1]);
    const durationMs = climbDurationMs(reducedMotion);
    const pulseMs = reducedMotion ? 0 : 250;
    return {
      frame: target,
      durationMs,
      totalDurationMs: durationMs + pulseMs,
      pulseMs,
      originElementId: popped.elementId,
    };
  }

  /** Alias for climb (Alt+Left trail back). */
  back(reducedMotion = false): TrailTransitionResult | null {
    return this.climb(reducedMotion);
  }

  /** Re-dive one popped frame in order (Alt+Right). */
  forward(reducedMotion = false): TrailTransitionResult | null {
    if (!this.canForward()) return null;
    const next = this.forwardStack.pop()!;
    this.frames.push(cloneTrailFrame(next));
    const durationMs = reducedMotion ? 200 : 480;
    return {
      frame: cloneTrailFrame(next),
      durationMs,
      totalDurationMs: durationMs,
      pulseMs: 0,
      originElementId: next.elementId,
    };
  }

  /** Jump directly to crumb `index` without replaying intermediate rungs. */
  jumpTo(index: number, reducedMotion = false): TrailTransitionResult | null {
    if (index < 0 || index >= this.frames.length) return null;
    if (index === 0 && this.frames.length > 1) {
      return this.home(reducedMotion);
    }
    const fromDepth = this.depth();
    if (index === this.frames.length - 1) {
      return {
        frame: cloneTrailFrame(this.frames[index]),
        durationMs: 0,
        totalDurationMs: 0,
        pulseMs: 0,
        originElementId: this.frames[index].elementId,
      };
    }
    const popped = this.frames.splice(index + 1);
    for (let i = popped.length - 1; i >= 0; i -= 1) {
      this.forwardStack.push(popped[i]);
    }
    const target = cloneTrailFrame(this.frames[index]);
    const durationMs = crumbJumpDurationMs(fromDepth, index, reducedMotion);
    return {
      frame: target,
      durationMs,
      totalDurationMs: durationMs,
      pulseMs: 0,
      originElementId: popped[0]?.elementId ?? target.elementId,
    };
  }

  /**
   * Return to the Z0 root camera verbatim (Home / tap first crumb).
   * Timing: morph = min(550, 240 + 120 * d) ms, plus 2 x 250 ms landing pulse (<= 1050 ms total).
   */
  home(reducedMotion = false): TrailTransitionResult | null {
    if (this.frames.length === 0) return null;
    const fromDepth = this.depth();
    const popped = this.frames.splice(1);
    for (let i = popped.length - 1; i >= 0; i -= 1) {
      this.forwardStack.push(popped[i]);
    }
    const rootFrame = cloneTrailFrame(this.frames[0]);
    const durationMs = homeMorphDurationMs(fromDepth, reducedMotion);
    const totalDurationMs = homeTotalDurationMs(fromDepth, reducedMotion);
    return {
      frame: rootFrame,
      durationMs,
      totalDurationMs,
      pulseMs: totalDurationMs - durationMs,
      originElementId: popped[0]?.elementId ?? rootFrame.elementId,
    };
  }

  /**
   * Re-resolve every stored crumb against a new cut (run during climb morph).
   * Keeps labels intact and leaves stale crumbs restorable against their pinned snapshot.
   */
  reresolve(resolver: (frame: ZoomTrailFrame, index: number) => CrumbReresolveResult | null): void {
    this.frames = this.frames.map((frame, index) => {
      const updated = resolver(cloneTrailFrame(frame), index);
      if (!updated) return frame;
      return {
        ...frame,
        status: updated.status,
        cut: updated.cut ?? frame.cut,
        binding: updated.binding !== undefined ? updated.binding : frame.binding,
        camera: updated.camera ? cloneCameraState(updated.camera) : frame.camera,
      };
    });
  }

  /** Deterministic digest over stored camera states (G10). */
  cameraDigest(): string {
    return computeCameraDigest(this.frames);
  }
}

export function createZoomTrail(initialFrames: readonly ZoomTrailFrame[] = [], maxDepth = MAX_TRAIL_DEPTH): ZoomTrail {
  return new ZoomTrail(initialFrames, maxDepth);
}

// ------------------------------------------------------------------ deterministic digest (G10)

function normalizeZero(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

function canonicalizeValue(value: unknown): unknown {
  if (typeof value === "number") return normalizeZero(value);
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalizeValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/** Pure-TS synchronous SHA-256 (works identically in browser and Node without Node builtins). */
function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

/** Hash stored camera states verbatim (never interpolated frames) for gate G10. */
export function computeCameraDigest(frames: readonly ZoomTrailFrame[]): string {
  const payload = frames.map((frame) => ({
    rung: frame.rung,
    modality: frame.modality,
    cut: frame.cut,
    camera: cloneCameraState(frame.camera),
  }));
  return sha256Hex(JSON.stringify(canonicalizeValue(payload)));
}

// ------------------------------------------------------------------ ZoomTrail wire v2 (#zt2=)

type WireV2Frame = {
  r: number;
  e: number | null;
  b: number | null;
  mod?: Modality;
  cv?: [number, number, number];
  m?: unknown[];
};

type WireV2Payload = {
  v: 2;
  fig: string;
  cut: string;
  mod: Modality;
  str: string[];
  f: WireV2Frame[];
};

function q(value: number, scale: number): number {
  return normalizeZero(Math.round(value * scale) / scale);
}

function internString(table: string[], indexByValue: Map<string, number>, value: string): number {
  const existing = indexByValue.get(value);
  if (existing !== undefined) return existing;
  const idx = table.length;
  table.push(value);
  indexByValue.set(value, idx);
  return idx;
}

function encodeModalityCamera(
  camera: Exclude<CameraState, CanvasCamera>,
  intern: (s: string) => number,
): unknown[] {
  switch (camera.kind) {
    case "code":
      return [
        "c",
        intern(camera.path),
        intern(camera.symbol),
        intern(camera.astPath),
        Math.round(camera.topLine),
        Math.round(camera.selection[0]),
        Math.round(camera.selection[1]),
      ];
    case "scene":
      return [
        "s",
        intern(camera.shotId),
        q(camera.tSeconds, 1000),
        q(camera.loop[0], 1000),
        q(camera.loop[1], 1000),
        camera.roiVisible ? 1 : 0,
      ];
    case "model3d":
      return [
        "m",
        intern(camera.nodePath),
        intern(camera.facet),
        Math.round(camera.lod),
        q(camera.eye[0], 1000),
        q(camera.eye[1], 1000),
        q(camera.eye[2], 1000),
        q(camera.target[0], 1000),
        q(camera.target[1], 1000),
        q(camera.target[2], 1000),
        q(camera.fov, 1000),
        camera.isolate ? 1 : 0,
        q(camera.explode, 1000),
      ];
    case "image":
      return [
        "i",
        intern(camera.layerUid),
        Math.round(camera.viewportPx[0]),
        Math.round(camera.viewportPx[1]),
        Math.round(camera.viewportPx[2]),
        Math.round(camera.viewportPx[3]),
        camera.zoom,
        camera.overlays.map(intern),
      ];
    case "novel":
      return [
        "n",
        intern(camera.sceneId),
        Math.round(camera.paragraphHint),
        Math.round(camera.sentenceSpan[0]),
        Math.round(camera.sentenceSpan[1]),
        intern(camera.scrollAnchorQuote),
      ];
  }
}

function decodeModalityCamera(raw: unknown[], str: readonly string[]): Exclude<CameraState, CanvasCamera> {
  const tag = raw[0];
  const at = (idx: unknown): string => {
    const n = Number(idx);
    if (!Number.isInteger(n) || n < 0 || n >= str.length) {
      throw new Error(`Invalid interned string index in ZoomTrail wire v2: ${String(idx)}`);
    }
    return str[n];
  };
  switch (tag) {
    case "c":
      return {
        kind: "code",
        path: at(raw[1]),
        symbol: at(raw[2]),
        astPath: at(raw[3]),
        topLine: Number(raw[4]),
        selection: [Number(raw[5]), Number(raw[6])],
      };
    case "s":
      return {
        kind: "scene",
        shotId: at(raw[1]),
        tSeconds: Number(raw[2]),
        loop: [Number(raw[3]), Number(raw[4])],
        roiVisible: Boolean(raw[5]),
        playing: false,
      };
    case "m":
      return {
        kind: "model3d",
        nodePath: at(raw[1]),
        facet: at(raw[2]),
        lod: Number(raw[3]),
        eye: [Number(raw[4]), Number(raw[5]), Number(raw[6])],
        target: [Number(raw[7]), Number(raw[8]), Number(raw[9])],
        fov: Number(raw[10]),
        isolate: Boolean(raw[11]),
        explode: Number(raw[12]),
      };
    case "i": {
      const zoomRaw = Number(raw[6]);
      const zoom: 1 | 2 | 4 = zoomRaw === 2 ? 2 : zoomRaw === 4 ? 4 : 1;
      const overlays = Array.isArray(raw[7]) ? raw[7].map(at) : [];
      return {
        kind: "image",
        layerUid: at(raw[1]),
        viewportPx: [Number(raw[2]), Number(raw[3]), Number(raw[4]), Number(raw[5])],
        zoom,
        overlays,
      };
    }
    case "n":
      return {
        kind: "novel",
        sceneId: at(raw[1]),
        paragraphHint: Number(raw[2]),
        sentenceSpan: [Number(raw[3]), Number(raw[4])],
        scrollAnchorQuote: at(raw[5]),
      };
    default:
      throw new Error(`Unknown modality camera tag in ZoomTrail wire v2: "${String(tag)}"`);
  }
}

/**
 * Serialize a ZoomTrail into the interned, quantized ZoomTrail wire v2 JSON string
 * (labels and statuses dropped; cut truncated to first 16 hex chars).
 */
export function encodeZoomTrailWireV2Payload(frames: readonly ZoomTrailFrame[]): string {
  if (frames.length === 0) {
    throw new Error("Cannot encode an empty ZoomTrail to wire v2");
  }
  const str: string[] = [];
  const indexByValue = new Map<string, number>();
  const intern = (value: string) => internString(str, indexByValue, value);

  const first = frames[0];
  const rootMod = normalizeModality(first.modality);
  const wireFrames: WireV2Frame[] = frames.map((frame) => {
    const r = RUNGS.indexOf(frame.rung);
    const e = frame.elementId === null ? null : intern(frame.elementId);
    const b = frame.binding === null ? null : intern(frame.binding);
    const entry: WireV2Frame = { r, e, b };
    const mod = normalizeModality(frame.modality);
    if (mod !== rootMod) entry.mod = mod;
    if (frame.camera.kind === "canvas") {
      entry.cv = [q(frame.camera.x, 10), q(frame.camera.y, 10), q(frame.camera.k, 10000)];
    } else {
      entry.m = encodeModalityCamera(frame.camera, intern);
    }
    return entry;
  });

  const payload: WireV2Payload = {
    v: 2,
    fig: first.figureId,
    cut: first.cut.slice(0, 16),
    mod: rootMod,
    str,
    f: wireFrames,
  };
  return JSON.stringify(payload);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(encoded: string): Uint8Array {
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (encoded.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function runByteStream(
  input: Uint8Array,
  transform: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  const writer = transform.writable.getWriter();
  const writePromise = writer.write(copy).then(() => writer.close());
  const reader = transform.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Encode a ZoomTrail into a `#zt2=` deep link using wire v2 (interned strings,
 * quantized cameras, dropped label/status, deflate-raw via CompressionStream, base64url).
 */
export async function encodeZoomTrailWireV2(frames: readonly ZoomTrailFrame[]): Promise<string> {
  const json = encodeZoomTrailWireV2Payload(frames);
  const raw = new TextEncoder().encode(json);
  const compressed = await runByteStream(raw, new CompressionStream("deflate-raw"));
  return `${WIRE_V2_PREFIX}${bytesToBase64Url(compressed)}`;
}

export type DecodeWireV2Options = {
  /** Known full content-addressed cuts for verifying the 16-hex cut prefix. */
  readonly knownCuts?: readonly string[];
  /** Re-derive crumb label and status on load against the verified cut. */
  readonly resolveFrame?: (frame: Omit<ZoomTrailFrame, "label" | "status">, cutMatched: boolean) => {
    readonly label?: string;
    readonly status?: AnchorStatus;
  };
};

/** Decode a `#zt2=` deep link back into ZoomTrailFrame[] with cut verification and label/status re-derivation. */
export async function decodeZoomTrailWireV2(
  wireHash: string,
  options: DecodeWireV2Options = {},
): Promise<ZoomTrailFrame[]> {
  if (!wireHash.startsWith(WIRE_V2_PREFIX)) {
    throw new Error(`Expected ZoomTrail wire v2 prefix "${WIRE_V2_PREFIX}"`);
  }
  const compressed = base64UrlToBytes(wireHash.slice(WIRE_V2_PREFIX.length));
  const raw = await runByteStream(compressed, new DecompressionStream("deflate-raw"));
  const parsed = JSON.parse(new TextDecoder().decode(raw)) as WireV2Payload;
  if (parsed.v !== 2 || !Array.isArray(parsed.f) || !Array.isArray(parsed.str)) {
    throw new Error("Invalid ZoomTrail wire v2 payload");
  }
  const rootMod = normalizeModality(parsed.mod);
  const matchedCut = options.knownCuts?.find((full) => full.startsWith(parsed.cut));
  const cutVerified = options.knownCuts ? matchedCut !== undefined : true;
  const fullCut = matchedCut ?? parsed.cut;

  return parsed.f.map((entry) => {
    const rung = RUNGS[entry.r];
    if (!rung) throw new Error(`Invalid rung index in ZoomTrail wire v2: ${entry.r}`);
    const elementId = entry.e === null ? null : parsed.str[entry.e] ?? null;
    const binding = entry.b === null ? null : parsed.str[entry.b] ?? null;
    const modality = entry.mod ? normalizeModality(entry.mod) : rootMod;
    const camera: CameraState = entry.cv
      ? { kind: "canvas", x: entry.cv[0], y: entry.cv[1], k: entry.cv[2] }
      : decodeModalityCamera(entry.m ?? [], parsed.str);
    const base = {
      rung,
      modality,
      figureId: parsed.fig,
      elementId,
      binding,
      cut: fullCut,
      camera,
    };
    const derived = options.resolveFrame?.(base, cutVerified);
    const defaultLabel = elementId ?? RUNG_WORDS[rung];
    return {
      ...base,
      label: formatCrumbLabel(derived?.label ?? defaultLabel),
      status: cutVerified ? (derived?.status ?? "exact") : "stale",
    };
  });
}
