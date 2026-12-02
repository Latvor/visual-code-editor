// Semantic neighbourhoods: which pieces of evidence cohere, read from the
// typed relations between them, never from which container draws them.
//
// Every eligible typed relation supplies a weight
//
//   w = predicate weight × support × age factor, bounded in [0, 1]
//
// (a verified dependency, constraint or verification weighs 1; a co-change
// weighs less until it is corroborated, and only co-change ages). A repeat of
// one assertion from the same evidential origin counts once, and a target
// many records point at is normalised so it cannot pull everything together.
// Containment, ownership, labels and facets carry no weight at all, so
// renaming or regrouping a container cannot move a piece.
//
// Groups are cut by conductance: phi = cross weight / min(volume A, volume B),
// volume being the weighted degree inside the group (or the pair, for a
// join). A group splits when its best balanced cut (at least three records a
// side) has phi <= 0.21 on two complete consecutive cuts; two adjacent groups
// join when phi >= 0.30 with at least two independent endpoint pairs, again on
// two complete consecutive cuts. On a split the larger child keeps the id; on
// a join the larger parent does and both are recorded as co-parents. A repeat
// delivery of the same cut changes nothing, and a partial cut suppresses every
// change. One genuine bridge between two groups stays visible as a bridge
// without collapsing them.
//
// Everything here is a pure, deterministic read of its inputs: the same
// records and relations, in any order, give the same neighbourhoods.

import { byCodePoint, canonicalJson, sha256Hex } from "./canonical";
import type { RelationPredicate, RelationSupport } from "./section";

export const NEIGHBORHOOD_PROFILE = "code-neighborhoods/1";

export const PREDICATE_WEIGHT: Record<RelationPredicate, number> = {
  depends: 1,
  constrains: 1,
  verifies: 1,
  references: 0.5,
  "co-change": 0.4,
};
export const SUPPORT_WEIGHT: Record<RelationSupport, number> = { verified: 1, asserted: 0.5, unverified: 0 };
/** Predicates that are static structure: they do not age. */
const STATIC_PREDICATES = new Set<RelationPredicate>(["depends", "constrains", "verifies", "references"]);

export const SPLIT_PHI = 0.21;
export const JOIN_PHI = 0.3;
export const JOIN_MIN_PAIRS = 2;
export const CONSECUTIVE_CUTS = 2;
export const MIN_SIDE = 3;
/** Groups up to this size have every balanced cut enumerated; larger ones use a bounded spectral sweep. */
export const ENUMERATE_MAX = 14;
export const SWEEP_ITERATIONS = 200;
/** A target with more distinct sources than this has its incoming weights scaled down. */
export const HUB_DEGREE = 8;
export const CO_CHANGE_HALF_LIFE_DAYS = 90;

/** One native record taking part: its native id, its versioned ref, and the facets it carries (no weight). */
export type NeighborhoodRecord = { id: string; ref: string; facets: readonly string[] };

export type NeighborhoodRelation = {
  from: string;
  to: string;
  predicate: RelationPredicate;
  support: RelationSupport;
  origin: string;
  at?: string;
};

export type NeighborhoodInput = {
  /** The edition this cut reads (a commit). */
  edition: string;
  records: readonly NeighborhoodRecord[];
  relations: readonly NeighborhoodRelation[];
  /** False when some evidence could not be read: no split, join or move happens on a partial cut. */
  complete?: boolean;
  /** The moment co-change ages from (ISO date); no ageing without it. */
  asOf?: string;
};

export type Witness = { from: string; to: string; predicate: RelationPredicate; origin: string; weight: number };

export type LineageEntry = { event: "seeded" | "split" | "join"; edition: string; parents: string[] };

export type Bridge = { from: string; to: string; weight: number; neighborhood: string | null };

export type Neighborhood = {
  id: string;
  edition: string;
  /** Native ids, sorted. */
  members: string[];
  /** Versioned refs of the members at this edition, sorted. */
  member_refs: string[];
  domain_facets: string[];
  internal_weight: number;
  boundary_weight: number;
  lineage: LineageEntry[];
  qualified_bridges: Bridge[];
  decision_reason: string;
  coverage: { members: number; versioned: number; partial: boolean };
};

export type NeighborhoodEvent = {
  kind: "split" | "join" | "move";
  from: string[];
  to: string[];
  members: string[];
  witnesses: Witness[];
  old_score: number | null;
  new_score: number | null;
  cut: { edition: string; consecutive: number };
};

