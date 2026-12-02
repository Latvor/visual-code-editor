/**
 * File watcher server — watches diagram source folders and pushes
 * change events via SSE. Configurable via REST API.
 */

import express from "express";
import cors from "cors";
import chokidar from "chokidar";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ActivityLog, grantCovers, readGrant, type Grant } from "./activity";
import { diagramSource, DiagramSourceError } from "./diagram-source";
import { graphAnswer } from "./graph-answer";
import type { PanelPromptOrigin } from "../app/lib/panel-prompt-origin";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(__dirname, ".watch-config.json");

type WatchConfig = {
  id: string;
  path: string;
  debounceMs: number;
  createdAt: string;
};

type WatchEntry = WatchConfig & {
  watcher: chokidar.FSWatcher;
  lastEvent?: string;
};

type PromptMode = "ask" | "edit";

type PanelPromptCodeBlock = {
  id: string;
  path: string;
  lineStart: number;
  lineEnd: number;
  language?: string;
  symbol?: string;
  content?: string;
};

type PanelPromptRequest = {
  pathname: string;
  prompt: string;
  mode: PromptMode;
  panel: {
    kind: string;
    id: string;
    label: string;
  };
  focus: {
    blockIds: string[];
  };
  context: {
    entity?: {
      id?: string;
      kind?: string;
      label?: string;
      description?: string;
    };
    codeBlocks: PanelPromptCodeBlock[];
  };
};

type PanelPromptAnswer = {
  kind: "answer";
  response: string;
};

type PanelPromptEdit = {
  kind: "code-edit";
  response: string;
  edits: Array<{
    blockId: string;
    path: string;
    before: string;
    after: string;
    language?: string;
    symbol?: string;
  }>;
};

type PanelPromptResponse = (PanelPromptAnswer | PanelPromptEdit) & { origin?: PanelPromptOrigin };

type ValidateBodyResult =
  | { ok: true; parsed: PanelPromptRequest }
  | { ok: false; error: string };

type SpawnAgentsOutcome = "ok" | "timeout" | "exit" | "oversize";

type SpawnAgentsResult = {
  outcome: SpawnAgentsOutcome;
  stdout: string;
  stderr: string;
  stdoutBytes: number;
  stderrBytes: number;
  exitCode: number | null;
  elapsedMs: number;
};

type ExtractJsonResult =
  | { parsed: unknown; parsePath: "raw" | "brace" | "fenced" | "lenient" }
  | { parsed: null; parsePath: "degraded" };

export const app = express();
app.use(cors());
app.use(express.json());

const watches = new Map<string, WatchEntry>();
let buildCounter = 0;

// --- SSE ---

/** A connected viewer and the watches it reads. */
type Viewer = { res: express.Response; grant: Grant };
const viewers = new Set<Viewer>();
/** Names this process's event numbering, so a viewer that returns after a restart refreshes in full. */
const STREAM_ID = randomUUID();
/** Unsent bytes a viewer may fall behind by before it is dropped; it comes back and replays within budget. */
const MAX_PENDING_BYTES = 256 * 1024;
const activity = new ActivityLog({
  maxEntries: parseInt(process.env.WATCHER_ACTIVITY_ENTRIES || "", 10) || 1000,
  replayBudget: parseInt(process.env.WATCHER_REPLAY_BUDGET || "", 10) || 64,
});

function send(viewer: Viewer, frame: string) {
  if (viewer.res.writableLength > MAX_PENDING_BYTES) {
    viewers.delete(viewer);
    viewer.res.end();
    return;
  }
  viewer.res.write(frame);
}

/** Record an event for one watch and send it to every viewer whose grant covers that watch. */
function publish(watchId: string, event: string, data: Record<string, unknown>) {
  const entry = activity.append(watchId, event, { watchId, ...data });
  for (const viewer of viewers) {
    if (grantCovers(viewer.grant, watchId)) send(viewer, entry.frame);
  }
}

