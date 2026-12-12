import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { reopenStoppedRun } from "@/db/pipeline";
import { runs } from "@/db/schema";
import { jsonError } from "@/lib/api";
import { enqueueJob } from "@/worker/queue";

/** Resumes a paused (cancelled) or failed run. Finished replays and verdicts are kept. */
export async function POST(_request: Request, ctx: RouteContext<"/api/runs/[id]/resume">) {
  const { id } = await ctx.params;
  const db = getDb();
  if (!reopenStoppedRun(db, id)) return jsonError(409, "Run not found or not paused");
  const jobId = enqueueJob(db, "replay", { runId: id });
  db.update(runs).set({ jobId }).where(eq(runs.id, id)).run();
  return NextResponse.json({ jobId }, { status: 202 });
}
