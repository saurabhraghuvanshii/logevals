import { z } from "zod";
import { chatMessageSchema, taskKinds, toolCallSchema, toolDefSchema } from "@/core/ingest/types";
import type { IncumbentOutput, ReplayableRequest, TaskKind } from "@/core/ingest/types";
import { STRATA, type Stratum } from "@/core/sample/types";

/**
 * One line of the eval-set export. Field names follow the Braintrust dataset
 * record (`id`, `input`, `expected`, `metadata`, `tags`), so the file imports
 * as is. `input` is an OpenAI chat request; `expected` is the incumbent's message.
 */
export const evalSetLineSchema = z.object({
  id: z.string().min(1),
  input: z.object({
    messages: z.array(chatMessageSchema).min(1),
    tools: z.array(toolDefSchema).optional(),
    tool_choice: z.unknown().optional(),
    response_format: z.unknown().optional(),
    temperature: z.number().optional(),
  }),
  expected: z.object({
    role: z.literal("assistant"),
    content: z.string().nullable(),
    tool_calls: z.array(toolCallSchema).optional(),
  }),
  metadata: z.object({
    record_id: z.number().int(),
    external_id: z.string().nullable(),
    cluster_id: z.string(),
    cluster_label: z.string(),
    task_kind: z.enum(taskKinds),
    stratum: z.enum(STRATA),
    pinned: z.boolean(),
    incumbent_model: z.string(),
  }),
  tags: z.array(z.string()),
});

export type EvalSetLine = z.infer<typeof evalSetLineSchema>;

export type EvalCaseExport = {
  caseId: string;
  recordId: number;
  externalId: string | null;
  clusterId: string;
  clusterLabel: string;
  taskKind: TaskKind;
  stratum: Stratum;
  pinned: boolean;
  incumbentModel: string;
  request: ReplayableRequest;
  output: IncumbentOutput;
};

export function toOpenAIRequest(r: ReplayableRequest): EvalSetLine["input"] {
  return {
    messages: r.messages,
    ...(r.tools ? { tools: r.tools } : {}),
    ...(r.toolChoice === undefined ? {} : { tool_choice: r.toolChoice }),
    ...(r.responseFormat === undefined ? {} : { response_format: r.responseFormat }),
    ...(r.temperature === undefined ? {} : { temperature: r.temperature }),
  };
}

export function toEvalSetLine(c: EvalCaseExport): EvalSetLine {
  return {
    id: c.caseId,
    input: toOpenAIRequest(c.request),
    expected: {
      role: "assistant",
      content: c.output.content,
      ...(c.output.toolCalls.length > 0 ? { tool_calls: c.output.toolCalls } : {}),
    },
    metadata: {
      record_id: c.recordId,
      external_id: c.externalId,
      cluster_id: c.clusterId,
      cluster_label: c.clusterLabel,
      task_kind: c.taskKind,
      stratum: c.stratum,
      pinned: c.pinned,
      incumbent_model: c.incumbentModel,
    },
    tags: [c.stratum, c.taskKind],
  };
}

export function toJsonl(lines: readonly EvalSetLine[]): string {
  return lines.map((l) => JSON.stringify(l)).join("\n") + (lines.length > 0 ? "\n" : "");
}

/** Parses an exported file back; throws with the line number on the first bad line. */
export function parseEvalSetJsonl(text: string): EvalSetLine[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, i) => {
      const parsed = evalSetLineSchema.safeParse(JSON.parse(line));
      if (!parsed.success) throw new Error(`Eval set line ${i + 1} is invalid`);
      return parsed.data;
    });
}
