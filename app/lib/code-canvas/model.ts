// The live Code canvas: measured code assets joined with what the diagram knows
// right now (test results, the current diff, Graph Health labels and the code
// blocks behind each entity), turned into canvas objects with hover cards.
// It is rebuilt whenever the diagram payload refreshes, so the asset states
// follow the watcher without a reload.

import {
  CODE_DOMAIN,
  CODE_FEATURE_TREND_KIND,
  CODE_HOVER_FIELDS,
  MAX_CARD_FIELDS,
  actionsFor,
  kindSpecFor,
  trendWord,
  type CanvasObjectDescriptor,
  type CardTone,
  type HoverCardField,
  type ObjectState,
  type TrendSeries,
} from "./extension";
import {
  codeAssetKey,
  type CapabilityView,
  type CodeAlgorithm,
  type CodeAssetRecord,
  type CodeCanvasSection,
  type CodeLiveState,
  type FeatureChange,
} from "./section";

// The model is the one door into the code canvas library for the layers above it.
export { readCodeCanvas, type CodeCanvasSection } from "./section";

/** Lines touched at or above which a change reads as large. */
export const LARGE_CHANGE_LINES = 400;
/** Files touched at or above which a change reads as large. */
export const LARGE_CHANGE_FILES = 12;
/** Churn at or above which a hotspot card flags attention. */
export const HOT_CHURN = 20;

export type CodeBlockRef = { path: string; lines: string; symbol?: string };

/** What the live diagram says about entities right now. */
export type LiveDiagramState = {
  details: Record<string, { label?: string; kind?: string; systemId?: unknown; moduleId?: unknown }>;
  blocksFor: (entityId: string) => CodeBlockRef[];
  testStatusFor: (entityId: string) => string | undefined;
  diffStatusFor: (entityId: string) => "added" | "removed" | undefined;
  healthLabelFor: (entityId: string) => string | undefined;
};

export type ChangeBadge = "New feature" | "Large change";

export type TrendingChange = FeatureChange & {
  badges: ChangeBadge[];
  object: CanvasObjectDescriptor;
};

/** Everything the inspector shows about one asset at this moment. */
export type CodeAssetState = {
  record: CodeAssetRecord;
  key: string;
  live: CodeLiveState;
  /** Why the live word differs from the measured one, when it does. */
  liveReason?: string;
  structure: { entity: string; entityLabel?: string; system?: string; module?: string; blocks: CodeBlockRef[] };
  algorithms: CodeAlgorithm[];
  capabilities: CapabilityView[];
  debtScore?: number;
  hotspotRank?: number;
  healthLabel?: string;
  trending: TrendingChange[];
  object: CanvasObjectDescriptor;
};

export type CodeCanvasModel = {
  repository: string;
  commit: string;
  measuredAt?: string;
  assets: CodeAssetState[];
  byId: Map<string, CodeAssetState>;
  trending: TrendingChange[];
  debtTrend: TrendSeries;
  capabilityCount: number;
};

const LIVE_WORDS: Record<CodeLiveState, string> = {
  changing: "Changing",
  building: "Building",
  testing: "Testing",
  failing: "Failing",
  steady: "Steady",
};
const LIVE_STATE: Record<CodeLiveState, ObjectState> = {
  changing: "moving",
  building: "moving",
  testing: "moving",
  failing: "stuck",
  steady: "steady",
};
const LIVE_TONE: Record<CodeLiveState, CardTone> = {
  changing: "neutral",
  building: "neutral",
  testing: "neutral",
  failing: "attention",
  steady: "keep",
};

export function liveWord(state: CodeLiveState): string {
  return LIVE_WORDS[state];
}

const magnitude = (c: FeatureChange) => c.linesAdded + c.linesRemoved;

