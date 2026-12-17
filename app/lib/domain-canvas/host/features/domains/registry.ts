import type {
  AssetBrowserView,
  CanvasObjectDescriptor,
  DomainCanvasContext,
  DomainCanvasExtension,
  HoverCardSpec,
} from "./types";

const extensionId = /^[a-z][a-z0-9-]{0,31}$/;

/** The host's list of domain extensions. Registration order is the order cards and drawers use. */
export interface DomainCanvasRegistry {
  /** Add an extension; returns the call that removes it again. */
  register(extension: DomainCanvasExtension): () => void;
  list(): readonly DomainCanvasExtension[];
  subscribe(listener: () => void): () => void;
}

export function createDomainCanvasRegistry(
  initial: readonly DomainCanvasExtension[] = [],
): DomainCanvasRegistry {
  let extensions: readonly DomainCanvasExtension[] = [];
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const registry: DomainCanvasRegistry = {
    register(extension) {
      if (!extensionId.test(extension.id)) {
        throw new Error(`Invalid domain canvas extension id "${extension.id}"`);
      }
      if (extension.contract !== 1) {
        throw new Error(`Unsupported domain canvas contract for "${extension.id}"`);
      }
      if (extensions.some((item) => item.id === extension.id)) {
        throw new Error(`Domain canvas extension "${extension.id}" is already registered`);
      }
      extensions = [...extensions, extension];
      notify();
      return () => {
        if (!extensions.includes(extension)) return;
        extensions = extensions.filter((item) => item !== extension);
        notify();
      };
    },
    list: () => extensions,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  for (const extension of initial) registry.register(extension);
  return registry;
}

/** What the canvas draws from every registered domain for one cut of the work. */
export interface DomainCanvasModel {
  /** Domain objects by the node they are drawn as. */
  objects: ReadonlyMap<string, readonly CanvasObjectDescriptor[]>;
  /** Each domain's asset views, for its drawer. Domains without views are left out. */
  drawers: readonly { domain: string; label: string; views: readonly AssetBrowserView[] }[];
  /** Domains that failed while reading this cut; the rest of the canvas still draws. */
  failed: readonly string[];
  hoverCards(nodeId: string): readonly HoverCardSpec[];
}

/**
 * Read every extension against one context. An extension that throws is isolated: it is listed in
 * `failed` and contributes nothing, so one domain can never take the canvas down with it.
 */
export function resolveDomainCanvas(
  extensions: readonly DomainCanvasExtension[],
  context: DomainCanvasContext,
): DomainCanvasModel {
  const nodes = new Map(context.graph.nodes.map((node) => [node.id, node]));
  const objects = new Map<string, CanvasObjectDescriptor[]>();
  const drawers: DomainCanvasModel["drawers"][number][] = [];
  const failed: string[] = [];
  const healthy: DomainCanvasExtension[] = [];
  for (const extension of extensions) {
    try {
      const described = extension.describe(context);
      const views = extension.assetViews(context);
      for (const object of described) {
        if (object.domain !== extension.id || !nodes.has(object.nodeId)) continue;
        objects.set(object.nodeId, [...(objects.get(object.nodeId) ?? []), object]);
      }
      if (views.length > 0) drawers.push({ domain: extension.id, label: extension.label, views });
      healthy.push(extension);
    } catch {
      failed.push(extension.id);
    }
  }
  return {
    objects,
    drawers,
    failed,
    hoverCards(nodeId) {
      const node = nodes.get(nodeId);
      if (!node) return [];
      return (objects.get(nodeId) ?? []).flatMap((object) => {
        const extension = healthy.find((item) => item.id === object.domain);
        try {
          const card = extension?.hoverCard(object, node, context);
          return card ? [card] : [];
        } catch {
          return [];
        }
      });
    },
  };
}
