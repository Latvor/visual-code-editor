/**
 * Shapes of the island layout and the coast geometry shared by every drawing of the field.
 * Free of imports, so views can use it directly alongside the layout that fills it.
 */
export interface RingLayout {
  /** Outer radius of the ring before the coast wobble. */
  r: number;
  waveId: string;
  nodeId: string | null;
  gained: number;
}

export interface IslandLayout {
  id: string;
  goalId: string | null;
  title: string;
  x: number;
  y: number;
  r: number;
  seed: number;
  rings: RingLayout[];
  usable: number;
  /** True when this goal's results could not be read and its interior is drawn as unknown. */
  unreadResults: boolean;
}

export type Place = "centre" | "coast" | "land" | "beyond" | "ring";

export interface MarkLayout {
  id: string;
  x: number;
  y: number;
  angle: number;
  island: string;
  place: Place;
}

export interface UnknownLayout {
  id: string;
  title: string;
  reason: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FieldLayout {
  islands: IslandLayout[];
  marks: Map<string, MarkLayout>;
  unknowns: UnknownLayout[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 6283) / 1000;
}

/** The coast's gentle wobble, shared by the drawing and by marks that sit on the coast. */
export function wobble(angle: number, seed: number): number {
  return (
    1 +
    0.05 * Math.sin(3 * angle + seed) +
    0.035 * Math.sin(5 * angle + 2 * seed) +
    0.02 * Math.sin(8 * angle + seed * 3)
  );
}

export function blobPath(cx: number, cy: number, r: number, seed: number, steps = 64): string {
  let path = "";
  for (let index = 0; index <= steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2;
    const radius = r * wobble(angle, seed);
    path += `${index ? "L" : "M"}${(cx + radius * Math.cos(angle)).toFixed(1)},${(cy + radius * Math.sin(angle)).toFixed(1)}`;
  }
  return `${path}Z`;
}

export function arcPath(
  cx: number,
  cy: number,
  r: number,
  seed: number,
  from: number,
  to: number,
  steps = 12,
): string {
  let path = "";
  for (let index = 0; index <= steps; index += 1) {
    const angle = from + ((to - from) * index) / steps;
    const radius = r * wobble(angle, seed);
    path += `${index ? "L" : "M"}${(cx + radius * Math.cos(angle)).toFixed(1)},${(cy + radius * Math.sin(angle)).toFixed(1)}`;
  }
  return path;
}
