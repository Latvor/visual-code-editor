import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CODE_FIGURE_VIEWS_SHA256,
  CODE_SMELL_GLYPHS,
  CODE_SMELL_KINDS,
  EDITED_SINCE_BANNER_TEXT,
  allocateCallouts,
  allocateStage,
  extractAnchorPeekLines,
  renderToolkitMarkup,
  resolveAnchorOpen,
  resolveHotspotPin,
  type CalloutCandidate,
} from "../../app/components/code-figures/model";
import { canonicalJson } from "../../app/lib/code-canvas/canonical";
import {
  ANCHOR_STATUSES,
  checkFigure,
  reanchor,
  type AnchorStatus,
} from "../../app/lib/code-figures/anchor";
import {
  FIGURE_VIEWS,
  STAGE_CAPTION_MAX_WORDS,
  finalizeFigure,
  formatStageCaption,
  readFigure,
  type ArtifactAnchor,
  type ArtifactLinkedFigure,
  type FigureElement,
} from "../../app/lib/code-figures/figure";
import {
  fingerprintOf,
  readSymbolIndex,
  type SymbolIndex,
} from "../../app/lib/code-figures/symbol-index";
import { buildAlgorithmWalkthrough } from "../../app/lib/code-figures/views/algorithm-walkthrough";
import { buildBoundaryAtlas } from "../../app/lib/code-figures/views/boundary-atlas";
import { buildCapabilityBridge } from "../../app/lib/code-figures/views/capability-bridge";
import { buildSmellLens } from "../../app/lib/code-figures/views/smell-lens";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");

function makeSyntheticIndex(options: {
  repo: string;
  commit: string;
  files: Array<{
    path: string;
    module: string;
    text: string;
    entries: Array<{
      locator: string;
      kind: "module" | "class" | "function" | "method" | "import" | "statement";
      parent: string | null;
      lines: [number, number];
      columns: [number, number];
      bodyLines?: [number, number];
      bodyColumns?: [number, number];
      params?: string[];
      module?: string;
      bindings?: Array<{ local: string; target: string }>;
      step?: { ordinal: string; kind: string; block: string; defines: string[]; uses: string[]; calls: string[] };
    }>;
  }>;
}): SymbolIndex {
  const rawFiles = options.files.map((file) => {
    const normalized = file.text.replace(/\r\n?/g, "\n");
    const entries = file.entries.map((entry) => {
      const base: Record<string, unknown> = {
        locator: entry.locator,
        kind: entry.kind,
        lines: entry.lines,
        columns: entry.columns,
        fingerprint: fingerprintOf(normalized, entry.lines, entry.columns),
        parent: entry.parent,
      };
      if (entry.bodyLines && entry.bodyColumns) {
        base.bodyFingerprint = fingerprintOf(normalized, entry.bodyLines, entry.bodyColumns);
      }
      if (entry.params) base.params = entry.params;
      if (entry.module !== undefined) base.module = entry.module;
      if (entry.bindings) base.bindings = entry.bindings;
      if (entry.step) base.step = entry.step;
      return base;
    });
    return {
      path: file.path,
      language: "python",
      module: file.module,
      sha256: createHash("sha256").update(normalized, "utf8").digest("hex"),
      text: normalized,
      entries,
    };
  });

  const payload = {
    format: "code-symbol-index/1",
    repository: options.repo,
    commit: options.commit,
    extractor: "synthetic-test/1",
    provides: ["symbols", "imports", "calls", "steps"],
    files: rawFiles,
  };
  const digest = createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex");
  const parsed = readSymbolIndex({ ...payload, digest });
  if (!parsed.ok) assert.fail(parsed.reason);
  return parsed.index;
}

