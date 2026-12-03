import { select } from "d3-selection";
import "d3-transition";
import { zoom, zoomIdentity, type D3ZoomEvent, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import { createEffect, createMemo, createSignal, onCleanup, onMount, type ParentComponent } from "solid-js";

import {
  frameLocatorInViewport,
  interpolatePortalRect,
  portalMorphDurationMs,
  type ScreenBox,
} from "../lib/artifact-zoom/rungs";
import type { GraphDefinition, GraphEdge, GraphNode } from "./layout/types";

/** What covers the viewport's edges (a lens, an answer card, the intent bar), in px. */
export type ViewportCover = { left?: number; right?: number; top?: number; bottom?: number };

/**
 * Zoom bounds for framing nodes: the camera never goes past `maxK` nor stays under `minK`, and
 * frames them in the part of the viewport `cover` leaves free. When they cannot all fit at
 * `minK`, it centres on the first of them, so the one that matters most is always in view.
 */
export type FrameOptions = { minK?: number; maxK?: number; padding?: number; cover?: ViewportCover };

export type PortalOptions = {
  readonly reducedMotion?: boolean;
  readonly locator?: ScreenBox;
  readonly onFrame?: (rect: ScreenBox, t: number) => void;
  readonly onComplete?: (rect: ScreenBox) => void;
};

export type PortalMorphHandle = {
  readonly elementId: string;
  readonly originRect: ScreenBox;
  readonly targetRect: ScreenBox;
  readonly durationMs: number;
  readonly reducedMotion: boolean;
  readonly locatorFrame: ScreenBox | null;
  readonly rectAt: (t: number) => ScreenBox;
  readonly cancel: () => void;
};

export type RestoreCameraOptions = {
  readonly durationMs?: number;
  readonly onComplete?: () => void;
};

export type ViewportHandle = {
  zoomToNodes: (nodeIds: string[], animate?: boolean) => void;
  /** Frame nodes within zoom bounds; returns false when none of them is drawn. */
  frameNodes: (nodeIds: readonly string[], options?: FrameOptions, animate?: boolean) => boolean;
  /** Whether every one of the nodes is in the viewport's free part now, `inset` px clear of its edges. */
  nodesInView: (nodeIds: readonly string[], inset?: number, cover?: ViewportCover) => boolean;
  /** Compute the viewport-space CSS bounding box of a node or edge for portal morph origin. */
  screenBoxOf: (elementId: string) => ScreenBox | null;
  /** Start a 480 ms (200 ms reduced-motion) portal morph from `screenBoxOf(elementId)` into `viewerRect`. */
  portal: (elementId: string, viewerRect: ScreenBox, options?: PortalOptions) => PortalMorphHandle | null;
  saveCameraState: () => ZoomTransform;
  /** Restore a stored camera transform, assigning the exact stored value verbatim at transition end. */
  restoreCameraState: (state: ZoomTransform, animate?: boolean, options?: RestoreCameraOptions) => void;
  lockCamera: () => void;
  unlockCamera: () => void;
  currentTransform: () => ZoomTransform;
  viewportSize: () => { width: number; height: number };
};

type GraphViewportProps = {
  graph: GraphDefinition;
  fitKey: string;
  onZoomChange?: (zoomLevel: number) => void;
  /** The zoom that fits the whole graph in the viewport, told whenever it is recomputed. */
  onFitScale?: (k: number) => void;
  onViewportReady?: (handle: ViewportHandle) => void;
};

function getNodeBounds(nodes: GraphNode[]) {
  if (nodes.length === 0) {
    return { minX: 0, minY: 0, maxX: 320, maxY: 240 };
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const node of nodes) {
    const width = node.size?.width ?? 150;
    const height = node.size?.height ?? 60;
    const x = node.position?.x ?? 0;
    const y = node.position?.y ?? 0;
    minX = Math.min(minX, x - width / 2);
    minY = Math.min(minY, y - height / 2);
    maxX = Math.max(maxX, x + width / 2);
    maxY = Math.max(maxY, y + height / 2);
  }

  return { minX, minY, maxX, maxY };
}

function getEdgeSceneBounds(edge: GraphEdge, nodeById: ReadonlyMap<string, GraphNode>) {
  const points: Array<{ x: number; y: number }> = [];
  const src = nodeById.get(edge.source);
  const dst = nodeById.get(edge.target);
  if (src?.position) points.push(src.position);
  if (edge.bendPoints?.length) points.push(...edge.bendPoints);
  if (dst?.position) points.push(dst.position);
  if (points.length === 0) return null;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of points) {
    minX = Math.min(minX, pt.x);
    minY = Math.min(minY, pt.y);
    maxX = Math.max(maxX, pt.x);
    maxY = Math.max(maxY, pt.y);
  }
  return { minX, minY, maxX, maxY };
}

