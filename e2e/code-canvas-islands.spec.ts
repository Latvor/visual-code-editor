import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { setupMockApi } from "./helpers";

// End-to-end tests for the Code canvas at four scales and the intent bar's
// answers on it, read the way the Latvor Atlas canvas guide reads the work
// (managed-ai-coordination b2eb80c `canvasGuide.ts`): L0 every workspace as an
// island, L1 this workspace's domain islands, L2 and L3 the files up close. A
// goal or hold-up question typed into the bar is answered on the map: the
// bottleneck, what it holds up and the files changing now light up, the
// links between them draw strong, the camera keeps the big picture, and one
// press goes up close and one comes back.

const here = dirname(fileURLToPath(import.meta.url));
const diagram = JSON.parse(readFileSync(join(here, "fixtures/diagram-data.json"), "utf-8"));
const codeCanvas = JSON.parse(readFileSync(join(here, "fixtures/code-canvas.json"), "utf-8"));

const CLUSTER = "/organizational/clusters/cluster-alpha";
const SYSTEM = `${CLUSTER}/systems/system-a3`;
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const LEVELS = ["L0", "L1", "L2", "L3"];

async function gotoWithCode(page: Page, path = SYSTEM) {
  await setupMockApi(page);
  await page.route("**/api/diagram", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...diagram, codeCanvas }) });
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
const camera = (page: Page) => page.locator(".graph-scene").evaluate((el) => (el as HTMLElement).style.transform);
const node = (page: Page, id: string) => page.locator(`.graph-node[data-node-id="${id}"]`);
const intent = (page: Page) => page.getByRole("textbox", { name: "Intent" });

async function wheelToLevel(page: Page, level: string, anchor = "mod-group-runtime") {
  for (let step = 0; step < 48; step += 1) {
    const now = await levelOf(page);
    if (now === level) {
      await page.waitForTimeout(400);
      return;
    }
    const box = await node(page, anchor).first().boundingBox();
    const area = (await page.locator("#diagram-viewport").boundingBox())!;
    const x = box ? Math.min(Math.max(box.x + box.width / 2, area.x + 420), area.x + area.width - 260) : area.x + area.width * 0.6;
    const y = box ? Math.min(Math.max(box.y + box.height / 2, area.y + 40), area.y + area.height - 200) : area.y + area.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, LEVELS.indexOf(now ?? "L0") > LEVELS.indexOf(level) ? 120 : -120);
    await page.waitForTimeout(140);
  }
  throw new Error(`zoom never reached ${level}`);
}

async function ask(page: Page, question: string) {
  await intent(page).fill(question);
  await page.getByRole("button", { name: "Send" }).click();
}

async function roles(page: Page) {
  return page.locator(".graph-node[data-guide-role]").evaluateAll((nodes) =>
    Object.fromEntries(nodes.map((n) => [n.getAttribute("data-node-id"), n.getAttribute("data-guide-role")])),
  );
}

