import { Show, createEffect, createMemo, createSignal, on } from "solid-js";

import "../../styles/code-canvas.css";
import {
  CODE_DOMAIN,
  askOnObject,
  type CanvasObjectDescriptor,
  type IntentAction,
} from "../../lib/code-canvas/extension";
import {
  codeCanvasModel,
  readCodeCanvas,
  type CodeCanvasInputs,
  type CodeCanvasSection,
} from "../../lib/code-canvas/useCodeCanvas";
import { WATCHER_URL } from "../../lib/watcher-url";
import { AssetInspector } from "./AssetInspector";
import { CodeCanvasLens } from "./CodeCanvasLens";
import { FloatingIntentBar } from "./FloatingIntentBar";

// The shell reads the payload section through this layer, its one door into the Code canvas.
export { readCodeCanvas };

type CodeCanvasLayerProps = CodeCanvasInputs & {
  section: CodeCanvasSection;
  /** The route, sent with every ask so the answer can see what the reader sees. */
  pathname: string;
};

async function askWatcher(pathname: string, prompt: string, focus: CanvasObjectDescriptor | null, action: string | null) {
  const response = await fetch(`${WATCHER_URL}/api/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pathname,
      prompt,
      selection: focus ? [{ id: focus.id, kind: focus.kind, label: focus.title }] : [],
      context: focus ? { domain: CODE_DOMAIN, object: focus.id, kind: focus.kind, action } : { domain: CODE_DOMAIN },
    }),
  });
  if (!response.ok) throw new Error("The question did not go through.");
  const data: unknown = await response.json();
  const text = data && typeof data === "object" ? (data as { response?: unknown }).response : undefined;
  if (typeof text !== "string") throw new Error("The answer came back empty.");
  return text;
}

/**
 * The Code domain on the canvas: the asset lens, the inspector for the one
 * object in focus, and the floating intent bar the ask actions pre-fill.
 */
export function CodeCanvasLayer(props: CodeCanvasLayerProps) {
  const model = createMemo(() => codeCanvasModel(props.section, props));
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [focus, setFocus] = createSignal<CanvasObjectDescriptor | null>(null);
  const [draft, setDraft] = createSignal("");
  const [actionId, setActionId] = createSignal<string | null>(null);
  const [focusRequest, setFocusRequest] = createSignal(0);

  const selectedAsset = createMemo(() => model().byId.get(selectedId() ?? ""));
  const selectedChange = createMemo(() => model().trending.find((change) => change.id === selectedId()));
  const objectById = (id: string) => model().byId.get(id)?.object ?? model().trending.find((c) => c.id === id)?.object;

  // A refresh that drops the focused object closes it rather than showing a stale state.
  createEffect(
    on(model, () => {
      const id = selectedId();
      if (id && !objectById(id)) setSelectedId(null);
      const current = focus();
      if (current) setFocus(objectById(current.id) ?? null);
    }),
  );

  const inspect = (id: string) => {
    setSelectedId(id);
    const object = objectById(id);
    if (object) setFocus(object);
  };

  // Asking about an object also inspects it, so the inspector and the bar talk about the same thing.
  const ask = (action: IntentAction, object: CanvasObjectDescriptor) => {
    setSelectedId(object.id);
    setFocus(object);
    setActionId(action.id);
    setDraft(askOnObject(action, object));
    setFocusRequest((n) => n + 1);
  };

  return (
    <div class="code-canvas-layer" data-domain={CODE_DOMAIN}>
      <CodeCanvasLens model={model()} selectedId={selectedId()} onSelect={(object) => inspect(object.id)} onAsk={ask} />
      <Show when={selectedId()}>
        <AssetInspector
          asset={selectedAsset()}
          change={selectedChange()}
          assetTitle={(id) => model().byId.get(id)?.record.title}
          onInspect={inspect}
          onAsk={ask}
          onClose={() => setSelectedId(null)}
        />
      </Show>
      <FloatingIntentBar
        draft={draft()}
        onDraft={(text) => {
          setDraft(text);
          if (!text) setActionId(null);
        }}
        focus={focus()}
        onClearFocus={() => {
          setFocus(null);
          setActionId(null);
        }}
        focusRequest={focusRequest()}
        onSubmit={(prompt) => askWatcher(props.pathname, prompt, focus(), actionId())}
      />
    </div>
  );
}
