// Reader for `code-symbol-index/1`: the exact AST symbols of one repository at
// one commit, as a language extractor wrote them (the Python one ships in
// `visual_code_editor.symbols`).
//
//   { format, repository, commit, extractor, provides[], files[], digest }
//   file  = { path, language, module, sha256, text | null, entries[], error? }
//   entry = { locator, kind, lines [start, end], columns [start, endExclusive],
//             fingerprint, parent, ...kind-specific fields }
//
// Lines are 1-based and inclusive; columns are 1-based Unicode code points, the
// end column exclusive. A locator names an entry inside its file: "" is the
// module itself, "Stock.add" a method, "import:inventory.storage" an import,
// "reorder_quantity/step:3.1" a statement inside a function and
// "reorder_quantity/entry" its signature. A fingerprint is SHA-256 over the
// span's text with trailing blanks dropped and the common indentation of its
// later lines removed, so a moved or re-indented symbol keeps its fingerprint.
//
// The index is refused whole when it is malformed or its digest (SHA-256 of
// its canonical JSON without `digest`) does not match: a partly read index
// would anchor figures to code nobody measured.

import { byCodePoint, canonicalJson, sha256Hex } from "../code-canvas/canonical";

export const SYMBOL_INDEX_FORMAT = "code-symbol-index/1";

export const ENTRY_KINDS = ["module", "class", "function", "method", "import", "statement"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
/** Kinds that name a symbol a reader can call or construct. */
export const SYMBOL_KINDS: readonly EntryKind[] = ["class", "function", "method"];

export type Lines = [number, number];
export type Columns = [number, number];

export type CallSite = { name: string; lines: Lines; columns: Columns };
export type Binding = { local: string; target: string };
export type StepInfo = {
  ordinal: string;
  kind: string;
  /** Which block of its parent the statement sits in: entry, body, orelse, handler:<k>, finally, case:<k>. */
  block: string;
  defines: string[];
  uses: string[];
  calls: string[];
};

export type IndexEntry = {
  locator: string;
  kind: EntryKind;
  lines: Lines;
  columns: Columns;
  fingerprint: string;
  parent: string | null;
  /** Symbols: a test the extractor recognised by its language's conventions. */
  test?: boolean;
  /** Symbols: the fingerprint of the body alone, which survives a rename. */
  bodyFingerprint?: string;
  calls?: CallSite[];
  params?: string[];
  /** Imports: the absolute module named, and the names it binds. */
  module?: string;
  bindings?: Binding[];
  star?: boolean;
  step?: StepInfo;
};

export type IndexFile = {
  path: string;
  language: string;
  module: string;
  sha256: string;
  text: string | null;
  error: string | null;
  entries: IndexEntry[];
  byLocator: ReadonlyMap<string, IndexEntry>;
};

export type SymbolIndex = {
  repository: string;
  commit: string;
  extractor: string;
  provides: string[];
  files: IndexFile[];
  digest: string;
  byPath: ReadonlyMap<string, IndexFile>;
};

export type SymbolIndexRead = { ok: true; index: SymbolIndex } | { ok: false; reason: string };

const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HEX64 = /^[0-9a-f]{64}$/;

class Refused extends Error {}
const refuse = (reason: string): never => {
  throw new Refused(reason);
};

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => value !== null && typeof value === "object" && !Array.isArray(value);
const word = (value: unknown, label: string): string =>
  typeof value === "string" ? value : refuse(`${label} is not text`);

function pair(value: unknown, label: string, columns: boolean): [number, number] {
  if (!Array.isArray(value) || value.length !== 2 || !value.every((n) => Number.isInteger(n) && n >= 1)) {
    return refuse(`${label} is not a 1-based pair`);
  }
  const [a, b] = value as [number, number];
  if (!columns && b < a) refuse(`${label} ends before it starts`);
  return [a, b];
}

function words(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) return refuse(`${label} is not a list`);
  return value.map((item) => word(item, label));
}

