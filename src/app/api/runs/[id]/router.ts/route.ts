import { buildRouterSnippet } from "@/core/export/routing";
import { getDb } from "@/db";
import { loadRouterClusters, runProjectId } from "@/db/report";
import { reportForRequest } from "@/lib/report";

/** A dependency-free TypeScript helper that maps a request to its task's model and key. */
export async function GET(request: Request, ctx: RouteContext<"/api/runs/[id]/router.ts">) {
  const { id } = await ctx.params;
  const result = reportForRequest(request, id);
  if ("error" in result) return result.error;
  const projectId = runProjectId(getDb(), id);
  const clusters = projectId ? loadRouterClusters(getDb(), projectId) : [];
  return new Response(buildRouterSnippet(result.report, clusters), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="router.ts"`,
    },
  });
}