function frame(event: string, data: Record<string, unknown>) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function wholeNumber(value: unknown): number | null {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== "string" || !/^\d{1,15}$/.test(text)) return null;
  return Number(text);
}

// `?watch=a,b` scopes the stream; `?after=<seq>&stream=<id>` (or Last-Event-ID) is a returning viewer.
app.get("/api/events", (req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const viewer: Viewer = { res, grant: readGrant(req.query.watch) };
  res.write(frame("connected", { stream: STREAM_ID, head: activity.head }));

  const afterSeq = wholeNumber(req.query.after) ?? wholeNumber(req.headers["last-event-id"]);
  if (afterSeq !== null) {
    const stream = typeof req.query.stream === "string" ? req.query.stream : STREAM_ID;
    if (stream !== STREAM_ID) {
      res.write(frame("replay-truncated", { reason: "restarted", skipped: null, head: activity.head }));
    } else {
      const missed = activity.replay(viewer.grant, afterSeq);
      if (missed.skipped > 0) {
        res.write(frame("replay-truncated", { reason: "budget", skipped: missed.skipped, head: missed.head }));
      }
      for (const entry of missed.entries) res.write(entry.frame);
    }
  }

  viewers.add(viewer);
  req.on("close", () => viewers.delete(viewer));
});

// Pages of activity, newest first, under a cut fixed by the first page.
app.get("/api/activity", (req, res) => {
  const cursor = typeof req.query.cursor === "string" ? req.query.cursor : null;
  const limit = wholeNumber(req.query.limit) ?? 50;
  const page = activity.page(readGrant(req.query.watch), cursor, limit);
  if (!page.ok) return res.status(page.status).json({ error: page.error, code: page.code });
  res.json({ items: page.items, next: page.next, cut: page.cut, olderEvicted: page.olderEvicted, stream: STREAM_ID });
});

// --- Watch CRUD ---

app.get("/api/watch", (_req, res) => {
  const configs = Array.from(watches.values()).map(
    ({ id, path, debounceMs, createdAt, lastEvent }) => ({
      id,
      path,
      debounceMs,
      createdAt,
      lastEvent,
    }),
  );
  res.json(configs);
});

app.post("/api/watch", async (req, res) => {
  const { path: watchPath, debounceMs = 500 } = req.body;

  if (!watchPath || typeof watchPath !== "string") {
    return res.status(400).json({ error: "path is required" });
  }

  if (!existsSync(watchPath)) {
    return res.status(400).json({ error: `Path does not exist: ${watchPath}` });
  }

  // Check for duplicate
  for (const entry of watches.values()) {
    if (entry.path === watchPath) {
      return res.status(409).json({ error: "Already watching this path", id: entry.id });
    }
  }

  const id = randomUUID();
  startWatch({ id, path: watchPath, debounceMs, createdAt: new Date().toISOString() });
  await persistConfig();

  res.status(201).json({ id, path: watchPath, debounceMs });
});

app.delete("/api/watch/:id", async (req, res) => {
  const entry = watches.get(req.params.id);
  if (!entry) {
    return res.status(404).json({ error: "Watch not found" });
  }

  await entry.watcher.close();
  watches.delete(req.params.id);
  // Its history leaves the activity window, and continuations naming it stop working.
  activity.revoke(entry.id);
  for (const viewer of viewers) {
    if (viewer.grant !== "*" && viewer.grant.includes(entry.id)) send(viewer, frame("grant-revoked", { watchId: entry.id }));
  }
  await persistConfig();

  res.json({ deleted: true });
});

/** Watch a path and publish one debounced invalidation per burst of changes. */
function startWatch(config: WatchConfig) {
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  const watcher = chokidar.watch(config.path, {
    ignoreInitial: true,
    ignored: /(^|[\/\\])\../,
  });
  const entry: WatchEntry = { ...config, watcher };

  watcher.on("all", (eventType, filePath) => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const buildId = `build-${++buildCounter}`;
      entry.lastEvent = new Date().toISOString();
      publish(config.id, "workspace-invalidated", {
        buildId,
        changedPath: filePath,
        eventType,
        timestamp: entry.lastEvent,
      });
    }, config.debounceMs);
  });

  watches.set(config.id, entry);
  return entry;
}

