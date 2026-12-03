import { byCodePoint } from "../../lib/code-canvas/canonical";
import {
  reanchor,
  type AnchorStatus,
  type ElementCheck,
  type FigureCheck,
  type FigureVerdict,
  type Reanchoring,
} from "../../lib/code-figures/anchor";
import {
  clampWords,
  defaultMotionClassForView,
  FIGURE_VIEWS,
  formatStageCaption,
  REGION_LABEL_MAX_WORDS,
  SCENE_HEADLINE_MAX_WORDS,
  STAGE_CAPTION_MAX_WORDS,
  type ArtifactAnchor,
  type ArtifactLinkedFigure,
  type FigureElement,
  type FigureView,
  type MotionClass,
} from "../../lib/code-figures/figure";
import type { Lines, SymbolIndex } from "../../lib/code-figures/symbol-index";

// ------------------------------------------------------------------ shared constants & smell glyphs

export const STAGE_MARKS_MAX = 120;
export const STAGE_EDGES_MAX = 300;
export const CALLOUT_CONCURRENCY_MAX = 5;
export const ANCHOR_PEEK_MAX_LINES = 12;

export const CODE_FIGURE_VIEWS_SHA256 =
  "03d2648eca72ed3299ccd099f17714aef1ff66384ac1feacc473b7b69eb76aa8";

export const CODE_SMELL_KINDS = [
  "smell.boundary-violation",
  "smell.cycle",
  "smell.god-module",
  "smell.hub",
  "smell.misplaced-module",
  "smell.misplaced-symbol",
  "smell.unstable-dependency",
  "change.misplaced-layer",
  "change.hardcoded-logic",
] as const;

export type CodeSmellKind = (typeof CODE_SMELL_KINDS)[number];

export type SmellGlyphShape =
  | "slashed-square"
  | "ring-arrow"
  | "filled-hexagon"
  | "star-6"
  | "offset-square"
  | "offset-dot"
  | "tilted-triangle"
  | "split-bar"
  | "hash-diamond";

/** Shape carries the smell kind; color role stays attention (never red). */
export const CODE_SMELL_GLYPHS: Readonly<Record<CodeSmellKind, SmellGlyphShape>> = {
  "smell.boundary-violation": "slashed-square",
  "smell.cycle": "ring-arrow",
  "smell.god-module": "filled-hexagon",
  "smell.hub": "star-6",
  "smell.misplaced-module": "offset-square",
  "smell.misplaced-symbol": "offset-dot",
  "smell.unstable-dependency": "tilted-triangle",
  "change.misplaced-layer": "split-bar",
  "change.hardcoded-logic": "hash-diamond",
};

export const FRESHNESS_LABELS: Readonly<Record<FigureVerdict, string>> = {
  current: "Current",
  reanchored: "Re-anchored",
  unknown: "Unknown",
  stale: "Stale",
  broken: "Broken",
};

export const EDITED_SINCE_BANNER_TEXT = "Edited since this figure was made";

/** Map an ArtifactAnchor into a neutral path+locator DOM attribute (never anchor.ref). */
export function formatMarkAnchorAttr(anchor: ArtifactAnchor): string {
  return anchor.locator ? `${anchor.path}#${anchor.locator}` : anchor.path;
}

/** Stable source-map key matching path without exposing provenance metadata. */
export function sourceLookupKey(anchor: ArtifactAnchor): string {
  return anchor.path;
}

/** Display label for a stage mark at altitude 0/1, suppressing root index provenance names. */
export function displayMarkLabel(element: FigureElement): string {
  if (
    element.role === "region" &&
    element.parent === null &&
    element.anchor === null &&
    typeof element.attributes.files === "number"
  ) {
    return "Index Scope";
  }
  return element.role === "region"
    ? clampWords(element.label, REGION_LABEL_MAX_WORDS)
    : element.label;
}

// ------------------------------------------------------------------ stage allocator (A9, R6)

export type StageAllocation = {
  readonly marks: readonly FigureElement[];
  readonly edges: readonly FigureElement[];
  readonly marksHeld: number;
  readonly edgesHeld: number;
  readonly heldChip: string | null;
  readonly heldTitle: string | null;
};

const SEVERITY_HEAT: Readonly<Record<string, number>> = {
  high: 3,
  medium: 2,
  low: 1,
};

function markHeat(element: FigureElement): number {
  const heat = element.attributes.heat;
  if (typeof heat === "number" && Number.isFinite(heat)) return heat;
  const severity = element.attributes.severity;
  if (typeof severity === "string" && severity in SEVERITY_HEAT) {
    return SEVERITY_HEAT[severity]!;
  }
  return 0;
}

