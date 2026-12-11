import { count, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { clusters, projects } from "@/db/schema";
import { jsonError, parseBody } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { enqueueJob } from "@/worker/queue";

const bodySchema = z.object({ seed: z.number().int().optional() });

/** Starts a `sample` job that rebuilds the eval set (pinned and excluded cases are kept). */
export async function POST(request: Request, ctx: RouteContext<"/api/projects/[id]/sample">) {
  const { id } = await ctx.params;
  const db = getDb();
  const project = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) return jsonError(404, "Project not found");
  const body = await parseBody(request, bodySchema, { optional: true });
  if (!body.ok) return body.response;

  const found = db.select({ n: count() }).from(clusters).where(eq(clusters.projectId, id)).get();
  if (!found?.n) return jsonError(409, "Project has no clusters yet. Run clustering first.");

  const jobId = enqueueJob(db, "sample", {
    projectId: id,
    maxCases: getEnv().MAX_EVAL_CASES_PER_CLUSTER,
    ...(body.data.seed === undefined ? {} : { seed: body.data.seed }),
  });
  return NextResponse.json({ jobId }, { status: 202 });
}
