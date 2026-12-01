import { For, Show, createMemo } from "solid-js";

import { trendWord, type TrendSeries } from "../../lib/code-canvas/extension";

type TrendSparklineProps = {
  series: TrendSeries;
  /** Drawn size in px; the line keeps a 2px stroke at any size. */
  width?: number;
  height?: number;
  /** Show the words beside the line (first and last value, direction). */
  caption?: boolean;
};

const PAD = 5;

/** A trend as words, so the line is never the only way to read it. */
export function trendSummary(series: TrendSeries): string {
  const points = series.points;
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return `${series.metric}: no readings`;
  if (points.length === 1) return `${series.metric}: ${last.value} ${series.unit} at ${last.at}`;
  return `${series.metric} ${trendWord(series)?.toLowerCase()}: ${first.value} to ${last.value} ${series.unit}, ${first.at} to ${last.at}`;
}

/**
 * One series, one hue: a 2px line, the latest reading marked, and a hover
 * target per reading that names its date and value.
 */
export function TrendSparkline(props: TrendSparklineProps) {
  const width = () => props.width ?? 160;
  const height = () => props.height ?? 36;
  const geometry = createMemo(() => {
    const points = props.series.points;
    const values = points.map((p) => p.value);
    const min = Math.min(...values);
    const span = Math.max(...values) - min || 1;
    const step = points.length > 1 ? (width() - PAD * 2) / (points.length - 1) : 0;
    return points.map((p, i) => ({
      ...p,
      x: points.length > 1 ? PAD + i * step : width() / 2,
      y: height() - PAD - ((p.value - min) / span) * (height() - PAD * 2),
      hitWidth: Math.max(step, 8),
    }));
  });
  const last = () => geometry()[geometry().length - 1];
  const direction = () => trendWord(props.series);

  return (
    <figure class="code-trend" data-trend={direction()?.toLowerCase() ?? "flat"}>
      <svg
        class="code-trend-plot"
        width={width()}
        height={height()}
        viewBox={`0 0 ${width()} ${height()}`}
        role="img"
        aria-label={trendSummary(props.series)}
      >
        <line class="code-trend-baseline" x1={PAD} x2={width() - PAD} y1={height() - PAD} y2={height() - PAD} />
        <polyline class="code-trend-line" points={geometry().map((p) => `${p.x},${p.y}`).join(" ")} />
        <Show when={last()}>
          {(point) => <circle class="code-trend-latest" cx={point().x} cy={point().y} r={4} />}
        </Show>
        <For each={geometry()}>
          {(point) => (
            <rect
              class="code-trend-hit"
              x={point.x - point.hitWidth / 2}
              y={0}
              width={point.hitWidth}
              height={height()}
            >
              <title>{`${point.at}: ${point.value} ${props.series.unit}`}</title>
            </rect>
          )}
        </For>
      </svg>
      <Show when={props.caption && last()}>
        {(point) => (
          <figcaption class="code-trend-caption">
            <span class="code-trend-value">{`${point().value} ${props.series.unit}`}</span>
            <Show when={direction()}>
              <span class="code-trend-direction">{direction()}</span>
            </Show>
          </figcaption>
        )}
      </Show>
    </figure>
  );
}
