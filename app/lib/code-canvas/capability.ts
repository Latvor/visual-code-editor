// The capability contract Business and Code share on the Latvor canvas.
//
// A `capability-view/1` payload has one subject: a Business initiative (named by
// its requirement key) or a Code asset (a repository, file or symbol at an exact
// commit). It records the owner, maturity, the Latvor page state word, the
// proven-to-possible bounds, the code assets that carry it, the feature deltas
// moving it and the structure, algorithm, debt and hotspot signals measured on
// it. A `latvor-canvas-object/1` descriptor wraps one view with fields derived
// from it and two digests.
//
// This reader holds the editor to the same rules as Business's
// `CapabilityView.from_payload` and `read_canvas_object`: closed field sets,
// the same patterns, enumerations and limits, canonical collection order, and
// derived fields and digests that must match the view exactly. A payload
// Business would refuse is refused here too, so one capability reads the same
// on the Code and Business canvases.

import { byCodePoint, canonicalJson, sha256Hex } from "./canonical";

export const CAPABILITY_VIEW_FORMAT = "capability-view/1";
export const CAPABILITY_CANVAS_FORMAT = "latvor-canvas-object/1";

export const MATURITY = ["planned", "emerging", "supported", "established", "retiring"] as const;
/** The Latvor page state words a coverage cell can read as. */
export const CAPABILITY_STATES = [
  "settled",
  "partial",
  "proof gap",
  "unknown",
  "held",
  "missing",
  "short",
  "conflicting",
] as const;
export const SIGNAL_KINDS = ["structure", "algorithm", "debt", "hotspot"] as const;
export const DELTA_STAGES = ["proposed", "in-progress", "landed"] as const;
export const TRENDS = ["rising", "steady", "falling"] as const;
export const LIMITS = { assets: 64, deltas: 32, signals: 32, evidence: 16 } as const;

const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SEGMENT = String.raw`\.?[A-Za-z0-9_][A-Za-z0-9_.-]*`;
const PATH = new RegExp(`^${SEGMENT}(?:/${SEGMENT}){0,63}$`);
const SYMBOL = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*){0,15}$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const DIGEST = /^[0-9a-f]{64}$/;
const DECIMAL = /^(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{0,17}[1-9])?$/;
const SHARE = /^(0|[1-9][0-9]*)(?:\/([1-9][0-9]*))?$/;

export type CodeAssetRef = { repository: string; commit: string; path: string | null; symbol: string | null };
export type CapabilitySubject = { domain: "business"; key: string } | ({ domain: "code" } & CodeAssetRef);
export type FeatureDeltaRow = { key: string; summary: string; stage: string; trend: string };
export type AssetSignalRow = { kind: string; measure: string; value: string; limit: string | null; detail: string | null };
export type EvidencePin = { origin_instance: string; record_id: string; revision: number; sha256: string; body_sha256: string };

/** A `capability-view/1` payload exactly as Business writes it. */
export type CapabilityViewPayload = {
  format: typeof CAPABILITY_VIEW_FORMAT;
  capability: string;
  title: string;
  subject: CapabilitySubject;
  owner: string;
  maturity: string;
  state: string;
  progress: { proven: string; possible: string } | null;
  assets: CodeAssetRef[];
  deltas: FeatureDeltaRow[];
  signals: AssetSignalRow[];
  evidence: EvidencePin[];
  basis: string | null;
};

/** A `latvor-canvas-object/1` descriptor, every field derived from its view. */
export type CapabilityCanvasObject = {
  format: typeof CAPABILITY_CANVAS_FORMAT;
  object_id: string;
  domain: "business" | "code";
  kind: "capability";
  label: string;
  state: string;
  bounds_ppm: [number, number] | null;
  over_limit_signals: number;
  active_deltas: number;
  view: CapabilityViewPayload;
  view_sha256: string;
};

type Json = Record<string, unknown>;

class Refused extends Error {}

function refuse(reason: string): never {
  throw new Refused(reason);
}

function isRecord(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function closed(value: unknown, keys: readonly string[], label: string): Json {
  if (!isRecord(value)) refuse(`${label} is not an object`);
  const own = Object.keys(value);
  if (own.length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) {
    refuse(`${label} has missing or unknown fields`);
  }
  return value;
}

function match(pattern: RegExp, value: unknown, label: string): string {
  if (typeof value !== "string" || !pattern.test(value)) refuse(`invalid ${label}`);
  return value;
}

function optional(pattern: RegExp, value: unknown, label: string): string | null {
  return value === null ? null : match(pattern, value, label);
}

function text(value: unknown, label: string, limit: number): string {
  if (typeof value !== "string" || value !== value.trim()) refuse(`${label} must be trimmed text`);
  const length = [...value].length;
  if (length === 0 || length > limit) refuse(`${label} must be 1 to ${limit} characters`);
  return value;
}

function choice<T extends string>(value: unknown, options: readonly T[], label: string): T {
  if (typeof value !== "string" || !(options as readonly string[]).includes(value)) refuse(`unknown ${label}`);
  return value as T;
}

function rows(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) refuse(`${label} must be an array`);
  return value;
}

