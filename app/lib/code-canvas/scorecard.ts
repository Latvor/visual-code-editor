// The repository health scorecard: three scores read from the measured code on
// the canvas (technical debt, bug risk, structural health) and the three
// actions that would move them most, each tied to the island on the map that
// holds it.
//
// Every score is 0 to 100, higher is healthier, and is a plain read of numbers
// the code canvas already carries: debt points, churn and complexity, failing
// tests, pieces held up by a failing one, Graph Health labels and fan in / fan
// out. Nothing here names a repository, a team or a deployment; an axis with
// nothing measured says so instead of guessing.

import { standIn, workspaceFor, type CodeIslands } from "./islands";
import type { CodeAssetState, CodeCanvasModel } from "./model";

export type ScorecardAxisId = "debt" | "risk" | "structure";
export type ScorecardGrade = "A" | "B" | "C" | "D" | "E";
/** The status a grade carries: always shown with its grade letter and word, never by colour alone. */
export type ScorecardTone = "good" | "warning" | "serious" | "critical";

export type ScorecardAxis = {
  id: ScorecardAxisId;
  label: string;
  /** 0 to 100, higher is healthier; null when nothing on this axis is measured. */
  score: number | null;
  grade: ScorecardGrade | null;
  tone: ScorecardTone | null;
  /** The status in a word: "Healthy", "Watch", "At risk", "Critical" or "Not measured". */
  status: string;
  /** What the score rests on, in a few words. */
  words: string;
};

export type ScorecardAction = {
  /** The code asset the action is about. */
  assetId: string;
  title: string;
  /** Why, in a few words: "Tests failing now", "Debt 38, rising". */
  reason: string;
  axis: ScorecardAxisId;
  /** Points the axis would regain if this asset were clean. */
  impact: number;
  /** The diagram entity the asset is drawn as. */
  entity: string;
  /** The island on the map that holds it, when it is on the map. */
  island: string | null;
  islandTitle: string | null;
};

export type RepoHealthScorecard = {
  axes: readonly ScorecardAxis[];
  /** The mean of the measured axes, or null when none is. */
  overall: number | null;
  overallGrade: ScorecardGrade | null;
  overallTone: ScorecardTone | null;
  /** At most three, most impact first, each at a different place on the map. */
  actions: readonly ScorecardAction[];
  assetCount: number;
};

/** Mean debt points at which the debt score is 50. */
export const DEBT_HALF = 30;
/** Churn times complexity at which a hotspot counts as half a bug risk. */
export const HEAT_HALF = 400;
/** Fan in plus fan out at which coupling counts as half a structural problem. */
export const COUPLING_HALF = 24;
/** How much each Graph Health label weighs as a structural problem; unlisted labels weigh nothing. */
export const LABEL_WEIGHT: Readonly<Record<string, number>> = {
  god_node: 1,
  giant_research_report: 0.8,
  hollow_file_pointer: 0.6,
  review: 0.4,
  composed_hub: 0.2,
};
export const MAX_ACTIONS = 3;

const AXIS_LABEL: Record<ScorecardAxisId, string> = {
  debt: "Technical debt",
  risk: "Bug risk",
  structure: "Structural health",
};

export function gradeOf(score: number): ScorecardGrade {
  if (score >= 85) return "A";
  if (score >= 70) return "B";
  if (score >= 55) return "C";
  if (score >= 40) return "D";
  return "E";
}

const TONE: Record<ScorecardGrade, ScorecardTone> = { A: "good", B: "good", C: "warning", D: "serious", E: "critical" };
const STATUS: Record<ScorecardTone, string> = { good: "Healthy", warning: "Watch", serious: "At risk", critical: "Critical" };

