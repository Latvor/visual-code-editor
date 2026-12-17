import {
  CANONICAL_MODALITIES,
  MODALITY_ALIASES,
  normalizeModality,
  RUNG_WORDS,
  RUNGS,
  type Modality,
  type Rung,
} from "./rungs";

/**
 * Per-modality Z0-Z4 Zoom Ladder Registry for the 5 canonical domains (`code`, `scene`,
 * `model3d`, `image`, `novel`), enforcing `element.zoom` viewer/unit vocabulary validation,
 * crumb count == rung index + 1, rung chip 'Zn', and Z3/Z4 contract checks (AC-ZL01..AC-ZL05).
 */

export const ELEMENT_ZOOM_VIEWERS = [
  "code-reveal",
  "frame-viewer",
  "camera-bookmark",
  "mask-crop",
  "passage-reader",
] as const;
export type ElementZoomViewer = (typeof ELEMENT_ZOOM_VIEWERS)[number];

export const ELEMENT_ZOOM_UNITS = [
  "symbol",
  "ast-node",
  "frame",
  "facet",
  "stroke",
  "sentence",
] as const;
export type ElementZoomUnit = (typeof ELEMENT_ZOOM_UNITS)[number];

export const MODEL3D_Z4_FACET_KINDS = [
  "submesh",
  "material slot",
  "LOD n",
  "vertex group",
] as const;
export type Model3dZ4FacetKind = (typeof MODEL3D_Z4_FACET_KINDS)[number];

export const IMAGE_Z4_SCALES = [1, 2, 4] as const;
export type ImageZ4Scale = (typeof IMAGE_Z4_SCALES)[number];

const VIEWER_SET: ReadonlySet<string> = new Set(ELEMENT_ZOOM_VIEWERS);
const UNIT_SET: ReadonlySet<string> = new Set(ELEMENT_ZOOM_UNITS);
const FACET_SET: ReadonlySet<string> = new Set(MODEL3D_Z4_FACET_KINDS);
const IMAGE_SCALE_SET: ReadonlySet<number> = new Set(IMAGE_Z4_SCALES);

export type DomainLadderEntry = {
  readonly modality: Modality;
  readonly rungs: Readonly<Record<Rung, string>>;
  readonly z3Viewer: ElementZoomViewer;
  readonly z4Unit: ElementZoomUnit;
  readonly z4FacetKinds?: readonly Model3dZ4FacetKind[];
  readonly z4Scales?: readonly ImageZ4Scale[];
  readonly z4Sampling?: "nearest-neighbour";
};

export type DomainLadderInput = {
  readonly modality: string;
  readonly rungs: Readonly<Record<Rung, string>>;
  readonly z3Viewer: string;
  readonly z4Unit: string;
  readonly z4FacetKinds?: readonly string[];
  readonly z4Scales?: readonly number[];
  readonly z4Sampling?: string;
};

export type LadderValidationResult =
  | { readonly ok: true; readonly entry: DomainLadderEntry }
  | { readonly ok: false; readonly errors: readonly string[] };

export const DEFAULT_DOMAIN_LADDERS: Readonly<Record<Modality, DomainLadderEntry>> = {
  code: {
    modality: "code",
    rungs: {
      Z0: "repo/capability island",
      Z1: "architecture | capability | algorithm figure",
      Z2: "module/symbol element + call-site evidence",
      Z3: "file view: reveal [l0-3, l1+3], highlight [l0, l1]",
      Z4: "AST node (ast_path e.g. body.0:Assign)",
    },
    z3Viewer: "code-reveal",
    z4Unit: "ast-node",
  },
  scene: {
    modality: "scene",
    rungs: {
      Z0: "film/sequence island",
      Z1: "pacing | blocking | continuity figure",
      Z2: "shot element + continuity-break evidence",
      Z3: "player seeked to t0, loop [t0, t1], ROI in display space of current reframe",
      Z4: "single frame (1/fps step) + ROI crop at 1:1 pixels",
    },
    z3Viewer: "frame-viewer",
    z4Unit: "frame",
  },
  model3d: {
    modality: "model3d",
    rungs: {
      Z0: "asset island",
      Z1: "assembly | topology | rig | material figure",
      Z2: "node/joint/material element",
      Z3: "viewport isolates node; eye = center + dir * r / sin(fov_limiting/2) * 1.1",
      Z4: "facet: submesh | material slot | LOD n | vertex group, wireframe overlay",
    },
    z3Viewer: "camera-bookmark",
    z4Unit: "facet",
    z4FacetKinds: MODEL3D_Z4_FACET_KINDS,
  },
  image: {
    modality: "image",
    rungs: {
      Z0: "artwork island",
      Z1: "composition | lighting | palette | layer figure",
      Z2: "focal region / layer element",
      Z3: "solo layer, viewport = ROI bounds + 12% padding, mask overlay",
      Z4: "brush pass / stroke at 1:1, 2:1, 4:1 nearest-neighbour; value band isolate",
    },
    z3Viewer: "mask-crop",
    z4Unit: "stroke",
    z4Scales: IMAGE_Z4_SCALES,
    z4Sampling: "nearest-neighbour",
  },
  novel: {
    modality: "novel",
    rungs: {
      Z0: "manuscript island",
      Z1: "Narrative Loom (characters, plot, theme, foreshadowing)",
      Z2: "thread knot / setup->payoff arc element",
      Z3: "reader scrolled to scene/paragraph, sentence span highlighted",
      Z4: "sentence or phrase with entity tags, quote prefix/suffix",
    },
    z3Viewer: "passage-reader",
    z4Unit: "sentence",
  },
};