/**
 * Allocate at most 120 marks (heat desc, then id by code point) and at most 300
 * edges whose both endpoints are visible (sorted by (from, to) by code point).
 */
export function allocateStage(elements: readonly FigureElement[]): StageAllocation {
  const allMarks = elements.filter((el) => el.role !== "edge");
  const allEdges = elements.filter((el) => el.role === "edge");

  const sortedMarks = [...allMarks].sort(
    (a, b) => markHeat(b) - markHeat(a) || byCodePoint(a.id, b.id),
  );
  const marks = sortedMarks.slice(0, STAGE_MARKS_MAX);
  const shownIds = new Set(marks.map((mark) => mark.id));
  const marksHeld = allMarks.length - marks.length;

  const eligibleEdges = allEdges
    .filter((edge) => edge.from !== null && edge.to !== null && shownIds.has(edge.from) && shownIds.has(edge.to))
    .sort((a, b) => byCodePoint(a.from ?? "", b.from ?? "") || byCodePoint(a.to ?? "", b.to ?? "") || byCodePoint(a.id, b.id));
  const edges = eligibleEdges.slice(0, STAGE_EDGES_MAX);
  const edgesHeld = allEdges.length - edges.length;

  const heldChip = marksHeld > 0 ? `+${marksHeld} held` : null;
  const heldTitle =
    marksHeld > 0 || edgesHeld > 0
      ? `${marksHeld} marks held, ${edgesHeld} edges held`
      : null;

  return { marks, edges, marksHeld, edgesHeld, heldChip, heldTitle };
}

// ------------------------------------------------------------------ callout allocator (A3, R3)

export type CalloutSeverity = "high" | "medium" | "low";

export type CalloutCandidate = {
  readonly id: string;
  readonly severity: CalloutSeverity;
};

export type CalloutAllocation = {
  readonly beat: readonly string[];
  readonly still: readonly string[];
  readonly maxSingleMs: number;
};

const SEVERITY_ORDER: Readonly<Record<CalloutSeverity, number>> = {
  high: 0,
  medium: 1,
  low: 2,
};

/**
 * Allocate at most 5 concurrently beating callouts ordered by severity (high > medium > low),
 * then element id by code point. Under reduced motion, all callouts stay still (0 ms).
 */
export function allocateCallouts(
  candidates: readonly CalloutCandidate[],
  reducedMotion = false,
): CalloutAllocation {
  const ordered = [...candidates].sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || byCodePoint(a.id, b.id),
  );
  if (reducedMotion) {
    return {
      beat: [],
      still: ordered.map((item) => item.id),
      maxSingleMs: 0,
    };
  }
  return {
    beat: ordered.slice(0, CALLOUT_CONCURRENCY_MAX).map((item) => item.id),
    still: ordered.slice(CALLOUT_CONCURRENCY_MAX).map((item) => item.id),
    maxSingleMs: ordered.length > 0 ? 700 : 0,
  };
}

// ------------------------------------------------------------------ exact line peek (A1, SH-G1)

export type PeekLinesResult = {
  readonly startLine: number;
  readonly endLine: number;
  readonly lines: readonly string[];
  readonly overflowLines: number;
};

/**
 * Slice lines[0]..min(lines[1], lines[0]+11) (1-based inclusive) for AnchorPeek,
 * returning `+N lines` overflow count when the span exceeds 12 lines.
 */
export function extractAnchorPeekLines(
  sourceText: string | null | undefined,
  span: Lines,
  maxLines = ANCHOR_PEEK_MAX_LINES,
): PeekLinesResult {
  const startLine = Math.max(1, span[0]);
  const endLine = Math.max(startLine, span[1]);
  const totalLines = endLine - startLine + 1;
  const shownEnd = Math.min(endLine, startLine + maxLines - 1);
  const overflowLines = Math.max(0, totalLines - maxLines);
  if (!sourceText) {
    return { startLine, endLine: shownEnd, lines: [], overflowLines };
  }
  const all = sourceText.replace(/\r\n?/g, "\n").split("\n");
  const lines = all.slice(startLine - 1, shownEnd);
  return { startLine, endLine: shownEnd, lines, overflowLines };
}

/** Slice file context around `span` for SourceZoom. */
export function extractSourceContext(
  sourceText: string | null | undefined,
  span: Lines,
  contextLines = 3,
): { readonly startLine: number; readonly lines: readonly { readonly lineNumber: number; readonly text: string; readonly highlighted: boolean }[] } {
  const startLine = Math.max(1, span[0] - contextLines);
  if (!sourceText) return { startLine, lines: [] };
  const all = sourceText.replace(/\r\n?/g, "\n").split("\n");
  const endLine = Math.min(all.length, span[1] + contextLines);
  const lines: Array<{ lineNumber: number; text: string; highlighted: boolean }> = [];
  for (let n = startLine; n <= endLine; n += 1) {
    lines.push({
      lineNumber: n,
      text: all[n - 1] ?? "",
      highlighted: n >= span[0] && n <= span[1],
    });
  }
  return { startLine, lines };
}

