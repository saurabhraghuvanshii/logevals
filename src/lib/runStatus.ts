/** Shape of `GET /api/runs/:id` as the run page reads it (server render and polling). */
import { z } from "zod";

const pctl = z.object({ p50: z.number().nullable(), p95: z.number().nullable() });
export const runStatusSchema = z.object({
  run: z.object({
    id: z.string(),
    status: z.enum(["queued", "running", "done", "failed", "cancelled"]),
    profile: z.enum(["real", "mock", "direct"]),
    error: z.string().nullable(),
    estimateUsd: z.number().nullable(),
  }),
  models: z.array(
    z.object({ modelId: z.string(), label: z.string(), role: z.enum(["incumbent", "candidate"]) }),
  ),
  summary: z.array(
    z.object({
      modelId: z.string(),
      ok: z.number(),
      error: z.number(),
      skipped: z.number(),
      errorsByKind: z.record(z.string(), z.number().optional()),
      costUsd: z.number().nullable(),
      notComparable: z.number(),
      totalMs: pctl,
    }),
  ),
  job: z.object({ status: z.string(), progress: z.unknown() }).nullable(),
});
export type RunStatusView = z.infer<typeof runStatusSchema>;
