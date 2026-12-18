import type { DiagramData } from "./diagram-elements";

/** One crumb of the page header: a label, and where it leads unless it is the last. */
export type Breadcrumb = { label: string; href?: string };

/** A boolean the shell keeps for the browser session, `fallback` when nothing is stored or there is no window. */
export function readSessionFlag(key: string, fallback = false): boolean {
  if (typeof window === "undefined") return fallback;
  const stored = window.sessionStorage?.getItem(key);
  return fallback ? stored !== "false" : stored === "true";
}

export function writeSessionFlag(key: string, value: boolean): void {
  if (typeof window === "undefined") return;
  window.sessionStorage?.setItem(key, value ? "true" : "false");
}

/** The crumbs for a route: the view, then the cluster or system, screen, or lifecycle and stage the path names. */
export function breadcrumbsFor(path: string, data: DiagramData | undefined): Breadcrumb[] {
  const parts: Breadcrumb[] = [];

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
}

/**
 * What the Code layer covers on the canvas now: the lens and inspector on the left, the bar
 * and its answer below, and the scorecard on the right. The two flags are read when they are
 * needed, as the reads are reactive.
 */
export function canvasCoverOf(
  viewport: HTMLElement | undefined,
  codeLensOpen: () => boolean,
  scorecardOpen: () => boolean,
): { left?: number; right?: number; bottom?: number } {
  const frame = viewport?.getBoundingClientRect();
  if (!frame) return {};
  const box = (selector: string) => {
    const found = viewport?.querySelector(selector)?.getBoundingClientRect();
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
}
