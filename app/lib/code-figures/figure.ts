// `ArtifactLinkedFigure/v1`: a presentation figure whose every drawn element
// can carry the exact source it stands for.
//
//   { format: "ArtifactLinkedFigure/v1", view, title, subject,
//     editions[{ repository, commit, index }], elements[], frames[], notes[], digest }
//
// An element is a region, node, edge, step or finding. `parent` nests it (the
// figure's own zoom-out chain), `from`/`to` join an edge, and `anchor` ties it
// to one entry of a `code-symbol-index/1`: repository, commit, path, locator,
// AST kind, exact lines and columns, and the fingerprints that let a later
// edition re-anchor it deterministically (see `anchor.ts`). An element with no
// source behind it (a capability, a boundary, a summary) has a null anchor, so
// a missing mapping shows instead of being guessed.
//
// Element ids are commit-independent (`kind:repository:path#locator`), so a
// re-anchored figure keeps its ids. Elements sort by id, editions by repository,
// notes by text, and `digest` is SHA-256 over the canonical JSON of everything
// else: the same inputs always produce the same bytes.

import { byCodePoint, canonicalJson, sha256Hex } from "../code-canvas/canonical";
import { ENTRY_KINDS, entryKey, symbolOf, type Columns, type EntryKind, type IndexEntry, type IndexFile, type Lines, type SymbolIndex } from "./symbol-index";

export const FIGURE_FORMAT = "ArtifactLinkedFigure/v1";

export const FIGURE_VIEWS = [
  "architecture-boundary-atlas",
  "capability-code-bridge",
  "algorithm-dataflow-walkthrough",
  "architectural-smell-lens",
  "cross-repo-blast-radius",
] as const;
export type FigureView = (typeof FIGURE_VIEWS)[number];

export const FIGURE_ROLES = ["region", "node", "edge", "step", "finding"] as const;
export type FigureRole = (typeof FIGURE_ROLES)[number];

/** Where an element's source lives, exactly, and what it looked like when anchored. */
export type ArtifactAnchor = {
  repository: string;
  commit: string;
  path: string;
  /** The index locator: "" for the module, "Stock.add", "import:m", "f/step:3". */
  locator: string;
  kind: EntryKind;
  /** The nearest enclosing class, function or method; null at module level. */
  symbol: string | null;
  lines: Lines;
  columns: Columns;
  fingerprint: string;
  bodyFingerprint: string | null;
  /** For statements and imports: the symbol they sit in, so they re-anchor inside it. */
  container: { locator: string; kind: EntryKind; fingerprint: string; bodyFingerprint: string | null } | null;
  /** `code:repository:path[#locator]@commit`, the same shape as the editor's native information refs. */
  ref: string;
};

export type AttributeValue = string | number | boolean | null;

export type FigureElement = {
  id: string;
  role: FigureRole;
  kind: string;
  label: string;
  parent: string | null;
  from: string | null;
  to: string | null;
  anchor: ArtifactAnchor | null;
  attributes: Record<string, AttributeValue>;
};

export const MOTION_CLASSES = ["settle", "callout-beat", "narrated-frame"] as const;
export type MotionClass = (typeof MOTION_CLASSES)[number];

/** Motion budgets enforced across every codebase toolkit view (gates A3, SH-G2). */
export const MOTION_BUDGETS = {
  settle: { maxMs: 220, iterations: 1 },
  "callout-beat": { beatMs: 480, settleMs: 220, maxMs: 700, iterations: 1, concurrencyMax: 5 },
  "narrated-frame": { frameMinMs: 1400, framePerFlowMs: 200, frameMaxMs: 2600, pausable: true },
  reducedMotionMs: 0,
} as const;

export const STAGE_CAPTION_MAX_WORDS = 12;
export const SCENE_HEADLINE_MAX_WORDS = 8;
export const REGION_LABEL_MAX_WORDS = 4;

