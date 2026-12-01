import { For, Show, type JSX } from "solid-js";

import {
  intentAction,
  type CanvasObjectDescriptor,
  type IntentAction,
} from "../../lib/code-canvas/extension";
import { liveWord, type CodeAssetState, type TrendingChange } from "../../lib/code-canvas/model";
import { TrendSparkline } from "./TrendSparkline";

type AssetInspectorProps = {
  asset?: CodeAssetState;
  change?: TrendingChange;
  assetTitle: (id: string) => string | undefined;
  onInspect: (id: string) => void;
  onAsk: (action: IntentAction, object: CanvasObjectDescriptor) => void;
  onClose: () => void;
};

/** A titled block, drawn only when it has something to say. */
function Section(props: { title: string; when: boolean; children: JSX.Element }) {
  return (
    <Show when={props.when}>
      <section class="code-inspector-section">
        <h3>{props.title}</h3>
        {props.children}
      </section>
    </Show>
  );
}

function Facts(props: { rows: [string, string | number | undefined][] }) {
  return (
    <dl class="code-inspector-facts">
      <For each={props.rows.filter(([, value]) => value !== undefined && value !== "")}>
        {([label, value]) => (
          <div>
            <dt>{label}</dt>
            <dd>{String(value)}</dd>
          </div>
        )}
      </For>
    </dl>
  );
}

function AskRow(props: { object: CanvasObjectDescriptor; onAsk: AssetInspectorProps["onAsk"] }) {
  const actions = () =>
    props.object.hover.actions.map(intentAction).filter((a): a is IntentAction => a !== undefined);
  return (
    <div class="code-inspector-actions">
      <For each={actions()}>
        {(action) => (
          <button type="button" class="code-ask-button" data-intent-action={action.id} onClick={() => props.onAsk(action, props.object)}>
            {action.title}
          </button>
        )}
      </For>
    </div>
  );
}

function AssetBody(props: { asset: CodeAssetState } & Pick<AssetInspectorProps, "onInspect">) {
  const a = () => props.asset;
  const m = () => a().record.metrics;
  return (
    <>
      <Section title="Now" when>
        <p class="code-inspector-now" data-live={a().live}>
          {liveWord(a().live)}
          <Show when={a().liveReason}>{(reason) => <span>{` — ${reason()}`}</span>}</Show>
        </p>
        <Facts rows={[["Graph Health", a().healthLabel?.replaceAll("_", " ")], ["Hotspot rank", a().hotspotRank ? `#${a().hotspotRank}` : undefined], ["Debt score", a().debtScore], ["Last change", a().record.lastChange]]} />
      </Section>
      <Section title="Structure" when>
        <Facts rows={[["Path", a().record.path], ["Symbol", a().record.symbol], ["Module", a().structure.module], ["System", a().structure.system], ["Fan in", m().fanIn], ["Fan out", m().fanOut], ["Complexity", m().complexity], ["Churn, 30 days", m().churn30d], ["Owners", m().owners], ["Tests", m().tests]]} />
        <ul class="code-inspector-blocks">
          <For each={a().structure.blocks}>
            {(block) => <li><code>{`${block.path}:${block.lines}`}</code>{block.symbol ? ` ${block.symbol}` : ""}</li>}
          </For>
        </ul>
      </Section>
      <Section title="Key algorithms" when={a().algorithms.length > 0}>
        <ul class="code-inspector-list">
          <For each={a().algorithms}>
            {(algo) => (
              <li data-algorithm={algo.symbol}>
                <code>{algo.symbol}</code>
                <Show when={algo.complexity !== undefined}><span class="code-inspector-muted">{` complexity ${algo.complexity}`}</span></Show>
                <Show when={algo.summary}><p>{algo.summary}</p></Show>
              </li>
            )}
          </For>
        </ul>
      </Section>
      <Section title="Capabilities" when={a().capabilities.length > 0}>
        <ul class="code-inspector-list">
          <For each={a().capabilities}>
            {(view) => (
              <li data-capability={view.capability}>
                <strong>{view.title}</strong>
                <span class="code-inspector-muted">{` ${view.maturity} · ${view.state} · ${view.owner}`}</span>
                <Show when={view.subjectDomain === "business"}><span class="code-object-badge" data-badge="shared-with-business">Shared with Business</span></Show>
              </li>
            )}
          </For>
        </ul>
      </Section>
      <Section title="Debt trend" when={a().record.debtTrend !== undefined}>
        <Show when={a().record.debtTrend}>
          {(trend) => <TrendSparkline series={trend()} width={240} height={44} caption />}
        </Show>
      </Section>
      <Section title="Trending" when={a().trending.length > 0}>
        <ul class="code-inspector-list">
          <For each={a().trending}>
            {(change) => (
              <li>
                <button type="button" class="code-inspector-link" onClick={() => props.onInspect(change.id)}>{change.title}</button>
                <For each={change.badges}>{(badge) => <span class="code-object-badge">{badge}</span>}</For>
              </li>
            )}
          </For>
        </ul>
      </Section>
    </>
  );
}

function ChangeBody(props: { change: TrendingChange } & Pick<AssetInspectorProps, "onInspect" | "assetTitle">) {
  const c = () => props.change;
  return (
    <>
      <Section title="Change" when>
        <Facts rows={[["Kind", c().badges.join(", ") || "Change"], ["First seen", c().firstSeen], ["Files changed", c().filesChanged], ["Lines", `+${c().linesAdded} −${c().linesRemoved}`]]} />
      </Section>
      <Section title="Assets touched" when={c().assets.length > 0}>
        <ul class="code-inspector-list">
          <For each={c().assets}>
            {(id) => (
              <li>
                <Show when={props.assetTitle(id)} fallback={<span>{id}</span>}>
                  {(title) => <button type="button" class="code-inspector-link" onClick={() => props.onInspect(id)}>{title()}</button>}
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Section>
    </>
  );
}

/** The immediate state of one code asset or trending change. */
export function AssetInspector(props: AssetInspectorProps) {
  const object = () => props.asset?.object ?? props.change?.object;
  return (
    <Show when={object()}>
      {(obj) => (
        <aside class="code-inspector" id="code-asset-inspector" aria-label={`${obj().title} state`}>
          <header class="code-inspector-head">
            <span class="code-hover-card-kind">{obj().hover.kindLabel}</span>
            <h2>{obj().title}</h2>
            <button type="button" class="code-inspector-close" aria-label="Close inspector" onClick={() => props.onClose()}>
              {"×"}
            </button>
          </header>
          <Show when={props.asset}>{(asset) => <AssetBody asset={asset()} onInspect={props.onInspect} />}</Show>
          <Show when={props.change}>{(change) => <ChangeBody change={change()} onInspect={props.onInspect} assetTitle={props.assetTitle} />}</Show>
          <AskRow object={obj()} onAsk={props.onAsk} />
        </aside>
      )}
    </Show>
  );
}
