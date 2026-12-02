import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { setupMockApi } from "./helpers";

// End-to-end tests for the live Code domain mounted through the Latvor Atlas
// `DomainCanvasExtension` contract (managed-ai-coordination b2eb80c). The editor
// hosts the extension the way Atlas does (one registry, `resolveDomainCanvas`)
// and draws its marks on the diagram, so these tests read what a host draws:
// far out (L0, L1) only islands carry a mark and up close (L2, L3) every file
// does, no mark crowds anything else, each zoom tier shows the detail its
// level promises, areas keep their contents' most urgent badge, the card and
// its asks work by pointer and keyboard, and axe finds nothing on the canvas,
// the lens, the card or the intent bar.

const here = dirname(fileURLToPath(import.meta.url));
const diagram = JSON.parse(readFileSync(join(here, "fixtures/diagram-data.json"), "utf-8"));
const codeCanvas = JSON.parse(readFileSync(join(here, "fixtures/code-canvas.json"), "utf-8"));
const health = JSON.parse(readFileSync(join(here, "fixtures/graph-health.json"), "utf-8"));

const CLUSTER = "/organizational/clusters/cluster-alpha";
const SYSTEM = `${CLUSTER}/systems/system-a3`;
const FILE_MARK = '.graph-node[data-kind="file-node"] .graph-node-code-mark';
const TIER_LEVEL: Record<string, string> = { dot: "0", icon: "1", label: "2", full: "3" };
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

type Box = { x: number; y: number; width: number; height: number };
const LEVELS = ["L0", "L1", "L2", "L3"];
const RUNTIME = "mod-group-runtime";
const NORMALIZER = "file-replay-normalizer.ts";

async function gotoWithCode(page: Page, path = SYSTEM) {
  await setupMockApi(page);
  await page.route("**/api/diagram", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...diagram, health, codeCanvas }),
    });
  });
  await page.goto(path);
  await page.locator(".graph-node").first().waitFor({ state: "visible", timeout: 10000 });
}

async function codeOn(page: Page, marks: number) {
  const toggle = page.locator('[data-toolbar="code"]');
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".graph-node-code-mark")).toHaveCount(marks);
  // Entry animations settle before geometry is read.
  await page.waitForTimeout(1500);
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
}

/** Every Code mark with its node's box and the other things drawn on and around it. */
async function layout(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const shown = (el: Element) => getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
    const marks = [...document.querySelectorAll(".graph-node-code-mark")].map((mark) => {
      const node = mark.closest(".graph-node")!;
      // The mark floats with its card; the node's own badges sit on the layer below it.
      const inner = node.querySelector(":scope > .graph-node-inner")!;
      const own = [...inner.querySelectorAll(":scope > :not(.graph-node-float)")]
        .filter(shown)
        .map((el) => ({ cls: el.className.toString(), box: box(el) }));
      const label = [...node.querySelectorAll(".graph-card-label")].find((el) => el.closest(".graph-node") === node);
      const r = mark.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        node: `${node.getAttribute("data-kind")}:${mark.getAttribute("data-code-node")}`,
        hitBy: hit === mark || mark.contains(hit) ? null : `${hit?.tagName}.${hit?.getAttribute("class") ?? ""} in ${hit?.closest(".graph-node")?.getAttribute("data-kind") ?? "-"}`,
        compound: node.classList.contains("is-compound"),
        tier: node.getAttribute("data-zoom-tier"),
        level: mark.getAttribute("data-code-mark-level"),
        badges: Number(mark.getAttribute("data-code-badges") ?? "0"),
        mark: box(mark),
        nodeBox: box(node),
        floatBox: box(mark.parentElement!),
        label: label && shown(label) ? box(label) : null,
        own,
        onTop: hit === mark || mark.contains(hit),
        words: [...mark.querySelectorAll(".code-mark-word")].map((w) => w.textContent ?? ""),
        more: mark.querySelector(".code-mark-more")?.textContent?.trim() ?? null,
        glyph: mark.querySelector(".code-mark-glyph")?.textContent ?? null,
        ariaHidden: mark.getAttribute("aria-hidden"),
        tag: mark.tagName,
      };
    });
    const leaves = [...document.querySelectorAll(".graph-node:not(.is-compound)")].map(box);
    // What floats over the canvas: the lens, the inspector, the islands and the intent bar.
    const covers = [...document.querySelectorAll(".code-lens, .code-inspector, .code-islands, .latvor-intent")].filter(shown).map(box);
    const viewport = box(document.querySelector("#diagram-viewport")!);
    return { marks, leaves, covers, viewport };
  });
}

