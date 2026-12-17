// Capacity tests for the watcher's activity window (`server/activity.ts`):
// bounded history replay for returning viewers, and page continuations that
// stay usable while many viewers read interleaved and new events keep coming.
// Each runs at 128, 129 and 25,000 viewers over 1,000 historical entries, and
// reports what it scanned, the bytes it retained and the longest single
// (synchronous, so exclusive) read. Run with `npm run test:unit`.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { test } from "node:test";

import { ActivityLog, grantCovers, grantKey, readGrant, type ActivityEntry, type Grant } from "../../server/activity";
import { eventsUrl } from "../../app/lib/watcher-url";

const POPULATIONS = [128, 129, 25_000];
const HISTORY = 1_000;
const WATCHES = 24;
const BUDGET = 64;
const PAGE = 20;

const watch = (i: number) => `watch-${i % WATCHES}`;

function seeded(options: ConstructorParameters<typeof ActivityLog>[0] = {}) {
  const log = new ActivityLog({ maxEntries: HISTORY, maxBytes: 8 * 1024 * 1024, replayBudget: BUDGET, ...options });
  for (let i = 0; i < HISTORY; i += 1) append(log, i);
  return log;
}

function append(log: ActivityLog, i: number) {
  return log.append(watch(i * 7 + (i >> 3)), "workspace-invalidated", {
    buildId: `build-${i + 1}`,
    changedPath: `src/file-${i}.ts`,
    eventType: "change",
    timestamp: new Date(Date.UTC(2026, 11, 1) + i * 1000).toISOString(),
  });
}

/** A viewer's grant: every 16th reads everything, the rest one to three watches. */
function grantFor(viewer: number): Grant {
  if (viewer % 16 === 0) return "*";
  const ids = [watch(viewer), watch(viewer * 5 + 3), watch(viewer * 11 + 7)].slice(0, 1 + (viewer % 3));
  return readGrant(ids.join(","));
}

/** Every entry the window still holds, oldest first, read the slow way for comparison. */
function everything(log: ActivityLog): ActivityEntry[] {
  return log.replay("*", 0, Number.MAX_SAFE_INTEGER).entries;
}

/** Check a sample: all of them at 128 and 129, about 1 in 97 at 25,000. */
const sampled = (population: number, viewer: number) => population < 1000 || viewer % 97 === 0;