function makeFixtureIndexes(): { idxA: SymbolIndex; idxB: SymbolIndex; sourceByPath: Map<string, string> } {
  const textA = [
    "import helper",
    "",
    "def compute_total(items, tax, rate, discount):",
    "    subtotal = sum(items)",
    "    taxed = subtotal + tax",
    "    adjusted = taxed * rate",
    "    final_amount = adjusted - discount",
    "    return final_amount",
  ].join("\n");

  const textB = [
    "def helper_fn(value):",
    "    return value + 1",
  ].join("\n");

  const idxA = makeSyntheticIndex({
    repo: "idx-a",
    commit: "1111111111111111111111111111111111111111",
    files: [
      {
        path: "pkg/pricing.py",
        module: "pkg.pricing",
        text: textA,
        entries: [
          { locator: "", kind: "module", parent: null, lines: [1, 8], columns: [1, 24] },
          {
            locator: "import:pkg.helper",
            kind: "import",
            parent: "",
            lines: [1, 1],
            columns: [1, 14],
            module: "pkg.helper",
            bindings: [{ local: "helper", target: "pkg.helper" }],
          },
          {
            locator: "compute_total",
            kind: "function",
            parent: "",
            lines: [3, 8],
            columns: [1, 24],
            bodyLines: [4, 8],
            bodyColumns: [5, 24],
            params: ["items", "tax", "rate", "discount"],
          },
          {
            locator: "compute_total/entry",
            kind: "statement",
            parent: "compute_total",
            lines: [3, 3],
            columns: [1, 47],
            step: { ordinal: "entry", kind: "entry", block: "entry", defines: ["items", "tax", "rate", "discount"], uses: [], calls: [] },
          },
          {
            locator: "compute_total/step:1",
            kind: "statement",
            parent: "compute_total",
            lines: [4, 4],
            columns: [5, 26],
            step: { ordinal: "1", kind: "assign", block: "body", defines: ["subtotal"], uses: ["items"], calls: ["sum"] },
          },
          {
            locator: "compute_total/step:2",
            kind: "statement",
            parent: "compute_total",
            lines: [5, 5],
            columns: [5, 27],
            step: { ordinal: "2", kind: "assign", block: "body", defines: ["taxed"], uses: ["subtotal", "tax"], calls: [] },
          },
          {
            locator: "compute_total/step:3",
            kind: "statement",
            parent: "compute_total",
            lines: [6, 6],
            columns: [5, 28],
            step: { ordinal: "3", kind: "assign", block: "body", defines: ["adjusted"], uses: ["taxed", "rate"], calls: [] },
          },
          {
            locator: "compute_total/step:4",
            kind: "statement",
            parent: "compute_total",
            lines: [7, 7],
            columns: [5, 39],
            step: {
              ordinal: "4",
              kind: "assign",
              block: "body",
              defines: ["final_amount"],
              uses: ["adjusted", "discount", "subtotal", "tax", "items", "rate"],
              calls: [],
            },
          },
        ],
      },
    ],
  });

  const idxB = makeSyntheticIndex({
    repo: "idx-b",
    commit: "2222222222222222222222222222222222222222",
    files: [
      {
        path: "pkg/helper.py",
        module: "pkg.helper",
        text: textB,
        entries: [
          { locator: "", kind: "module", parent: null, lines: [1, 2], columns: [1, 21] },
          {
            locator: "helper_fn",
            kind: "function",
            parent: "",
            lines: [1, 2],
            columns: [1, 21],
            bodyLines: [2, 2],
            bodyColumns: [5, 21],
            params: ["value"],
          },
        ],
      },
    ],
  });

  const sourceByPath = new Map<string, string>([
    ["pkg/pricing.py", textA],
    ["pkg/helper.py", textB],
  ]);

  return { idxA, idxB, sourceByPath };
}

function makeSyntheticCapability() {
  return {
    format: "capability-view/1",
    capability: "cap:quote-total",
    title: "Quote Total",
    subject: { domain: "business", key: "req:quote-total" },
    owner: "pricing",
    maturity: "supported",
    state: "settled",
    progress: { proven: "1", possible: "1" },
    assets: [
      {
        repository: "idx-a",
        commit: "1111111111111111111111111111111111111111",
        path: "pkg/pricing.py",
        symbol: "compute_total",
      },
    ],
    deltas: [],
    signals: [],
    evidence: [],
    basis: null,
  };
}

