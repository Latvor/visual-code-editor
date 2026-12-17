import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { gotoDiagram, setupMockApi } from "./helpers";

// graph-health.json holds profiler `graph-health` output (gh13-rules@1) over
// fixture entities, plus one entity -> record binding. It is as the profiler
// wrote it except for one renamed section: the store-config report's section
// the profiler called its metrics is `figures` here (unit, witness field,
// excerpt and change note), so the fixture does not point at a repository path.
// It is served only here so the shared fixture and the visual-regression
// scenes keep their toolbar unchanged.
const here = dirname(fileURLToPath(import.meta.url));
const diagram = JSON.parse(readFileSync(join(here, "fixtures/diagram-data.json"), "utf-8"));
const health = JSON.parse(readFileSync(join(here, "fixtures/graph-health.json"), "utf-8"));

async function gotoWithHealth(page: Page, path: string) {
  await setupMockApi(page);
  // Registered after the shared mock, so this handler answers first.
  await page.route("**/api/diagram", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...diagram, health }),
    });
  });
  await page.goto(path);
  await page.locator(".graph-node").first().waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(4000);
}

function nodeByText(page: Page, kind: string, text: string): Locator {
  return page.locator(`.graph-node[data-kind='${kind}']`).filter({ hasText: text }).first();
}

function badgeOf(node: Locator): Locator {
  return node.locator(":scope > .graph-node-inner > .graph-node-health-badge");
}

async function overlayOn(page: Page) {
  const toggle = page.locator('[data-toolbar="health"]');
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
}

const inspector = (page: Page) => page.locator("#health-inspector");

