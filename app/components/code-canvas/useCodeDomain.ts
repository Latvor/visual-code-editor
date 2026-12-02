import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";

import {
  createCodeCanvasHost,
  fieldGraphFromDiagram,
  leadCodeObject,
  type CodeCanvasModel,
  type CodeMarkBinding,
  type DiagramEntity,
  type DomainCanvasContext,
  type IntentActionSpec,
} from "../../lib/code-canvas/host";
import type { CodeObject } from "../../lib/code-canvas/extension";

/** An ask chosen on a canvas mark's card. Each new request primes the intent bar. */
export type PrimedAsk = { prompt: string; action: string | null; object: CodeObject | null; request: number };

type CodeDomainInputs = {
  model: () => CodeCanvasModel | null;
  /** The Code switch is on and there is code to show. */
  active: () => boolean;
  entities: () => readonly DiagramEntity[];
  /** Entities the current diff touches: what moved recently. */
  recent: () => readonly string[];
};

type OpenMark = { nodeId: string; anchor: DOMRect; pinned: boolean };

/** How long a card waits for the pointer to cross from the mark onto it. */
const LEAVE_GRACE_MS = 160;

/**
 * The editor hosts its own live Code domain exactly as Latvor Atlas does: one
 * registry, the live extension mounted in it and swapped on every refresh, and
 * the host's `resolveDomainCanvas` reading it against the diagram on screen.
 * It also keeps the one open mark card and the ask a card primes.
 */
export function useCodeDomain(inputs: CodeDomainInputs) {
  const host = createCodeCanvasHost();
  const [version, setVersion] = createSignal(0);
  const stop = host.subscribe(() => setVersion((value) => value + 1));
  createEffect(() => host.update(inputs.active() ? inputs.model() : null));

  const context = createMemo<DomainCanvasContext>(() => ({
    snapshot: {},
    graph: fieldGraphFromDiagram(inputs.entities()),
    recent: inputs.recent(),
  }));
  const resolved = createMemo(() => {
    version();
    return host.resolve(context());
  });
  const objectFor = (nodeId: string) => resolved().objects.get(nodeId)?.find((object) => object.domain === "code");
  const nodeFor = (nodeId: string) => context().graph.nodes.find((node) => node.id === nodeId);

  const [open, setOpen] = createSignal<OpenMark | null>(null);
  const [primed, setPrimed] = createSignal<PrimedAsk | null>(null);
  let leaving: ReturnType<typeof setTimeout> | undefined;
  const hold = () => clearTimeout(leaving);
  const close = () => {
    hold();
    setOpen(null);
  };
  onCleanup(() => {
    hold();
    host.dispose();
    stop();
  });

  // A refresh or a new view that drops the mark closes its card rather than showing a stale one.
  createEffect(() => {
    const current = open();
    if (current && !objectFor(current.nodeId)) close();
  });

  const binding: CodeMarkBinding = {
    objectFor,
    openId: () => open()?.nodeId ?? null,
    onOpen(nodeId, anchor, via) {
      hold();
      const current = open();
      if (via === "press" && current?.nodeId === nodeId && current.pinned) return close();
      if (via !== "press" && current?.pinned && current.nodeId !== nodeId) return;
      setOpen({ nodeId, anchor, pinned: via === "press" || (current?.nodeId === nodeId && current.pinned) });
    },
    onDismiss: () => close(),
    onLeave(nodeId) {
      if (open()?.pinned || open()?.nodeId !== nodeId) return;
      hold();
      leaving = setTimeout(() => setOpen(null), LEAVE_GRACE_MS);
    },
  };

  const card = createMemo(() => {
    const current = open();
    if (!current) return null;
    const cards = resolved().hoverCards(current.nodeId);
    if (cards.length === 0) return null;
    return { ...current, title: nodeFor(current.nodeId)?.title ?? current.nodeId, badges: objectFor(current.nodeId)?.badges ?? [], cards };
  });

  const ask = (spec: IntentActionSpec) => {
    const model = inputs.model();
    const node = spec.target ? nodeFor(spec.target) : undefined;
    setPrimed({
      prompt: spec.prompt,
      action: spec.id.slice(spec.id.lastIndexOf(":") + 1) || null,
      object: (model && node && leadCodeObject(model, node)) || null,
      request: (primed()?.request ?? 0) + 1,
    });
    close();
  };

  return {
    binding,
    card,
    primed,
    ask,
    hold,
    release: () => {
      const current = open();
      if (current && !current.pinned) binding.onLeave(current.nodeId);
    },
    close,
  };
}
