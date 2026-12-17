import { For, Show, type JSX } from "solid-js";

import {
  intentAction,
  type CodeObject,
  type CodeAskTemplate,
} from "../../lib/code-canvas/extension";
import {
  liveWord,
  verdictWord,
  type CodeAssetState,
  type PredictionState,
  type TrendingChange,
} from "../../lib/code-canvas/model";
import { GAP_WORDS, VERIFICATION_WORDS, type PieceVerification } from "../../lib/code-canvas/verification";
import { TrendSparkline } from "./TrendSparkline";

type AssetInspectorProps = {
  asset?: CodeAssetState;
  change?: TrendingChange;
  prediction?: PredictionState;
  assetTitle: (id: string) => string | undefined;
  onInspect: (id: string) => void;
  onAsk: (action: CodeAskTemplate, object: CodeObject) => void;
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

function AskRow(props: { object: CodeObject; onAsk: AssetInspectorProps["onAsk"] }) {
  const actions = () =>
    props.object.hover.actions.map(intentAction).filter((a): a is CodeAskTemplate => a !== undefined);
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

const short = (commit: string) => commit.slice(0, 12);

/** What has been verified, from what, and what is still open; "Unknown" when nothing was read. */
function VerificationBody(props: { verification: PieceVerification }) {
  const v = () => props.verification;
  return (
    <>
      <p class="code-inspector-verification" data-verification={v().state}>
        {VERIFICATION_WORDS[v().state]}
        <Show when={v().state === "unknown"}>
          <span>{" — no test or walk evidence was read for this"}</span>
        </Show>
      </p>
      <Show when={v().evidence.length > 0}>
        <ul class="code-inspector-list code-inspector-evidence">
          <For each={v().evidence}>
            {(item) => (
              <li data-outcome={item.outcome}>
                {item.label}
                <span class="code-inspector-muted">{` ${item.outcome}${item.count > 1 ? ` ×${item.count}` : ""}`}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={v().gaps.length > 0}>
        <ul class="code-inspector-list code-inspector-gaps">
          <For each={v().gaps}>
            {(gap) => (
              <li data-gap={gap.kind}>
                <strong>{`${GAP_WORDS[gap.kind]}: ${gap.what}`}</strong>
                <span class="code-inspector-muted">{` ${gap.date}`}</span>
                <Show when={gap.note}>{(note) => <p>{note()}</p>}</Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </>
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
      <Section title="Verification" when>
        <VerificationBody verification={a().verification} />
      </Section>
      <Section title="Structure" when>
        <Facts rows={[["Information id", a().info.ref], ["Path", a().record.path], ["Symbol", a().record.symbol], ["Module", a().structure.module], ["System", a().structure.system], ["Fan in", m().fanIn], ["Fan out", m().fanOut], ["Complexity", m().complexity], ["Churn, 30 days", m().churn30d], ["Owners", m().owners], ["Tests", m().tests]]} />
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
      <Section title="Predictions" when={a().predictions.length > 0}>
        <ul class="code-inspector-list">
          <For each={a().predictions}>
            {(prediction) => (
              <li data-prediction={prediction.record.id} data-verdict={prediction.verdict}>
                <button type="button" class="code-inspector-link" onClick={() => props.onInspect(prediction.record.id)}>
                  {prediction.record.title}
                </button>
                <span class="code-object-badge" data-badge={`prediction-${prediction.verdict}`}>{verdictWord(prediction.verdict)}</span>
              </li>
            )}
          </For>
        </ul>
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

/**
 * A selected prediction: the base it was entered at, the symbol it expected,
 * the commit that confirmed it or drifted from it, and the exact source range
 * that landed (or, explicitly, that none is mapped).
 */
function PredictionBody(props: { prediction: PredictionState } & Pick<AssetInspectorProps, "onInspect" | "assetTitle">) {
  const p = () => props.prediction;
  const expected = () => `${p().record.expected.path}${p().record.expected.symbol ? `#${p().record.expected.symbol}` : ""}`;
  return (
    <>
      <Section title="Verdict" when>
        <p class="code-inspector-verdict" data-verdict={p().verdict}>
          {verdictWord(p().verdict)}
          <Show when={p().record.replay}>
            <span>{" — code replay"}</span>
          </Show>
        </p>
        <Show when={p().record.criterion}>{(criterion) => <p class="code-inspector-muted">{criterion()}</p>}</Show>
      </Section>
      <Section title="Prediction" when>
        <dl class="code-inspector-facts code-prediction-facts">
          <div data-fact="base">
            <dt>Base</dt>
            <dd><code title={p().record.base}>{short(p().record.base)}</code></dd>
          </div>
          <div data-fact="expected">
            <dt>Expected symbol</dt>
            <dd><code>{expected()}</code></dd>
          </div>
          <div data-fact="commit">
            <dt>{p().verdict === "confirmed" ? "Confirming commit" : p().verdict === "drifted" ? "Drifting commit" : "Landed commit"}</dt>
            <dd>
              <Show when={p().commit} fallback={<span>Nothing has landed yet</span>}>
                {(commit) => <code title={commit()}>{short(commit())}</code>}
              </Show>
            </dd>
          </div>
          <div data-fact="range">
            <dt>Source range</dt>
            <dd>
              <Show when={p().range} fallback={<span>No source range mapped</span>}>
                {(range) => <code>{`${range().path}:${range().start}-${range().end}`}</code>}
              </Show>
            </dd>
          </div>
          <div data-fact="information">
            <dt>Information id</dt>
            <dd><code>{p().info.ref}</code></dd>
          </div>
        </dl>
      </Section>
      <Section title="Drift" when={p().drift.length > 0}>
        <ul class="code-inspector-list">
          <For each={p().drift}>{(line) => <li>{line}</li>}</For>
        </ul>
      </Section>
      <Section title="Paths" when={p().paths.length > 0}>
        <ul class="code-inspector-list code-prediction-paths">
          <For each={p().paths}>
            {(item) => (
              <li data-path-outcome={item.outcome}>
                <code>{item.path}</code>
                <span class="code-inspector-muted">{` ${item.outcome}`}</span>
              </li>
            )}
          </For>
        </ul>
      </Section>
      <Show when={p().record.asset}>
        {(asset) => (
          <Section title="About" when>
            <Show when={props.assetTitle(asset())} fallback={<span>{asset()}</span>}>
              {(title) => <button type="button" class="code-inspector-link" onClick={() => props.onInspect(asset())}>{title()}</button>}
            </Show>
          </Section>
        )}
      </Show>
    </>
  );
}

/** The immediate state of one code asset, trending change or prediction. */
export function AssetInspector(props: AssetInspectorProps) {
  const object = () => props.asset?.object ?? props.change?.object ?? props.prediction?.object;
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
          <Show when={props.prediction}>
            {(prediction) => <PredictionBody prediction={prediction()} onInspect={props.onInspect} assetTitle={props.assetTitle} />}
          </Show>
          <AskRow object={obj()} onAsk={props.onAsk} />
        </aside>
      )}
    </Show>
  );
}
