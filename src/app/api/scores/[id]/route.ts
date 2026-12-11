import { NextResponse } from "next/server";
import { z } from "zod";
import { VERDICTS } from "@/core/score/types";
import { getDb } from "@/db";
import { overrideScore, ScoreNotFoundError } from "@/db/scores";
import { jsonError, parseBody } from "@/lib/api";

const patchSchema = z.object({
  /** A reviewer's verdict; null clears the override. */
  verdict: z.enum(VERDICTS).nullable(),
  note: z.string().trim().max(500).optional(),
});

/** Human override of one verdict. Stored beside the original and flagged in the stats. */
export async function PATCH(request: Request, ctx: RouteContext<"/api/scores/[id]">) {
  const { id } = await ctx.params;
  const scoreId = Number(id);
  if (!Number.isInteger(scoreId) || scoreId <= 0) return jsonError(404, "Score not found");
  const body = await parseBody(request, patchSchema);
  if (!body.ok) return body.response;
  try {
    return NextResponse.json(overrideScore(getDb(), scoreId, body.data));
  } catch (err) {
    if (err instanceof ScoreNotFoundError) return jsonError(404, err.message);
    throw err;
  }
}
