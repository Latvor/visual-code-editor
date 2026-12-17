// Versioned native information IDs for what the diagram draws.
//
// A diagram entity is a drawing: its id and its container are the diagram's
// own, and both change when someone renames or regroups a container. The
// information behind it does not. Each code asset and each diagram entity is
// resolved here to the identity of the source it stands for:
//
//   code:<repository>[:<path>][#<symbol>]   commit-independent, native to the code
//   ...@<commit>                            the edition it was read at
//
// An entity that maps to no source keeps a `diagram:` id with no edition, so a
// missing source mapping is visible rather than guessed. Every native id
// resolves back to the entity that draws it, so source drill, search and
// containment navigation keep working from either side.

import { codeAssetKey, type CodeAssetRecord } from "./section";

export const CODE_INFORMATION_PREFIX = "code:";
export const DIAGRAM_INFORMATION_PREFIX = "diagram:";

export type InformationRef = {
  /** Native, commit-independent identity. */
  id: string;
  /** The edition it was read at (the measured commit); null when it maps to no source. */
  version: string | null;
  /** `id@version`, or the bare id when it has no edition. */
  ref: string;
  /** False when nothing ties it to source: the diagram drew it, and nothing says where it lives. */
  mapped: boolean;
  /** The source it resolves to, for drill-down. */
  source: { path: string; symbol?: string } | null;
};

function versioned(id: string, version: string | null, source: InformationRef["source"]): InformationRef {
  return { id, version, ref: version ? `${id}@${version}` : id, mapped: source !== null, source };
}

/** The native id of a measured asset: its repository, path and symbol; its own id only when it names neither. */
export function assetInformation(repository: string, commit: string, record: Pick<CodeAssetRecord, "id" | "path" | "symbol">): InformationRef {
  if (!record.path && !record.symbol) {
    return versioned(`${CODE_INFORMATION_PREFIX}${repository}!${record.id}`, commit, null);
  }
  const source = { path: record.path ?? "", ...(record.symbol ? { symbol: record.symbol } : {}) };
  return versioned(`${CODE_INFORMATION_PREFIX}${codeAssetKey(repository, record.path, record.symbol)}`, commit, source);
}

/** The native id of a file in a repository. */
export function fileInformation(repository: string, commit: string, path: string): InformationRef {
  return versioned(`${CODE_INFORMATION_PREFIX}${codeAssetKey(repository, path)}`, commit, { path });
}

/** The id of an entity the diagram drew without any source behind it. */
export function diagramInformation(entity: string): InformationRef {
  return versioned(`${DIAGRAM_INFORMATION_PREFIX}${entity}`, null, null);
}

/** Split `id@version` into its parts; a bare id has no version. */
export function parseRef(ref: string): { id: string; version: string | null } {
  const at = ref.lastIndexOf("@");
  const version = at > 0 ? ref.slice(at + 1) : "";
  // An edition is a commit-like word (no dot, no slash); an `@` inside a scoped or dotted path is part of the id.
  if (!/^[0-9A-Za-z_-]+$/.test(version)) return { id: ref, version: null };
  return { id: ref.slice(0, at), version };
}

/** What the resolver reads: the entities the diagram draws, and the measured assets drawn as them. */
export type InformationInput = {
  entities: readonly { id: string; evidence?: string | null }[];
  /** The measured repository and commit, or null when no code was measured. */
  code: {
    repository: string;
    commit: string;
    assets: readonly { record: Pick<CodeAssetRecord, "id" | "path" | "symbol">; entity: string; info: InformationRef }[];
  } | null;
};

export type InformationIndex = {
  /** The edition every mapped id was read at. */
  edition: string | null;
  byEntity: ReadonlyMap<string, InformationRef>;
  byAsset: ReadonlyMap<string, InformationRef>;
  /** Native id to the entity that draws it. */
  entityOf: ReadonlyMap<string, string>;
};

/**
 * Resolve every drawn entity to its native information id: the file-level
 * asset drawn as it, else the path of any asset drawn as it, else the source
 * file its first code block names, else an unmapped `diagram:` id.
 */
export function resolveInformation(input: InformationInput): InformationIndex {
  const code = input.code;
  const byAsset = new Map<string, InformationRef>();
  const drawnAs = new Map<string, InformationRef[]>();
  for (const asset of code?.assets ?? []) {
    byAsset.set(asset.record.id, asset.info);
    const own = drawnAs.get(asset.entity) ?? [];
    // A file-level asset (no symbol) speaks for the whole entity; a symbol's file stands in otherwise.
    const fileLevel = asset.record.path && code
      ? asset.record.symbol
        ? fileInformation(code.repository, code.commit, asset.record.path)
        : asset.info
      : asset.info;
    own.push(fileLevel);
    drawnAs.set(asset.entity, own);
  }

  const byEntity = new Map<string, InformationRef>();
  const entityOf = new Map<string, string>();
  for (const entity of input.entities) {
    const candidates = drawnAs.get(entity.id) ?? [];
    const info =
      candidates.find((ref) => ref.mapped && !ref.source?.symbol) ??
      candidates[0] ??
      (code && entity.evidence ? fileInformation(code.repository, code.commit, entity.evidence) : diagramInformation(entity.id));
    byEntity.set(entity.id, info);
    if (!entityOf.has(info.id)) entityOf.set(info.id, entity.id);
  }
  // A symbol-level asset still resolves back to the entity that draws it.
  for (const asset of code?.assets ?? []) {
    if (!entityOf.has(asset.info.id)) entityOf.set(asset.info.id, asset.entity);
  }
  return { edition: code?.commit ?? null, byEntity, byAsset, entityOf };
}

/**
 * The entity that draws a native id or versioned ref, and whether the ref was
 * read at another edition than the one on screen. Null when nothing draws it.
 */
export function entityForRef(index: InformationIndex, ref: string): { entity: string; stale: boolean } | null {
  const { id, version } = parseRef(ref);
  const entity = index.entityOf.get(id);
  if (!entity) return null;
  return { entity, stale: version !== null && index.edition !== null && version !== index.edition };
}

/** The native id of an asset id or entity id, whichever it names. */
export function informationOf(index: InformationIndex, subject: string): InformationRef | undefined {
  return index.byAsset.get(subject) ?? index.byEntity.get(subject);
}
