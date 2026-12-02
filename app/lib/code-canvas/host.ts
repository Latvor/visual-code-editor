// The editor as a Latvor Atlas host: one registry, the live Code domain
// mounted in it, and the host's own resolver reading it against the diagram.
// The canvas layer reaches the Code domain's host contract through here.

import {
  createDomainCanvasRegistry,
  resolveDomainCanvas,
  type DomainCanvasModel,
} from "../domain-canvas/host/features/domains/registry";
import { mountLiveCodeDomain, type CodeCanvasModel, type DomainCanvasContext } from "./atlas";

export {
  fieldGraphFromDiagram,
  leadCodeObject,
  type CodeCanvasModel,
  type CodeMarkBinding,
  type DiagramEntity,
  type DomainCanvasContext,
  type IntentActionSpec,
} from "./atlas";
export type { DomainCanvasModel };

export type CodeCanvasHost = {
  /** Mount the code measured now, or take the domain down. */
  update(model: CodeCanvasModel | null): void;
  /** Called whenever the registry's list changes, so the canvas rereads. */
  subscribe(listener: () => void): () => void;
  resolve(context: DomainCanvasContext): DomainCanvasModel;
  dispose(): void;
};

/** A one-domain host the way Latvor Atlas hosts domains: a registry, the live mount and the host's resolver. */
export function createCodeCanvasHost(): CodeCanvasHost {
  const registry = createDomainCanvasRegistry();
  const mount = mountLiveCodeDomain(registry);
  return {
    update: mount.update,
    subscribe: registry.subscribe,
    resolve: (context) => resolveDomainCanvas(registry.list(), context),
    dispose: mount.dispose,
  };
}
