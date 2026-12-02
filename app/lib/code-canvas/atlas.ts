// The live Code domain on the Latvor Atlas canvas.
//
// Latvor Atlas hosts domains through its `DomainCanvasExtension` contract
// (contract 1): a domain describes the marks it reads on the canvas with
// badges, adds a section to each mark's hover card with asks that prime the
// floating intent bar, and lists asset browser views for its drawer. The host
// copy of that contract lives in `../domain-canvas/host`, byte for byte.
//
// This module is the Code domain's live provider for it. Atlas ships a Code
// preview that guesses code assets from the work graph; this one reads the
// measured code (structure, algorithms, capabilities shared with Business,
// technical debt, hotspots and the large changes and new features trending
// now) joined with what the live diagram says this minute. It replaces the
// preview in an embedding host's registry, and `mountLiveCodeDomain` swaps the
// registration whenever the measured model refreshes, so the host rereads
// without a reload. The editor mounts it the same way for its own canvas.
//
// Everything is a pure read of its inputs, so a faulty read stays inside the
// host's isolation and cannot reach outside the canvas.

import type {
  AggregateSeries,
  AssetBrowserView,
  AssetRow,
  BadgeTone,
  CanvasBadge,
  CanvasObjectDescriptor,
  DomainCanvasContext,
  DomainCanvasExtension,
  HoverCardSpec,
  IntentActionSpec,
} from "../domain-canvas/host/features/domains/types";
import type { FieldGraph, FieldNode, NodeKind } from "../domain-canvas/host/features/field/fieldGraph";
import {
  CODE_DOMAIN,
  CODE_FEATURE_TREND_KIND,
  MAX_CARD_ACTIONS,
  MAX_CARD_FIELDS,
  actionsFor,
  intentAction,
  trendWord,
  type CodeObject,
} from "./extension";
import type { CodeAssetState, CodeCanvasModel, TrendingChange } from "./model";

// The editor reaches the host contract only through this module.
export type {
  CanvasBadge,
  CanvasObjectDescriptor,
  DomainCanvasContext,
  HoverCardSpec,
  IntentActionSpec,
} from "../domain-canvas/host/features/domains/types";
export type { CodeCanvasModel } from "./model";

export const ATLAS_CONTRACT = 1 as const;
/** A mark carries at most this many badges, so it never outgrows its corner. */
export const MAX_MARK_BADGES = 3;
/** Each asset row offers at most this many asks. */
export const MAX_ROW_ASKS = 2;
/** Badge words longer than this would crowd the mark. */
export const MAX_BADGE_CHARS = 22;

// ------------------------------------------------------------------ semantic zoom

/**
 * The four levels of detail a code mark is drawn at, from the farthest view to
 * the closest: L0 a state dot, L1 the kind glyph, L2 the glyph and the lead
 * badge, L3 the glyph, the lead badge and how many more there are. Each level
 * keeps everything the level before it showed, the tone never changes with
 * zoom, and every badge is always in the mark's accessible name and its card,
 * so a closer look never loses what a farther one said.
 *
 * Containment is the other axis of zoom: an area (an Atlas goal, or a system,
 * cluster or module group in the editor) rolls up the code inside it, so its
 * mark at the far level still carries its members' most urgent badges.
 */
export type ZoomLevel = 0 | 1 | 2 | 3;

/** Atlas names its camera scales after what they contain. */
export const ATLAS_SCALE_LEVEL = { all: 0, workspace: 1, round: 2, piece: 3 } as const satisfies Record<string, ZoomLevel>;
/** The editor names its zoom tiers after what a card can hold at that size. */
export const EDITOR_TIER_LEVEL = { dot: 0, icon: 1, label: 2, full: 3 } as const satisfies Record<string, ZoomLevel>;
export type EditorTier = keyof typeof EDITOR_TIER_LEVEL;

/** What a diagram node needs to draw its Code mark and open its card. */
export type CodeMarkBinding = {
  objectFor: (nodeId: string) => CanvasObjectDescriptor | undefined;
  openId: () => string | null;
  onOpen: (nodeId: string, anchor: DOMRect, via: "hover" | "focus" | "press") => void;
  /** The pointer left the node, or focus left the mark. */
  onLeave: (nodeId: string) => void;
  onDismiss: () => void;
};

