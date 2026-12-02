import { For, Show } from "solid-js";

import { SCALE_WORDS, type CanvasGuide, type ZoomLevel } from "../../lib/code-canvas/islands";

type CanvasGuideCardProps = {
  guide: CanvasGuide;
  level: ZoomLevel;
  /** A drill-down holds the big picture to come back to. */
  drilled: boolean;
  onDrill: () => void;
  onBack: () => void;
  /** "Ask the agent instead": the question goes on to the agent as usual. */
  onAskAgent: () => void;
  onClose: () => void;
};

/**
 * The answer an intent-bar question gets on the map: one sentence, up to
 * three lines, the scale the canvas is at, and the one press that goes up
 * close (or into the island the answer is in) and the one that comes back.
 */
export function CanvasGuideCard(props: CanvasGuideCardProps) {
  return (
    <section class="canvas-guide" aria-label="Answer on the map" data-kind={props.guide.kind} data-level={props.level}>
      <p class="canvas-guide-question">
        <span class="visually-hidden">You asked: </span>
        {props.guide.question}
      </p>
      <p class="canvas-guide-lead" role="status" aria-live="polite">
        {props.guide.lead}
      </p>
      <Show when={props.guide.detail.length > 0}>
        <ul class="canvas-guide-detail">
          <For each={props.guide.detail}>{(line) => <li>{line}</li>}</For>
        </ul>
      </Show>
      <div class="canvas-guide-actions">
        <span class="canvas-guide-level">
          <span class="visually-hidden">Showing: </span>
          {SCALE_WORDS[props.level]}
        </span>
        <Show
          when={props.drilled}
          fallback={
            <Show when={props.guide.drill}>
              {(drill) => (
                <button type="button" class="canvas-guide-button canvas-guide-drill" onClick={() => props.onDrill()}>
                  {drill().label}
                </button>
              )}
            </Show>
          }
        >
          <button type="button" class="canvas-guide-button canvas-guide-back" onClick={() => props.onBack()}>
            Back to the big picture
          </button>
        </Show>
        <button type="button" class="canvas-guide-button canvas-guide-agent" onClick={() => props.onAskAgent()}>
          Ask the agent instead
        </button>
        <button type="button" class="canvas-guide-close" aria-label="Close the answer" onClick={() => props.onClose()}>
          {"×"}
        </button>
      </div>
    </section>
  );
}
