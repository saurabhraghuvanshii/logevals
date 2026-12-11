import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { runs } from "@/db/schema";
import { reopenRunForScoring } from "@/db/scores";
import { jsonError } from "@/lib/api";
import { enqueueJob } from "@/worker/queue";

/** Re-queues scoring of a finished run, e.g. after judge errors. Existing verdicts are kept. */
export async function POST(_request: Request, ctx: RouteContext<"/api/runs/[id]/score">) {
  const { id } = await ctx.params;
  const db = getDb();
  if (!reopenRunForScoring(db, id)) return jsonError(409, "Run not found or still running");
  const jobId = enqueueJob(db, "score", { runId: id });
  db.update(runs).set({ jobId }).where(eq(runs.id, id)).run();
  return NextResponse.json({ jobId }, { status: 202 });
}