function readEntry(value: unknown, label: string): IndexEntry {
  if (!isRecord(value)) return refuse(`${label} is not an object`);
  const kind = value.kind as EntryKind;
  if (!ENTRY_KINDS.includes(kind)) refuse(`${label} has unknown kind`);
  const fingerprint = word(value.fingerprint, `${label} fingerprint`);
  if (!HEX64.test(fingerprint)) refuse(`${label} fingerprint is not SHA-256`);
  const lines = pair(value.lines, `${label} lines`, false);
  const columns = pair(value.columns, `${label} columns`, true);
  if (lines[0] === lines[1] && columns[1] < columns[0]) refuse(`${label} columns end before they start`);
  const entry: IndexEntry = {
    locator: word(value.locator, `${label} locator`),
    kind,
    lines,
    columns,
    fingerprint,
    parent: value.parent === null ? null : word(value.parent, `${label} parent`),
  };
  if (typeof value.test === "boolean") entry.test = value.test;
  if (value.bodyFingerprint !== undefined && value.bodyFingerprint !== null) {
    const body = word(value.bodyFingerprint, `${label} bodyFingerprint`);
    if (!HEX64.test(body)) refuse(`${label} bodyFingerprint is not SHA-256`);
    entry.bodyFingerprint = body;
  }
  if (value.calls !== undefined) {
    if (!Array.isArray(value.calls)) refuse(`${label} calls is not a list`);
    entry.calls = (value.calls as unknown[]).map((call, i) => {
      if (!isRecord(call)) return refuse(`${label} call ${i} is not an object`);
      return {
        name: word(call.name, `${label} call name`),
        lines: pair(call.lines, `${label} call lines`, false),
        columns: pair(call.columns, `${label} call columns`, true),
      };
    });
  }
  if (value.params !== undefined) entry.params = words(value.params, `${label} params`);
  if (kind === "import") {
    entry.module = word(value.module, `${label} module`);
    if (!Array.isArray(value.bindings)) refuse(`${label} bindings is not a list`);
    entry.bindings = (value.bindings as unknown[]).map((binding) => {
      if (!isRecord(binding)) return refuse(`${label} binding is not an object`);
      return { local: word(binding.local, `${label} binding`), target: word(binding.target, `${label} binding`) };
    });
    entry.star = value.star === true;
  }
  if (value.step !== undefined) {
    const step = value.step;
    if (!isRecord(step)) return refuse(`${label} step is not an object`);
    entry.step = {
      ordinal: word(step.ordinal, `${label} ordinal`),
      kind: word(step.kind, `${label} step kind`),
      block: typeof step.block === "string" ? step.block : step.ordinal === "entry" ? "entry" : "body",
      defines: words(step.defines, `${label} defines`),
      uses: words(step.uses, `${label} uses`),
      calls: words(step.calls, `${label} step calls`),
    };
  }
  return entry;
}

function readFile(value: unknown, at: number): IndexFile {
  const label = `file ${at}`;
  if (!isRecord(value)) return refuse(`${label} is not an object`);
  const path = word(value.path, `${label} path`);
  if (path.length === 0 || path.startsWith("/") || path.includes("\\") || path.split("/").includes("..")) {
    refuse(`${label} path is not repository-relative`);
  }
  const sha256 = word(value.sha256, `${label} sha256`);
  if (!HEX64.test(sha256)) refuse(`${label} sha256 is not SHA-256`);
  if (!Array.isArray(value.entries)) refuse(`${label} entries is not a list`);
  const entries = (value.entries as unknown[]).map((entry, i) => readEntry(entry, `${path} entry ${i}`));
  const byLocator = new Map<string, IndexEntry>();
  for (const entry of entries) {
    if (byLocator.has(entry.locator)) refuse(`${path} repeats locator ${JSON.stringify(entry.locator)}`);
    byLocator.set(entry.locator, entry);
  }
  for (const entry of entries) {
    if (entry.parent !== null && !byLocator.has(entry.parent)) refuse(`${path} ${entry.locator} names a missing parent`);
  }
  return {
    path,
    language: word(value.language, `${label} language`),
    module: word(value.module, `${label} module`),
    sha256,
    text: value.text === null || value.text === undefined ? null : word(value.text, `${label} text`),
    error: typeof value.error === "string" ? value.error : null,
    entries,
    byLocator,
  };
}

