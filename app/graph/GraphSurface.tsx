import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";

import type { DiagramEntityTestRecord, DiffStatusMap, DiagramElementDefinition, CombinedData } from "../lib/diagram-elements";
import type { GraphSelectionApi, PromptSelectionItem } from "./graph-selection";
import {
  BaseEdgeLayer,
  EdgeHitLayer,
  HighlightedEdgeLayer,
  TransportLayer,
} from "./EdgeLayer";
import { GraphViewport, type ViewportHandle } from "./GraphViewport";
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
};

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
    <div class="graph-surface-root" style={{ position: "relative", width: "100%", height: "100%" }}>
      <GraphViewport
        graph={activeGraph()}
        fitKey={`${activeGraph().id}:${fitVersion()}`}
        onZoomChange={setZoomLevel}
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
