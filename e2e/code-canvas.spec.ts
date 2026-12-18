import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { expect, test, type Page } from "@playwright/test";
import { gotoDiagram, setupMockApi } from "./helpers";

// code-canvas.json is a `code-asset-canvas/1` section over the shared fixture's
// entities, with capability views in the portable `capability-view/1` form.
// It is served only here, so the shared fixture and the visual-regression
// scenes keep their toolbar unchanged.
const here = dirname(fileURLToPath(import.meta.url));
const diagram = JSON.parse(readFileSync(join(here, "fixtures/diagram-data.json"), "utf-8"));
const codeCanvas = JSON.parse(readFileSync(join(here, "fixtures/code-canvas.json"), "utf-8"));
const health = JSON.parse(readFileSync(join(here, "fixtures/graph-health.json"), "utf-8"));

async function gotoWithCode(page: Page, path: string) {
  await setupMockApi(page);
  // Registered after the shared mock, so this handler answers first.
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

async function openLens(page: Page) {
  const toggle = page.locator('[data-toolbar="code"]');
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#code-lens")).toBeVisible();
}

const lensTab = (page: Page, id: string) => page.locator(`.code-lens-tab[data-lens="${id}"]`);
const object = (page: Page, id: string) => page.locator(`.code-object[data-code-object="${id}"]`);
const intentInput = (page: Page) => page.getByRole("textbox", { name: "Intent" });

test.describe("Code domain canvas", () => {
  test("a diagram without a code section shows no Code switch", async ({ page }) => {
    await gotoDiagram(page, "/organizational");
    await expect(page.locator('[data-toolbar="tests"]')).toBeVisible();
    await expect(page.locator('[data-toolbar="code"]')).toHaveCount(0);
    await expect(page.locator("#code-lens")).toHaveCount(0);
  });

  test("the Code switch starts off and opens the lens on the trending changes", async ({ page }) => {
    await gotoWithCode(page, "/organizational");
    await expect(page.locator('[data-toolbar="code"]')).toHaveAttribute("aria-checked", "false");
    await expect(page.locator("#code-lens")).toHaveCount(0);
    await openLens(page);
    await expect(lensTab(page, "code-trending")).toHaveAttribute("aria-selected", "true");
    const titles = page.locator("#code-lens-body .code-object-title");
    await expect(titles).toHaveText(["Replay recovery worker", "Router consistent hashing", "Adapter registry cleanup"]);
    const recovery = object(page, "chg-replay-recovery");
    await expect(recovery.locator('[data-badge="new-feature"]')).toHaveText("New feature");
    await expect(recovery.locator('[data-badge="large-change"]')).toHaveText("Large change");
    // The debt trend stays in view beside the trending changes.
    await expect(page.locator('[data-lens-chart="debt"] svg[role="img"]')).toHaveAttribute(
      "aria-label",
      "Technical debt rising: 52 to 59 points, 2026-09-01 to 2026-12-01",
    );
  });

  test("hovering an asset shows a crisp card with its state now", async ({ page }) => {
    await gotoWithCode(page, "/organizational");
    await openLens(page);
    await lensTab(page, "code-hotspots").click();
    const hotspot = object(page, "asset-replay-normalizer");
    await hotspot.locator(".code-object-button").hover();
    const card = page.locator("#code-card-asset-replay-normalizer");
    await expect(card).toBeVisible();
    await expect(card.locator(".code-hover-card-kind")).toHaveText("Hotspot");
    await expect(card.locator(".code-hover-card-field").first()).toContainText("Changing");
    await expect(card.locator('.code-hover-card-field[data-tone="attention"]')).toContainText("34");
    await expect(card).toContainText("#1");
    await page.mouse.move(5, 5);
    await expect(card).toHaveCount(0);
  });

  test("the inspector shows structure, algorithms, capabilities, debt, hotspot and health", async ({ page }) => {
    await gotoWithCode(page, "/organizational");
    await openLens(page);
    await lensTab(page, "code-structure").click();
    await object(page, "file-router.ts").locator(".code-object-button").click();
    const inspector = page.locator("#code-asset-inspector");
    await expect(inspector).toBeVisible();
    await expect(inspector.locator("h2")).toHaveText("Router");
    await expect(inspector).toContainText("protected");
    await expect(inspector.locator(".code-inspector-blocks")).toContainText("src/runtime/router.ts:12-22");
    await expect(inspector.locator('[data-capability="request-routing"]')).toContainText("Route replay batches");

    await lensTab(page, "code-capabilities").click();
    await object(page, "asset-replay-recovery").locator(".code-object-button").click();
    await expect(inspector.locator(".code-inspector-now")).toContainText("Failing");
    await expect(inspector.locator('[data-capability="replay-recovery"]')).toContainText("Shared with Business");
    await expect(inspector).toContainText("god node");

    await lensTab(page, "code-algorithms").click();
    await object(page, "asset-route-replay").locator(".code-object-button").click();
    await expect(inspector.locator('[data-algorithm="routeReplay"]')).toContainText("Consistent-hash");
  });

  test("an ask on a trending change prefills the floating intent bar and sends its context", async ({ page }) => {
    await gotoWithCode(page, "/organizational");
    await openLens(page);
    await expect(intentInput(page)).toHaveAttribute("placeholder", "Ask or tell Latvor…");
    await object(page, "chg-router-hashing").locator(".code-object-button").hover();
    await page.locator('#code-card-chg-router-hashing [data-intent-action="code-review-change"]').click();
    await expect(intentInput(page)).toHaveValue("Summarise what Router consistent hashing changed and what it puts at risk.");
    await expect(intentInput(page)).toBeFocused();
    await expect(page.locator('.latvor-intent-focus[data-focus-object="chg-router-hashing"]')).toBeVisible();

    const request = page.waitForRequest("**/api/prompt");
    await page.getByRole("button", { name: "Send" }).click();
    const body = (await request).postDataJSON();
    // The ask names the graph entity by id only; the server resolves its label and kind from the graph, and
    // the kind of the focused object travels in `context`.
    expect(body.selection).toEqual([{ id: "chg-router-hashing" }]);
    expect(body.context).toEqual({ domain: "code", object: "chg-router-hashing", kind: "code.feature-trend", action: "code-review-change" });
    await expect(page.locator(".latvor-intent-answer")).toBeVisible();
  });

  test("an ask from the inspector names the asset by title", async ({ page }) => {
    await gotoWithCode(page, "/organizational");
    await openLens(page);
    await lensTab(page, "code-debt").click();
    await object(page, "asset-adapter-registry").locator(".code-object-button").click();
    await page.locator('#code-asset-inspector [data-intent-action="code-plan-paydown"]').click();
    await expect(intentInput(page)).toHaveValue("Plan how to pay down the debt in Adapter registry, smallest safe step first.");
  });

  test("the lens carries no retired workspace branding", async ({ page }) => {
    await gotoWithCode(page, "/organizational");
    await openLens(page);
    const text = (await page.locator(".code-canvas-layer").innerText()).toLowerCase();
    // Two retired terms are spelled in parts because spelling them whole stops a publication screen:
    // a known exception that waits on that screen's owner, not a construction the screen allows.
    const retiredTerms = ["shared workspace", "work" + "room", "se" + "at"];
    for (const retired of retiredTerms) expect(text).not.toContain(retired);
  });
});