/** Default motion class for each figure view. */
export function defaultMotionClassForView(view: FigureView): MotionClass {
  if (view === "algorithm-dataflow-walkthrough") return "narrated-frame";
  if (view === "architectural-smell-lens") return "callout-beat";
  return "settle";
}

/** Clamp a stage caption to at most `maxWords` whitespace words, appending U+2026 when truncated. */
export function formatStageCaption(fullCaption: string, maxWords = STAGE_CAPTION_MAX_WORDS): string {
  const words = fullCaption.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(" ");
  return `${words.slice(0, maxWords).join(" ")}\u2026`;
}

/** Clamp a headline or region label to its word budget. */
export function clampWords(raw: string, maxWords: number): string {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(" ");
  return `${words.slice(0, maxWords).join(" ")}\u2026`;
}

/** One beat of an animated figure: what it brings into focus and what lights with it. */
export type FigureFrame = {
  index: number;
  focus: string;
  highlight: string[];
  caption: string;
  durationMs: number;
  /** Motion class governing this frame's animation budget. */
  motion?: MotionClass;
  /** Full untruncated caption for SourceZoom header when `caption` is clamped for stage display. */
  fullCaption?: string;
};

export type FigureEdition = { repository: string; commit: string; index: string };

export type ArtifactLinkedFigure = {
  format: typeof FIGURE_FORMAT;
  view: FigureView;
  title: string;
  subject: string;
  editions: FigureEdition[];
  elements: FigureElement[];
  frames: FigureFrame[];
  notes: string[];
  digest: string;
};

export type FigureDraft = Omit<ArtifactLinkedFigure, "format" | "digest" | "frames" | "notes"> & {
  frames?: FigureFrame[];
  notes?: string[];
};

export const VIEW_TITLES: Record<FigureView, string> = {
  "architecture-boundary-atlas": "Architecture & Boundary Atlas",
  "capability-code-bridge": "Capability-to-Code Bridge",
  "algorithm-dataflow-walkthrough": "Algorithm & Dataflow Walkthrough",
  "architectural-smell-lens": "Architectural Smell & Misplacement Lens",
  "cross-repo-blast-radius": "Cross-Repo Impact & Blast-Radius Slice",
};

// ------------------------------------------------------------------ anchors

export function anchorRef(repository: string, path: string, locator: string, commit: string): string {
  return `code:${entryKey(repository, path, locator)}@${commit}`;
}

/** The anchor of one index entry, at the index's commit. */
export function anchorOf(index: SymbolIndex, file: IndexFile, entry: IndexEntry): ArtifactAnchor {
  const symbol = symbolOf(file, entry);
  const holder = entry.kind === "statement" || entry.kind === "import" ? symbol : null;
  return {
    repository: index.repository,
    commit: index.commit,
    path: file.path,
    locator: entry.locator,
    kind: entry.kind,
    symbol: symbol?.locator ?? null,
    lines: [...entry.lines],
    columns: [...entry.columns],
    fingerprint: entry.fingerprint,
    bodyFingerprint: entry.bodyFingerprint ?? null,
    container: holder
      ? { locator: holder.locator, kind: holder.kind, fingerprint: holder.fingerprint, bodyFingerprint: holder.bodyFingerprint ?? null }
      : null,
    ref: anchorRef(index.repository, file.path, entry.locator, index.commit),
  };
}

/** The index edition a figure was drawn from. */
export function editionOf(index: SymbolIndex): FigureEdition {
  return { repository: index.repository, commit: index.commit, index: index.digest };
}

// ------------------------------------------------------------------ finalising

function rounded(value: AttributeValue): AttributeValue {
  if (typeof value !== "number") return value;
  if (!Number.isFinite(value)) throw new Error("figure attributes hold finite numbers only");
  return Math.round(value * 1000) / 1000;
}

function cleanElement(element: FigureElement): FigureElement {
  const attributes: Record<string, AttributeValue> = {};
  for (const key of Object.keys(element.attributes).sort(byCodePoint)) attributes[key] = rounded(element.attributes[key]!);
  return { ...element, attributes };
}

