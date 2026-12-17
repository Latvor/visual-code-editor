/**
 * The Domain Canvas Extension contract: how a domain (Code, Business, Products, Research, ...)
 * adds its own objects, hover cards, asset browser views and intent-bar asks to the Latvor Atlas
 * canvas. Names follow the Visual-First Latvor canvas standard in three-space-ui
 * (`DomainCanvasExtension`, `CanvasObjectDescriptor`, `HoverCardSpec`, `AssetBrowserView`).
 *
 * Extensions are pure readers of what the session is already authorized to see: they receive the
 * validated snapshot and the field graph drawn from it, and return descriptions. They never fetch,
 * write or render React themselves, so a faulty domain cannot reach outside the canvas.
 */
import type { Snapshot } from "../../services/contract";
import type { FieldGraph, FieldNode } from "../field/fieldGraph";

/** What every extension reads: one authorized cut of the work, and what moved recently. */
export interface DomainCanvasContext {
  snapshot: Snapshot;
  graph: FieldGraph;
  /** Ids of pieces the realtime stream changed recently, oldest first. */
  recent: readonly string[];
}

export type BadgeTone = "neutral" | "attention" | "positive";

export interface CanvasBadge {
  id: string;
  label: string;
  tone: BadgeTone;
}

/** One mark on the canvas as a domain reads it. A node can be described by several domains. */
export interface CanvasObjectDescriptor {
  /** The graph node the object is drawn as. */
  nodeId: string;
  /** The extension that described it. */
  domain: string;
  /** The domain's own word for it, such as "module" or "hotspot". */
  kind: string;
  badges: readonly CanvasBadge[];
}

/** A question the floating intent bar can be primed with. Nothing sends until the person submits. */
export interface IntentActionSpec {
  id: string;
  label: string;
  prompt: string;
  /** The piece the words are about, or null for the workspace as a whole. */
  target: string | null;
}

export interface HoverFact {
  label: string;
  value: string;
}

/** What a domain adds to the hover card of one of its objects. */
export interface HoverCardSpec {
  domain: string;
  heading: string;
  facts: readonly HoverFact[];
  asks: readonly IntentActionSpec[];
}

export interface AggregatePoint {
  id: string;
  label: string;
  value: number;
}

/** One measure across the workspace, drawn as a small bar chart above a view's rows. */
export interface AggregateSeries {
  label: string;
  unit: string;
  points: readonly AggregatePoint[];
}

export interface AssetRow {
  id: string;
  title: string;
  detail: string;
  /** The mark this row is about, when it has one on the canvas. */
  nodeId: string | null;
  metric?: number;
  asks: readonly IntentActionSpec[];
}

/** One browseable view in a domain's asset drawer (structure, debt, hotspots, ...). */
export interface AssetBrowserView {
  id: string;
  label: string;
  /** What the view lists, said once under its tabs. */
  summary: string;
  rows: readonly AssetRow[];
  aggregate?: AggregateSeries;
}

export interface DomainCanvasExtension {
  /** Lower-case id, unique within a registry, such as "code". */
  id: string;
  /** The domain's name as people read it. */
  label: string;
  contract: 1;
  describe(context: DomainCanvasContext): readonly CanvasObjectDescriptor[];
  hoverCard(
    object: CanvasObjectDescriptor,
    node: FieldNode,
    context: DomainCanvasContext,
  ): HoverCardSpec | null;
  assetViews(context: DomainCanvasContext): readonly AssetBrowserView[];
}
