import { For, Show, createMemo } from "solid-js";
import { Dynamic } from "solid-js/web";

import { ControlIcon } from "../components/ControlIcon";
import type { DiagramDiffStatus, DiagramEntityTestRecord, DiffStatusMap } from "../lib/diagram-elements";
import { resolveNodeShape } from "./layout/shapes";
import type { InteractionService } from "./InteractionService";
import type { PresentationStateService } from "./PresentationStateService";
import type { TransitionService } from "./TransitionService";
import { getCardComponent } from "./cards/CardRegistry";
import { HealthGlyph } from "./HealthGlyph";
import { CodeMark, type CodeMarkBinding } from "./CodeMark";

export type { CodeMarkBinding };
import { healthEncoding, type HealthOverlayBinding } from "./health-overlay";
import type { GraphZoomTier } from "./cards/card-types";
import type { GraphDefinition, GraphNode } from "./layout/types";
import type { GuideRole } from "../lib/code-canvas/islands";
import { coverageAlpha, coverageBucket, safeCoverage } from "./test-overlay";

const NAVIGABLE_KINDS = new Set([
  "cluster", "system", "external",
  "lifecycle", "behavioral-lifecycle",
  "stage", "behavioral-stage",
]);

type NodeLayerProps = {
  graph: GraphDefinition;
  zoom: number;
  interaction: InteractionService;
  transition: TransitionService;
  presentation: PresentationStateService;
  playableNodeIds?: Set<string>;
  testByEntity?: Record<string, DiagramEntityTestRecord>;
  testsVisible?: boolean;
  diffStatusMap?: DiffStatusMap;
  diffVisible?: boolean;
  health?: HealthOverlayBinding;
  code?: CodeMarkBinding;
  /** The nodes that carry a Code mark at the camera's scale (islands far out, pieces up close). */
  codeMarked?: ReadonlySet<string>;
  /** The part a node plays in the intent-bar answer on the map, if any. */
  guideRole?: (nodeId: string) => GuideRole | undefined;
  onNodeTap?: (nodeId: string, kind: string, label: string) => void;
  onNodeAnchor: (rect: DOMRect, shape: string) => void;
  onNodeInfo?: (nodeId: string, kind: string, label: string) => void;
};

type GraphNodeItemProps = {
  node: GraphNode;
  childMap: Map<string, GraphNode[]>;
  zoom: number;
  interaction: InteractionService;
  transition: TransitionService;
  playableNodeIds?: Set<string>;
  onNodeInfo?: (nodeId: string, kind: string, label: string) => void;
  presentation: PresentationStateService;
  onNodeTap?: (nodeId: string, kind: string, label: string) => void;
  onNodeAnchor: (rect: DOMRect, shape: string) => void;
  testByEntity?: Record<string, DiagramEntityTestRecord>;
  testsVisible?: boolean;
  diffStatusMap?: DiffStatusMap;
  diffVisible?: boolean;
  health?: HealthOverlayBinding;
  code?: CodeMarkBinding;
  /** The nodes that carry a Code mark at the camera's scale (islands far out, pieces up close). */
  codeMarked?: ReadonlySet<string>;
  /** The part a node plays in the intent-bar answer on the map, if any. */
  guideRole?: (nodeId: string) => GuideRole | undefined;
  parentLeft?: number;
  parentTop?: number;
};

function floatSeed(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = ((hash << 5) - hash + id.charCodeAt(i)) | 0;
  }
  return Math.abs(hash % 100) / 100;
}

function computeZoomTier(node: GraphNode, zoom: number): GraphZoomTier {
  const renderedWidth = (node.size?.width ?? 150) * zoom;

  if (renderedWidth < 16) return "dot";
  if (renderedWidth < 30) return "icon";
  if (renderedWidth < 80) return "label";
  return "full";
}

function clampGlowOpacity(glow: number): number {
  return Math.max(0, Math.min(1, glow));
}

function sortNodes(nodes: GraphNode[]) {
  return [...nodes].sort((a, b) => {
    const ay = a.position?.y ?? 0;
    const by = b.position?.y ?? 0;
    if (ay !== by) return ay - by;
    return (a.position?.x ?? 0) - (b.position?.x ?? 0);
  });
}

const DRILLABLE_KINDS = new Set([
  "cluster", "behavioral-lifecycle-group", "system", "external",
  "lifecycle", "behavioral-lifecycle", "stage", "behavioral-stage",
]);

