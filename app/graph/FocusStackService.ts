import { createSignal, type Accessor } from "solid-js";

import type { AnchorStatus, Modality, Rung } from "../lib/artifact-zoom/rungs";
import { cloneCameraState, type CameraState } from "../lib/artifact-zoom/zoomTrail";

export type FocusFrame = {
  scenarioId: string;
  title: string;
  parentScenarioId: string | null;
  parentBeatIndex: number;
  resumeBeatIndex: number;
  entryNodeId: string;
  exitNodeId?: string;
  rung?: Rung;
  modality?: Modality;
  cut?: string;
  status?: AnchorStatus;
  camera?: CameraState;
  elementId?: string | null;
  binding?: string | null;
};

export type FocusBreadcrumb = {
  scenarioId: string;
  title: string;
  rung: Rung;
  rungChip: Rung;
  modality: Modality;
  cut: string | null;
  status: AnchorStatus;
  camera: CameraState | null;
  elementId: string | null;
  binding: string | null;
};

export const MAX_DEPTH = 8;

function cloneFrame(frame: FocusFrame): FocusFrame {
  return {
    ...frame,
    camera: frame.camera ? cloneCameraState(frame.camera) : undefined,
  };
}

export function createFocusStackService() {
  const [stack, setStack] = createSignal<FocusFrame[]>([]);

  function current(): FocusFrame | null {
    const s = stack();
    return s.length > 0 ? cloneFrame(s[s.length - 1]) : null;
  }

  function depth(): number {
    return stack().length;
  }

  function pushChild(frame: FocusFrame): boolean {
    if (depth() >= MAX_DEPTH) return false;
    setStack((prev) => [...prev, cloneFrame(frame)]);
    return true;
  }

  function pop(): FocusFrame | null {
    const s = stack();
    if (s.length === 0) return null;
    const popped = cloneFrame(s[s.length - 1]);
    setStack((prev) => prev.slice(0, -1));
    return popped;
  }

  function jumpTo(index: number): FocusFrame | null {
    const s = stack();
    if (index < 0 || index >= s.length) return null;
    const target = cloneFrame(s[index]);
    setStack((prev) => prev.slice(0, index + 1));
    return target;
  }

  function clear() {
    setStack([]);
  }

  const breadcrumbs: Accessor<FocusBreadcrumb[]> = () =>
    stack().map((frame) => {
      const rung: Rung = frame.rung ?? "Z1";
      return {
        scenarioId: frame.scenarioId,
        title: frame.title,
        rung,
        rungChip: rung,
        modality: frame.modality ?? "code",
        cut: frame.cut ?? null,
        status: frame.status ?? "exact",
        camera: frame.camera ? cloneCameraState(frame.camera) : null,
        elementId: frame.elementId ?? frame.entryNodeId ?? null,
        binding: frame.binding ?? null,
      };
    });

  return { stack, current, depth, pushChild, pop, jumpTo, clear, breadcrumbs };
}

export type FocusStackServiceType = ReturnType<typeof createFocusStackService>;
