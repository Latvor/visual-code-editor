// Client-side view of a `graph-health-classification/1` report, the output of
// the semantic-profiler `gh13-rules` classifier. The editor only reads labels
// the classifier already decided; fan-out and payload bytes arrive as
// rank-only inspection data and are never turned back into a label here.

export const GRAPH_HEALTH_FORMAT = "graph-health-classification/1";

export const GRAPH_HEALTH_LABELS = [
  "protected",
  "evidence_anchor",
  "inactive",
  "review",
  "hollow_file_pointer",
  "giant_research_report",
  "god_node",
  "composed_hub",
  "atomic",
] as const;

export type GraphHealthLabel = (typeof GRAPH_HEALTH_LABELS)[number];

export type GraphHealthScope = {
  namespace: string;
  record_id: string;
  revision: number;
  sha256: string;
};

export type GraphHealthAbstention = {
  reason: string;
  missing: string[];
};

/** Rule operands; `null` marks a caller judgment the classifier did not know. */
export type GraphHealthOperands = Record<string, boolean | number | null>;

export type GraphHealthWitnessLocation = {
  unit: string;
  role: string;
  witness: { field: string; span?: [number, number] };
  excerpt?: string;
  discriminating_change?: string | null;
};

export type GraphHealthInspection = {
  fan_out: number;
  payload_bytes: number;
  rank_only: boolean;
};

export type GraphHealthClassification = {
  scope: GraphHealthScope;
  kind: string;
  population: string;
  /** Kept as the raw string so an unknown future label still renders as review. */
  label: string;
  abstention: GraphHealthAbstention | null;
  secondary: string[];
  operands: GraphHealthOperands;
  witness_locations: GraphHealthWitnessLocation[];
  inspection: GraphHealthInspection;
  write_guard: string;
};

export type GraphHealthReport = {
  format: typeof GRAPH_HEALTH_FORMAT;
  rule_edition: string;
  nodes: GraphHealthClassification[];
};

/**
 * Diagram payload section. `bindings` maps a diagram entity id to the
 * classified record (`record_id` or `namespace/record_id`) when they differ;
 * an unbound entity is looked up by its own id.
 */
export type DiagramGraphHealth = {
  report: GraphHealthReport;
  bindings?: Record<string, string>;
};

export type GraphHealthIndex = {
  ruleEdition: string;
  size: number;
  classificationFor: (entityId: string) => GraphHealthClassification | undefined;
};

export const EMPTY_GRAPH_HEALTH_INDEX: GraphHealthIndex = {
  ruleEdition: "",
  size: 0,
  classificationFor: () => undefined,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(isText) : [];
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function readScope(value: unknown): GraphHealthScope | null {
  if (!isRecord(value)) return null;
  const { namespace, record_id, revision, sha256 } = value;
  if (!isText(namespace) || !isText(record_id) || !isText(sha256)) return null;
  if (typeof revision !== "number" || !Number.isInteger(revision)) return null;
  return { namespace, record_id, revision, sha256 };
}

function readAbstention(value: unknown): GraphHealthAbstention | null {
  if (!isRecord(value) || !isText(value.reason)) return null;
  return { reason: value.reason, missing: strings(value.missing) };
}

function readOperands(value: unknown): GraphHealthOperands {
  const operands: GraphHealthOperands = {};
  if (!isRecord(value)) return operands;
  for (const [name, operand] of Object.entries(value)) {
    if (operand === null || typeof operand === "boolean" || typeof operand === "number") {
      operands[name] = operand;
    }
  }
  return operands;
}

function readWitness(value: unknown): GraphHealthWitnessLocation | null {
  if (!isRecord(value) || !isText(value.unit) || !isRecord(value.witness)) return null;
  const { field, span } = value.witness;
  if (!isText(field)) return null;
  const location: GraphHealthWitnessLocation = {
    unit: value.unit,
    role: isText(value.role) ? value.role : "unknown",
    witness: { field },
  };
  if (Array.isArray(span) && span.length === 2 && span.every((n) => Number.isInteger(n))) {
    location.witness.span = [span[0], span[1]];
  }
  if (typeof value.excerpt === "string") location.excerpt = value.excerpt;
  if (isText(value.discriminating_change)) {
    location.discriminating_change = value.discriminating_change;
  }
  return location;
}

function readClassification(value: unknown): GraphHealthClassification | null {
  if (!isRecord(value)) return null;
  const scope = readScope(value.scope);
  if (!scope || !isText(value.label) || !isText(value.kind)) return null;
  const inspection = isRecord(value.inspection) ? value.inspection : {};
  return {
    scope,
    kind: value.kind,
    population: isText(value.population) ? value.population : "active",
    label: value.label,
    abstention: readAbstention(value.abstention),
    secondary: strings(value.secondary),
    operands: readOperands(value.operands),
    witness_locations: Array.isArray(value.witness_locations)
      ? value.witness_locations
          .map(readWitness)
          .filter((w): w is GraphHealthWitnessLocation => w !== null)
      : [],
    inspection: {
      fan_out: count(inspection.fan_out),
      payload_bytes: count(inspection.payload_bytes),
      rank_only: true,
    },
    write_guard: isText(value.write_guard) ? value.write_guard : "mutable_source",
  };
}

/**
 * Index a diagram health section by entity id. A report in another format
 * yields an empty index; a malformed node is skipped rather than guessed at.
 * A bare record id shared by records in two namespaces resolves only through
 * its namespaced form.
 */
export function indexGraphHealth(section: unknown): GraphHealthIndex {
  if (!isRecord(section) || !isRecord(section.report)) return EMPTY_GRAPH_HEALTH_INDEX;
  const report = section.report;
  if (report.format !== GRAPH_HEALTH_FORMAT || !Array.isArray(report.nodes)) {
    return EMPTY_GRAPH_HEALTH_INDEX;
  }

  const byRecord = new Map<string, GraphHealthClassification>();
  const ambiguous = new Set<string>();
  for (const raw of report.nodes) {
    const node = readClassification(raw);
    if (!node) continue;
    const { namespace, record_id } = node.scope;
    byRecord.set(`${namespace}/${record_id}`, node);
    if (byRecord.has(record_id) || ambiguous.has(record_id)) {
      byRecord.delete(record_id);
      ambiguous.add(record_id);
    } else {
      byRecord.set(record_id, node);
    }
  }

  const bindings = isRecord(section.bindings) ? section.bindings : {};
  const classificationFor = (entityId: string) => {
    const bound = bindings[entityId];
    return byRecord.get(isText(bound) ? bound : entityId);
  };
  const size = new Set(byRecord.values()).size;
  if (size === 0) return EMPTY_GRAPH_HEALTH_INDEX;

  return {
    ruleEdition: isText(report.rule_edition) ? report.rule_edition : "",
    size,
    classificationFor,
  };
}
