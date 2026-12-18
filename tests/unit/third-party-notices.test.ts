// The third-party notice is part of what this repository publishes: it must keep naming the
// bundled fonts, the gsap dependency under its own license, the SVG provenance and release
// statement and the host files with their digests and release statement, so none of it can be
// dropped silently.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path: string) => readFileSync(join(root, path), "utf-8");
const notice = read("THIRD_PARTY_NOTICES.txt");

test("the notice keeps the font terms and points at the font license", () => {
  assert.match(notice, /Inter Project Authors/);
  assert.match(notice, /JetBrains Mono Project Authors/);
  assert.match(notice, /SIL Open Font License, Version 1\.1/);
  const fonts = read("app/assets/fonts/LICENSE");
  assert.match(fonts, /Inter Project Authors/);
  assert.match(fonts, /JetBrains Mono Project Authors/);
});

test("gsap is named as a dependency under its own license, matching package.json", () => {
  const manifest = JSON.parse(read("package.json"));
  assert.ok(manifest.dependencies.gsap, "gsap is a declared dependency");
  assert.match(notice, /gsap/);
  assert.match(notice, /not\s+covered by this repository's MIT license/);
});

test("the SVG provenance statement covers every tracked icon and card frame", () => {
  assert.match(notice, /app\/assets\/icons\/\*\.svg/);
  assert.match(notice, /app\/assets\/cards\/card-frames-exploration\.svg/);
  assert.ok(existsSync(join(root, "app/assets/cards/card-frames-exploration.svg")));
  const section = notice.slice(notice.indexOf("3. SVG icons"), notice.indexOf("4. Host adapter files"));
  assert.match(section, /Oulipoly LLC\s+releases them with the rest of this repository under its MIT license/);
  assert.doesNotMatch(notice, /for the owner to determine/);
});

test("the host files named in PROVENANCE.json are all listed with their digests", () => {
  const provenance = JSON.parse(read("app/lib/domain-canvas/host/PROVENANCE.json")) as { files: Record<string, string> };
  for (const [path, digest] of Object.entries(provenance.files)) {
    assert.ok(notice.includes(path), `${path} is listed`);
    assert.ok(notice.includes(digest), `${path} digest is listed`);
  }
});

test("the host files are stated as released under the repository's MIT license, with no pending review", () => {
  const section = notice.slice(notice.indexOf("4. Host adapter files"));
  assert.match(section, /Oulipoly LLC releases the five files above and the adapted contract file under this\s+repository's MIT license, Copyright \(c\) 2026 Oulipoly LLC/);
  assert.match(section, /Earlier copies of the same files/);
  assert.doesNotMatch(notice, /under review/);
  assert.doesNotMatch(notice, /no claim is\s+made that the MIT grant covers them/);
});

test("package metadata carries the MIT license of the LICENSE file", () => {
  assert.match(read("LICENSE"), /^MIT License\s+Copyright \(c\) 2026 Oulipoly LLC/);
  assert.equal(JSON.parse(read("package.json")).license, "MIT");
  assert.match(read("pyproject.toml"), /^license\s*=\s*"MIT"/m);
});
