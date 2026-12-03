import { For, Show, createMemo, createSignal } from "solid-js";

import type { FigureCheck } from "../../lib/code-figures/anchor";
import {
  formatStageCaption,
  STAGE_CAPTION_MAX_WORDS,
  type ArtifactLinkedFigure,
  type FigureElement,
} from "../../lib/code-figures/figure";
import {
  allocateCallouts,
  CODE_SMELL_GLYPHS,
  displayMarkLabel,
  formatMarkAnchorAttr,
  statusForElement,
  type CalloutSeverity,
  type CodeSmellKind,
  type StageAllocation,
} from "./model";

export type ToolkitViewProps = {
  readonly figure: ArtifactLinkedFigure;
  readonly check: FigureCheck;
  readonly stage: StageAllocation;
  readonly reducedMotion: boolean;
  readonly onActivateMark: (element: FigureElement) => void;
};

function renderMarkItem(
  element: FigureElement,
  check: FigureCheck,
  onActivateMark: (element: FigureElement) => void,
  extra?: { calloutState?: "beat" | "still"; glyph?: string },
) {
  const { status } = statusForElement(element, check);
  const label = displayMarkLabel(element);

  if (element.anchor === null) {
    return (
      <span
        class="toolkit-mark"
        role="note"
        data-role="finding"
        data-kind="unanchored"
        data-unanchored="true"
        data-anchor-status="unanchored"
      >
        {label}
      </span>
    );
  }

  return (
    <button
      type="button"
      class="toolkit-mark"
      data-anchor={formatMarkAnchorAttr(element.anchor)}
      data-anchor-status={status}
      data-callout-state={extra?.calloutState}
      data-smell-glyph={extra?.glyph}
      onClick={() => onActivateMark(element)}
    >
      {label}
    </button>
  );
}

/** 1. Architecture & Boundary Atlas toolkit component. */
export function BoundaryAtlasToolkit(props: ToolkitViewProps) {
  const regions = createMemo(() => props.stage.marks.filter((el) => el.role === "region"));
  const nodes = createMemo(() => props.stage.marks.filter((el) => el.role !== "region"));

  return (
    <div class="toolkit-stage" data-toolkit="boundary-atlas" data-marks={props.stage.marks.length} data-edges={props.stage.edges.length}>
      <div class="toolkit-regions">
        <For each={regions()}>
          {(region) => renderMarkItem(region, props.check, props.onActivateMark)}
        </For>
      </div>
      <div class="toolkit-marks">
        <For each={nodes()}>
          {(node) => renderMarkItem(node, props.check, props.onActivateMark)}
        </For>
      </div>
      <Show when={props.stage.heldChip}>
        <span class="toolkit-held-chip" title={props.stage.heldTitle ?? ""}>
          {props.stage.heldChip}
        </span>
      </Show>
    </div>
  );
}

/** 2. Capability-to-Code Bridge toolkit component. */
export function CapabilityBridgeToolkit(props: ToolkitViewProps) {
  return (
    <div class="toolkit-stage" data-toolkit="capability-bridge" data-marks={props.stage.marks.length} data-edges={props.stage.edges.length}>
      <For each={props.stage.marks}>
        {(mark) => renderMarkItem(mark, props.check, props.onActivateMark)}
      </For>
      <Show when={props.stage.heldChip}>
        <span class="toolkit-held-chip" title={props.stage.heldTitle ?? ""}>
          {props.stage.heldChip}
        </span>
      </Show>
    </div>
  );
}