type SortKey = readonly (string | number)[];

function compareKeys(a: SortKey, b: SortKey): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    const delta = typeof x === "number" && typeof y === "number" ? x - y : byCodePoint(String(x), String(y));
    if (delta !== 0) return delta;
  }
  return a.length - b.length;
}

/** Business sorts and deduplicates every collection; anything else is not canonical. */
function ordered<T>(items: T[], key: (item: T) => SortKey, label: keyof typeof LIMITS): T[] {
  if (items.length > LIMITS[label]) refuse(`${label} holds more than ${LIMITS[label]}`);
  for (let i = 1; i < items.length; i += 1) {
    if (compareKeys(key(items[i - 1]!), key(items[i]!)) >= 0) refuse(`${label} are not unique and in canonical order`);
  }
  return items;
}

function readAssetRef(value: unknown): CodeAssetRef {
  const row = closed(value, ["repository", "commit", "path", "symbol"], "code asset");
  const asset = {
    repository: match(REPOSITORY, row.repository, "repository"),
    commit: match(COMMIT, row.commit, "commit"),
    path: optional(PATH, row.path, "asset path"),
    symbol: optional(SYMBOL, row.symbol, "asset symbol"),
  };
  if (asset.symbol !== null && asset.path === null) refuse("a code symbol requires its file path");
  return asset;
}

function readSubject(value: unknown): CapabilitySubject {
  if (!isRecord(value)) refuse("subject is not an object");
  if (value.domain === "business") {
    const row = closed(value, ["domain", "key"], "business subject");
    return { domain: "business", key: match(KEY, row.key, "initiative key") };
  }
  if (value.domain === "code") {
    const { domain: _domain, ...rest } = value;
    return { domain: "code", ...readAssetRef(rest) };
  }
  return refuse("unknown capability subject domain");
}

function readDelta(value: unknown): FeatureDeltaRow {
  const row = closed(value, ["key", "summary", "stage", "trend"], "feature delta");
  return {
    key: match(KEY, row.key, "feature delta key"),
    summary: text(row.summary, "feature delta summary", 280),
    stage: choice(row.stage, DELTA_STAGES, "feature delta stage"),
    trend: choice(row.trend, TRENDS, "feature delta trend"),
  };
}

function readSignal(value: unknown): AssetSignalRow {
  const row = closed(value, ["kind", "measure", "value", "limit", "detail"], "signal");
  return {
    kind: choice(row.kind, SIGNAL_KINDS, "signal kind"),
    measure: match(KEY, row.measure, "signal measure"),
    value: match(DECIMAL, row.value, "signal value"),
    limit: optional(DECIMAL, row.limit, "signal limit"),
    detail: row.detail === null ? null : text(row.detail, "signal detail", 280),
  };
}

function readPin(value: unknown): EvidencePin {
  const row = closed(value, ["origin_instance", "record_id", "revision", "sha256", "body_sha256"], "evidence pin");
  if (typeof row.origin_instance !== "string" || !row.origin_instance) refuse("invalid evidence origin");
  if (typeof row.record_id !== "string" || !row.record_id) refuse("invalid evidence record");
  if (!Number.isInteger(row.revision) || (row.revision as number) < 1) refuse("edition revision must be positive");
  return {
    origin_instance: row.origin_instance,
    record_id: row.record_id,
    revision: row.revision as number,
    sha256: match(DIGEST, row.sha256, "evidence sha256"),
    body_sha256: match(DIGEST, row.body_sha256, "evidence body sha256"),
  };
}

function gcd(a: bigint, b: bigint): bigint {
  return b === 0n ? a : gcd(b, a % b);
}

/** A canonical exact fraction as Python's `str(Fraction)` writes it: "0", "1", "3/4". */
function share(value: unknown): { n: bigint; d: bigint } {
  const found = typeof value === "string" ? SHARE.exec(value) : null;
  if (!found) refuse("progress shares must be canonical exact fractions");
  const n = BigInt(found[1]!);
  const d = found[2] === undefined ? 1n : BigInt(found[2]);
  if (found[2] !== undefined && (d === 1n || gcd(n, d) !== 1n)) refuse("progress shares must be canonical exact fractions");
  return { n, d };
}

const lessOrEqual = (a: { n: bigint; d: bigint }, b: { n: bigint; d: bigint }) => a.n * b.d <= b.n * a.d;

