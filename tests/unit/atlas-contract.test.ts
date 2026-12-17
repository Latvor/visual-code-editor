// Contract test: the live Code domain mounts into Latvor Atlas through the
// host's own `DomainCanvasExtension` registry and canvas guide (pinned by file digest).
//
// app/lib/domain-canvas/host holds the host's contract files byte for byte;
// the first test proves it. Set LATVOR_HOST_REPO to a checkout of the host and
// LATVOR_HOST_COMMIT to the pinned revision to compare them with that revision as well.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ATLAS_SCALE_LEVEL,
  EDITOR_TIER_LEVEL,
  MAX_BADGE_CHARS,
  MAX_MARK_BADGES,
  MAX_ROW_ASKS,
  codeMark,
  createLiveCodeDomainExtension,
  fieldGraphFromDiagram,
  mountLiveCodeDomain,
  type ZoomLevel,
} from "../../app/lib/code-canvas/atlas";
import { MAX_CARD_ACTIONS, MAX_CARD_FIELDS, askOnObject, intentAction } from "../../app/lib/code-canvas/extension";
import { buildCodeCanvas, readCodeCanvas, type LiveDiagramState } from "../../app/lib/code-canvas/model";
import { createDomainCanvasRegistry, resolveDomainCanvas } from "../../app/lib/domain-canvas/host/features/domains/registry";
import type { DomainCanvasContext, DomainCanvasExtension } from "../../app/lib/domain-canvas/host/features/domains/types";
import { fieldGraphFrom, type FieldNode } from "../../app/lib/domain-canvas/host/features/field/fieldGraph";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const hostDir = join(root, "app/lib/domain-canvas/host");
const provenance = JSON.parse(readFileSync(join(hostDir, "PROVENANCE.json"), "utf-8"));
const section = readCodeCanvas(JSON.parse(readFileSync(join(root, "e2e/fixtures/code-canvas.json"), "utf-8")));
assert.ok(section);

function live(overrides: Partial<LiveDiagramState> = {}): LiveDiagramState {
  return {
    details: {},
    blocksFor: () => [],
    testStatusFor: (entity) => (entity === "file-replay-worker.ts" ? "failed" : undefined),
    diffStatusFor: () => undefined,
    healthLabelFor: () => undefined,
    ...overrides,
  };
}

const model = (overrides: Partial<LiveDiagramState> = {}) => buildCodeCanvas(section!, live(overrides));

function node(id: string, kind: FieldNode["kind"], title: string, extra: Partial<FieldNode> = {}): FieldNode {
  return { id, kind, title, state: "moving", rung: null, owner: null, agent: null, goal: "g-replay", wave: null, since: null, evidence: null, ...extra };
}

/** An Atlas workspace whose work cites the code it touches, as a room snapshot carries it. */
function atlasContext(recent: readonly string[] = []): DomainCanvasContext {
  const snapshot = {
    task: { title: "Replay", state: "running", recipient: "runtime" },
    observedAt: "2026-12-01T18:00:00Z",
    cards: [],
    composition: { relations: [] },
    graph: {
      nodes: [
        node("g-replay", "goal", "Replay reliability", { goal: null }),
        node("t-router", "task", "Harden the router", { evidence: "replay-service:src/runtime/router.ts" }),
        node("t-normalizer", "task", "Split the normalizer", { evidence: "src/runtime/event_reconciliation_and_replay_normalizer.ts" }),
        node("t-recovery", "task", "Ship replay recovery", { evidence: "replay-service:src/runtime/replay-worker.ts" }),
        node("d-adapters", "decision", "Adapter registry stays pluggable", { evidence: "src/connectors/adapter-registry.ts" }),
        node("chg-router-hashing", "artifact", "Router consistent hashing", { rung: "accepted" }),
        node("t-unrelated", "task", "Write the release note"),
        node("wave:1", "wave", "Wave 1", { goal: null }),
      ],
      edges: [{ from: "t-router", to: "g-replay", kind: "part_of" as const, label: "part of" }],
      waves: [],
      unknowns: [],
    },
  };
  return { snapshot, graph: fieldGraphFrom(snapshot), recent };
}

function hostRegistryWith(extension: DomainCanvasExtension | null = null) {
  return createDomainCanvasRegistry(extension ? [extension] : []);
}

