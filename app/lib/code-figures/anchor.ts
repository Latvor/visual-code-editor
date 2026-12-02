// Deterministic re-anchoring and staleness checks for figure anchors.
//
// An anchor records where an element's source was (path, locator, exact span)
// and what it looked like (fingerprint, body fingerprint, and for statements
// and imports the symbol holding them). Given the index of a later edition,
// `reanchor` finds it again by fixed rules, in this order, and never guesses:
//
//   1. Same path and locator, same kind family:
//        same fingerprint, same span        -> fresh
//        same fingerprint, span moved       -> moved
//        fingerprint changed                -> edited (re-anchored, stale)
//      Statements and imports first re-anchor the symbol holding them, then
//      match inside it by fingerprint (the same ordinal wins a tie), then by
//      ordinal and step kind (edited).
//   2. Symbols only, the locator gone:
//        one entry with the same fingerprint anywhere   -> moved (same file) or relocated
//        one entry with the same body fingerprint       -> renamed (or relocated, header edited)
//        one entry with the same name and kind family   -> relocated (content changed, stale)
//   3. Otherwise missing. More than one candidate at the deciding rule is
//      ambiguous; candidates are listed sorted, none is picked.
//
// A repository with no index is unindexed: nothing is known, nothing is moved.

import { byCodePoint } from "../code-canvas/canonical";
import {
  anchorOf,
  editionOf,
  sealFigure,
  type ArtifactAnchor,
  type ArtifactLinkedFigure,
  type FigureEdition,
} from "./figure";
import { fingerprintOf, type EntryKind, type IndexEntry, type IndexFile, type SymbolIndex } from "./symbol-index";

export const ANCHOR_STATUSES = ["fresh", "moved", "renamed", "relocated", "edited", "ambiguous", "missing", "unindexed"] as const;
export type AnchorStatus = (typeof ANCHOR_STATUSES)[number];

export type Reanchoring = {
  status: AnchorStatus;
  /** The anchor at the new edition; null when missing, ambiguous or unindexed. */
  anchor: ArtifactAnchor | null;
  /** True when the anchored source itself changed, so what the figure says about it may no longer hold. */
  stale: boolean;
  /** The refs that tied, sorted, when ambiguous. */
  candidates: string[];
  reason: string;
};

const FAMILY: Record<EntryKind, string> = {
  module: "module",
  class: "class",
  function: "callable",
  method: "callable",
  import: "import",
  statement: "statement",
};
const sameFamily = (a: EntryKind, b: EntryKind) => FAMILY[a] === FAMILY[b];
const sameSpan = (anchor: ArtifactAnchor, entry: IndexEntry) =>
  anchor.lines[0] === entry.lines[0] && anchor.lines[1] === entry.lines[1] && anchor.columns[0] === entry.columns[0] && anchor.columns[1] === entry.columns[1];
const tail = (locator: string) => locator.replace(/~\d+$/, "").split(".").pop() ?? locator;
const where = (anchor: ArtifactAnchor) => `${anchor.path}${anchor.locator ? `#${anchor.locator}` : ""}`;

type Hit = { file: IndexFile; entry: IndexEntry };
const hitRef = (index: SymbolIndex, hit: Hit) => anchorOf(index, hit.file, hit.entry).ref;
const sortHits = (hits: Hit[]) => hits.sort((a, b) => byCodePoint(a.file.path, b.file.path) || byCodePoint(a.entry.locator, b.entry.locator));

function found(index: SymbolIndex, hit: Hit, status: AnchorStatus, stale: boolean, reason: string): Reanchoring {
  return { status, anchor: anchorOf(index, hit.file, hit.entry), stale, candidates: [], reason };
}
function lost(status: "missing" | "ambiguous" | "unindexed", reason: string, candidates: string[] = []): Reanchoring {
  return { status, anchor: null, stale: false, candidates, reason };
}

/** Rule 1 outcome for an entry found at the same path and locator. */
function inPlace(index: SymbolIndex, anchor: ArtifactAnchor, hit: Hit): Reanchoring {
  if (hit.entry.fingerprint !== anchor.fingerprint) return found(index, hit, "edited", true, `${where(anchor)} changed since ${anchor.commit.slice(0, 12)}`);
  if (sameSpan(anchor, hit.entry)) return found(index, hit, "fresh", false, `${where(anchor)} is unchanged`);
  return found(index, hit, "moved", false, `${where(anchor)} moved to lines ${hit.entry.lines[0]}-${hit.entry.lines[1]}`);
}

