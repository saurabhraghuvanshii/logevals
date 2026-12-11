import { NextResponse } from "next/server";
import { toRouterPlusPolicies } from "@/core/export/routing";
import { reportForRequest } from "@/lib/report";
import { loadModelProfile } from "@/lib/models";

/** One RouterPlus routing policy per task, checked against the synced RouterPlus catalog. */
export async function GET(
  request: Request,
  ctx: RouteContext<"/api/runs/[id]/routerplus-policies.json">,
) {
  const { id } = await ctx.params;
  const result = reportForRequest(request, id);
  if ("error" in result) return result.error;
  const catalog = new Set(loadModelProfile("real").catalog.models.map((m) => m.id));
  return NextResponse.json(toRouterPlusPolicies(result.report, catalog), {
    headers: { "content-disposition": `attachment; filename="routerplus-policies-${id}.json"` },
  });
}