test("the vendored host contract matches its pinned file digests byte for byte", () => {
  for (const [file, digest] of Object.entries(provenance.files as Record<string, string>)) {
    const bytes = readFileSync(join(hostDir, file), "utf-8").replaceAll("\r\n", "\n");
    assert.equal(createHash("sha256").update(bytes, "utf8").digest("hex"), digest, file);
  }
  const repo = process.env.LATVOR_HOST_REPO;
  const commit = process.env.LATVOR_HOST_COMMIT;
  if (!repo || !commit) return;
  // The host source directory is pinned by its tree object at that commit, so no directory name is spelled here.
  const trees = execFileSync("git", ["-C", repo, "ls-tree", "-r", "-d", "--format=%(objectname)", commit], {
    encoding: "utf-8",
    windowsHide: true,
  }).split(/\r?\n/);
  assert.ok(trees.includes(provenance.tree), "the pinned tree is a directory of the pinned commit");
  for (const file of Object.keys(provenance.files)) {
    const upstream = execFileSync("git", ["-C", repo, "show", `${provenance.tree}:${file}`], {
      encoding: "utf-8",
      // CREATE_NO_WINDOW (0x08000000) on Win32: no console flashes up for the git read.
      windowsHide: true,
    });
    assert.equal(readFileSync(join(hostDir, file), "utf-8").replaceAll("\r\n", "\n"), upstream, file);
  }
});

test("the host registry accepts the live Code domain and resolves it with nothing failed", () => {
  const registry = hostRegistryWith();
  const mount = mountLiveCodeDomain(registry, model());
  assert.deepEqual(registry.list().map((item) => [item.id, item.label, item.contract]), [["code", "Code", 1]]);
  const resolved = resolveDomainCanvas(registry.list(), atlasContext());
  assert.deepEqual(resolved.failed, []);
  assert.deepEqual([...resolved.objects.keys()].sort(), ["chg-router-hashing", "d-adapters", "g-replay", "t-normalizer", "t-recovery", "t-router"]);
  assert.deepEqual(resolved.drawers.map((drawer) => drawer.domain), ["code"]);
  assert.deepEqual(
    resolved.drawers[0]!.views.map((view) => view.id),
    ["structure", "algorithms", "capabilities", "debt", "hotspots", "trending"],
  );
  mount.dispose();
  assert.deepEqual(registry.list(), []);
});

test("marks read the measured code: kind, failing tests, hotspot rank and shared capabilities", () => {
  const resolved = resolveDomainCanvas([createLiveCodeDomainExtension(model())], atlasContext());
  const at = (id: string) => resolved.objects.get(id)?.[0];
  assert.equal(at("t-normalizer")?.kind, "hotspot");
  assert.deepEqual(at("t-normalizer")?.badges.map((badge) => badge.id), ["hotspot", "new-feature", "large-change"]);
  assert.deepEqual(at("t-recovery")?.badges.map((badge) => [badge.id, badge.tone]), [
    ["failing", "attention"],
    ["new-feature", "neutral"],
    ["large-change", "neutral"],
  ]);
  assert.equal(at("chg-router-hashing")?.kind, "change");
  assert.equal(resolved.objects.has("t-unrelated"), false);
  assert.equal(resolved.objects.has("wave:1"), false);
  const card = resolved.hoverCards("t-recovery")[0];
  assert.ok(card);
  assert.equal(card.heading, "Code · Capability");
  assert.deepEqual(card.facts[0], { label: "Now", value: "Failing" });
});

test("the capability view lists one row per capability and subject, shared with Business where it is", () => {
  const views = createLiveCodeDomainExtension(model()).assetViews(atlasContext());
  const capabilities = views.find((view) => view.id === "capabilities")!;
  const recovery = capabilities.rows.find((row) => row.title === "Recover replays after worker loss");
  assert.ok(recovery);
  assert.equal(recovery.detail, "Partial · Emerging · 25% to 75% proven · Shared with Business");
  assert.equal(recovery.nodeId, "t-recovery");
  assert.equal(new Set(capabilities.rows.map((row) => row.id)).size, capabilities.rows.length);
});

