import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";

import type { DiagramEntityTestRecord, DiffStatusMap, DiagramElementDefinition, CombinedData } from "../lib/diagram-elements";
import type { GraphSelectionApi, PromptSelectionItem } from "./graph-selection";
import {
  BaseEdgeLayer,
  EdgeHitLayer,
  HighlightedEdgeLayer,
  TransportLayer,
} from "./EdgeLayer";
import { GraphViewport, type ViewportCover, type ViewportHandle } from "./GraphViewport";
import type { HealthOverlayBinding } from "./health-overlay";
import { ShadowboxModal } from "./ShadowboxModal";
import { createSurfaceServices } from "./surface-services";
import {
  killActiveTransition,
  runDrillExit,
  runDrillEnter,
  runCollapseExit,
  runCollapseEnter,
} from "./DrillTransition";
import { captureClickRect, consumeTransitionContext } from "./drill-transition-context";
import { NodeLayer, type CodeMarkBinding } from "./NodeLayer";
import {
  drillMinZoom,
  guideMaxZoom,
  isBroad,
  markedNodes,
  zoomLevelOf,
  type PlacedGuide,
  type ZoomLevel,
} from "../lib/code-canvas/islands";
import { elementsToGraph, resolveGraphDirection } from "./layout/adapter";
import { computeElkLayout } from "./layout/elk-layout";
import type { GraphDefinition, GraphNode } from "./layout/types";
import "./styles/graph-surface.css";

type GraphSurfaceProps = {
  graphId: string;
  graph?: GraphDefinition;
  elements?: DiagramElementDefinition[];
  scenarioData?: CombinedData;
  mermaidText?: string;
  onNodeTap?: (nodeId: string, kind: string, label: string) => void;
  onNodeInfo?: (nodeId: string, kind: string, label: string) => void;
  onEdgeTap?: (edgeId: string, kind: string, label: string) => void;
  onSelectionApi?: (api: GraphSelectionApi) => void;
  testByEntity?: Record<string, DiagramEntityTestRecord>;
  testsVisible?: boolean;
  diffStatusMap?: DiffStatusMap;
  diffVisible?: boolean;
  health?: HealthOverlayBinding;
  code?: CodeMarkBinding;
  /** An intent-bar answer placed on this diagram: what it names lights up, its links draw strong. */
  guide?: PlacedGuide | null;
  /** Hands the shell the canvas scale: the level the camera is at, and up close and back. */
  onCanvasScale?: (api: CanvasScaleApi) => void;
  /** What covers the canvas edges now (a lens, the answer card), so framing keeps clear of it. */
  cover?: () => ViewportCover;
};

/** The camera's semantic scale, and the one press up close and the one press back. */
export type CanvasScaleApi = {
  level: () => ZoomLevel;
  /** True while a drill-down holds the big-picture camera to come back to. */
  drilled: () => boolean;
  /** Frame nodes up close (L2 or L3), keeping the big picture to come back to. */
  drill: (nodeIds: readonly string[]) => boolean;
  back: () => void;
};

const noMarks: ReadonlySet<string> = new Set();

const EMPTY_GRAPH: GraphDefinition = {
  id: "empty",
  nodes: [],
  edges: [],
};

function getNodeBounds(nodes: GraphNode[]) {
  if (nodes.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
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

function normalizeGraph(graph: GraphDefinition, padding = 80): GraphDefinition {
  if (graph.nodes.length === 0) return graph;

  const bounds = getNodeBounds(graph.nodes);
  const offsetX = padding - bounds.minX;
  const offsetY = padding - bounds.minY;

  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (!node.position) return node;
      return {
        ...node,
        position: {
          x: node.position.x + offsetX,
          y: node.position.y + offsetY,
        },
      };
    }),
    edges: graph.edges.map((edge) => {
      if (!edge.bendPoints?.length) return edge;

      return {
        ...edge,
        bendPoints: edge.bendPoints.map((point) => ({
          x: point.x + offsetX,
          y: point.y + offsetY,
        })),
      };
    }),
  };
}