test("INV01 + SH-P5 + SH-G3 + A2: 4 builders mount with matching digest & FreshnessChip, 5th renders explicit gap, 0 text inputs", () => {
  const viewsHash = createHash("sha256").update(JSON.stringify(FIGURE_VIEWS), "utf8").digest("hex");
  assert.equal(viewsHash, CODE_FIGURE_VIEWS_SHA256);

  assert.deepEqual([...Object.keys(CODE_SMELL_GLYPHS)].sort(), [...CODE_SMELL_KINDS].sort());
  assert.equal(new Set(Object.values(CODE_SMELL_GLYPHS)).size, 9);

  const { idxA, idxB, sourceByPath } = makeFixtureIndexes();
  const indexes = [idxA, idxB];

  const smellBoundaries = [
    { id: "core", title: "Core", paths: ["pkg/pricing.py"], mayDependOn: [] },
    { id: "util", title: "Util", paths: ["pkg/helper.py"], mayDependOn: [] },
  ];

  const figures: ArtifactLinkedFigure[] = [
    buildBoundaryAtlas({ indexes }),
    buildCapabilityBridge({ indexes, capabilities: [makeSyntheticCapability()] }),
    buildAlgorithmWalkthrough({ indexes, repository: "idx-a", path: "pkg/pricing.py", symbol: "compute_total" }),
    buildSmellLens({ indexes, boundaries: smellBoundaries }),
  ];

  for (const figure of figures) {
    assert.ok(figure.elements.length >= 1, `${figure.view} must emit elements`);
    assert.equal(readFigure(JSON.parse(JSON.stringify(figure))).ok, true, figure.view);
    const check = checkFigure(figure, indexes);
    assert.equal(check.verdict, "current", figure.view);

    const dom = renderToolkitMarkup({
      figure,
      check,
      view: figure.view,
      reducedMotion: false,
      sourceByPath,
    });
    assert.ok(dom.includes(`data-figure-digest="${figure.digest}"`), `${figure.view} digest missing`);
    const chipMatches = dom.match(/class="toolkit-freshness-chip" data-verdict="([^"]+)"/g) ?? [];
    assert.equal(chipMatches.length, 1, `${figure.view} must render exactly 1 FreshnessChip`);
    assert.equal(chipMatches[0], `class="toolkit-freshness-chip" data-verdict="${check.verdict}"`);
    assert.equal(/<input\b|<textarea\b/i.test(dom), false, `${figure.view} must have 0 text inputs (A2)`);
  }

  // 5th view (cross-repo-blast-radius) renders an explicit 'no toolkit' gap, never an empty frame.
  const blastFigure = finalizeFigure({
    view: "cross-repo-blast-radius",
    title: "Cross-Repo Impact & Blast-Radius Slice",
    subject: "synthetic",
    editions: [],
    elements: [],
  });
  const blastCheck = checkFigure(blastFigure, indexes);
  const blastDom = renderToolkitMarkup({
    figure: blastFigure,
    check: blastCheck,
    view: "cross-repo-blast-radius",
    reducedMotion: false,
  });
  assert.ok(blastDom.includes('data-unanchored="true"'));
  assert.ok(blastDom.includes("No toolkit available for cross-repo-blast-radius"));
});