export type CodeMark = {
  level: ZoomLevel;
  kind: string;
  tone: BadgeTone;
  /** The kind glyph, from L1. */
  glyph: string | null;
  /** The lead badge's word, from L2. */
  words: string[];
  /** How many more badges the card and the name carry, shown from L3. */
  more: number;
  /** Read by assistive technology at every level that draws a control. */
  label: string;
};

const KIND_GLYPH: Record<string, string> = {
  area: "▦",
  module: "▣",
  algorithm: "∿",
  capability: "◈",
  hotspot: "✺",
  debt: "▼",
  change: "↗",
};
const KIND_TITLE: Record<string, string> = {
  area: "Area",
  module: "Module",
  algorithm: "Algorithm",
  capability: "Capability",
  hotspot: "Hotspot",
  debt: "Technical debt",
  change: "Trending change",
};

/** The mark's tone is its loudest badge: attention over positive over neutral. */
export function markTone(object: CanvasObjectDescriptor): BadgeTone {
  const tones = object.badges.map((badge) => badge.tone);
  return tones.includes("attention") ? "attention" : tones.includes("positive") ? "positive" : "neutral";
}

export function codeMark(object: CanvasObjectDescriptor, level: ZoomLevel): CodeMark {
  const words = object.badges.map((badge) => badge.label);
  const title = KIND_TITLE[object.kind] ?? "Code";
  return {
    level,
    kind: object.kind,
    tone: markTone(object),
    glyph: level >= 1 ? (KIND_GLYPH[object.kind] ?? "▣") : null,
    words: level >= 2 ? words.slice(0, 1) : [],
    more: level >= 3 ? Math.max(0, words.length - 1) : 0,
    label: words.length > 0 ? `Code ${title.toLowerCase()}: ${words.join(", ")}` : `Code ${title.toLowerCase()}`,
  };
}

// ------------------------------------------------------------------ joining assets to marks

/** The short kind word Atlas shows for a Code object ("code.hotspot" is "hotspot"). */
export function kindWord(kind: string): string {
  return kind === CODE_FEATURE_TREND_KIND ? "change" : kind.replace(/^code\./, "");
}

type Joined = { assets: CodeAssetState[]; changes: TrendingChange[] };

/**
 * A mark is about a code asset when it is drawn as the asset (its id or its
 * diagram entity) or when its evidence names the asset's key, file or symbol;
 * a file, by key or by path, covers the symbols inside it.
 * It is about a trending change when it is drawn as that change.
 */
function joinIndex(model: CodeCanvasModel) {
  const assets = new Map<string, CodeAssetState[]>();
  const add = (key: string | undefined, asset: CodeAssetState) => {
    if (!key) return;
    const list = assets.get(key) ?? [];
    if (!list.includes(asset)) assets.set(key, [...list, asset]);
  };
  for (const asset of model.assets) {
    const { record } = asset;
    add(record.id, asset);
    add(asset.structure.entity, asset);
    add(asset.key, asset);
    add(record.path, asset);
    // A file cited by key or by path covers the symbols inside it.
    if (record.path && record.symbol) {
      add(`${record.path}#${record.symbol}`, asset);
      add(`${model.repository}:${record.path}`, asset);
    }
  }
  const changes = new Map(model.trending.map((change) => [change.id, change]));
  return (node: FieldNode): Joined => {
    const keys = [node.id, ...(node.evidence ? [node.evidence] : [])];
    const found = new Set<CodeAssetState>();
    for (const key of keys) for (const asset of assets.get(key) ?? []) found.add(asset);
    const change = keys.map((key) => changes.get(key)).find((item) => item !== undefined);
    return { assets: [...found].sort(byWeight), changes: change ? [change] : [] };
  };
}

function weight(asset: CodeAssetState): number {
  return (
    (asset.live === "failing" ? 1_000_000 : 0) +
    (asset.hotspotRank !== undefined ? 10_000 - asset.hotspotRank : 0) +
    (asset.debtScore ?? 0)
  );
}

function byWeight(a: CodeAssetState, b: CodeAssetState): number {
  return weight(b) - weight(a) || (a.record.id < b.record.id ? -1 : 1);
}

function sharedWithBusiness(asset: CodeAssetState): boolean {
  return asset.capabilities.some((view) => view.subjectDomain === "business");
}

