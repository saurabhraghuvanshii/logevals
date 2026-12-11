import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { getEvalSet } from "@/db/evalSet";
import { projects } from "@/db/schema";
import { jsonError } from "@/lib/api";

/** Eval cases and a per-cluster summary. IDs and flags only, no log content. */
export async function GET(_request: Request, ctx: RouteContext<"/api/projects/[id]/eval-set">) {
  const { id } = await ctx.params;
  const db = getDb();
  const project = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) return jsonError(404, "Project not found");
  return NextResponse.json(getEvalSet(db, id));
}
