import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { registerDiagramRoutes } from "../../server/watcher";
import { jsonPost, listen, standardExport } from "./diagram-contract-fixture";

test("the watcher answers two graph questions for one selection and checks the evidence edition", async (t) => {
  const graph = standardExport({}, "graph-1");
  graph.details = { alpha: { label: "Alpha" }, beta: { label: "Beta" } };
  graph.organizational.root.elements = [{ data: { id: "calls", source: "alpha", target: "beta", kind: "calls" } }];
  const app = express();
  app.use(express.json());
  registerDiagramRoutes(app, async () => graph);
  const url = `${await listen(t, app)}/api/prompt`;
  const selection = [{ id: "alpha", label: "Client label" }, { id: "beta" }];
  async function ask(prompt: string, edition?: string, selected: { id: string }[] = selection) {
    const reply = await jsonPost(url, { pathname: "/", prompt, selection: selected, edition });
    assert.equal(reply.status, 200);
    return (await reply.json()).response as string;
  }

  const outgoing = await ask("What does Alpha call?", "graph-1");
  const incoming = await ask("What calls Alpha?", "graph-1");
  assert.match(outgoing, /Outgoing edges for Alpha\nAlpha → Beta \(calls\)[\s\S]*Graph edition graph-1/);
  assert.match(incoming, /No incoming edges recorded for Alpha[\s\S]*Graph edition graph-1/);
  graph.edition = "graph-2";
  graph.organizational.root.elements = [];
  assert.match(await ask("What does Alpha call?", "graph-1"), /edition has changed/);
  assert.match(await ask("What does Alpha call?", "graph-2"), /No outgoing edges recorded for Alpha[\s\S]*Graph edition graph-2/);
  assert.match(await ask("What does Alpha call?", "graph-2", [{ id: "absent" }]), /evidence is unavailable/i);
});
