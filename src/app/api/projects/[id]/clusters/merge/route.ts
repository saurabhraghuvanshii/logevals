import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { ClusterNotFoundError, mergeClusters } from "@/db/clusters";
import { jsonError, parseBody } from "@/lib/api";

const mergeSchema = z
  .object({ sourceId: z.string().min(1), targetId: z.string().min(1) })
  .refine((b) => b.sourceId !== b.targetId, { message: "Pick two different clusters" });

/** Merge `sourceId` into `targetId`; the source cluster is deleted. */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/projects/[id]/clusters/merge">,
) {
  const { id } = await ctx.params;
  const body = await parseBody(request, mergeSchema);
  if (!body.ok) return body.response;
  try {
    mergeClusters(getDb(), id, body.data.sourceId, body.data.targetId);
  } catch (err) {
    if (err instanceof ClusterNotFoundError) return jsonError(404, err.message);
    throw err;
  }
  return NextResponse.json({ ok: true });
}
