// The Code domain's extension of the Latvor canvas.
//
// The general Latvor canvas lets each domain contribute its own objects, hover
// cards, asset browsers and intent actions through one declarative contract,
// `domain-canvas-extension/1`. This module carries the structural types of that
// contract and the Code domain's provider: engineers browse the code itself
// (structure, algorithms, capabilities, hotspots and technical debt) and the
// large changes and new features trending now, and ask about any of them through
// the floating intent bar. Everything here is plain data with no DOM, storage,
// network or clock access, so a host can validate the provider before mounting it.

export const DOMAIN_CANVAS_EXTENSION_PROFILE = "domain-canvas-extension/1";

export type CardTone = "neutral" | "keep" | "attention";

export type ObjectState = "moving" | "steady" | "waiting" | "stuck" | "new" | "unknown";

export interface HoverCardField {
  label: string;
  value: string;
  tone?: CardTone;
}

export interface TrendPoint {
  at: string;
  value: number;
}

export interface TrendSeries {
  metric: string;
  unit: string;
  points: readonly TrendPoint[];
}

/** Rising, falling or flat, from the first reading to the last; undefined below two readings. */
export function trendWord(series: TrendSeries | undefined): string | undefined {
  const points = series?.points ?? [];
  if (points.length < 2) return undefined;
  const delta = (points[points.length - 1]?.value ?? 0) - (points[0]?.value ?? 0);
  return delta > 0 ? "Rising" : delta < 0 ? "Falling" : "Flat";
}

/** A card is a glance, not a page. */
export const MAX_CARD_FIELDS = 6;
export const MAX_CARD_ACTIONS = 3;

/** The card an object shows on hover and on keyboard focus. */
export interface HoverCardSpec {
  title: string;
  /** What kind of thing this is, in a word or two ("Hotspot"). */
  kindLabel: string;
  summary?: string;
  fields: readonly HoverCardField[];
  /** Intent action ids the card offers; each pre-fills the floating intent bar. */
  actions: readonly string[];
  trend?: TrendSeries;
}

export interface CanvasLink {
  to: string;
  relation: string;
}

/**
 * One object on the canvas. `id` is opaque and never drawn; `title` is what the
 * reader sees; `kind` is namespaced by the declaring domain ("code.hotspot").
 */
export interface CanvasObjectDescriptor {
  id: string;
  domain: string;
  kind: string;
  title: string;
  workspace: string;
  goal?: string;
  state: ObjectState;
  hover: HoverCardSpec;
  links?: readonly CanvasLink[];
}

export interface CanvasObjectKindSpec {
  kind: string;
  title: string;
  glyph: string;
  hoverFields: readonly string[];
  defaultAction?: string;
}

/** A browsable reading of a domain's objects, opened on the canvas. */
export interface AssetBrowserView {
  id: string;
  title: string;
  glyph: string;
  objectKinds: readonly string[];
  groupBy?: string;
  sortBy?: string;
  chart: "none" | "trend";
}

/** `prompt` is a template: `{title}` becomes the object's title. */
export interface IntentAction {
  id: string;
  title: string;
  appliesTo: readonly string[];
  prompt: string;
}

export interface DomainCanvasExtension {
  profile: typeof DOMAIN_CANVAS_EXTENSION_PROFILE;
  domain: string;
  title: string;
  version: string;
  objectKinds: readonly CanvasObjectKindSpec[];
  assetBrowsers: readonly AssetBrowserView[];
  intentActions: readonly IntentAction[];
}

// ------------------------------------------------------------------ code provider

export const CODE_DOMAIN = "code";

export const CODE_ASSET_KINDS = [
  "code.module",
  "code.algorithm",
  "code.capability",
  "code.hotspot",
  "code.debt",
] as const;
export type CodeAssetKind = (typeof CODE_ASSET_KINDS)[number];
export const CODE_FEATURE_TREND_KIND = "code.feature-trend";
export type CodeObjectKind = CodeAssetKind | typeof CODE_FEATURE_TREND_KIND;

export const CODE_HOVER_FIELDS: Record<CodeObjectKind, readonly string[]> = {
  "code.module": ["Now", "Path", "Fan in", "Fan out", "Owners", "Last change"],
  "code.algorithm": ["Now", "Path", "Symbol", "Complexity", "Last change"],
  "code.capability": ["Now", "Maturity", "Tests", "Last change"],
  "code.hotspot": ["Now", "Path", "Churn, 30 days", "Complexity", "Owners"],
  "code.debt": ["Now", "Path", "Debt score", "Trend", "Owners"],
  "code.feature-trend": ["First seen", "Files changed", "Lines", "Assets"],
};

const SECOND_ACTION: Partial<Record<string, string>> = {
  "code.algorithm": "code-explain-algorithm",
  "code.capability": "code-trace-capability",
  "code.hotspot": "code-plan-paydown",
  "code.debt": "code-plan-paydown",
  "code.feature-trend": "code-review-change",
};