function assetBadges(joined: Joined): CanvasBadge[] {
  const badges: CanvasBadge[] = [];
  const push = (id: string, label: string, tone: BadgeTone) => {
    if (!badges.some((badge) => badge.id === id)) badges.push({ id, label, tone });
  };
  const assets = joined.assets;
  if (assets.some((asset) => asset.live === "failing")) push("failing", "Failing", "attention");
  const ranks = assets.map((asset) => asset.hotspotRank).filter((rank): rank is number => rank !== undefined);
  const top = ranks.length > 0 ? Math.min(...ranks) : undefined;
  if (top !== undefined && top <= 3) push("hotspot", `Hotspot #${top}`, "attention");
  const debt = assets.find((asset) => asset.record.kind === "code.debt" || asset.capabilities.some((view) => view.overLimitSignals > 0));
  if (debt) push("debt", trendWord(debt.record.debtTrend) === "Rising" ? "Debt rising" : "Debt", "attention");
  const changes = [...joined.changes, ...assets.flatMap((asset) => asset.trending)];
  if (changes.some((change) => change.badges.includes("New feature"))) push("new-feature", "New feature", "neutral");
  if (changes.some((change) => change.badges.includes("Large change"))) push("large-change", "Large change", "neutral");
  if (assets.some((asset) => asset.live === "changing")) push("changing", "Changing", "neutral");
  if (assets.some(sharedWithBusiness)) push("shared-business", "Shared with Business", "positive");
  return badges.slice(0, MAX_MARK_BADGES);
}

/** The object a mark stands for: its weightiest asset, or the change it is drawn as. */
function leadObject(joined: Joined): CodeObject | undefined {
  return joined.assets[0]?.object ?? joined.changes[0]?.object;
}

/** The Code object a mark stands for, so an ask from its card names and carries it. */
export function leadCodeObject(model: CodeCanvasModel, node: FieldNode): CodeObject | undefined {
  return leadObject(joinIndex(model)(node));
}

// ------------------------------------------------------------------ asks

function asks(object: Pick<CodeObject, "kind" | "title">, target: string | null, limit: number): IntentActionSpec[] {
  return actionsFor(object.kind)
    .map((id) => intentAction(id))
    .filter((action) => action !== undefined)
    .slice(0, limit)
    .map((action) => ({
      id: `${target ?? "workspace"}:${action.id}`,
      label: action.title,
      prompt: action.prompt.replaceAll("{title}", object.title),
      target,
    }));
}

// ------------------------------------------------------------------ asset browser views

function folderOf(asset: CodeAssetState): string {
  const path = asset.record.path ?? "";
  const slash = path.lastIndexOf("/");
  return slash > 0 ? path.slice(0, slash) : (asset.structure.system ?? "Top level");
}

function row(id: string, object: CodeObject, detail: string, nodeId: string | null, metric?: number): AssetRow {
  return {
    id,
    title: object.title,
    detail,
    nodeId,
    ...(metric !== undefined ? { metric } : {}),
    asks: asks(object, nodeId, MAX_ROW_ASKS),
  };
}

function words(...parts: (string | number | null | undefined | false)[]): string {
  return parts.filter((part) => part !== undefined && part !== null && part !== false && part !== "").join(" · ");
}

function percent(ppm: number): string {
  return `${Math.round(ppm / 10_000)}%`;
}

function debtByFolder(assets: readonly CodeAssetState[]): AggregateSeries {
  const totals = new Map<string, number>();
  for (const asset of assets) totals.set(folderOf(asset), (totals.get(folderOf(asset)) ?? 0) + (asset.debtScore ?? 0));
  return {
    label: "Debt by folder",
    unit: "points",
    points: [...totals]
      .filter(([, value]) => value > 0)
      .map(([folder, value]) => ({ id: folder, label: folder, value }))
      .sort((a, b) => b.value - a.value || (a.label < b.label ? -1 : 1)),
  };
}