function hasPosition(node: GraphNode) {
  return (
    !!node.position &&
    Number.isFinite(node.position.x) &&
    Number.isFinite(node.position.y)
  );
}

function needsElkLayout(graph: GraphDefinition) {
  return graph.nodes.length > 0 && graph.nodes.some((node) => !hasPosition(node));
}

async function ensureElkLayout(graph: GraphDefinition): Promise<GraphDefinition> {
  if (!needsElkLayout(graph)) {
    return graph;
  }

  const layout = await computeElkLayout(graph);
  return {
    ...graph,
    nodes: layout.nodes,
    edges: layout.edges,
  };
}

async function buildGraphDefinition(props: GraphSurfaceProps): Promise<GraphDefinition> {
  if (props.graph) {
    const graph =
      props.graph.direction ||
      !props.graphId ||
      props.graph.nodes.length === 0
        ? props.graph
        : {
            ...props.graph,
            direction: resolveGraphDirection({
              graphId: props.graphId,
              mermaidText: props.mermaidText,
              nodes: props.graph.nodes,
            }),
          };

    return normalizeGraph(await ensureElkLayout(graph));
  }

  const elements = props.elements ?? [];
  const graph = elementsToGraph(elements, {
    graphId: props.graphId,
    mermaidText: props.mermaidText,
  });

  return normalizeGraph(await ensureElkLayout(graph));
}

