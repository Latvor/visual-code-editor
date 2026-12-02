import { For, Show } from "solid-js";

/** One island in the overview: a workspace at L0, a domain island of this workspace at L1. */
export type OverviewIsland = {
  id: string;
  title: string;
  /** Its counts in a few words: "1 stuck · 2 moving · 3 usable". */
  words: string;
  /** How verified its pieces are, and every gap a walk left open in them. */
  verification: string;
  /** The island the diagram is in now. */
  current: boolean;
  /** The answer on the map names it. */
  guided: boolean;
};

/** One semantic neighbourhood: pieces whose evidence coheres, whichever container draws them. */
export type OverviewNeighborhood = {
  id: string;
  title: string;
  /** How many pieces, and how verified they are. */
  words: string;
  /** Its pieces are lit on the map now. */
  lit: boolean;
};

export type IslandsOverviewModel = {
  /** "All workspaces" at L0, "This workspace" at L1. */
  heading: string;
  islands: readonly OverviewIsland[];
  /** The neighbourhoods by evidence, in the open workspace (or everywhere, far out). */
  neighborhoods: readonly OverviewNeighborhood[];
};

type IslandsOverviewProps = {
  overview: IslandsOverviewModel;
  onEnter: (id: string) => void;
  onNeighborhood: (id: string) => void;
};

/**
 * The big picture at L0 and L1: every workspace (or this workspace's domain
 * islands) as one line each, with what holds it up, what moves in it and how
 * much of it is verified, so the farthest view reads as a few islands rather
 * than a scatter of files. Pressing an island opens it, one level down. Below
 * them, the neighbourhoods the evidence itself forms; pressing one lights its
 * pieces on the map.
 */
export function IslandsOverview(props: IslandsOverviewProps) {
  return (
    <nav class="code-islands" aria-label={`Code islands: ${props.overview.heading}`}>
      <p class="code-islands-heading">{props.overview.heading}</p>
      <ul class="code-islands-list">
        <For each={props.overview.islands}>
          {(island) => (
            <li>
              <button
                type="button"
                class="code-island"
                data-island={island.id}
                data-guided={island.guided ? "true" : undefined}
                aria-current={island.current ? "location" : undefined}
                onClick={() => props.onEnter(island.id)}
              >
                <span class="code-island-title">{island.title}</span>
                <span class="code-island-words">{island.words}</span>
                <span class="code-island-verification">{island.verification}</span>
              </button>
            </li>
          )}
        </For>
      </ul>
      <Show when={props.overview.neighborhoods.length > 0}>
        <p class="code-neighborhoods-heading">By evidence</p>
        <ul class="code-islands-list code-neighborhoods">
          <For each={props.overview.neighborhoods}>
            {(group) => (
              <li>
                <button
                  type="button"
                  class="code-neighborhood"
                  data-neighborhood={group.id}
                  aria-pressed={group.lit}
                  onClick={() => props.onNeighborhood(group.id)}
                >
                  <span class="code-neighborhood-title">{group.title}</span>
                  <span class="code-neighborhood-words">{group.words}</span>
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </nav>
  );
}
