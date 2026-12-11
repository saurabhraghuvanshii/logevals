import { reportToMarkdown } from "@/core/export/reportMarkdown";
import { reportForRequest } from "@/lib/report";

/** The report as Markdown (same query settings as /report). */
export async function GET(request: Request, ctx: RouteContext<"/api/runs/[id]/report.md">) {
  const { id } = await ctx.params;
  const result = reportForRequest(request, id);
  if ("error" in result) return result.error;
  return new Response(reportToMarkdown(result.report), {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": `attachment; filename="report-${id}.md"`,
    },
  });
}
