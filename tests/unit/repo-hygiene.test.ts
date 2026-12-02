// Repository hygiene: what this repository commits must never carry a rejected
// product name, a SQLite store, or a flat Markdown report. Reads `git ls-files`,
// so it checks exactly what a push would publish.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const tracked = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf-8", windowsHide: true /* CREATE_NO_WINDOW on Win32 */ })
  .split("\0")
  .filter((path) => path.length > 0);

const TEXT = /\.(ts|tsx|js|mjs|cjs|json|css|html|md|py|toml|ya?ml|txt|svg)$/i;
const SKIP = new Set(["package-lock.json", "uv.lock", "tests/unit/repo-hygiene.test.ts"]);
const text = (path: string) => readFileSync(join(root, path), "utf-8");

// Spelled in pieces so this file never names them itself.
const REJECTED_NAMES = [["Work", "room"], ["Os", "tina"], ["Stanza", "turn"], ["Ne", "on"]].map(([a, b]) => a + b);

test("no tracked file names a rejected product", () => {
  const pattern = new RegExp(`(?<![\\w./-])(${REJECTED_NAMES.join("|")})(?![\\w-]|\\.\\w)`, "i");
  const found = tracked
    .filter((path) => TEXT.test(path) && !SKIP.has(path))
    .flatMap((path) =>
      text(path)
        .split("\n")
        .flatMap((line, index) => (pattern.test(line) ? [`${path}:${index + 1}`] : [])),
    );
  assert.deepEqual(found, []);
});

test("no SQLite anywhere: no database files, drivers or imports (FD-34)", () => {
  assert.deepEqual(tracked.filter((path) => /\.(db|sqlite3?|db3)$/i.test(path)), []);
  const manifest = JSON.parse(text("package.json"));
  const dependencies = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
  assert.deepEqual(dependencies.filter((name) => /sqlite|sql\.js|libsql|drizzle|knex|typeorm|sequelize/i.test(name)), []);
  const usage = /\b(sqlite3?|better-sqlite3|node:sqlite|sql\.js|libsql)\b/i;
  const found = tracked.filter((path) => /\.(ts|tsx|js|mjs|cjs|py|toml)$/i.test(path) && !SKIP.has(path) && usage.test(text(path)));
  assert.deepEqual(found, []);
});

test("no flat Markdown reports: only the guides and design records that already exist", () => {
  const allowed = new Set([
    "AGENTS.md",
    "README.md",
    "governance/design/dual-view-architecture.md",
    "governance/design/graph-surface-rfc-v2.md",
    "governance/design/graph-surface-rfc.md",
    "governance/design/visual-design-spec.md",
  ]);
  assert.deepEqual(tracked.filter((path) => /\.md$/i.test(path) && !allowed.has(path)), []);
});
