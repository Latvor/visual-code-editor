import { For, Show, createMemo } from "solid-js";

import type { AnchorStatus, FigureVerdict } from "../../lib/code-figures/anchor";
import type { ArtifactAnchor, FigureElement } from "../../lib/code-figures/figure";
import { EditedSinceBanner } from "./EditedSinceBanner";
import {
  extractAnchorPeekLines,
  formatMarkAnchorAttr,
  resolveAnchorOpen,
} from "./model";

export type AnchorPeekProps = {
  readonly anchor: ArtifactAnchor;
  readonly element: FigureElement;
  readonly status: AnchorStatus;
  readonly sourceText?: string | null;
  readonly figureVerdict?: FigureVerdict;
  readonly currentFingerprint?: string | null;
  readonly candidates?: readonly string[];
  readonly onOpenZoom?: () => void;
  readonly onSelectCandidate?: (candidate: string) => void;
  readonly onClose?: () => void;
};

/**
 * First-activation inline peek showing the anchor's exact lines (up to 12 + '+N lines')
 * so every anchored mark reaches its exact lines in <= 2 activations from a scene card (A1, SH-G1).
 */
export function AnchorPeek(props: AnchorPeekProps) {
  const decision = createMemo(() =>
    resolveAnchorOpen({
      anchor: props.anchor,
      status: props.status,
      figureVerdict: props.figureVerdict,
      currentFingerprint: props.currentFingerprint,
      candidates: props.candidates,
    }),
  );

  const peek = createMemo(() =>
    extractAnchorPeekLines(props.sourceText, props.anchor.lines),
  );

  return (
    <section
      class="toolkit-anchor-peek"
      aria-label={`Anchor peek for ${props.element.label}`}
      data-anchor={formatMarkAnchorAttr(props.anchor)}
      data-anchor-status={props.status}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          props.onClose?.();
        }
      }}
    >
      <header class="toolkit-figure-header">
        <span>{formatMarkAnchorAttr(props.anchor)}</span>
        <Show when={decision().mode === "open" && (decision() as { chip: string | null }).chip}>
          <span class="toolkit-freshness-chip" data-anchor-chip="true">
            {(decision() as { chip: string | null }).chip}
          </span>
        </Show>
        <div class="canvas-guide-actions">
          <Show when={decision().mode === "open" || decision().mode === "open-with-banner"}>
            <button type="button" class="canvas-guide-button" onClick={() => props.onOpenZoom?.()}>
              Source zoom
            </button>
          </Show>
          <Show when={props.onClose}>
            <button type="button" class="canvas-guide-button" onClick={() => props.onClose?.()}>
              Close
            </button>
          </Show>
        </div>
      </header>

      <Show when={decision().mode === "open-with-banner"}>
        <EditedSinceBanner
          oldFingerprint={(decision() as { oldFingerprint: string }).oldFingerprint}
          newFingerprint={(decision() as { newFingerprint: string }).newFingerprint}
        />
      </Show>

      <Show when={decision().mode === "open" || decision().mode === "open-with-banner"}>
        <pre class="toolkit-code-lines" data-peek-lines={`${peek().startLine}-${peek().endLine}`}>
          {peek().lines.join("\n")}
        </pre>
        <Show when={peek().overflowLines > 0}>
          <span class="toolkit-held-chip">+{peek().overflowLines} lines</span>
        </Show>
      </Show>

      <Show when={decision().mode === "candidates"}>
        <ul class="toolkit-candidates">
          <For each={(decision() as { candidates: readonly string[] }).candidates}>
            {(candidate) => (
              <li>
                <button
                  type="button"
                  class="canvas-guide-button"
                  onClick={() => props.onSelectCandidate?.(candidate)}
                >
                  {candidate}
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <Show when={decision().mode === "gap"}>
        <span class="toolkit-mark" role="status" data-role="finding" data-kind="unanchored" data-unanchored="true">
          {(decision() as { gapStatus: string }).gapStatus}
        </span>
      </Show>
    </section>
  );
}
