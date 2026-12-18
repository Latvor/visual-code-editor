import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { DiagramData } from "../../app/lib/diagram-elements";
import { breadcrumbsFor, canvasCoverOf, readSessionFlag, writeSessionFlag } from "../../app/lib/app-shell-state";

const data = {
  organizational: { clusters: { alpha: { label: "Alpha cluster" } }, systems: { core: { label: "Core system" } } },
  ui: { screens: { home: { label: "Home screen" } } },
  behavioral: { lifecycles: { build: { label: "Build lifecycle" } }, stages: { test: { label: "Test stage" } } },
} as unknown as DiagramData;

const view = globalThis as unknown as { window?: unknown };
afterEach(() => {
  delete view.window;
});

function withStorage(initial: Record<string, string> = {}) {
  const stored = new Map(Object.entries(initial));
  view.window = {
    sessionStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) },
  };
  return stored;
}

test("breadcrumbs name the organizational cluster and system a path holds", () => {
  assert.deepEqual(breadcrumbsFor("/organizational/clusters/alpha/systems/core", data), [
    { label: "Organizational", href: "/organizational" },
    { label: "Alpha cluster", href: "/organizational/clusters/alpha" },
    { label: "Core system" },
  ]);
});

test("breadcrumbs fall back to the decoded id when the diagram does not know it, or is not loaded", () => {
  assert.deepEqual(breadcrumbsFor("/organizational/clusters/a%20b", undefined), [
    { label: "Organizational", href: "/organizational" },
    { label: "a b", href: "/organizational/clusters/a%20b" },
  ]);
  assert.deepEqual(breadcrumbsFor("/ui/screens/unknown", data), [{ label: "UI Exploration", href: "/ui" }, { label: "unknown" }]);
});

test("breadcrumbs for the UI and behavioral views", () => {
  assert.deepEqual(breadcrumbsFor("/ui/screens/home", data), [{ label: "UI Exploration", href: "/ui" }, { label: "Home screen" }]);
  assert.deepEqual(breadcrumbsFor("/behavioral/lifecycles/build/stages/test", data), [
    { label: "Behavioral", href: "/behavioral" },
    { label: "Build lifecycle", href: "/behavioral/lifecycles/build" },
    { label: "Test stage" },
  ]);
  assert.deepEqual(breadcrumbsFor("/", data), [{ label: "Behavioral", href: "/behavioral" }]);
});

test("session flags read what is stored and use the fallback when nothing is", () => {
  withStorage({ a: "true", b: "false" });
  assert.equal(readSessionFlag("a"), true);
  assert.equal(readSessionFlag("b"), false);
  assert.equal(readSessionFlag("missing"), false);
  assert.equal(readSessionFlag("missing", true), true);
  assert.equal(readSessionFlag("b", true), false);
  assert.equal(readSessionFlag("a", true), true);
});

test("session flags are written as text and read back, and are inert without a window", () => {
  const stored = withStorage();
  writeSessionFlag("k", true);
  assert.equal(stored.get("k"), "true");
  writeSessionFlag("k", false);
  assert.equal(stored.get("k"), "false");
  delete view.window;
  assert.equal(readSessionFlag("k", true), true);
  assert.equal(readSessionFlag("k"), false);
  writeSessionFlag("k", true);
});

test("the canvas cover is empty without a frame and measures the lens, bar and scorecard against it", () => {
  assert.deepEqual(canvasCoverOf(undefined, () => true, () => true), {});
  const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, width: right - left, height: bottom - top });
  const boxes: Record<string, ReturnType<typeof rect>> = {
    ".code-lens": rect(0, 0, 200, 600),
    ".code-inspector": rect(0, 0, 260, 600),
    ".latvor-intent": rect(300, 520, 700, 580),
    ".code-scorecard": rect(800, 0, 1000, 300),
  };
  const viewport = {
    getBoundingClientRect: () => rect(0, 0, 1000, 600),
    querySelector: (selector: string) => (boxes[selector] ? { getBoundingClientRect: () => boxes[selector] } : null),
  } as unknown as HTMLElement;
  assert.deepEqual(canvasCoverOf(viewport, () => true, () => true), { left: 260, bottom: 80, right: 200 });
  assert.deepEqual(canvasCoverOf(viewport, () => false, () => true), { right: 200 });
  assert.deepEqual(canvasCoverOf(viewport, () => false, () => false), {});
});
