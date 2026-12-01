import {
  GRAPH_HEALTH_LABELS,
  type GraphHealthClassification,
  type GraphHealthLabel,
} from "../lib/graph-health";

/**
 * calm: structure is healthy (composed hub, atomic).
 * decompose: the classifier asks for typed children (god node, giant
 *   research report, hollow file pointer). Amber, never red: it is a
 *   structural finding, not a failure.
 * neutral: the classifier abstained or the edition is inactive.
 * protected: an immutable receipt or measured evidence anchor.
 */
export type HealthTone = "calm" | "decompose" | "neutral" | "protected";

export type HealthGlyphKind =
  | "hub"
  | "atom"
  | "stack"
  | "report"
  | "pointer"
  | "question"
  | "lock"
  | "anchor"
  | "archive";

export type HealthEncoding = {
  label: GraphHealthLabel;
  tone: HealthTone;
  glyph: HealthGlyphKind;
  title: string;
  sentence: string;
};

const ENCODINGS: Record<GraphHealthLabel, Omit<HealthEncoding, "label">> = {
  composed_hub: {
    tone: "calm",
    glyph: "hub",
    title: "Composed hub",
    sentence: "Lean container whose typed children cover every unit; its fan-out is healthy.",
  },
  atomic: {
    tone: "calm",
    glyph: "atom",
    title: "Atomic",
    sentence: "One scoped judgment with its warrant; nothing left to decompose.",
  },
  god_node: {
    tone: "decompose",
    glyph: "stack",
    title: "God node",
    sentence: "Design or prediction node carrying two or more uncovered units; split them into typed children.",
  },
  giant_research_report: {
    tone: "decompose",
    glyph: "report",
    title: "Giant research report",
    sentence: "Research payload holding uncovered inferential and grounding units; publish them as atomic claims.",
  },
  hollow_file_pointer: {
    tone: "decompose",
    glyph: "pointer",
    title: "Hollow file pointer",
    sentence: "Delegates its answer to an external locator with no local units or semantic children.",
  },
  review: {
    tone: "neutral",
    glyph: "question",
    title: "Needs review",
    sentence: "The classifier abstained: a required judgment or witness is unknown.",
  },
  inactive: {
    tone: "neutral",
    glyph: "archive",
    title: "Inactive edition",
    sentence: "Outside the active population; its payload is archive cost only.",
  },
  protected: {
    tone: "protected",
    glyph: "lock",
    title: "Protected receipt",
    sentence: "Signed receipt with an immutable source edition; structural cases are secondary.",
  },
  evidence_anchor: {
    tone: "protected",
    glyph: "anchor",
    title: "Evidence anchor",
    sentence: "Measured evidence with a verifiable source identity, used directly.",
  },
};

const KNOWN = new Set<string>(GRAPH_HEALTH_LABELS);

function isKnownLabel(label: string): label is GraphHealthLabel {
  return KNOWN.has(label);
}

/** Unknown labels render as neutral review rather than as a guessed case. */
export function healthEncoding(label: string): HealthEncoding {
  const known = isKnownLabel(label) ? label : "review";
  return { label: known, ...ENCODINGS[known] };
}

/** What NodeLayer needs while the overlay is on; absent when it is off. */
export type HealthOverlayBinding = {
  classificationFor: (entityId: string) => GraphHealthClassification | undefined;
  inspectedId: () => string | null;
  onInspect: (entityId: string, entityLabel: string) => void;
};