type Drawn = Awaited<ReturnType<typeof layout>>;
type Marks = Drawn["marks"];

const levelOf = (page: Page) => page.locator(".graph-surface-root").getAttribute("data-zoom-level");

/** Wheel the camera to a semantic level, keeping `anchor` (a node id, or a selector) under the pointer. */
async function wheelToLevel(page: Page, level: string, anchor = RUNTIME) {
  const target = /^[.#[]/.test(anchor) ? anchor : `.graph-node[data-node-id="${anchor}"]`;
  for (let step = 0; step < 48; step += 1) {
    const now = await levelOf(page);
    if (now === level) {
      await page.waitForTimeout(400);
      return;
    }
    const box = await page.locator(target).first().boundingBox();
    const area = (await page.locator("#diagram-viewport").boundingBox())!;
    const x = box ? Math.min(Math.max(box.x + box.width / 2, area.x + 420), area.x + area.width - 260) : area.x + area.width * 0.6;
    const y = box ? Math.min(Math.max(box.y + box.height / 2, area.y + 40), area.y + area.height - 200) : area.y + area.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, LEVELS.indexOf(now ?? "L0") > LEVELS.indexOf(level) ? 120 : -120);
    await page.waitForTimeout(140);
  }
  throw new Error(`zoom never reached ${level}`);
}

/** Wheel the canvas until the reference mark's node reaches a zoom tier. */
async function wheelUntil(page: Page, tier: string, reference = FILE_MARK) {
  const viewport = page.locator("#diagram-viewport");
  const area = await viewport.boundingBox();
  await page.mouse.move(area!.x + area!.width * 0.6, area!.y + area!.height / 2);
  const order = ["dot", "icon", "label", "full"];
  for (let step = 0; step < 48; step += 1) {
    const now = await page.locator(reference).first().evaluate((el) => el.closest(".graph-node")!.getAttribute("data-zoom-tier"));
    if (now === tier) {
      await page.waitForTimeout(250);
      return;
    }
    await page.mouse.wheel(0, order.indexOf(now ?? "full") > order.indexOf(tier) ? 160 : -160);
    await page.waitForTimeout(120);
  }
  throw new Error(`zoom never reached the ${tier} tier`);
}

/** Each mark shows exactly what its level promises, against what it says at L3. */
function expectFidelity(marks: Marks, closest: Marks, tier: string) {
  for (const item of marks) {
    const where = `${item.node} at ${tier}`;
    const at3 = closest.find((other) => other.node === item.node);
    expect(at3, where).toBeDefined();
    expect(item.level, where).toBe(TIER_LEVEL[item.tier!]);
    if (item.level === "0") {
      expect([item.tag, item.ariaHidden, item.glyph], where).toEqual(["SPAN", "true", null]);
      expect(item.mark.width, where).toBeLessThanOrEqual(8);
      continue;
    }
    expect(item.tag, where).toBe("BUTTON");
    expect(item.glyph, where).toBe(at3!.glyph);
    expect(item.badges, where).toBe(at3!.badges);
    const lead = at3!.words;
    expect(lead.length, where).toBe(Math.min(1, at3!.badges));
    if (item.level === "1") expect([item.words, item.more], where).toEqual([[], null]);
    if (item.level === "2") expect([item.words, item.more], where).toEqual([lead, null]);
    if (item.level === "3") {
      expect(item.words, where).toEqual(lead);
      expect(item.more, where).toBe(item.badges > 1 ? `+${item.badges - 1}` : null);
    }
  }
}

/** Nothing a mark is drawn beside is covered by it, and nothing covers it. */
function expectNoClutter({ marks, leaves, covers, viewport }: Drawn, tier: string) {
  for (const item of marks) {
    const where = `${item.node} at ${tier}`;
    // Inside the card it floats with.
    const card = item.floatBox;
    expect(item.mark.x, where).toBeGreaterThanOrEqual(card.x - 0.5);
    expect(item.mark.x + item.mark.width, where).toBeLessThanOrEqual(card.x + card.width + 0.5);
    expect(item.mark.y, where).toBeGreaterThanOrEqual(card.y - 0.5);
    expect(item.mark.y + item.mark.height, where).toBeLessThanOrEqual(card.y + card.height + 0.5);
    for (const other of item.own) expect(overlaps(item.mark, other.box), `${where} covers ${other.cls}`).toBe(false);
    if (item.label) expect(overlaps(item.mark, item.label), `${where} covers its label`).toBe(false);
    for (const leaf of leaves) {
      const ownNode = Math.abs(leaf.x - item.nodeBox.x) < 0.5 && Math.abs(leaf.y - item.nodeBox.y) < 0.5;
      if (!ownNode) expect(overlaps(item.mark, leaf), `${where} covers another node`).toBe(false);
    }
    for (const other of marks) {
      if (other !== item) expect(overlaps(item.mark, other.mark), `${where} touches another mark`).toBe(false);
    }
    // Inside the canvas and clear of what floats over it.
    const inView =
      item.mark.x > viewport.x &&
      item.mark.y > viewport.y &&
      item.mark.x + item.mark.width < viewport.x + viewport.width &&
      item.mark.y + item.mark.height < viewport.y + viewport.height &&
      !covers.some((cover) => overlaps(item.mark, cover));
    if (inView && item.level !== "0") expect(item.onTop, `${where} is covered by ${item.hitBy}`).toBe(true);
  }
}