/** Structural problems in a figure's elements and frames; empty when sound. */
export function figureProblems(figure: Pick<ArtifactLinkedFigure, "elements" | "frames">): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const element of figure.elements) {
    if (ids.has(element.id)) problems.push(`repeated element ${element.id}`);
    ids.add(element.id);
  }
  for (const element of figure.elements) {
    if (element.parent !== null && !ids.has(element.parent)) problems.push(`${element.id} has a missing parent`);
    if (element.role === "edge" && (element.from === null || element.to === null)) problems.push(`edge ${element.id} is not joined`);
    for (const end of [element.from, element.to]) if (end !== null && !ids.has(end)) problems.push(`${element.id} joins a missing element`);
  }
  const parents = new Map(figure.elements.map((element) => [element.id, element.parent]));
  for (const element of figure.elements) {
    const seen = new Set<string>();
    let at: string | null = element.id;
    while (at !== null) {
      if (seen.has(at)) {
        problems.push(`${element.id} sits in a parent loop`);
        break;
      }
      seen.add(at);
      at = parents.get(at) ?? null;
    }
  }
  figure.frames.forEach((frame, i) => {
    if (frame.index !== i) problems.push(`frame ${i} is out of order`);
    for (const id of [frame.focus, ...frame.highlight]) if (!ids.has(id)) problems.push(`frame ${i} names a missing element`);
  });
  return problems;
}

/** Everything but the digest, in canonical order. */
function body(figure: Omit<ArtifactLinkedFigure, "digest">): Omit<ArtifactLinkedFigure, "digest"> {
  return {
    format: FIGURE_FORMAT,
    view: figure.view,
    title: figure.title,
    subject: figure.subject,
    editions: [...figure.editions].sort((a, b) => byCodePoint(a.repository, b.repository) || byCodePoint(a.commit, b.commit)),
    elements: figure.elements.map(cleanElement).sort((a, b) => byCodePoint(a.id, b.id)),
    frames: figure.frames.map((frame) => {
      const normalized: FigureFrame = {
        index: frame.index,
        focus: frame.focus,
        highlight: [...new Set(frame.highlight)].sort(byCodePoint),
        caption: frame.caption,
        durationMs: frame.durationMs,
      };
      if (frame.motion !== undefined) normalized.motion = frame.motion;
      if (frame.fullCaption !== undefined) normalized.fullCaption = frame.fullCaption;
      return normalized;
    }),
    notes: [...new Set(figure.notes)].sort(byCodePoint),
  };
}

export function figureDigest(figure: Omit<ArtifactLinkedFigure, "digest">): string {
  return sha256Hex(canonicalJson(body(figure)));
}

/** Put a figure in canonical order, check it and compute its digest; throws when it is unsound. */
export function sealFigure(figure: Omit<ArtifactLinkedFigure, "digest">): ArtifactLinkedFigure {
  const sealed = body(figure);
  const problems = figureProblems(sealed);
  if (problems.length > 0) throw new Error(`unsound figure: ${problems.slice(0, 5).join("; ")}`);
  return { ...sealed, digest: sha256Hex(canonicalJson(sealed)) };
}

/** Sort, check and seal a drawn figure. A builder that draws an unsound figure is a bug, so this throws. */
export function finalizeFigure(draft: FigureDraft): ArtifactLinkedFigure {
  return sealFigure({ ...draft, format: FIGURE_FORMAT, frames: draft.frames ?? [], notes: draft.notes ?? [] });
}

// ------------------------------------------------------------------ reading

export type FigureRead = { ok: true; figure: ArtifactLinkedFigure } | { ok: false; reason: string };

class Refused extends Error {}
const refuse = (reason: string): never => {
  throw new Refused(reason);
};
type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => value !== null && typeof value === "object" && !Array.isArray(value);