function everyEntry(index: SymbolIndex, keep: (entry: IndexEntry) => boolean): Hit[] {
  return index.files.flatMap((file) => file.entries.filter(keep).map((entry) => ({ file, entry })));
}

/** One candidate decides; several are ambiguous, unless exactly one sits in the anchor's own file. */
function single(anchor: ArtifactAnchor, hits: Hit[]): Hit | Hit[] | null {
  if (hits.length === 0) return null;
  if (hits.length === 1) return hits[0]!;
  const home = hits.filter((hit) => hit.file.path === anchor.path);
  return home.length === 1 ? home[0]! : sortHits(hits);
}

function reanchorSymbol(index: SymbolIndex, anchor: ArtifactAnchor): Reanchoring {
  const file = index.byPath.get(anchor.path);
  const here = file?.byLocator.get(anchor.locator);
  if (file && here && sameFamily(here.kind, anchor.kind)) return inPlace(index, anchor, { file, entry: here });

  const family = (entry: IndexEntry) => sameFamily(entry.kind, anchor.kind);
  const exact = single(anchor, everyEntry(index, (entry) => family(entry) && entry.fingerprint === anchor.fingerprint));
  if (Array.isArray(exact)) return lost("ambiguous", `${exact.length} copies of ${where(anchor)}`, exact.map((hit) => hitRef(index, hit)));
  if (exact) {
    const status = exact.file.path === anchor.path ? "moved" : "relocated";
    return found(index, exact, status, false, `${where(anchor)} is now ${exact.file.path}#${exact.entry.locator}`);
  }

  if (anchor.bodyFingerprint) {
    const body = single(anchor, everyEntry(index, (entry) => family(entry) && entry.bodyFingerprint === anchor.bodyFingerprint));
    if (Array.isArray(body)) return lost("ambiguous", `${body.length} bodies match ${where(anchor)}`, body.map((hit) => hitRef(index, hit)));
    if (body) {
      const renamed = tail(body.entry.locator) !== tail(anchor.locator);
      return renamed
        ? found(index, body, "renamed", false, `${where(anchor)} was renamed ${body.entry.locator}`)
        : found(index, body, "relocated", true, `${where(anchor)} moved to ${body.file.path} and its signature changed`);
    }
  }

  const named = single(anchor, everyEntry(index, (entry) => family(entry) && entry.locator === anchor.locator));
  if (Array.isArray(named)) return lost("ambiguous", `${named.length} symbols are named ${anchor.locator}`, named.map((hit) => hitRef(index, hit)));
  if (named) return found(index, named, "relocated", true, `${where(anchor)} moved to ${named.file.path} and changed`);
  return lost("missing", `${where(anchor)} is not in ${index.repository} at ${index.commit.slice(0, 12)}`);
}

const ordinalOf = (locator: string) => locator.slice(locator.lastIndexOf("/") + 1);