async function axe(page: Page, include: string[]) {
  let builder = new AxeBuilder({ page }).withTags(WCAG);
  for (const selector of include) builder = builder.include(selector);
  const result = await builder.analyze();
  const summary = result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  expect(summary).toEqual([]);
}

test.describe("Code domain mounted through the Atlas host contract", () => {
  test("marks appear only with the Code switch on: islands far out, one per file up close, none on open areas", async ({ page }) => {
    await gotoWithCode(page);
    await expect(page.locator(".graph-node-code-mark")).toHaveCount(0);
    await codeOn(page, 2);
    const read = () =>
      page.locator(".graph-node-code-mark").evaluateAll((marks) =>
        marks.map((m) => `${m.getAttribute("data-code-kind")}${m.closest(".graph-node")!.classList.contains("is-compound") ? "/open" : ""}`).sort(),
      );
    // L0 and L1: one mark per island (each module group), none on the files inside.
    expect(await levelOf(page)).toBe("L0");
    expect(await read()).toEqual(["area/open", "area/open"]);
    await wheelToLevel(page, "L1");
    expect(await read()).toEqual(["area/open", "area/open"]);
    // L2 and L3: the fine marks, one per file, and none on the open areas around them.
    await wheelToLevel(page, "L2");
    await expect(page.locator(".graph-node-code-mark")).toHaveCount(6);
    expect(await read()).toEqual(["capability", "debt", "debt", "hotspot", "module", "module"]);
    await wheelToLevel(page, "L3");
    await expect(page.locator(".graph-node-code-mark")).toHaveCount(6);
    await page.locator('[data-toolbar="code"]').click();
    await expect(page.locator(".graph-node-code-mark")).toHaveCount(0);
  });

  test("zero spatial clutter at every level, with every other overlay on", async ({ page }) => {
    await gotoWithCode(page);
    for (const toggle of ["tests", "health"]) await page.locator(`[data-toolbar="${toggle}"]`).click();
    await codeOn(page, 2);
    for (const level of LEVELS) {
      await wheelToLevel(page, level);
      const drawn = await layout(page);
      expect(drawn.marks.length, level).toBe(level === "L0" || level === "L1" ? 2 : 6);
      expectNoClutter(drawn, level);
    }
  });

  test("semantic zoom L0 to L3 on files and on the areas that roll them up", async ({ page }) => {
    await gotoWithCode(page);
    await codeOn(page, 2);
    // Far out, each island keeps the most urgent badge of the files inside it.
    const islands = (await layout(page)).marks;
    const runtime = islands.find((m) => m.node.endsWith(RUNTIME))!;
    expect(runtime.words).toEqual(["Failing"]);
    expect(runtime.glyph).toBe("▦");
    await wheelToLevel(page, "L3");
    const files = (await layout(page)).marks;
    expect(files.length).toBe(6);
    expect(files.every((m) => !m.compound)).toBe(true);
    await wheelToLevel(page, "L2");
    expectFidelity((await layout(page)).marks, files, "L2");
    const replayWorker = files.find((m) => m.node.endsWith("replay-worker.ts"))!;
    expect(replayWorker.words).toEqual(["Failing"]);

    // One level out, the system is an area: at the farthest zoom it is a dot, and it keeps "Failing".
    await page.goto(CLUSTER);
    await page.locator(".graph-node").first().waitFor();
    await expect(page.locator(".graph-node-code-mark")).toHaveCount(1);
    const system = '.graph-node[data-kind="system"] .graph-node-code-mark';
    await wheelUntil(page, "full", system);
    const area = (await layout(page)).marks;
    expect(area[0]!.words).toEqual(["Failing"]);
    expect(area[0]!.glyph).toBe("▦");
    for (const tier of ["label", "icon", "dot"]) {
      await wheelUntil(page, tier, system);
      const drawn = await layout(page);
      expectFidelity(drawn.marks, area, tier);
      expectNoClutter(drawn, tier);
    }
  });

  test("the card a mark opens reads the same at every level, lists every badge, and its ask primes the intent bar", async ({ page }) => {
    await gotoWithCode(page);
    await codeOn(page, 2);
    const mark = page.locator('.graph-node-code-mark[data-code-kind="hotspot"]');
    const read = async () => {
      await mark.hover({ force: true });
      const card = page.locator("#code-mark-card");
      await expect(card).toBeVisible();
      // The node's hover lift moves the mark under a still pointer; the card stays open.
      await page.waitForTimeout(700);
      await expect(card).toBeVisible();
      expect(overlaps((await card.boundingBox())!, (await mark.boundingBox())!), "the card covers its mark").toBe(false);
      const text = {
        badges: await card.locator(".code-mark-card-badge").allInnerTexts(),
        facts: await card.locator(".code-mark-card-fact").allInnerTexts(),
      };
      await page.mouse.move(5, 5);
      await expect(card).toHaveCount(0);
      return text;
    };
    await wheelToLevel(page, "L2", NORMALIZER);
    const close = await read();
    expect(close.badges).toEqual(["Hotspot #1", "New feature", "Large change"]);
    expect(close.facts[0]).toContain("Changing");
    expect(close.facts.length).toBeLessThanOrEqual(6);
    await wheelToLevel(page, "L3", '.graph-node-code-mark[data-code-kind="hotspot"]');
    expect(await read()).toEqual(close);

    await mark.hover({ force: true });
    await page.locator('#code-mark-card [data-intent-action="code-plan-paydown"]').click();
    const intent = page.getByRole("textbox", { name: "Intent" });
    await expect(intent).toHaveValue("Plan how to pay down the debt in Replay normalizer, smallest safe step first.");
    await expect(intent).toBeFocused();
    await expect(page.locator('.latvor-intent-focus[data-focus-object="asset-replay-normalizer"]')).toBeVisible();
    const request = page.waitForRequest("**/api/prompt");
    await page.getByRole("button", { name: "Send" }).click();
    const body = (await request).postDataJSON();
    expect(body.context).toEqual({ domain: "code", object: "asset-replay-normalizer", kind: "code.hotspot", action: "code-plan-paydown" });
  });

  test("an area's card adds up its contents and asks about the area", async ({ page }) => {
    await gotoWithCode(page, CLUSTER);
    await codeOn(page, 1);
    const mark = page.locator('.graph-node[data-kind="system"] .graph-node-code-mark');
    await mark.hover({ force: true });
    const card = page.locator("#code-mark-card");
    await expect(card.locator("h3")).toHaveText("Code · Area");
    await expect(card.locator(".code-mark-card-fact").first()).toHaveText(/Assets\s*7/);
    await expect(card).toContainText("1 failing now");
    await card.locator('[data-intent-action="code-ask"]').click();
    await expect(page.getByRole("textbox", { name: "Intent" })).toHaveValue("What should I know about Telemetry & Replay?");
  });

  test("the keyboard reaches a mark, opens its card, and Escape closes it", async ({ page }) => {
    await gotoWithCode(page);
    await codeOn(page, 2);
    await wheelToLevel(page, "L2", "file-replay-worker.ts");
    const mark = page.locator('.graph-node-code-mark[data-code-kind="capability"]');
    await mark.focus();
    await expect(mark).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#code-mark-card")).toContainText("Failing");
    await page.keyboard.press("Escape");
    await expect(page.locator("#code-mark-card")).toHaveCount(0);
    await expect(mark).toHaveAttribute("aria-expanded", "false");
  });

  test("zero axe violations on the marked canvas at every level, the lens, an open card and the intent bar", async ({ page }) => {
    await gotoWithCode(page);
    await codeOn(page, 2);
    await axe(page, ["#diagram-viewport"]);
    await wheelToLevel(page, "L2", NORMALIZER);
    await axe(page, ["#diagram-viewport"]);
    await page.locator('.graph-node-code-mark[data-code-kind="hotspot"]').focus();
    await expect(page.locator("#code-mark-card")).toBeVisible();
    await axe(page, ["#code-mark-card", ".graph-node-code-mark", "#code-lens", ".latvor-intent"]);
    await page.keyboard.press("Escape");
    await wheelToLevel(page, "L3", NORMALIZER);
    await axe(page, ["#diagram-viewport"]);
    await page.goto(CLUSTER);
    await page.locator(".graph-node").first().waitFor();
    await wheelUntil(page, "dot", '.graph-node[data-kind="system"] .graph-node-code-mark');
    await axe(page, ["#diagram-viewport"]);
  });
});
