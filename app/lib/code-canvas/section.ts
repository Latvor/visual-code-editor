// Reader for the diagram payload's `codeCanvas` section, format
// `code-asset-canvas/1`: the code assets measured at one commit, the large
// changes and new features trending across them, and the capability views they
// carry. Capability views use the portable `capability-view/1` payload, the
// same contract a Business initiative is described by, so one capability reads
// the same on the Code and Business canvases.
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

export type CodeCanvasSection = {
  repository: string;
  commit: string;
  measuredAt?: string;
  workspace: string;
  assets: CodeAssetRecord[];
  changes: FeatureChange[];
  capabilities: CapabilityView[];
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
  };
  const measuredAt = text(section.measuredAt);
  if (measuredAt) result.measuredAt = measuredAt;
  return result;
}