function axis(id: ScorecardAxisId, score: number | null, words: string): ScorecardAxis {
  if (score === null) return { id, label: AXIS_LABEL[id], score: null, grade: null, tone: null, status: "Not measured", words };
  const rounded = Math.round(Math.min(100, Math.max(0, score)));
  const grade = gradeOf(rounded);
  return { id, label: AXIS_LABEL[id], score: rounded, grade, tone: TONE[grade], status: STATUS[TONE[grade]], words };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const debtScore = (mean: number) => (100 * DEBT_HALF) / (DEBT_HALF + mean);
const heatOf = (asset: CodeAssetState) => (asset.record.metrics.churn30d ?? 0) * (asset.record.metrics.complexity ?? 0);
const couplingOf = (asset: CodeAssetState) => (asset.record.metrics.fanIn ?? 0) + (asset.record.metrics.fanOut ?? 0);

function rising(asset: CodeAssetState): boolean {
  const points = asset.record.debtTrend?.points ?? [];
  return points.length >= 2 && (points.at(-1)?.value ?? 0) > (points[0]?.value ?? 0);
}

/** One asset's bug risk, 0 to 1: failing is all of it; otherwise its heat, at least half when held up by a failing piece. */
export function bugRiskOf(asset: CodeAssetState, heldUp: boolean): number {
  if (asset.live === "failing") return 1;
  const heat = heatOf(asset);
  const fromHeat = heat > 0 ? heat / (heat + HEAT_HALF) : 0;
  return heldUp ? Math.max(0.5, fromHeat) : fromHeat;
}

/** One asset's structural problem, 0 to 1: its Graph Health label or its coupling, whichever weighs more. */
export function structuralPenaltyOf(asset: CodeAssetState): number {
  const label = asset.healthLabel ? (LABEL_WEIGHT[asset.healthLabel] ?? 0) : 0;
  const coupling = couplingOf(asset);
  return Math.max(label, coupling > 0 ? coupling / (coupling + COUPLING_HALF) : 0);
}

/**
 * Read the scorecard from the code on the canvas and the islands it sits in.
 * A pure read: the same model and islands always give the same card.
 */
export function repoHealthScorecard(model: CodeCanvasModel | null, islands: CodeIslands): RepoHealthScorecard {
  const assets = model?.assets ?? [];
  const n = assets.length;
  const stateOf = new Map(islands.graph.nodes.map((node) => [node.id, node.state]));
  const heldUp = (asset: CodeAssetState) => stateOf.get(asset.structure.entity) === "waiting";

  // Technical debt: the mean debt of the assets that report it, on a curve that is 50 at DEBT_HALF.
  const indebted = assets.filter((asset) => (asset.record.metrics.debtScore ?? 0) > 0);
  const debtTotal = indebted.reduce((sum, asset) => sum + (asset.record.metrics.debtScore ?? 0), 0);
  const debtMean = indebted.length > 0 ? debtTotal / indebted.length : 0;
  const risingCount = indebted.filter(rising).length;
  const debtAxis = axis(
    "debt",
    indebted.length > 0 ? debtScore(debtMean) : null,
    indebted.length > 0
      ? `${plural(indebted.length, "asset")}, ${debtTotal} points${risingCount > 0 ? `, ${risingCount} rising` : ""}`
      : "No debt measured",
  );

  // Bug risk: the mean risk across every asset.
  const risks = new Map(assets.map((asset) => [asset.record.id, bugRiskOf(asset, heldUp(asset))]));
  const failing = assets.filter((asset) => asset.live === "failing").length;
  const hotspots = assets.filter((asset) => heatOf(asset) >= HEAT_HALF).length;
  const held = assets.filter((asset) => asset.live !== "failing" && heldUp(asset)).length;
  const riskWords = [
    failing > 0 ? `${failing} failing` : "",
    hotspots > 0 ? plural(hotspots, "hotspot") : "",
    held > 0 ? `${held} held up` : "",
  ].filter(Boolean);
  const riskTotal = [...risks.values()].reduce((sum, value) => sum + value, 0);
  const riskAxis = axis("risk", n > 0 ? 100 * (1 - riskTotal / n) : null, n > 0 ? riskWords.join(" · ") || "Nothing failing or hot" : "No code measured");

  // Structural health: the mean structural problem across every asset.
  const penalties = new Map(assets.map((asset) => [asset.record.id, structuralPenaltyOf(asset)]));
  const labelled = assets.filter((asset) => (LABEL_WEIGHT[asset.healthLabel ?? ""] ?? 0) > 0).length;
  const coupled = assets.filter((asset) => couplingOf(asset) >= COUPLING_HALF).length;
  const structureWords = [labelled > 0 ? `${labelled} flagged by Graph Health` : "", coupled > 0 ? `${coupled} tightly coupled` : ""].filter(Boolean);
  const penaltyTotal = [...penalties.values()].reduce((sum, value) => sum + value, 0);
  const structureAxis = axis(
    "structure",
    n > 0 ? 100 * (1 - penaltyTotal / n) : null,
    n > 0 ? structureWords.join(" · ") || "No structural flags" : "No code measured",
  );

  const axes = [debtAxis, riskAxis, structureAxis];
  const measured = axes.flatMap((item) => (item.score === null ? [] : [item.score]));
  const overall = measured.length > 0 ? Math.round(measured.reduce((sum, value) => sum + value, 0) / measured.length) : null;

  // Each asset's best action: the axis it would lift most if it were clean.
  const candidates: ScorecardAction[] = assets.flatMap((asset) => {
    const options: { axis: ScorecardAxisId; impact: number; title: string; reason: string }[] = [];
    const m = asset.record.metrics;
    const label = asset.record.title;
    if ((m.debtScore ?? 0) > 0 && indebted.length > 0) {
      const without = (debtTotal - (m.debtScore ?? 0)) / indebted.length;
      options.push({
        axis: "debt",
        impact: debtScore(without) - debtScore(debtMean),
        title: `Pay down debt in ${label}`,
        reason: `Debt ${m.debtScore}${rising(asset) ? ", rising" : ""}`,
      });
    }
    const risk = risks.get(asset.record.id) ?? 0;
    if (risk > 0) {
      const reason =
        asset.live === "failing"
          ? "Tests failing now"
          : heldUp(asset) && heatOf(asset) < HEAT_HALF
            ? "Held up by a failing piece"
            : `Churn ${m.churn30d ?? 0} × complexity ${m.complexity ?? 0}`;
      options.push({
        axis: "risk",
        impact: (100 * risk) / n,
        title: asset.live === "failing" ? `Fix failing tests in ${label}` : `Stabilise ${label}`,
        reason,
      });
    }
    const penalty = penalties.get(asset.record.id) ?? 0;
    if (penalty > 0) {
      const flagged = (LABEL_WEIGHT[asset.healthLabel ?? ""] ?? 0) >= penalty;
      options.push({
        axis: "structure",
        impact: (100 * penalty) / n,
        title: flagged && asset.healthLabel === "god_node" ? `Split ${label}` : `Untangle ${label}`,
        reason: flagged
          ? `Graph Health: ${(asset.healthLabel ?? "").replaceAll("_", " ")}`
          : `Fan in ${m.fanIn ?? 0} · fan out ${m.fanOut ?? 0}`,
      });
    }
    const best = options.sort((a, b) => b.impact - a.impact)[0];
    if (!best || best.impact <= 0) return [];
    const entity = asset.structure.entity;
    const island = islands.islandOf.get(entity) ?? workspaceFor(islands, entity);
    const islandTitle = island ? (islands.graph.nodes.find((node) => node.id === island)?.title ?? island) : null;
    return [{ assetId: asset.record.id, entity, island, islandTitle, ...best, impact: Math.round(best.impact * 10) / 10 }];
  });
  // One action per place on the map: assets drawn as the same entity share one, the weightiest.
  const places = new Set<string>();
  const actions = candidates
    .sort((a, b) => b.impact - a.impact || (a.assetId < b.assetId ? -1 : a.assetId > b.assetId ? 1 : 0))
    .filter((action) => !places.has(action.entity) && places.add(action.entity))
    .slice(0, MAX_ACTIONS);

  const overallGrade = overall === null ? null : gradeOf(overall);
  return { axes, overall, overallGrade, overallTone: overallGrade ? TONE[overallGrade] : null, actions, assetCount: n };
}

/** How to bring an action's place into view: frame what is drawn, or open the island that holds it. */
export type FocusTarget = { kind: "zoom"; id: string } | { kind: "open"; id: string };

/**
 * Where the camera goes for an entity: the entity itself when it is drawn, the
 * nearest container drawn around it (its island, from far out) when it is not,
 * and otherwise the island to open so it comes on screen.
 */
export function focusTarget(islands: CodeIslands, onScreen: ReadonlySet<string>, entity: string): FocusTarget | null {
  const drawn = standIn(islands, onScreen, entity);
  if (drawn) return { kind: "zoom", id: drawn };
  const island = islands.islandOf.get(entity) ?? workspaceFor(islands, entity);
  return island ? { kind: "open", id: island } : null;
}
