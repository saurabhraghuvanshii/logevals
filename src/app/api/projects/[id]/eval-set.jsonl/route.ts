import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { exportEvalSet } from "@/db/evalSet";
import { projects } from "@/db/schema";
import { toJsonl } from "@/core/export/evalSet";
import { jsonError } from "@/lib/api";

/**
 * Downloads the eval set as JSONL, one `{ id, input, expected, metadata, tags }`
 * line per non-excluded case (the Braintrust dataset record shape).
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/projects/[id]/eval-set.jsonl">,
) {
  const { id } = await ctx.params;
  const db = getDb();
  const project = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) return jsonError(404, "Project not found");
  const lines = exportEvalSet(db, id);
  if (lines.length === 0) return jsonError(409, "No eval set yet. Run sampling first.");
  return new Response(toJsonl(lines), {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "content-disposition": `attachment; filename="eval-set-${project.id}.jsonl"`,
      "cache-control": "no-store",
    },
  });
}
