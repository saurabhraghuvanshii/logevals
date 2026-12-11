import { count, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { logRecords, projects } from "@/db/schema";
import { jsonError, parseBody } from "@/lib/api";
import { enqueueJob } from "@/worker/queue";

const bodySchema = z.object({ seed: z.number().int().optional() });

/** Starts a `cluster` job. Re-clustering replaces the project's clusters. Body is optional. */
export async function POST(request: Request, ctx: RouteContext<"/api/projects/[id]/cluster">) {
  const { id } = await ctx.params;
  const db = getDb();
  const project = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) return jsonError(404, "Project not found");

  const body = await parseBody(request, bodySchema, { optional: true });
  if (!body.ok) return body.response;
  const { seed } = body.data;

  const records = db
    .select({ n: count() })
    .from(logRecords)
    .where(eq(logRecords.projectId, id))
    .get();
  if (!records?.n) return jsonError(409, "Project has no records yet. Upload logs first.");

  const jobId = enqueueJob(db, "cluster", {
    projectId: id,
    ...(seed === undefined ? {} : { seed }),
  });
  return NextResponse.json({ jobId }, { status: 202 });
}
