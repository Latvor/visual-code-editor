import { zoomLevelOf, type ZoomLevel } from "../domain-canvas/host/features/atlas/canvasGuide";

/** Canonical artifact modalities across the five supported domains. */
export type Modality = "code" | "scene" | "model3d" | "image" | "novel";

export const CANONICAL_MODALITIES: readonly Modality[] = [
  "code",
  "scene",
  "model3d",
  "image",
  "novel",
] as const;

/** Alias table normalizing alternate modality tokens into canonical modalities. */
export const MODALITY_ALIASES: Readonly<Record<string, Modality>> = {
  code: "code",
  scene: "scene",
  video: "scene",
  model3d: "model3d",
  model: "model3d",
  "3d": "model3d",
  image: "image",
  texture: "image",
  novel: "novel",
  narrative: "novel",
  passage: "novel",
  writing: "novel",
};

/** Normalize a modality token or alias; throws on unknown tokens. */
export function normalizeModality(token: string): Modality {
  const key = token.trim().toLowerCase();
  const normalized = MODALITY_ALIASES[key];
  if (!normalized) {
    throw new Error(`Unknown artifact modality token: "${token}"`);
  }
  return normalized;
}

/** Canonical anchor resolution states. */
export type AnchorStatus = "exact" | "relocated" | "fuzzy" | "stale";

export const ANCHOR_STATUS_SEVERITY: Readonly<Record<AnchorStatus, number>> = {
  exact: 0,
  relocated: 1,
  fuzzy: 2,
  stale: 3,
};

export type StatusGlyphSpec = {
  readonly status: AnchorStatus;
  readonly shape: "filled-disc" | "notched-disc" | "dashed-ring" | "hollow-diamond-pin";
  readonly symbol: string;
  readonly word: "exact" | "moved" | "drifted" | "pinned";
};

/** Shape + word glyphs for anchor status (never color-only, never red). */
export const STATUS_GLYPHS: Readonly<Record<AnchorStatus, StatusGlyphSpec>> = {
  exact: { status: "exact", shape: "filled-disc", symbol: "\u25CF", word: "exact" },
  relocated: { status: "relocated", shape: "notched-disc", symbol: "\u25D4", word: "moved" },
  fuzzy: { status: "fuzzy", shape: "dashed-ring", symbol: "\u25CC", word: "drifted" },
  stale: { status: "stale", shape: "hollow-diamond-pin", symbol: "\u25C7", word: "pinned" },
};

/** Return the worst status across a list of statuses (exact < relocated < fuzzy < stale). */
export function worstAnchorStatus(statuses: readonly AnchorStatus[]): AnchorStatus {
  let worst: AnchorStatus = "exact";
  for (const status of statuses) {
    if (ANCHOR_STATUS_SEVERITY[status] > ANCHOR_STATUS_SEVERITY[worst]) {
      worst = status;
    }
  }
  return worst;
}

/**
 * The five shared Zoom Ladder rungs, kept separate from the canvas's semantic
 * ZoomLevel (L0-L3):
 *   Z0 canvas           -> L0-L1
 *   Z1 figure           -> L2
 *   Z2 element+evidence -> L3
 *   Z3 artifact region  -> portal viewer past L3
 *   Z4 atomic unit      -> viewer-internal unit zoom
 */
export type Rung = "Z0" | "Z1" | "Z2" | "Z3" | "Z4";

export const RUNGS: readonly Rung[] = ["Z0", "Z1", "Z2", "Z3", "Z4"] as const;

export const RUNG_WORDS: Readonly<Record<Rung, string>> = {
  Z0: "canvas",
  Z1: "figure",
  Z2: "element",
  Z3: "artifact region",
  Z4: "atomic unit",
};