// ------------------------------------------------------------------ 8-status open table (A5, A10, R7)

export type AnchorOpenDecision =
  | {
      readonly mode: "open";
      readonly banner: false;
      readonly chip: "moved" | "relocated" | "renamed" | null;
      readonly anchor: ArtifactAnchor;
    }
  | {
      readonly mode: "open-with-banner";
      readonly banner: true;
      readonly bannerText: typeof EDITED_SINCE_BANNER_TEXT;
      readonly oldFingerprint: string;
      readonly newFingerprint: string;
      readonly anchor: ArtifactAnchor;
    }
  | {
      readonly mode: "candidates";
      readonly banner: false;
      readonly candidates: readonly string[];
    }
  | {
      readonly mode: "gap";
      readonly banner: false;
      readonly gapStatus: "missing" | "not indexed";
    };

/**
 * Deterministic 8-status open table (R7) + A10 invariant:
 * a stale/broken/edited open whose fingerprint differs NEVER displays line text
 * without the 'Edited since this figure was made' banner rendered first.
 */
export function resolveAnchorOpen(input: {
  readonly anchor: ArtifactAnchor;
  readonly status: AnchorStatus;
  readonly figureVerdict?: FigureVerdict;
  readonly currentFingerprint?: string | null;
  readonly candidates?: readonly string[];
}): AnchorOpenDecision {
  const { anchor, status, figureVerdict, currentFingerprint, candidates = [] } = input;
  if (status === "ambiguous") {
    return { mode: "candidates", banner: false, candidates: [...candidates] };
  }
  if (status === "missing") {
    return { mode: "gap", banner: false, gapStatus: "missing" };
  }
  if (status === "unindexed") {
    return { mode: "gap", banner: false, gapStatus: "not indexed" };
  }

  const fingerprintChanged =
    currentFingerprint !== undefined &&
    currentFingerprint !== null &&
    currentFingerprint !== anchor.fingerprint;
  const staleVerdict = figureVerdict === "stale" || figureVerdict === "broken";

  if (status === "edited" || (status !== "renamed" && staleVerdict && fingerprintChanged)) {
    return {
      mode: "open-with-banner",
      banner: true,
      bannerText: EDITED_SINCE_BANNER_TEXT,
      oldFingerprint: anchor.fingerprint,
      newFingerprint: currentFingerprint ?? "changed",
      anchor,
    };
  }

  const chip = status === "fresh" ? null : status;
  return { mode: "open", banner: false, chip, anchor };
}

/** Deterministic hotspot pin resolver across editions (gate A5). */
export function resolveHotspotPin(anchor: ArtifactAnchor, indexes: readonly SymbolIndex[]): Reanchoring {
  return reanchor(anchor, indexes);
}

/** Helper looking up an element's anchor check status from FigureCheck. */
export function statusForElement(
  element: FigureElement,
  check: FigureCheck,
): { readonly status: AnchorStatus | "unanchored"; readonly elementCheck: ElementCheck | null } {
  if (element.anchor === null) {
    return { status: "unanchored", elementCheck: null };
  }
  const hit = check.elements.find((entry) => entry.id === element.id) ?? null;
  return { status: hit ? hit.status : "fresh", elementCheck: hit };
}

// ------------------------------------------------------------------ deterministic DOM snapshot renderer (A7, SH-G1..SH-G4)

