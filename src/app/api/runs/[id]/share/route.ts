import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { ensureShareToken, revokeShareToken } from "@/db/pipeline";
import { jsonError } from "@/lib/api";

/** Makes (or returns) the run's read-only share link. It shows aggregates only. */
export async function POST(_request: Request, ctx: RouteContext<"/api/runs/[id]/share">) {
  const { id } = await ctx.params;
  const token = ensureShareToken(getDb(), id);
  if (!token) return jsonError(404, "Run not found");
  return NextResponse.json({ token, path: `/r/${token}` });
}

/** Turns the share link off; the old URL stops working. */
export async function DELETE(_request: Request, ctx: RouteContext<"/api/runs/[id]/share">) {
  const { id } = await ctx.params;
  if (!revokeShareToken(getDb(), id)) return jsonError(404, "No share link for this run");
  return NextResponse.json({ ok: true });
}