/** Pinch/canvas zoom ratio threshold for entering Z3 from Z2 on a focused element (1.5x L3 3.2). */
export const Z3_ENTRY_RATIO = 4.8;
/** Pinch/canvas zoom ratio threshold for exiting Z3 back to Z2 (0.85x Z3_ENTRY_RATIO). */
export const Z3_EXIT_RATIO = 4.08;
export const Z3_HYSTERESIS = 0.15;

export type RungBudget = {
  readonly mapsTo: string;
  readonly maxLabels: number;
  readonly maxMarks?: number;
  readonly maxCardWords?: number;
};

export const RUNG_BUDGETS: Readonly<Record<Rung, RungBudget>> = {
  Z0: { mapsTo: "L0-L1", maxLabels: 24, maxCardWords: 40 },
  Z1: { mapsTo: "L2", maxLabels: 24 },
  Z2: { mapsTo: "L3", maxLabels: 24, maxCardWords: 32 },
  Z3: { mapsTo: "portal", maxLabels: 12, maxMarks: 24 },
  Z4: { mapsTo: "unit", maxLabels: 6 },
};

/** Map semantic ZoomLevel (L0-L3) onto rungs Z0-Z2 without altering L0-L3 thresholds. */
export function rungFromZoomLevel(level: ZoomLevel): "Z0" | "Z1" | "Z2" {
  if (level === "L0" || level === "L1") return "Z0";
  if (level === "L2") return "Z1";
  return "Z2";
}

/**
 * Resolve the active rung from zoom scale `k` and fit scale `fitK` with Z3 hysteresis:
 * - Crossing ratio >= 4.8 on a focused element enters Z3.
 * - While in Z3, ratio must drop strictly below 4.08 to exit back to Z2.
 * - Z4 is viewer-internal and preserved unless the user climbs explicitly.
 */
export function rungOf(
  k: number,
  fitK: number,
  currentRung: Rung = "Z0",
  hasFocusedElement = false,
): Rung {
  if (currentRung === "Z4") return "Z4";
  if (!(fitK > 0) || !Number.isFinite(k)) return "Z0";
  const ratio = k / fitK;
  if (currentRung === "Z3") {
    return ratio < Z3_EXIT_RATIO ? rungFromZoomLevel(zoomLevelOf(k, fitK)) : "Z3";
  }
  if (hasFocusedElement && ratio >= Z3_ENTRY_RATIO) {
    return "Z3";
  }
  return rungFromZoomLevel(zoomLevelOf(k, fitK));
}

/**
 * Step one rung in (+1) or out (-1). Stepping in from Z2 (L3) hands off to Z3
 * when a focused element is present instead of clamping silently at L3.
 */
export function stepRung(
  currentRung: Rung,
  delta: 1 | -1,
  hasFocusedElement = true,
): { rung: Rung; portalHandoff: boolean } {
  const index = RUNGS.indexOf(currentRung);
  if (delta > 0) {
    if (currentRung === "Z2") {
      if (!hasFocusedElement) return { rung: "Z2", portalHandoff: false };
      return { rung: "Z3", portalHandoff: true };
    }
    const next = RUNGS[Math.min(RUNGS.length - 1, index + 1)];
    return { rung: next, portalHandoff: false };
  }
  const prev = RUNGS[Math.max(0, index - 1)];
  return { rung: prev, portalHandoff: false };
}

/** Screen-space bounding rectangle in viewport CSS pixels. */
export type ScreenBox = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

/** Timing budgets (milliseconds) from acceptance gate G8. */
export const TRANSITION_TIMINGS_MS = {
  portalMorph: 480,
  viewerSettleMax: 120,
  climbMorph: 360,
  climbPulse: 250,
  crumbJumpBase: 240,
  crumbJumpPerStep: 120,
  crumbJumpMax: 600,
  homeMorphBase: 240,
  homeMorphPerDepth: 120,
  homeMorphMax: 550,
  homePulseCount: 2,
  homePulseEach: 250,
  homeTotalMax: 1050,
  reducedMotion: 200,
  toolbarFocusCrossfade: 120,
} as const;

