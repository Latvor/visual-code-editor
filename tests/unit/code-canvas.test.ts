// Unit tests for the Code domain canvas extension. Run with `npm run test:unit`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CODE_CANVAS_EXTENSION,
  DOMAIN_CANVAS_EXTENSION_PROFILE,
  MAX_CARD_FIELDS,
  askOnObject,
  extensionProblems,
  intentAction,
} from "../../app/lib/code-canvas/extension";
import { lensCount, lensGroups } from "../../app/lib/code-canvas/lens";
import {
  aggregateDebtTrend,
  buildCodeCanvas,
  changeBadges,
  rankHotspots,
  trendingChanges,
  type LiveDiagramState,
} from "../../app/lib/code-canvas/model";
import { codeAssetKey, readCapabilityView, readCodeCanvas } from "../../app/lib/code-canvas/section";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, "../../e2e/fixtures/code-canvas.json"), "utf-8"));

function live(overrides: Partial<LiveDiagramState> = {}): LiveDiagramState {
  return {
    details: {
      "file-router.ts": { label: "router.ts", kind: "module", systemId: "system-a3", moduleId: "mod-group-runtime" },
      "system-a3": { label: "Replay runtime" },
    },
    blocksFor: (entity) => (entity === "file-router.ts" ? [{ path: "src/runtime/router.ts", lines: "12-22", symbol: "routeReplay" }] : []),
    testStatusFor: (entity) => (entity === "file-replay-worker.ts" ? "failed" : undefined),
    diffStatusFor: () => undefined,
    healthLabelFor: (entity) => (entity === "file-router.ts" ? "protected" : undefined),
    ...overrides,
  };
}

function model(overrides: Partial<LiveDiagramState> = {}) {
  const section = readCodeCanvas(fixture);
  assert.ok(section);
  return buildCodeCanvas(section, live(overrides));
}

test("the code provider is a sound domain-canvas-extension/1", () => {
  assert.equal(CODE_CANVAS_EXTENSION.profile, DOMAIN_CANVAS_EXTENSION_PROFILE);
  assert.equal(CODE_CANVAS_EXTENSION.domain, "code");
  assert.deepEqual(extensionProblems(CODE_CANVAS_EXTENSION), []);
  const browsers = CODE_CANVAS_EXTENSION.assetBrowsers.map((view) => view.id);
  assert.ok(browsers.includes("code-trending") && browsers.includes("code-debt"));
});

test("a broken extension is refused before it is mounted", () => {
  const broken = {
    ...CODE_CANVAS_EXTENSION,
    objectKinds: [...CODE_CANVAS_EXTENSION.objectKinds, { kind: "business.goal", title: "Goal", glyph: "o", hoverFields: [] }],
    intentActions: [{ id: "x", title: "X", appliesTo: ["code.nothing"], prompt: "no object" }],
  };
  const problems = extensionProblems(broken);
  assert.ok(problems.includes("unscoped kind business.goal"));
  assert.ok(problems.some((p) => p.startsWith("action x does not name")));
  assert.ok(problems.some((p) => p.includes("unknown kind code.nothing")));
});

test("the section reader keeps sound entries and refuses other formats", () => {
  assert.equal(readCodeCanvas({ ...fixture, format: "code-asset-canvas/2" }), null);
  assert.equal(readCodeCanvas({ ...fixture, assets: [] }), null);
  const section = readCodeCanvas({ ...fixture, assets: [...fixture.assets, { id: "x", kind: "code.unknown", title: "X" }] });
  assert.equal(section?.assets.length, fixture.assets.length);
  assert.equal(section?.capabilities.length, 2);
});

test("capability views read the shared capability-view/1 payload for both subject domains", () => {
  const [business, code] = fixture.capabilities.map(readCapabilityView);
  assert.equal(business?.subjectDomain, "business");
  assert.equal(business?.subjectKey, "REQ-REPLAY-7");
  assert.deepEqual(business?.assetKeys, ["replay-service:src/runtime/replay-worker.ts"]);
  assert.equal(business?.activeDeltas, 1);
  assert.equal(code?.subjectKey, codeAssetKey("replay-service", "src/runtime/router.ts"));
  assert.equal(code?.activeDeltas, 0);
  assert.equal(readCapabilityView({ ...fixture.capabilities[0], format: "capability-view/2" }), null);
});

