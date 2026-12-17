import { useNavigate, useLocation, Link } from "@tanstack/solid-router";
import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  Show,
  type ParentComponent,
} from "solid-js";
import {
  CodeCanvasLayer,
  CodeMarkCard,
  RepoHealthScorecard,
  codeCanvasModel,
  readCodeCanvas,
  useCodeDomain,
  type CodeCanvasGuideBinding,
  type IslandsOverviewModel,
} from "./code-canvas/CodeCanvasLayer";
import { DetailPanel } from "./DetailPanel";
import { HealthInspector } from "./HealthInspector";
import { PromptDock } from "./PromptDock";
import { SearchOverlay } from "./SearchOverlay";
import { WatcherPanel } from "./WatcherPanel";
import { buildDiffStatusMap } from "../graph/diff-overlay";
import { GraphSurface, type CanvasScaleApi } from "../graph/GraphSurface";
import { diagramEntities, diagramLinks } from "../lib/code-canvas/diagram-field";
import {
  SCALE_WORDS,
  codeFieldGraph,
  codeGuide,
  codeIslands,
  codeNeighborhoodInput,
  entitiesOfObject,
  islandVerificationWords,
  islandWords,
  neighborhoodViews,
  placeGuide,
  workspaceFor,
  type CanvasGuide,
} from "../lib/code-canvas/islands";
import { computeNeighborhoods, type NeighborhoodState } from "../lib/code-canvas/neighborhoods";
import { countVerification, verificationWords } from "../lib/code-canvas/verification";
import { focusTarget, repoHealthScorecard, type ScorecardAction } from "../lib/code-canvas/scorecard";
import { countWords } from "../lib/domain-canvas/host/features/field/fieldGraph";
import type { HealthOverlayBinding } from "../graph/health-overlay";
import type { GraphSelectionApi } from "../graph/graph-selection";
import type { GraphDefinition } from "../graph/layout/types";
import { DiagramShellContext, type DiagramShellData } from "./diagram-shell-context";
import {
  useWatchSubscription,
  type WatcherState,
} from "../lib/live/useWatchSubscription";
import { DiagramUnavailable, useDiagramData } from "../lib/diagram-data";
import { diagramDiffControl, diagramTestControl } from "../lib/diagram-controls";
import { indexGraphHealth } from "../lib/graph-health";
import { WATCHER_URL } from "../lib/watcher-url";

function sanitizeSearchGraph(
  graph: GraphDefinition | null | undefined,
  query: string,
): GraphDefinition | null {
  if (!graph) return null;

  const nodes = graph.nodes ?? [];
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = (graph.edges ?? []).filter(
    (edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target),
  );

  return {
    ...graph,
    id: graph.id || `search:${query}`,
    nodes,
    edges,
  };
}