export function portalMorphDurationMs(reducedMotion = false): number {
  return reducedMotion ? TRANSITION_TIMINGS_MS.reducedMotion : TRANSITION_TIMINGS_MS.portalMorph;
}

export function climbDurationMs(reducedMotion = false): number {
  return reducedMotion ? TRANSITION_TIMINGS_MS.reducedMotion : TRANSITION_TIMINGS_MS.climbMorph;
}

export function crumbJumpDurationMs(fromDepth: number, toIndex: number, reducedMotion = false): number {
  if (reducedMotion) return TRANSITION_TIMINGS_MS.reducedMotion;
  const steps = Math.max(0, fromDepth - toIndex);
  return Math.min(
    TRANSITION_TIMINGS_MS.crumbJumpMax,
    TRANSITION_TIMINGS_MS.crumbJumpBase + TRANSITION_TIMINGS_MS.crumbJumpPerStep * steps,
  );
}

/** Home return morph duration: min(550, 240 + 120 * d) so morph + 500 ms pulse <= 1050 ms at every depth. */
export function homeMorphDurationMs(depth: number, reducedMotion = false): number {
  if (reducedMotion) return TRANSITION_TIMINGS_MS.reducedMotion;
  const clampedDepth = Math.max(0, depth);
  return Math.min(
    TRANSITION_TIMINGS_MS.homeMorphMax,
    TRANSITION_TIMINGS_MS.homeMorphBase + TRANSITION_TIMINGS_MS.homeMorphPerDepth * clampedDepth,
  );
}

/** Total Home return duration including the 2 x 250 ms landing pulse (0 ms pulse under reduced motion). */
export function homeTotalDurationMs(depth: number, reducedMotion = false): number {
  if (reducedMotion) return TRANSITION_TIMINGS_MS.reducedMotion;
  const pulseMs = TRANSITION_TIMINGS_MS.homePulseCount * TRANSITION_TIMINGS_MS.homePulseEach;
  return homeMorphDurationMs(depth, false) + pulseMs;
}

/** Cubic in-out easing (strictly monotone on [0, 1] with zero overshoot). */
export function cubicInOut(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

/**
 * Interpolate a portal morph rect from `origin` (element screenBox at t=0)
 * to `target` (viewerRect at t=1) using monotone cubic in-out easing.
 */
export function interpolatePortalRect(origin: ScreenBox, target: ScreenBox, rawT: number): ScreenBox {
  if (rawT <= 0) return { ...origin };
  if (rawT >= 1) return { ...target };
  const eased = cubicInOut(rawT);
  return {
    x: origin.x + (target.x - origin.x) * eased,
    y: origin.y + (target.y - origin.y) * eased,
    width: origin.width + (target.width - origin.width) * eased,
    height: origin.height + (target.height - origin.height) * eased,
  };
}

/** Check whether `frame` fully contains `locator` (inclusive bounds). */
export function containsLocator(frame: ScreenBox, locator: ScreenBox): boolean {
  return (
    locator.x >= frame.x &&
    locator.y >= frame.y &&
    locator.x + locator.width <= frame.x + frame.width &&
    locator.y + locator.height <= frame.y + frame.height
  );
}

/**
 * Compute a viewer frame centered on `locator` that is guaranteed to contain
 * `locator` within `viewerRect` dimensions (expanding if locator exceeds viewer size).
 */
export function frameLocatorInViewport(locator: ScreenBox, viewerRect: ScreenBox, padding = 16): ScreenBox {
  const pad = Math.max(0, padding);
  const width = Math.max(viewerRect.width, locator.width + pad * 2);
  const height = Math.max(viewerRect.height, locator.height + pad * 2);
  const cx = locator.x + locator.width / 2;
  const cy = locator.y + locator.height / 2;
  return {
    x: cx - width / 2,
    y: cy - height / 2,
    width,
    height,
  };
}
