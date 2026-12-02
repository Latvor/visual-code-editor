import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const profileName = "semantic-profile.json";
const profilePath = join(repository, profileName);
const profiler = process.env.SEMANTIC_PROFILER ?? "semantic-profiler";

test("the repository profile enforces its production function size budget", (t) => {
  const limit: number = JSON.parse(readFileSync(profilePath, "utf8")).budgets.max_prod_fn_loc;
  assert.ok(Number.isSafeInteger(limit) && limit >= 5);

  const version = spawnSync(profiler, ["--version"], { encoding: "utf8" });
  if (!process.env.SEMANTIC_PROFILER && (version.error as NodeJS.ErrnoException)?.code === "ENOENT") {
    t.skip("Set SEMANTIC_PROFILER to the profiler executable to run this contract.");
    return;
  }
  assert.ifError(version.error);
  assert.equal(version.status, 0, version.stderr);

  const clean = check(repository, 0);
  assert.deepEqual(clean.budget_violations, []);

  const fixture = mkdtempSync(join(process.env.EVAL_LAUNCHER_SCRATCH ?? tmpdir(), "editor-budget-"));
  try {
    copyFileSync(profilePath, join(fixture, profileName));
    const counter = join(fixture, "counter.ts");
    writeFileSync(counter, counterWithLines(limit));
    assert.deepEqual(check(fixture, 0).budget_violations, []);

    writeFileSync(counter, counterWithLines(limit + 1));
    assert.deepEqual(check(fixture, 2).budget_violations, [
      { rule: "max_prod_fn_loc", target: "counter.ts", limit, actual: limit + 1 },
    ]);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

function check(root: string, expectedExit: number) {
  const result = spawnSync(profiler, ["check", ".", "--window", "0", "--require-profile", "--json"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.ifError(result.error);
  assert.equal(result.status, expectedExit, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.profile_loaded_from, profileName);
  assert.equal(report.budgets_configured, true);
  assert.equal(report.passed, expectedExit === 0);
  assert.deepEqual(report.warnings, []);
  return report;
}

function counterWithLines(lineCount: number) {
  return [
    "export function count(): number {",
    "  let n = 0;",
    ...Array<string>(lineCount - 4).fill("  n += 1;"),
    "  return n;",
    "}",
    "",
  ].join("\n");
}