export type NeighborhoodState = {
  profile: typeof NEIGHBORHOOD_PROFILE;
  edition: string;
  /** The fingerprint of the cut this state read; a repeat delivery is recognised by it. */
  cut: string;
  neighborhoods: Neighborhood[];
  /** Records with no qualified relation to anything: placed nowhere. */
  unplaced: string[];
  pending: { splits: Record<string, { side: string; count: number }>; joins: Record<string, number> };
  partial: boolean;
};

// ------------------------------------------------------------------ affinity

type Affinity = {
  /** Symmetric weight per neighbour. */
  adj: Map<string, Map<string, number>>;
  witnesses: Map<string, Witness[]>;
};

const pairKey = (a: string, b: string) => (byCodePoint(a, b) <= 0 ? `${a}\u0000${b}` : `${b}\u0000${a}`);
const round = (n: number) => Math.round(n * 1e6) / 1e6;
const sorted = (items: Iterable<string>) => [...items].sort(byCodePoint);

function ageFactor(relation: NeighborhoodRelation, asOf: string | undefined): number {
  if (STATIC_PREDICATES.has(relation.predicate) || !relation.at || !asOf) return 1;
  const days = (Date.parse(asOf) - Date.parse(relation.at)) / 86_400_000;
  if (!Number.isFinite(days) || days <= 0) return 1;
  return 0.5 ** (days / CO_CHANGE_HALF_LIFE_DAYS);
}

/** The weight one relation supplies, before hub normalisation; zero when it does not qualify. */
export function relationWeight(relation: NeighborhoodRelation, asOf?: string): number {
  const w = PREDICATE_WEIGHT[relation.predicate] * SUPPORT_WEIGHT[relation.support] * ageFactor(relation, asOf);
  return Math.max(0, Math.min(1, w));
}

function affinityOf(input: NeighborhoodInput): Affinity {
  const known = new Set(input.records.map((record) => record.id));
  // One weight per (from, to, predicate, origin): a repeated assertion counts once.
  const asserted = new Map<string, Witness>();
  for (const relation of input.relations) {
    if (relation.from === relation.to || !known.has(relation.from) || !known.has(relation.to)) continue;
    const weight = relationWeight(relation, input.asOf);
    if (weight <= 0) continue;
    const key = [relation.from, relation.to, relation.predicate, relation.origin].join("\u0000");
    const now = asserted.get(key);
    if (!now || weight > now.weight) {
      asserted.set(key, { from: relation.from, to: relation.to, predicate: relation.predicate, origin: relation.origin, weight });
    }
  }
  // A target many distinct records point at is scaled down, so one shared utility does not merge everything.
  const sources = new Map<string, Set<string>>();
  for (const witness of asserted.values()) sources.set(witness.to, (sources.get(witness.to) ?? new Set()).add(witness.from));
  const adj = new Map<string, Map<string, number>>();
  const witnesses = new Map<string, Witness[]>();
  for (const key of sorted(asserted.keys())) {
    const witness = asserted.get(key)!;
    const fan = sources.get(witness.to)?.size ?? 1;
    const weight = round(fan > HUB_DEGREE ? (witness.weight * HUB_DEGREE) / fan : witness.weight);
    const pair = pairKey(witness.from, witness.to);
    witnesses.set(pair, [...(witnesses.get(pair) ?? []), { ...witness, weight }]);
    // Symmetric affinity for partitioning: the strongest evidence on a pair, bounded at 1.
    for (const [a, b] of [
      [witness.from, witness.to],
      [witness.to, witness.from],
    ] as const) {
      const row = adj.get(a) ?? new Map<string, number>();
      row.set(b, Math.min(1, Math.max(row.get(b) ?? 0, weight)));
      adj.set(a, row);
    }
  }
  return { adj, witnesses };
}

const weightOf = (aff: Affinity, a: string, b: string) => aff.adj.get(a)?.get(b) ?? 0;

/** Weighted degree of `id` inside `within`. */
function degreeIn(aff: Affinity, id: string, within: ReadonlySet<string>): number {
  let total = 0;
  for (const [other, w] of aff.adj.get(id) ?? []) if (within.has(other)) total += w;
  return total;
}

function crossWeight(aff: Affinity, a: readonly string[], b: ReadonlySet<string>): number {
  let total = 0;
  for (const id of a) for (const [other, w] of aff.adj.get(id) ?? []) if (b.has(other)) total += w;
  return total;
}

