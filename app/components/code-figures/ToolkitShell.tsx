import { Match, Show, Switch, createMemo, createSignal } from "solid-js";

import type { AnchorStatus, FigureCheck } from "../../lib/code-figures/anchor";
import type {
  ArtifactLinkedFigure,
  FigureElement,
  FigureView,
} from "../../lib/code-figures/figure";
import { AnchorPeek } from "./AnchorPeek";
import { FigureFrame } from "./FigureFrame";
import {
  allocateStage,
  sourceLookupKey,
  statusForElement,
} from "./model";
import { SourceZoom } from "./SourceZoom";
import {
  AlgorithmWalkthroughToolkit,
  BoundaryAtlasToolkit,
  CapabilityBridgeToolkit,
  HotspotDrilldownToolkit,
  SmellLensToolkit,
} from "./ToolkitViews";

export type ToolkitShellProps = {
  readonly figure: ArtifactLinkedFigure;
  readonly check: FigureCheck;
  readonly view: FigureView;
  readonly reducedMotion: boolean;
  /** Optional file text map keyed by anchor path for AnchorPeek and SourceZoom. */
  readonly sourceByPath?: ReadonlyMap<string, string>;
  /** Optional current-edition fingerprint map keyed by anchor path for A10 staleness checks. */
  readonly fingerprintByPath?: ReadonlyMap<string, string>;
};

/**
 * Unified codebase toolkit shell owning the stage allocator (120 marks / 300 edges),
 * 2-activation AnchorPeek -> SourceZoom progression, and Esc focus return.
 * Zero required text inputs across all entry paths (A1, A2, A8, A9, A10).
 */
export function ToolkitShell(props: ToolkitShellProps) {
  const [peeked, setPeeked] = createSignal<FigureElement | null>(null);
  const [zoomed, setZoomed] = createSignal(false);

  const stage = createMemo(() => allocateStage(props.figure.elements));

  const handleActivateMark = (element: FigureElement) => {
    if (!element.anchor) return;
    setPeeked(element);
    setZoomed(false);
  };

  const activeStatus = createMemo(() => {
    const el = peeked();
    if (!el) return null;
    return statusForElement(el, props.check);
  });

  const resolvedAnchorStatus = (): AnchorStatus => {
    const status = activeStatus()?.status;
    return status && status !== "unanchored" ? status : "fresh";
  };

  const activeCaption = createMemo(() => {
    const el = peeked();
    if (!el) return "";
    const frame = props.figure.frames.find((item) => item.focus === el.id);
    return frame?.fullCaption ?? frame?.caption ?? el.label;
  });

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    if (zoomed()) {
      setZoomed(false);
      return;
    }
    if (peeked()) {
      setPeeked(null);
    }
  };

  return (
    <div class="toolkit-shell" onKeyDown={handleKeyDown}>
      <FigureFrame figure={props.figure} check={props.check}>
        <Switch>
          <Match when={props.view === "architecture-boundary-atlas"}>
            <BoundaryAtlasToolkit
              figure={props.figure}
              check={props.check}
              stage={stage()}
              reducedMotion={props.reducedMotion}
              onActivateMark={handleActivateMark}
            />
          </Match>
          <Match when={props.view === "capability-code-bridge"}>
            <CapabilityBridgeToolkit
              figure={props.figure}
              check={props.check}
              stage={stage()}
              reducedMotion={props.reducedMotion}
              onActivateMark={handleActivateMark}
            />
          </Match>
          <Match when={props.view === "algorithm-dataflow-walkthrough"}>
            <AlgorithmWalkthroughToolkit
              figure={props.figure}
              check={props.check}
              stage={stage()}
              reducedMotion={props.reducedMotion}
              onActivateMark={handleActivateMark}
            />
          </Match>
          <Match when={props.view === "architectural-smell-lens"}>
            <SmellLensToolkit
              figure={props.figure}
              check={props.check}
              stage={stage()}
              reducedMotion={props.reducedMotion}
              onActivateMark={handleActivateMark}
            />
          </Match>
          <Match when={props.view === "cross-repo-blast-radius"}>
            <HotspotDrilldownToolkit
              figure={props.figure}
              check={props.check}
              stage={stage()}
              reducedMotion={props.reducedMotion}
              onActivateMark={handleActivateMark}
              missingToolkitView="cross-repo-blast-radius"
            />
          </Match>
        </Switch>

        <Show when={peeked()?.anchor && !zoomed()}>
          <AnchorPeek
            anchor={peeked()!.anchor!}
            element={peeked()!}
            status={resolvedAnchorStatus()}
            sourceText={props.sourceByPath?.get(sourceLookupKey(peeked()!.anchor!)) ?? null}
            figureVerdict={props.check.verdict}
            currentFingerprint={props.fingerprintByPath?.get(sourceLookupKey(peeked()!.anchor!)) ?? null}
            candidates={activeStatus()?.elementCheck?.candidates}
            onOpenZoom={() => setZoomed(true)}
            onClose={() => setPeeked(null)}
          />
        </Show>

        <Show when={peeked()?.anchor && zoomed()}>
          <SourceZoom
            anchor={peeked()!.anchor!}
            caption={activeCaption()}
            status={resolvedAnchorStatus()}
            sourceText={props.sourceByPath?.get(sourceLookupKey(peeked()!.anchor!)) ?? null}
            figureVerdict={props.check.verdict}
            currentFingerprint={props.fingerprintByPath?.get(sourceLookupKey(peeked()!.anchor!)) ?? null}
            onClose={() => setZoomed(false)}
          />
        </Show>
      </FigureFrame>
    </div>
  );
}
