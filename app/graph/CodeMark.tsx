import { For, Show } from "solid-js";

import {
  EDITOR_TIER_LEVEL,
  codeMark,
  type CanvasObjectDescriptor,
  type CodeMarkBinding,
  type EditorTier,
} from "../lib/code-canvas/atlas";

export type { CodeMarkBinding };

type CodeMarkProps = {
  nodeId: string;
  nodeLabel: string;
  object: CanvasObjectDescriptor;
  tier: EditorTier;
  /** The node shows its info button in the same corner; the mark sits beside it. */
  besideInfo: boolean;
  /** An island's mark, drawn in its header after the title, where edges into the island do not run. */
  inline?: boolean;
  binding: CodeMarkBinding;
};

/**
 * The Code domain's mark on one diagram node, inside the node's top-right
 * corner above its label line, where no edge, badge or neighbour reaches. Its
 * detail follows the zoom tier: a dot, the kind glyph, the lead badge, then the
 * lead badge and how many more. Every badge is in its accessible name and its
 * card. Hover, focus or a press opens the card; it stays while the pointer is
 * on the node (whose hover lift moves the mark), and closes when it leaves.
 */
export function CodeMark(props: CodeMarkProps) {
  const mark = () => codeMark(props.object, EDITOR_TIER_LEVEL[props.tier]);
  const open = () => props.binding.openId() === props.nodeId;
  return (
    <Show
      when={mark().level > 0}
      fallback={
        <span
          class="graph-node-code-mark"
          data-code-mark-level="0"
          data-code-node={props.nodeId}
          data-code-kind={props.object.kind}
          classList={{ "is-beside-info": props.besideInfo, "is-inline": !!props.inline }}
          data-tone={mark().tone}
          aria-hidden="true"
        />
      }
    >
      <button
        type="button"
        class="graph-node-code-mark"
        data-code-mark-level={String(mark().level)}
        data-code-node={props.nodeId}
        data-code-badges={String(props.object.badges.length)}
        data-code-kind={props.object.kind}
        data-tone={mark().tone}
        classList={{ "is-beside-info": props.besideInfo, "is-inline": !!props.inline }}
        aria-expanded={open()}
        aria-controls={open() ? "code-mark-card" : undefined}
        onMouseEnter={(event) => props.binding.onOpen(props.nodeId, event.currentTarget.getBoundingClientRect(), "hover")}
        onFocus={(event) => props.binding.onOpen(props.nodeId, event.currentTarget.getBoundingClientRect(), "focus")}
        onBlur={() => props.binding.onLeave(props.nodeId)}
        onKeyDown={(event) => {
          if (event.key === "Escape") props.binding.onDismiss();
        }}
        onClick={(event) => {
          event.stopPropagation();
          props.binding.onOpen(props.nodeId, event.currentTarget.getBoundingClientRect(), "press");
        }}
      >
        <span class="code-mark-glyph" aria-hidden="true">{mark().glyph}</span>
        {/* The visible words open the accessible name, so what is read matches what is seen. */}
        <For each={mark().words}>{(word) => <span class="code-mark-word">{word}</span>}</For>
        <Show when={mark().more > 0}>
          <span class="code-mark-more">{` +${mark().more}`}</span>
        </Show>
        <span class="visually-hidden">{` ${mark().label}, on ${props.nodeLabel}`}</span>
      </button>
    </Show>
  );
}
