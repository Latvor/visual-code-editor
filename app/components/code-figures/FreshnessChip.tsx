import type { FigureVerdict } from "../../lib/code-figures/anchor";
import { FRESHNESS_LABELS } from "./model";

export type FreshnessChipProps = {
  readonly verdict: FigureVerdict;
};

/** Always-visible freshness indicator carrying the checkFigure() verdict (SH-G3, AX05). */
export function FreshnessChip(props: FreshnessChipProps) {
  return (
    <span
      class="toolkit-freshness-chip"
      data-verdict={props.verdict}
      aria-label={`Figure freshness: ${FRESHNESS_LABELS[props.verdict]}`}
    >
      {FRESHNESS_LABELS[props.verdict]}
    </span>
  );
}