// --- Config persistence ---

async function persistConfig() {
  const configs: WatchConfig[] = Array.from(watches.values()).map(
    ({ id, path, debounceMs, createdAt }) => ({ id, path, debounceMs, createdAt }),
  );
  await writeFile(CONFIG_PATH, JSON.stringify(configs, null, 2));
}

async function loadConfig() {
  try {
    const raw = await readFile(CONFIG_PATH, "utf-8");
    const configs: WatchConfig[] = JSON.parse(raw);
    for (const config of configs) {
      if (!existsSync(config.path)) continue;
      startWatch(config);
    }
  } catch {
    // No config file yet — that's fine
  }
}

function validateBody(body: unknown): ValidateBodyResult {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "body must be an object" };
  }

  const candidate = body as Record<string, unknown>;
  const { pathname, prompt, mode, panel, focus, context } = candidate;

  if (typeof pathname !== "string" || pathname.length === 0) {
    return { ok: false, error: "pathname must be a non-empty string" };
  }

  if (typeof prompt !== "string" || prompt.trim().length === 0) {
    return { ok: false, error: "prompt must be a non-empty string" };
  }

  if (mode !== "ask" && mode !== "edit") {
    return { ok: false, error: "mode must be ask or edit" };
  }

  if (!panel || typeof panel !== "object") {
    return { ok: false, error: "panel must be an object" };
  }

  const panelRecord = panel as Record<string, unknown>;
  if (
    typeof panelRecord.kind !== "string"
    || typeof panelRecord.id !== "string"
    || typeof panelRecord.label !== "string"
  ) {
    return { ok: false, error: "panel.kind, panel.id, and panel.label must be strings" };
  }

  if (!focus || typeof focus !== "object") {
    return { ok: false, error: "focus must be an object" };
  }

  const focusRecord = focus as Record<string, unknown>;
  if (!Array.isArray(focusRecord.blockIds) || !focusRecord.blockIds.every((id) => typeof id === "string")) {
    return { ok: false, error: "focus.blockIds must be an array of strings" };
  }

  if (!context || typeof context !== "object") {
    return { ok: false, error: "context must be an object" };
  }

  const contextRecord = context as Record<string, unknown>;
  if (!Array.isArray(contextRecord.codeBlocks)) {
    return { ok: false, error: "context.codeBlocks must be an array" };
  }

  const parsedCodeBlocks: PanelPromptCodeBlock[] = [];
  for (const block of contextRecord.codeBlocks) {
    if (!block || typeof block !== "object") {
      return { ok: false, error: "context.codeBlocks entries must be objects" };
    }

    const blockRecord = block as Record<string, unknown>;
    if (
      typeof blockRecord.id !== "string"
      || typeof blockRecord.path !== "string"
      || typeof blockRecord.lineStart !== "number"
      || typeof blockRecord.lineEnd !== "number"
    ) {
      return {
        ok: false,
        error: "context.codeBlocks entries must include string id/path and numeric lineStart/lineEnd",
      };
    }

    if (blockRecord.language !== undefined && typeof blockRecord.language !== "string") {
      return { ok: false, error: "context.codeBlocks[].language must be a string when present" };
    }

    if (blockRecord.symbol !== undefined && typeof blockRecord.symbol !== "string") {
      return { ok: false, error: "context.codeBlocks[].symbol must be a string when present" };
    }

    if (blockRecord.content !== undefined && typeof blockRecord.content !== "string") {
      return { ok: false, error: "context.codeBlocks[].content must be a string when present" };
    }

    parsedCodeBlocks.push({
      id: blockRecord.id,
      path: blockRecord.path,
      lineStart: blockRecord.lineStart,
      lineEnd: blockRecord.lineEnd,
      language: typeof blockRecord.language === "string" ? blockRecord.language : undefined,
      symbol: typeof blockRecord.symbol === "string" ? blockRecord.symbol : undefined,
      content: typeof blockRecord.content === "string" ? blockRecord.content : undefined,
    });
  }

  if (contextRecord.entity !== undefined && (!contextRecord.entity || typeof contextRecord.entity !== "object")) {
    return { ok: false, error: "context.entity must be an object when present" };
  }

  const entityRecord = (contextRecord.entity as Record<string, unknown> | undefined) ?? undefined;
  for (const key of ["id", "kind", "label", "description"] as const) {
    const value = entityRecord?.[key];
    if (value !== undefined && typeof value !== "string") {
      return { ok: false, error: `context.entity.${key} must be a string when present` };
    }
  }

  return {
    ok: true,
    parsed: {
      pathname,
      prompt,
      mode,
      panel: {
        kind: panelRecord.kind,
        id: panelRecord.id,
        label: panelRecord.label,
      },
      focus: {
        blockIds: focusRecord.blockIds,
      },
      context: {
        entity: entityRecord
          ? {
              id: typeof entityRecord.id === "string" ? entityRecord.id : undefined,
              kind: typeof entityRecord.kind === "string" ? entityRecord.kind : undefined,
              label: typeof entityRecord.label === "string" ? entityRecord.label : undefined,
              description: typeof entityRecord.description === "string" ? entityRecord.description : undefined,
            }
          : undefined,
        codeBlocks: parsedCodeBlocks,
      },
    },
  };
}