/** 3. Algorithm & Dataflow Walkthrough toolkit component (narrated-frame, pausable, <= 12-word stage caption). */
export function AlgorithmWalkthroughToolkit(props: ToolkitViewProps) {
  const [frameIndex, setFrameIndex] = createSignal(0);
  const [playing, setPlaying] = createSignal(false);

  const activeFrame = createMemo(() => {
    const frames = props.figure.frames;
    if (frames.length === 0) return null;
    return frames[Math.min(frameIndex(), frames.length - 1)] ?? null;
  });

  const stageCaption = createMemo(() => {
    const frame = activeFrame();
    return frame ? formatStageCaption(frame.caption, STAGE_CAPTION_MAX_WORDS) : "";
  });

  return (
    <div class="toolkit-stage" data-toolkit="algorithm-walkthrough" data-marks={props.stage.marks.length} data-edges={props.stage.edges.length}>
      <Show when={activeFrame()}>
        <div class="toolkit-walkthrough-bar">
          <button
            type="button"
            class="canvas-guide-button"
            aria-pressed={playing()}
            onClick={() => setPlaying((p) => !p)}
          >
            {playing() ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            class="canvas-guide-button"
            onClick={() => setFrameIndex((i) => Math.max(0, i - 1))}
          >
            Prev
          </button>
          <button
            type="button"
            class="canvas-guide-button"
            onClick={() => setFrameIndex((i) => Math.min(Math.max(0, props.figure.frames.length - 1), i + 1))}
          >
            Next
          </button>
          <p class="toolkit-stage-caption">{stageCaption()}</p>
        </div>
      </Show>
      <For each={props.stage.marks}>
        {(mark) => renderMarkItem(mark, props.check, props.onActivateMark)}
      </For>
      <Show when={props.stage.heldChip}>
        <span class="toolkit-held-chip" title={props.stage.heldTitle ?? ""}>
          {props.stage.heldChip}
        </span>
      </Show>
    </div>
  );
}

/** 4. Architectural Smell & Misplacement Lens toolkit component (<= 5 concurrent beats, 9-kind shape glyphs). */
export function SmellLensToolkit(props: ToolkitViewProps) {
  const calloutAllocation = createMemo(() => {
    const findings = props.stage.marks
      .filter((el) => el.role === "finding")
      .map((el) => ({
        id: el.id,
        severity: (el.attributes.severity === "high" ||
        el.attributes.severity === "medium" ||
        el.attributes.severity === "low"
          ? el.attributes.severity
          : "low") as CalloutSeverity,
      }));
    return allocateCallouts(findings, props.reducedMotion);
  });

  const beatSet = createMemo(() => new Set(calloutAllocation().beat));

  return (
    <div class="toolkit-stage" data-toolkit="smell-lens" data-marks={props.stage.marks.length} data-edges={props.stage.edges.length}>
      <For each={props.stage.marks}>
        {(mark) => {
          const glyph =
            mark.kind in CODE_SMELL_GLYPHS
              ? CODE_SMELL_GLYPHS[mark.kind as CodeSmellKind]
              : undefined;
          const calloutState =
            mark.role === "finding"
              ? beatSet().has(mark.id)
                ? "beat"
                : "still"
              : undefined;
          return renderMarkItem(mark, props.check, props.onActivateMark, { calloutState, glyph });
        }}
      </For>
      <Show when={props.stage.heldChip}>
        <span class="toolkit-held-chip" title={props.stage.heldTitle ?? ""}>
          {props.stage.heldChip}
        </span>
      </Show>
    </div>
  );
}

/** 5. Persistent Hotspot Drill-Down toolkit component (and explicit 'no toolkit' gap when unbuilt). */
export function HotspotDrilldownToolkit(props: ToolkitViewProps & { readonly missingToolkitView?: string }) {
  return (
    <Show
      when={!props.missingToolkitView}
      fallback={
        <div
          class="toolkit-mark"
          role="note"
          data-role="finding"
          data-kind="unanchored"
          data-unanchored="true"
          data-anchor-status="unanchored"
        >
          {`No toolkit available for ${props.missingToolkitView}`}
        </div>
      }
    >
      <div class="toolkit-stage" data-toolkit="hotspot-drilldown" data-marks={props.stage.marks.length} data-edges={props.stage.edges.length}>
        <For each={props.stage.marks}>
          {(mark) => renderMarkItem(mark, props.check, props.onActivateMark)}
        </For>
        <Show when={props.stage.heldChip}>
          <span class="toolkit-held-chip" title={props.stage.heldTitle ?? ""}>
            {props.stage.heldChip}
          </span>
        </Show>
      </div>
    </Show>
  );
}
