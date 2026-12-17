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
  coverage: { measured: number; total: number };
};

export type ScorecardAction = {
  /** The code asset the action is about. */
  assetId: string;
  title: string;
  /** Why, in a few words: "Tests failing now", "Debt 38, rising". */
  reason: string;
  axis: ScorecardAxisId;
  /** Estimated impact on the repository, used to order local actions. */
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

function axis(id: ScorecardAxisId, score: number | null, words: string, measured: number, total: number): ScorecardAxis {
  const details = { id, label: AXIS_LABEL[id], words, coverage: { measured, total } };
  if (score === null) return { ...details, score: null, grade: null, tone: null, status: "Not measured" };
  const rounded = Math.round(Math.min(100, Math.max(0, score)));
  const grade = gradeOf(rounded);
  return { ...details, score: rounded, grade, tone: TONE[grade], status: STATUS[TONE[grade]] };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const debtScore = (mean: number) => (100 * DEBT_HALF) / (DEBT_HALF + mean);
function heatOf(asset: CodeAssetState): number | null {
  const { churn30d, complexity } = asset.record.metrics;
  return churn30d == null || complexity == null ? null : churn30d * complexity;
}

function couplingOf(asset: CodeAssetState): number | null {
  const { fanIn, fanOut } = asset.record.metrics;
  return fanIn == null || fanOut == null ? null : fanIn + fanOut;
}

function rising(asset: CodeAssetState): boolean {
  const points = asset.record.debtTrend?.points ?? [];
  return points.length >= 2 && (points.at(-1)?.value ?? 0) > (points[0]?.value ?? 0);
}

function hasFailed(asset: CodeAssetState): boolean {
  return asset.live === "failing" || asset.verification.state === "failing";
}

/** One asset's bug risk, or null when it has no measured heat or status. */
export function bugRiskOf(asset: CodeAssetState, heldUp: boolean): number | null {
  if (hasFailed(asset)) return 1;
  const heat = heatOf(asset);
  const fromHeat = heat === null ? null : heat / (heat + HEAT_HALF);
  if (heldUp) return Math.max(0.5, fromHeat ?? 0);
  return fromHeat ?? (asset.verification.state === "verified" ? 0 : null);
}

/** The larger measured structural penalty, or null when both sources are missing. */
export function structuralPenaltyOf(asset: CodeAssetState): number | null {
  const label = asset.healthLabel === "healthy" ? 0 : LABEL_WEIGHT[asset.healthLabel ?? ""];
  const coupling = couplingOf(asset);
  if (coupling === null) return label ?? null;
  return Math.max(label ?? 0, coupling / (coupling + COUPLING_HALF));
}

function measurePenalties(assets: readonly CodeAssetState[], read: (asset: CodeAssetState) => number | null) {
  const values = new Map<string, number>();
  let total = 0;
  for (const asset of assets) {
    const value = read(asset);
    if (value === null) continue;
    values.set(asset.record.id, value);
    total += value;
  }
  const count = values.size;
  return { values, count, score: count > 0 ? 100 * (1 - total / count) : null };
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
  const measuredDebt = assets.filter((asset) => asset.record.metrics.debtScore != null);
  const debtTotal = measuredDebt.reduce((sum, asset) => sum + (asset.record.metrics.debtScore ?? 0), 0);
  const debtMean = measuredDebt.length > 0 ? debtTotal / measuredDebt.length : 0;
  const risingCount = measuredDebt.filter(rising).length;
  const debtAxis = axis(
    "debt",
    measuredDebt.length > 0 ? debtScore(debtMean) : null,
    measuredDebt.length > 0
      ? `${plural(measuredDebt.length, "asset")}, ${debtTotal} points${risingCount > 0 ? `, ${risingCount} rising` : ""}`
      : "No debt measured",
    measuredDebt.length,
    n,
  );

  const risks = measurePenalties(assets, (asset) => bugRiskOf(asset, heldUp(asset)));
  const failing = assets.filter(hasFailed).length;
  const hotspots = assets.filter((asset) => (heatOf(asset) ?? 0) >= HEAT_HALF).length;
  const held = assets.filter((asset) => !hasFailed(asset) && heldUp(asset)).length;
  const riskWords = [
    failing > 0 ? `${failing} failing` : "",
    hotspots > 0 ? plural(hotspots, "hotspot") : "",
    held > 0 ? `${held} held up` : "",
  ].filter(Boolean);
  const riskAxis = axis(
    "risk",
    risks.score,
    risks.count > 0 ? riskWords.join(" · ") || "Nothing failing or hot" : "No risk measured",
    risks.count,
    n,
  );

  const penalties = measurePenalties(assets, structuralPenaltyOf);
  const labelled = assets.filter((asset) => (LABEL_WEIGHT[asset.healthLabel ?? ""] ?? 0) > 0).length;
  const coupled = assets.filter((asset) => (couplingOf(asset) ?? 0) >= COUPLING_HALF).length;
  const structureWords = [labelled > 0 ? `${labelled} flagged by Graph Health` : "", coupled > 0 ? `${coupled} tightly coupled` : ""].filter(Boolean);
  const structureAxis = axis(
    "structure",
    penalties.score,
    penalties.count > 0 ? structureWords.join(" · ") || "No structural flags" : "No structure measured",
    penalties.count,
    n,
  );

  const axes = [debtAxis, riskAxis, structureAxis];
  const measured = axes.flatMap((item) => (item.score === null ? [] : [item.score]));
  const overall = measured.length > 0 ? Math.round(measured.reduce((sum, value) => sum + value, 0) / measured.length) : null;

  // Each asset's best action: the axis it would lift most if it were clean.
  const candidates: ScorecardAction[] = assets.flatMap((asset) => {
    const options: { axis: ScorecardAxisId; impact: number; title: string; reason: string }[] = [];
    const m = asset.record.metrics;
    const label = asset.record.title;
    if (m.debtScore != null && m.debtScore > 0) {
      const without = (debtTotal - m.debtScore) / measuredDebt.length;
      options.push({
        axis: "debt",
        impact: debtScore(without) - debtScore(debtMean),
        title: `Pay down debt in ${label}`,
        reason: `Debt ${m.debtScore}${rising(asset) ? ", rising" : ""}`,
      });
    }
    const risk = risks.values.get(asset.record.id) ?? 0;
    if (risk > 0) {
      const reason =
        asset.live === "failing"
          ? "Tests failing now"
          : hasFailed(asset)
            ? "Observed verification failure"
            : heldUp(asset) && (heatOf(asset) ?? 0) < HEAT_HALF
              ? "Held up by a failing piece"
              : `Churn ${m.churn30d} × complexity ${m.complexity}`;
      options.push({
        axis: "risk",
        impact: (100 * risk) / n,
        title: asset.live === "failing" ? `Fix failing tests in ${label}` : `Stabilise ${label}`,
        reason,
      });
    }
    const penalty = penalties.values.get(asset.record.id) ?? 0;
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