test.describe("Graph Health Overlay", () => {
  test("diagram without a health report shows no health switch", async ({ page }) => {
    await gotoDiagram(page, "/organizational");
    await expect(page.locator('[data-toolbar="tests"]')).toBeVisible();
    await expect(page.locator('[data-toolbar="health"]')).toHaveCount(0);
  });

  test("health switch starts off and adds no labels", async ({ page }) => {
    await gotoWithHealth(page, "/organizational");
    await expect(page.locator('[data-toolbar="health"]')).toHaveAttribute("aria-checked", "false");
    await expect(page.locator(".graph-node[data-health-label]")).toHaveCount(0);
    await expect(page.locator(".graph-node-health-badge")).toHaveCount(0);
  });

  test("overlay separates a composed hub from decomposition findings", async ({ page }) => {
    await gotoWithHealth(page, "/organizational");
    await overlayOn(page);

    const alpha = nodeByText(page, "cluster", "Alpha");
    await expect(alpha).toHaveAttribute("data-health-label", "composed_hub");
    await expect(alpha).toHaveAttribute("data-health-tone", "calm");
    await expect(badgeOf(alpha).locator("svg")).toHaveAttribute("data-glyph", "hub");

    const orchestrator = page.locator(".graph-node").filter({ hasText: "Orchestrator" }).first();
    await expect(orchestrator).toHaveAttribute("data-health-label", "god_node");
    await expect(orchestrator).toHaveAttribute("data-health-tone", "decompose");
    await expect(badgeOf(orchestrator).locator("svg")).toHaveAttribute("data-glyph", "stack");

    await expect(page.locator(".graph-node").filter({ hasText: "External API" }).first())
      .toHaveAttribute("data-health-label", "hollow_file_pointer");
    await expect(page.locator(".graph-node").filter({ hasText: "Config Store" }).first())
      .toHaveAttribute("data-health-label", "giant_research_report");

    const beta = nodeByText(page, "cluster", "Beta");
    await expect(beta).toHaveAttribute("data-health-label", "review");
    await expect(beta).toHaveAttribute("data-health-tone", "neutral");
  });

  test("badge opens the inspector for one node without drilling down", async ({ page }) => {
    await gotoWithHealth(page, "/organizational");
    await overlayOn(page);

    const alpha = nodeByText(page, "cluster", "Alpha");
    await badgeOf(alpha).click({ force: true });

    await expect(page).toHaveURL(/\/organizational$/);
    await expect(page.locator(".health-inspector")).toHaveCount(1);
    await expect(inspector(page)).toHaveAttribute("data-health-label", "composed_hub");
    await expect(inspector(page).locator(".health-inspector-title")).toHaveText("Composed hub");
    await expect(inspector(page).locator(".health-inspector-entity")).toHaveText("Alpha");
    await expect(inspector(page).locator(".health-inspector-rank")).toContainText("Fan-out 5");
    await expect(inspector(page).locator(".health-inspector-rank")).toContainText("Rank only");
    await expect(badgeOf(alpha)).toHaveClass(/is-inspected/);
  });

  test("god node inspection lists each uncovered unit with its witness", async ({ page }) => {
    await gotoWithHealth(page, "/organizational");
    await overlayOn(page);

    const orchestrator = page.locator(".graph-node").filter({ hasText: "Orchestrator" }).first();
    await badgeOf(orchestrator).click({ force: true });

    const witnesses = inspector(page).locator('[data-section="witnesses"]');
    await expect(witnesses.locator("h4")).toHaveText("Uncovered units (3)");
    await expect(witnesses.locator("li")).toHaveCount(3);
    await expect(witnesses.locator("li").first()).toContainText("/content/predictions/0/prediction");
  });

  test("review abstention names the missing witness and unknown operand", async ({ page }) => {
    await gotoWithHealth(page, "/organizational");
    await overlayOn(page);

    await badgeOf(nodeByText(page, "cluster", "Beta")).click({ force: true });

    await expect(inspector(page).locator(".health-inspector-title")).toHaveText("Needs review");
    await expect(inspector(page).locator('[data-section="abstention"]'))
      .toContainText("operand:navigation_only");
    await expect(inspector(page).locator("dd[data-unknown]")).toHaveCount(1);
    await expect(inspector(page).locator('[data-section="operands"] summary')).toHaveText("Rule operands (16, 1 unknown)");
  });

  test("inspecting another node replaces the inspected node", async ({ page }) => {
    await gotoWithHealth(page, "/organizational");
    await overlayOn(page);

    const alpha = nodeByText(page, "cluster", "Alpha");
    const orchestrator = page.locator(".graph-node").filter({ hasText: "Orchestrator" }).first();
    await badgeOf(alpha).click({ force: true });
    await badgeOf(orchestrator).click({ force: true });

    await expect(page.locator(".health-inspector")).toHaveCount(1);
    await expect(inspector(page).locator(".health-inspector-title")).toHaveText("God node");
    await expect(badgeOf(alpha)).not.toHaveClass(/is-inspected/);
  });

  test("escape closes the inspector and switching off clears labels", async ({ page }) => {
    await gotoWithHealth(page, "/organizational");
    await overlayOn(page);

    const alpha = nodeByText(page, "cluster", "Alpha");
    await badgeOf(alpha).click({ force: true });
    await expect(inspector(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(inspector(page)).toHaveCount(0);

    await badgeOf(alpha).click({ force: true });
    await expect(inspector(page)).toBeVisible();
    await page.locator('[data-toolbar="health"]').click();
    await expect(inspector(page)).toHaveCount(0);
    await expect(page.locator(".graph-node-health-badge")).toHaveCount(0);
    await expect(page.locator(".graph-node[data-health-label]")).toHaveCount(0);
  });

  test("file entities resolve directly and through report bindings", async ({ page }) => {
    await gotoWithHealth(page, "/organizational/clusters/cluster-alpha/systems/system-a3");
    await overlayOn(page);

    await expect(nodeByText(page, "file-node", "replay-worker.ts"))
      .toHaveAttribute("data-health-label", "god_node");
    await expect(nodeByText(page, "file-node", "entry.ts")).toHaveAttribute("data-health-label", "atomic");
    await expect(nodeByText(page, "file-node", "router.ts")).toHaveAttribute("data-health-label", "protected");
    await expect(nodeByText(page, "file-node", "slack-adapter.ts"))
      .toHaveAttribute("data-health-label", "evidence_anchor");
    await expect(nodeByText(page, "file-node", "dead-letter.ts")).toHaveAttribute("data-health-label", "inactive");
    await expect(nodeByText(page, "file-node", "adapter-registry.ts")).not.toHaveAttribute("data-health-label", /.*/);
  });

  test("health and test overlays coexist on one node", async ({ page }) => {
    await gotoWithHealth(page, "/organizational/clusters/cluster-alpha/systems/system-a3");
    await overlayOn(page);

    const worker = nodeByText(page, "file-node", "replay-worker.ts");
    await expect(worker.locator(".graph-node-test-badge--failed")).toBeVisible();
    await expect(badgeOf(worker)).toBeVisible();
  });

  test("navigating to another diagram closes the inspector", async ({ page }) => {
    await gotoWithHealth(page, "/organizational");
    await overlayOn(page);

    const alpha = nodeByText(page, "cluster", "Alpha");
    await badgeOf(alpha).click({ force: true });
    await expect(inspector(page)).toBeVisible();

    await alpha.click({ force: true });
    await page.waitForURL("**/organizational/clusters/cluster-alpha");
    await expect(inspector(page)).toHaveCount(0);
  });
});