function conductance(cross: number, volA: number, volB: number): number {
  const least = Math.min(volA, volB);
  if (least <= 0) return cross > 0 ? 1 : 0;
  return round(cross / least);
}

// ------------------------------------------------------------------ cuts

export type Cut = { phi: number; side: string[]; rest: string[]; cross: number; partial: boolean };

const sideKey = (side: readonly string[]) => side.join("\u0000");

function better(a: Cut, b: Cut | null): boolean {
  if (!b) return true;
  if (a.phi !== b.phi) return a.phi < b.phi;
  const balance = (cut: Cut) => Math.abs(cut.side.length - cut.rest.length);
  if (balance(a) !== balance(b)) return balance(a) < balance(b);
  return byCodePoint(sideKey(a.side), sideKey(b.side)) < 0;
}

/** Normalise a cut so `side` is the half holding the smallest id. */
function makeCut(members: readonly string[], inSide: ReadonlySet<string>, aff: Affinity, partial: boolean): Cut {
  const group = new Set(members);
  const a = members.filter((id) => inSide.has(id));
  const b = members.filter((id) => !inSide.has(id));
  const [side, rest] = a.includes(members[0]!) ? [a, b] : [b, a];
  const restSet = new Set(rest);
  const cross = crossWeight(aff, side, restSet);
  const vol = (ids: readonly string[]) => ids.reduce((total, id) => total + degreeIn(aff, id, group), 0);
  return { phi: conductance(cross, vol(side), vol(rest)), side, rest, cross: round(cross), partial };
}

/** The best balanced cut of a group, or null when it is too small to cut. */
export function bestCut(members: readonly string[], aff: Affinity): Cut | null {
  const ids = sorted(members);
  const n = ids.length;
  if (n < MIN_SIDE * 2) return null;
  let best: Cut | null = null;
  if (n <= ENUMERATE_MAX) {
    // The first id always sits on the kept side, so each bipartition is read once.
    for (let mask = 0; mask < 1 << (n - 1); mask += 1) {
      const inSide = new Set<string>([ids[0]!]);
      for (let bit = 0; bit < n - 1; bit += 1) if (mask & (1 << bit)) inSide.add(ids[bit + 1]!);
      if (inSide.size < MIN_SIDE || n - inSide.size < MIN_SIDE) continue;
      const cut = makeCut(ids, inSide, aff, false);
      if (better(cut, best)) best = cut;
    }
    return best;
  }
  // Bounded spectral sweep: the second eigenvector of the normalised affinity, by power iteration.
  const group = new Set(ids);
  const deg = ids.map((id) => degreeIn(aff, id, group));
  const root = deg.map((d) => Math.sqrt(Math.max(d, 1e-12)));
  const norm = Math.hypot(...root) || 1;
  const top = root.map((r) => r / norm);
  let x = ids.map((_, i) => (i % 2 === 0 ? 1 : -1) * (1 + i / n));
  const index = new Map(ids.map((id, i) => [id, i]));
  let converged = false;
  for (let step = 0; step < SWEEP_ITERATIONS; step += 1) {
    const dot = x.reduce((total, v, i) => total + v * top[i]!, 0);
    x = x.map((v, i) => v - dot * top[i]!);
    const next = ids.map((id, i) => {
      let total = x[i]!;
      for (const [other, w] of aff.adj.get(id) ?? []) {
        const j = index.get(other);
        if (j !== undefined) total += (w / (root[i]! * root[j]!)) * x[j]!;
      }
      return total / 2;
    });
    const size = Math.hypot(...next) || 1;
    const scaled = next.map((v) => v / size);
    const delta = Math.hypot(...scaled.map((v, i) => v - x[i]!));
    x = scaled;
    if (delta < 1e-9) {
      converged = true;
      break;
    }
  }
  const order = ids
    .map((id, i) => ({ id, value: x[i]! / root[i]! }))
    .sort((a, b) => a.value - b.value || byCodePoint(a.id, b.id))
    .map((item) => item.id);
  for (let k = MIN_SIDE; k <= n - MIN_SIDE; k += 1) {
    const cut = makeCut(ids, new Set(order.slice(0, k)), aff, !converged);
    if (better(cut, best)) best = cut;
  }
  return best;
}

