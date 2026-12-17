import type { DiagramData } from "./diagram-elements";

export function diagramTestControl(tests: DiagramData["tests"]) {
  if (!tests?.run) return null;
  const { run } = tests;
  if (run.source === "live") {
    if (!run.id || !run.revision || !run.status) return null;
    return { status: run.status, title: `Tests · live · ${run.id} · ${run.revision} · ${run.status}` };
  }
  return Object.keys(tests.byEntity ?? {}).length ? { status: run.status, title: "Tests" } : null;
}

export function diagramDiffControl(diffs: DiagramData["diffs"]) {
  const diff = diffs?.byId?.[diffs.defaultDiffId];
  if (!diff) return null;
  if (diff.source === "live") {
    if (!diff.baseRevision || !diff.headRevision) return null;
    return { diff, title: `${diff.title || "Diff"} · live · ${diff.baseRevision} → ${diff.headRevision}` };
  }
  return { diff, title: diff.title || "Diff" };
}