function GraphNodeItem(props: GraphNodeItemProps) {
  const childNodes = () => props.childMap.get(props.node.id) ?? [];
  const hasChildren = () => childNodes().length > 0;
  const isDrillable = () => DRILLABLE_KINDS.has(props.node.kind);

  const rect = () => props.presentation.composedRect(props.node.id);
  const absoluteLeft = () => rect().left;
  const absoluteTop = () => rect().top;
  const width = () => rect().width;
  const height = () => rect().height;
  const relativeLeft = () => absoluteLeft() - (props.parentLeft ?? 0);
  const relativeTop = () => absoluteTop() - (props.parentTop ?? 0);

  const visual = () => props.presentation.state(props.node.id);
  const hoverPhase = () => props.presentation.hoverPhase(props.node.id);
  const isElevated = () => hoverPhase() !== "idle";
  const zoomTier = () => computeZoomTier(props.node, props.zoom);
  const Card = () =>
    getCardComponent(props.node.kind, hasChildren());
  const testRecord = () => {
    if (!props.testsVisible) return null;
    return props.testByEntity?.[props.node.id] ?? null;
  };
  const testStatus = () => testRecord()?.status ?? null;
  const cov = () => safeCoverage(testRecord()?.coveragePct);
  const bucket = () => coverageBucket(cov());
  const diffStatus = (): DiagramDiffStatus | undefined => {
    if (!props.diffVisible) return undefined;
    return props.diffStatusMap?.get(props.node.id);
  };
  const isDiffGhost = () => diffStatus() === "removed";
  const healthRecord = () => props.health?.classificationFor(props.node.id);
  const health = () => {
    const record = healthRecord();
    return record ? healthEncoding(record.label) : undefined;
  };

  const codeObject = () => {
    const object = props.code?.objectFor(props.node.id);
    if (!object) return undefined;
    if (props.codeMarked) return props.codeMarked.has(props.node.id) ? object : undefined;
    return object.kind === "area" && hasChildren() ? undefined : object;
  };
  const guideRole = () => props.guideRole?.(props.node.id);
  const codeMark = (inline: boolean) => (
    <Show when={!isDiffGhost() && codeObject()}>
      {(object) => (
        <CodeMark
          nodeId={props.node.id}
          nodeLabel={props.node.label}
          object={object()}
          tier={zoomTier()}
          besideInfo={
            !hasChildren() &&
            (zoomTier() === "label" || zoomTier() === "full") &&
            NAVIGABLE_KINDS.has(props.node.kind)
          }
          inline={inline}
          binding={props.code!}
        />
      )}
    </Show>
  );

  const isFloating = () =>
    !hasChildren() &&
    !isElevated() &&
    !props.interaction.dimmedNodes().has(props.node.id) &&
    !props.transition.enteringNodeIds().has(props.node.id) &&
    !props.transition.exitingNodeIds().has(props.node.id);

  const setHovered = (hovered: boolean) => {
    props.interaction.setHoveredNodeId(hovered ? props.node.id : null);
    props.presentation.setHoverTarget(props.node.id, hovered, hasChildren());
  };

  return (
    <div
      classList={{
        "graph-node": true,
        dimmed: props.interaction.dimmedNodes().has(props.node.id),
        entering: props.transition.enteringNodeIds().has(props.node.id),
        exiting: props.transition.exitingNodeIds().has(props.node.id),
        "is-compound": hasChildren(),
        "is-hovered": hoverPhase() === "hovered",
        "is-selected": props.interaction.selectedNodeIds().has(props.node.id),
        "is-settling": hoverPhase() === "settling",
      }}
      data-kind={props.node.kind}
      data-node-id={props.node.id}
      data-test-status={testStatus() ?? undefined}
      data-diff-status={diffStatus()}
      data-health-label={health()?.label}
      data-health-tone={health()?.tone}
      data-test-coverage={bucket() === "none" ? undefined : bucket()}
      data-zoom-tier={zoomTier()}
      data-guide-role={guideRole()}
      style={{
        left: `${relativeLeft()}px`,
        top: `${relativeTop()}px`,
        width: `${width()}px`,
        height: `${height()}px`,
        "--node-transition-delay": props.transition.getNodeDelay(props.node.id),
        "--float-seed": String(floatSeed(props.node.id)),
        "--test-coverage-alpha": String(coverageAlpha(cov())),
      }}
      onMouseEnter={() => { if (!isDiffGhost()) setHovered(true); }}
      onMouseLeave={() => {
        props.code?.onLeave(props.node.id);
        if (!isDiffGhost()) setHovered(false);
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (isDiffGhost()) return;
        if (event.ctrlKey || event.metaKey) {
          props.interaction.toggleSelection(props.node.id);
          return;
        }
        const el = event.currentTarget as HTMLElement;
        props.onNodeAnchor(
          el.getBoundingClientRect(),
          resolveNodeShape(props.node.kind, hasChildren()),
        );
        props.onNodeTap?.(props.node.id, props.node.kind, props.node.label);
      }}
    >
      <div
        class="graph-node-inner"
        style={{
          transform: `scale(${visual().innerScale})`,
          opacity: visual().opacity,
          "--node-glow-opacity": String(clampGlowOpacity(visual().glow)),
        }}
      >
        <span class="graph-node-select-check" aria-hidden="true">
          {"\u2713"}
        </span>
        <Show when={testStatus() === "failed" || testStatus() === "passed"}>
          <span
            class="graph-node-test-badge"
            classList={{
              "graph-node-test-badge--failed": testStatus() === "failed",
              "graph-node-test-badge--passed": testStatus() === "passed",
            }}
            aria-hidden="true"
          >
            <Show
              when={testStatus() === "failed"}
              fallback={"\u2713"}
            >
              <svg
                width="10"
                height="10"
                viewBox="0 0 10 10"
                aria-hidden="true"
                style={{ "flex-shrink": 0 }}
              >
                <path
                  d="M1 1 L9 9 M9 1 L1 9"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  fill="none"
                />
              </svg>
            </Show>
          </span>
        </Show>
        <Show when={health()}>
          {(encoding) => (
            <button
              type="button"
              class="graph-node-health-badge"
              classList={{
                "is-inspected": props.health?.inspectedId() === props.node.id,
              }}
              title={encoding().title}
              aria-label={`Graph health: ${encoding().title}. Inspect ${props.node.label}`}
              aria-controls="health-inspector"
              onClick={(event) => {
                event.stopPropagation();
                props.health?.onInspect(props.node.id, props.node.label);
              }}
            >
              <HealthGlyph kind={encoding().glyph} />
            </button>
          )}
        </Show>
        <div classList={{ "graph-node-float": true, "is-floating": isFloating() }}>
          {/* Far out (L0, L1) only the island a node sits in carries a mark; up close (L2, L3) each piece
              does, and an area drawn open around its pieces leaves the marking to them.
              The mark floats with its card, so it keeps clear of the label as the card drifts. */}
          <Show when={!hasChildren()}>{codeMark(false)}</Show>
          <Dynamic
            component={Card()}
            node={props.node}
            zoomTier={zoomTier()}
            accessory={hasChildren() ? codeMark(true) : undefined}
          >
            <For each={sortNodes(childNodes())}>
              {(child) => (
                <GraphNodeItem
                  node={child}
                  childMap={props.childMap}
                  zoom={props.zoom}
                  interaction={props.interaction}
                  transition={props.transition}
                  presentation={props.presentation}
                  onNodeTap={props.onNodeTap}
            onNodeAnchor={props.onNodeAnchor}
                  onNodeInfo={props.onNodeInfo}
                  playableNodeIds={props.playableNodeIds}
                  testByEntity={props.testByEntity}
                  testsVisible={props.testsVisible}
                  diffStatusMap={props.diffStatusMap}
                  diffVisible={props.diffVisible}
                  health={props.health}
                  code={props.code}
                  codeMarked={props.codeMarked}
                  guideRole={props.guideRole}
                  parentLeft={absoluteLeft()}
                  parentTop={absoluteTop()}
                />
              )}
            </For>
          </Dynamic>
        </div>
        <Show when={
          !hasChildren() &&
          (zoomTier() === "label" || zoomTier() === "full")
        }>
          <Show when={NAVIGABLE_KINDS.has(props.node.kind) && !isDiffGhost()}>
            <button
              type="button"
              class="graph-node-info-btn"
              title="View details"
              onClick={(event) => {
                event.stopPropagation();
                if (isDiffGhost()) return;
                props.onNodeInfo?.(props.node.id, props.node.kind, props.node.label);
              }}
            >
              <ControlIcon kind="info" />
            </button>
          </Show>
          <Show when={isDrillable() && !hasChildren() && !isDiffGhost()}>
            <span class="graph-node-drill-indicator" title="Click to explore">
              <ControlIcon kind="chevron-right" />
            </span>
          </Show>
          <Show when={props.playableNodeIds?.has(props.node.id) && !isDiffGhost()}>
            <span class="graph-node-behavior-indicator" title="Has behaviors">
              <ControlIcon kind="play" />
            </span>
          </Show>
        </Show>
      </div>
    </div>
  );
}

