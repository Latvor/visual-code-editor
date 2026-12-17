// Reader for the diagram payload's `codeCanvas` section, format
// `code-asset-canvas/1`: the code assets measured at one commit, the large
// changes and new features trending across them, and the capability views they
// carry. Capability views use the portable `capability-view/1` payload, the
// same contract a Business initiative is described by, so one capability reads
// the same on the Code and Business canvases.
//
// Three optional parts carry evidence about the code rather than the code
// itself: typed relations between assets (what the semantic neighbourhoods are
// computed from), dated walks (what a real run of the product exercised, and
// what it left unread or unexercised), and typed predictions (a symbol expected
// at a pinned base, compared with the commit that landed).
//
// A malformed entry is skipped rather than guessed at; a section in another
// format reads as absent.

import {
  CODE_ASSET_KINDS,
  type CodeAssetKind,
  type TrendPoint,
  type TrendSeries,
} from "./extension";
import { codeKey, readCapability, subjectKey } from "./capability";

export const CODE_CANVAS_FORMAT = "code-asset-canvas/1";
export { CAPABILITY_VIEW_FORMAT } from "./capability";

export const CODE_LIVE_STATES = ["changing", "building", "testing", "failing", "steady"] as const;
export type CodeLiveState = (typeof CODE_LIVE_STATES)[number];

export type CodeMetrics = {
  churn30d?: number;
  complexity?: number;
  debtScore?: number;
  fanIn?: number;
  fanOut?: number;
  tests?: number;
  owners?: number;
};

export type CodeAlgorithm = {
  symbol: string;
  summary?: string;
  complexity?: number;
};

/** One browsable code asset as measured; live diagram state is joined later. */
export type CodeAssetRecord = {
  id: string;
  kind: CodeAssetKind;
  title: string;
  /** The diagram entity this asset is drawn as, when it differs from `id`. */
  entity?: string;
  path?: string;
  symbol?: string;
  live: CodeLiveState;
  maturity?: string;
  metrics: CodeMetrics;
  lastChange?: string;
  debtTrend?: TrendSeries;
  algorithms: CodeAlgorithm[];
};

/** A large change or a newly appearing feature, as it trends across the code. */
export type FeatureChange = {
  id: string;
  title: string;
  firstSeen: string;
  filesChanged: number;
  linesAdded: number;
  linesRemoved: number;
  /** True when the change introduces a feature rather than reshaping code. */
  feature: boolean;
  /** Ids of the code assets this change touches. */
  assets: string[];
};

/** The parts of a capability the code canvas draws, read through the shared Business contract. */
export type CapabilityView = {
  /** Business's `object_id`: the same capability on the same subject has the same id on every canvas. */
  objectId: string;
  capability: string;
  title: string;
  subjectDomain: "business" | "code";
  subjectKey: string;
  owner: string;
  maturity: string;
  state: string;
  /** Proven and possible shares in parts per million, when the scope has one denominator. */
  boundsPpm: [number, number] | null;
  /** `repository[:path][#symbol]` keys of the code assets carrying it. */
  assetKeys: string[];
  activeDeltas: number;
  overLimitSignals: number;
};

export const RELATION_PREDICATES = ["depends", "constrains", "verifies", "references", "co-change"] as const;
export type RelationPredicate = (typeof RELATION_PREDICATES)[number];
export const RELATION_SUPPORTS = ["verified", "asserted", "unverified"] as const;
export type RelationSupport = (typeof RELATION_SUPPORTS)[number];

/**
 * One typed relation between two code assets (or diagram entities), as its
 * owner asserted it: `from` rests on, is constrained by, verifies or changes
 * with `to`. `origin` names the evidence it came from, so a repeat of the same
 * assertion counts once.
 */
export type CodeRelation = {
  from: string;
  to: string;
  predicate: RelationPredicate;
  support: RelationSupport;
  origin: string;
  at?: string;
};

export const WALK_OUTCOMES = ["passed", "failed", "timeout", "unread", "unexercised"] as const;
export type WalkOutcome = (typeof WALK_OUTCOMES)[number];

/** One outcome of a dated walk: a route or interaction, on the asset or entity that serves it. */
export type WalkResult = {
  id: string;
  /** A code asset id or a diagram entity id. */
  subject: string;
  outcome: WalkOutcome;
  route?: string;
  interaction?: string;
  viewport?: string;
  motion?: string;
  note?: string;
  /** How many runs this line stands for (old routes timing out together, say). */
  count: number;
};

/** A dated walk of the running product: what it exercised and what it did not. */
export type CodeWalk = {
  id: string;
  title: string;
  date: string;
  commit?: string;
  results: WalkResult[];
};

/** Where a symbol sits: a path, a symbol in it and, when known, its exact lines. */
export type SourcePoint = { path: string; symbol?: string; lines?: [number, number] };