/** Pure helper computing a node or edge's viewport CSS bounding box under `t`. */
export function computeElementScreenBox(
  graph: Pick<GraphDefinition, "nodes" | "edges">,
  elementId: string,
  t: Pick<ZoomTransform, "apply">,
): ScreenBox | null {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const node = nodeById.get(elementId);
  if (node) {
    const box = getNodeBounds([node]);
    const [left, top] = t.apply([box.minX, box.minY]);
    const [right, bottom] = t.apply([box.maxX, box.maxY]);
    return {
      x: left,
      y: top,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
    };
  }
  const edge = graph.edges.find((e) => e.id === elementId);
  if (!edge) return null;
  const edgeBox = getEdgeSceneBounds(edge, nodeById);
  if (!edgeBox) return null;
  const [left, top] = t.apply([edgeBox.minX, edgeBox.minY]);
  const [right, bottom] = t.apply([edgeBox.maxX, edgeBox.maxY]);
  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

/** Pure helper creating a deterministic 480 ms (200 ms reduced-motion) portal morph plan. */
export function createPortalMorphPlan(
  elementId: string,
  originRect: ScreenBox,
  viewerRect: ScreenBox,
  options: Pick<PortalOptions, "reducedMotion" | "locator"> = {},
): Omit<PortalMorphHandle, "cancel"> {
  const reducedMotion = Boolean(options.reducedMotion);
  const durationMs = portalMorphDurationMs(reducedMotion);
  const origin: ScreenBox = { ...originRect };
  const target: ScreenBox = { ...viewerRect };
  const locatorFrame = options.locator
    ? frameLocatorInViewport(options.locator, target)
    : null;
  return {
    elementId,
    originRect: origin,
    targetRect: target,
    durationMs,
    reducedMotion,
    locatorFrame,
    rectAt: (t: number) => interpolatePortalRect(origin, target, t),
  };
}

function computeTransformForBounds(
  viewportWidth: number,
  viewportHeight: number,
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  padding = 48,
  { minK = 0.1, maxK = 4 }: { minK?: number; maxK?: number } = {},
): ZoomTransform {
  const graphWidth = Math.max(bounds.maxX - bounds.minX, 1);
  const graphHeight = Math.max(bounds.maxY - bounds.minY, 1);
  const fit = Math.min(
    (viewportWidth - padding * 2) / graphWidth,
    (viewportHeight - padding * 2) / graphHeight,
  );
  const scale = Math.max(0.1, Math.min(12, Math.max(minK, Math.min(maxK, fit))));

  const translateX = viewportWidth / 2 - (bounds.minX + graphWidth / 2) * scale;
  const translateY = viewportHeight / 2 - (bounds.minY + graphHeight / 2) * scale;

  return zoomIdentity.translate(translateX, translateY).scale(scale);
}

export const GraphViewport: ParentComponent<GraphViewportProps> = (props) => {
  const [transform, setTransform] = createSignal<ZoomTransform>(zoomIdentity);
  const [locked, setLocked] = createSignal(false);

  let viewportEl: HTMLDivElement | undefined;
  let zoomBehavior: ZoomBehavior<HTMLDivElement, unknown> | undefined;
  let resizeObserver: ResizeObserver | undefined;
  let activePortalRaf: number | undefined;

  const nodeById = createMemo(() => new Map(props.graph.nodes.map((n) => [n.id, n])));
  const bounds = createMemo(() => getNodeBounds(props.graph.nodes));
  const sceneSize = createMemo(() => {
    const current = bounds();
    return {
      width: Math.max(current.maxX + 96, 320),
      height: Math.max(current.maxY + 96, 240),
    };
  });

  const cancelActivePortal = () => {
    if (activePortalRaf !== undefined) {
      window.cancelAnimationFrame(activePortalRaf);
      activePortalRaf = undefined;
    }
  };

  const applyTransform = (
    t: ZoomTransform,
    animate = false,
    options?: { durationMs?: number; verbatimEnd?: boolean; onComplete?: () => void },
  ) => {
    if (!viewportEl || !zoomBehavior) return;
    const sel = select(viewportEl);
    if (animate) {
      const duration = options?.durationMs ?? 600;
      sel
        .transition()
        .duration(duration)
        .call(zoomBehavior.transform, t)
        .on("end", () => {
          if (options?.verbatimEnd && viewportEl && zoomBehavior) {
            select(viewportEl).call(zoomBehavior.transform, t);
            setTransform(t);
          }
          options?.onComplete?.();
        });
    } else {
      sel.call(zoomBehavior.transform, t);
      if (options?.verbatimEnd) setTransform(t);
      options?.onComplete?.();
    }
  };

  const fitBounds = () => {
    if (!viewportEl || !zoomBehavior || props.graph.nodes.length === 0) return;
    const width = viewportEl.clientWidth;
    const height = viewportEl.clientHeight;
    if (!width || !height) return;
    const fit = computeTransformForBounds(width, height, bounds());
    props.onFitScale?.(fit.k);
    applyTransform(fit);
  };

  // --- Imperative camera handle ---

  const handle: ViewportHandle = {
    zoomToNodes(nodeIds, animate = true) {
      if (!viewportEl || !zoomBehavior) return;
      const nodes = nodeIds.map((id) => nodeById().get(id)).filter(Boolean) as GraphNode[];
      if (nodes.length === 0) return;

      const nodeBounds = getNodeBounds(nodes);
      const width = viewportEl.clientWidth;
      const height = viewportEl.clientHeight;
      if (!width || !height) return;

      applyTransform(computeTransformForBounds(width, height, nodeBounds, 80), animate);
    },

    frameNodes(nodeIds, options = {}, animate = true) {
      if (!viewportEl || !zoomBehavior) return false;
      const nodes = nodeIds.map((id) => nodeById().get(id)).filter(Boolean) as GraphNode[];
      if (nodes.length === 0) return false;
      const { left = 0, right = 0, top = 0, bottom = 0 } = options.cover ?? {};
      const width = Math.max(120, viewportEl.clientWidth - left - right);
      const height = Math.max(120, viewportEl.clientHeight - top - bottom);
      if (!viewportEl.clientWidth || !viewportEl.clientHeight) return false;
      const padding = options.padding ?? 80;
      let box = getNodeBounds(nodes);
      const fits = Math.min((width - padding * 2) / Math.max(box.maxX - box.minX, 1), (height - padding * 2) / Math.max(box.maxY - box.minY, 1));
      if (options.minK !== undefined && fits < options.minK) box = getNodeBounds(nodes.slice(0, 1));
      const t = computeTransformForBounds(width, height, box, padding, options);
      applyTransform(zoomIdentity.translate(t.x + left, t.y + top).scale(t.k), animate);
      return true;
    },

    nodesInView(nodeIds, inset = 24, cover = {}) {
      if (!viewportEl) return false;
      const nodes = nodeIds.map((id) => nodeById().get(id)).filter(Boolean) as GraphNode[];
      if (nodes.length === 0) return false;
      const t = transform();
      const box = getNodeBounds(nodes);
      const [left, top] = t.apply([box.minX, box.minY]);
      const [right, bottom] = t.apply([box.maxX, box.maxY]);
      return (
        left >= (cover.left ?? 0) + inset &&
        top >= (cover.top ?? 0) + inset &&
        right <= viewportEl.clientWidth - (cover.right ?? 0) - inset &&
        bottom <= viewportEl.clientHeight - (cover.bottom ?? 0) - inset
      );
    },

    screenBoxOf(elementId) {
      return computeElementScreenBox(props.graph, elementId, transform());
    },

    portal(elementId, viewerRect, options = {}) {
      const originRect = computeElementScreenBox(props.graph, elementId, transform());
      if (!originRect) return null;
      cancelActivePortal();
      const reducedMotion =
        options.reducedMotion ??
        (typeof window !== "undefined" &&
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      const plan = createPortalMorphPlan(elementId, originRect, viewerRect, {
        reducedMotion,
        locator: options.locator,
      });

      let cancelled = false;
      const cancel = () => {
        cancelled = true;
        cancelActivePortal();
      };

      if (options.onFrame || options.onComplete) {
        const start = typeof performance !== "undefined" ? performance.now() : Date.now();
        options.onFrame?.(plan.rectAt(0), 0);
        const tick = (now: number) => {
          if (cancelled) return;
          const t = plan.durationMs > 0 ? Math.min(1, (now - start) / plan.durationMs) : 1;
          const rect = plan.rectAt(t);
          options.onFrame?.(rect, t);
          if (t < 1) {
            activePortalRaf = window.requestAnimationFrame(tick);
          } else {
            activePortalRaf = undefined;
            options.onComplete?.(plan.targetRect);
          }
        };
        if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
          activePortalRaf = window.requestAnimationFrame(tick);
        } else {
          options.onFrame?.(plan.rectAt(1), 1);
          options.onComplete?.(plan.targetRect);
        }
      }

      return { ...plan, cancel };
    },

    saveCameraState() {
      const current = transform();
      return zoomIdentity.translate(current.x, current.y).scale(current.k);
    },

    restoreCameraState(state, animate = true, options) {
      applyTransform(state, animate, {
        durationMs: options?.durationMs,
        verbatimEnd: true,
        onComplete: options?.onComplete,
      });
    },

    currentTransform() {
      return transform();
    },

    viewportSize() {
      return {
        width: viewportEl?.clientWidth ?? 800,
        height: viewportEl?.clientHeight ?? 600,
      };
    },

    lockCamera() {
      if (!viewportEl || !zoomBehavior) return;
      setLocked(true);
      const sel = select(viewportEl);
      sel.on(".zoom", null);
    },

    unlockCamera() {
      if (!viewportEl || !zoomBehavior) return;
      setLocked(false);
      const sel = select(viewportEl);
      sel.call(zoomBehavior);
      sel.on("dblclick.zoom", null);
    },
  };

  onMount(() => {
    if (!viewportEl) return;

    zoomBehavior = zoom<HTMLDivElement, unknown>()
      .scaleExtent([0.1, 12])
      .on("zoom", (event: D3ZoomEvent<HTMLDivElement, unknown>) => {
        setTransform(event.transform);
        props.onZoomChange?.(event.transform.k);
      });

    const selection = select(viewportEl);
    selection.call(zoomBehavior);
    selection.on("dblclick.zoom", null);

    resizeObserver = new ResizeObserver(() => {
      fitBounds();
    });
    resizeObserver.observe(viewportEl);

    requestAnimationFrame(() => {
      fitBounds();
    });

    props.onViewportReady?.(handle);
  });

  createEffect(() => {
    props.fitKey;
    requestAnimationFrame(() => {
      fitBounds();
    });
  });

  onCleanup(() => {
    cancelActivePortal();
    resizeObserver?.disconnect();
  });

  return (
    <div classList={{ "graph-viewport": true, "is-camera-locked": locked() }} ref={viewportEl}>
      <div
        class="graph-scene"
        style={{
          width: `${sceneSize().width}px`,
          height: `${sceneSize().height}px`,
          transform: `translate(${transform().x}px, ${transform().y}px) scale(${transform().k})`,
        }}
      >
        {props.children}
      </div>
    </div>
  );
};
