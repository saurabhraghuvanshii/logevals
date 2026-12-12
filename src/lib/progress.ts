/** Turns a job's stored `progress` (written by the worker handlers) into a label and a fraction. */
import { z } from "zod";

const counted = z.looseObject({
  stage: z.string(),
  done: z.number(),
  total: z.number(),
});
const ingest = z.looseObject({
  stage: z.literal("ingest"),
  linesRead: z.number(),
  accepted: z.number(),
  duplicates: z.number(),
  rejected: z.record(z.string(), z.number()),
});
const staged = z.looseObject({ stage: z.string() });

const STAGE_LABELS: Record<string, string> = {
  ingest: "Reading lines",
  embedding: "Embedding requests",
  clustering: "Finding task clusters",
  labelling: "Naming clusters",
  sampling: "Sampling eval cases",
  replay: "Replaying on candidate models",
  score: "Scoring answers",
  done: "Finished",
};

export type ProgressView = { label: string; fraction: number | null; detail: string | null };

export function describeProgress(progress: unknown): ProgressView {
  const i = ingest.safeParse(progress);
  if (i.success) {
    const rejected = Object.values(i.data.rejected).reduce((s, n) => s + n, 0);
    return {
      label: STAGE_LABELS.ingest ?? "Reading lines",
      fraction: null,
      detail: `${i.data.linesRead.toLocaleString("en-US")} lines read · ${i.data.accepted.toLocaleString("en-US")} accepted · ${i.data.duplicates.toLocaleString("en-US")} duplicates · ${rejected.toLocaleString("en-US")} rejected`,
    };
  }
  const c = counted.safeParse(progress);
  if (c.success) {
    const { stage, done, total } = c.data;
    return {
      label: STAGE_LABELS[stage] ?? stage,
      fraction: total > 0 ? Math.min(1, done / total) : null,
      detail: `${done.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`,
    };
  }
  const s = staged.safeParse(progress);
  if (s.success) {
    return { label: STAGE_LABELS[s.data.stage] ?? s.data.stage, fraction: null, detail: null };
  }
  return { label: "Waiting for the worker", fraction: null, detail: null };
}

/** Rejected-line counts from an ingest job's progress, largest first. */
export function ingestRejections(progress: unknown): { reason: string; count: number }[] {
  const i = ingest.safeParse(progress);
  if (!i.success) return [];
  return Object.entries(i.data.rejected)
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);
}

export const REJECT_REASON_HELP: Record<string, string> = {
  invalid_json: "Line is not valid JSON",
  unknown_shape: "Not an OpenAI chat request/response pair",
  missing_model: "No model name on the line",
  no_messages: "Request has no messages",
  streaming_fragment: "A streaming chunk, not a whole response",
  empty_output: "Response has no text and no tool calls",
  too_many_tokens: "Longer than the token limit per record",
};
