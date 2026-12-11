import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { EvalCaseNotFoundError, setCaseFlags } from "@/db/evalSet";
import { jsonError, parseBody } from "@/lib/api";

const patchSchema = z
  .object({ pinned: z.boolean().optional(), excluded: z.boolean().optional() })
  .refine((b) => b.pinned !== undefined || b.excluded !== undefined, {
    message: "Send pinned or excluded",
  })
  .refine((b) => !(b.pinned && b.excluded), { message: "A case cannot be pinned and excluded" });

/** Pin a case (kept on re-sampling) or exclude it (removed, never picked again). */
export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/projects/[id]/eval-set/cases/[caseId]">,
) {
  const { id, caseId } = await ctx.params;
  const body = await parseBody(request, patchSchema);
  if (!body.ok) return body.response;
  try {
    setCaseFlags(getDb(), id, caseId, body.data);
  } catch (err) {
    if (err instanceof EvalCaseNotFoundError) return jsonError(404, err.message);
    throw err;
  }
  return NextResponse.json({ ok: true });
}
