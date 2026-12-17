import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { panelPromptOriginLabel, readPanelPromptOrigin } from "../../app/lib/panel-prompt-origin";
import { panelPromptHandler } from "../../server/watcher";
import { jsonPost, listen } from "./diagram-contract-fixture";

test("equal panel response text takes its label from the provider that returned it", async (t) => {
  const text = "Identical panel response.";
  const request = {
    pathname: "/", prompt: "Explain the selected panel.", mode: "ask",
    panel: { id: "node", kind: "file", label: "Node" }, focus: { blockIds: [] }, context: { codeBlocks: [] },
  };
  const app = express();
  app.use(express.json());
  for (const origin of ["model", "fixture"] as const) {
    app.post(`/${origin}/api/panel-prompt`, panelPromptHandler({ origin, async run(_model, prompt) {
      assert(prompt.includes(request.prompt));
      return { outcome: "ok", stdout: text, stderr: "", stdoutBytes: text.length, stderrBytes: 0, exitCode: 0, elapsedMs: 0 };
    } }));
  }
  const base = await listen(t, app);
  for (const [origin, label] of [["model", "Model-generated"], ["fixture", "Fixture-backed"]]) {
    const reply = await jsonPost(`${base}/${origin}/api/panel-prompt`, request);
    assert.equal(reply.status, 200);
    const answer = await reply.json();
    assert.deepEqual(answer, { kind: "answer", response: text, origin });
    assert.equal(panelPromptOriginLabel(readPanelPromptOrigin(answer.origin)), label);
  }
  assert.equal(panelPromptOriginLabel(readPanelPromptOrigin(undefined)), undefined);
});
