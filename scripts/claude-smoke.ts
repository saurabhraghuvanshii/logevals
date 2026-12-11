/**
 * `pnpm claude:smoke`: one tiny call per Claude model in models.direct.config.ts
 * (plus one tool call), through the same transport and retry path as a real run.
 * Checks the key, model IDs, streaming, tool calls and cost. Costs a few cents.
 * Needs MODEL_PROFILE=direct and ANTHROPIC_API_KEY. Prints synthetic text only.
 */
import { ORDER_TOOLS } from "@/core/mock/synthetic";
import { replayOne, REPLAY_DEFAULTS } from "@/core/replay/replayOne";
import { ReplayError } from "@/core/replay/types";
import { getEnv } from "@/lib/env";
import { loadModelProfile } from "@/lib/models";
import { directTransport } from "@/worker/deps";
import { directModelRules } from "../models.direct.config";

async function main() {
  const env = getEnv();
  if (env.MODEL_PROFILE !== "direct") throw new Error("Set MODEL_PROFILE=direct to run this.");
  const transport = directTransport(env);
  const catalog = loadModelProfile("direct").catalog;
  const price = (id: string, k: "prompt" | "completion") => {
    const v = catalog.models.find((m) => m.id === id)?.pricing_usd_per_million?.[k];
    return v === undefined ? null : Number(v);
  };
  const signal = new AbortController().signal;
  let total = 0;
  let failed = 0;

  const run = async (label: string, modelId: string, request: Parameters<typeof replayOne>[1]) => {
    const model = {
      id: modelId,
      supportsTools: true,
      supportsJsonMode: true,
      inputPricePerMTok: price(modelId, "prompt"),
      outputPricePerMTok: price(modelId, "completion"),
    };
    try {
      const r = await replayOne(transport, request, model, {
        timeoutMs: REPLAY_DEFAULTS.timeoutMs,
        signal,
        retries: 2,
      });
      total += r.costUsd ?? 0;
      const answer = r.output.toolCalls.length
        ? r.output.toolCalls.map((c) => `${c.function.name}(${c.function.arguments})`).join(" ")
        : JSON.stringify((r.output.content ?? "").slice(0, 40));
      console.log(
        `ok   ${label.padEnd(24)} ${r.finishReason.padEnd(10)} ttft ${String(Math.round(r.ttftMs ?? 0)).padStart(5)}ms  tokens ${r.usage?.promptTokens ?? "?"}/${r.usage?.completionTokens ?? "?"}  $${(r.costUsd ?? 0).toFixed(5)}  dropped [${r.droppedParams.join(",")}]  ${answer}`,
      );
    } catch (err) {
      failed++;
      if (err instanceof ReplayError) {
        console.log(
          `FAIL ${label.padEnd(24)} ${err.kind}: ${err.message} (retries ${err.retries})`,
        );
        if (err.kind === "insufficient_quota" || err.kind === "auth") throw err;
      } else throw err;
    }
  };

  console.log(`Claude API smoke test: ${Object.keys(directModelRules).length} models\n`);
  for (const id of Object.keys(directModelRules)) {
    await run(id, id, {
      messages: [
        { role: "system", content: "Reply with exactly one lowercase word." },
        { role: "user", content: "Say ok." },
      ],
      temperature: 0,
    });
  }
  const toolModel = "claude-sonnet-5";
  await run(`${toolModel} (tools)`, toolModel, {
    messages: [
      { role: "system", content: "Use the tools to look up orders." },
      { role: "user", content: "What's the status of order OD123456?" },
    ],
    tools: ORDER_TOOLS,
  });
  console.log(
    `\n${failed === 0 ? "All calls worked." : `${failed} call(s) failed.`} Total cost: $${total.toFixed(4)}`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? `${err.name}: ${err.message}` : err);
  process.exit(1);
});