for (const population of POPULATIONS) {
  test(`lens: ${population} returning viewers replay within budget and only what their grant covers`, (t) => {
    const log = seeded();
    const all = everything(log);
    const bytesBefore = log.retainedBytes;
    const heapBefore = process.memoryUsage().heapUsed;

    // Pass 1: each viewer comes back from a different point in the history.
    let scanned = 0;
    let naiveScanned = 0;
    let longest = 0;
    const seen = new Map<number, number>();
    for (let viewer = 0; viewer < population; viewer += 1) {
      const grant = grantFor(viewer);
      const lastSeen = (viewer * 37) % HISTORY;
      const started = performance.now();
      const replay = log.replay(grant, lastSeen);
      longest = Math.max(longest, performance.now() - started);
      scanned += replay.scanned;
      naiveScanned += HISTORY;

      const width = grant === "*" ? 1 : grant.length;
      assert.ok(replay.entries.length <= BUDGET);
      assert.ok(replay.scanned <= BUDGET * width, `viewer ${viewer} scanned ${replay.scanned}`);
      assert.ok(replay.entries.every((entry) => grantCovers(grant, entry.watchId) && entry.seq > lastSeen));
      if (sampled(population, viewer)) {
        const expected = all.filter((entry) => entry.seq > lastSeen && grantCovers(grant, entry.watchId));
        assert.deepEqual(
          replay.entries.map((entry) => entry.seq),
          expected.slice(-BUDGET).map((entry) => entry.seq),
          `viewer ${viewer} gets the newest of its own entries`,
        );
        assert.equal(replay.skipped, Math.max(0, expected.length - BUDGET));
      }
      seen.set(viewer, replay.head);
    }

    // Activity between the passes.
    for (let i = HISTORY; i < HISTORY + 10; i += 1) append(log, i);
    const fresh = everything(log).filter((entry) => entry.seq > HISTORY);

    // Pass 2: each viewer returns from where pass 1 left it, and gets just what is new in its grant.
    let scanned2 = 0;
    for (let viewer = 0; viewer < population; viewer += 1) {
      const grant = grantFor(viewer);
      const started = performance.now();
      const replay = log.replay(grant, seen.get(viewer) as number);
      longest = Math.max(longest, performance.now() - started);
      scanned2 += replay.scanned;
      assert.equal(replay.skipped, 0);
      assert.deepEqual(
        replay.entries.map((entry) => entry.seq),
        fresh.filter((entry) => grantCovers(grant, entry.watchId)).map((entry) => entry.seq),
      );
    }

    // The window holds nothing per viewer: the same bytes however many came back.
    assert.equal(log.size, HISTORY);
    assert.ok(log.retainedBytes <= log.maxBytes);
    assert.ok(Math.abs(log.retainedBytes - bytesBefore) < bytesBefore * 0.05);
    assert.ok(scanned <= population * BUDGET * 3);
    assert.ok(scanned2 <= population * fresh.length);
    const heapDelta = process.memoryUsage().heapUsed - heapBefore;
    t.diagnostic(
      `viewers=${population} pass1_scanned=${scanned} (unbounded replay: ${naiveScanned}) pass2_scanned=${scanned2} ` +
        `retained_bytes=${log.retainedBytes} heap_delta_bytes=${heapDelta} longest_read_ms=${longest.toFixed(3)}`,
    );
  });

  test(`pages: ${population} viewers read two pages interleaved, under a fixed cut, while events arrive`, (t) => {
    const log = seeded();
    const bytesBefore = log.retainedBytes;
    const cut = log.head;
    const all = everything(log);
    let longest = 0;
    let scanned = 0;
    const timed = (read: () => ReturnType<ActivityLog["page"]>) => {
      const started = performance.now();
      const page = read();
      longest = Math.max(longest, performance.now() - started);
      if (page.ok) scanned += page.scanned;
      return page;
    };

    // Every viewer reads its first page.
    const first = new Map<number, { seqs: number[]; next: string | null }>();
    for (let viewer = 0; viewer < population; viewer += 1) {
      const page = timed(() => log.page(grantFor(viewer), null, PAGE));
      assert.ok(page.ok);
      assert.equal(page.cut, cut);
      first.set(viewer, { seqs: page.items.map((item) => item.seq), next: page.next });
    }

    // New activity lands between the pages; it must not shift them.
    for (let i = HISTORY; i < HISTORY + 50; i += 1) append(log, i);

    // Every viewer reads its second page, in the opposite order, half of them with a neighbour's continuation.
    for (let viewer = population - 1; viewer >= 0; viewer -= 1) {
      const grant = grantFor(viewer);
      const mine = first.get(viewer) as { seqs: number[]; next: string | null };
      // A viewer with the same grant can carry on from another's continuation: nothing is held per viewer.
      const twin = viewer % 2 === 0 && viewer + 48 < population ? viewer + 48 : viewer;
      const token = grantKey(grantFor(twin)) === grantKey(grant) ? (first.get(twin)?.next ?? mine.next) : mine.next;
      assert.ok(token, `viewer ${viewer} has more to read`);
      const page = timed(() => log.page(grant, token, PAGE));
      assert.ok(page.ok, `viewer ${viewer}: ${page.ok ? "" : page.code}`);
      assert.equal(page.cut, cut);
      if (sampled(population, viewer)) {
        const expected = all
          .filter((entry) => entry.seq <= cut && grantCovers(grant, entry.watchId))
          .reverse()
          .map((entry) => entry.seq);
        assert.deepEqual([...mine.seqs, ...page.items.map((item) => item.seq)], expected.slice(0, PAGE * 2));
      }
    }

    // Continuations are self-contained, so nothing grew with the viewers.
    assert.ok(log.retainedBytes <= log.maxBytes);
    assert.ok(Math.abs(log.retainedBytes - bytesBefore) < bytesBefore * 0.1);
    t.diagnostic(
      `viewers=${population} page_reads=${population * 2} scanned=${scanned} retained_bytes=${log.retainedBytes} longest_read_ms=${longest.toFixed(3)}`,
    );
  });
}

test("pages: reading to the end completes while events arrive and old ones leave the window", () => {
  const log = seeded({ maxEntries: 300 });
  for (const grant of [readGrant("*"), readGrant(`${watch(0)},${watch(5)}`), readGrant(watch(9))]) {
    const cut = log.head;
    const read: number[] = [];
    let next: string | null = null;
    let pages = 0;
    let olderEvicted = false;
    do {
      const page = log.page(grant, next, 25);
      assert.ok(page.ok);
      assert.equal(page.cut, cut);
      read.push(...page.items.map((item) => item.seq));
      next = page.next;
      olderEvicted = page.olderEvicted;
      pages += 1;
      // Ten new events per page: some of what is left to read leaves the window meanwhile.
      for (let i = 0; i < 10; i += 1) append(log, log.head);
      assert.ok(pages < 100, "pagination terminates");
    } while (next);
    assert.ok(read.every((seq, i) => seq <= cut && (i === 0 || seq < (read[i - 1] as number))), "newest first, no repeats");
    assert.ok(olderEvicted, "the last page says older history had left the window");
    assert.ok(log.size <= 300);
  }
});