function closed(value: unknown, keys: readonly string[], label: string): Json {
  if (!isRecord(value)) return refuse(`${label} is not an object`);
  const own = Object.keys(value);
  if (own.length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) refuse(`${label} has missing or unknown fields`);
  return value;
}
const text = (value: unknown, label: string): string => (typeof value === "string" ? value : refuse(`${label} is not text`));
const nullable = (value: unknown, label: string): string | null => (value === null ? null : text(value, label));
function pair(value: unknown, label: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2 || !value.every((n) => Number.isInteger(n) && n >= 1)) return refuse(`${label} is not a pair`);
  return [value[0] as number, value[1] as number];
}

const ANCHOR_KEYS = ["repository", "commit", "path", "locator", "kind", "symbol", "lines", "columns", "fingerprint", "bodyFingerprint", "container", "ref"] as const;
const ELEMENT_KEYS = ["id", "role", "kind", "label", "parent", "from", "to", "anchor", "attributes"] as const;
const FIGURE_KEYS = ["format", "view", "title", "subject", "editions", "elements", "frames", "notes", "digest"] as const;

function readAnchor(value: unknown, label: string): ArtifactAnchor | null {
  if (value === null) return null;
  const raw = closed(value, ANCHOR_KEYS, label);
  const kind = raw.kind as EntryKind;
  if (!ENTRY_KINDS.includes(kind)) refuse(`${label} kind is unknown`);
  let container: ArtifactAnchor["container"] = null;
  if (raw.container !== null) {
    const held = closed(raw.container, ["locator", "kind", "fingerprint", "bodyFingerprint"], `${label} container`);
    if (!ENTRY_KINDS.includes(held.kind as EntryKind)) refuse(`${label} container kind is unknown`);
    container = {
      locator: text(held.locator, `${label} container`),
      kind: held.kind as EntryKind,
      fingerprint: text(held.fingerprint, `${label} container`),
      bodyFingerprint: nullable(held.bodyFingerprint, `${label} container`),
    };
  }
  const anchor: ArtifactAnchor = {
    repository: text(raw.repository, `${label} repository`),
    commit: text(raw.commit, `${label} commit`),
    path: text(raw.path, `${label} path`),
    locator: text(raw.locator, `${label} locator`),
    kind,
    symbol: nullable(raw.symbol, `${label} symbol`),
    lines: pair(raw.lines, `${label} lines`),
    columns: pair(raw.columns, `${label} columns`),
    fingerprint: text(raw.fingerprint, `${label} fingerprint`),
    bodyFingerprint: nullable(raw.bodyFingerprint, `${label} bodyFingerprint`),
    container,
    ref: text(raw.ref, `${label} ref`),
  };
  if (anchor.ref !== anchorRef(anchor.repository, anchor.path, anchor.locator, anchor.commit)) refuse(`${label} ref does not name its anchor`);
  return anchor;
}

function readAttributes(value: unknown, label: string): Record<string, AttributeValue> {
  if (!isRecord(value)) return refuse(`${label} attributes is not an object`);
  for (const [key, item] of Object.entries(value)) {
    const ok = item === null || typeof item === "string" || typeof item === "boolean" || (typeof item === "number" && Number.isFinite(item));
    if (!ok) refuse(`${label} attribute ${key} is not a plain value`);
  }
  return value as Record<string, AttributeValue>;
}

function readElement(value: unknown, at: number): FigureElement {
  const label = `element ${at}`;
  const raw = closed(value, ELEMENT_KEYS, label);
  if (!FIGURE_ROLES.includes(raw.role as FigureRole)) refuse(`${label} role is unknown`);
  return {
    id: text(raw.id, `${label} id`),
    role: raw.role as FigureRole,
    kind: text(raw.kind, `${label} kind`),
    label: text(raw.label, `${label} label`),
    parent: nullable(raw.parent, `${label} parent`),
    from: nullable(raw.from, `${label} from`),
    to: nullable(raw.to, `${label} to`),
    anchor: readAnchor(raw.anchor, `${label} anchor`),
    attributes: readAttributes(raw.attributes, label),
  };
}

