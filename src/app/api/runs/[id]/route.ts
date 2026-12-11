import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { getRunStatus } from "@/db/runs";
import { jsonError } from "@/lib/api";

/** Run status: models, per-model counts, costs, latency percentiles and job progress. */
export async function GET(_request: Request, ctx: RouteContext<"/api/runs/[id]">) {
  const { id } = await ctx.params;
  const status = getRunStatus(getDb(), id);
  if (!status) return jsonError(404, "Run not found");
  return NextResponse.json(status);
}
