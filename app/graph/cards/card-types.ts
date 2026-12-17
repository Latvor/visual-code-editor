import type { JSX } from "solid-js";

import type { GraphNode } from "../layout/types";

export type GraphZoomTier = "dot" | "icon" | "label" | "full";

export type GraphCardProps = {
  node: GraphNode;
  zoomTier: GraphZoomTier;
  children?: JSX.Element;
  /** Drawn in a compound card's header, after its title: an island's Code mark. */
  accessory?: JSX.Element;
};
