import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { ClusterNotFoundError, renameCluster } from "@/db/clusters";
import { jsonError, parseBody } from "@/lib/api";

const patchSchema = z
  .object({
    label: z.string().trim().min(1).max(60).optional(),
    description: z.string().trim().max(300).optional(),
  })
  .refine((b) => b.label !== undefined || b.description !== undefined, {
    message: "Send a label or a description",
  });

/** Rename a cluster by hand. Its label source becomes "manual". */
export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/projects/[id]/clusters/[clusterId]">,
) {
  const { id, clusterId } = await ctx.params;
  const body = await parseBody(request, patchSchema);
  if (!body.ok) return body.response;
  try {
    renameCluster(getDb(), id, clusterId, body.data);
  } catch (err) {
    if (err instanceof ClusterNotFoundError) return jsonError(404, err.message);
    throw err;
  }
  return NextResponse.json({ ok: true });
}