test("debt, hotspots and trending changes read in order with an aggregate the host can draw", () => {
  const views = createLiveCodeDomainExtension(model()).assetViews(atlasContext());
  const view = (id: string) => views.find((item) => item.id === id)!;
  assert.deepEqual(view("hotspots").rows.map((row) => row.detail.split(" · ")[0]), ["#1", "#2", "#3", "#4"].slice(0, view("hotspots").rows.length));
  const debt = view("debt");
  assert.ok(debt.aggregate && debt.aggregate.points.length > 0);
  const scores = debt.rows.map((row) => row.metric ?? 0);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
  assert.deepEqual(view("trending").rows.map((row) => row.title), ["Replay recovery worker", "Router consistent hashing", "Adapter registry cleanup"]);
  assert.match(view("trending").rows[0]!.detail, /^New feature · Large change · \+\d+ −\d+ · \d+ files$/);
});

test("zero spatial clutter: one mark per node, few short badges, a glance-sized card and few asks", () => {
  const context = atlasContext(["t-router"]);
  const resolved = resolveDomainCanvas([createLiveCodeDomainExtension(model())], context);
  for (const [nodeId, objects] of resolved.objects) {
    assert.equal(objects.filter((object) => object.domain === "code").length, 1, nodeId);
    const badges = objects[0]!.badges;
    assert.ok(badges.length <= MAX_MARK_BADGES, nodeId);
    assert.equal(new Set(badges.map((badge) => badge.id)).size, badges.length, nodeId);
    for (const badge of badges) assert.ok(badge.label.length <= MAX_BADGE_CHARS, badge.label);
    for (const card of resolved.hoverCards(nodeId)) {
      assert.ok(card.facts.length <= MAX_CARD_FIELDS, nodeId);
      assert.equal(new Set(card.facts.map((fact) => fact.label)).size, card.facts.length, nodeId);
      assert.ok(card.asks.length >= 1 && card.asks.length <= MAX_CARD_ACTIONS, nodeId);
      for (const ask of card.asks) assert.equal(ask.target, nodeId);
    }
  }
  for (const view of resolved.drawers[0]!.views) {
    assert.equal(new Set(view.rows.map((row) => row.id)).size, view.rows.length, view.id);
    for (const row of view.rows) assert.ok(row.asks.length <= MAX_ROW_ASKS, row.id);
  }
});

test("semantic zoom L0 to L3: each level keeps the last, the tone holds, and no level loses a badge", () => {
  assert.deepEqual(Object.values(ATLAS_SCALE_LEVEL), [0, 1, 2, 3]);
  assert.deepEqual(Object.values(EDITOR_TIER_LEVEL), [0, 1, 2, 3]);
  const resolved = resolveDomainCanvas([createLiveCodeDomainExtension(model())], atlasContext());
  for (const [nodeId, [object]] of resolved.objects) {
    const labels = object!.badges.map((badge) => badge.label);
    const marks = ([0, 1, 2, 3] as ZoomLevel[]).map((level) => codeMark(object!, level));
    assert.equal(marks[0]!.glyph, null, nodeId);
    assert.deepEqual([marks[0]!.words, marks[0]!.more, marks[1]!.words, marks[1]!.more], [[], 0, [], 0], nodeId);
    assert.deepEqual(marks[2]!.words, labels.slice(0, 1), nodeId);
    assert.deepEqual(marks[3]!.words, labels.slice(0, 1), nodeId);
    assert.equal(marks[3]!.more, Math.max(0, labels.length - 1), nodeId);
    for (let level = 1; level <= 3; level += 1) {
      const before = marks[level - 1]!;
      const now = marks[level]!;
      assert.equal(now.tone, before.tone, nodeId);
      assert.ok(now.glyph !== null, nodeId);
      assert.deepEqual(now.words.slice(0, before.words.length), before.words, nodeId);
      assert.ok(now.words.length + now.more >= before.words.length + before.more, nodeId);
    }
    // The name every level reads out carries every badge, so zoom never hides one.
    for (const mark of marks) {
      assert.equal(mark.label, marks[0]!.label, nodeId);
      for (const label of labels) assert.ok(mark.label.includes(label), `${nodeId}: ${label}`);
    }
  }
});