test("A1 + SH-G1: AnchorPeek DOM contains exact lines[0]..min(lines[1], lines[0]+11) and +N lines overflow", () => {
  const { idxA, idxB, sourceByPath } = makeFixtureIndexes();
  const atlas = buildBoundaryAtlas({ indexes: [idxA, idxB] });
  const check = checkFigure(atlas, [idxA, idxB]);

  const anchoredElements = atlas.elements.filter((el) => el.anchor !== null);
  assert.ok(anchoredElements.length > 0);
  for (const el of anchoredElements) {
    const dom = renderToolkitMarkup({
      figure: atlas,
      check,
      view: atlas.view,
      reducedMotion: false,
      sourceByPath,
      peekElementId: el.id,
    });
    const expected = extractAnchorPeekLines(sourceByPath.get(el.anchor!.path), el.anchor!.lines);
    assert.ok(dom.includes(expected.lines[0]!), `AnchorPeek missing line ${el.anchor!.lines[0]} for ${el.id}`);
  }

  // > 12 lines shows first 12 + '+N lines'.
  const longSource = Array.from({ length: 20 }, (_, i) => `line_${i + 1} = ${i + 1}`).join("\n");
  const clipped = extractAnchorPeekLines(longSource, [2, 18]);
  assert.equal(clipped.lines.length, 12);
  assert.equal(clipped.startLine, 2);
  assert.equal(clipped.endLine, 13);
  assert.equal(clipped.overflowLines, 5);
});

test("A3 + SH-G2 + R3 + R4: 12-finding smell callout allocator and CSS motion budget scan", () => {
  const findings: CalloutCandidate[] = [
    { id: "f01", severity: "medium" },
    { id: "f02", severity: "high" },
    { id: "f03", severity: "low" },
    { id: "f04", severity: "medium" },
    { id: "f05", severity: "high" },
    { id: "f06", severity: "low" },
    { id: "f07", severity: "medium" },
    { id: "f08", severity: "high" },
    { id: "f09", severity: "low" },
    { id: "f10", severity: "medium" },
    { id: "f11", severity: "high" },
    { id: "f12", severity: "low" },
  ];

  const allocA = allocateCallouts(findings, false);
  const allocB = allocateCallouts([...findings].reverse(), false);
  assert.deepEqual(allocA.beat, ["f02", "f05", "f08", "f11", "f01"]);
  assert.deepEqual(allocB.beat, allocA.beat, "callout allocator must be order-independent");
  assert.equal(allocA.beat.length, 5);
  assert.equal(allocA.still.length, 7);
  assert.equal(allocA.maxSingleMs, 700);

  const reduced = allocateCallouts(findings, true);
  assert.equal(reduced.beat.length, 0);
  assert.equal(reduced.still.length, 12);
  assert.equal(reduced.maxSingleMs, 0);

  // Scan app/styles/code-canvas.css for animation budgets (R4 / SH-G2).
  const css = readFileSync(join(root, "app/styles/code-canvas.css"), "utf8");
  assert.ok(css.includes("animation: guide-pulse 480ms ease-out 1;"), "guide-pulse must be 480ms x 1");
  assert.equal(/\binfinite\b/i.test(css), false, "code-canvas.css must have zero infinite animations");

  const animMatches = [...css.matchAll(/animation:\s*([\w-]+)\s+(\d+(?:\.\d+)?)(ms|s)\b([^;]*);/g)];
  assert.ok(animMatches.length >= 2);
  for (const [, name, rawDur, unit, rest] of animMatches) {
    const perIterMs = unit === "s" ? Number(rawDur) * 1000 : Number(rawDur);
    const iterMatch = rest.match(/\b(\d+)\s*$/);
    const iterations = iterMatch ? Number(iterMatch[1]) : 1;
    assert.ok(
      perIterMs * iterations <= 700,
      `CSS animation ${name} (${perIterMs}ms x ${iterations}) exceeds 700 ms budget`,
    );
  }
  assert.ok(/@media\s*\(prefers-reduced-motion:\s*reduce\)/.test(css));
  assert.ok(css.includes("animation-duration: 0ms;"));
  assert.ok(css.includes("transition-duration: 0ms;"));
});

