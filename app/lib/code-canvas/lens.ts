// What each Code asset browser lists, in what order and under which group.
// Pure functions over the live model, so the lens component only draws.

import {
  CODE_FEATURE_TREND_KIND,
  type AssetBrowserView,
  type CanvasObjectDescriptor,
} from "./extension";
import type { CodeAssetState, CodeCanvasModel, TrendingChange } from "./model";

export type { CodeCanvasModel } from "./model";

export type LensItem = {
  object: CanvasObjectDescriptor;
  badges: string[];
  measure?: string;
};

export type LensGroup = {
  /** Empty when the browser does not group. */
  title: string;
  items: LensItem[];
};

function assetBadges(asset: CodeAssetState): string[] {
  const badges = new Set<string>();
  for (const change of asset.trending) for (const badge of change.badges) badges.add(badge);
  if (asset.hotspotRank !== undefined && asset.hotspotRank <= 3) badges.add(`Hotspot #${asset.hotspotRank}`);
  if (asset.capabilities.some((view) => view.subjectDomain === "business")) badges.add("Shared with Business");
  return [...badges];
}

function sortValue(asset: CodeAssetState, sortBy: string | undefined): number {
  const m = asset.record.metrics;
  if (sortBy === "complexity") return m.complexity ?? 0;
  if (sortBy === "churn") return (m.churn30d ?? 0) * (m.complexity ?? 1);
  return m.debtScore ?? 0;
}

function measureOf(asset: CodeAssetState, view: AssetBrowserView): string | undefined {
  const m = asset.record.metrics;
  if (view.sortBy === "complexity" && m.complexity !== undefined) return `complexity ${m.complexity}`;
  if (view.sortBy === "churn" && m.churn30d !== undefined) return `${m.churn30d} changes / 30d`;
  if (view.chart === "trend" && asset.debtScore !== undefined) return `debt ${asset.debtScore}`;
  return undefined;
}

function groupKey(asset: CodeAssetState, groupBy: string | undefined): string {
  if (groupBy === "path") {
    const path = asset.record.path ?? asset.structure.module ?? "";
    const slash = path.lastIndexOf("/");
    return slash > 0 ? path.slice(0, slash) : asset.structure.system ?? "Top level";
  }
  if (groupBy === "maturity") {
    const word = asset.record.maturity;
    return word ? word[0]?.toUpperCase() + word.slice(1) : "Unrated";
  }
  return "";
}

function changeItem(change: TrendingChange): LensItem {
  return {
    object: change.object,
    badges: change.badges,
    measure: `+${change.linesAdded} −${change.linesRemoved}`,
  };
}

function assetGroups(model: CodeCanvasModel, view: AssetBrowserView): LensGroup[] {
  const assets = model.assets
    .filter((asset) => view.objectKinds.includes(asset.record.kind))
    .sort(
      (a, b) =>
        sortValue(b, view.sortBy) - sortValue(a, view.sortBy) ||
        (a.record.title < b.record.title ? -1 : 1),
    );
  const groups = new Map<string, LensItem[]>();
  for (const asset of assets) {
    const key = groupKey(asset, view.groupBy);
    const item: LensItem = { object: asset.object, badges: assetBadges(asset) };
    const measure = measureOf(asset, view);
    if (measure) item.measure = measure;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([title, items]) => ({ title, items }));
}

export function lensGroups(model: CodeCanvasModel, view: AssetBrowserView): LensGroup[] {
  if (view.objectKinds.includes(CODE_FEATURE_TREND_KIND)) {
    const items = model.trending.map(changeItem);
    return items.length > 0 ? [{ title: "", items }] : [];
  }
  return assetGroups(model, view);
}

export function lensCount(model: CodeCanvasModel, view: AssetBrowserView): number {
  return lensGroups(model, view).reduce((total, group) => total + group.items.length, 0);
}