test("an area rolls up the code inside it, so its far mark keeps the most urgent badge", () => {
  const resolved = resolveDomainCanvas([createLiveCodeDomainExtension(model())], atlasContext());
  const area = resolved.objects.get("g-replay")?.[0];
  assert.ok(area);
  assert.equal(area.kind, "area");
  assert.equal(area.badges[0]?.id, "failing");
  assert.ok(area.badges.length <= MAX_MARK_BADGES);
  const card = resolved.hoverCards("g-replay")[0]!;
  assert.equal(card.heading, "Code · Area");
  assert.deepEqual(card.facts.slice(0, 3), [
    { label: "Assets", value: "5" },
    { label: "Failing", value: "1 failing now" },
    { label: "Hottest", value: "#1 Replay normalizer" },
  ]);
  assert.ok(card.facts.length <= MAX_CARD_FIELDS);
  assert.deepEqual(card.asks.map((ask) => ask.prompt), [
    "What should I know about Replay reliability?",
    "Plan how to pay down the debt in Replay reliability, smallest safe step first.",
  ]);
  // Nested areas roll up all the way: a file's module group and its system both carry it.
  const graph = fieldGraphFromDiagram([
    { id: "file-replay-worker.ts", kind: "file", parent: "mod-runtime" },
    { id: "mod-runtime", kind: "module-group", parent: "system-a3" },
    { id: "system-a3", kind: "system", parent: "cluster-alpha" },
    { id: "cluster-alpha", kind: "cluster" },
  ]);
  const nested = resolveDomainCanvas([createLiveCodeDomainExtension(model())], { snapshot: {}, graph, recent: [] });
  assert.deepEqual(
    ["file-replay-worker.ts", "mod-runtime", "system-a3", "cluster-alpha"].map((id) => [nested.objects.get(id)?.[0]?.kind, nested.objects.get(id)?.[0]?.badges[0]?.id]),
    [["capability", "failing"], ["area", "failing"], ["area", "failing"], ["area", "failing"]],
  );
});

test("Atlas cards and asks say what the editor's own lens says about the same asset", () => {
  const measured = model();
  const resolved = resolveDomainCanvas([createLiveCodeDomainExtension(measured)], atlasContext());
  const asset = measured.byId.get("asset-replay-normalizer")!;
  const card = resolved.hoverCards("t-normalizer")[0]!;
  assert.deepEqual(card.facts, asset.object.hover.fields.map(({ label, value }) => ({ label, value })));
  assert.deepEqual(
    card.asks.map((ask) => ask.prompt),
    asset.object.hover.actions.map((id) => askOnObject(intentAction(id)!, asset.object)),
  );
});

test("a refresh swaps the registration so the host rereads, and the preview is replaced, never doubled", () => {
  const registry = hostRegistryWith();
  let notified = 0;
  registry.subscribe(() => (notified += 1));
  const mount = mountLiveCodeDomain(registry, model());
  const first = registry.list();
  mount.update(model({ testStatusFor: () => undefined }));
  assert.notEqual(registry.list(), first);
  assert.equal(registry.list().length, 1);
  assert.equal(notified, 3);
  const resolved = resolveDomainCanvas(registry.list(), atlasContext());
  assert.equal(resolved.objects.get("t-recovery")?.[0]?.badges.some((badge) => badge.id === "failing"), false);

  const preview: DomainCanvasExtension = { id: "code", label: "Code", contract: 1, describe: () => [], hoverCard: () => null, assetViews: () => [] };
  assert.throws(() => mountLiveCodeDomain(hostRegistryWith(preview), model()), /already hosts a "code" domain/);
});

test("a failing neighbour domain is isolated and the Code domain still draws", () => {
  const broken: DomainCanvasExtension = {
    id: "research",
    label: "Research",
    contract: 1,
    describe: () => {
      throw new Error("bad domain");
    },
    hoverCard: () => null,
    assetViews: () => [],
  };
  const resolved = resolveDomainCanvas([createLiveCodeDomainExtension(model()), broken], atlasContext());
  assert.deepEqual(resolved.failed, ["research"]);
  assert.equal(resolved.objects.size, 6);
});

test("the editor's diagram reads as a field graph the same extension marks", () => {
  const graph = fieldGraphFromDiagram([
    { id: "file-router.ts", label: "router.ts", kind: "file", evidence: "src/runtime/router.ts" },
    { id: "system-a3", label: "Replay runtime", kind: "system" },
  ]);
  assert.deepEqual(graph.nodes.map((item) => [item.id, item.kind]), [["file-router.ts", "artifact"], ["system-a3", "goal"]]);
  const resolved = resolveDomainCanvas([createLiveCodeDomainExtension(model())], { snapshot: {}, graph, recent: [] });
  assert.deepEqual([...resolved.objects.keys()], ["file-router.ts"]);
});