function composePrompt(req: PanelPromptRequest): string {
  const focusedBlocks = req.focus.blockIds
    .map((blockId) => req.context.codeBlocks.find((block) => block.id === blockId))
    .filter((block): block is PanelPromptCodeBlock => Boolean(block));
  const panelDescription = req.context.entity?.description?.trim();

  const blockSections = focusedBlocks.length > 0
    ? focusedBlocks.map((block, index) => {
        const blockMeta = [
          `blockId: ${block.id}`,
          `path: ${block.path}`,
          `lines: ${block.lineStart}-${block.lineEnd}`,
          `language: ${block.language || "-"}`,
          `symbol: ${block.symbol || "-"}`,
        ].join("\n");
        return [
          `## Focused Block ${index + 1}`,
          blockMeta,
          "",
          "```",
          block.content || "",
          "```",
        ].join("\n");
      }).join("\n\n")
    : "## Focused Blocks\nNone selected.";

  const responseContract = req.mode === "edit"
    ? [
        "## Response Contract",
        "Return exactly one JSON object and nothing else.",
        "Use this shape:",
        "{",
        '  "kind": "code-edit",',
        '  "response": "Short summary of the edit suggestion.",',
        '  "edits": [',
        "    {",
        '      "blockId": "one of the provided focused block ids",',
        '      "before": "exact current content for that block",',
        '      "after": "your suggested replacement content"',
        "    }",
        "  ]",
        "}",
        "Only use these block ids:",
        req.focus.blockIds.length > 0 ? req.focus.blockIds.map((blockId) => `- ${blockId}`).join("\n") : "- none",
      ].join("\n")
    : [
        "## Response Contract",
        "Respond with plain text only.",
        "Do not return JSON or markdown fences.",
      ].join("\n");

  return [
    `# Panel Prompt (${req.mode})`,
    "",
    "## Route",
    req.pathname,
    "",
    "## Panel",
    `kind: ${req.panel.kind}`,
    `id: ${req.panel.id}`,
    `label: ${req.panel.label}`,
    `description: ${panelDescription || "-"}`,
    "",
    "## User Request",
    req.prompt,
    "",
    blockSections,
    "",
    responseContract,
  ].join("\n");
}

function normalizeForLenientJson(candidate: string): string {
  return candidate
    .replace(/[“”]/g, "\"")
    .replace(/[‘’]/g, "'")
    .replace(/,\s*([}\]])/g, "$1");
}