test("live diagram state overrides the measured word and joins structure, health and capabilities", () => {
  const m = model();
  const recovery = m.byId.get("asset-replay-recovery");
  assert.equal(recovery?.live, "failing");
  assert.equal(recovery?.liveReason, "Tests failing now");
  assert.equal(recovery?.object.state, "new");
  assert.deepEqual(recovery?.capabilities.map((c) => c.capability), ["replay-recovery"]);

  const router = m.byId.get("file-router.ts");
  assert.equal(router?.healthLabel, "protected");
  assert.equal(router?.structure.system, "Replay runtime");
  assert.deepEqual(router?.structure.blocks, [{ path: "src/runtime/router.ts", lines: "12-22", symbol: "routeReplay" }]);
  assert.deepEqual(router?.capabilities.map((c) => c.capability), ["request-routing"]);
  assert.equal(m.capabilityCount, 2);

  const added = model({ diffStatusFor: (entity) => (entity === "file-entry.ts" ? "added" : undefined) });
  assert.equal(added.byId.get("file-entry.ts")?.live, "changing");
});

test("hover cards stay a glance and lead with the state now", () => {
  for (const asset of model().assets) {
    const card = asset.object.hover;
    assert.ok(card.fields.length <= MAX_CARD_FIELDS, asset.record.id);
    assert.equal(card.fields[0]?.label, "Now");
    assert.equal(card.actions[0], "code-ask");
  }
  const normalizer = model().byId.get("asset-replay-normalizer")?.object.hover;
  assert.equal(normalizer?.fields.find((f) => f.label === "Churn, 30 days")?.tone, "attention");
  assert.ok(normalizer?.fields.some((f) => f.label === "Hotspot rank" && f.value === "#1"));
});

test("hotspots rank by churn times complexity", () => {
  const section = readCodeCanvas(fixture)!;
  const ranks = rankHotspots(section.assets);
  assert.equal(ranks.get("asset-replay-normalizer"), 1);
  assert.equal(ranks.get("asset-adapter-registry"), 2);
  assert.equal(ranks.has("asset-slack-adapter"), false);
});

test("trending changes put the largest first and badge features and large changes", () => {
  const section = readCodeCanvas(fixture)!;
  assert.deepEqual(trendingChanges(section.changes).map((c) => c.id), ["chg-replay-recovery", "chg-router-hashing", "chg-adapter-cleanup"]);
  const [feature, hashing, cleanup] = trendingChanges(section.changes);
  assert.deepEqual(changeBadges(feature!), ["New feature", "Large change"]);
  assert.deepEqual(changeBadges(hashing!), ["Large change"]);
  assert.deepEqual(changeBadges(cleanup!), []);
  assert.equal(trendingChanges(section.changes, 1).length, 1);
});

test("the aggregate debt trend sums every series at each moment", () => {
  const trend = aggregateDebtTrend(readCodeCanvas(fixture)!.assets);
  assert.deepEqual(trend.points.map((p) => p.value), [52, 55, 55, 59]);
  assert.equal(trend.points[0]?.at, "2026-09-01");
});

test("an ask action prefills a question naming the object by title, never by id", () => {
  const m = model();
  const debt = m.byId.get("asset-adapter-registry")!.object;
  const paydown = intentAction("code-plan-paydown")!;
  assert.equal(askOnObject(paydown, debt), "Plan how to pay down the debt in Adapter registry, smallest safe step first.");
  const change = m.trending[0]!.object;
  assert.equal(askOnObject(intentAction("code-review-change")!, change), "Summarise what Replay recovery worker changed and what it puts at risk.");
  assert.ok(!askOnObject(intentAction("code-ask")!, debt).includes(debt.id));
});

test("each lens lists its kinds, groups and orders them", () => {
  const m = model();
  const view = (id: string) => CODE_CANVAS_EXTENSION.assetBrowsers.find((v) => v.id === id)!;
  const trending = lensGroups(m, view("code-trending"));
  assert.deepEqual(trending[0]?.items.map((i) => i.object.title), ["Replay recovery worker", "Router consistent hashing", "Adapter registry cleanup"]);
  const debt = lensGroups(m, view("code-debt"))[0]!.items;
  assert.deepEqual(debt.map((i) => i.object.title), ["Adapter registry", "Slack adapter"]);
  assert.equal(debt[0]?.measure, "debt 38");
  const structure = lensGroups(m, view("code-structure"));
  assert.deepEqual(structure.map((g) => g.title), ["src/runtime"]);
  const capability = lensGroups(m, view("code-capabilities"))[0]!;
  assert.equal(capability.title, "Emerging");
  assert.ok(capability.items[0]?.badges.includes("Shared with Business"));
  assert.ok(capability.items[0]?.badges.includes("New feature"));
  assert.equal(lensCount(m, view("code-hotspots")), 1);
});
