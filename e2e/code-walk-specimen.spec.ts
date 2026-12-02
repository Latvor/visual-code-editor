import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { setupMockApi } from "./helpers";

// End-to-end tests for the editor's evidence layer over the dated walk
// specimen (code-walk-specimen.json, merged over the shared code section): the
// walk's unread desk route and its unexercised drag stay on screen at overview
// (L0, L1) and up close (L2, L3); a leaf nothing verified reads Unknown; a
// selected prediction opens its base, expected symbol, confirming or drifting
// commit and exact source range; and the neighbourhoods by evidence light
// their pieces on the map.

const here = dirname(fileURLToPath(import.meta.url));
const diagram = JSON.parse(readFileSync(join(here, "fixtures/diagram-data.json"), "utf-8"));
const codeCanvas = JSON.parse(readFileSync(join(here, "fixtures/code-canvas.json"), "utf-8"));
const specimen = JSON.parse(readFileSync(join(here, "fixtures/code-walk-specimen.json"), "utf-8"));

const SYSTEM = "/organizational/clusters/cluster-alpha/systems/system-a3";
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const LEVELS = ["L0", "L1", "L2", "L3"];

async function gotoWithSpecimen(page: Page, path = SYSTEM) {
  await setupMockApi(page);
  await page.route("**/api/diagram", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...diagram, codeCanvas: { ...codeCanvas, ...specimen } }),
    });
  });
  await page.goto(path);
  await page.locator(".graph-node").first().waitFor({ state: "visible", timeout: 10000 });
  const toggle = page.locator('[data-toolbar="code"]');
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.waitForTimeout(1500);
}

const surface = (page: Page) => page.locator(".graph-surface-root");
const levelOf = (page: Page) => surface(page).getAttribute("data-zoom-level");
const node = (page: Page, id: string) => page.locator(`.graph-node[data-node-id="${id}"]`);

async function wheelToLevel(page: Page, level: string, anchor = "mod-group-runtime") {
  for (let step = 0; step < 48; step += 1) {
    const now = await levelOf(page);
    if (now === level) {
      await page.waitForTimeout(400);
      return;
    }
    const box = await node(page, anchor).first().boundingBox();
    const area = (await page.locator("#diagram-viewport").boundingBox())!;
    const x = box ? Math.min(Math.max(box.x + box.width / 2, area.x + 420), area.x + area.width - 300) : area.x + area.width * 0.6;
    const y = box ? Math.min(Math.max(box.y + box.height / 2, area.y + 40), area.y + area.height - 200) : area.y + area.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, LEVELS.indexOf(now ?? "L0") > LEVELS.indexOf(level) ? 120 : -120);
    await page.waitForTimeout(140);
  }
  throw new Error(`zoom never reached ${level}`);
}

/** The walk panel shows the walk's distinct outcomes and both open gaps, on screen and unobscured. */
async function expectGapsVisible(page: Page, level: string) {
  const walk = page.locator(".code-walk");
  await expect(walk, level).toBeVisible();
  await expect(walk.locator(".code-walk-title")).toContainText("2026-11-24");
  await expect(walk.locator('[data-outcome="passed"]')).toHaveText("8 passed");
  await expect(walk.locator('[data-outcome="timeout"]')).toHaveText("19 timed out");
  const unread = walk.locator('[data-gap="unread"]');
  const unexercised = walk.locator('[data-gap="unexercised"]');
  await expect(unread.locator(".code-walk-gap-what")).toHaveText("/desk");
  await expect(unread.locator(".code-walk-gap-kind")).toHaveText("Unread route");
  await expect(unexercised.locator(".code-walk-gap-what")).toHaveText("drag");
  await expect(unexercised.locator(".code-walk-gap-kind")).toHaveText("Unexercised interaction");
  // Inside the canvas, and nothing drawn over the gaps.
  const area = (await page.locator("#diagram-viewport").boundingBox())!;
  for (const gap of [unread, unexercised]) {
    const box = (await gap.boundingBox())!;
    expect(box.x >= area.x && box.y >= area.y && box.x + box.width <= area.x + area.width && box.y + box.height <= area.y + area.height, level).toBe(true);
    const onTop = await gap.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && el.contains(hit);
    });
    expect(onTop, `${level}: gap is covered`).toBe(true);
  }
}

