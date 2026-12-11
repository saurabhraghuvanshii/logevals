import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { getRunScores, listScores } from "@/db/scores";
import { jsonError } from "@/lib/api";

/**
 * Score stats per (cluster, model): non-inferiority rate, 95% bootstrap interval,
 * counts, per-stratum breakdown, judge cost. `?cases=1` adds the scored cases
 * (verdicts, checks, judge reasons; no log text), filterable by `clusterId` and `modelId`.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/runs/[id]/scores">) {
  const { id } = await ctx.params;
  const db = getDb();
  const stats = getRunScores(db, id);
  if (!stats) return jsonError(404, "Run not found");
  const params = new URL(request.url).searchParams;
  if (params.get("cases") !== "1") return NextResponse.json(stats);
  const clusterId = params.get("clusterId");
  const modelId = params.get("modelId");
  const cases = listScores(db, id, {
    ...(clusterId ? { clusterId } : {}),
    ...(modelId ? { modelId } : {}),
  });
  return NextResponse.json({ ...stats, cases });
}
