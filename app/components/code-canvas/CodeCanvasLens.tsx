import { For, Show, createMemo, createSignal } from "solid-js";

import {
  CODE_CANVAS_EXTENSION,
  type AssetBrowserView,
  type CanvasObjectDescriptor,
  type IntentAction,
} from "../../lib/code-canvas/extension";
import { lensCount, lensGroups, type CodeCanvasModel } from "../../lib/code-canvas/lens";
import { CodeObjectTile } from "./CodeObjectTile";
import { TrendSparkline } from "./TrendSparkline";

type CodeCanvasLensProps = {
  model: CodeCanvasModel;
  selectedId: string | null;
  onSelect: (object: CanvasObjectDescriptor) => void;
  onAsk: (action: IntentAction, object: CanvasObjectDescriptor) => void;
};

function LensTabs(props: {
  model: CodeCanvasModel;
  active: AssetBrowserView;
  onPick: (view: AssetBrowserView) => void;
}) {
  return (
    <div class="code-lens-tabs" role="tablist" aria-label="Code lenses">
      <For each={CODE_CANVAS_EXTENSION.assetBrowsers}>
        {(view) => (
          <button
            type="button"
            role="tab"
            class="code-lens-tab"
            id={`code-lens-tab-${view.id}`}
            data-lens={view.id}
            aria-selected={props.active.id === view.id}
            aria-controls="code-lens-body"
            onClick={() => props.onPick(view)}
          >
            <span aria-hidden="true">{view.glyph}</span>
            <span>{view.title}</span>
            <span class="code-lens-count">{lensCount(props.model, view)}</span>
          </button>
        )}
      </For>
    </div>
  );
}

/** The debt trend stays in view beside every trend lens, so a change is read against the debt it moves. */
function DebtTrendStrip(props: { model: CodeCanvasModel }) {
  return (
    <Show when={props.model.debtTrend.points.length > 0}>
      <div class="code-lens-trend" data-lens-chart="debt">
        <span class="code-lens-trend-title">Technical debt</span>
        <TrendSparkline series={props.model.debtTrend} width={220} height={40} caption />
      </div>
    </Show>
  );
}

/**
 * Browse the code on the canvas: structure, algorithms, capabilities, hotspots,
 * the debt trend and the changes trending now, each as objects that explain
 * themselves on hover and can be asked about.
 */
export function CodeCanvasLens(props: CodeCanvasLensProps) {
  const [active, setActive] = createSignal<AssetBrowserView>(
    CODE_CANVAS_EXTENSION.assetBrowsers.find((view) => view.id === "code-trending") ??
      CODE_CANVAS_EXTENSION.assetBrowsers[0]!,
  );
  const groups = createMemo(() => lensGroups(props.model, active()));

  return (
    <section class="code-lens" id="code-lens" aria-label="Code assets">
      <header class="code-lens-head">
        <span class="code-lens-repo">{props.model.repository}</span>
        <span class="code-lens-commit" title={props.model.commit}>{props.model.commit.slice(0, 7)}</span>
        <Show when={props.model.measuredAt}>
          {(at) => <span class="code-lens-measured">{at().replace("T", " ").replace(/:\d\d(\.\d+)?Z$/, " UTC")}</span>}
        </Show>
      </header>
      <LensTabs model={props.model} active={active()} onPick={setActive} />
      <div class="code-lens-body" id="code-lens-body" role="tabpanel" aria-labelledby={`code-lens-tab-${active().id}`}>
        <Show when={active().chart === "trend"}>
          <DebtTrendStrip model={props.model} />
        </Show>
        <Show when={groups().length > 0} fallback={<p class="code-lens-empty">Nothing measured here yet.</p>}>
          <For each={groups()}>
            {(group) => (
              <div class="code-lens-group">
                <Show when={group.title}>
                  <h3 class="code-lens-group-title">{group.title}</h3>
                </Show>
                <ul class="code-lens-list">
                  <For each={group.items}>
                    {(item) => (
                      <CodeObjectTile
                        object={item.object}
                        badges={item.badges}
                        measure={item.measure}
                        selected={props.selectedId === item.object.id}
                        onSelect={props.onSelect}
                        onAsk={props.onAsk}
                      />
                    )}
                  </For>
                </ul>
              </div>
            )}
          </For>
        </Show>
      </div>
    </section>
  );
}