export type ToolkitRenderInput = {
  readonly figure: ArtifactLinkedFigure;
  readonly check: FigureCheck;
  readonly view: FigureView;
  readonly reducedMotion: boolean;
  readonly sourceByPath?: ReadonlyMap<string, string>;
  readonly fingerprintByPath?: ReadonlyMap<string, string>;
  readonly peekElementId?: string | null;
  readonly zoomElementId?: string | null;
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Pure deterministic markup projection mirroring ToolkitShell's rendered DOM.
 * Same index + thresholds -> identical digest -> identical snapshot (A7).
 */
export function renderToolkitMarkup(input: ToolkitRenderInput): string {
  const { figure, check, view, reducedMotion } = input;
  const motionClass: MotionClass = figure.frames[0]?.motion ?? defaultMotionClassForView(view);
  const title = clampWords(figure.title, SCENE_HEADLINE_MAX_WORDS);
  const stage = allocateStage(figure.elements);
  const findings = stage.marks
    .filter((el) => el.role === "finding")
    .map((el) => ({
      id: el.id,
      severity: (el.attributes.severity === "high" || el.attributes.severity === "medium" || el.attributes.severity === "low"
        ? el.attributes.severity
        : "low") as CalloutSeverity,
    }));
  const callouts = allocateCallouts(findings, reducedMotion);
  const beatSet = new Set(callouts.beat);

  const parts: string[] = [];
  parts.push(
    `<section class="toolkit-figure-frame" data-figure-digest="${escapeHtml(figure.digest)}" data-motion-class="${motionClass}" data-verdict="${check.verdict}" data-view="${view}">`,
  );
  parts.push(
    `<header class="toolkit-figure-header"><h2 class="toolkit-figure-title">${escapeHtml(title)}</h2>` +
      `<span class="toolkit-freshness-chip" data-verdict="${check.verdict}">${FRESHNESS_LABELS[check.verdict]}</span></header>`,
  );

  if (view === "cross-repo-blast-radius") {
    parts.push(
      `<div class="toolkit-mark" role="finding" data-kind="unanchored" data-unanchored="true" data-anchor-status="unanchored">No toolkit available for cross-repo-blast-radius</div>`,
    );
  } else {
    parts.push(`<div class="toolkit-stage" data-marks="${stage.marks.length}" data-edges="${stage.edges.length}">`);
    for (const mark of stage.marks) {
      const { status } = statusForElement(mark, check);
      const label = displayMarkLabel(mark);
      if (mark.anchor === null) {
        parts.push(
          `<span class="toolkit-mark" role="finding" data-kind="unanchored" data-unanchored="true" data-anchor-status="unanchored">${escapeHtml(label)}</span>`,
        );
      } else {
        const calloutAttr =
          mark.role === "finding"
            ? ` data-callout-state="${beatSet.has(mark.id) ? "beat" : "still"}"`
            : "";
        parts.push(
          `<button type="button" class="toolkit-mark" data-anchor="${escapeHtml(formatMarkAnchorAttr(mark.anchor))}" data-anchor-status="${status}"${calloutAttr}>${escapeHtml(label)}</button>`,
        );
      }
    }
    if (stage.heldChip) {
      parts.push(
        `<span class="toolkit-held-chip" title="${escapeHtml(stage.heldTitle ?? "")}">${escapeHtml(stage.heldChip)}</span>`,
      );
    }
    parts.push(`</div>`);

    if (figure.frames.length > 0) {
      const frame = figure.frames[0]!;
      const stageCap = formatStageCaption(frame.caption, STAGE_CAPTION_MAX_WORDS);
      parts.push(`<p class="toolkit-stage-caption">${escapeHtml(stageCap)}</p>`);
    }
  }

  if (input.peekElementId) {
    const el = figure.elements.find((item) => item.id === input.peekElementId);
    if (el?.anchor) {
      const { status, elementCheck } = statusForElement(el, check);
      const decision = resolveAnchorOpen({
        anchor: el.anchor,
        status: status === "unanchored" ? "missing" : status,
        figureVerdict: check.verdict,
        currentFingerprint: input.fingerprintByPath?.get(sourceLookupKey(el.anchor)) ?? null,
        candidates: elementCheck?.candidates,
      });
      parts.push(`<div class="toolkit-anchor-peek" data-anchor="${escapeHtml(formatMarkAnchorAttr(el.anchor))}" data-anchor-status="${status}">`);
      if (decision.mode === "open-with-banner") {
        parts.push(
          `<div class="toolkit-edited-banner" role="alert"><strong>${decision.bannerText}</strong><span>${escapeHtml(decision.oldFingerprint)}</span><span>${escapeHtml(decision.newFingerprint)}</span></div>`,
        );
      }
      if (decision.mode === "open" || decision.mode === "open-with-banner") {
        const peek = extractAnchorPeekLines(input.sourceByPath?.get(sourceLookupKey(el.anchor)), el.anchor.lines);
        parts.push(`<pre class="toolkit-code-lines">${escapeHtml(peek.lines.join("\n"))}</pre>`);
        if (peek.overflowLines > 0) {
          parts.push(`<span class="toolkit-peek-overflow">+${peek.overflowLines} lines</span>`);
        }
      } else if (decision.mode === "candidates") {
        parts.push(`<ul class="toolkit-candidates">${decision.candidates.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul>`);
      } else {
        parts.push(`<span class="toolkit-gap">${decision.gapStatus}</span>`);
      }
      parts.push(`</div>`);
    }
  }

  parts.push(`</section>`);
  return parts.join("");
}

export { FIGURE_VIEWS };
