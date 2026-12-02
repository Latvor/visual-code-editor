import { Show, createEffect, createMemo, createSignal, on } from "solid-js";

import "../../styles/code-canvas.css";
import {
  CODE_DOMAIN,
  askOnObject,
  type CodeObject,
  type CodeAskTemplate,
} from "../../lib/code-canvas/extension";
import { codeCanvasModel, readCodeCanvas, type CodeCanvasModel } from "../../lib/code-canvas/useCodeCanvas";
import { WATCHER_URL } from "../../lib/watcher-url";
import type { CanvasGuide, ZoomLevel } from "../../lib/code-canvas/islands";
import { walkSummaries } from "../../lib/code-canvas/verification";
import { AssetInspector } from "./AssetInspector";
import { CanvasGuideCard } from "./CanvasGuideCard";
import { CodeCanvasLens } from "./CodeCanvasLens";
import { FloatingIntentBar } from "./FloatingIntentBar";
import { IslandsOverview, type IslandsOverviewModel } from "./IslandsOverview";
import { WalkEvidence } from "./WalkEvidence";
import type { PrimedAsk } from "./useCodeDomain";

// The shell reads the payload section, builds the live model and hosts the Code
// domain's marks through this layer, its one door into the Code canvas.
export { codeCanvasModel, readCodeCanvas };
export { CodeMarkCard } from "./CodeMarkCard";
export { RepoHealthScorecard } from "./RepoHealthScorecard";
export { useCodeDomain } from "./useCodeDomain";
export type { IslandsOverviewModel, OverviewIsland, OverviewNeighborhood } from "./IslandsOverview";

/** How the Code layer and the canvas talk: the answer on the map, the scale, and the islands. */
export type CodeCanvasGuideBinding = {
  guide: CanvasGuide | null;
  level: ZoomLevel;
  drilled: boolean;
  /**
   * The intent bar's highlight callback: a goal or hold-up question is answered on the map
   * (what it names lights up) and returns the answer; anything else returns null and goes on
   * to the agent.
   */
  onQuestion: (question: string) => CanvasGuide | null;
  /** The intent bar's focus callback: the object the bar is about, lit on the canvas too. */
  onFocus: (object: CodeObject | null) => void;
  onDrill: () => void;
  onBack: () => void;
  onClose: () => void;
  /** The islands at L0 and L1; null up close, where the pieces speak for themselves. */
  overview: IslandsOverviewModel | null;
  onEnter: (id: string) => void;
  /** Light (or, pressed again, unlight) a semantic neighbourhood's pieces on the map. */
  onNeighborhood: (id: string) => void;
  /** Light one entity on the map: where a walk left a gap. */
  onFocusEntity: (entity: string) => void;
  /** The label the diagram draws an entity with. */
  labelOf: (entity: string) => string;
};

type CodeCanvasLayerProps = {
  model: CodeCanvasModel;
  /** The route, sent with every ask so the answer can see what the reader sees. */
  pathname: string;
  edition?: string;
  primed: PrimedAsk | null;
  canvas?: CodeCanvasGuideBinding;
};

async function askWatcher(props: CodeCanvasLayerProps, prompt: string, focus: CodeObject | null, action: string | null) {
  const entity = focus ? props.model.byId.get(focus.id)?.structure.entity ?? focus.id : null;
  const response = await fetch(`${WATCHER_URL}/api/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pathname: props.pathname,
      edition: props.edition,
      prompt,
      selection: entity ? [{ id: entity }] : [],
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
  const model = () => props.model;
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [focus, setFocus] = createSignal<CodeObject | null>(null);
  const [draft, setDraft] = createSignal("");
  const [actionId, setActionId] = createSignal<string | null>(null);
  const [focusRequest, setFocusRequest] = createSignal(0);
  // Set by "Ask the agent instead", so the next send skips the map and goes to the agent.
  let toAgent = false;

  const selectedAsset = createMemo(() => model().byId.get(selectedId() ?? ""));
  const selectedChange = createMemo(() => model().trending.find((change) => change.id === selectedId()));
  const selectedPrediction = createMemo(() => model().predictionById.get(selectedId() ?? ""));
  const objectById = (id: string) =>
    model().byId.get(id)?.object ?? model().trending.find((c) => c.id === id)?.object ?? model().predictionById.get(id)?.object;
  const walks = createMemo(() => walkSummaries(model().walks, model().verification));

  // A refresh that drops the focused object closes it rather than showing a stale state.
  createEffect(
    on(model, () => {
      const id = selectedId();
      if (id && !objectById(id)) setSelectedId(null);
      const current = focus();
      if (current) setFocus(objectById(current.id) ?? null);
    }),
  );

  // The bar's focus lights the same object on the canvas.
  createEffect(() => props.canvas?.onFocus(focus()));

  const submit = async (prompt: string) => {
    // An ask an action primed is for the agent; only the person's own question is answered on the map.
    const skipMap = toAgent || actionId() !== null;
    toAgent = false;
    if (!skipMap && props.canvas?.onQuestion(prompt)) {
      setDraft("");
      return "";
    }
    return askWatcher(props, prompt, focus(), actionId());
  };

  const askAgentInstead = (question: string) => {
    toAgent = true;
    props.canvas?.onClose();
    setDraft(question);
    setFocusRequest((n) => n + 1);
  };

  const inspect = (id: string) => {
    setSelectedId(id);
    const object = objectById(id);
    if (object) setFocus(object);
  };

  // Asking about an object also inspects it, so the inspector and the bar talk about the same thing.
  const ask = (action: CodeAskTemplate, object: CodeObject) => {
    setSelectedId(object.id);
    setFocus(object);
    setActionId(action.id);
    setDraft(askOnObject(action, object));
    setFocusRequest((n) => n + 1);
  };

  // An ask from a mark on the diagram lands in the same bar, about the same object.
  createEffect(
    on(
      () => props.primed,
      (primed) => {
        if (!primed) return;
        if (primed.object) setSelectedId(primed.object.id);
        setFocus(primed.object);
        setActionId(primed.action);
        setDraft(primed.prompt);
        setFocusRequest((n) => n + 1);
      },
      { defer: true },
    ),
  );

  return (
    <div class="code-canvas-layer" data-domain={CODE_DOMAIN}>
      <CodeCanvasLens model={model()} selectedId={selectedId()} onSelect={(object) => inspect(object.id)} onAsk={ask} />
      <Show when={selectedId()}>
        <AssetInspector
          asset={selectedAsset()}
          change={selectedChange()}
          prediction={selectedPrediction()}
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
        onSubmit={submit}
        above={
          <Show when={props.canvas?.guide}>
            {(guide) => (
              <CanvasGuideCard
                guide={guide()}
                level={props.canvas!.level}
                drilled={props.canvas!.drilled}
                onDrill={() => props.canvas?.onDrill()}
                onBack={() => props.canvas?.onBack()}
                onAskAgent={() => askAgentInstead(guide().question)}
                onClose={() => props.canvas?.onClose()}
              />
            )}
          </Show>
        }
      />
      <Show when={props.canvas?.overview}>
        {(overview) => (
          <IslandsOverview
            overview={overview()}
            onEnter={(id) => props.canvas?.onEnter(id)}
            onNeighborhood={(id) => props.canvas?.onNeighborhood(id)}
          />
        )}
      </Show>
      <Show when={walks().length > 0}>
        <WalkEvidence
          walks={walks()}
          labelOf={(entity) => props.canvas?.labelOf(entity) ?? entity}
          onFocus={(entity) => props.canvas?.onFocusEntity(entity)}
        />
      </Show>
    </div>
  );
}
