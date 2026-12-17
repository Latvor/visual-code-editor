import { For, Show, createEffect, createSignal, on, onCleanup } from "solid-js";

import type { CanvasBadge, HoverCardSpec, IntentActionSpec } from "../../lib/code-canvas/atlas";

export const MARK_CARD_WIDTH = 264;
const GAP = 12;
const CARD_ROOM = 240;

/**
 * Where the card sits: beside the mark when there is room, otherwise on its
 * other side, otherwise above or below it, so the card never covers the mark it
 * describes (the rule Latvor Atlas places its mark cards by).
 */
export function placeMarkCard(mark: { left: number; right: number; top: number; bottom: number }, view: { w: number; h: number }) {
  const top = Math.max(8, Math.min(mark.top - 24, view.h - CARD_ROOM));
  if (mark.right + GAP + MARK_CARD_WIDTH <= view.w) return { left: mark.right + GAP, top };
  if (mark.left - GAP - MARK_CARD_WIDTH >= 0) return { left: mark.left - GAP - MARK_CARD_WIDTH, top };
  const left = Math.max(8, Math.min(mark.left, view.w - MARK_CARD_WIDTH - 8));
  return mark.top > view.h / 2 ? { left, bottom: view.h - mark.top + GAP } : { left, top: mark.bottom + GAP };
}

type CodeMarkCardProps = {
  title: string;
  anchor: DOMRect;
  /**
   * Where the mark is now. The node's hover lift scales with the camera, so up close the mark
   * keeps moving after the card opens; the card follows it rather than settling over it.
   */
  track?: () => DOMRect | null;
  /** Every badge the mark carries; the mark itself shows only the lead one. */
  badges: readonly CanvasBadge[];
  cards: readonly HoverCardSpec[];
  onAsk: (ask: IntentActionSpec) => void;
  onHold: () => void;
  onRelease: () => void;
  onClose: () => void;
};

/**
 * The card a Code mark opens: each domain's heading, a few facts and the asks
 * that prime the floating intent bar. It stays while the pointer is on it and
 * closes on Escape.
 */
export function CodeMarkCard(props: CodeMarkCardProps) {
  const [anchor, setAnchor] = createSignal<DOMRect>(props.anchor);
  createEffect(on(() => props.anchor, (next) => setAnchor(next), { defer: true }));
  let frame = 0;
  const follow = () => {
    const now = props.track?.();
    const was = anchor();
    if (now && (Math.abs(now.left - was.left) > 0.5 || Math.abs(now.top - was.top) > 0.5 || Math.abs(now.width - was.width) > 0.5)) {
      setAnchor(now);
    }
    frame = requestAnimationFrame(follow);
  };
  if (props.track) frame = requestAnimationFrame(follow);
  onCleanup(() => cancelAnimationFrame(frame));
  const place = () => placeMarkCard(anchor(), { w: window.innerWidth, h: window.innerHeight });
  return (
    <section
      id="code-mark-card"
      class="code-mark-card"
      aria-label={`Code: ${props.title}`}
      style={{
        left: `${place().left}px`,
        ...("top" in place() ? { top: `${(place() as { top: number }).top}px` } : { bottom: `${(place() as { bottom: number }).bottom}px` }),
        width: `${MARK_CARD_WIDTH}px`,
      }}
      onMouseEnter={() => props.onHold()}
      onMouseLeave={() => props.onRelease()}
      onFocusIn={() => props.onHold()}
      onFocusOut={(event) => {
        const next = event.relatedTarget as Node | null;
        if (!next || !event.currentTarget.contains(next)) props.onRelease();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onClose();
      }}
    >
      <p class="code-mark-card-title">{props.title}</p>
      <Show when={props.badges.length > 0}>
        <ul class="code-mark-card-badges" aria-label="Signals">
          <For each={props.badges}>
            {(badge) => (
              <li class="code-mark-card-badge" data-badge={badge.id} data-tone={badge.tone}>
                {badge.label}
              </li>
            )}
          </For>
        </ul>
      </Show>
      <For each={props.cards}>
        {(card) => (
          <div class="code-mark-card-domain" data-domain={card.domain}>
            <h3>{card.heading}</h3>
            <dl>
              <For each={card.facts}>
                {(fact) => (
                  <div class="code-mark-card-fact">
                    <dt>{fact.label}</dt>
                    <dd>{fact.value}</dd>
                  </div>
                )}
              </For>
            </dl>
            <Show when={card.asks.length > 0}>
              <div class="code-mark-card-asks">
                <For each={card.asks}>
                  {(ask) => (
                    <button
                      type="button"
                      class="code-ask-button"
                      data-intent-action={ask.id.slice(ask.id.lastIndexOf(":") + 1)}
                      title={ask.prompt}
                      onClick={(event) => {
                        event.stopPropagation();
                        props.onAsk(ask);
                      }}
                    >
                      {ask.label}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        )}
      </For>
    </section>
  );
}