function reanchorInside(index: SymbolIndex, anchor: ArtifactAnchor): Reanchoring {
  const container = anchor.container!;
  const holder = reanchorSymbol(index, {
    ...anchor,
    locator: container.locator,
    kind: container.kind,
    fingerprint: container.fingerprint,
    bodyFingerprint: container.bodyFingerprint,
    container: null,
  });
  if (!holder.anchor) {
    return holder.status === "ambiguous"
      ? lost("ambiguous", `the symbol holding ${where(anchor)} is ambiguous`, holder.candidates)
      : lost(holder.status === "unindexed" ? "unindexed" : "missing", `${container.locator}, which held ${where(anchor)}, is gone`);
  }
  const file = index.byPath.get(holder.anchor.path)!;
  const prefix = `${holder.anchor.locator}/`;
  const inside = (entry: IndexEntry) =>
    entry.kind === anchor.kind &&
    (anchor.kind === "statement" ? entry.locator.startsWith(prefix) : entry.parent === holder.anchor!.locator);
  const local = file.entries.filter(inside).map((entry) => ({ file, entry }));
  const wantedOrdinal = ordinalOf(anchor.locator);
  const sameOrdinal = (hit: Hit) => (anchor.kind === "statement" ? ordinalOf(hit.entry.locator) === wantedOrdinal : hit.entry.locator === anchor.locator);

  const matches = local.filter((hit) => hit.entry.fingerprint === anchor.fingerprint);
  const pick = matches.length === 1 ? matches[0] : matches.filter(sameOrdinal).length === 1 ? matches.find(sameOrdinal) : undefined;
  if (pick) {
    const unmoved = pick.entry.locator === anchor.locator && pick.file.path === anchor.path && sameSpan(anchor, pick.entry);
    return found(index, pick, unmoved ? "fresh" : "moved", false, unmoved ? `${where(anchor)} is unchanged` : `${where(anchor)} is now ${pick.entry.locator}, lines ${pick.entry.lines[0]}-${pick.entry.lines[1]}`);
  }
  if (matches.length > 1) return lost("ambiguous", `${matches.length} identical statements in ${holder.anchor.locator}`, sortHits(matches).map((hit) => hitRef(index, hit)));

  const counterpart = local.find(sameOrdinal);
  if (counterpart) return found(index, counterpart, "edited", true, `${where(anchor)} changed since ${anchor.commit.slice(0, 12)}`);
  return lost("missing", `${where(anchor)} is no longer in ${holder.anchor.locator}`);
}

function reanchorModule(index: SymbolIndex, anchor: ArtifactAnchor): Reanchoring {
  const file = index.byPath.get(anchor.path);
  const here = file?.byLocator.get("");
  if (file && here) return inPlace(index, anchor, { file, entry: here });
  const copies = everyEntry(index, (entry) => entry.kind === "module" && entry.fingerprint === anchor.fingerprint);
  if (copies.length === 1) return found(index, copies[0]!, "relocated", false, `${anchor.path} is now ${copies[0]!.file.path}`);
  if (copies.length > 1) return lost("ambiguous", `${copies.length} copies of ${anchor.path}`, sortHits(copies).map((hit) => hitRef(index, hit)));
  return lost("missing", `${anchor.path} is not in ${index.repository} at ${index.commit.slice(0, 12)}`);
}

function reanchorImport(index: SymbolIndex, anchor: ArtifactAnchor): Reanchoring {
  if (anchor.container) return reanchorInside(index, anchor);
  const file = index.byPath.get(anchor.path);
  if (!file) return lost("missing", `${anchor.path} is not in ${index.repository} at ${index.commit.slice(0, 12)}`);
  const imports = file.entries.filter((entry) => entry.kind === "import" && entry.parent === "");
  const matches = imports.filter((entry) => entry.fingerprint === anchor.fingerprint);
  const pick = matches.length === 1 ? matches[0] : matches.find((entry) => entry.locator === anchor.locator);
  if (pick) {
    const unmoved = pick.locator === anchor.locator && sameSpan(anchor, pick);
    return found(index, { file, entry: pick }, unmoved ? "fresh" : "moved", false, unmoved ? `${where(anchor)} is unchanged` : `${where(anchor)} moved to line ${pick.lines[0]}`);
  }
  const named = imports.find((entry) => entry.locator === anchor.locator);
  if (named) return found(index, { file, entry: named }, "edited", true, `${where(anchor)} changed since ${anchor.commit.slice(0, 12)}`);
  return lost("missing", `${where(anchor)} is gone`);
}

/** Re-anchor one anchor against the index of its repository among `indexes`. */
export function reanchor(anchor: ArtifactAnchor, indexes: readonly SymbolIndex[]): Reanchoring {
  const index = indexes.find((candidate) => candidate.repository === anchor.repository);
  if (!index) return lost("unindexed", `no index of ${anchor.repository} is loaded`);
  if (anchor.kind === "module") return reanchorModule(index, anchor);
  if (anchor.kind === "import") return reanchorImport(index, anchor);
  if (anchor.kind === "statement") {
    if (!anchor.container) return lost("missing", `${where(anchor)} names no symbol to look inside`);
    return reanchorInside(index, anchor);
  }
  return reanchorSymbol(index, anchor);
}

