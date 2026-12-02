import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { DiagramData } from "../app/lib/diagram-elements";
import { isDiagramData, isRecord } from "../app/lib/diagram-payload";

export class DiagramSourceError extends Error {
  constructor(readonly bound: boolean, cause: unknown) {
    super(bound ? "The bound diagram graph is unavailable." : "The diagram export is unavailable.", { cause });
  }
}

/** Bind an editioned diagram projection by its Membus namespace and record id. */
export function diagramSource(env: NodeJS.ProcessEnv, exportPath: string) {
  const { MEMBUS_URL: endpoint, DIAGRAM_GRAPH_NAMESPACE: namespace, DIAGRAM_GRAPH_RECORD: record } = env;
  const bound = [namespace, record].some((value) => value !== undefined);
  return async (): Promise<DiagramData> => {
    try {
      if (bound) {
        if (!endpoint || !namespace || !record) throw new Error("Incomplete diagram graph binding");
        const key = `records/${record}`;
        const url = `${endpoint.replace(/\/+$/, "")}/v2/kv/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
        if (!response.ok) throw new Error(`Graph read returned ${response.status}`);
        const row: unknown = await response.json();
        if (!isRecord(row) || !Array.isArray(row.value)) throw new Error("Invalid graph record bytes");
        const document: unknown = JSON.parse(Buffer.from(row.value).toString("utf8"));
        const data = isRecord(document) && document.format === "g60-agent-system/0.1" ? document.content : document;
        if (!isDiagramData(data) || !data.edition) throw new Error("Invalid diagram graph projection");
        return data;
      }

      const raw = await readFile(exportPath, "utf8");
      const data: unknown = JSON.parse(raw);
      if (!isDiagramData(data)) throw new Error("Invalid diagram export");
      return data;
    } catch (cause) {
      throw new DiagramSourceError(bound, cause);
    }
  };
}

/** Content identity for legacy exports that carry no declared graph edition. */
export function diagramEdition(data: DiagramData): string {
  return data.edition ?? `sha256:${createHash("sha256").update(JSON.stringify(data)).digest("hex")}`;
}