export function validateDomainLadderEntry(input: DomainLadderInput): LadderValidationResult {
  const errors: string[] = [];
  const modality = MODALITY_ALIASES[input.modality.trim().toLowerCase()];
  if (!modality) {
    errors.push(`unregistered modality: ${input.modality}`);
  }
  if (!VIEWER_SET.has(input.z3Viewer)) {
    errors.push(`unregistered element.zoom viewer: ${input.z3Viewer}`);
  }
  if (!UNIT_SET.has(input.z4Unit)) {
    errors.push(`unregistered element.zoom unit: ${input.z4Unit}`);
  }
  for (const rung of RUNGS) {
    const desc = input.rungs?.[rung];
    if (typeof desc !== "string" || desc.trim().length === 0) {
      errors.push(`missing rung descriptor for ${rung}`);
    }
  }
  if (input.z4FacetKinds !== undefined) {
    for (const facet of input.z4FacetKinds) {
      if (!FACET_SET.has(facet)) {
        errors.push(`unregistered model3d Z4 facet kind: ${facet}`);
      }
    }
  }
  if (input.z4Scales !== undefined) {
    for (const scale of input.z4Scales) {
      if (!IMAGE_SCALE_SET.has(scale)) {
        errors.push(`invalid image Z4 scale: ${scale}`);
      }
    }
  }
  if (errors.length > 0 || !modality) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    entry: {
      modality,
      rungs: { ...input.rungs },
      z3Viewer: input.z3Viewer as ElementZoomViewer,
      z4Unit: input.z4Unit as ElementZoomUnit,
      ...(input.z4FacetKinds ? { z4FacetKinds: [...input.z4FacetKinds] as Model3dZ4FacetKind[] } : {}),
      ...(input.z4Scales ? { z4Scales: [...input.z4Scales] as ImageZ4Scale[] } : {}),
      ...(input.z4Sampling === "nearest-neighbour" ? { z4Sampling: "nearest-neighbour" } : {}),
    },
  };
}

export type DomainLadderRegistry = {
  get(modalityOrAlias: string): DomainLadderEntry;
  has(modalityOrAlias: string): boolean;
  all(): readonly DomainLadderEntry[];
  register(entry: DomainLadderInput): DomainLadderRegistry;
};

export function createDomainLadderRegistry(
  entries: readonly DomainLadderInput[] = CANONICAL_MODALITIES.map((m) => DEFAULT_DOMAIN_LADDERS[m]),
): DomainLadderRegistry {
  const byModality = new Map<Modality, DomainLadderEntry>();
  for (const raw of entries) {
    const check = validateDomainLadderEntry(raw);
    if (!check.ok) {
      throw new RangeError(`invalid domain ladder (${raw.modality}): ${check.errors.join("; ")}`);
    }
    byModality.set(check.entry.modality, check.entry);
  }
  return {
    get(modalityOrAlias: string): DomainLadderEntry {
      const m = normalizeModality(modalityOrAlias);
      const found = byModality.get(m);
      if (!found) throw new RangeError(`no ladder registered for modality: ${m}`);
      return found;
    },
    has(modalityOrAlias: string): boolean {
      const m = MODALITY_ALIASES[modalityOrAlias.trim().toLowerCase()];
      return m !== undefined && byModality.has(m);
    },
    all(): readonly DomainLadderEntry[] {
      return CANONICAL_MODALITIES.flatMap((m) => {
        const found = byModality.get(m);
        return found ? [found] : [];
      });
    },
    register(entry: DomainLadderInput): DomainLadderRegistry {
      return createDomainLadderRegistry([...byModality.values(), entry]);
    },
  };
}