/**
 * Does the index's text still read what the anchor says? Recomputes the
 * fingerprint from the file's text at the anchor's span; null when the index
 * carries no text for the file.
 */
export function verifyAnchorText(anchor: ArtifactAnchor, index: SymbolIndex): boolean | null {
  const text = index.byPath.get(anchor.path)?.text;
  if (index.repository !== anchor.repository || text === null || text === undefined) return null;
  return fingerprintOf(text, anchor.lines, anchor.columns) === anchor.fingerprint;
}

// ------------------------------------------------------------------ whole figures

export const FIGURE_VERDICTS = ["current", "reanchored", "unknown", "stale", "broken"] as const;
export type FigureVerdict = (typeof FIGURE_VERDICTS)[number];

export type ElementCheck = { id: string; label: string; status: AnchorStatus; stale: boolean; from: string; to: string | null; reason: string; candidates: string[] };

export type FigureCheck = {
  verdict: FigureVerdict;
  counts: Record<AnchorStatus, number>;
  /** Anchored elements only, sorted by id. */
  elements: ElementCheck[];
};

function verdictOf(checks: readonly ElementCheck[]): FigureVerdict {
  if (checks.some((check) => check.status === "missing" || check.status === "ambiguous")) return "broken";
  if (checks.some((check) => check.stale)) return "stale";
  if (checks.some((check) => check.status === "unindexed")) return "unknown";
  if (checks.some((check) => check.status !== "fresh")) return "reanchored";
  return "current";
}

function emptyCounts(): Record<AnchorStatus, number> {
  return Object.fromEntries(ANCHOR_STATUSES.map((status) => [status, 0])) as Record<AnchorStatus, number>;
}

function checkElements(figure: ArtifactLinkedFigure, indexes: readonly SymbolIndex[]) {
  return figure.elements
    .filter((element) => element.anchor !== null)
    .map((element) => ({ element, result: reanchor(element.anchor!, indexes) }));
}

/** Check every anchored element of a figure against later indexes. */
export function checkFigure(figure: ArtifactLinkedFigure, indexes: readonly SymbolIndex[]): FigureCheck {
  const counts = emptyCounts();
  const elements: ElementCheck[] = checkElements(figure, indexes).map(({ element, result }) => {
    counts[result.status] += 1;
    return {
      id: element.id,
      label: element.label,
      status: result.status,
      stale: result.stale,
      from: element.anchor!.ref,
      to: result.anchor?.ref ?? null,
      reason: result.reason,
      candidates: result.candidates,
    };
  });
  return { verdict: verdictOf(elements), counts, elements };
}

/**
 * Re-anchor a whole figure: each element found again takes its new anchor; a
 * missing, ambiguous or unindexed one keeps its old anchor, so it keeps
 * reading as such. Editions follow the anchors. Ids, labels and attributes are
 * left exactly as drawn, so applying it twice gives the same bytes as once.
 */
export function reanchorFigure(
  figure: ArtifactLinkedFigure,
  indexes: readonly SymbolIndex[],
): { figure: ArtifactLinkedFigure; check: FigureCheck } {
  const check = checkFigure(figure, indexes);
  const results = new Map(checkElements(figure, indexes).map(({ element, result }) => [element.id, result]));
  const elements = figure.elements.map((element) => {
    const anchor = results.get(element.id)?.anchor;
    return anchor ? { ...element, anchor } : element;
  });
  const known = new Map<string, FigureEdition>();
  for (const edition of figure.editions) known.set(`${edition.repository}@${edition.commit}`, edition);
  for (const index of indexes) known.set(`${index.repository}@${index.commit}`, editionOf(index));
  const used = new Set(elements.flatMap((element) => (element.anchor ? [`${element.anchor.repository}@${element.anchor.commit}`] : [])));
  const editions = [...known.entries()].filter(([key]) => used.has(key)).map(([, edition]) => edition);
  // A figure with no anchors at all keeps the editions it was drawn from.
  const { digest: _old, ...unsealed } = figure;
  return { figure: sealFigure({ ...unsealed, elements, editions: used.size === 0 ? figure.editions : editions }), check };
}