function views(model: CodeCanvasModel, nodeFor: (assetId: string) => string | null): AssetBrowserView[] {
  const ofKind = (kind: string) => model.assets.filter((asset) => asset.record.kind === kind);
  const assetRow = (asset: CodeAssetState, detail: string, metric?: number) =>
    row(asset.record.id, asset.object, detail, nodeFor(asset.record.id), metric);

  const structure = ofKind("code.module")
    .sort((a, b) => (a.record.path ?? a.record.title).localeCompare(b.record.path ?? b.record.title))
    .map((asset) => {
      const m = asset.record.metrics;
      return assetRow(
        asset,
        words(asset.record.path, m.fanIn !== undefined && `fan in ${m.fanIn}`, m.fanOut !== undefined && `fan out ${m.fanOut}`),
        (m.fanIn ?? 0) + (m.fanOut ?? 0),
      );
    });

  const algorithms = ofKind("code.algorithm")
    .sort((a, b) => (b.record.metrics.complexity ?? 0) - (a.record.metrics.complexity ?? 0) || a.record.title.localeCompare(b.record.title))
    .map((asset) => {
      const lead = asset.algorithms[0];
      return assetRow(
        asset,
        words(asset.record.symbol ?? lead?.symbol, lead?.summary, asset.record.metrics.complexity !== undefined && `complexity ${asset.record.metrics.complexity}`),
        asset.record.metrics.complexity,
      );
    });

  const seen = new Set<string>();
  const capabilities: AssetRow[] = [];
  for (const asset of model.assets) {
    for (const view of asset.capabilities) {
      if (seen.has(view.objectId)) continue;
      seen.add(view.objectId);
      const object = { ...asset.object, kind: "code.capability", title: view.title };
      capabilities.push({
        ...row(view.objectId, object, "", nodeFor(asset.record.id), view.activeDeltas),
        detail: words(
          view.state[0]?.toUpperCase() + view.state.slice(1),
          view.maturity[0]?.toUpperCase() + view.maturity.slice(1),
          view.boundsPpm && `${percent(view.boundsPpm[0])} to ${percent(view.boundsPpm[1])} proven`,
          view.subjectDomain === "business" && "Shared with Business",
        ),
      });
    }
  }
  for (const asset of ofKind("code.capability")) {
    if (asset.capabilities.length === 0) capabilities.push(assetRow(asset, words(asset.record.maturity ?? "Unrated", asset.record.path)));
  }

  const owed = model.assets.filter((asset) => asset.debtScore !== undefined && asset.debtScore > 0);
  const debt = [...owed]
    .sort((a, b) => (b.debtScore ?? 0) - (a.debtScore ?? 0) || a.record.title.localeCompare(b.record.title))
    .map((asset) => assetRow(asset, words(trendWord(asset.record.debtTrend) ?? "No trend yet", asset.record.path), asset.debtScore));

  const hotspots = model.assets
    .filter((asset) => asset.hotspotRank !== undefined)
    .sort((a, b) => (a.hotspotRank ?? 0) - (b.hotspotRank ?? 0))
    .map((asset) => {
      const m = asset.record.metrics;
      return assetRow(
        asset,
        words(`#${asset.hotspotRank}`, m.churn30d !== undefined && `${m.churn30d} changes in 30 days`, m.complexity !== undefined && `complexity ${m.complexity}`),
        (m.churn30d ?? 0) * (m.complexity ?? 0),
      );
    });

  const trending = model.trending.map((change) =>
    row(
      change.id,
      change.object,
      words(...change.badges, `+${change.linesAdded} −${change.linesRemoved}`, `${change.filesChanged} files`),
      nodeFor(change.id) ?? change.assets.map(nodeFor).find((id) => id !== null) ?? null,
      change.linesAdded + change.linesRemoved,
    ),
  );

  return [
    { id: "structure", label: "Structure", summary: "Modules by folder and how much joins into each.", rows: structure },
    { id: "algorithms", label: "Algorithms", summary: "The algorithms that fix how the code works, most complex first.", rows: algorithms },
    { id: "capabilities", label: "Capabilities", summary: "What the code carries, read the same as on the Business canvas.", rows: capabilities },
    { id: "debt", label: "Debt", summary: "Technical debt by asset, with the trend it is on.", rows: debt, aggregate: debtByFolder(owed) },
    { id: "hotspots", label: "Hotspots", summary: "Churn times complexity, hottest first.", rows: hotspots },
    { id: "trending", label: "Trending", summary: "The largest changes and new features arriving now.", rows: trending },
  ];
}

// ------------------------------------------------------------------ the extension