test("A5 + A10 + INV04 + R7: all 8 AnchorStatus editions are deterministic and stale/edited never open silently", () => {
  const baseText = "def target(x):\n    return x * 2\n";
  const baseIdx = makeSyntheticIndex({
    repo: "idx-a",
    commit: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    files: [
      {
        path: "src/mod.py",
        module: "src.mod",
        text: baseText,
        entries: [
          { locator: "", kind: "module", parent: null, lines: [1, 2], columns: [1, 17] },
          {
            locator: "target",
            kind: "function",
            parent: "",
            lines: [1, 2],
            columns: [1, 17],
            bodyLines: [2, 2],
            bodyColumns: [5, 17],
          },
        ],
      },
    ],
  });
  const baseFig = buildBoundaryAtlas({ indexes: [baseIdx] });
  const targetEl = baseFig.elements.find((el) => el.anchor?.locator === "target")!;
  const pinAnchor: ArtifactAnchor = targetEl.anchor!;

  const movedText = "# header comment\n\ndef target(x):\n    return x * 2\n";
  const renamedText = "def target_v2(x):\n    return x * 2\n";
  const editedText = "def target(x):\n    return x * 99\n";
  const dupText = "def dup_a(x):\n    return x * 2\n\ndef dup_b(x):\n    return x * 2\n";

  const editionIndexes: Record<AnchorStatus, SymbolIndex[]> = {
    fresh: [baseIdx],
    moved: [
      makeSyntheticIndex({
        repo: "idx-a",
        commit: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        files: [{
          path: "src/mod.py",
          module: "src.mod",
          text: movedText,
          entries: [
            { locator: "", kind: "module", parent: null, lines: [1, 4], columns: [1, 17] },
            { locator: "target", kind: "function", parent: "", lines: [3, 4], columns: [1, 17], bodyLines: [4, 4], bodyColumns: [5, 17] },
          ],
        }],
      }),
    ],
    renamed: [
      makeSyntheticIndex({
        repo: "idx-a",
        commit: "cccccccccccccccccccccccccccccccccccccccc",
        files: [{
          path: "src/mod.py",
          module: "src.mod",
          text: renamedText,
          entries: [
            { locator: "", kind: "module", parent: null, lines: [1, 2], columns: [1, 17] },
            { locator: "target_v2", kind: "function", parent: "", lines: [1, 2], columns: [1, 17], bodyLines: [2, 2], bodyColumns: [5, 17] },
          ],
        }],
      }),
    ],
    relocated: [
      makeSyntheticIndex({
        repo: "idx-a",
        commit: "dddddddddddddddddddddddddddddddddddddddd",
        files: [{
          path: "src/other.py",
          module: "src.other",
          text: baseText,
          entries: [
            { locator: "", kind: "module", parent: null, lines: [1, 2], columns: [1, 17] },
            { locator: "target", kind: "function", parent: "", lines: [1, 2], columns: [1, 17], bodyLines: [2, 2], bodyColumns: [5, 17] },
          ],
        }],
      }),
    ],
    edited: [
      makeSyntheticIndex({
        repo: "idx-a",
        commit: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        files: [{
          path: "src/mod.py",
          module: "src.mod",
          text: editedText,
          entries: [
            { locator: "", kind: "module", parent: null, lines: [1, 2], columns: [1, 18] },
            { locator: "target", kind: "function", parent: "", lines: [1, 2], columns: [1, 18], bodyLines: [2, 2], bodyColumns: [5, 18] },
          ],
        }],
      }),
    ],
    ambiguous: [
      makeSyntheticIndex({
        repo: "idx-a",
        commit: "ffffffffffffffffffffffffffffffffffffffff",
        files: [
          {
            path: "src/copy1.py",
            module: "src.copy1",
            text: dupText,
            entries: [
              { locator: "", kind: "module", parent: null, lines: [1, 5], columns: [1, 17] },
              { locator: "dup_a", kind: "function", parent: "", lines: [1, 2], columns: [1, 17], bodyLines: [2, 2], bodyColumns: [5, 17] },
              { locator: "dup_b", kind: "function", parent: "", lines: [4, 5], columns: [1, 17], bodyLines: [5, 5], bodyColumns: [5, 17] },
            ],
          },
        ],
      }),
    ],
    missing: [
      makeSyntheticIndex({
        repo: "idx-a",
        commit: "9999999999999999999999999999999999999999",
        files: [{ path: "src/empty.py", module: "src.empty", text: "x = 1\n", entries: [{ locator: "", kind: "module", parent: null, lines: [1, 1], columns: [1, 6] }] }],
      }),
    ],
    unindexed: [],
  };

  let silentMismatchOpens = 0;
  for (const status of ANCHOR_STATUSES) {
    const indexes = editionIndexes[status];
    const run1 = resolveHotspotPin(pinAnchor, indexes);
    const run2 = resolveHotspotPin(pinAnchor, indexes);
    assert.equal(run1.status, status, `expected ${status}, got ${run1.status}`);
    assert.deepEqual(run1, run2, `${status}: hotspot pin resolution must be deterministic`);

    const check1 = checkFigure(baseFig, indexes);
    const check2 = checkFigure(baseFig, indexes);
    assert.deepEqual(check1, check2, `${status}: checkFigure must be deterministic`);

    const decision = resolveAnchorOpen({
      anchor: pinAnchor,
      status: run1.status,
      figureVerdict: check1.verdict,
      currentFingerprint: run1.anchor?.fingerprint ?? null,
      candidates: run1.candidates,
    });
    if (status === "edited") {
      assert.equal(decision.mode, "open-with-banner");
      assert.equal(decision.banner, true);
      assert.equal(decision.bannerText, EDITED_SINCE_BANNER_TEXT);
      const dom = renderToolkitMarkup({
        figure: baseFig,
        check: check1,
        view: baseFig.view,
        reducedMotion: false,
        sourceByPath: new Map([["src/mod.py", editedText]]),
        fingerprintByPath: new Map([["src/mod.py", run1.anchor!.fingerprint]]),
        peekElementId: targetEl.id,
      });
      const bannerIdx = dom.indexOf(EDITED_SINCE_BANNER_TEXT);
      const codeIdx = dom.indexOf('class="toolkit-code-lines"');
      assert.ok(bannerIdx >= 0 && codeIdx > bannerIdx, "edited banner must appear before line text");
    } else if (status === "ambiguous") {
      assert.equal(decision.mode, "candidates");
    } else if (status === "missing" || status === "unindexed") {
      assert.equal(decision.mode, "gap");
    } else {
      assert.equal(decision.mode, "open");
      if (status !== "renamed" && run1.anchor && run1.anchor.fingerprint !== pinAnchor.fingerprint) {
        silentMismatchOpens += 1;
      }
    }
  }
  assert.equal(silentMismatchOpens, 0);
});