export const AppShell: ParentComponent = (props) => {
  const watcherState: WatcherState = useWatchSubscription();
  const navigate = useNavigate();
  const location = useLocation();
  // Memoize pathname so downstream consumers (notably GraphSurface via
  // <GraphSurface graphId=... />) don't re-invalidate when only search
  // params change (panel open/close only mutate search). Without this,
  // every panel toggle re-runs GraphSurface's build effect and replays
  // the enter animation for every node on the unchanged diagram.
  const pathname = createMemo(() => location().pathname);
  const diagramQuery = useDiagramData();
  const [diagramData, setDiagramData] = createSignal<DiagramShellData | undefined>();
  const [searchActive, setSearchActive] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal("");
  const [searchGraph, setSearchGraph] = createSignal<GraphDefinition | null>(null);
  const [searchLoading, setSearchLoading] = createSignal(false);
  const [searchResultCount, setSearchResultCount] = createSignal(0);
  const [searchOpenRequest, setSearchOpenRequest] = createSignal(0);
  const [selectionApi, setSelectionApi] = createSignal<GraphSelectionApi | undefined>();
  const [watcherPanelOpen, setWatcherPanelOpen] = createSignal(false);
  const [promptDockOpen, setPromptDockOpen] = createSignal(false);
  const [testsVisible, setTestsVisible] = createSignal(initialTestsVisible());
  const [diffVisible, setDiffVisible] = createSignal(initialDiffVisible());
  const [healthVisible, setHealthVisible] = createSignal(initialHealthVisible());
  const [codeVisible, setCodeVisible] = createSignal(initialSessionFlag("codeVisible"));
  const [scorecardVisible, setScorecardVisible] = createSignal(initialSessionFlag("scorecardVisible"));
  const [inspectedHealth, setInspectedHealth] = createSignal<{ id: string; label: string } | null>(null);
  let viewportRef: HTMLElement | undefined;
  let searchRequestVersion = 0;

  function initialTestsVisible(): boolean {
    if (typeof window === "undefined") return true;
    const stored = window.sessionStorage?.getItem("testsVisible");
    if (stored === "false") return false;
    return true;
  }

  function initialDiffVisible(): boolean {
    if (typeof window === "undefined") return false;
    return window.sessionStorage?.getItem("diffVisible") === "true";
  }

  function initialSessionFlag(key: string): boolean {
    if (typeof window === "undefined") return false;
    return window.sessionStorage?.getItem(key) === "true";
  }

  function initialHealthVisible(): boolean {
    if (typeof window === "undefined") return false;
    return window.sessionStorage?.getItem("healthVisible") === "true";
  }

  const publish = (data: DiagramShellData) => {
    setDiagramData(() => data);
  };

  const activeView = createMemo(() => {
    const path = location().pathname;
    if (path.startsWith("/organizational")) return "organizational";
    if (path.startsWith("/ui")) return "ui";
    return "behavioral";
  });

  const breadcrumbs = createMemo(() => {
    const data = diagramQuery.data;
    const path = location().pathname;
    const parts: { label: string; href?: string }[] = [];

    if (path.startsWith("/organizational")) {
      parts.push({ label: "Organizational", href: "/organizational" });
      const clusterMatch = path.match(/\/clusters\/([^/]+)/);
      if (clusterMatch) {
        const clusterId = decodeURIComponent(clusterMatch[1]);
        parts.push({
          label: data?.organizational.clusters[clusterId]?.label || clusterId,
          href: `/organizational/clusters/${clusterMatch[1]}`,
        });
      }
      const systemMatch = path.match(/\/systems\/([^/]+)/);
      if (systemMatch) {
        const systemId = decodeURIComponent(systemMatch[1]);
        parts.push({
          label: data?.organizational.systems[systemId]?.label || systemId,
        });
      }
      return parts;
    }

    if (path.startsWith("/ui")) {
      parts.push({ label: "UI Exploration", href: "/ui" });
      const screenMatch = path.match(/\/screens\/([^/]+)/);
      if (screenMatch) {
        const screenId = decodeURIComponent(screenMatch[1]);
        parts.push({
          label: data?.ui?.screens[screenId]?.label || screenId,
        });
      }
      return parts;
    }

    parts.push({ label: "Behavioral", href: "/behavioral" });
    const lifecycleMatch = path.match(/\/lifecycles\/([^/]+)/);
    if (lifecycleMatch) {
      const lifecycleId = decodeURIComponent(lifecycleMatch[1]);
      parts.push({
        label: data?.behavioral.lifecycles[lifecycleId]?.label || lifecycleId,
        href: `/behavioral/lifecycles/${lifecycleMatch[1]}`,
      });
    }
    const stageMatch = path.match(/\/stages\/([^/]+)/);
    if (stageMatch) {
      const stageId = decodeURIComponent(stageMatch[1]);
      parts.push({
        label: data?.behavioral.stages[stageId]?.label || stageId,
      });
    }

    return parts;
  });

  const activeSearchGraph = createMemo<GraphDefinition | undefined>(() => {
    if (!searchActive()) return undefined;
    return (
      searchGraph() ?? {
        id: `search:${searchQuery() || "empty"}`,
        nodes: [],
        edges: [],
      }
    );
  });

  const selectedPromptNodes = createMemo(() => selectionApi()?.selectedNodes() ?? []);
  const testsData = createMemo(() => diagramQuery.data?.tests ?? null);
  const testByEntity = createMemo(() => testsData()?.byEntity ?? {});
  const testControl = createMemo(() => diagramTestControl(diagramQuery.data?.tests));
  const diffControl = createMemo(() => diagramDiffControl(diagramQuery.data?.diffs));
  const currentDiff = () => diffControl()?.diff ?? null;
  const diffStatusMap = createMemo(() => buildDiffStatusMap(currentDiff()));
  const healthIndex = createMemo(() => indexGraphHealth(diagramQuery.data?.health));
  const hasHealth = createMemo(() => healthIndex().size > 0);
  const healthOverlay = createMemo<HealthOverlayBinding | undefined>(() => {
    if (!healthVisible() || !hasHealth()) return undefined;
    const index = healthIndex();
    return {
      classificationFor: index.classificationFor,
      inspectedId: () => inspectedHealth()?.id ?? null,
      onInspect: (id, label) => setInspectedHealth({ id, label }),
    };
  });
  const codeCanvas = createMemo(() => readCodeCanvas(diagramQuery.data?.codeCanvas));
  const codeLensOpen = createMemo(() => codeVisible() && !!codeCanvas() && !searchActive());
  const codeModel = createMemo(() => {
    const section = codeCanvas();
    if (!section) return null;
    return codeCanvasModel(section, {
      data: diagramQuery.data,
      diffStatusMap: diffStatusMap(),
      healthLabelFor: (entity) => healthIndex().classificationFor(entity)?.label,
    });
  });
  const entities = createMemo(() => diagramEntities(diagramQuery.data));
  const recentEntities = createMemo(() => [...diffStatusMap().keys()]);
  // The live Code domain marks the diagram through the same host contract Latvor Atlas mounts it with.
  const codeDomain = useCodeDomain({
    model: codeModel,
    active: codeLensOpen,
    entities,
    recent: recentEntities,
  });

  // ---- The Code canvas at four scales, and the intent bar's answers placed on it.
  const islands = createMemo(() =>
    codeIslands(
      codeFieldGraph({
        entities: entities(),
        links: diagramLinks(diagramQuery.data),
        model: codeModel(),
        recent: recentEntities(),
      }),
    ),
  );
  // ---- Semantic neighbourhoods: which evidence coheres, over native ids, whatever the containment.
  // Each refresh is one cut; the previous state carries lineage and the consecutive-cut count.
  const neighborhoodInput = createMemo(() =>
    codeNeighborhoodInput({ entities: entities(), links: diagramLinks(diagramQuery.data), model: codeModel() }),
  );
  const neighborhoods = createMemo<NeighborhoodState | null>(
    (previous) => computeNeighborhoods(neighborhoodInput(), previous).state,
    null,
  );
  const labelOf = (entity: string) => diagramQuery.data?.details[entity]?.label ?? entity;
  const neighborhoodList = createMemo(() => neighborhoodViews(neighborhoods(), neighborhoodInput().entityOf, labelOf));
  /** The neighbourhood whose pieces are lit on the map, and the entity a walk gap points at. */
  const [litNeighborhood, setLitNeighborhood] = createSignal<string | null>(null);
  const [gapFocus, setGapFocus] = createSignal<string | null>(null);
  /** The workspace the route is in (null at the farthest view): the deepest id the path names. */
  const currentWorkspace = createMemo(() => {
    const ids = [...pathname().matchAll(/\/(?:clusters|systems|lifecycles|stages|screens)\/([^/]+)/g)].map((match) =>
      decodeURIComponent(match[1]),
    );
    return workspaceFor(islands(), ids.at(-1) ?? null);
  });
  const [canvasScale, setCanvasScale] = createSignal<CanvasScaleApi>();
  const canvasLevel = () => canvasScale()?.level() ?? "L0";
  const [guide, setGuide] = createSignal<CanvasGuide | null>(null);
  const [focusEntities, setFocusEntities] = createSignal<string[]>([]);
  let guideKey = 0;
  const onScreen = createMemo(() => {
    const elements = searchActive() ? [] : (diagramData()?.elements() ?? []);
    return new Set(elements.flatMap((element) => (element.data?.id && !element.data.source ? [element.data.id] : [])));
  });
  // ---- The repository health scorecard: optional, over the canvas, its actions framing their island.
  const scorecardOpen = createMemo(() => scorecardVisible() && !!codeModel() && !searchActive());
  const scorecard = createMemo(() => (scorecardOpen() ? repoHealthScorecard(codeModel(), islands()) : null));
  /** The action whose place the map shows now; lit on the canvas like the intent bar's focus. */
  const [scorecardFocus, setScorecardFocus] = createSignal<{ assetId: string; entity: string } | null>(null);
  createEffect(() => {
    if (!scorecardOpen()) setScorecardFocus(null);
  });
  const placedGuide = createMemo(() => {
    const lens = codeLensOpen();
    const pinned = scorecardOpen() ? scorecardFocus()?.entity : undefined;
    if (!lens && !pinned) return null;
    const lit = lens ? (neighborhoodList().find((group) => group.id === litNeighborhood())?.entities ?? []) : [];
    const gap = lens ? gapFocus() : null;
    const focus = [...(lens ? focusEntities() : []), ...lit, ...(gap ? [gap] : []), ...(pinned ? [pinned] : [])];
    return placeGuide(lens ? guide() : null, islands(), onScreen(), focus);
  });
  createEffect(() => {
    if (codeLensOpen()) return;
    setGuide(null);
    setLitNeighborhood(null);
    setGapFocus(null);
  });
  /** Open a workspace or island, one level down, the way pressing its node on the diagram does. */
  const enterIsland = (id: string) => {
    const detail = diagramQuery.data?.details[id];
    diagramData()?.onNodeTap(id, detail?.kind ?? "", detail?.label ?? id);
  };
  const islandsOverview = createMemo<IslandsOverviewModel | null>(() => {
    const level = canvasLevel();
    if (level !== "L0" && level !== "L1") return null;
    const model = islands();
    const current = currentWorkspace();
    const named = guide();
    const code = codeModel();
    const verification = (id: string) => islandVerificationWords(model, code, id);
    const groups = neighborhoodList()
      .filter((group) => !(level === "L1" && current) || group.entities.some((entity) => workspaceFor(model, entity) === current))
      .map((group) => ({
        id: group.id,
        title: group.title,
        words: `${group.entities.length} piece${group.entities.length === 1 ? "" : "s"} · ${verificationWords(countVerification(code?.verification, group.entities))}`,
        lit: group.id === litNeighborhood(),
      }));
    if (level === "L1" && current) {
      return {
        heading: SCALE_WORDS.L1,
        islands: model.islands
          .filter((island) => island.workspace === current)
          .map((island) => ({
            id: island.id,
            title: island.title,
            words: islandWords(model, island.id),
            verification: verification(island.id),
            current: pathname().includes(`/${encodeURIComponent(island.id)}`),
            guided: named?.islands.includes(island.id) ?? false,
          })),
        neighborhoods: groups,
      };
    }
    return {
      heading: SCALE_WORDS.L0,
      islands: model.workspaces.map((workspace) => ({
        id: workspace.id,
        title: workspace.title,
        words: workspace.counts ? countWords(workspace.counts) : "Not read yet",
        verification: verification(workspace.id),
        current: workspace.id === current,
        guided:
          (named?.shores.includes(workspace.id) ?? false) ||
          (named?.islands.some((id) => model.islands.find((island) => island.id === id)?.workspace === workspace.id) ?? false),
      })),
      neighborhoods: groups,
    };
  });
  /**
   * What the Code layer covers on the canvas now: the lens and inspector on the left, the bar
   * and its answer below, and the scorecard on the right.
   */
  const canvasCover = () => {
    const frame = viewportRef?.getBoundingClientRect();
    if (!frame) return {};
    const box = (selector: string) => {
      const found = viewportRef?.querySelector(selector)?.getBoundingClientRect();
      return found && found.width > 0 ? found : null;
    };
    const cover: { left?: number; right?: number; bottom?: number } = {};
    if (codeLensOpen()) {
      const right = (selector: string) => {
        const found = box(selector);
        return found ? found.right - frame.left : 0;
      };
      const intent = box(".latvor-intent");
      cover.left = Math.max(right(".code-lens"), right(".code-inspector"));
      cover.bottom = intent && intent.height > 0 ? frame.bottom - intent.top : 0;
    }
    const card = scorecardOpen() ? box(".code-scorecard") : null;
    if (card) cover.right = frame.right - card.left;
    const walk = codeLensOpen() ? box(".code-walk") : null;
    if (walk) cover.right = Math.max(cover.right ?? 0, frame.right - walk.left);
    return cover;
  };
  /** Frame the place an entity is drawn (itself, or the island around it); false until it is drawn. */
  const frameEntity = (entity: string) => {
    const target = focusTarget(islands(), onScreen(), entity);
    return target?.kind === "zoom" ? (canvasScale()?.drill([target.id]) ?? false) : false;
  };
  let focusTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(focusTimer));
  /**
   * A scorecard action brings its island into view and lights it: framed where it is
   * drawn, or opened one level down and framed once the diagram there is laid out.
   */
  const focusAction = (action: ScorecardAction) => {
    clearTimeout(focusTimer);
    setScorecardFocus({ assetId: action.assetId, entity: action.entity });
    const target = focusTarget(islands(), onScreen(), action.entity);
    if (!target || frameEntity(action.entity)) return;
    if (target.kind === "open") enterIsland(target.id);
    let attempts = 0;
    const retry = () => {
      if (scorecardFocus()?.assetId !== action.assetId || frameEntity(action.entity) || ++attempts >= 12) return;
      focusTimer = setTimeout(retry, 250);
    };
    focusTimer = setTimeout(retry, 250);
  };
  const codeCanvasGuide = (): CodeCanvasGuideBinding => ({
    guide: guide(),
    level: canvasLevel(),
    drilled: canvasScale()?.drilled() ?? false,
    onQuestion(question) {
      const answer = codeGuide(question, ++guideKey, islands(), currentWorkspace());
      if (answer) setGuide(answer);
      return answer;
    },
    onFocus: (object) => setFocusEntities(entitiesOfObject(codeModel(), object?.id ?? null)),
    onDrill() {
      const drill = placedGuide()?.drill;
      if (!drill) return;
      if (drill.kind === "zoom") canvasScale()?.drill(drill.ids);
      else enterIsland(drill.id);
    },
    onBack: () => canvasScale()?.back(),
    onClose: () => setGuide(null),
    overview: islandsOverview(),
    onEnter: enterIsland,
    onNeighborhood: (id) => setLitNeighborhood((now) => (now === id ? null : id)),
    onFocusEntity(entity) {
      setGapFocus(entity);
      frameEntity(entity);
    },
    labelOf,
  });
  const inspectedClassification = createMemo(() => {
    const entity = inspectedHealth();
    return entity ? healthOverlay()?.classificationFor(entity.id) : undefined;
  });

  createEffect(() => {
    location().pathname;
    selectionApi()?.clearSelection();
    setPromptDockOpen(false);
  });

  createEffect(() => {
    if (selectedPromptNodes().length === 0) {
      setPromptDockOpen(false);
    }
  });

  createEffect(() => {
    if (typeof window === "undefined") return;
    window.sessionStorage?.setItem("testsVisible", testsVisible() ? "true" : "false");
  });

  createEffect(() => {
    if (typeof window === "undefined") return;
    window.sessionStorage?.setItem("diffVisible", diffVisible() ? "true" : "false");
  });

  createEffect(() => {
    if (typeof window === "undefined") return;
    window.sessionStorage?.setItem("healthVisible", healthVisible() ? "true" : "false");
  });

  createEffect(() => {
    if (typeof window === "undefined") return;
    window.sessionStorage?.setItem("codeVisible", codeVisible() ? "true" : "false");
  });

  createEffect(() => {
    if (typeof window === "undefined") return;
    window.sessionStorage?.setItem("scorecardVisible", scorecardVisible() ? "true" : "false");
  });

  // The inspector describes one node of the current diagram; leaving the
  // diagram or turning the overlay off closes it.
  createEffect(on(pathname, () => setInspectedHealth(null), { defer: true }));
  createEffect(() => {
    if (!healthOverlay() || searchActive()) setInspectedHealth(null);
  });

  const handleSkipToDiagram = (event: MouseEvent) => {
    if (!viewportRef) return;
    event.preventDefault();
    viewportRef.focus();
  };

  const handleSearch = async (query: string) => {
    const requestVersion = ++searchRequestVersion;
    setSearchQuery(query);
    setSearchLoading(true);
    setSearchActive(true);

    try {
      const response = await fetch(`${WATCHER_URL}/api/search`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, pathname: location().pathname }),
      });

      if (!response.ok) {
        throw new Error("Search failed");
      }

      const data = await response.json();
      if (requestVersion !== searchRequestVersion) return;

      const graph = sanitizeSearchGraph(
        data?.graph as GraphDefinition | null | undefined,
        query,
      );
      setSearchGraph(graph);
      setSearchResultCount(graph?.nodes.length ?? 0);
    } catch {
      if (requestVersion !== searchRequestVersion) return;
      setSearchGraph(null);
      setSearchResultCount(0);
    } finally {
      if (requestVersion === searchRequestVersion) {
        setSearchLoading(false);
      }
    }
  };

  const handleClearSearch = () => {
    searchRequestVersion += 1;
    setSearchActive(false);
    setSearchQuery("");
    setSearchGraph(null);
    setSearchLoading(false);
    setSearchResultCount(0);
  };

  const handlePromptSubmit = async (prompt: string) => {
    const selection = selectedPromptNodes();
    if (selection.length === 0) {
      throw new Error("Select at least one entity before prompting.");
    }

    const response = await fetch(`${WATCHER_URL}/api/prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pathname: location().pathname,
        prompt,
        selection,
        edition: diagramQuery.data?.edition,
      }),
    });

    if (!response.ok) {
      throw new Error("Prompt request failed");
    }

    const data = await response.json();
    if (!data || typeof data.response !== "string") {
      throw new Error("Prompt response missing text");
    }

    return data.response;
  };

  return (
    <DiagramShellContext.Provider value={{ publish }}>
      <div
        classList={{
          "page-shell": true,
          "has-prompt-dock": promptDockOpen() && selectedPromptNodes().length > 0,
        }}
      >
        <a
          href="#diagram-viewport"
          class="skip-link"
          onClick={handleSkipToDiagram}
        >
          Skip to main content
        </a>
        <SearchOverlay
          onSearch={handleSearch}
          onClear={handleClearSearch}
          isSearchActive={searchActive()}
          searchQuery={searchQuery()}
          isLoading={searchLoading()}
          resultCount={searchResultCount()}
          openRequest={searchOpenRequest()}
        />
        <WatcherPanel
          isOpen={watcherPanelOpen()}
          status={watcherState.status}
          refreshing={watcherState.refreshing}
          lastInvalidation={watcherState.lastInvalidation}
          onClose={() => setWatcherPanelOpen(false)}
        />
        <header class="toolbar">
          <div class="toolbar-title">
            <h1>Artifact Lifecycle</h1>
          </div>
          <div class="toolbar-actions">
            <button
              type="button"
              classList={{
                "toolbar-button": true,
                "is-connected": watcherState.status() === "connected",
                "is-reconnecting": watcherState.status() === "reconnecting",
                "is-disconnected": watcherState.status() === "disconnected",
              }}
              data-toolbar="watcher"
              onClick={() => setWatcherPanelOpen((value) => !value)}
              aria-label={`Watcher status: ${watcherState.status()}`}
              aria-expanded={watcherPanelOpen()}
              aria-controls="watcher-panel"
            >
              <span class="watcher-status-dot" aria-hidden="true" />
              <span>Live</span>
              <Show when={watcherState.refreshing()}>
                <span class="watcher-refresh-badge">↻</span>
              </Show>
            </button>
            <Show when={testControl()}>
              <button
                type="button"
                classList={{
                  "toolbar-button": true,
                }}
                data-toolbar="tests"
                role="switch"
                aria-checked={testsVisible()}
                aria-label={`Test overlays ${testsVisible() ? "on" : "off"}`}
                title={testControl()?.title}
                aria-description={testControl()?.title}
                onClick={() => setTestsVisible((value) => !value)}
              >
                <span class="toolbar-tests-dot" data-status={testControl()?.status} />
                <span>Tests</span>
              </button>
            </Show>
            <Show when={diffControl()}>
              <button
                type="button"
                classList={{
                  "toolbar-button": true,
                }}
                data-toolbar="diff"
                role="switch"
                aria-checked={diffVisible()}
                aria-label={`Diff overlay ${diffVisible() ? "on" : "off"}`}
                title={diffControl()?.title}
                aria-description={diffControl()?.title}
                onClick={() => setDiffVisible((value) => !value)}
              >
                <span class="toolbar-diff-glyph">{"\u00B1"}</span>
                <span>Diff</span>
              </button>
            </Show>
            <Show when={hasHealth()}>
              <button
                type="button"
                classList={{
                  "toolbar-button": true,
                }}
                data-toolbar="health"
                role="switch"
                aria-checked={healthVisible()}
                aria-label={`Graph health overlay ${healthVisible() ? "on" : "off"}`}
                title={healthIndex().ruleEdition || "Graph health"}
                onClick={() => setHealthVisible((value) => !value)}
              >
                <span class="toolbar-health-glyph" aria-hidden="true" />
                <span>Health</span>
              </button>
            </Show>
            <Show when={codeCanvas()}>
              <button
                type="button"
                class="toolbar-button"
                data-toolbar="code"
                role="switch"
                aria-checked={codeVisible()}
                aria-label={`Code assets ${codeVisible() ? "on" : "off"}`}
                onClick={() => setCodeVisible((value) => !value)}
              >
                <span class="toolbar-code-glyph" aria-hidden="true">{"▣"}</span>
                <span>Code</span>
              </button>
              <button
                type="button"
                class="toolbar-button"
                data-toolbar="scorecard"
                role="switch"
                aria-checked={scorecardVisible()}
                aria-label={`Repository health scorecard ${scorecardVisible() ? "on" : "off"}`}
                onClick={() => setScorecardVisible((value) => !value)}
              >
                <span class="toolbar-scorecard-glyph" aria-hidden="true">{"◔"}</span>
                <span>Scorecard</span>
              </button>
            </Show>
            <button
              type="button"
              class="toolbar-button"
              data-toolbar="search"
              aria-label="Open search"
              onClick={() => setSearchOpenRequest((value) => value + 1)}
            >
              <svg
                class="toolbar-search-icon"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  fill="currentColor"
                  d="M10.5 4a6.5 6.5 0 1 0 4.03 11.6l4.43 4.44 1.06-1.06-4.44-4.43A6.5 6.5 0 0 0 10.5 4Zm0 1.5a5 5 0 1 1 0 10a5 5 0 0 1 0-10Z"
                />
              </svg>
              <span>Search</span>
            </button>
            <Show when={selectedPromptNodes().length > 0}>
              <button
                type="button"
                classList={{
                  "toolbar-button": true,
                  "is-open": promptDockOpen(),
                }}
                data-toolbar="prompt"
                onClick={() => setPromptDockOpen(true)}
                aria-expanded={promptDockOpen()}
                aria-controls="prompt-dock"
              >
                {`Prompt (${selectedPromptNodes().length})`}
              </button>
            </Show>
            <div class="view-toggle" role="tablist" aria-label="Diagram view">
              <button
                type="button"
                role="tab"
                classList={{
                  "toolbar-button": true,
                  "view-toggle-btn": true,
                }}
                aria-selected={activeView() === "behavioral"}
                onClick={() => navigate({ to: "/behavioral" })}
                data-view-toggle="behavioral"
              >
                Behavioral
              </button>
              <button
                type="button"
                role="tab"
                classList={{
                  "toolbar-button": true,
                  "view-toggle-btn": true,
                }}
                aria-selected={activeView() === "organizational"}
                onClick={() => navigate({ to: "/organizational" })}
                data-view-toggle="organizational"
              >
                Organizational
              </button>
              <button
                type="button"
                role="tab"
                classList={{
                  "toolbar-button": true,
                  "view-toggle-btn": true,
                }}
                aria-selected={activeView() === "ui"}
                onClick={() => navigate({ to: "/ui" })}
                data-view-toggle="ui"
              >
                UI
              </button>
            </div>
          </div>
        </header>
        <Show when={diagramQuery.error instanceof DiagramUnavailable}>
          <p role="alert">{diagramQuery.error?.message}</p>
        </Show>

        <nav id="breadcrumb" class="breadcrumb-bar" aria-label="Breadcrumb">
          {breadcrumbs().map((crumb, i) => (
            <>
              {i > 0 && <span class="breadcrumb-sep">/</span>}
              {crumb.href && i < breadcrumbs().length - 1 ? (
                <Link to={crumb.href} class="breadcrumb-item">
                  {crumb.label}
                </Link>
              ) : (
                <span class="breadcrumb-current">{crumb.label}</span>
              )}
            </>
          ))}
        </nav>

        <div class="diagram-and-panel">
          <main
            id="diagram-viewport"
            ref={viewportRef}
            tabIndex={-1}
            aria-label="Diagram"
            data-scorecard={scorecard() ? "open" : undefined}
            style={{ position: "relative" }}
          >
            <div style={{ position: "relative" }}>
              <GraphSurface
                graphId={
                  searchActive() ? `search:${searchQuery()}` : pathname()
                }
                graph={activeSearchGraph()}
                elements={searchActive() ? undefined : diagramData()?.elements() || []}
                mermaidText={searchActive() ? undefined : diagramData()?.mermaidText()}
                scenarioData={searchActive() ? undefined : diagramQuery.data?.combined}
                testByEntity={testByEntity()}
                testsVisible={testsVisible()}
                diffStatusMap={diffStatusMap()}
                diffVisible={diffVisible()}
                health={searchActive() ? undefined : healthOverlay()}
                code={codeLensOpen() ? codeDomain.binding : undefined}
                guide={searchActive() ? null : placedGuide()}
                onCanvasScale={(api) => setCanvasScale(() => api)}
                cover={canvasCover}
                onNodeTap={(nodeId, kind, label) => {
                  if (searchActive()) {
                    navigate({
                      to: ".",
                      search: (prev: Record<string, unknown>) => ({
                        ...prev,
                        panelKind: kind,
                        panelId: nodeId,
                        panelLabel: label,
                      }),
                    });
                    return;
                  }

                  diagramData()?.onNodeTap(nodeId, kind, label);
                }}
                onNodeInfo={(nodeId, kind, label) => {
                  navigate({
                    to: ".",
                    search: (prev: Record<string, unknown>) => ({
                      ...prev,
                      panelKind: kind,
                      panelId: nodeId,
                      panelLabel: label,
                    }),
                  });
                }}
                onEdgeTap={
                  searchActive()
                    ? undefined
                    : (edgeId, kind, label) =>
                        diagramData()?.onEdgeTap(edgeId, kind, label)
                }
                onSelectionApi={(api) => setSelectionApi(() => api)}
              />
              <div
                style={{
                  position: "absolute",
                  inset: "0",
                  "pointer-events": "none",
                  "z-index": "1",
                }}
              >
                {props.children}
              </div>
            </div>
            <Show when={codeLensOpen() && codeModel()}>
              {(model) => (
                <CodeCanvasLayer
                  model={model()}
                  pathname={pathname()}
                  edition={diagramQuery.data?.edition}
                  primed={codeDomain.primed()}
                  canvas={codeCanvasGuide()}
                />
              )}
            </Show>
            <Show when={codeLensOpen() && codeDomain.card()}>
              {(card) => (
                <CodeMarkCard
                  title={card().title}
                  anchor={card().anchor}
                  track={() =>
                    document
                      .querySelector(`.graph-node-code-mark[data-code-node="${CSS.escape(card().nodeId)}"]`)
                      ?.getBoundingClientRect() ?? null
                  }
                  badges={card().badges}
                  cards={card().cards}
                  onAsk={codeDomain.ask}
                  onHold={codeDomain.hold}
                  onRelease={codeDomain.release}
                  onClose={codeDomain.close}
                />
              )}
            </Show>
            <Show when={scorecard()}>
              {(card) => (
                <RepoHealthScorecard
                  scorecard={card()}
                  focusedAsset={scorecardFocus()?.assetId ?? null}
                  onFocus={focusAction}
                  onClose={() => setScorecardVisible(false)}
                />
              )}
            </Show>
            <HealthInspector
              entity={inspectedHealth()}
              classification={inspectedClassification()}
              ruleEdition={healthIndex().ruleEdition}
              onClose={() => setInspectedHealth(null)}
            />
          </main>
          <DetailPanel data={diagramQuery.data} />
        </div>
        <PromptDock
          isOpen={promptDockOpen() && selectedPromptNodes().length > 0}
          selection={selectedPromptNodes()}
          onToggleSelection={(nodeId) => selectionApi()?.toggleSelection(nodeId)}
          onClearSelection={() => selectionApi()?.clearSelection()}
          onSubmit={handlePromptSubmit}
          onClose={() => setPromptDockOpen(false)}
        />
      </div>
    </DiagramShellContext.Provider>
  );
};
