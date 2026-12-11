import { readFileSync } from "node:fs";
import { mockPrices, planMockResponse } from "@/core/mock/gateway";
import { modelCatalogSchema } from "@/core/models/catalog";
import { GatewayHttpError, type ChatTransport } from "@/core/replay/types";

export const mockCatalog = modelCatalogSchema.parse(
  JSON.parse(readFileSync("fixtures/mock-catalog.json", "utf8")),
);

export type MockTransport = ChatTransport & { calls: number };

/**
 * The mock gateway's logic as an in-process transport (no HTTP, no delays).
 * `before` can throw to simulate failures for a given call number.
 */
export function mockTransport(
  before?: (call: number, body: Record<string, unknown>) => void,
): MockTransport {
  const prices = mockPrices(mockCatalog);
  const seen = new Set<string>();
  const fn = async (body: Record<string, unknown>, signal: AbortSignal) => {
    fn.calls++;
    before?.(fn.calls, body);
    if (signal.aborted) throw new Error("aborted");
    const key = JSON.stringify(body);
    const plan = planMockResponse(body, prices, { firstTry: !seen.has(key), latencyScale: 0 });
    seen.add(key);
    if (plan.kind === "error") {
      const error = (plan.body as { error: unknown }).error;
      throw new GatewayHttpError(
        plan.status,
        new Headers(plan.headers ?? {}),
        error,
        `HTTP ${plan.status}`,
      );
    }
    const { output } = plan;
    const chunks = [
      ...(output.content === null
        ? []
        : [{ choices: [{ index: 0, delta: { content: output.content } }] }]),
      ...output.toolCalls.map((call, index) => ({
        choices: [{ index: 0, delta: { tool_calls: [{ index, ...call }] } }],
      })),
      {
        choices: [
          {
            index: 0,
            delta: {},
            finish_reason: output.toolCalls.length > 0 ? "tool_calls" : "stop",
          },
        ],
      },
      { choices: [], usage: plan.usage },
    ];
    return {
      headers: new Headers(plan.headers),
      chunks: (async function* () {
        yield* chunks;
      })(),
    };
  };
  fn.calls = 0;
  return fn;
}
