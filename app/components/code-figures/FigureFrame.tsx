import type { JSX } from "solid-js";

import type { FigureCheck } from "../../lib/code-figures/anchor";
import {
  clampWords,
  defaultMotionClassForView,
  SCENE_HEADLINE_MAX_WORDS,
  type ArtifactLinkedFigure,
  type MotionClass,
} from "../../lib/code-figures/figure";
import { FreshnessChip } from "./FreshnessChip";

export type FigureFrameProps = {
  readonly figure: ArtifactLinkedFigure;
  readonly check: FigureCheck;
  readonly motionClass?: MotionClass;
  readonly children?: JSX.Element;
};

/**
 * Shared frame wrapping every codebase toolkit figure.
 * Carries data-figure-digest, data-motion-class, data-verdict, <= 8 word headline,
 * and exactly one FreshnessChip (SH-G2, SH-G3, A8).
 */
export function FigureFrame(props: FigureFrameProps) {
  const motionClass = () =>
    props.motionClass ??
    props.figure.frames[0]?.motion ??
    defaultMotionClassForView(props.figure.view);

  const headline = () => clampWords(props.figure.title, SCENE_HEADLINE_MAX_WORDS);

  return (
    <section
      class="toolkit-figure-frame"
      data-figure-digest={props.figure.digest}
      data-motion-class={motionClass()}
      data-verdict={props.check.verdict}
      data-view={props.figure.view}
    >
      <header class="toolkit-figure-header">
        <h2 class="toolkit-figure-title">{headline()}</h2>
        <FreshnessChip verdict={props.check.verdict} />
      </header>
      {props.children}
    </section>
  );
}