export const DOMAIN_LADDER_REGISTRY: DomainLadderRegistry = createDomainLadderRegistry();

export function rungIndex(rung: Rung): 0 | 1 | 2 | 3 | 4 {
  return RUNGS.indexOf(rung) as 0 | 1 | 2 | 3 | 4;
}

export function expectedCrumbCountForRung(rung: Rung): number {
  return rungIndex(rung) + 1;
}

export function formatRungChip(rung: Rung): Rung {
  return rung;
}

export function formatRungLiveAnnouncement(rung: Rung, label: string, statusWord: string): string {
  return `${RUNG_WORDS[rung]}, ${label.trim()}, ${statusWord.trim()}`;
}

export type CodeZ3RevealPlan = {
  readonly revealStart: number;
  readonly revealEnd: number;
  readonly highlightStart: number;
  readonly highlightEnd: number;
  readonly contextBefore: number;
  readonly contextAfter: number;
  readonly highlightClipped: boolean;
};

/** Plan code Z3 file reveal [l0-3, l1+3] with highlight [l0, l1] (AC-ZL01). */
export function planCodeZ3Reveal(
  l0: number,
  l1: number,
  totalLines: number,
  viewportLines = 40,
): CodeZ3RevealPlan {
  const maxLine = Math.max(1, Math.floor(totalLines));
  const hlStart = Math.max(1, Math.min(maxLine, Math.floor(l0)));
  const hlEnd = Math.max(hlStart, Math.min(maxLine, Math.floor(l1)));
  const revealStart = Math.max(1, hlStart - 3);
  const revealEnd = Math.min(maxLine, hlEnd + 3);
  const needed = revealEnd - revealStart + 1;
  const highlightClipped =
    hlEnd - hlStart + 1 <= Math.max(1, viewportLines - 6)
      ? needed > viewportLines
      : hlEnd - hlStart + 1 > viewportLines;
  return {
    revealStart,
    revealEnd,
    highlightStart: hlStart,
    highlightEnd: hlEnd,
    contextBefore: hlStart - revealStart,
    contextAfter: revealEnd - hlEnd,
    highlightClipped,
  };
}

export type ImageRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

/** Expand ROI bounds by 12% per side clamped to the canvas (AC-ZL04). */
export function planImageZ3Viewport(
  roi: ImageRect,
  canvasWidth: number,
  canvasHeight: number,
  paddingRatio = 0.12,
): ImageRect {
  const padX = roi.width * paddingRatio;
  const padY = roi.height * paddingRatio;
  const x0 = Math.max(0, roi.x - padX);
  const y0 = Math.max(0, roi.y - padY);
  const x1 = Math.min(canvasWidth, roi.x + roi.width + padX);
  const y1 = Math.min(canvasHeight, roi.y + roi.height + padY);
  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

/** Validate Image Z4 scale ({1, 2, 4}) and pixelated nearest-neighbour sampling (AC-ZL04). */
export function validateImageZ4Zoom(
  scale: number,
  imageRendering: string,
): { readonly ok: boolean; readonly reason?: string } {
  if (!IMAGE_SCALE_SET.has(scale)) {
    return { ok: false, reason: `non-integer or unsupported Z4 scale: ${scale}` };
  }
  if (imageRendering !== "pixelated") {
    return { ok: false, reason: `Z4 requires image-rendering: pixelated, got ${imageRendering}` };
  }
  return { ok: true };
}

/** Validate Novel Z4 quote selector uniquely re-finds the exact sentence span (AC-ZL05). */
export function verifyNovelQuoteSelector(
  text: string,
  selector: { readonly exact: string; readonly prefix: string; readonly suffix: string },
): { readonly ok: boolean; readonly start: number; readonly end: number; readonly matches: number } {
  const needle = `${selector.prefix}${selector.exact}${selector.suffix}`;
  if (selector.exact.length === 0 || needle.length === 0) {
    return { ok: false, start: -1, end: -1, matches: 0 };
  }
  const hits: number[] = [];
  let cursor = 0;
  while (cursor <= text.length) {
    const idx = text.indexOf(needle, cursor);
    if (idx < 0) break;
    hits.push(idx + selector.prefix.length);
    cursor = idx + 1;
  }
  if (hits.length !== 1) {
    return { ok: false, start: -1, end: -1, matches: hits.length };
  }
  const start = hits[0]!;
  return { ok: true, start, end: start + selector.exact.length, matches: 1 };
}
