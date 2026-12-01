import type { HealthGlyphKind } from "./health-overlay";

// Non-colour shape per structural label, drawn as SVG so the badge never
// depends on font glyph coverage (see ControlIcon for the same rationale).
type Geometry = { d: string; fill: "currentColor" | "none" };

const GEOMETRY: Record<HealthGlyphKind, Geometry> = {
  // Centre with three spokes: a container that routes to its children.
  hub: { d: "M5 5 L5 1.5 M5 5 L1.8 7.6 M5 5 L8.2 7.6 M4 5 A1 1 0 1 0 6 5 A1 1 0 1 0 4 5", fill: "none" },
  // One solid unit.
  atom: { d: "M2.6 5 A2.4 2.4 0 1 0 7.4 5 A2.4 2.4 0 1 0 2.6 5 Z", fill: "currentColor" },
  // Units piled into one node.
  stack: { d: "M1.5 2.5 L8.5 2.5 M1.5 5 L8.5 5 M1.5 7.5 L8.5 7.5", fill: "none" },
  // A long page with a folded corner.
  report: { d: "M2.2 1 L6.4 1 L7.8 2.4 L7.8 9 L2.2 9 Z M3.6 4.4 L6.4 4.4 M3.6 6.4 L6.4 6.4", fill: "none" },
  // An arrow leaving its box: the answer lives elsewhere.
  pointer: { d: "M4.2 2 L2 2 L2 8 L8 8 L8 5.8 M5 5 L8.5 1.5 M6 1.5 L8.5 1.5 L8.5 4", fill: "none" },
  question: { d: "M3.4 3.6 C3.4 1.4 6.6 1.4 6.6 3.4 C6.6 4.8 5 4.9 5 6.4 M5 8 L5 8.6", fill: "none" },
  lock: { d: "M3.2 4.6 L3.2 3.2 C3.2 1.2 6.8 1.2 6.8 3.2 L6.8 4.6 M2 4.6 L8 4.6 L8 9 L2 9 Z", fill: "none" },
  anchor: { d: "M5 1.6 L5 8.6 M3 3.6 L7 3.6 M1.6 6.2 C2.2 8.8 7.8 8.8 8.4 6.2", fill: "none" },
  archive: { d: "M1.5 2 L8.5 2 L8.5 4 L1.5 4 Z M2.5 4 L2.5 8.6 L7.5 8.6 L7.5 4 M4 5.8 L6 5.8", fill: "none" },
};

export function HealthGlyph(props: { kind: HealthGlyphKind; size?: number }) {
  const size = () => props.size ?? 10;
  const geom = () => GEOMETRY[props.kind];
  return (
    <svg
      class="health-glyph"
      data-glyph={props.kind}
      width={size()}
      height={size()}
      viewBox="0 0 10 10"
      aria-hidden="true"
    >
      <path
        d={geom().d}
        fill={geom().fill}
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}
