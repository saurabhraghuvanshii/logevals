/**
 * Local OpenAI-compatible mock of the RouterPlus gateway, for runs without credit.
 * Usage: pnpm mock:gateway   (then GATEWAY_BASE_URL=http://localhost:4010/v1)
 *
 * Serves the synthetic `mock/*` models in fixtures/mock-catalog.json. Returns
 * `usage.cost`, `x-tm-attempts` and `x-tm-dropped-params`, rejects more than
 * MOCK_MAX_CONCURRENCY requests at once with 429 + retry-after, and fails about 3% of
 * requests once with a 503. Logs model, status and timing only, never content.
 */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { mockPrices, planMockResponse } from "@/core/mock/gateway";
import { modelCatalogSchema } from "@/core/models/catalog";
import { parseEnvSubset } from "@/lib/env";

const env = parseEnvSubset(
  z.object({
    MOCK_GATEWAY_PORT: z.coerce.number().int().positive().default(4010),
    MOCK_MAX_CONCURRENCY: z.coerce.number().int().positive().default(4),
    MOCK_LATENCY_SCALE: z.coerce.number().min(0).default(0.25),
  }),
  process.env,
);

const catalog = modelCatalogSchema.parse(
  JSON.parse(readFileSync("fixtures/mock-catalog.json", "utf8")),
);
const prices = mockPrices(catalog);
const seen = new Set<string>();
let inFlight = 0;
let counter = 0;

const log = (fields: Record<string, unknown>) =>
  process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), ...fields })}\n`);

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part as Buffer);
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    return null;
  }
}

function pieces(text: string, n: number): string[] {
  const size = Math.max(1, Math.ceil(text.length / n));
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

async function chat(req: IncomingMessage, res: ServerResponse) {
  const started = Date.now();
  if (inFlight >= env.MOCK_MAX_CONCURRENCY) {
    log({ msg: "rate limited", status: 429, inFlight });
    return sendJson(
      res,
      429,
      { error: { message: "Too many concurrent requests", code: "rate_limit_exceeded" } },
      { "retry-after": "1" },
    );
  }
  inFlight++;
  const closed = new AbortController();
  res.on("close", () => closed.abort());
  try {
    const raw = await readBody(req);
    const dedupeKey = JSON.stringify(raw);
    const firstTry = !seen.has(dedupeKey);
    seen.add(dedupeKey);
    const plan = planMockResponse(raw, prices, { firstTry, latencyScale: env.MOCK_LATENCY_SCALE });
    const model = (raw as { model?: unknown } | null)?.model;
    if (plan.kind === "error") {
      log({ msg: "error", model, status: plan.status });
      return sendJson(res, plan.status, plan.body, plan.headers);
    }

    const id = `chatcmpl-mock-${++counter}`;
    const created = Math.floor(Date.now() / 1000);
    const finishReason = plan.output.toolCalls.length > 0 ? "tool_calls" : "stop";
    const wait = (ms: number) =>
      sleep(ms, undefined, { signal: closed.signal }).catch(() => undefined);
    const streamed = (raw as { stream?: unknown }).stream === true;

    if (!streamed) {
      await wait(plan.totalMs);
      sendJson(
        res,
        200,
        {
          id,
          object: "chat.completion",
          created,
          model,
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: plan.output.content,
                ...(plan.output.toolCalls.length > 0 ? { tool_calls: plan.output.toolCalls } : {}),
              },
              finish_reason: finishReason,
            },
          ],
          usage: plan.usage,
        },
        plan.headers,
      );
    } else {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        ...plan.headers,
      });
      const send = (chunk: unknown) => {
        if (!closed.signal.aborted) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      };
      const base = { id, object: "chat.completion.chunk", created, model };
      await wait(plan.ttftMs);
      const parts = plan.output.content === null ? [] : pieces(plan.output.content, 6);
      const gap =
        (plan.totalMs - plan.ttftMs) / Math.max(parts.length + plan.output.toolCalls.length, 1);
      send({ ...base, choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }] });
      for (const text of parts) {
        send({ ...base, choices: [{ index: 0, delta: { content: text }, finish_reason: null }] });
        await wait(gap);
      }
      for (const [index, call] of plan.output.toolCalls.entries()) {
        send({
          ...base,
          choices: [{ index: 0, delta: { tool_calls: [{ index, ...call }] }, finish_reason: null }],
        });
        await wait(gap);
      }
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: finishReason }] });
      const options = (raw as { stream_options?: { include_usage?: unknown } }).stream_options;
      if (options?.include_usage === true) send({ ...base, choices: [], usage: plan.usage });
      if (!closed.signal.aborted) res.end("data: [DONE]\n\n");
    }
    log({
      msg: "ok",
      model,
      task: plan.task,
      stream: streamed,
      attempts: plan.headers["x-tm-attempts"],
      ms: Date.now() - started,
    });
  } finally {
    inFlight--;
  }
}

const server = createServer((req, res) => {
  const path = (req.url ?? "").split("?")[0];
  if (req.method === "POST" && path === "/v1/chat/completions") {
    chat(req, res).catch((err: unknown) => {
      log({ msg: "handler failed", errorName: err instanceof Error ? err.name : "Error" });
      if (!res.headersSent)
        sendJson(res, 500, { error: { message: "Mock gateway error", code: "internal" } });
      else res.end();
    });
    return;
  }
  if (req.method === "GET" && path === "/v1/models") {
    return sendJson(res, 200, {
      object: "list",
      data: catalog.models.map((m) => ({ id: m.id, object: "model", owned_by: "mock" })),
    });
  }
  sendJson(res, 404, { error: { message: "Not found", code: "not_found" } });
});

server.listen(env.MOCK_GATEWAY_PORT, () => {
  log({
    msg: "mock gateway listening",
    url: `http://localhost:${env.MOCK_GATEWAY_PORT}/v1`,
    models: catalog.models.length,
    maxConcurrency: env.MOCK_MAX_CONCURRENCY,
    latencyScale: env.MOCK_LATENCY_SCALE,
  });
});
