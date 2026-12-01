import { For, Show, createSignal } from "solid-js";

import {
  kindSpecFor,
  type CanvasObjectDescriptor,
  type IntentAction,
} from "../../lib/code-canvas/extension";
import { AssetHoverCard } from "./AssetHoverCard";

/** Height kept free below a hover card before it is pulled up the viewport. */
const CARD_ROOM_PX = 280;

type CodeObjectTileProps = {
  object: CanvasObjectDescriptor;
  /** Short words beside the title: trending badges, hotspot rank. */
  badges: readonly string[];
  /** The headline measure for this lens (churn, complexity, lines). */
  measure?: string;
  selected: boolean;
  onSelect: (object: CanvasObjectDescriptor) => void;
  onAsk: (action: IntentAction, object: CanvasObjectDescriptor) => void;
};

/** One code object on the canvas. It explains itself on hover and on keyboard focus. */
export function CodeObjectTile(props: CodeObjectTileProps) {
  const [anchor, setAnchor] = createSignal<{ top: number; left: number } | null>(null);
  const open = () => anchor() !== null;
  // The card floats beside its tile, outside the scrolling lens, so it is never clipped.
  const show = (tile: HTMLElement) => {
    const rect = tile.getBoundingClientRect();
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - CARD_ROOM_PX));
    // Overlap the tile edge so the pointer can cross onto the card without leaving the object.
    setAnchor({ top, left: rect.right - 2 });
  };
  const hide = () => setAnchor(null);
  const cardId = () => `code-card-${props.object.id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
  const spec = () => kindSpecFor(props.object.kind);

  return (
    <li
      class="code-object"
      data-code-object={props.object.id}
      data-object-kind={props.object.kind}
      data-object-state={props.object.state}
      onMouseEnter={(event) => show(event.currentTarget)}
      onMouseLeave={hide}
      onFocusIn={(event) => {
        if (!open()) show(event.currentTarget);
      }}
      onFocusOut={(event) => {
        const next = event.relatedTarget as Node | null;
        if (!next || !event.currentTarget.contains(next)) hide();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") hide();
      }}
    >
      <button
        type="button"
        class="code-object-button"
        aria-pressed={props.selected}
        aria-describedby={open() ? cardId() : undefined}
        onClick={() => {
          // The inspector now shows everything the card did; the card would only cover it.
          hide();
          props.onSelect(props.object);
        }}
      >
        <span class="code-object-glyph" aria-hidden="true">{spec()?.glyph ?? "▣"}</span>
        <span class="code-object-title">{props.object.title}</span>
        <Show when={props.measure}>
          <span class="code-object-measure">{props.measure}</span>
        </Show>
        <span class="code-object-state" data-state={props.object.state}>
          {props.object.hover.fields.find((f) => f.label === "Now")?.value ?? spec()?.title}
        </span>
        <For each={props.badges}>
          {(badge) => (
            <span class="code-object-badge" data-badge={badge.toLowerCase().replace(/[^a-z0-9]+/g, "-")}>
              {badge}
            </span>
          )}
        </For>
      </button>
      <Show when={anchor()}>
        {(at) => (
          <AssetHoverCard
            object={props.object}
            id={cardId()}
            style={{ top: `${at().top}px`, left: `${at().left}px` }}
            onAsk={props.onAsk}
          />
        )}
      </Show>
    </li>
  );
}