async function axe(page: Page, include: string[]) {
  let builder = new AxeBuilder({ page }).withTags(WCAG);
  for (const selector of include) builder = builder.include(selector);
  const result = await builder.analyze();
  expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

test.describe("Code islands at L0 and L1, files at L2 and L3, and intent-bar answers on the map", () => {
  test("L0 shows every workspace as an island, L1 this workspace's domain islands, up close none", async ({ page }) => {
    await gotoWithCode(page);
    const overview = page.locator(".code-islands");
    expect(await levelOf(page)).toBe("L0");
    await expect(overview.locator(".code-islands-heading")).toHaveText("All workspaces");
    await expect(overview.locator(".code-island-title")).toHaveText(["Alpha", "Beta"]);
    await expect(overview.locator('.code-island[aria-current="location"] .code-island-title')).toHaveText("Alpha");
    await expect(overview.locator('.code-island[data-island="cluster-alpha"] .code-island-words')).toHaveText(/^1 stuck · \d+ moving · \d+ usable$/);

    await wheelToLevel(page, "L1");
    await expect(overview.locator(".code-islands-heading")).toHaveText("This workspace");
    await expect(overview.locator(".code-island-title")).toHaveText(["System A1", "System A2", "Telemetry & Replay", "External Sys"]);
    await expect(overview.locator('.code-island[aria-current="location"] .code-island-title')).toHaveText("Telemetry & Replay");

    await wheelToLevel(page, "L2");
    await expect(overview).toHaveCount(0);
    await wheelToLevel(page, "L0");
    await overview.locator('.code-island[data-island="cluster-beta"]').click();
    await expect(page).toHaveURL(/\/organizational\/clusters\/cluster-beta$/);
  });

  test("a hold-up question lights the bottleneck, what it holds up and the files changing now, and keeps the camera", async ({ page }) => {
    await gotoWithCode(page);
    let prompted = false;
    page.on("request", (request) => {
      if (request.url().includes("/api/prompt")) prompted = true;
    });
    await ask(page, "Why is replay held up?");

    const card = page.locator(".canvas-guide");
    await expect(card.locator(".canvas-guide-lead")).toHaveText("Held up at replay-worker.ts: stuck. 7 pieces wait on it, toward Runtime Core.");
    await expect(card).toHaveAttribute("data-kind", "blocker");
    await expect(card.locator(".canvas-guide-level")).toContainText("All workspaces");
    await expect(intent(page)).toHaveValue("");
    await expect(surface(page)).toHaveAttribute("data-guide", "on");

    const lit = await roles(page);
    expect(lit["file-replay-worker.ts"]).toBe("bottleneck");
    expect(lit["file-replay-normalizer.ts"]).toBe("active");
    for (const id of ["file-router.ts", "file-entry.ts", "file-slack-adapter.ts", "file-adapter-registry.ts"]) expect(lit[id], id).toBe("held");
    // The dependencies between them draw strong.
    expect(await page.locator(".highlighted-edge-layer .graph-edge.highlighted").count()).toBeGreaterThanOrEqual(4);
    // The camera keeps the big picture and frames what the answer names clear of the answer card.
    await page.waitForTimeout(900);
    expect(["L0", "L1"]).toContain(await levelOf(page));
    const covers = await page.locator(".latvor-intent, .code-lens").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
    for (const id of Object.keys(lit)) {
      const box = (await node(page, id).boundingBox())!;
      for (const cover of covers) {
        const clear = box.x + box.width <= cover.x || cover.x + cover.width <= box.x || box.y + box.height <= cover.y || cover.y + cover.height <= box.y;
        expect(clear, `${id} is under a cover`).toBe(true);
      }
    }
    expect(prompted).toBe(false);
    // Asked again with all of it already clear, the camera does not move at all.
    const before = await camera(page);
    await ask(page, "Why is replay held up?");
    await expect(card.locator(".canvas-guide-lead")).toHaveText(/^Held up at replay-worker\.ts/);
    await page.waitForTimeout(900);
    expect(await camera(page)).toBe(before);
    await expect(page.locator('.code-island[data-island="cluster-alpha"]')).toHaveAttribute("data-guided", "true");

    // One press goes up close, centred on the bottleneck; one press comes back exactly.
    await card.getByRole("button", { name: "Show replay-worker.ts up close" }).click();
    await page.waitForTimeout(900);
    expect(["L2", "L3"]).toContain(await levelOf(page));
    await expect(card.locator(".canvas-guide-level")).toContainText("up close");
    const worker = (await node(page, "file-replay-worker.ts").boundingBox())!;
    const area = (await page.locator("#diagram-viewport").boundingBox())!;
    expect(worker.x + worker.width / 2).toBeGreaterThan(area.x);
    expect(worker.x + worker.width / 2).toBeLessThan(area.x + area.width);
    expect(worker.y + worker.height / 2).toBeLessThan((await page.locator(".latvor-intent").boundingBox())!.y);
    await card.getByRole("button", { name: "Back to the big picture" }).click();
    await page.waitForTimeout(900);
    expect(await camera(page)).toBe(before);
    expect(await levelOf(page)).toBe("L0");

    await card.getByRole("button", { name: "Close the answer" }).click();
    await expect(card).toHaveCount(0);
    expect(await roles(page)).toEqual({});
  });

  test("further out the answer lights the island that holds it, and up close opens that island", async ({ page }) => {
    await gotoWithCode(page, CLUSTER);
    await ask(page, "What is blocking Telemetry?");
    await expect(page.locator(".canvas-guide-lead")).toHaveText(/^Held up at replay-worker\.ts/);
    expect(await roles(page)).toEqual({ "system-a3": "bottleneck" });
    await page.getByRole("button", { name: "Show replay-worker.ts up close" }).click();
    await expect(page).toHaveURL(/\/systems\/system-a3$/);
    await expect(node(page, "file-replay-worker.ts")).toHaveAttribute("data-guide-role", "bottleneck");
    await expect(node(page, "file-replay-normalizer.ts")).toHaveAttribute("data-guide-role", "active");
  });

  test("a goal question counts what is done and names the hold-up", async ({ page }) => {
    await gotoWithCode(page, CLUSTER);
    await ask(page, "What's the status of Telemetry & Replay?");
    const card = page.locator(".canvas-guide");
    await expect(card).toHaveAttribute("data-kind", "goal");
    await expect(card.locator(".canvas-guide-lead")).toHaveText(/^Telemetry & Replay: \d+ of \d+ pieces done\. The hold-up is replay-worker\.ts\.$/);
    expect((await roles(page))["system-a3"]).toBe("bottleneck");
  });

  test("a question about another workspace answers there and opens it", async ({ page }) => {
    await gotoWithCode(page, CLUSTER);
    await ask(page, "Why is Beta stuck?");
    await expect(page.locator(".canvas-guide-lead")).toHaveText("That is in Beta: 0 stuck · 0 moving · 0 usable.");
    await expect(page.locator('.code-island[data-island="cluster-beta"]')).toHaveAttribute("data-guided", "true");
    await page.getByRole("button", { name: "Open Beta" }).click();
    await expect(page).toHaveURL(/\/organizational\/clusters\/cluster-beta$/);
  });

  test("requests and primed asks go to the agent; an answer on the map can go to the agent too", async ({ page }) => {
    await gotoWithCode(page);
    let request = page.waitForRequest("**/api/prompt");
    await ask(page, "Can you fix the router?");
    expect((await request).postDataJSON().prompt).toBe("Can you fix the router?");
    await expect(page.locator(".canvas-guide")).toHaveCount(0);

    await ask(page, "Why is replay held up?");
    await expect(page.locator(".canvas-guide")).toBeVisible();
    await page.getByRole("button", { name: "Ask the agent instead" }).click();
    await expect(page.locator(".canvas-guide")).toHaveCount(0);
    await expect(intent(page)).toHaveValue("Why is replay held up?");
    await expect(intent(page)).toBeFocused();
    request = page.waitForRequest("**/api/prompt");
    await page.getByRole("button", { name: "Send" }).click();
    expect((await request).postDataJSON().prompt).toBe("Why is replay held up?");
  });

  test("the bar's focus lights the object it is about on the canvas", async ({ page }) => {
    await gotoWithCode(page);
    await page.locator('.code-lens-tab[data-lens="code-hotspots"]').click();
    await page.locator('.code-object[data-code-object="asset-replay-normalizer"] .code-object-button').click();
    await expect(page.locator(".latvor-intent-focus")).toBeVisible();
    await expect(node(page, "file-replay-normalizer.ts")).toHaveAttribute("data-guide-role", "focus");
    await page.locator(".latvor-intent-focus-clear").click();
    await expect(node(page, "file-replay-normalizer.ts")).not.toHaveAttribute("data-guide-role", "focus");
  });

  test("zero axe violations on the islands, the answer card and the lit canvas", async ({ page }) => {
    await gotoWithCode(page);
    await axe(page, [".code-islands"]);
    await ask(page, "Why is replay held up?");
    await expect(page.locator(".canvas-guide")).toBeVisible();
    await axe(page, [".code-islands", ".canvas-guide", "#diagram-viewport"]);
  });
});
