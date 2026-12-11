import type { ReplayableRequest } from "@/core/ingest/types";

export type ReplayModel = { id: string; supportsTools: boolean; supportsJsonMode: boolean };

export const skipReasons = ["no_tool_support", "no_json_mode"] as const;
export type SkipReason = (typeof skipReasons)[number];

function wantsJson(responseFormat: unknown): boolean {
  if (typeof responseFormat !== "object" || responseFormat === null) return false;
  const type = (responseFormat as { type?: unknown }).type;
  return type === "json_object" || type === "json_schema";
}

/** Capability guard: cases the model cannot run as logged are skipped, not degraded. */
export function skipReason(request: ReplayableRequest, model: ReplayModel): SkipReason | null {
  if ((request.tools?.length ?? 0) > 0 && !model.supportsTools) return "no_tool_support";
  if (wantsJson(request.responseFormat) && !model.supportsJsonMode) return "no_json_mode";
  return null;
}

/**
 * The logged request with only `model` changed, streamed with usage. `provider.
 * require_parameters` makes RouterPlus fail instead of routing to a provider that
 * would silently drop `tools` or `response_format`.
 */
export function buildReplayBody(
  request: ReplayableRequest,
  modelId: string,
): Record<string, unknown> {
  return {
    model: modelId,
    messages: request.messages,
    ...(request.tools ? { tools: request.tools } : {}),
    ...(request.toolChoice === undefined ? {} : { tool_choice: request.toolChoice }),
    ...(request.responseFormat === undefined ? {} : { response_format: request.responseFormat }),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    stream: true,
    stream_options: { include_usage: true },
    provider: { require_parameters: true },
  };
}
