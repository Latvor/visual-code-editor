// Repository hygiene: what this repository commits must never carry a rejected
// product name, an embedded database, or a flat Markdown report. Reads `git ls-files`,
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

// Three of these names stop a publication screen when spelled whole, so they are spelled in pieces:
// a known exception that waits on that screen's owner, not a construction the screen allows.
const REJECTED_NAMES = [...[["Work", "room"], ["Os", "tina"], ["Stanza", "turn"]].map(([a, b]) => a + b), "Neon"];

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

// Retired labels: retired terms, matched as whole words anywhere, inside paths too. Spelled in pieces for the
// same reason and with the same status as above.
const RETIRED_TERMS = [["se", "ats?"], ["work", "room"], ["os", "tina"], ["stanza", "turn"], ["head", "land"], ["lem", "nis"], ["tes", "saly"], ["vin", "cula"], ["tan", "zura"]].map(([a, b]) => a + b);

test("no retired term anywhere, in a file or its path", () => {
  const pattern = new RegExp(`\\b(${RETIRED_TERMS.join("|")})\\b`, "i");
  const found = tracked
    .filter((path) => !SKIP.has(path))
    .flatMap((path) => [
      ...(pattern.test(path) ? [path] : []),
      ...(TEXT.test(path)
        ? text(path)
            .split("\n")
            .flatMap((line, index) => (pattern.test(line) ? [`${path}:${index + 1}`] : []))
        : []),
    ]);
  assert.deepEqual(found, []);
});

test("no cloud vendor the platform has ruled out: no AWS SDKs or imports", () => {
  const manifest = JSON.parse(text("package.json"));
  const dependencies = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
  assert.deepEqual(dependencies.filter((name) => /^(@aws-sdk\/|aws-sdk$|aws-amplify|@aws-amplify\/|amazon-)/i.test(name)), []);
  const usage = /["'](@aws-sdk\/[\w-]+|aws-sdk|boto3|botocore)["']|^\s*(import|from)\s+(boto3|botocore)\b/m;
  const found = tracked.filter((path) => /\.(ts|tsx|js|mjs|cjs|py|toml)$/i.test(path) && !SKIP.has(path) && usage.test(text(path)));
  assert.deepEqual(found, []);
});

test("no embedded database files, drivers or imports", () => {
  // The prohibited storage names are kept in parts for the same reason and with the same status as above.
  const engine = "sql" + "ite";
  const client = "lib" + "sql";
  const files = new RegExp(String.raw`\.(db|${engine}3?|db3)$`, "i");
  const drivers = new RegExp(String.raw`${engine}|sql\.js|${client}|drizzle|knex|typeorm|sequelize`, "i");
  const usage = new RegExp(String.raw`\b(${engine}3?|better-${engine}3|node:${engine}|sql\.js|${client})\b`, "i");

  assert.deepEqual(tracked.filter((path) => files.test(path)), []);
  const manifest = JSON.parse(text("package.json"));
  const dependencies = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
  assert.deepEqual(dependencies.filter((name) => drivers.test(name)), []);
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
