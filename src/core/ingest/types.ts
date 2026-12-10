import { z } from "zod";

/** A content part (text, image, ...). Unknown part types are kept as-is. */
export const contentPartSchema = z.looseObject({ type: z.string() });

export const toolCallSchema = z.looseObject({
  id: z.string().optional(),
  type: z.literal("function").optional(),
  function: z.object({ name: z.string().min(1), arguments: z.string() }),
});

export const chatMessageSchema = z.looseObject({
  role: z.enum(["system", "developer", "user", "assistant", "tool", "function"]),
  content: z.union([z.string(), z.array(contentPartSchema), z.null()]).optional(),
  name: z.string().optional(),
  tool_calls: z.array(toolCallSchema).optional(),
  tool_call_id: z.string().optional(),
});

export const toolDefSchema = z.looseObject({
  type: z.literal("function"),
  function: z.looseObject({
    name: z.string().min(1),
    description: z.string().optional(),
    parameters: z.unknown().optional(),
  }),
});

export type ChatMessage = z.infer<typeof chatMessageSchema>;
export type ToolDef = z.infer<typeof toolDefSchema>;
export type ToolCall = z.infer<typeof toolCallSchema>;

export const taskKinds = ["chat", "extraction", "classification", "tool_call", "other"] as const;
export type TaskKind = (typeof taskKinds)[number];

export type ReplayableRequest = {
  messages: ChatMessage[];
  tools?: ToolDef[];
  toolChoice?: unknown;
  responseFormat?: unknown;
  temperature?: number;
};

export type IncumbentOutput = { content: string | null; toolCalls: ToolCall[] };

export type NormalisedRecord = {
  externalId: string | null;
  ts: Date | null;
  incumbentModel: string;
  request: ReplayableRequest;
  incumbentOutput: IncumbentOutput;
  usage: { promptTokens: number | null; completionTokens: number | null };
  /** True when token counts were estimated from characters because `usage` was missing. */
  tokensEstimated: boolean;
  latencyMs: number | null;
  taskKind: TaskKind;
  hash: string;
};

export const rejectReasons = [
  "invalid_json",
  "unknown_shape",
  "missing_model",
  "no_messages",
  "streaming_fragment",
  "empty_output",
  "too_many_tokens",
] as const;
export type RejectReason = (typeof rejectReasons)[number];

export class IngestRejection extends Error {
  override readonly name = "IngestRejection";
  constructor(readonly reason: RejectReason) {
    super(reason);
  }
}
