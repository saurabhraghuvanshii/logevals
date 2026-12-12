/**
 * `pnpm demo:seed`: writes the synthetic demo log file. Every request is fake
 * (templates plus variation, see src/core/demo/workload.ts); the answers are
 * real: each request is sent once to the active profile's incumbent model, and
 * its answer, token usage and latency are saved as the "production log".
 *
 *   MODEL_PROFILE=mock    answers from the mock gateway (free; run `pnpm mock:gateway` first)
 *   MODEL_PROFILE=direct  answers from the Claude API (costs money; see --max-usd)
 *   MODEL_PROFILE=real    answers through the configured gateway
 *
 * Flags: --records 5000  --out data/demo/demo-logs.jsonl  --seed 42  --days 7
 *        --start 2026-11-30  --concurrency 8  --max-usd 5
 *
 * Safe to stop and re-run: finished records are kept and skipped. Prints counts
 * and cost only, never log content.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import pLimit from "p-limit";
import { z } from "zod";
import { generateDemoRecords, toDemoLogLine, type DemoRecord } from "@/core/demo/workload";
import { SYNTHETIC_TASKS } from "@/core/mock/synthetic";
import { replayOne, REPLAY_DEFAULTS } from "@/core/replay/replayOne";
import { ReplayError, type ChatTransport } from "@/core/replay/types";
import { getEnv, type Env } from "@/lib/env";
import { createChatClient, streamingTransport } from "@/lib/gateway";
import { loadModelProfile } from "@/lib/models";
import { directTransport } from "@/worker/deps";

const argsSchema = z.object({
  records: z.coerce.number().int().positive().default(5000),
  out: z.string().min(1).default("data/demo/demo-logs.jsonl"),
  seed: z.coerce.number().int().default(42),
  days: z.coerce.number().int().positive().max(60).default(7),
  start: z.iso.date().default("2026-11-30"),
  concurrency: z.coerce.number().int().positive().max(64).optional(),
  "max-usd": z.coerce.number().positive().default(5),
});

class BudgetReached extends Error {
  override readonly name = "BudgetReached";
}

function transportFor(env: Env): ChatTransport {
  if (env.MODEL_PROFILE === "direct") return directTransport(env);
  if (!env.GATEWAY_BASE_URL || !env.GATEWAY_API_KEY) {
    throw new Error("GATEWAY_BASE_URL and GATEWAY_API_KEY are needed for this profile");
  }
  return streamingTransport(
    createChatClient({
      baseURL: env.GATEWAY_BASE_URL,
      apiKey: env.GATEWAY_API_KEY,
      maxRetries: 0,
      timeoutMs: REPLAY_DEFAULTS.timeoutMs + 5_000,
    }),
  );
}

/** IDs already written to the output file, so a re-run continues where it stopped. */
function writtenIds(path: string): Set<string> {
  const ids = new Set<string>();
  if (!existsSync(path)) return ids;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const parsed = z.object({ id: z.string() }).safeParse(JSON.parse(line));
    if (parsed.success) ids.add(parsed.data.id);
  }
  return ids;
}

async function main() {
  const args = argsSchema.parse(
    parseArgs({
      options: {
        records: { type: "string" },
        out: { type: "string" },
        seed: { type: "string" },
        days: { type: "string" },
        start: { type: "string" },
        concurrency: { type: "string" },
        "max-usd": { type: "string" },
      },
    }).values,
  );
  const env = getEnv();
  const incumbent = loadModelProfile(env.MODEL_PROFILE).incumbent;
  if (!incumbent) throw new Error(`No incumbent model in the "${env.MODEL_PROFILE}" profile`);
  const transport = transportFor(env);
  const outPath = resolve(args.out);
  mkdirSync(dirname(outPath), { recursive: true });

  const records = generateDemoRecords({
    records: args.records,
    seed: args.seed,
    start: new Date(`${args.start}T00:00:00Z`),
    days: args.days,
  });
  const done = writtenIds(outPath);
  const todo = records.filter((r) => !done.has(r.id));
  const counts = SYNTHETIC_TASKS.map(
    (t) => `${t} ${records.filter((r) => r.task === t).length}`,
  ).join(", ");
  console.log(
    `Synthetic demo logs: ${records.length} records (${counts}), ${args.days} days from ${args.start}.`,
  );
  console.log(
    `Incumbent ${incumbent.id} (profile ${env.MODEL_PROFILE}). ${done.size} already written, ${todo.length} to go. Budget $${args["max-usd"]}.`,
  );

  const abort = new AbortController();
  const limit = pLimit(args.concurrency ?? env.REPLAY_CONCURRENCY);
  let spent = 0;
  let written = 0;
  let unpriced = 0;
  let failed = 0;
  let stopped: Error | null = null;

  const one = async (record: DemoRecord) => {
    if (stopped) return;
    if (spent >= args["max-usd"]) {
      stopped = new BudgetReached(`Budget of $${args["max-usd"]} reached`);
      return;
    }
    try {
      const r = await replayOne(
        transport,
        { messages: record.messages, ...(record.tools ? { tools: record.tools } : {}) },
        incumbent,
        { timeoutMs: REPLAY_DEFAULTS.timeoutMs, signal: abort.signal },
      );
      const cost = r.costUsd ?? r.catalogCostUsd;
      if (cost === null) unpriced++;
      spent += cost ?? 0;
      // One synchronous append per record keeps lines whole when calls finish together.
      appendFileSync(
        outPath,
        toDemoLogLine(record, incumbent.id, {
          output: r.output,
          usage: r.usage,
          latencyMs: r.totalMs,
        }) + "\n",
      );
      written++;
      if (written % 100 === 0) {
        console.log(`  ${written}/${todo.length} written, $${spent.toFixed(2)} spent`);
      }
    } catch (err) {
      if (err instanceof ReplayError) {
        // Out of credit or a bad key will fail every call: stop instead of burning through the list.
        if (err.kind === "insufficient_quota" || err.kind === "auth") {
          stopped ??= err;
          abort.abort();
        } else if (err.kind !== "aborted") {
          failed++;
          console.log(`  ${record.id} failed: ${err.kind}`);
        }
        return;
      }
      throw err;
    }
  };

  await Promise.all(todo.map((r) => limit(() => one(r))));

  const total = done.size + written;
  console.log(
    `\nWrote ${written} records ($${spent.toFixed(2)}). ${total}/${records.length} in ${args.out}.` +
      (unpriced > 0 ? ` ${unpriced} calls had no cost or price, so the spend is understated.` : ""),
  );
  const finalStop = stopped as Error | null;
  if (finalStop) console.log(`Stopped early: ${finalStop.message}. Re-run to continue.`);
  if (failed > 0) console.log(`${failed} calls failed. Re-run to retry them.`);
  if (finalStop || failed > 0) process.exit(1);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? `${err.name}: ${err.message}` : err);
  process.exit(1);
});
