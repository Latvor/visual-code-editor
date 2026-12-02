import { For } from "solid-js";

/** One island in the overview: a workspace at L0, a domain island of this workspace at L1. */
export type OverviewIsland = {
  id: string;
  title: string;
  /** Its counts in a few words: "1 stuck · 2 moving · 3 usable". */
  words: string;
  /** The island the diagram is in now. */
  current: boolean;
  /** The answer on the map names it. */
  guided: boolean;
};

export type IslandsOverviewModel = {
  /** "All workspaces" at L0, "This workspace" at L1. */
  heading: string;
  islands: readonly OverviewIsland[];
};

type IslandsOverviewProps = {
  overview: IslandsOverviewModel;
  onEnter: (id: string) => void;
};

/**
 * The big picture at L0 and L1: every workspace (or this workspace's domain
 * islands) as one line each, with what holds it up and what moves in it, so
 * the farthest view reads as a few islands rather than a scatter of files.
 * Pressing an island opens it, one level down.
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
              </button>
            </li>
          )}
        </For>
      </ul>
    </nav>
  );
}