function extractJson(stdout: string): ExtractJsonResult {
  const trimmed = stdout.trim();

  try {
    return { parsed: JSON.parse(trimmed), parsePath: "raw" };
  } catch {
    // Fall through.
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  const braceCandidate =
    firstBrace >= 0 && lastBrace > firstBrace
      ? trimmed.slice(firstBrace, lastBrace + 1)
      : null;
  if (braceCandidate) {
    try {
      return { parsed: JSON.parse(braceCandidate), parsePath: "brace" };
    } catch {
      // Fall through.
    }
  }

  const fencedMatch = trimmed.match(/```json\s*([\s\S]*?)\s*```/i);
  const fencedCandidate = fencedMatch?.[1] ?? null;
  if (fencedCandidate) {
    try {
      return { parsed: JSON.parse(fencedCandidate), parsePath: "fenced" };
    } catch {
      // Fall through.
    }
  }

  const lenientCandidate = fencedCandidate || braceCandidate || trimmed;
  try {
    return {
      parsed: JSON.parse(normalizeForLenientJson(lenientCandidate)),
      parsePath: "lenient",
    };
  } catch {
    return { parsed: null, parsePath: "degraded" };
  }
}

function sanitizeLogValue(value: string | number | null): string {
  if (value === null) return "-";
  return String(value).trim().replace(/\s+/g, "_") || "-";
}

function logOutcome(fields: Record<string, string | number | null>) {
  const parts = Object.entries(fields).map(([key, value]) => `${key}=${sanitizeLogValue(value)}`);
  console.log(`panel_prompt ${parts.join(" ")}`);
}

function trimExcerpt(text: string, maxChars = 240): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  if (trimmed.length <= maxChars) return trimmed || "-";
  return `${trimmed.slice(0, maxChars - 3)}...`;
}

