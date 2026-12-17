import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { setupMockApi } from "./helpers";

// End-to-end tests for the optional repository health scorecard over the
// canvas: technical debt, bug risk and structural health as a meter list, and
// the three actions that would lift them most. Pressing an action frames its
// island on the map and lights it, opening the island first when it is not drawn.

const here = dirname(fileURLToPath(import.meta.url));
const diagram = JSON.parse(readFileSync(join(here, "fixtures/diagram-data.json"), "utf-8"));
const codeCanvas = JSON.parse(readFileSync(join(here, "fixtures/code-canvas.json"), "utf-8"));

const CLUSTER = "/organizational/clusters/cluster-alpha";
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function gotoWithScorecard(page: Page, path: string) {
  await setupMockApi(page);
  await page.route("**/api/diagram", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...diagram, codeCanvas }) });
  });
  await page.goto(path);
  await page.locator(".graph-node").first().waitFor({ state: "visible", timeout: 10000 });
  const toggle = page.locator('[data-toolbar="scorecard"]');
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.waitForTimeout(800);
}

const card = (page: Page) => page.getByRole("region", { name: "Repository health" });
const node = (page: Page, id: string) => page.locator(`.graph-node[data-node-id="${id}"]`);
const camera = (page: Page) => page.locator(".graph-scene").evaluate((el) => (el as HTMLElement).style.transform);

test.describe("Repository health scorecard", () => {
  test("is off until asked for, and shows three scores and three actions", async ({ page }) => {
    await setupMockApi(page);
    await page.route("**/api/diagram", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...diagram, codeCanvas }) });
    });
    await page.goto(CLUSTER);
    await page.locator(".graph-node").first().waitFor({ state: "visible", timeout: 10000 });
    await expect(page.locator('[data-toolbar="scorecard"]')).toHaveAttribute("aria-checked", "false");
    await expect(card(page)).toHaveCount(0);

    await page.locator('[data-toolbar="scorecard"]').click();
    await expect(card(page)).toBeVisible();
    await expect(card(page).locator(".code-scorecard-axis-name")).toHaveText(["Technical debt", "Bug risk", "Structural health"]);
    // Every row carries its grade letter and status word, never colour alone.
    for (const row of await card(page).locator(".code-scorecard-axis").all()) {
      await expect(row.locator(".code-scorecard-grade")).toHaveText(/^[A-E]$/);
      await expect(row.locator(".code-scorecard-axis-status")).toContainText(/Healthy|Watch|At risk|Critical/);
    }
    await expect(card(page).locator(".code-scorecard-action")).toHaveCount(3);
    await expect(card(page).locator(".code-scorecard-action-title").first()).toHaveText("Fix failing tests in Replay recovery");
  });

  test("an action frames its island and lights it", async ({ page }) => {
    await gotoWithScorecard(page, CLUSTER);
    const before = await camera(page);
    const action = card(page).locator(".code-scorecard-action").first();
    await action.click();
    await expect(action).toHaveAttribute("aria-pressed", "true");
    // From the cluster, the system that holds the failing file stands in for it.
    await expect(node(page, "system-a3")).toHaveAttribute("data-guide-role", "focus");
    await expect.poll(() => camera(page)).not.toBe(before);
  });

  test("from another view an action opens the island, then frames and lights the file", async ({ page }) => {
    await gotoWithScorecard(page, "/behavioral");
    await card(page).locator(".code-scorecard-action").first().click();
    await expect(page).toHaveURL(/\/organizational\/clusters\/cluster-alpha\/systems\/system-a3$/);
    await expect(node(page, "file-replay-worker.ts")).toHaveAttribute("data-guide-role", "focus");
  });

  test("closing it turns it off and lets go of the focus", async ({ page }) => {
    await gotoWithScorecard(page, CLUSTER);
    await card(page).locator(".code-scorecard-action").first().click();
    await expect(node(page, "system-a3")).toHaveAttribute("data-guide-role", "focus");
    await page.getByRole("button", { name: "Hide repository health" }).click();
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator('[data-toolbar="scorecard"]')).toHaveAttribute("aria-checked", "false");
    await expect(node(page, "system-a3")).not.toHaveAttribute("data-guide-role", "focus");
  });

  test("zero axe violations on the scorecard", async ({ page }) => {
    await gotoWithScorecard(page, CLUSTER);
    const result = await new AxeBuilder({ page }).withTags(WCAG).include(".code-scorecard").analyze();
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
});
