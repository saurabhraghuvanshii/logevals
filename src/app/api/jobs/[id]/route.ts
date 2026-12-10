import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { jobs } from "@/db/schema";
import { jsonError } from "@/lib/api";

export async function GET(_request: Request, ctx: RouteContext<"/api/jobs/[id]">) {
  const { id } = await ctx.params;
  const job = getDb().select().from(jobs).where(eq(jobs.id, id)).get();
  if (!job) return jsonError(404, "Job not found");
  const { payload: _payload, ...rest } = job;
  return NextResponse.json({ job: rest });
}
