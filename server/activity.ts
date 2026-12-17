/**
 * The watcher's activity: every event the live stream sends, kept in one
 * bounded window so a viewer can come back for what it missed and page through
 * what happened, without the server ever holding anything per viewer.
 *
 *  - Bounded replay. A viewer that returns names the last event it saw. It gets
 *    at most `replayBudget` of the events its grant covers since then, newest
 *    kept, plus how many it skipped, so it knows to refresh in full. The work
 *    done for one returning viewer is bounded by its grant and the budget, never
 *    by the size of the history or the number of other viewers.
 *
 *  - Stable pages. The first page fixes a cut (the newest event at that moment).
 *    Each page hands back a signed continuation naming the cut, where the page
 *    ended, the grant it was read under, when it expires and the revocation
 *    epoch it was issued at. Events that arrive later never shift a page, any
 *    viewer holding the same grant can continue it, and the server keeps no
 *    cursor table, so concurrent viewers cannot evict each other's place.
 *
 *  - Grants. A viewer reads either every watch ("*") or a named set. Each read
 *    projects the window through the grant, and a continuation only works under
 *    the grant it was issued for. Removing a watch revokes it: its events leave
 *    the window, and continuations issued under a grant naming it stop working.
 *
 * The window is bounded by count and by bytes; the oldest events leave first.
 * Nothing here names a deployment: watches are opaque ids.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export type Grant = "*" | readonly string[];

export type ActivityEntry = {
  seq: number;
  watchId: string;
  event: string;
  data: Readonly<Record<string, unknown>>;
  /** The SSE frame, serialised once and shared by every viewer it goes to. */
  frame: string;
  /** What this entry is counted as against the byte bound. */
  bytes: number;
};

export type ActivityOptions = {
  maxEntries?: number;
  maxBytes?: number;
  replayBudget?: number;
  maxPage?: number;
  tokenTtlMs?: number;
  /** Signs continuations; a fresh random key per process by default. */
  secret?: Buffer;
  now?: () => number;
};

export type Replay = {
  /** The events to send, oldest first. */
  entries: ActivityEntry[];
  /** Events the grant covers since `after` that were left out to stay in budget. */
  skipped: number;
  /** Entries this read touched: the work it cost, bounded by grant size times budget. */
  scanned: number;
  head: number;
};

export type ActivityItem = { seq: number; watchId: string; event: string; data: Readonly<Record<string, unknown>> };

export type ActivityPage =
  | {
      ok: true;
      /** Newest first. */
      items: ActivityItem[];
      /** Pass back for the next page; null once the cut is read to the end. */
      next: string | null;
      cut: number;
      /** True on the last page when older events had already left the window. */
      olderEvicted: boolean;
      scanned: number;
    }
  | { ok: false; status: 400 | 403 | 410; code: PageRefusal; error: string };

export type PageRefusal = "invalid" | "grant-mismatch" | "expired" | "revoked";

type Continuation = { v: 1; c: number; b: number; g: string; e: number; p: number };

/** Per-entry overhead counted beside the frame: the parsed data and bookkeeping. */
const ENTRY_OVERHEAD_BYTES = 96;
/** Revocations remembered for refusing old continuations; beyond this the oldest is forgotten (its events are gone anyway). */
const MAX_REVOCATIONS = 4096;

/** Read a grant from a `watch` query value: absent or "*" is everything, else comma-separated ids. */
export function readGrant(raw: unknown): Grant {
  const text = Array.isArray(raw) ? raw.join(",") : typeof raw === "string" ? raw : "";
  if (text.trim() === "" || text.trim() === "*") return "*";
  return [...new Set(text.split(",").map((id) => id.trim()).filter((id) => id.length > 0))].sort();
}

/** A short, stable name for a grant, carried in continuations instead of the ids themselves. */
export function grantKey(grant: Grant): string {
  if (grant === "*") return "*";
  return createHash("sha256").update(grant.join("\n")).digest("base64url").slice(0, 22);
}

export function grantCovers(grant: Grant, watchId: string): boolean {
  return grant === "*" || grant.includes(watchId);
}

