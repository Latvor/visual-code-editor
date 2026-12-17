import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { isDiagramData } from "../../app/lib/diagram-payload";
import { diagramSource } from "../../server/diagram-source";
import { registerDiagramRoutes } from "../../server/watcher";
import { listen, standardExport } from "./diagram-contract-fixture";

test("a bound diagram follows the current stored record with no export file dependency", async (t) => {
  let edition: string | null = "graph-1";
  let reads = 0;
  const projected = standardExport({}, "graph-1");
  const resident = await listen(t, (request, response) => {
    assert.equal(request.url, "/v2/kv/test-graphs/records%2Fdiagram");
    reads += 1;
    if (!edition) return response.writeHead(404).end();
    const data = { ...projected, edition, details: { [edition]: { label: edition } } };
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ value: [...Buffer.from(JSON.stringify(data))] }));
  });
  const env = { MEMBUS_URL: resident, DIAGRAM_GRAPH_NAMESPACE: "test-graphs", DIAGRAM_GRAPH_RECORD: "diagram" };
  const app = express();
  registerDiagramRoutes(app, diagramSource(env, "tests/fixtures/diagram-data.json"));
  const url = `${await listen(t, app)}/api/diagram`;
  for (const next of ["graph-1", "graph-2"]) {
    edition = next;
    const reply = await fetch(url);
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get("cache-control"), "no-store");
    const data: unknown = await reply.json();
    assert(isDiagramData(data));
    assert.equal(data.edition, next);
    assert.deepEqual(Object.keys(data.details), [next]);
  }
  edition = null;
  const reply = await fetch(url);
  assert.equal(reply.status, 503);
  assert.equal((await reply.json()).state, "unavailable");
  assert.equal(reads, 3);

  edition = "graph-3";
  const withoutExport = diagramSource(env, "tests/fixtures/nonexistent-diagram.json");
  assert.equal((await withoutExport()).edition, "graph-3");
});