test("pages: continuations expire, are bound to their grant, and stop when a watch they read is removed", () => {
  let now = 1_000_000;
  const log = seeded({ tokenTtlMs: 60_000, now: () => now });
  const narrow = readGrant(`${watch(1)},${watch(2)}`);
  const other = readGrant(watch(3));

  const first = log.page(narrow, null, 10);
  assert.ok(first.ok && first.next);

  // Another grant cannot use it, so a continuation never widens what a viewer reads.
  const widened = log.page("*", first.next, 10);
  assert.ok(!widened.ok && widened.code === "grant-mismatch" && widened.status === 400);

  // Tampered, or from another server process: not ours.
  const [body, mac] = first.next.split(".");
  const tampered = log.page(narrow, `${body}x.${mac}`, 10);
  assert.ok(!tampered.ok && tampered.code === "invalid");
  const elsewhere = new ActivityLog({ secret: randomBytes(32) });
  const foreign = elsewhere.page(narrow, first.next, 10);
  assert.ok(!foreign.ok && foreign.code === "invalid");

  // Expiry.
  now += 61_000;
  const expired = log.page(narrow, first.next, 10);
  assert.ok(!expired.ok && expired.code === "expired" && expired.status === 410);

  // Revocation: removing a watch the grant names stops its continuations; other grants carry on.
  const again = log.page(narrow, null, 10);
  const unaffected = log.page(other, null, 10);
  const wide = log.page("*", null, 10);
  assert.ok(again.ok && again.next && unaffected.ok && unaffected.next && wide.ok && wide.next);
  log.revoke(watch(2));
  const revoked = log.page(narrow, again.next, 10);
  assert.ok(!revoked.ok && revoked.code === "revoked" && revoked.status === 403);
  const carriesOn = log.page(other, unaffected.next, 10);
  assert.ok(carriesOn.ok);
  const wideOn = log.page("*", wide.next, 10);
  assert.ok(wideOn.ok && wideOn.items.every((item) => item.watchId !== watch(2)), "a revoked watch's events are gone");
  assert.equal(log.replay("*", 0, HISTORY).entries.filter((entry) => entry.watchId === watch(2)).length, 0);
  // A fresh first page under the narrow grant works and shows only what is left.
  const fresh = log.page(narrow, null, 10);
  assert.ok(fresh.ok && fresh.items.every((item) => item.watchId === watch(1)));
});

test("the window stays inside its byte bound however large the events", () => {
  const log = new ActivityLog({ maxEntries: 10_000, maxBytes: 64 * 1024 });
  const big = "x".repeat(2_000);
  for (let i = 0; i < 5_000; i += 1) log.append(watch(i), "workspace-invalidated", { changedPath: big, i });
  assert.ok(log.retainedBytes <= 64 * 1024, `${log.retainedBytes}`);
  assert.ok(log.size > 1 && log.size < 30);
  assert.equal(log.floor, log.head - log.size + 1);
  // A viewer far behind gets the budget, not the backlog.
  const replay = log.replay("*", 0, 8);
  assert.equal(replay.entries.length, 8);
  assert.equal(replay.skipped, log.size - 8);
});

test("grants and the stream address read the same however they are written", () => {
  assert.equal(readGrant(undefined), "*");
  assert.equal(readGrant(" * "), "*");
  assert.deepEqual(readGrant("b, a,,b"), ["a", "b"]);
  assert.deepEqual(readGrant(["b", "a"]), ["a", "b"]);
  assert.equal(grantKey(readGrant("a,b")), grantKey(readGrant("b,a")));
  assert.notEqual(grantKey(readGrant("a,b")), grantKey(readGrant("a")));
  assert.equal(eventsUrl("http://h", null), "http://h/api/events");
  assert.equal(eventsUrl("http://h", { stream: "s 1", seq: 42 }), "http://h/api/events?stream=s%201&after=42");
  // Each event carries its seq both as the SSE id and in its data.
  const log = new ActivityLog();
  const entry = log.append("w", "workspace-invalidated", { buildId: "build-1" });
  assert.match(entry.frame, /^id: 1\nevent: workspace-invalidated\ndata: \{.*"seq":1\}\n\n$/);
});