/** How many cross relations share no endpoint: a maximum matching across the pair. */
export function independentPairs(a: readonly string[], b: ReadonlySet<string>, aff: Affinity): number {
  const matchOf = new Map<string, string>();
  const tryMatch = (from: string, seen: Set<string>): boolean => {
    for (const to of sorted([...(aff.adj.get(from)?.keys() ?? [])].filter((id) => b.has(id)))) {
      if (seen.has(to)) continue;
      seen.add(to);
      const holder = matchOf.get(to);
      if (holder === undefined || tryMatch(holder, seen)) {
        matchOf.set(to, from);
        return true;
      }
    }
    return false;
  };
  let pairs = 0;
  for (const from of sorted(a)) if (tryMatch(from, new Set())) pairs += 1;
  return pairs;
}

// ------------------------------------------------------------------ identity

export function neighborhoodId(members: readonly string[]): string {
  return `nbhd-${sha256Hex(sorted(members).join("\n")).slice(0, 12)}`;
}

/** Connected parts of `members` under qualified affinity, each sorted, in order of their smallest id. */
function components(members: readonly string[], aff: Affinity): string[][] {
  const within = new Set(members);
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const start of sorted(members)) {
    if (seen.has(start)) continue;
    const part: string[] = [];
    const queue = [start];
    seen.add(start);
    while (queue.length > 0) {
      const at = queue.shift()!;
      part.push(at);
      for (const next of aff.adj.get(at)?.keys() ?? []) {
        if (within.has(next) && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    out.push(sorted(part));
  }
  return out;
}

/** Seed groups: each connected part, cut again wherever its best cut is weak enough. */
function seed(members: readonly string[], aff: Affinity): string[][] {
  const out: string[][] = [];
  const queue = components(members, aff).filter((part) => part.length > 1);
  while (queue.length > 0) {
    const group = queue.shift()!;
    const cut = bestCut(group, aff);
    if (cut && !cut.partial && cut.phi <= SPLIT_PHI) queue.push(cut.side, cut.rest);
    else out.push(group);
  }
  return out.sort((a, b) => byCodePoint(a[0]!, b[0]!));
}

// ------------------------------------------------------------------ the cut

type Working = { id: string; members: string[]; lineage: LineageEntry[]; reason: string };

/** The fingerprint of a cut: its records and qualified relations, order-free. */
export function cutFingerprint(input: NeighborhoodInput): string {
  const records = [...input.records].map((record) => ({ id: record.id, ref: record.ref, facets: sorted(new Set(record.facets)) })).sort((a, b) => byCodePoint(a.id, b.id));
  const relations = sorted(
    new Set(input.relations.map((relation) => canonicalJson({ ...relation, at: relation.at ?? null }))),
  );
  return sha256Hex(canonicalJson({ edition: input.edition, complete: input.complete !== false, asOf: input.asOf ?? null, records, relations }));
}

/**
 * Read one cut. With no previous state the groups are seeded; with one, each
 * group is checked for a split and each adjacent pair for a join, and a change
 * happens only on the second complete consecutive cut that calls for it.
 */
export function computeNeighborhoods(
  input: NeighborhoodInput,
  previous: NeighborhoodState | null = null,
): { state: NeighborhoodState; events: NeighborhoodEvent[] } {
  const fingerprint = cutFingerprint(input);
  if (previous && previous.cut === fingerprint) return { state: previous, events: [] };

  const complete = input.complete !== false;
  const aff = affinityOf(input);
  const records = new Map(input.records.map((record) => [record.id, record]));
  const ids = sorted(records.keys());
  const events: NeighborhoodEvent[] = [];
  const pending: NeighborhoodState["pending"] = { splits: {}, joins: {} };
  const witnessesBetween = (a: readonly string[], b: ReadonlySet<string>) =>
    a.flatMap((id) => [...(aff.adj.get(id)?.keys() ?? [])].filter((other) => b.has(other)).flatMap((other) => aff.witnesses.get(pairKey(id, other)) ?? []));

  let groups: Working[];
  if (!previous) {
    groups = seed(ids, aff).map((members) => ({
      id: neighborhoodId(members),
      members,
      lineage: [{ event: "seeded", edition: input.edition, parents: [] }],
      reason: "Seeded from records joined by qualified relations",
    }));
  } else {
    groups = previous.neighborhoods
      .map((group) => ({
        id: group.id,
        members: group.members.filter((id) => records.has(id)),
        lineage: group.lineage,
        reason: group.decision_reason,
      }))
      .filter((group) => group.members.length > 0);
    // New and unplaced records join the group they are most tied to, or seed groups of their own.
    const placed = new Set(groups.flatMap((group) => group.members));
    const loose = ids.filter((id) => !placed.has(id));
    const leftover: string[] = [];
    for (const id of loose) {
      const ties = groups
        .map((group) => ({ group, w: group.members.reduce((total, member) => total + weightOf(aff, id, member), 0) }))
        .filter((tie) => tie.w > 0)
        .sort((a, b) => b.w - a.w || byCodePoint(a.group.id, b.group.id));
      const tie = ties[0];
      if (tie && complete) {
        tie.group.members = sorted([...tie.group.members, id]);
        events.push({ kind: "move", from: [], to: [tie.group.id], members: [id], witnesses: witnessesBetween([id], new Set(tie.group.members)), old_score: null, new_score: round(tie.w), cut: { edition: input.edition, consecutive: 1 } });
      } else leftover.push(id);
    }
    for (const members of complete ? seed(leftover, aff) : []) {
      groups.push({ id: neighborhoodId(members), members, lineage: [{ event: "seeded", edition: input.edition, parents: [] }], reason: "Seeded from records joined by qualified relations" });
    }

    if (complete) {
      // A member tied to nothing in its own group but to another group moves there.
      for (const group of [...groups].sort((a, b) => byCodePoint(a.id, b.id))) {
        for (const id of [...group.members]) {
          const own = group.members.reduce((total, member) => total + (member === id ? 0 : weightOf(aff, id, member)), 0);
          if (own > 0) continue;
          const target = groups
            .filter((other) => other !== group)
            .map((other) => ({ other, w: other.members.reduce((total, member) => total + weightOf(aff, id, member), 0) }))
            .filter((tie) => tie.w > 0)
            .sort((a, b) => b.w - a.w || byCodePoint(a.other.id, b.other.id))[0];
          if (!target) continue;
          group.members = group.members.filter((member) => member !== id);
          target.other.members = sorted([...target.other.members, id]);
          events.push({ kind: "move", from: [group.id], to: [target.other.id], members: [id], witnesses: witnessesBetween([id], new Set(target.other.members)), old_score: 0, new_score: round(target.w), cut: { edition: input.edition, consecutive: 1 } });
        }
      }
      groups = groups.filter((group) => group.members.length > 0);

      // Splits: a weak cut on two consecutive complete cuts.
      const next: Working[] = [];
      for (const group of [...groups].sort((a, b) => byCodePoint(a.id, b.id))) {
        const cut = bestCut(group.members, aff);
        if (!cut || cut.partial || cut.phi > SPLIT_PHI) {
          if (cut) group.reason = `Kept whole: best cut phi ${cut.phi.toFixed(3)} > ${SPLIT_PHI}`;
          next.push(group);
          continue;
        }
        const side = sideKey(cut.side);
        const before = previous.pending.splits[group.id];
        const count = before && before.side === side ? before.count + 1 : 1;
        if (count < CONSECUTIVE_CUTS) {
          pending.splits[group.id] = { side, count };
          group.reason = `Split pending: phi ${cut.phi.toFixed(3)} <= ${SPLIT_PHI} on ${count} of ${CONSECUTIVE_CUTS} cuts`;
          next.push(group);
          continue;
        }
        // The larger child keeps the id; on a tie, the child holding the smallest id.
        const [keep, other] = cut.side.length >= cut.rest.length ? [cut.side, cut.rest] : [cut.rest, cut.side];
        const reason = `Split: phi ${cut.phi.toFixed(3)} <= ${SPLIT_PHI} on ${CONSECUTIVE_CUTS} consecutive cuts`;
        const childId = neighborhoodId(other);
        next.push({ id: group.id, members: keep, lineage: [...group.lineage, { event: "split", edition: input.edition, parents: [group.id] }], reason });
        next.push({ id: childId, members: other, lineage: [{ event: "split", edition: input.edition, parents: [group.id] }], reason });
        events.push({
          kind: "split",
          from: [group.id],
          to: [group.id, childId],
          members: sorted(group.members),
          witnesses: witnessesBetween(keep, new Set(other)),
          old_score: null,
          new_score: cut.phi,
          cut: { edition: input.edition, consecutive: count },
        });
      }
      groups = next;

      // Joins: adjacent groups strongly tied by independent relations, on two consecutive complete cuts.
      const candidates: { a: Working; b: Working; phi: number; pairs: number; key: string }[] = [];
      const ordered = [...groups].sort((a, b) => byCodePoint(a.id, b.id));
      for (let i = 0; i < ordered.length; i += 1) {
        for (let j = i + 1; j < ordered.length; j += 1) {
          const a = ordered[i]!;
          const b = ordered[j]!;
          const bSet = new Set(b.members);
          const cross = crossWeight(aff, a.members, bSet);
          if (cross <= 0) continue;
          const union = new Set([...a.members, ...b.members]);
          const vol = (members: readonly string[]) => members.reduce((total, id) => total + degreeIn(aff, id, union), 0);
          const phi = conductance(cross, vol(a.members), vol(b.members));
          const pairs = independentPairs(a.members, bSet, aff);
          if (phi >= JOIN_PHI && pairs >= JOIN_MIN_PAIRS) candidates.push({ a, b, phi, pairs, key: `${a.id}|${b.id}` });
        }
      }
      candidates.sort((x, y) => y.phi - x.phi || byCodePoint(x.key, y.key));
      const joined = new Set<string>();
      for (const candidate of candidates) {
        const count = (previous.pending.joins[candidate.key] ?? 0) + 1;
        if (count < CONSECUTIVE_CUTS || joined.has(candidate.a.id) || joined.has(candidate.b.id)) {
          pending.joins[candidate.key] = Math.min(count, CONSECUTIVE_CUTS - 1);
          continue;
        }
        const { a, b } = candidate;
        joined.add(a.id);
        joined.add(b.id);
        const members = sorted([...a.members, ...b.members]);
        // The larger parent keeps the id; on a tie, the parent holding the smallest id.
        const keep = a.members.length !== b.members.length ? (a.members.length > b.members.length ? a : b) : a.members[0]! < b.members[0]! ? a : b;
        const reason = `Joined: phi ${candidate.phi.toFixed(3)} >= ${JOIN_PHI} with ${candidate.pairs} independent pairs on ${CONSECUTIVE_CUTS} consecutive cuts`;
        events.push({
          kind: "join",
          from: sorted([a.id, b.id]),
          to: [keep.id],
          members,
          witnesses: witnessesBetween(a.members, new Set(b.members)),
          old_score: null,
          new_score: candidate.phi,
          cut: { edition: input.edition, consecutive: count },
        });
        groups = groups.filter((group) => group !== a && group !== b);
        groups.push({ id: keep.id, members, lineage: [...keep.lineage, { event: "join", edition: input.edition, parents: sorted([a.id, b.id]) }], reason });
      }
    } else {
      for (const group of groups) group.reason = "Unchanged: this cut is partial, so no split, join or move";
    }
  }

  const groupOf = new Map<string, string>();
  for (const group of groups) for (const id of group.members) groupOf.set(id, group.id);
  const neighborhoods: Neighborhood[] = groups
    .map((group): Neighborhood => {
      const within = new Set(group.members);
      let internal = 0;
      let boundary = 0;
      const bridges: Bridge[] = [];
      for (const id of group.members) {
        for (const [other, w] of aff.adj.get(id) ?? []) {
          if (within.has(other)) {
            if (byCodePoint(id, other) < 0) internal += w;
          } else {
            boundary += w;
            bridges.push({ from: id, to: other, weight: w, neighborhood: groupOf.get(other) ?? null });
          }
        }
      }
      const refs = group.members.map((id) => records.get(id)!.ref);
      return {
        id: group.id,
        edition: input.edition,
        members: sorted(group.members),
        member_refs: sorted(refs),
        domain_facets: sorted(new Set(group.members.flatMap((id) => records.get(id)?.facets ?? []))),
        internal_weight: round(internal),
        boundary_weight: round(boundary),
        lineage: group.lineage,
        qualified_bridges: bridges.sort((x, y) => byCodePoint(x.from, y.from) || byCodePoint(x.to, y.to)),
        decision_reason: group.reason,
        coverage: { members: group.members.length, versioned: refs.filter((ref) => ref.includes("@")).length, partial: !complete },
      };
    })
    .sort((a, b) => byCodePoint(a.members[0]!, b.members[0]!));

  return {
    state: {
      profile: NEIGHBORHOOD_PROFILE,
      edition: input.edition,
      cut: fingerprint,
      neighborhoods,
      unplaced: ids.filter((id) => !groupOf.has(id)),
      pending: complete ? pending : (previous?.pending ?? pending),
      partial: !complete,
    },
    events,
  };
}

/** The neighbourhood holding a native id, or null when it is unplaced. */
export function neighborhoodOf(state: NeighborhoodState, id: string): Neighborhood | null {
  return state.neighborhoods.find((group) => group.members.includes(id)) ?? null;
}