test.describe("The dated walk specimen and the evidence layer", () => {
  test("the unread desk route and the unexercised drag stay visible at overview and close zoom", async ({ page }) => {
    await gotoWithSpecimen(page);
    const overview = page.locator(".code-islands");

    expect(await levelOf(page)).toBe("L0");
    await expectGapsVisible(page, "L0");
    const alpha = overview.locator('.code-island[data-island="cluster-alpha"] .code-island-verification');
    await expect(alpha).toContainText("1 unread route");
    await expect(alpha).toContainText("1 unexercised");
    await expect(alpha).toContainText("unknown");

    await wheelToLevel(page, "L1");
    await expectGapsVisible(page, "L1");
    const island = overview.locator('.code-island[data-island="system-a3"] .code-island-verification');
    await expect(island).toContainText("1 unread route");
    await expect(island).toContainText("1 unexercised");

    await wheelToLevel(page, "L2");
    await expect(overview).toHaveCount(0);
    await expectGapsVisible(page, "L2");
    await wheelToLevel(page, "L3");
    await expectGapsVisible(page, "L3");

    // Up close a gap is one press from the piece it sits on.
    await page.locator('.code-walk [data-gap="unread"] button').click();
    await expect(node(page, "file-router.ts")).toHaveAttribute("data-guide-role", "focus");
  });

  test("a leaf nothing verified reads Unknown, and a walk with a gap never reads verified", async ({ page }) => {
    await gotoWithSpecimen(page);
    await page.locator('.code-lens-tab[data-lens="code-hotspots"]').click();
    await page.locator('.code-object[data-code-object="asset-replay-normalizer"] .code-object-button').click();
    const inspector = page.locator("#code-asset-inspector");
    await expect(inspector.locator(".code-inspector-verification")).toHaveAttribute("data-verification", "unknown");
    await expect(inspector.locator(".code-inspector-verification")).toContainText("Unknown");
    await expect(inspector).toContainText("code:replay-service:src/runtime/event_reconciliation_and_replay_normalizer.ts@3f1c9a7e");

    await page.locator('.code-lens-tab[data-lens="code-structure"]').click();
    await page.locator('.code-object[data-code-object="file-router.ts"] .code-object-button').click();
    await expect(inspector.locator(".code-inspector-verification")).toHaveAttribute("data-verification", "partial");
    await expect(inspector.locator('.code-inspector-gaps [data-gap="unread"]')).toContainText("Unread route: /desk");
  });

  test("a selected prediction opens its base, expected symbol, confirming or drifting commit and source range", async ({ page }) => {
    await gotoWithSpecimen(page);
    await page.locator('.code-lens-tab[data-lens="code-algorithms"]').click();
    await page.locator('.code-object[data-code-object="asset-route-replay"] .code-object-button').click();
    const inspector = page.locator("#code-asset-inspector");
    await inspector.locator('[data-prediction="pred-route-replay"] button').click();
    await expect(inspector.locator("h2")).toHaveText("Replay routing stays one consistent-hash call");
    await expect(inspector.locator(".code-inspector-verdict")).toHaveAttribute("data-verdict", "confirmed");
    await expect(inspector.locator(".code-inspector-verdict")).toContainText("code replay");
    await expect(inspector.locator('[data-fact="base"] code')).toHaveText("9d2e4b1c0a7f");
    await expect(inspector.locator('[data-fact="expected"] code')).toHaveText("src/runtime/router.ts#routeReplay");
    await expect(inspector.locator('[data-fact="commit"] dt')).toHaveText("Confirming commit");
    await expect(inspector.locator('[data-fact="commit"] code')).toHaveText("3f1c9a7e5b2d");
    await expect(inspector.locator('[data-fact="range"] code')).toHaveText("src/runtime/router.ts:12-22");
    await expect(inspector.locator('.code-prediction-paths [data-path-outcome="landed"]')).toHaveCount(6);

    await page.locator('.code-lens-tab[data-lens="code-capabilities"]').click();
    await page.locator('.code-object[data-code-object="asset-replay-recovery"] .code-object-button').click();
    await inspector.locator('[data-prediction="pred-replay-recovery"] button').click();
    await expect(inspector.locator(".code-inspector-verdict")).toHaveAttribute("data-verdict", "drifted");
    await expect(inspector.locator('[data-fact="commit"] dt')).toHaveText("Drifting commit");
    await expect(inspector.locator('[data-fact="commit"] code')).toHaveText("7a41c0e2d9b8");
    await expect(inspector.locator('[data-fact="range"] code')).toHaveText("src/runtime/replay-recovery.ts:8-41");

    await page.locator('.code-lens-tab[data-lens="code-debt"]').click();
    await page.locator('.code-object[data-code-object="asset-adapter-registry"] .code-object-button').click();
    await inspector.locator('[data-prediction="pred-adapter-split"] button').click();
    await expect(inspector.locator(".code-inspector-verdict")).toHaveAttribute("data-verdict", "open");
    await expect(inspector.locator('[data-fact="commit"] dd')).toHaveText("Nothing has landed yet");
    await expect(inspector.locator('[data-fact="range"] dd')).toHaveText("No source range mapped");
  });

  test("a neighbourhood by evidence lights its pieces on the map, and the layer passes WCAG 2.2 AA", async ({ page }) => {
    await gotoWithSpecimen(page);
    const groups = page.locator(".code-neighborhood");
    await expect(groups.first()).toBeVisible();
    const router = page.locator(".code-neighborhood", { has: page.locator(".code-neighborhood-title") }).filter({ hasText: /piece/ });
    expect(await router.count()).toBeGreaterThan(0);
    await groups.first().click();
    await expect(groups.first()).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('.graph-node[data-guide-role="focus"]').first()).toBeVisible();
    await groups.first().click();
    await expect(groups.first()).toHaveAttribute("aria-pressed", "false");

    const result = await new AxeBuilder({ page }).withTags(WCAG).include(".code-walk").include(".code-islands").analyze();
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    await page.locator('.code-lens-tab[data-lens="code-algorithms"]').click();
    await page.locator('.code-object[data-code-object="asset-route-replay"] .code-object-button').click();
    await page.locator('#code-asset-inspector [data-prediction="pred-route-replay"] button').click();
    const inspector = await new AxeBuilder({ page }).withTags(WCAG).include("#code-asset-inspector").analyze();
    expect(inspector.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
});