export function GraphSurface(props: GraphSurfaceProps) {
  const [displayedGraph, setDisplayedGraph] = createSignal<GraphDefinition>(EMPTY_GRAPH);
  const [zoomLevel, setZoomLevel] = createSignal(1);
  const [fitVersion, setFitVersion] = createSignal(0);
  const [fitScale, setFitScale] = createSignal(1);
  const [bigPicture, setBigPicture] = createSignal<import("d3-zoom").ZoomTransform | null>(null);

  const activeGraph = createMemo(() => displayedGraph());
  const { interaction, transition, presentation, transport, modalTransport, playback } =
    createSurfaceServices(activeGraph, () => EMPTY_GRAPH, () => props.scenarioData);

  let viewportHandle: ViewportHandle | undefined;
  let savedCameraState: import("d3-zoom").ZoomTransform | undefined;

  let transitionTimer: number | undefined;
  let enterAnimationFrame: number | undefined;
  let loadSequence = 0;

  const clearTransitionTimer = () => {
    if (transitionTimer) {
      window.clearTimeout(transitionTimer);
      transitionTimer = undefined;
    }
    if (enterAnimationFrame) {
      window.cancelAnimationFrame(enterAnimationFrame);
      enterAnimationFrame = undefined;
    }
  };

  const replaceDisplayedGraph = (nextGraph: GraphDefinition) => {
    setBigPicture(null);
    setDisplayedGraph(nextGraph);
    presentation.replaceGraph(nextGraph.nodes);
    setFitVersion((version) => version + 1);
  };

  const commitGraph = (nextGraph: GraphDefinition, animate: boolean) => {
    clearTransitionTimer();
    killActiveTransition();
    transition.clear();
    interaction.setHoveredNodeId(null);
    interaction.setHoveredEdgeId(null);
    const currentGraph = activeGraph();
    const previousNodeCount = currentGraph.nodes.length;

    if (transition.prefersReducedMotion()) {
      replaceDisplayedGraph(nextGraph);
      transition.clear();
      return;
    }

    // No previous nodes = initial load — skip exit, just do entry animation
    if (!animate || previousNodeCount === 0) {
      const nextNodeIds = nextGraph.nodes.map((node) => node.id);
      replaceDisplayedGraph(nextGraph);
      presentation.seedEnteringNodes(nextNodeIds);
      transition.startEnter(nextGraph.nodes);
      enterAnimationFrame = window.requestAnimationFrame(() => {
        enterAnimationFrame = undefined;
        presentation.animateToDefault(nextNodeIds);
      });
      return;
    }

    const ctx = consumeTransitionContext();
    const renderedAnchor = ctx && currentGraph.nodes.find((node) => node.id === ctx.anchorNodeId);
    const exitAnchor = renderedAnchor?.position ?? (ctx
      ? { x: ctx.anchorRect.centerX, y: ctx.anchorRect.centerY }
      : undefined);

    // CSS fallback
    const currentNodeIds = currentGraph.nodes.map((node) => node.id);
    if (currentNodeIds.length > 0) {
      for (const nodeId of currentNodeIds) {
        presentation.patch(nodeId, { opacity: 0, innerScale: 0.82, ty: 16 });
      }
      transition.startExit(currentGraph.nodes, exitAnchor);
    } else {
      transition.clear();
    }

    transitionTimer = window.setTimeout(() => {
      const nextNodeIds = nextGraph.nodes.map((node) => node.id);
      replaceDisplayedGraph(nextGraph);
      presentation.seedEnteringNodes(nextNodeIds);
      transition.startEnter(nextGraph.nodes);
      enterAnimationFrame = window.requestAnimationFrame(() => {
        enterAnimationFrame = undefined;
        presentation.animateToDefault(nextNodeIds);
      });
    }, currentNodeIds.length > 0 ? transition.exitTotalMs() : 0);
  };

  createEffect(() => {
    const graphId = props.graphId;
    const graph = props.graph;
    const elements = props.elements;
    const mermaidText = props.mermaidText;
    const sequence = ++loadSequence;

    void (async () => {
      try {
        const nextGraph = await buildGraphDefinition({
          graphId,
          graph,
          elements,
          mermaidText,
        });

        if (sequence !== loadSequence) return;

        const previousGraph = activeGraph();
        const shouldAnimate =
          previousGraph.nodes.length > 0 && previousGraph.id !== nextGraph.id;

        commitGraph(nextGraph, shouldAnimate);
      } catch (error) {
        console.error("Failed to build graph definition", error);
      }
    })();
  });

  createEffect(() => {
    const hoveredNodeId = interaction.hoveredNodeId();
    if (hoveredNodeId) {
      const exists = activeGraph().nodes.some((node) => node.id === hoveredNodeId);
      if (!exists) interaction.setHoveredNodeId(null);
    }

    const hoveredEdgeId = interaction.hoveredEdgeId();
    if (hoveredEdgeId) {
      const exists = activeGraph().edges.some((edge) => edge.id === hoveredEdgeId);
      if (!exists) interaction.setHoveredEdgeId(null);
    }
  });

  // Graph-mode playback effects (suppressed when modal owns playback)
  createEffect(() => {
    const target = playback.playbackTarget();
    if (target !== "graph") {
      // If we had saved camera state from a previous graph-mode session, restore it
      if (savedCameraState && viewportHandle) {
        interaction.clearFlowFocus();
        viewportHandle.restoreCameraState(savedCameraState);
        viewportHandle.unlockCamera();
        savedCameraState = undefined;
      }
      return;
    }

    const status = playback.status();
    if (status === "playing" && viewportHandle) {
      if (!savedCameraState) {
        savedCameraState = viewportHandle.saveCameraState();
        viewportHandle.lockCamera();
      }
      const beat = playback.currentBeat();
      if (beat && beat.kind === "path") {
        interaction.setFlowFocus(
          new Set(beat.participantNodeIds),
          new Set(beat.edgeIds),
        );
        viewportHandle.zoomToNodes(beat.participantNodeIds);
      }
    } else if (status === "idle" && viewportHandle && savedCameraState) {
      interaction.clearFlowFocus();
      viewportHandle.restoreCameraState(savedCameraState);
      viewportHandle.unlockCamera();
      savedCameraState = undefined;
    }
  });

  const playableNodeIds = createMemo(() => {
    const data = props.scenarioData;
    if (!data?.bindings) return new Set<string>();
    return new Set(Object.keys(data.bindings));
  });

  const selectedNodes = createMemo<PromptSelectionItem[]>(() => {
    const selectedIds = interaction.selectedNodeIds();
    if (selectedIds.size === 0) return [];

    const nodesById = new Map(activeGraph().nodes.map((node) => [node.id, node]));
    const next: PromptSelectionItem[] = [];
    for (const nodeId of selectedIds) {
      const node = nodesById.get(nodeId);
      if (!node) continue;
      next.push({
        id: node.id,
        kind: node.kind,
        label: node.label,
      });
    }
    return next;
  });

  const selectionApi: GraphSelectionApi = {
    selectedNodes,
    toggleSelection: interaction.toggleSelection,
    clearSelection: interaction.clearSelection,
  };

  createEffect(() => {
    props.onSelectionApi?.(selectionApi);
  });

  createEffect(() => {
    const selectedIds = interaction.selectedNodeIds();
    if (selectedIds.size === 0) return;

    const nodeIds = new Set(activeGraph().nodes.map((node) => node.id));
    for (const nodeId of selectedIds) {
      if (!nodeIds.has(nodeId)) {
        interaction.clearSelection();
        return;
      }
    }
  });

  // ---- Semantic scale: L0 and L1 are the big picture (islands), L2 and L3 up close.
  const level = createMemo(() => zoomLevelOf(zoomLevel(), fitScale()));
  const codeMarked = createMemo<ReadonlySet<string>>(() => {
    const code = props.code;
    if (!code) return noMarks;
    return markedNodes(activeGraph().nodes, code.objectFor, level());
  });
  const guideRole = (nodeId: string) => props.guide?.roles.get(nodeId);
  const guideEdges = createMemo(() => {
    const links = props.guide?.links ?? [];
    if (links.length === 0) return new Set<string>();
    const wanted = new Set(links.flatMap(([a, b]) => [`${a}\u0000${b}`, `${b}\u0000${a}`]));
    return new Set(
      activeGraph()
        .edges.filter((edge) => wanted.has(`${edge.source}\u0000${edge.target}`))
        .map((edge) => edge.id),
    );
  });

  // The answer's links draw strong unless a scenario is playing on the graph.
  createEffect(() => {
    if (playback.playbackTarget() === "graph") return;
    const edges = guideEdges();
    const roles = props.guide?.roles;
    if (edges.size === 0 && !roles?.size) {
      interaction.clearFlowFocus();
      return;
    }
    interaction.setFlowFocus(new Set(roles?.keys() ?? []), edges);
  });

  // A new answer keeps the big picture: if what it names is already clear of every cover at L0
  // or L1 the camera does not move; otherwise it frames all of it in the free part of the
  // canvas, never deeper than L1, and further out than the fit (still L0) when that is what
  // it takes to keep it clear of the answer card.
  let framedKey: number | null = null;
  createEffect(() => {
    const guide = props.guide;
    const graph = activeGraph();
    if (!guide || guide.key === 0) {
      framedKey = null;
      return;
    }
    if (guide.key === framedKey || !viewportHandle || graph.nodes.length === 0) return;
    framedKey = guide.key;
    setBigPicture(null);
    const ids = [...guide.roles.keys()].filter((id) => graph.nodes.some((node) => node.id === id));
    if (ids.length === 0) return;
    const cover = props.cover?.();
    if (isBroad(level()) && viewportHandle.nodesInView(ids, 24, cover)) return;
    viewportHandle.frameNodes(ids, { maxK: guideMaxZoom(fitScale()), padding: 60, cover });
  });

  const canvasScale: CanvasScaleApi = {
    level,
    drilled: () => bigPicture() !== null,
    drill(nodeIds) {
      if (!viewportHandle) return false;
      const saved = bigPicture() ?? viewportHandle.saveCameraState();
      const framed = viewportHandle.frameNodes(nodeIds, {
        minK: drillMinZoom(fitScale()),
        // A round up close: the hold-up with its neighbours, not one card filling the screen.
        maxK: Math.max(drillMinZoom(fitScale()), fitScale() * 3),
        padding: 40,
        cover: props.cover?.(),
      });
      if (framed) setBigPicture(() => saved);
      return framed;
    },
    back() {
      const saved = bigPicture();
      if (!saved || !viewportHandle) return;
      viewportHandle.restoreCameraState(saved);
      setBigPicture(null);
    },
  };
  createEffect(() => props.onCanvasScale?.(canvasScale));

  const closeShadowbox = () => {
    playback.stop();
  };

  // Listen for play-scenario events from DetailPanel
  const handlePlayScenario = (e: Event) => {
    const behaviorId = (e as CustomEvent).detail?.behaviorId;
    if (behaviorId) playback.start(behaviorId);
  };
  window.addEventListener("play-scenario", handlePlayScenario);

  onCleanup(() => {
    clearTransitionTimer();
    transition.clear();
    window.removeEventListener("play-scenario", handlePlayScenario);
  });

  return (
    <div
      class="graph-surface-root"
      data-zoom-level={level()}
      data-guide={props.guide && props.guide.key !== 0 ? "on" : undefined}
      style={{ position: "relative", width: "100%", height: "100%" }}
    >
      <GraphViewport
        graph={activeGraph()}
        fitKey={`${activeGraph().id}:${fitVersion()}`}
        onZoomChange={setZoomLevel}
        onFitScale={setFitScale}
        onViewportReady={(h) => { viewportHandle = h; }}
      >
        <BaseEdgeLayer
          graph={activeGraph()}
          interaction={interaction}
          transition={transition}
          presentation={presentation}
          zoom={zoomLevel()}
        />
        <HighlightedEdgeLayer
          graph={activeGraph()}
          zoom={zoomLevel()}
          interaction={interaction}
          presentation={presentation}
          transport={transport}
          onEdgeTap={props.onEdgeTap}
        />
        <NodeLayer
          graph={activeGraph()}
          zoom={zoomLevel()}
          interaction={interaction}
          transition={transition}
          presentation={presentation}
          onNodeTap={props.onNodeTap}
          onNodeAnchor={captureClickRect}
          onNodeInfo={props.onNodeInfo}
          playableNodeIds={playableNodeIds()}
          testByEntity={props.testByEntity}
          testsVisible={props.testsVisible}
          diffStatusMap={props.diffStatusMap}
          diffVisible={props.diffVisible}
          health={props.health}
          code={props.code}
          codeMarked={props.code ? codeMarked() : undefined}
          guideRole={props.guide ? guideRole : undefined}
        />
        <EdgeHitLayer
          graph={activeGraph()}
          zoom={zoomLevel()}
          interaction={interaction}
          presentation={presentation}
          transport={transport}
          onEdgeTap={props.onEdgeTap}
        />
        <TransportLayer
          graph={activeGraph()}
          zoom={zoomLevel()}
          interaction={interaction}
          presentation={presentation}
          transport={transport}
          onEdgeTap={props.onEdgeTap}
        />
      </GraphViewport>
      {/* These render OUTSIDE the zoom-transformed scene, in viewport space */}
      <ShadowboxModal
        playback={playback}
        transport={modalTransport}
        onClose={closeShadowbox}
      />
      {/* Edge type legend */}
      <div class="graph-legend">
        <details>
          <summary>Legend</summary>
          <div class="graph-legend-items">
            <div class="graph-legend-item">
              <svg width="24" height="8"><line x1="0" y1="4" x2="24" y2="4" stroke="#8b949e" stroke-width="2" /></svg>
              <span>Default</span>
            </div>
            <div class="graph-legend-item">
              <svg width="24" height="8"><line x1="0" y1="4" x2="24" y2="4" stroke="#d29922" stroke-width="2" stroke-dasharray="4 2" /></svg>
              <span>Store</span>
            </div>
            <div class="graph-legend-item">
              <svg width="24" height="8"><line x1="0" y1="4" x2="24" y2="4" stroke="#4fa9a0" stroke-width="2" /></svg>
              <span>Behavioral</span>
            </div>
            <div class="graph-legend-item">
              <svg width="24" height="8"><line x1="0" y1="4" x2="24" y2="4" stroke="#d29922" stroke-width="2" stroke-dasharray="6 4" /></svg>
              <span>Back-edge</span>
            </div>
            <div class="graph-legend-item">
              <svg width="24" height="8"><line x1="0" y1="4" x2="24" y2="4" stroke="#9D7BEE" stroke-width="2" stroke-dasharray="2 2" /></svg>
              <span>Agent</span>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}
