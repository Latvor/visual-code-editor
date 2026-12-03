import { For, Show, createMemo } from "solid-js";

import type { AnchorStatus, FigureVerdict } from "../../lib/code-figures/anchor";
import type { ArtifactAnchor } from "../../lib/code-figures/figure";
import { EditedSinceBanner } from "./EditedSinceBanner";
import {
  extractSourceContext,
  formatMarkAnchorAttr,
  resolveAnchorOpen,
} from "./model";

export type SourceZoomProps = {
  readonly anchor: ArtifactAnchor;
  /** Full, untruncated stage caption shown in the SourceZoom header. */
  readonly caption: string;
  readonly status: AnchorStatus;
  readonly sourceText?: string | null;
  readonly figureVerdict?: FigureVerdict;
  readonly currentFingerprint?: string | null;
  readonly onClose?: () => void;
};

/**
 * Second-activation full source context view displaying the complete stage caption
 * and surrounding file lines behind EditedSinceBanner whenever edited/stale/broken.
 */
export function SourceZoom(props: SourceZoomProps) {
  const decision = createMemo(() =>
    resolveAnchorOpen({
      anchor: props.anchor,
      status: props.status,
      figureVerdict: props.figureVerdict,
      currentFingerprint: props.currentFingerprint,
    }),
  );

  const context = createMemo(() =>
    extractSourceContext(props.sourceText, props.anchor.lines, 3),
  );

  return (
    <section
      class="toolkit-source-zoom"
      aria-label="Source zoom"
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
        <div>
          <strong>{formatMarkAnchorAttr(props.anchor)}</strong>
          <Show when={props.caption}>
            <p class="toolkit-stage-caption" data-full-caption="true">
              {props.caption}
            </p>
          </Show>
        </div>
        <Show when={props.onClose}>
          <button type="button" class="canvas-guide-button" onClick={() => props.onClose?.()}>
            Back to peek
          </button>
        </Show>
      </header>

      <Show when={decision().mode === "open-with-banner"}>
        <EditedSinceBanner
          oldFingerprint={(decision() as { oldFingerprint: string }).oldFingerprint}
          newFingerprint={(decision() as { newFingerprint: string }).newFingerprint}
        />
      </Show>

      <Show when={decision().mode === "open" || decision().mode === "open-with-banner"}>
        <pre class="toolkit-code-lines" data-zoom-start={context().startLine}>
          <For each={context().lines}>
            {(line) => (
              <div data-highlighted={line.highlighted ? "true" : undefined}>
                {`${String(line.lineNumber).padStart(4, " ")} | ${line.text}`}
              </div>
            )}
          </For>
        </pre>
      </Show>

      <Show when={decision().mode === "gap"}>
        <span class="toolkit-mark" role="status" data-role="finding" data-kind="unanchored" data-unanchored="true">
          {(decision() as { gapStatus: string }).gapStatus}
        </span>
      </Show>
    </section>
  );
}
