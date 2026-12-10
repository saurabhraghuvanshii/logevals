import { eq } from "drizzle-orm";
import { z } from "zod";
import { DEFAULT_MAX_RECORD_TOKENS } from "@/core/ingest/normalise";
import { emptyStats, ingestBatches } from "@/core/ingest/pipeline";
import { readJsonlLines } from "@/core/ingest/reader";
import { logRecords, projects } from "@/db/schema";
import type { JobHandler } from "../handlers";

export const ingestPayloadSchema = z.object({
  projectId: z.string().min(1),
  filePath: z.string().min(1),
  maxTokens: z.number().int().positive().default(DEFAULT_MAX_RECORD_TOKENS),
});

const BATCH_SIZE = 500;
const PROGRESS_EVERY_MS = 500;

export const ingestJob: JobHandler = async (job, ctx) => {
  const payload = ingestPayloadSchema.parse(job.payload);
  const project = ctx.db.select().from(projects).where(eq(projects.id, payload.projectId)).get();
  if (!project) throw new Error(`Project ${payload.projectId} not found`);

  const stats = emptyStats();
  let lastReport = 0;
  const report = (force = false) => {
    if (!force && Date.now() - lastReport < PROGRESS_EVERY_MS) return;
    lastReport = Date.now();
    ctx.setProgress({ stage: "ingest", ...stats });
  };

  const batches = ingestBatches(
    readJsonlLines(payload.filePath),
    { maxTokens: payload.maxTokens, redact: project.redact, batchSize: BATCH_SIZE },
    stats,
  );
  for await (const batch of batches) {
    if (ctx.signal.aborted) throw new Error("Ingest aborted");
    const inserted = ctx.db.transaction((tx) => {
      let n = 0;
      for (const r of batch) {
        n += tx
          .insert(logRecords)
          .values({
            projectId: project.id,
            externalId: r.externalId,
            hash: r.hash,
            ts: r.ts,
            incumbentModel: r.incumbentModel,
            request: r.request,
            incumbentOutput: r.incumbentOutput,
            promptTokens: r.usage.promptTokens ?? 0,
            completionTokens: r.usage.completionTokens ?? 0,
            tokensEstimated: r.tokensEstimated,
            latencyMs: r.latencyMs,
            taskKind: r.taskKind,
          })
          .onConflictDoNothing()
          .run().changes;
      }
      return n;
    });
    stats.accepted += inserted;
    stats.duplicates += batch.length - inserted;
    report();
  }
  report(true);
  ctx.log.info("ingest finished", {
    linesRead: stats.linesRead,
    accepted: stats.accepted,
    duplicates: stats.duplicates,
    rejected: stats.rejected,
  });
};
