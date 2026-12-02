import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer, type RequestListener } from "node:http";
import type { TestContext } from "node:test";
import type { DiagramData } from "../../app/lib/diagram-elements";

export function standardExport(metadata: Record<string, unknown> = {}, edition?: string): DiagramData {
  const args = ["-B", "src/visual_code_editor/export_json_cli.py", "-"];
  if (edition) args.push("--graph-edition", edition);
  const run = spawnSync(process.env.PYTHON || "python", args, {
    input: JSON.stringify({ metadata }), encoding: "utf8", windowsHide: true,
  });
  assert.equal(run.status, 0, run.error?.message || run.stderr);
  return JSON.parse(run.stdout);
}

export async function listen(t: TestContext, handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

export function jsonPost(url: string, body: unknown) {
  return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