type Read = {
  joined: Map<string, Joined>;
  /** Areas whose marks roll up the code of the pieces inside them. */
  areas: Set<string>;
  nodeFor: (assetId: string) => string | null;
  views: AssetBrowserView[];
};

/**
 * Roll each area's pieces up into it: a piece belongs to its goal, and a goal
 * to the goal above it, so a system's mark carries what its files carry. A
 * node that is itself drawn as code keeps its own reading.
 */
function rollUpAreas(nodes: readonly FieldNode[], joined: Map<string, Joined>): Set<string> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const direct = new Set(joined.keys());
  const rolled = new Map<string, Joined>();
  for (const id of direct) {
    const own = joined.get(id)!;
    const seen = new Set([id]);
    let parent = byId.get(id)?.goal ?? null;
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const area = byId.get(parent);
      if (!area || area.kind !== "goal") break;
      if (!direct.has(parent)) {
        const into = rolled.get(parent) ?? { assets: [], changes: [] };
        for (const asset of own.assets) if (!into.assets.includes(asset)) into.assets.push(asset);
        for (const change of own.changes) if (!into.changes.includes(change)) into.changes.push(change);
        rolled.set(parent, into);
      }
      parent = area.goal;
    }
  }
  for (const [id, into] of rolled) joined.set(id, { assets: into.assets.sort(byWeight), changes: into.changes });
  return new Set(rolled.keys());
}

/** An area's card: what the code inside it adds up to, and asks about the area as a whole. */
function areaCard(joined: Joined, node: FieldNode): HoverCardSpec {
  const { assets } = joined;
  const failing = assets.filter((asset) => asset.live === "failing").length;
  const hottest = [...assets].filter((asset) => asset.hotspotRank !== undefined).sort((a, b) => a.hotspotRank! - b.hotspotRank!)[0];
  const debt = assets.reduce((sum, asset) => sum + (asset.debtScore ?? 0), 0);
  const changes = new Set([...joined.changes, ...assets.flatMap((asset) => asset.trending)].map((change) => change.id));
  const shared = new Set(assets.flatMap((asset) => asset.capabilities.filter((view) => view.subjectDomain === "business").map((view) => view.capability)));
  const facts = [
    { label: "Assets", value: String(assets.length) },
    ...(failing > 0 ? [{ label: "Failing", value: `${failing} failing now` }] : []),
    ...(hottest ? [{ label: "Hottest", value: `#${hottest.hotspotRank} ${hottest.record.title}` }] : []),
    ...(debt > 0 ? [{ label: "Debt", value: `${debt} points` }] : []),
    ...(changes.size > 0 ? [{ label: "Trending", value: `${changes.size} ${changes.size === 1 ? "change" : "changes"}` }] : []),
    ...(shared.size > 0 ? [{ label: "Shared with Business", value: `${shared.size} ${shared.size === 1 ? "capability" : "capabilities"}` }] : []),
  ].slice(0, MAX_CARD_FIELDS);
  const actions = ["code-ask", ...(debt > 0 ? ["code-plan-paydown"] : [])].map((id) => intentAction(id)!);
  return {
    domain: CODE_DOMAIN,
    heading: "Code · Area",
    facts,
    asks: actions.map((action) => ({
      id: `${node.id}:${action.id}`,
      label: action.title,
      prompt: action.prompt.replaceAll("{title}", node.title),
      target: node.id,
    })),
  };
}