const INTENT_ACTIONS: readonly IntentAction[] = [
  {
    id: "code-ask",
    title: "Ask about this",
    appliesTo: [...CODE_ASSET_KINDS, CODE_FEATURE_TREND_KIND],
    prompt: "What should I know about {title}?",
  },
  {
    id: "code-explain-algorithm",
    title: "Explain the algorithm",
    appliesTo: ["code.algorithm"],
    prompt: "Explain how {title} works and where it is called.",
  },
  {
    id: "code-trace-capability",
    title: "Trace the capability",
    appliesTo: ["code.capability"],
    prompt: "Which modules and tests carry {title}, and how proven is it?",
  },
  {
    id: "code-plan-paydown",
    title: "Plan the paydown",
    appliesTo: ["code.debt", "code.hotspot"],
    prompt: "Plan how to pay down the debt in {title}, smallest safe step first.",
  },
  {
    id: "code-review-change",
    title: "Review this change",
    appliesTo: [CODE_FEATURE_TREND_KIND],
    prompt: "Summarise what {title} changed and what it puts at risk.",
  },
];

function kindSpec(kind: CodeObjectKind, title: string, glyph: string): CanvasObjectKindSpec {
  return {
    kind,
    title,
    glyph,
    hoverFields: CODE_HOVER_FIELDS[kind],
    defaultAction: SECOND_ACTION[kind] ?? "code-ask",
  };
}

export const CODE_CANVAS_EXTENSION: DomainCanvasExtension = {
  profile: DOMAIN_CANVAS_EXTENSION_PROFILE,
  domain: CODE_DOMAIN,
  title: "Code",
  version: "1",
  objectKinds: [
    kindSpec("code.module", "Module", "▣"),
    kindSpec("code.algorithm", "Algorithm", "∿"),
    kindSpec("code.capability", "Capability", "◈"),
    kindSpec("code.hotspot", "Hotspot", "✺"),
    kindSpec("code.debt", "Technical debt", "▼"),
    kindSpec(CODE_FEATURE_TREND_KIND, "Trending change", "↗"),
  ],
  assetBrowsers: [
    { id: "code-structure", title: "Structure", glyph: "▣", objectKinds: ["code.module"], groupBy: "path", chart: "none" },
    { id: "code-algorithms", title: "Algorithms", glyph: "∿", objectKinds: ["code.algorithm"], sortBy: "complexity", chart: "none" },
    { id: "code-capabilities", title: "Capabilities", glyph: "◈", objectKinds: ["code.capability"], groupBy: "maturity", chart: "none" },
    { id: "code-hotspots", title: "Hotspots", glyph: "✺", objectKinds: ["code.hotspot"], sortBy: "churn", chart: "none" },
    { id: "code-debt", title: "Debt trend", glyph: "▼", objectKinds: ["code.debt"], chart: "trend" },
    { id: "code-trending", title: "Trending changes", glyph: "↗", objectKinds: [CODE_FEATURE_TREND_KIND], sortBy: "lines", chart: "trend" },
  ],
  intentActions: INTENT_ACTIONS,
};

export function kindSpecFor(kind: string): CanvasObjectKindSpec | undefined {
  return CODE_CANVAS_EXTENSION.objectKinds.find((spec) => spec.kind === kind);
}

/** The ask action first, then the kind's own action. */
export function actionsFor(kind: string): string[] {
  const second = SECOND_ACTION[kind];
  return second ? ["code-ask", second] : ["code-ask"];
}

export function intentAction(id: string): IntentAction | undefined {
  return CODE_CANVAS_EXTENSION.intentActions.find((action) => action.id === id);
}

/**
 * The words the floating intent bar opens with when a reader picks an action on
 * an object. The question names the object by its title, never by its id.
 */
export function askOnObject(action: IntentAction, object: CanvasObjectDescriptor): string {
  return action.prompt.replaceAll("{title}", object.title);
}

/** Problems that would stop a host from mounting an extension; empty when sound. */
export function extensionProblems(extension: DomainCanvasExtension): string[] {
  const problems: string[] = [];
  const kinds = new Set(extension.objectKinds.map((spec) => spec.kind));
  const actions = new Set(extension.intentActions.map((action) => action.id));
  if (extension.profile !== DOMAIN_CANVAS_EXTENSION_PROFILE) problems.push("profile");
  if (kinds.size !== extension.objectKinds.length) problems.push("duplicate object kind");
  for (const spec of extension.objectKinds) {
    if (!spec.kind.startsWith(`${extension.domain}.`)) problems.push(`unscoped kind ${spec.kind}`);
    if (spec.hoverFields.length > MAX_CARD_FIELDS) problems.push(`too many fields on ${spec.kind}`);
    if (spec.defaultAction && !actions.has(spec.defaultAction)) problems.push(`unknown action on ${spec.kind}`);
  }
  for (const view of extension.assetBrowsers) {
    for (const kind of view.objectKinds) {
      if (!kinds.has(kind)) problems.push(`browser ${view.id} reads unknown kind ${kind}`);
    }
  }
  for (const action of extension.intentActions) {
    if (!action.prompt.includes("{title}")) problems.push(`action ${action.id} does not name its object`);
    for (const kind of action.appliesTo) {
      if (!kinds.has(kind)) problems.push(`action ${action.id} applies to unknown kind ${kind}`);
    }
  }
  return problems;
}