/** First index in [lo, list.length) whose seq is greater than `seq`. */
function after(list: readonly ActivityEntry[], lo: number, seq: number): number {
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((list[mid] as ActivityEntry).seq > seq) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** First index in [lo, list.length) whose seq is at least `seq`. */
function atLeast(list: readonly ActivityEntry[], lo: number, seq: number): number {
  return after(list, lo, seq - 1);
}

type Run = { list: ActivityEntry[]; head: number };

export class ActivityLog {
  readonly maxEntries: number;
  readonly maxBytes: number;
  readonly replayBudget: number;
  readonly maxPage: number;
  readonly tokenTtlMs: number;
  private readonly secret: Buffer;
  private readonly now: () => number;

  /** Every live entry, oldest first, in `all.list[all.head..]`. */
  private all: Run = { list: [], head: 0 };
  private byWatch = new Map<string, Run>();
  private bytes = 0;
  private last = 0;
  private evictedThrough = 0;
  private epoch = 0;
  private revokedAt = new Map<string, number>();

  constructor(options: ActivityOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 1000);
    this.maxBytes = Math.max(1024, options.maxBytes ?? 1024 * 1024);
    this.replayBudget = Math.max(1, options.replayBudget ?? 64);
    this.maxPage = Math.max(1, options.maxPage ?? 200);
    this.tokenTtlMs = Math.max(1, options.tokenTtlMs ?? 5 * 60 * 1000);
    this.secret = options.secret ?? randomBytes(32);
    this.now = options.now ?? Date.now;
  }

  get head(): number {
    return this.last;
  }

  get size(): number {
    return this.all.list.length - this.all.head;
  }

  /** Bytes the window holds now; never above `maxBytes` once more than one entry is held. */
  get retainedBytes(): number {
    return this.bytes;
  }

  /** The oldest seq still held, or `head + 1` when nothing is. */
  get floor(): number {
    return this.size > 0 ? (this.all.list[this.all.head] as ActivityEntry).seq : this.last + 1;
  }

  append(watchId: string, event: string, data: Record<string, unknown>): ActivityEntry {
    const seq = ++this.last;
    const payload = { ...data, seq };
    const frame = `id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    const entry: ActivityEntry = {
      seq,
      watchId,
      event,
      data: payload,
      frame,
      bytes: Buffer.byteLength(frame, "utf8") * 2 + ENTRY_OVERHEAD_BYTES,
    };
    this.all.list.push(entry);
    let run = this.byWatch.get(watchId);
    if (!run) this.byWatch.set(watchId, (run = { list: [], head: 0 }));
    run.list.push(entry);
    this.bytes += entry.bytes;
    while (this.size > 1 && (this.size > this.maxEntries || this.bytes > this.maxBytes)) this.evictOldest();
    return entry;
  }

  /** Forget a watch: its events leave the window and continuations naming it stop working. */
  revoke(watchId: string): void {
    this.epoch += 1;
    this.revokedAt.delete(watchId);
    this.revokedAt.set(watchId, this.epoch);
    while (this.revokedAt.size > MAX_REVOCATIONS) this.revokedAt.delete(this.revokedAt.keys().next().value as string);
    if (!this.byWatch.delete(watchId)) return;
    const kept = this.all.list.slice(this.all.head).filter((entry) => entry.watchId !== watchId);
    this.all = { list: kept, head: 0 };
    this.bytes = kept.reduce((sum, entry) => sum + entry.bytes, 0);
  }

  /**
   * What a returning viewer missed since `afterSeq`, within its grant and the
   * replay budget. Over budget, the newest `budget` are kept and the rest are
   * counted in `skipped`, so the viewer refreshes in full instead of replaying.
   */
  replay(grant: Grant, afterSeq: number, budget = this.replayBudget): Replay {
    const limit = Math.max(0, Math.floor(budget));
    const runs = this.runsFor(grant);
    let total = 0;
    const starts = runs.map((run) => {
      const start = after(run.list, run.head, afterSeq);
      total += run.list.length - start;
      return start;
    });
    let scanned = 0;
    const picked: ActivityEntry[] = [];
    runs.forEach((run, index) => {
      const from = Math.max(starts[index] as number, run.list.length - limit);
      for (let i = from; i < run.list.length; i += 1) picked.push(run.list[i] as ActivityEntry);
      scanned += run.list.length - from;
    });
    if (runs.length > 1) picked.sort((a, b) => a.seq - b.seq);
    const entries = picked.length > limit ? picked.slice(picked.length - limit) : picked;
    return { entries, skipped: total - entries.length, scanned, head: this.last };
  }

  /** One page of activity, newest first, read under `grant` from a continuation or from a fresh cut. */
  page(grant: Grant, continuation: string | null | undefined, limit = 50): ActivityPage {
    const size = Math.min(this.maxPage, Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 50)));
    const key = grantKey(grant);
    let cut: number;
    let before: number;
    let issuedAt: number;
    if (continuation) {
      const read = this.verify(continuation);
      if (!read) return { ok: false, status: 400, code: "invalid", error: "The continuation is not one this server issued." };
      if (read.g !== key) {
        return { ok: false, status: 400, code: "grant-mismatch", error: "The continuation was issued for a different set of watches." };
      }
      if (read.e < this.now()) return { ok: false, status: 410, code: "expired", error: "The continuation expired; start again from the first page." };
      if (grant !== "*" && grant.some((id) => (this.revokedAt.get(id) ?? 0) > read.p)) {
        return { ok: false, status: 403, code: "revoked", error: "A watch this continuation reads was removed." };
      }
      cut = read.c;
      before = read.b;
      issuedAt = read.p;
    } else {
      cut = this.last;
      before = this.last + 1;
      issuedAt = this.epoch;
    }

    // Newest first under the cut: only the last `size` entries before `before` of each run can be on this page.
    const top = Math.min(before, cut + 1);
    const runs = this.runsFor(grant);
    let scanned = 0;
    const candidates: ActivityEntry[] = [];
    for (const run of runs) {
      const end = atLeast(run.list, run.head, top);
      const from = Math.max(run.head, end - size);
      for (let i = from; i < end; i += 1) candidates.push(run.list[i] as ActivityEntry);
      scanned += end - from;
    }
    candidates.sort((a, b) => b.seq - a.seq);
    const items = candidates.slice(0, size);
    const lastSeq = items.at(-1)?.seq;
    // More remains when any run still holds an entry older than the last one on this page.
    const more = lastSeq !== undefined && runs.some((run) => atLeast(run.list, run.head, lastSeq) > run.head);
    const next = more ? this.sign({ v: 1, c: cut, b: lastSeq as number, g: key, e: this.now() + this.tokenTtlMs, p: issuedAt }) : null;
    return {
      ok: true,
      items: items.map(({ seq, watchId, event, data }) => ({ seq, watchId, event, data })),
      next,
      cut,
      olderEvicted: next === null && this.evictedThrough > 0 && this.evictedThrough < top,
      scanned,
    };
  }

  private runsFor(grant: Grant): Run[] {
    if (grant === "*") return [this.all];
    return grant.flatMap((id) => {
      const run = this.byWatch.get(id);
      return run && run.list.length > run.head ? [run] : [];
    });
  }

  private evictOldest(): void {
    const entry = this.all.list[this.all.head] as ActivityEntry;
    this.all.list[this.all.head] = undefined as unknown as ActivityEntry;
    this.all.head += 1;
    compact(this.all);
    this.bytes -= entry.bytes;
    this.evictedThrough = entry.seq;
    const run = this.byWatch.get(entry.watchId);
    if (!run) return;
    // The oldest entry overall is the oldest of its watch.
    run.list[run.head] = undefined as unknown as ActivityEntry;
    run.head += 1;
    if (run.head >= run.list.length) this.byWatch.delete(entry.watchId);
    else compact(run);
  }

  private sign(body: Continuation): string {
    const payload = Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
    const mac = createHmac("sha256", this.secret).update(payload).digest("base64url");
    return `${payload}.${mac}`;
  }

  private verify(token: string): Continuation | null {
    if (typeof token !== "string" || token.length > 512) return null;
    const dot = token.indexOf(".");
    if (dot <= 0) return null;
    const payload = token.slice(0, dot);
    const given = Buffer.from(token.slice(dot + 1), "base64url");
    const expected = createHmac("sha256", this.secret).update(payload).digest();
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    try {
      const body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<Continuation>;
      const whole = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
      if (body.v !== 1 || !whole(body.c) || !whole(body.b) || !whole(body.e) || !whole(body.p) || typeof body.g !== "string") return null;
      return body as Continuation;
    } catch {
      return null;
    }
  }
}

/** Drop the evicted prefix once it is most of the array, so eviction stays amortised O(1). */
function compact(run: Run): void {
  if (run.head > 256 && run.head * 2 > run.list.length) {
    run.list = run.list.slice(run.head);
    run.head = 0;
  }
}
