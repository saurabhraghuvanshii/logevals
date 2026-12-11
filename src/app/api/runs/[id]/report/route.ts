import { NextResponse } from "next/server";
import { reportForRequest } from "@/lib/report";

/**
 * The run's recommendation report. Query: `bar` (default: the run's bar),
 * `strict` (default true), `monthlyVolume` (when logs have no timestamps).
 * Recomputed from stored scores on every call; nothing is re-run.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/runs/[id]/report">) {
  const { id } = await ctx.params;
  const result = reportForRequest(request, id);
  if ("error" in result) return result.error;
  return NextResponse.json(result.report);
}