export function NodeLayer(props: NodeLayerProps) {
  const childMap = createMemo(() => {
    const next = new Map<string, GraphNode[]>();

    for (const node of props.graph.nodes) {
      if (!node.parent) continue;
      const siblings = next.get(node.parent) ?? [];
      siblings.push(node);
      next.set(node.parent, siblings);
    }

    return next;
  });

  const nodeById = createMemo(() => {
    return new Map(props.graph.nodes.map((node) => [node.id, node]));
  });

  const rootNodes = createMemo(() => {
    return sortNodes(
      props.graph.nodes.filter(
        (node) => !node.parent || !nodeById().has(node.parent),
      ),
    );
  });

  return (
    <div class="node-layer">
      <For each={rootNodes()}>
        {(node) => (
          <GraphNodeItem
            node={node}
            childMap={childMap()}
            zoom={props.zoom}
            interaction={props.interaction}
            transition={props.transition}
            presentation={props.presentation}
            onNodeTap={props.onNodeTap}
            onNodeAnchor={props.onNodeAnchor}
            onNodeInfo={props.onNodeInfo}
            playableNodeIds={props.playableNodeIds}
            testByEntity={props.testByEntity}
            testsVisible={props.testsVisible}
            diffStatusMap={props.diffStatusMap}
            diffVisible={props.diffVisible}
            health={props.health}
            code={props.code}
            codeMarked={props.codeMarked}
            guideRole={props.guideRole}
          />
        )}
      </For>
    </div>
  );
}
