import { For, Show, type JSX } from "solid-js";

import {
  MAX_CARD_ACTIONS,
  intentAction,
  type CanvasObjectDescriptor,
  type IntentAction,
} from "../../lib/code-canvas/extension";
import { TrendSparkline } from "./TrendSparkline";

type AssetHoverCardProps = {
  object: CanvasObjectDescriptor;
  id: string;
  style?: JSX.CSSProperties;
  onAsk: (action: IntentAction, object: CanvasObjectDescriptor) => void;
};

/** The glance an object gives on hover or focus: what it is, its state now, and what to ask. */
export function AssetHoverCard(props: AssetHoverCardProps) {
  const actions = () =>
    props.object.hover.actions
      .map(intentAction)
      .filter((action): action is IntentAction => action !== undefined)
      .slice(0, MAX_CARD_ACTIONS);

  return (
    <div class="code-hover-card" id={props.id} role="tooltip" style={props.style} data-object-kind={props.object.kind}>
      <div class="code-hover-card-head">
        <span class="code-hover-card-kind">{props.object.hover.kindLabel}</span>
        <strong class="code-hover-card-title">{props.object.hover.title}</strong>
        <Show when={props.object.hover.summary}>
          <span class="code-hover-card-summary">{props.object.hover.summary}</span>
        </Show>
      </div>
      <dl class="code-hover-card-fields">
        <For each={props.object.hover.fields}>
          {(field) => (
            <div class="code-hover-card-field" data-tone={field.tone ?? "neutral"}>
              <dt>{field.label}</dt>
              <dd>{field.value}</dd>
            </div>
          )}
        </For>
      </dl>
      <Show when={props.object.hover.trend}>
        {(trend) => <TrendSparkline series={trend()} width={180} height={32} caption />}
      </Show>
      <div class="code-hover-card-actions">
        <For each={actions()}>
          {(action) => (
            <button
              type="button"
              class="code-ask-button"
              data-intent-action={action.id}
              onClick={(event) => {
                event.stopPropagation();
                props.onAsk(action, props.object);
              }}
            >
              {action.title}
            </button>
          )}
        </For>
      </div>
    </div>
  );
}