const FRAME_REQUIRED_KEYS = ["index", "focus", "highlight", "caption", "durationMs"] as const;
const FRAME_OPTIONAL_KEYS = new Set(["motion", "fullCaption"]);

function readFrame(value: unknown, at: number): FigureFrame {
  if (!isRecord(value)) return refuse(`frame ${at} is not an object`);
  const own = Object.keys(value);
  for (const req of FRAME_REQUIRED_KEYS) {
    if (!Object.hasOwn(value, req)) refuse(`frame ${at} has missing or unknown fields`);
  }
  for (const key of own) {
    if (!FRAME_REQUIRED_KEYS.includes(key as (typeof FRAME_REQUIRED_KEYS)[number]) && !FRAME_OPTIONAL_KEYS.has(key)) {
      refuse(`frame ${at} has missing or unknown fields`);
    }
  }
  if (!Number.isInteger(value.index) || !Number.isInteger(value.durationMs) || (value.durationMs as number) < 0) {
    refuse(`frame ${at} has bad numbers`);
  }
  if (!Array.isArray(value.highlight)) refuse(`frame ${at} highlight is not a list`);
  const frame: FigureFrame = {
    index: value.index as number,
    focus: text(value.focus, `frame ${at} focus`),
    highlight: (value.highlight as unknown[]).map((id) => text(id, `frame ${at} highlight`)),
    caption: text(value.caption, `frame ${at} caption`),
    durationMs: value.durationMs as number,
  };
  if (Object.hasOwn(value, "motion") && value.motion !== undefined) {
    if (!MOTION_CLASSES.includes(value.motion as MotionClass)) refuse(`frame ${at} motion is unknown`);
    frame.motion = value.motion as MotionClass;
  }
  if (Object.hasOwn(value, "fullCaption") && value.fullCaption !== undefined) {
    frame.fullCaption = text(value.fullCaption, `frame ${at} fullCaption`);
  }
  return frame;
}

/**
 * Read an emitted figure, refusing it whole when a field is missing or unknown,
 * an anchor's ref does not name it, the structure is unsound, or the digest
 * does not match: a figure that was edited by hand is not the figure it claims.
 */
export function readFigure(value: unknown): FigureRead {
  try {
    const raw = closed(value, FIGURE_KEYS, "figure");
    if (raw.format !== FIGURE_FORMAT) refuse(`not ${FIGURE_FORMAT}`);
    if (!FIGURE_VIEWS.includes(raw.view as FigureView)) refuse("unknown view");
    if (!Array.isArray(raw.editions) || !Array.isArray(raw.elements) || !Array.isArray(raw.frames) || !Array.isArray(raw.notes)) {
      refuse("figure lists are not lists");
    }
    const figure: ArtifactLinkedFigure = {
      format: FIGURE_FORMAT,
      view: raw.view as FigureView,
      title: text(raw.title, "title"),
      subject: text(raw.subject, "subject"),
      editions: (raw.editions as unknown[]).map((edition, i) => {
        const item = closed(edition, ["repository", "commit", "index"], `edition ${i}`);
        return { repository: text(item.repository, "edition"), commit: text(item.commit, "edition"), index: text(item.index, "edition") };
      }),
      elements: (raw.elements as unknown[]).map(readElement),
      frames: (raw.frames as unknown[]).map(readFrame),
      notes: (raw.notes as unknown[]).map((note) => text(note, "note")),
      digest: text(raw.digest, "digest"),
    };
    const problems = figureProblems(figure);
    if (problems.length > 0) refuse(problems[0]!);
    const { digest, ...rest } = figure;
    if (canonicalJson(body(rest)) !== canonicalJson(rest)) refuse("figure is not in canonical order");
    if (figureDigest(rest) !== digest) refuse("digest does not match the figure");
    return { ok: true, figure };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, reason: error.message };
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** The element with an id, from a figure's sorted list. */
export function elementById(figure: ArtifactLinkedFigure): ReadonlyMap<string, FigureElement> {
  return new Map(figure.elements.map((element) => [element.id, element]));
}