/** The largest changes and newest features first; ties fall to files, then newer, then id. */
export function trendingChanges(changes: readonly FeatureChange[], limit = 8): FeatureChange[] {
  return [...changes]
    .sort(
      (a, b) =>
        magnitude(b) - magnitude(a) ||
        b.filesChanged - a.filesChanged ||
        (a.firstSeen < b.firstSeen ? 1 : a.firstSeen > b.firstSeen ? -1 : 0) ||
        (a.id < b.id ? -1 : 1),
    )
    .slice(0, Math.max(0, limit));
}

export function changeBadges(change: FeatureChange): ChangeBadge[] {
  const badges: ChangeBadge[] = [];
  if (change.feature) badges.push("New feature");
  if (magnitude(change) >= LARGE_CHANGE_LINES || change.filesChanged >= LARGE_CHANGE_FILES) {
    badges.push("Large change");
  }
  return badges;
}

/** Hotspot rank by churn times complexity, 1 = hottest; assets without heat are unranked. */
export function rankHotspots(assets: readonly CodeAssetRecord[]): Map<string, number> {
  const heat = (a: CodeAssetRecord) => (a.metrics.churn30d ?? 0) * (a.metrics.complexity ?? 0);
  const ranked = assets
    .filter((a) => heat(a) > 0)
    .sort((a, b) => heat(b) - heat(a) || (a.id < b.id ? -1 : 1));
  return new Map(ranked.map((a, i) => [a.id, i + 1]));
}

/** The debt of every asset summed at each moment any series reports. */
export function aggregateDebtTrend(assets: readonly CodeAssetRecord[]): TrendSeries {
  const totals = new Map<string, number>();
  for (const asset of assets) {
    for (const p of asset.debtTrend?.points ?? []) totals.set(p.at, (totals.get(p.at) ?? 0) + p.value);
  }
  const points = [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([at, value]) => ({ at, value }));
  return { metric: "Technical debt", unit: "points", points };
}

/** Tests and the current diff speak louder than the measured word. */
function effectiveLive(record: CodeAssetRecord, entity: string, live: LiveDiagramState) {
  if (live.testStatusFor(entity) === "failed") {
    return { live: "failing" as const, liveReason: "Tests failing now" };
  }
  const diff = live.diffStatusFor(entity);
  if (diff === "added" && record.live === "steady") {
    return { live: "changing" as const, liveReason: "Added in the current diff" };
  }
  if (diff === "removed") return { live: "changing" as const, liveReason: "Removed in the current diff" };
  return { live: record.live };
}

function capitalise(word: string | undefined): string | undefined {
  return word ? word[0]?.toUpperCase() + word.slice(1) : undefined;
}

function hoverFields(state: Omit<CodeAssetState, "object">): HoverCardField[] {
  const { record } = state;
  const m = record.metrics;
  const candidates: [string, string | number | undefined, CardTone?][] = [
    ["Now", LIVE_WORDS[state.live], LIVE_TONE[state.live]],
    ["Path", record.path],
    ["Symbol", record.symbol],
    ["Maturity", capitalise(record.maturity)],
    ["Fan in", m.fanIn],
    ["Fan out", m.fanOut],
    ["Churn, 30 days", m.churn30d, (m.churn30d ?? 0) >= HOT_CHURN ? "attention" : undefined],
    ["Complexity", m.complexity],
    ["Debt score", m.debtScore],
    ["Trend", trendWord(record.debtTrend)],
    ["Tests", m.tests],
    ["Owners", m.owners],
    ["Last change", record.lastChange],
  ];
  const allowed = CODE_HOVER_FIELDS[record.kind];
  const fields: HoverCardField[] = candidates
    .filter(([label, value]) => allowed.includes(label) && value !== undefined && value !== "")
    .map(([label, value, tone]) => (tone ? { label, value: String(value), tone } : { label, value: String(value) }));
  // Health and hotspot rank are what an engineer checks first; they fill any room left.
  const extras: HoverCardField[] = [];
  if (state.healthLabel) extras.push({ label: "Health", value: state.healthLabel.replaceAll("_", " ") });
  if (state.hotspotRank) extras.push({ label: "Hotspot rank", value: `#${state.hotspotRank}` });
  return [...fields, ...extras].slice(0, MAX_CARD_FIELDS);
}

