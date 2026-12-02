// What has actually been verified about each piece the diagram draws, and what
// has not.
//
// Evidence comes from two places: the test run the diagram carries (passed or
// failed, per entity) and dated walks of the running product (each route or
// interaction it passed, failed, timed out on, never read, or never
// exercised). A piece with no evidence at all is `unknown`, never green: no
// signal is not a pass. A piece with passing evidence and an open gap (a route
// the walk never read, an interaction it only emulated) is `partial`, and the
// gap stays named wherever the piece is shown, at every zoom.

import type { CodeWalk, WalkOutcome } from "./section";

export const VERIFICATION_STATES = ["verified", "partial", "failing", "unknown"] as const;
export type VerificationState = (typeof VERIFICATION_STATES)[number];

export type GapKind = "unread" | "unexercised";

/** One reading that bears on a piece. */
export type VerificationEvidence = {
  source: "tests" | "walk";
  outcome: WalkOutcome;
  /** What was read, in words: "Tests", "Walk 2026-11-24: / at base, reduced motion". */
  label: string;
  count: number;
};

/** Something a walk left open: a route it never read, an interaction it never really exercised. */
export type EvidenceGap = {
  kind: GapKind;
  /** The walk result it comes from. */
  id: string;
  walk: string;
  date: string;
  /** The route or interaction left open. */
  what: string;
  note?: string;
  /** The diagram entity that serves it; null when the walk names no mapped source. */
  entity: string | null;
};

export type PieceVerification = {
  state: VerificationState;
  evidence: VerificationEvidence[];
  gaps: EvidenceGap[];
};

export const UNKNOWN_VERIFICATION: PieceVerification = Object.freeze({ state: "unknown", evidence: [], gaps: [] }) as PieceVerification;

export const VERIFICATION_WORDS: Record<VerificationState, string> = {
  verified: "Verified",
  partial: "Partly verified",
  failing: "Failing",
  unknown: "Unknown",
};

export const GAP_WORDS: Record<GapKind, string> = {
  unread: "Unread route",
  unexercised: "Unexercised interaction",
};

export type VerificationInput = {
  /** Every entity the diagram draws. */
  entities: readonly string[];
  /** The diagram's test run, per entity: "passed", "failed", or nothing. */
  testStatusFor: (entity: string) => string | undefined;
  walks: readonly CodeWalk[];
  /** The entity a walk result's subject (an asset id or an entity id) is drawn as. */
  entityOf: (subject: string) => string | undefined;
};

function stateOf(evidence: readonly VerificationEvidence[], gaps: readonly EvidenceGap[]): VerificationState {
  if (evidence.some((item) => item.outcome === "failed")) return "failing";
  if (!evidence.some((item) => item.outcome === "passed")) return "unknown";
  return gaps.length > 0 ? "partial" : "verified";
}

function resultLabel(walk: CodeWalk, parts: readonly (string | undefined)[]): string {
  const said = parts.filter((part): part is string => !!part);
  return `${walk.title} ${walk.date}${said.length > 0 ? `: ${said.join(", ")}` : ""}`;
}

export type CodeVerification = {
  byEntity: ReadonlyMap<string, PieceVerification>;
  /** Every gap every walk left open, mapped or not, in walk order. */
  gaps: readonly EvidenceGap[];
};

/** Join the test run and the dated walks into one verification reading per entity. */
export function codeVerification(input: VerificationInput): CodeVerification {
  const evidence = new Map<string, VerificationEvidence[]>();
  const gapsOf = new Map<string, EvidenceGap[]>();
  const allGaps: EvidenceGap[] = [];
  const add = <T>(map: Map<string, T[]>, entity: string, item: T) => map.set(entity, [...(map.get(entity) ?? []), item]);

  for (const entity of input.entities) {
    const status = input.testStatusFor(entity);
    if (status === "passed" || status === "failed") add(evidence, entity, { source: "tests", outcome: status, label: "Tests", count: 1 });
  }
  for (const walk of input.walks) {
    for (const result of walk.results) {
      const entity = input.entityOf(result.subject) ?? null;
      if (result.outcome === "unread" || result.outcome === "unexercised") {
        const gap: EvidenceGap = {
          kind: result.outcome,
          id: result.id,
          walk: walk.id,
          date: walk.date,
          what: (result.outcome === "unread" ? result.route : result.interaction) ?? result.route ?? result.interaction ?? result.subject,
          ...(result.note ? { note: result.note } : {}),
          entity,
        };
        allGaps.push(gap);
        if (entity) add(gapsOf, entity, gap);
        continue;
      }
      if (!entity) continue;
      add(evidence, entity, {
        source: "walk",
        outcome: result.outcome,
        label: resultLabel(walk, [result.route, result.interaction, result.viewport, result.motion]),
        count: result.count,
      });
    }
  }

  const byEntity = new Map<string, PieceVerification>();
  for (const entity of new Set([...input.entities, ...evidence.keys(), ...gapsOf.keys()])) {
    const own = evidence.get(entity) ?? [];
    const gaps = gapsOf.get(entity) ?? [];
    byEntity.set(entity, { state: stateOf(own, gaps), evidence: own, gaps });
  }
  return { byEntity, gaps: allGaps };
}

/** The reading for one entity; unknown when nothing was read. */
export function verificationOf(verification: CodeVerification | null | undefined, entity: string): PieceVerification {
  return verification?.byEntity.get(entity) ?? UNKNOWN_VERIFICATION;
}

export type VerificationCounts = Record<VerificationState, number> & { unread: number; unexercised: number };

/** How a set of pieces stands: each state counted, and every gap left open in them. */
export function countVerification(verification: CodeVerification | null | undefined, entities: Iterable<string>): VerificationCounts {
  const counts: VerificationCounts = { verified: 0, partial: 0, failing: 0, unknown: 0, unread: 0, unexercised: 0 };
  for (const entity of entities) {
    const piece = verificationOf(verification, entity);
    counts[piece.state] += 1;
    for (const gap of piece.gaps) counts[gap.kind] += 1;
  }
  return counts;
}

/** A set's verification in a few words: "2 verified · 1 partly · 4 unknown · 1 unread route · 1 unexercised". */
export function verificationWords(counts: VerificationCounts): string {
  const parts = [
    counts.verified ? `${counts.verified} verified` : null,
    counts.partial ? `${counts.partial} partly` : null,
    counts.failing ? `${counts.failing} failing` : null,
    counts.unknown ? `${counts.unknown} unknown` : null,
    counts.unread ? `${counts.unread} unread route${counts.unread === 1 ? "" : "s"}` : null,
    counts.unexercised ? `${counts.unexercised} unexercised` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : "Nothing to verify";
}

/** One walk's distinct outcomes, kept apart: passes, failures, timeouts and the gaps it left. */
export type WalkSummary = {
  id: string;
  title: string;
  date: string;
  commit?: string;
  passed: number;
  failed: number;
  timeouts: number;
  gaps: EvidenceGap[];
};

export function walkSummaries(walks: readonly CodeWalk[], verification: CodeVerification): WalkSummary[] {
  return walks.map((walk) => {
    const sum = (outcome: WalkOutcome) =>
      walk.results.filter((result) => result.outcome === outcome).reduce((total, result) => total + result.count, 0);
    return {
      id: walk.id,
      title: walk.title,
      date: walk.date,
      ...(walk.commit ? { commit: walk.commit } : {}),
      passed: sum("passed"),
      failed: sum("failed"),
      timeouts: sum("timeout"),
      gaps: verification.gaps.filter((gap) => gap.walk === walk.id),
    };
  });
}
