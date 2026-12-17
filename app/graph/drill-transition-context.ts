import { createSignal } from "solid-js";

import type { ComposedRect } from "./layout/types";

// --- Transition context (survives route changes) ---

export type TransitionContext = {
  anchorRect: ComposedRect;
  anchorNodeId: string;
  direction: "drill" | "back";
  anchorViewportRect?: DOMRect;
  nodeShape?: string;
};

const [transitionContext, setTransitionContext] = createSignal<TransitionContext | null>(null);
let lastClickedViewportRect: DOMRect | null = null;
let lastClickedNodeShape: string | undefined;

export function captureClickRect(viewportRect: DOMRect, shape?: string) {
  lastClickedViewportRect = viewportRect;
  lastClickedNodeShape = shape;
}

export function captureAnchor(
  rect: ComposedRect,
  nodeId: string,
  direction: "drill" | "back",
) {
  setTransitionContext({
    anchorRect: rect,
    anchorNodeId: nodeId,
    direction,
    anchorViewportRect: lastClickedViewportRect ?? undefined,
    nodeShape: lastClickedNodeShape,
  });
}

export function consumeTransitionContext(): TransitionContext | null {
  const ctx = transitionContext();
  setTransitionContext(null);
  lastClickedViewportRect = null;
  lastClickedNodeShape = undefined;
  return ctx;
}