/** Where a prediction's change actually landed. */
export type LandedPoint = { commit: string; path?: string; symbol?: string; lines?: [number, number]; paths: string[] };

/** A typed prediction: a symbol expected at a pinned base, and the commit that landed, when one has. */
export type CodePrediction = {
  id: string;
  title: string;
  /** The code asset the prediction is about, when it names one. */
  asset?: string;
  /** The commit the prediction was entered at. */
  base: string;
  expected: SourcePoint;
  /** Every path the prediction expects the landed change to touch. */
  paths: string[];
  criterion?: string;
  /** A labelled replay of a past prediction, rather than a live one. */
  replay: boolean;
  landed?: LandedPoint;
};

export type CodeCanvasSection = {
  repository: string;
  commit: string;
  measuredAt?: string;
  workspace: string;
  assets: CodeAssetRecord[];
  changes: FeatureChange[];
  capabilities: CapabilityView[];
  relations: CodeRelation[];
  walks: CodeWalk[];
  predictions: CodePrediction[];
};

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function text(value: unknown): string | undefined {
  return isText(value) ? value : undefined;
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function count(value: unknown): number {
  const n = finite(value);
  return n !== undefined && n >= 0 ? Math.floor(n) : 0;
}

function list<T>(value: unknown, read: (item: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value.map(read).filter((item): item is T => item !== null);
}

/** `repository[:path][#symbol]`, the commit-independent identity of a code asset. */
export function codeAssetKey(repository: string, path?: string, symbol?: string): string {
  return codeKey(repository, path, symbol);
}

const METRIC_NAMES = ["churn30d", "complexity", "debtScore", "fanIn", "fanOut", "tests", "owners"] as const;

function readMetrics(value: unknown): CodeMetrics {
  const metrics: CodeMetrics = {};
  if (!isRecord(value)) return metrics;
  for (const name of METRIC_NAMES) {
    const n = finite(value[name]);
    if (n !== undefined) metrics[name] = n;
  }
  return metrics;
}

function readPoint(value: unknown): TrendPoint | null {
  if (!isRecord(value) || !isText(value.at)) return null;
  const n = finite(value.value);
  return n === undefined ? null : { at: value.at, value: n };
}

export function readTrend(value: unknown): TrendSeries | undefined {
  if (!isRecord(value)) return undefined;
  const points = list(value.points, readPoint).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  if (points.length === 0) return undefined;
  return {
    metric: text(value.metric) ?? "Technical debt",
    unit: text(value.unit) ?? "points",
    points,
  };
}

function readAlgorithm(value: unknown): CodeAlgorithm | null {
  if (!isRecord(value) || !isText(value.symbol)) return null;
  const algorithm: CodeAlgorithm = { symbol: value.symbol };
  const summary = text(value.summary);
  const complexity = finite(value.complexity);
  if (summary) algorithm.summary = summary;
  if (complexity !== undefined) algorithm.complexity = complexity;
  return algorithm;
}

function readAsset(value: unknown): CodeAssetRecord | null {
  if (!isRecord(value) || !isText(value.id) || !isText(value.title)) return null;
  const kind = value.kind as CodeAssetKind;
  if (!CODE_ASSET_KINDS.includes(kind)) return null;
  const live = (CODE_LIVE_STATES as readonly unknown[]).includes(value.live)
    ? (value.live as CodeLiveState)
    : "steady";
  const asset: CodeAssetRecord = {
    id: value.id,
    kind,
    title: value.title,
    live,
    metrics: readMetrics(value.metrics),
    algorithms: list(value.algorithms, readAlgorithm),
  };
  const optional = { entity: value.entity, path: value.path, symbol: value.symbol, maturity: value.maturity, lastChange: value.lastChange };
  for (const [name, raw] of Object.entries(optional)) {
    const word = text(raw);
    if (word) (asset as Record<string, unknown>)[name] = word;
  }
  const debtTrend = readTrend(value.debtTrend);
  if (debtTrend) asset.debtTrend = debtTrend;
  return asset;
}

function readChange(value: unknown): FeatureChange | null {
  if (!isRecord(value) || !isText(value.id) || !isText(value.title) || !isText(value.firstSeen)) {
    return null;
  }
  return {
    id: value.id,
    title: value.title,
    firstSeen: value.firstSeen,
    filesChanged: count(value.filesChanged),
    linesAdded: count(value.linesAdded),
    linesRemoved: count(value.linesRemoved),
    feature: value.feature === true,
    assets: list(value.assets, (item) => (isText(item) ? item : null)),
  };
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : undefined;
}

function texts(value: unknown): string[] {
  return list(value, (item) => (isText(item) ? item : null));
}

/** `[start, end]`, 1-based and inclusive; anything else reads as no range. */
export function readLines(value: unknown): [number, number] | undefined {
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const [start, end] = value as unknown[];
  if (!Number.isInteger(start) || !Number.isInteger(end)) return undefined;
  if ((start as number) < 1 || (end as number) < (start as number)) return undefined;
  return [start as number, end as number];
}

function readRelation(value: unknown): CodeRelation | null {
  if (!isRecord(value) || !isText(value.from) || !isText(value.to) || !isText(value.origin)) return null;
  const predicate = oneOf(value.predicate, RELATION_PREDICATES);
  const support = oneOf(value.support, RELATION_SUPPORTS);
  if (!predicate || !support) return null;
  const relation: CodeRelation = { from: value.from, to: value.to, predicate, support, origin: value.origin };
  const at = text(value.at);
  if (at) relation.at = at;
  return relation;
}

function readWalkResult(value: unknown): WalkResult | null {
  if (!isRecord(value) || !isText(value.id) || !isText(value.subject)) return null;
  const outcome = oneOf(value.outcome, WALK_OUTCOMES);
  if (!outcome) return null;
  const n = finite(value.count);
  const result: WalkResult = { id: value.id, subject: value.subject, outcome, count: n !== undefined && n >= 1 ? Math.floor(n) : 1 };
  for (const name of ["route", "interaction", "viewport", "motion", "note"] as const) {
    const word = text(value[name]);
    if (word) result[name] = word;
  }
  return result;
}

function readWalk(value: unknown): CodeWalk | null {
  if (!isRecord(value) || !isText(value.id) || !isText(value.date)) return null;
  const results = list(value.results, readWalkResult);
  if (results.length === 0) return null;
  const walk: CodeWalk = { id: value.id, title: text(value.title) ?? "Walk", date: value.date, results };
  const commit = text(value.commit);
  if (commit) walk.commit = commit;
  return walk;
}

function readSourcePoint(value: unknown): SourcePoint | null {
  if (!isRecord(value) || !isText(value.path)) return null;
  const point: SourcePoint = { path: value.path };
  const symbol = text(value.symbol);
  const lines = readLines(value.lines);
  if (symbol) point.symbol = symbol;
  if (lines) point.lines = lines;
  return point;
}

function readLanded(value: unknown): LandedPoint | undefined {
  if (!isRecord(value) || !isText(value.commit)) return undefined;
  const landed: LandedPoint = { commit: value.commit, paths: texts(value.paths) };
  const path = text(value.path);
  const symbol = text(value.symbol);
  const lines = readLines(value.lines);
  if (path) landed.path = path;
  if (symbol) landed.symbol = symbol;
  if (lines) landed.lines = lines;
  return landed;
}

function readPrediction(value: unknown): CodePrediction | null {
  if (!isRecord(value) || !isText(value.id) || !isText(value.title) || !isText(value.base)) return null;
  const expected = readSourcePoint(value.expected);
  if (!expected) return null;
  const prediction: CodePrediction = {
    id: value.id,
    title: value.title,
    base: value.base,
    expected,
    paths: texts(value.paths),
    replay: value.replay === true,
  };
  const asset = text(value.asset);
  const criterion = text(value.criterion);
  const landed = readLanded(value.landed);
  if (asset) prediction.asset = asset;
  if (criterion) prediction.criterion = criterion;
  if (landed) prediction.landed = landed;
  return prediction;
}

/** Read a `capability-view/1` payload or `latvor-canvas-object/1` descriptor; one Business would refuse is skipped. */
export function readCapabilityView(value: unknown): CapabilityView | null {
  const read = readCapability(value);
  if (!read.ok) return null;
  const { object } = read;
  const { view } = object;
  return {
    objectId: object.object_id,
    capability: view.capability,
    title: view.title,
    subjectDomain: view.subject.domain,
    subjectKey: subjectKey(view.subject),
    owner: view.owner,
    maturity: view.maturity,
    state: view.state,
    boundsPpm: object.bounds_ppm,
    assetKeys: view.assets.map((asset) => codeKey(asset.repository, asset.path, asset.symbol)),
    activeDeltas: object.active_deltas,
    overLimitSignals: object.over_limit_signals,
  };
}

export function readCodeCanvas(section: unknown): CodeCanvasSection | null {
  if (!isRecord(section) || section.format !== CODE_CANVAS_FORMAT) return null;
  if (!isText(section.repository) || !isText(section.commit)) return null;
  const assets = list(section.assets, readAsset);
  if (assets.length === 0) return null;
  const result: CodeCanvasSection = {
    repository: section.repository,
    commit: section.commit,
    workspace: text(section.workspace) ?? section.repository,
    assets,
    changes: list(section.changes, readChange),
    capabilities: list(section.capabilities, readCapabilityView),
    relations: list(section.relations, readRelation),
    walks: list(section.walks, readWalk),
    predictions: list(section.predictions, readPrediction),
  };
  const measuredAt = text(section.measuredAt);
  if (measuredAt) result.measuredAt = measuredAt;
  return result;
}