/** The Code domain's contract-1 extension over one measured model. */
export function createLiveCodeDomainExtension(model: CodeCanvasModel): DomainCanvasExtension {
  // One read per context: describe, hover cards and views share it, as in the host's preview.
  const reads = new WeakMap<DomainCanvasContext, Read>();
  const read = (context: DomainCanvasContext): Read => {
    const known = reads.get(context);
    if (known) return known;
    const join = joinIndex(model);
    const joined = new Map<string, Joined>();
    const byAsset = new Map<string, string>();
    for (const node of context.graph.nodes) {
      const found = join(node);
      if (found.assets.length === 0 && found.changes.length === 0) continue;
      joined.set(node.id, found);
      for (const asset of found.assets) if (!byAsset.has(asset.record.id)) byAsset.set(asset.record.id, node.id);
      for (const change of found.changes) if (!byAsset.has(change.id)) byAsset.set(change.id, node.id);
    }
    const nodeFor = (assetId: string) => byAsset.get(assetId) ?? null;
    const areas = rollUpAreas(context.graph.nodes, joined);
    const next = { joined, areas, nodeFor, views: views(model, nodeFor) };
    reads.set(context, next);
    return next;
  };
  return {
    id: CODE_DOMAIN,
    label: "Code",
    contract: ATLAS_CONTRACT,
    describe(context) {
      return [...read(context).joined].flatMap(([nodeId, joined]): CanvasObjectDescriptor[] => {
        const lead = leadObject(joined);
        if (!lead) return [];
        const kind = read(context).areas.has(nodeId) ? "area" : kindWord(lead.kind);
        return [{ nodeId, domain: CODE_DOMAIN, kind, badges: assetBadges(joined) }];
      });
    },
    hoverCard(object, node, context): HoverCardSpec | null {
      const { joined: all, areas } = read(context);
      const joined = all.get(node.id);
      const lead = joined && leadObject(joined);
      if (!lead || object.domain !== CODE_DOMAIN) return null;
      if (areas.has(node.id)) return areaCard(joined, node);
      return {
        domain: CODE_DOMAIN,
        heading: `Code · ${lead.hover.kindLabel}`,
        facts: lead.hover.fields.map((field) => ({ label: field.label, value: field.value })),
        asks: asks(lead, node.id, MAX_CARD_ACTIONS),
      };
    },
    assetViews(context) {
      return read(context).views;
    },
  };
}

/** The part of the host's `DomainCanvasRegistry` a mount uses; the host's registry is one. */
export type CanvasRegistry = {
  register(extension: DomainCanvasExtension): () => void;
  list(): readonly DomainCanvasExtension[];
};

export type LiveCodeMount = {
  /** Mount the code measured now, or take the domain down when there is none. */
  update(model: CodeCanvasModel | null): void;
  current(): DomainCanvasExtension | null;
  dispose(): void;
};

/**
 * Keep the live Code domain registered while its model changes. The host
 * rereads when its registry's list changes, so each refresh replaces the
 * registration. The live domain replaces the host's Code preview rather than
 * sitting beside it, so a registry that already holds another "code" domain
 * is refused instead of drawing every mark twice.
 */
export function mountLiveCodeDomain(registry: CanvasRegistry, model: CodeCanvasModel | null = null): LiveCodeMount {
  let mounted: { extension: DomainCanvasExtension; remove: () => void } | null = null;
  const update = (next: CodeCanvasModel | null) => {
    const other = registry.list().find((item) => item.id === CODE_DOMAIN && item !== mounted?.extension);
    if (other) {
      throw new Error('This registry already hosts a "code" domain; mount the live Code domain in place of the preview.');
    }
    mounted?.remove();
    mounted = null;
    if (!next) return;
    const extension = createLiveCodeDomainExtension(next);
    mounted = { extension, remove: registry.register(extension) };
  };
  update(model);
  return {
    update,
    current: () => mounted?.extension ?? null,
    dispose: () => update(null),
  };
}

// ------------------------------------------------------------------ the editor as a host

const DIAGRAM_KIND: Partial<Record<string, NodeKind>> = {
  cluster: "goal",
  system: "goal",
  lifecycle: "goal",
  "behavioral-lifecycle": "goal",
  stage: "goal",
  "behavioral-stage": "goal",
  "module-group": "goal",
};

export type DiagramEntity = {
  id: string;
  label?: string;
  kind?: string;
  evidence?: string | null;
  /** The entity that contains it: a file's module group or system, a system's cluster. */
  parent?: string | null;
};

/**
 * The editor's diagram read as the graph a domain extension receives: one node
 * per entity, its container as its goal (so containers roll up their code), and
 * its first code block as evidence.
 */
export function fieldGraphFromDiagram(entities: readonly DiagramEntity[]): FieldGraph {
  return {
    nodes: entities.map((entity) => ({
      id: entity.id,
      kind: DIAGRAM_KIND[entity.kind ?? ""] ?? "artifact",
      title: entity.label ?? entity.id,
      state: "quiet",
      rung: null,
      owner: null,
      agent: null,
      goal: entity.parent ?? null,
      wave: null,
      since: null,
      evidence: entity.evidence ?? null,
    })),
    edges: [],
    waves: [],
    unknowns: [],
    derived: true,
  };
}

