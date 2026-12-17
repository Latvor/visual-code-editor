import type { Accessor } from "solid-js";

import { createBehaviorPlaybackController } from "./BehaviorPlayback";
import { createInteractionService } from "./InteractionService";
import { createPresentationStateService } from "./PresentationStateService";
import { createTransitionService } from "./TransitionService";
import { createTransportStore } from "./TransportStore";
import type { GraphDefinition } from "./layout/types";
import type { CombinedData } from "../lib/diagram-elements";

export function createSurfaceServices(
  graph: Accessor<GraphDefinition>,
  emptyGraph: Accessor<GraphDefinition>,
  scenarioData: Accessor<CombinedData | undefined>,
) {
  const interaction = createInteractionService(graph);
  const transition = createTransitionService();
  const presentation = createPresentationStateService(graph);
  const transport = createTransportStore(graph);
  const modalTransport = createTransportStore(emptyGraph, "modal");
  const playback = createBehaviorPlaybackController(scenarioData, transport, modalTransport);
  return { interaction, transition, presentation, transport, modalTransport, playback };
}