function assetObject(state: Omit<CodeAssetState, "object">, workspace: string, repository: string): CanvasObjectDescriptor {
  const { record } = state;
  const objectState: ObjectState = state.trending.some((c) => c.feature) ? "new" : LIVE_STATE[state.live];
  return {
    id: record.id,
    domain: CODE_DOMAIN,
    kind: record.kind,
    title: record.title,
    workspace,
    state: objectState,
    hover: {
      title: record.title,
      kindLabel: kindSpecFor(record.kind)?.title ?? "Code",
      summary: state.liveReason ?? repository,
      fields: hoverFields(state),
      actions: actionsFor(record.kind),
      ...(record.kind === "code.debt" && record.debtTrend ? { trend: record.debtTrend } : {}),
    },
    links: state.trending.map((change) => ({ to: change.id, relation: "changed-by" })),
  };
}

function trendObject(change: FeatureChange, badges: ChangeBadge[], workspace: string, repository: string): CanvasObjectDescriptor {
  return {
    id: change.id,
    domain: CODE_DOMAIN,
    kind: CODE_FEATURE_TREND_KIND,
    title: change.title,
    workspace,
    state: "new",
    hover: {
      title: change.title,
      kindLabel: badges[0] ?? "Trending change",
      summary: repository,
      fields: [
        { label: "First seen", value: change.firstSeen },
        { label: "Files changed", value: String(change.filesChanged) },
        { label: "Lines", value: `+${change.linesAdded} −${change.linesRemoved}` },
        { label: "Assets", value: String(change.assets.length) },
      ],
      actions: actionsFor(CODE_FEATURE_TREND_KIND),
    },
    links: change.assets.map((to) => ({ to, relation: "changes" })),
  };
}

function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function structureOf(entity: string, live: LiveDiagramState) {
  const detail = live.details[entity];
  const system = textOf(detail?.systemId);
  const module = textOf(detail?.moduleId);
  return {
    entity,
    ...(detail?.label ? { entityLabel: detail.label } : {}),
    ...(system ? { system: live.details[system]?.label ?? system } : {}),
    ...(module ? { module: live.details[module]?.label ?? module } : {}),
    blocks: live.blocksFor(entity),
  };
}

export function buildCodeCanvas(section: CodeCanvasSection, live: LiveDiagramState): CodeCanvasModel {
  const { repository, workspace } = section;
  const ranks = rankHotspots(section.assets);
  const trending: TrendingChange[] = trendingChanges(section.changes, section.changes.length).map((change) => {
    const badges = changeBadges(change);
    return { ...change, badges, object: trendObject(change, badges, workspace, repository) };
  });
  const assets = section.assets.map((record): CodeAssetState => {
    const entity = record.entity ?? record.id;
    const key = codeAssetKey(repository, record.path, record.symbol);
    const state: Omit<CodeAssetState, "object"> = {
      record,
      key,
      ...effectiveLive(record, entity, live),
      structure: structureOf(entity, live),
      algorithms: record.algorithms,
      capabilities: section.capabilities.filter(
        (view) => view.subjectKey === key || view.assetKeys.includes(key),
      ),
      ...(record.metrics.debtScore !== undefined ? { debtScore: record.metrics.debtScore } : {}),
      ...(ranks.has(record.id) ? { hotspotRank: ranks.get(record.id) } : {}),
      ...(live.healthLabelFor(entity) ? { healthLabel: live.healthLabelFor(entity) } : {}),
      trending: trending.filter((change) => change.assets.includes(record.id)),
    };
    return { ...state, object: assetObject(state, workspace, repository) };
  });
  return {
    repository,
    commit: section.commit,
    ...(section.measuredAt ? { measuredAt: section.measuredAt } : {}),
    assets,
    byId: new Map(assets.map((asset) => [asset.record.id, asset])),
    trending,
    debtTrend: aggregateDebtTrend(section.assets),
    capabilityCount: new Set(assets.flatMap((a) => a.capabilities.map((c) => c.capability))).size,
  };
}
