import { NextResponse } from "next/server";
import { toRoutingJson } from "@/core/export/routing";
import { reportForRequest } from "@/lib/report";

/** Gateway-neutral routing config: task -> model, with the quality evidence. */
export async function GET(request: Request, ctx: RouteContext<"/api/runs/[id]/routing.json">) {
  const { id } = await ctx.params;
  const result = reportForRequest(request, id);
  if ("error" in result) return result.error;
  return NextResponse.json(toRoutingJson(result.report), {
    headers: { "content-disposition": `attachment; filename="routing-${id}.json"` },
  });
}