test("A7 + A8 + R5: identical inputs produce identical DOM snapshots and walkthrough captions cap at 12 words", () => {
  // Exact R5 reference verification.
  const r5Input =
    "Step 4: add the item to the running total. Reads total from step 3, item from step 1 and tax from step 2 before returning.";
  assert.equal(r5Input.split(/\s+/).length, 25);
  const r5Stage = formatStageCaption(r5Input, STAGE_CAPTION_MAX_WORDS);
  assert.equal(r5Stage, "Step 4: add the item to the running total. Reads total from\u2026");
  assert.equal(r5Stage.split(/\s+/).length, 12);

  const { idxA, idxB, sourceByPath } = makeFixtureIndexes();
  const w1 = buildAlgorithmWalkthrough({ indexes: [idxA, idxB], repository: "idx-a", path: "pkg/pricing.py", symbol: "compute_total" });
  const w2 = buildAlgorithmWalkthrough({ indexes: [idxA, idxB], repository: "idx-a", path: "pkg/pricing.py", symbol: "compute_total" });
  assert.equal(w1.digest, w2.digest);
  assert.ok(w1.frames.length >= 4);

  for (const frame of w1.frames) {
    assert.equal(frame.motion, "narrated-frame");
    assert.ok(
      frame.caption.split(/\s+/).filter(Boolean).length <= STAGE_CAPTION_MAX_WORDS,
      `stage caption exceeded 12 words: "${frame.caption}"`,
    );
  }
  assert.ok(w1.frames.some((frame) => frame.fullCaption && frame.fullCaption.split(/\s+/).length > 12));

  const dom1 = renderToolkitMarkup({ figure: w1, check: checkFigure(w1, [idxA, idxB]), view: w1.view, reducedMotion: false, sourceByPath });
  const dom2 = renderToolkitMarkup({ figure: w2, check: checkFigure(w2, [idxA, idxB]), view: w2.view, reducedMotion: false, sourceByPath });
  assert.equal(dom1, dom2, "identical index + thresholds must produce byte-identical DOM snapshots (A7)");
});