/** Exact decimal order for the signal pattern, so 0.30000000000000001 stays above 0.3. */
export function decimalAbove(value: string, limit: string): boolean {
  const [vi = "0", vf = ""] = value.split(".");
  const [li = "0", lf = ""] = limit.split(".");
  if (vi.length !== li.length) return vi.length > li.length;
  if (vi !== li) return vi > li;
  const width = Math.max(vf.length, lf.length);
  return vf.padEnd(width, "0") > lf.padEnd(width, "0");
}

export function subjectKey(subject: CapabilitySubject): string {
  if (subject.domain === "business") return subject.key;
  return codeKey(subject.repository, subject.path, subject.symbol);
}

/** `repository[:path][#symbol]`, the commit-independent identity of a code asset. */
export function codeKey(repository: string, path?: string | null, symbol?: string | null): string {
  const located = path ? `${repository}:${path}` : repository;
  return symbol ? `${located}#${symbol}` : located;
}

const VIEW_KEYS = [
  "format", "capability", "title", "subject", "owner", "maturity", "state",
  "progress", "assets", "deltas", "signals", "evidence", "basis",
] as const;

function readViewOrThrow(value: unknown): CapabilityViewPayload {
  const view = closed(value, VIEW_KEYS, "capability view");
  if (view.format !== CAPABILITY_VIEW_FORMAT) refuse("expected a capability-view/1 payload");
  let progress: CapabilityViewPayload["progress"] = null;
  if (view.progress !== null) {
    const shares = closed(view.progress, ["proven", "possible"], "progress");
    const proven = share(shares.proven);
    const possible = share(shares.possible);
    if (!(lessOrEqual(proven, possible) && lessOrEqual(possible, { n: 1n, d: 1n }))) {
      refuse("capability progress must be proof bounds within one scope");
    }
    progress = { proven: shares.proven as string, possible: shares.possible as string };
  }
  const assets = rows(view.assets, "assets").map(readAssetRef);
  const deltas = rows(view.deltas, "deltas").map(readDelta);
  const signals = rows(view.signals, "signals").map(readSignal);
  const evidence = rows(view.evidence, "evidence").map(readPin);
  return {
    format: CAPABILITY_VIEW_FORMAT,
    capability: match(KEY, view.capability, "capability key"),
    title: text(view.title, "title", 160),
    subject: readSubject(view.subject),
    owner: match(KEY, view.owner, "owner"),
    maturity: choice(view.maturity, MATURITY, "maturity"),
    state: choice(view.state, CAPABILITY_STATES, "state"),
    progress,
    assets: ordered(assets, (row) => [codeKey(row.repository, row.path, row.symbol)], "assets"),
    deltas: ordered(deltas, (row) => [row.key], "deltas"),
    signals: ordered(signals, (row) => [row.kind, row.measure], "signals"),
    evidence: ordered(evidence, (row) => [row.origin_instance, row.record_id, row.revision], "evidence"),
    basis: optional(DIGEST, view.basis, "basis digest"),
  };
}

function ppm(value: string, round: "floor" | "ceil"): number {
  const { n, d } = share(value);
  const scaled = n * 1_000_000n;
  const whole = scaled / d;
  return Number(round === "ceil" && whole * d !== scaled ? whole + 1n : whole);
}

/** Describe a view as Business's `canvas_object` does, digests included. */
export function capabilityCanvasObject(view: CapabilityViewPayload): CapabilityCanvasObject {
  return {
    format: CAPABILITY_CANVAS_FORMAT,
    object_id: sha256Hex(canonicalJson([CAPABILITY_CANVAS_FORMAT, view.subject.domain, subjectKey(view.subject), view.capability])),
    domain: view.subject.domain,
    kind: "capability",
    label: view.title,
    state: view.state,
    bounds_ppm: view.progress ? [ppm(view.progress.proven, "floor"), ppm(view.progress.possible, "ceil")] : null,
    over_limit_signals: view.signals.filter((s) => s.limit !== null && decimalAbove(s.value, s.limit)).length,
    active_deltas: view.deltas.filter((d) => d.stage !== "landed").length,
    view,
    view_sha256: sha256Hex(canonicalJson(view)),
  };
}

export type CapabilityRead = { ok: true; object: CapabilityCanvasObject } | { ok: false; reason: string };

/**
 * Read either form. A view is described as Business would describe it; a
 * descriptor must equal the description of its own view, byte for byte.
 */
export function readCapability(value: unknown): CapabilityRead {
  try {
    if (isRecord(value) && value.format === CAPABILITY_CANVAS_FORMAT) {
      const object = capabilityCanvasObject(readViewOrThrow(value.view));
      if (canonicalJson(object) !== canonicalJson(value)) refuse("canvas descriptor differs from its capability view");
      return { ok: true, object };
    }
    const view = readViewOrThrow(value);
    if (canonicalJson(view) !== canonicalJson(value)) refuse("capability view payload is not in canonical form");
    return { ok: true, object: capabilityCanvasObject(view) };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, reason: error.message };
    throw error;
  }
}
