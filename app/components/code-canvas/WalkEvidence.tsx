import { For, Show } from "solid-js";

import { GAP_WORDS, type WalkSummary } from "../../lib/code-canvas/verification";

type WalkEvidenceProps = {
  walks: readonly WalkSummary[];
  /** The label of the entity a gap sits on. */
  labelOf: (entity: string) => string;
  /** Light a gap's entity on the map. */
  onFocus: (entity: string) => void;
};

/**
 * Every dated walk with its distinct outcomes kept apart (passes, failures,
 * timeouts) and every gap it left open: a route it never read, an interaction
 * it only emulated. It stays on screen at every zoom, so an open gap is never
 * hidden by going up close or pulling back. A gap whose source is not mapped
 * says so rather than pointing nowhere.
 */
export function WalkEvidence(props: WalkEvidenceProps) {
  return (
    <aside class="code-walk" aria-label="Walk evidence">
      <For each={props.walks}>
        {(walk) => (
          <section class="code-walk-item" data-walk={walk.id}>
            <h2 class="code-walk-title">
              {walk.title} <time datetime={walk.date}>{walk.date}</time>
            </h2>
            <ul class="code-walk-outcomes">
              <li data-outcome="passed">{`${walk.passed} passed`}</li>
              <Show when={walk.failed > 0}>
                <li data-outcome="failed">{`${walk.failed} failed`}</li>
              </Show>
              <Show when={walk.timeouts > 0}>
                <li data-outcome="timeout">{`${walk.timeouts} timed out`}</li>
              </Show>
            </ul>
            <Show when={walk.gaps.length > 0}>
              <ul class="code-walk-gaps">
                <For each={walk.gaps}>
                  {(gap) => (
                    <li data-gap={gap.kind} data-gap-entity={gap.entity ?? undefined}>
                      <Show
                        when={gap.entity}
                        fallback={
                          <p class="code-walk-gap">
                            <span class="code-walk-gap-kind">{GAP_WORDS[gap.kind]}</span>
                            <span class="code-walk-gap-what">{gap.what}</span>
                            <span class="code-walk-gap-where">No source mapped</span>
                          </p>
                        }
                      >
                        {(entity) => (
                          <button type="button" class="code-walk-gap" onClick={() => props.onFocus(entity())}>
                            <span class="code-walk-gap-kind">{GAP_WORDS[gap.kind]}</span>
                            <span class="code-walk-gap-what">{gap.what}</span>
                            <span class="code-walk-gap-where">{props.labelOf(entity())}</span>
                          </button>
                        )}
                      </Show>
                      <Show when={gap.note}>{(note) => <p class="code-walk-note">{note()}</p>}</Show>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </section>
        )}
      </For>
    </aside>
  );
}