/** Read one index, refusing it whole when anything is malformed or its digest does not match. */
export function readSymbolIndex(value: unknown): SymbolIndexRead {
  try {
    if (!isRecord(value) || value.format !== SYMBOL_INDEX_FORMAT) refuse(`not ${SYMBOL_INDEX_FORMAT}`);
    const raw = value as Json;
    const repository = word(raw.repository, "repository");
    if (!REPOSITORY.test(repository)) refuse("invalid repository");
    const commit = word(raw.commit, "commit");
    if (!COMMIT.test(commit)) refuse("commit is not a full hex commit");
    const digest = word(raw.digest, "digest");
    const { digest: _omit, ...body } = raw;
    if (sha256Hex(canonicalJson(body)) !== digest) refuse("digest does not match the index");
    if (!Array.isArray(raw.files)) refuse("files is not a list");
    const files = (raw.files as unknown[]).map(readFile);
    const byPath = new Map<string, IndexFile>();
    for (const file of files) {
      if (byPath.has(file.path)) refuse(`repeats path ${file.path}`);
      byPath.set(file.path, file);
    }
    return {
      ok: true,
      index: {
        repository,
        commit,
        extractor: word(raw.extractor, "extractor"),
        provides: words(raw.provides ?? [], "provides"),
        files: [...files].sort((a, b) => byCodePoint(a.path, b.path)),
        digest,
        byPath,
      },
    };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, reason: error.message };
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

// ------------------------------------------------------------------ fingerprints

const codePoints = (line: string) => Array.from(line);

/**
 * The exact text a span covers in a file's normalised text, or null when the
 * span falls outside it. Columns count code points, not UTF-16 units.
 */
export function spanText(text: string, lines: Lines, columns: Columns): string | null {
  const rows = text.split("\n");
  const [l1, l2] = lines;
  const [c1, c2] = columns;
  if (l1 < 1 || l2 > rows.length || l2 < l1) return null;
  if (l1 === l2) return codePoints(rows[l1 - 1]!).slice(c1 - 1, c2 - 1).join("");
  const first = codePoints(rows[l1 - 1]!).slice(c1 - 1).join("");
  const last = codePoints(rows[l2 - 1]!).slice(0, c2 - 1).join("");
  return [first, ...rows.slice(l1, l2 - 1), last].join("\n");
}

/** Drop trailing blanks and the common indentation of every line after the first. */
export function normaliseSpan(span: string): string {
  const rows = span.split("\n").map((row) => row.replace(/[ \t]+$/, ""));
  const rest = rows.slice(1).filter((row) => row.length > 0);
  const indent = rest.length === 0 ? 0 : Math.min(...rest.map((row) => row.length - row.replace(/^[ \t]+/, "").length));
  return rows.map((row, i) => (i === 0 || row.length === 0 ? row : row.slice(indent))).join("\n");
}

/** The extractor's fingerprint of a span, recomputed from text; null when the span is outside it. */
export function fingerprintOf(text: string, lines: Lines, columns: Columns): string | null {
  const span = spanText(text, lines, columns);
  return span === null ? null : sha256Hex(normaliseSpan(span));
}

// ------------------------------------------------------------------ lookups

/** `repository:path#locator`, commit-independent; the module entry is `repository:path`. */
export function entryKey(repository: string, path: string, locator: string): string {
  return locator ? `${repository}:${path}#${locator}` : `${repository}:${path}`;
}

/** The enclosing named symbol (class, function or method) of an entry, itself when it is one. */
export function symbolOf(file: IndexFile, entry: IndexEntry): IndexEntry | null {
  let at: IndexEntry | undefined = entry;
  while (at) {
    if (SYMBOL_KINDS.includes(at.kind)) return at;
    at = at.parent === null ? undefined : file.byLocator.get(at.parent);
  }
  return null;
}

/** The entries above one, nearest first. */
export function ancestorsOf(file: IndexFile, entry: IndexEntry): IndexEntry[] {
  const chain: IndexEntry[] = [];
  let parent = entry.parent === null ? undefined : file.byLocator.get(entry.parent);
  while (parent) {
    chain.push(parent);
    parent = parent.parent === null ? undefined : file.byLocator.get(parent.parent);
  }
  return chain;
}

/** Does a span contain a line (and, when given, a column on it)? */
export function spanContains(lines: Lines, columns: Columns, line: number, column?: number): boolean {
  if (line < lines[0] || line > lines[1]) return false;
  if (column === undefined) return true;
  if (line === lines[0] && column < columns[0]) return false;
  if (line === lines[1] && column >= columns[1]) return false;
  return true;
}

/** Span size for innermost-first ordering: lines first, then columns on one line. */
export function spanSize(lines: Lines, columns: Columns): number {
  const height = lines[1] - lines[0];
  return height * 100_000 + (height === 0 ? columns[1] - columns[0] : 0);
}

/**
 * Source-side zoom: every entry of a file that covers a line (and column),
 * innermost first. Imports and statements count; ties fall to the locator.
 */
export function entriesAt(file: IndexFile, line: number, column?: number): IndexEntry[] {
  return file.entries
    .filter((entry) => spanContains(entry.lines, entry.columns, line, column))
    .sort((a, b) => spanSize(a.lines, a.columns) - spanSize(b.lines, b.columns) || byCodePoint(a.locator, b.locator));
}

/** A test file by path convention: a `tests`/`test` folder, or a `test_` / `_test` file name. */
export function isTestPath(path: string): boolean {
  const parts = path.split("/");
  const base = parts[parts.length - 1] ?? "";
  return parts.slice(0, -1).some((part) => part === "tests" || part === "test") || /^test_/.test(base) || /_test\.[A-Za-z0-9]+$/.test(base);
}
