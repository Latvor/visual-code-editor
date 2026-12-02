import { For, Show } from "solid-js";

import "../../styles/code-canvas.css";
import type { RepoHealthScorecard as Scorecard, ScorecardAction } from "../../lib/code-canvas/scorecard";

type RepoHealthScorecardProps = {
  scorecard: Scorecard;
  /** The action whose place the map is showing now. */
  focusedAsset: string | null;
  onFocus: (action: ScorecardAction) => void;
  onClose: () => void;
};

/**
 * An optional overlay on the canvas: technical debt, bug risk and structural
 * health as a meter list (a name, a bar and a figure per row, the grade and its
 * word beside it so state never rests on colour alone), and the three actions
 * that would lift them most. Pressing an action brings its island into view on
 * the map and lights it.
 */
export function RepoHealthScorecard(props: RepoHealthScorecardProps) {
  return (
    <section class="code-scorecard" aria-label="Repository health">
      <header class="code-scorecard-head">
        <p class="code-scorecard-heading">Repository health</p>
        <Show when={props.scorecard.overall !== null}>
          <span class="code-scorecard-overall" data-tone={props.scorecard.overallTone ?? "none"}>
            <span class="code-scorecard-overall-figure">{props.scorecard.overall}</span>
            <span class="code-scorecard-overall-grade">{`Grade ${props.scorecard.overallGrade}`}</span>
          </span>
        </Show>
        <button type="button" class="code-scorecard-close" aria-label="Hide repository health" onClick={() => props.onClose()}>
          {"×"}
        </button>
      </header>
      <ul class="code-scorecard-axes">
        <For each={props.scorecard.axes}>
          {(axis) => (
            <li class="code-scorecard-axis" data-axis={axis.id} data-tone={axis.tone ?? "none"}>
              <span class="code-scorecard-axis-name">{axis.label}</span>
              <span class="code-scorecard-meter" aria-hidden="true">
                <span class="code-scorecard-meter-fill" style={{ width: `${axis.score ?? 0}%` }} />
              </span>
              <span class="code-scorecard-axis-figure">{axis.score === null ? "–" : axis.score}</span>
              <span class="code-scorecard-axis-status">
                <Show when={axis.grade}>{(grade) => <span class="code-scorecard-grade">{grade()}</span>}</Show>
                {axis.status}
              </span>
              <span class="code-scorecard-axis-words">{axis.words}</span>
            </li>
          )}
        </For>
      </ul>
      <Show
        when={props.scorecard.actions.length > 0}
        fallback={<p class="code-scorecard-empty">Nothing needs attention.</p>}
      >
        <p class="code-scorecard-subheading">Top actions</p>
        <ol class="code-scorecard-actions">
          <For each={props.scorecard.actions}>
            {(action) => (
              <li>
                <button
                  type="button"
                  class="code-scorecard-action"
                  data-asset={action.assetId}
                  data-axis={action.axis}
                  aria-pressed={props.focusedAsset === action.assetId}
                  onClick={() => props.onFocus(action)}
                >
                  <span class="code-scorecard-action-title">{action.title}</span>
                  <span class="code-scorecard-action-reason">
                    {action.reason}
                    <Show when={action.islandTitle}>{(title) => ` · ${title()}`}</Show>
                    <span class="visually-hidden">{". Show it on the map"}</span>
                  </span>
                </button>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </section>
  );
}
