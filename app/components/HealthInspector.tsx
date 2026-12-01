import { For, Show, createMemo } from "solid-js";

import { createOverlayFocus } from "../lib/a11y/createOverlayFocus";
import type { GraphHealthClassification } from "../lib/graph-health";
import { HealthGlyph } from "../graph/HealthGlyph";
import { healthEncoding } from "../graph/health-overlay";

type HealthInspectorProps = {
  /** The one inspected node; the panel is closed when absent. */
  entity: { id: string; label: string } | null;
  classification: GraphHealthClassification | undefined;
  ruleEdition: string;
  onClose: () => void;
};

function operandText(value: boolean | number | null): string {
  if (value === null) return "unknown";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

function operandSummary(operands: GraphHealthClassification["operands"]): string {
  const values = Object.values(operands);
  const unknown = values.filter((value) => value === null).length;
  return `Rule operands (${values.length}${unknown > 0 ? `, ${unknown} unknown` : ""})`;
}

function humanize(name: string): string {
  return name.replaceAll("_", " ");
}

/**
 * Atomic inspection of one classified node: the decided label, why the
 * classifier abstained (if it did), the secondary cases, the operands the
 * rules read, and each uncovered unit with its source witness. Fan-out and
 * payload size are shown for ranking only.
 */
export function HealthInspector(props: HealthInspectorProps) {
  let panelRef: HTMLElement | undefined;
  let closeRef: HTMLButtonElement | undefined;
  const isOpen = () => props.entity !== null && props.classification !== undefined;

  createOverlayFocus({
    isOpen,
    getRoot: () => panelRef,
    getFocusTarget: () => closeRef ?? null,
    onEscape: () => props.onClose(),
  });

  const encoding = createMemo(() => healthEncoding(props.classification?.label ?? "review"));

  return (
    <Show when={isOpen() && props.classification}>
      {(node) => (
        <aside
          ref={panelRef}
          id="health-inspector"
          class="health-inspector"
          role="region"
          aria-labelledby="health-inspector-title"
          data-health-label={encoding().label}
          data-health-tone={encoding().tone}
        >
          <header class="health-inspector-header">
            <span class="health-inspector-glyph" aria-hidden="true">
              <HealthGlyph kind={encoding().glyph} size={14} />
            </span>
            <div class="health-inspector-titleblock">
              <h3 id="health-inspector-title" class="health-inspector-title">
                {encoding().title}
              </h3>
              <span class="health-inspector-entity">{props.entity?.label}</span>
            </div>
            <button
              ref={closeRef}
              type="button"
              class="button health-inspector-close"
              aria-label="Close graph health inspector"
              onClick={() => props.onClose()}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path
                  d="M1 1 L9 9 M9 1 L1 9"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  fill="none"
                />
              </svg>
            </button>
          </header>

          <p class="health-inspector-sentence">{encoding().sentence}</p>

          <Show when={node().abstention}>
            {(abstention) => (
              <section class="health-inspector-section" data-section="abstention">
                <h4>Abstention</h4>
                <p>{abstention().reason}</p>
                <Show when={abstention().missing.length > 0}>
                  <ul class="health-inspector-tags">
                    <For each={abstention().missing}>{(missing) => <li>{missing}</li>}</For>
                  </ul>
                </Show>
              </section>
            )}
          </Show>

          <Show when={node().secondary.length > 0}>
            <section class="health-inspector-section" data-section="secondary">
              <h4>Also eligible</h4>
              <ul class="health-inspector-tags">
                <For each={node().secondary}>
                  {(label) => <li>{healthEncoding(label).title}</li>}
                </For>
              </ul>
            </section>
          </Show>

          <Show when={node().witness_locations.length > 0}>
            <section class="health-inspector-section" data-section="witnesses">
              <h4>{`Uncovered units (${node().witness_locations.length})`}</h4>
              <ol class="health-inspector-witnesses">
                <For each={node().witness_locations}>
                  {(location) => (
                    <li>
                      <div class="health-inspector-witness-head">
                        <code>{location.unit}</code>
                        <span class="health-inspector-role">{location.role}</span>
                        <code class="health-inspector-field">{location.witness.field}</code>
                      </div>
                      <Show when={location.excerpt}>
                        <blockquote>{location.excerpt}</blockquote>
                      </Show>
                      <Show when={location.discriminating_change}>
                        <p class="health-inspector-change">{location.discriminating_change}</p>
                      </Show>
                    </li>
                  )}
                </For>
              </ol>
            </section>
          </Show>

          <details class="health-inspector-section" data-section="operands">
            <summary>
              <h4>{operandSummary(node().operands)}</h4>
            </summary>
            <dl class="health-inspector-operands">
              <For each={Object.entries(node().operands)}>
                {([name, value]) => (
                  <>
                    <dt>{humanize(name)}</dt>
                    <dd data-unknown={value === null ? "" : undefined}>{operandText(value)}</dd>
                  </>
                )}
              </For>
            </dl>
          </details>

          <section class="health-inspector-section" data-section="rank">
            <h4>Inspection rank</h4>
            <p class="health-inspector-rank">
              {`Fan-out ${node().inspection.fan_out} · payload ${node().inspection.payload_bytes} bytes. `}
              Rank only: never an input to the label.
            </p>
          </section>

          <footer class="health-inspector-footer">
            <code>
              {`${node().scope.namespace}/${node().scope.record_id} r${node().scope.revision} · ${node().scope.sha256.slice(0, 12)}`}
            </code>
            <span>{`${node().kind} · ${node().population} · ${humanize(node().write_guard)}`}</span>
            <Show when={props.ruleEdition}>
              <span>{props.ruleEdition}</span>
            </Show>
          </footer>
        </aside>
      )}
    </Show>
  );
}
