import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { cancelRun } from "@/db/runs";
import { jsonError } from "@/lib/api";

/** Stops a queued or running run. Replays already finished are kept. */
export async function POST(_request: Request, ctx: RouteContext<"/api/runs/[id]/cancel">) {
  const { id } = await ctx.params;
  if (!cancelRun(getDb(), id)) return jsonError(409, "Run not found or already finished");
  return NextResponse.json({ ok: true });
}