function trimForDisplay(text: string, maxChars = 4000): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars - 3)}...`;
}

function logFailureExcerpt(requestId: string, stderr: string) {
  console.log(`panel_prompt_detail request_id=${requestId} stderr=${JSON.stringify(trimExcerpt(stderr))}`);
}

function spawnAgents(
  model: string,
  prompt: string,
  timeoutMs: number,
  stdoutCapBytes: number,
): Promise<SpawnAgentsResult> {
  const stderrCapBytes = 32 * 1024;

  return new Promise((resolve) => {
    const startedAt = Date.now();
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let exitCode: number | null = null;
    let settled = false;
    let outcome: SpawnAgentsOutcome | null = null;
    let forceResolveTimer: ReturnType<typeof setTimeout> | undefined;
    let sigkillTimer: ReturnType<typeof setTimeout> | undefined;

    const child = spawn("agents", ["-m", model, "-p", PROJECT_ROOT], {
      // Keep the POSIX process group for timeout cleanup. Windows needs a
      // non-detached child so windowsHide can prevent console creation.
      detached: process.platform !== "win32",
      windowsHide: true,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const finish = () => {
      if (settled || !outcome) return;
      settled = true;
      if (forceResolveTimer) clearTimeout(forceResolveTimer);
      if (sigkillTimer) clearTimeout(sigkillTimer);
      resolve({
        outcome,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        stdoutBytes,
        stderrBytes,
        exitCode,
        elapsedMs: Date.now() - startedAt,
      });
    };

    const appendChunk = (
      chunk: Buffer | string,
      capBytes: number,
      chunks: Buffer[],
      totalBytes: number,
    ) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (totalBytes >= capBytes) {
        return { totalBytes, exceeded: false };
      }

      const nextTotal = totalBytes + buffer.length;
      if (nextTotal <= capBytes) {
        chunks.push(buffer);
      } else {
        chunks.push(buffer.subarray(0, capBytes - totalBytes));
      }

      return {
        totalBytes: nextTotal,
        exceeded: nextTotal > capBytes,
      };
    };

    const killProcessGroup = (signal: NodeJS.Signals) => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        try {
          process.kill(child.pid, signal);
        } catch {
          // Child already exited.
        }
      }
    };

    const terminate = (nextOutcome: SpawnAgentsOutcome) => {
      if (outcome) return;
      outcome = nextOutcome;
      killProcessGroup("SIGTERM");
      sigkillTimer = setTimeout(() => {
        killProcessGroup("SIGKILL");
      }, 2000);
      forceResolveTimer = setTimeout(() => {
        finish();
      }, 2500);
    };

    const timeoutTimer = setTimeout(() => {
      terminate("timeout");
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      const appended = appendChunk(chunk, stdoutCapBytes, stdoutChunks, stdoutBytes);
      stdoutBytes = appended.totalBytes;
      if (appended.exceeded) {
        clearTimeout(timeoutTimer);
        terminate("oversize");
      }
    });

    child.stderr.on("data", (chunk) => {
      const appended = appendChunk(chunk, stderrCapBytes, stderrChunks, stderrBytes);
      stderrBytes = appended.totalBytes;
    });

    child.on("error", (error) => {
      clearTimeout(timeoutTimer);
      if (!outcome) {
        outcome = "exit";
      }
      const appended = appendChunk(Buffer.from(error.message, "utf8"), stderrCapBytes, stderrChunks, stderrBytes);
      stderrBytes = appended.totalBytes;
      finish();
    });

    child.on("exit", (code) => {
      exitCode = code;
      clearTimeout(timeoutTimer);
      if (!outcome) {
        outcome = code === 0 ? "ok" : "exit";
      }
      finish();
    });

    child.stdin.on("error", () => {
      // Ignore broken pipe errors after timeout / forced termination.
    });
    child.stdin.end(prompt);
  });
}

// --- Diagram data ---

const PROJECT_ROOT = join(__dirname, "..");

const DIAGRAM_JSON_PATH = process.env.DIAGRAM_JSON
  || join(PROJECT_ROOT, "dist", "data", "diagram.json");

export function registerDiagramRoutes(router: express.Express, load: ReturnType<typeof diagramSource>) {
  router.get("/api/diagram", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      res.json(await load());
    } catch (error) {
      const bound = error instanceof DiagramSourceError && error.bound;
      res.status(bound ? 503 : 404).json({
        state: "unavailable",
        error: bound ? "The bound diagram graph is unavailable." : "The diagram export is unavailable.",
      });
    }
  });

  router.post("/api/prompt", async (req, res) => {
    try {
      res.json(graphAnswer(await load(), req.body));
    } catch {
      res.json({ state: "unavailable", response: "Graph evidence is unavailable for this question." });
    }
  });
}

registerDiagramRoutes(app, diagramSource(process.env, DIAGRAM_JSON_PATH));

type PanelPromptProvider = { origin: PanelPromptOrigin; run: typeof spawnAgents };

export function panelPromptHandler(provider: PanelPromptProvider): express.RequestHandler {
  return (req, res) => handlePanelPrompt(provider, req, res);
}

async function handlePanelPrompt(provider: PanelPromptProvider, req: express.Request, res: express.Response) {
  const requestId = randomUUID();
  const ref = requestId.slice(0, 8);
  const askModel = process.env.PANEL_PROMPT_ASK_MODEL || "claude-haiku";
  const editModel = process.env.PANEL_PROMPT_EDIT_MODEL || "gpt-high";
  const askTimeoutMs = parseInt(process.env.PANEL_PROMPT_ASK_TIMEOUT_MS || "", 10) || 20000;
  const editTimeoutMs = parseInt(process.env.PANEL_PROMPT_EDIT_TIMEOUT_MS || "", 10) || 45000;
  const enabled = process.env.PANEL_PROMPT_ENABLED !== "0";
  const debugPrompt = process.env.PANEL_PROMPT_DEBUG === "1";

  const validation = validateBody(req.body);
  if (!validation.ok) {
    logOutcome({
      request_id: requestId,
      outcome: "validation_error",
      mode: "-",
      panel: "-",
      model: "-",
      elapsed_ms: 0,
      parse_path: "-",
      stdout_bytes: 0,
      stderr_bytes: 0,
      exit_code: "-",
    });
    logFailureExcerpt(requestId, validation.error);
    return res.json({
      kind: "answer",
      response: `Invalid request. [ref: ${ref}]`,
    } satisfies PanelPromptResponse);
  }

  const panelRequest = validation.parsed;
  const panelKey = `${panelRequest.panel.kind}/${panelRequest.panel.id}`;
  const model = panelRequest.mode === "edit" ? editModel : askModel;

  if (!enabled) {
    logOutcome({
      request_id: requestId,
      outcome: "disabled",
      mode: panelRequest.mode,
      panel: panelKey,
      model,
      elapsed_ms: 0,
      parse_path: "-",
      stdout_bytes: 0,
      stderr_bytes: 0,
      exit_code: "-",
    });
    return res.json({
      kind: "answer",
      response: `Panel prompt is temporarily unavailable in this environment. [ref: ${ref}]`,
    } satisfies PanelPromptResponse);
  }

  if (panelRequest.mode === "edit" && panelRequest.focus.blockIds.length === 0) {
    logOutcome({
      request_id: requestId,
      outcome: "no_focus",
      mode: panelRequest.mode,
      panel: panelKey,
      model,
      elapsed_ms: 0,
      parse_path: "-",
      stdout_bytes: 0,
      stderr_bytes: 0,
      exit_code: "-",
    });
    return res.json({
      kind: "answer",
      response: `Select a code block with 'Use in Prompt' to get a concrete edit suggestion. [ref: ${ref}]`,
    } satisfies PanelPromptResponse);
  }

  const prompt = composePrompt(panelRequest);
  if (debugPrompt) {
    console.log(
      `panel_prompt_debug request_id=${requestId} prompt_bytes=${Buffer.byteLength(prompt, "utf8")}\n---prompt---\n${prompt}\n---end prompt---`,
    );
  }

  const spawnResult = await provider.run(
    model,
    prompt,
    panelRequest.mode === "edit" ? editTimeoutMs : askTimeoutMs,
    panelRequest.mode === "edit" ? 512 * 1024 : 256 * 1024,
  );

  if (spawnResult.outcome !== "ok") {
    logOutcome({
      request_id: requestId,
      outcome: spawnResult.outcome,
      mode: panelRequest.mode,
      panel: panelKey,
      model,
      elapsed_ms: spawnResult.elapsedMs,
      parse_path: "-",
      stdout_bytes: spawnResult.stdoutBytes,
      stderr_bytes: spawnResult.stderrBytes,
      exit_code: spawnResult.exitCode ?? "-",
    });
    logFailureExcerpt(requestId, spawnResult.stderr);

    const degradedMessage =
      spawnResult.outcome === "timeout"
        ? `Panel prompt timed out before the model returned a result. Please retry. [ref: ${ref}]`
        : spawnResult.outcome === "oversize"
          ? `Panel prompt response exceeded the server size limit. Please narrow the request. [ref: ${ref}]`
          : `Panel prompt could not generate a response right now. Please retry. [ref: ${ref}]`;
    return res.json({
      kind: "answer",
      response: degradedMessage,
    } satisfies PanelPromptResponse);
  }

  if (panelRequest.mode === "ask") {
    logOutcome({
      request_id: requestId,
      outcome: "ok",
      mode: panelRequest.mode,
      panel: panelKey,
      model,
      elapsed_ms: spawnResult.elapsedMs,
      parse_path: "-",
      stdout_bytes: spawnResult.stdoutBytes,
      stderr_bytes: spawnResult.stderrBytes,
      exit_code: spawnResult.exitCode ?? "-",
    });
    return res.json({
      kind: "answer",
      response: spawnResult.stdout.trim(),
      origin: provider.origin,
    } satisfies PanelPromptResponse);
  }

  const extracted = extractJson(spawnResult.stdout);
  if (extracted.parsePath === "degraded" || !extracted.parsed || typeof extracted.parsed !== "object") {
    logOutcome({
      request_id: requestId,
      outcome: "parse_fail",
      mode: panelRequest.mode,
      panel: panelKey,
      model,
      elapsed_ms: spawnResult.elapsedMs,
      parse_path: extracted.parsePath,
      stdout_bytes: spawnResult.stdoutBytes,
      stderr_bytes: spawnResult.stderrBytes,
      exit_code: spawnResult.exitCode ?? "-",
    });
    logFailureExcerpt(requestId, spawnResult.stderr);
    return res.json({
      kind: "answer",
      response: `Panel prompt returned an unstructured edit suggestion instead of parseable edits.\n\n${trimForDisplay(spawnResult.stdout)}\n\n[ref: ${ref}]`,
      origin: provider.origin,
    } satisfies PanelPromptResponse);
  }

  const parsedResponse = extracted.parsed as Record<string, unknown>;
  const parsedKind = parsedResponse.kind;
  const rawResponse = typeof parsedResponse.response === "string"
    ? parsedResponse.response
    : "Panel prompt returned an edit suggestion.";
  const rawEdits =
    parsedKind === "code-edit" && Array.isArray(parsedResponse.edits)
      ? parsedResponse.edits
      : [];
  const allowedBlockIds = new Set(panelRequest.focus.blockIds);
  const blockById = new Map(panelRequest.context.codeBlocks.map((block) => [block.id, block]));
  const validatedEdits = rawEdits.flatMap((edit) => {
    if (!edit || typeof edit !== "object") return [];
    const editRecord = edit as Record<string, unknown>;
    if (
      typeof editRecord.blockId !== "string"
      || !allowedBlockIds.has(editRecord.blockId)
      || typeof editRecord.before !== "string"
      || typeof editRecord.after !== "string"
    ) {
      return [];
    }

    const block = blockById.get(editRecord.blockId);
    if (!block) return [];

    return [{
      blockId: editRecord.blockId,
      path: block.path,
      before: editRecord.before,
      after: editRecord.after,
      language: block.language,
      symbol: block.symbol,
    }];
  });

  if (validatedEdits.length === 0) {
    logOutcome({
      request_id: requestId,
      outcome: "ok",
      mode: panelRequest.mode,
      panel: panelKey,
      model,
      elapsed_ms: spawnResult.elapsedMs,
      parse_path: extracted.parsePath,
      stdout_bytes: spawnResult.stdoutBytes,
      stderr_bytes: spawnResult.stderrBytes,
      exit_code: spawnResult.exitCode ?? "-",
    });
    return res.json({
      kind: "answer",
      response: `${rawResponse}\n\nNo valid edits matched the selected focused block(s). [ref: ${ref}]`,
      origin: provider.origin,
    } satisfies PanelPromptResponse);
  }

  logOutcome({
    request_id: requestId,
    outcome: "ok",
    mode: panelRequest.mode,
    panel: panelKey,
    model,
    elapsed_ms: spawnResult.elapsedMs,
    parse_path: extracted.parsePath,
    stdout_bytes: spawnResult.stdoutBytes,
    stderr_bytes: spawnResult.stderrBytes,
    exit_code: spawnResult.exitCode ?? "-",
  });
  return res.json({
    kind: "code-edit",
    response: rawResponse,
    origin: provider.origin,
    edits: validatedEdits,
  } satisfies PanelPromptResponse);
}

app.post("/api/panel-prompt", panelPromptHandler({ origin: "model", run: spawnAgents }));

// Serve static site pages
const SITE_DIR = join(PROJECT_ROOT, "..", "agent-implementation-skill", "execution-philosophy", "diagrams", "site");
app.use("/site", express.static(SITE_DIR));

// --- Start ---

const PORT = parseInt(process.env.WATCHER_PORT || "3001", 10);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await loadConfig();
  app.listen(PORT, () => {
    console.log(`Watcher server on http://localhost:${PORT}`);
    console.log(`  SSE endpoint: http://localhost:${PORT}/api/events`);
    console.log(`  Activity pages: http://localhost:${PORT}/api/activity`);
    console.log(`  Watch API: http://localhost:${PORT}/api/watch`);
    console.log(`  Active watches: ${watches.size}`);
  });
}