test("A9 + R6: 2,000-symbol stress fixture holds 120 marks, <= 300 edges, and exact '+1880 held' arithmetic", () => {
  const elements: FigureElement[] = [];
  for (let i = 0; i < 2000; i += 1) {
    const id = `sym:${String(i).padStart(4, "0")}`;
    elements.push({
      id,
      role: "node",
      kind: "symbol",
      label: `fn_${i}`,
      parent: null,
      from: null,
      to: null,
      anchor: null,
      attributes: { heat: 2000 - i },
    });
  }
  // 5 edges within top-120 marks, 3995 edges touching held marks.
  for (let i = 0; i < 5; i += 1) {
    elements.push({
      id: `edge:top:${i}`,
      role: "edge",
      kind: "call",
      label: "calls",
      parent: null,
      from: `sym:${String(i).padStart(4, "0")}`,
      to: `sym:${String(i + 1).padStart(4, "0")}`,
      anchor: null,
      attributes: {},
    });
  }
  for (let i = 0; i < 3995; i += 1) {
    const src = 120 + (i % 1880);
    const dst = 120 + ((i + 7) % 1880);
    elements.push({
      id: `edge:held:${String(i).padStart(4, "0")}`,
      role: "edge",
      kind: "call",
      label: "calls",
      parent: null,
      from: `sym:${String(src).padStart(4, "0")}`,
      to: `sym:${String(dst).padStart(4, "0")}`,
      anchor: null,
      attributes: {},
    });
  }

  const stage = allocateStage(elements);
  assert.equal(stage.marks.length, 120);
  assert.equal(stage.marksHeld, 1880);
  assert.equal(stage.marks.length + stage.marksHeld, 2000);
  assert.equal(stage.edges.length, 5);
  assert.equal(stage.edgesHeld, 3995);
  assert.equal(stage.edges.length + stage.edgesHeld, 4000);
  assert.equal(stage.heldChip, "+1880 held");
});

test("SH-G4 + AC-CT-AX06: tenant scan finds 0 forbidden prop fields in app/components/code-figures/ and 0 repo strings in rendered DOM", () => {
  const dir = join(root, "app/components/code-figures");
  const files = readdirSync(dir).filter((name) => /\.(ts|tsx)$/.test(name));
  assert.ok(files.length >= 8);

  const forbiddenFieldPattern = /\b(tenant|customer|repository|team|deployment|org)\b/i;
  const fieldHits: string[] = [];
  for (const name of files) {
    const content = readFileSync(join(dir, name), "utf8");
    const lines = content.split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (forbiddenFieldPattern.test(line)) {
        fieldHits.push(`${name}:${idx + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(fieldHits, [], "0 tenant/repository identifiers allowed in app/components/code-figures/");

  const { idxA, idxB, sourceByPath } = makeFixtureIndexes();
  const indexes = [idxA, idxB];
  const figures = [
    buildBoundaryAtlas({ indexes }),
    buildCapabilityBridge({ indexes, capabilities: [] }),
    buildAlgorithmWalkthrough({ indexes, repository: "idx-a", path: "pkg/pricing.py", symbol: "compute_total" }),
    buildSmellLens({ indexes }),
  ];

  for (const figure of figures) {
    const check = checkFigure(figure, indexes);
    const dom = renderToolkitMarkup({
      figure,
      check,
      view: figure.view,
      reducedMotion: false,
      sourceByPath,
    });
    assert.equal(dom.includes("idx-a"), false, `${figure.view} DOM leaked synthetic repository name idx-a`);
    assert.equal(dom.includes("idx-b"), false, `${figure.view} DOM leaked synthetic repository name idx-b`);
  }
});
