// Bridges the diagram payload to the Code canvas model: what the live diagram
// says right now about each entity (tests, the current diff, Graph Health labels
// and the code blocks behind it), joined with the measured code assets.

import type { DiagramData, DiffStatusMap } from "../diagram-elements";
import {
  buildCodeCanvas,
  readCodeCanvas,
  type CodeCanvasModel,
  type CodeCanvasSection,
  type LiveDiagramState,
} from "./model";

export { readCodeCanvas, type CodeCanvasModel, type CodeCanvasSection };

/** The live diagram inputs the Code canvas reads. */
export type CodeCanvasInputs = {
  data: DiagramData | undefined;
  diffStatusMap: DiffStatusMap;
  healthLabelFor: (entityId: string) => string | undefined;
};

export function liveDiagramState(inputs: CodeCanvasInputs): LiveDiagramState {
  const { data } = inputs;
  return {
    details: data?.details ?? {},
    blocksFor: (entity) =>
      (data?.code?.byEntity[entity] ?? [])
        .map((id) => data?.code?.blocks[id])
        .filter((block) => block !== undefined)
        .map((block) => ({
          path: block.path,
          lines: `${block.lineStart}-${block.lineEnd}`,
          ...(block.symbol ? { symbol: block.symbol } : {}),
        })),
    testStatusFor: (entity) => data?.tests?.byEntity[entity]?.status,
    diffStatusFor: (entity) => inputs.diffStatusMap.get(entity),
    healthLabelFor: inputs.healthLabelFor,
  };
}

export function codeCanvasModel(section: CodeCanvasSection, inputs: CodeCanvasInputs): CodeCanvasModel {
  return buildCodeCanvas(section, liveDiagramState(inputs));
}
