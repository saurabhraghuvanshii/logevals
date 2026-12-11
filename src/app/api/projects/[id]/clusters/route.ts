import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { listClusters } from "@/db/clusters";
import { projects } from "@/db/schema";
import { jsonError } from "@/lib/api";

export async function GET(_request: Request, ctx: RouteContext<"/api/projects/[id]/clusters">) {
  const { id } = await ctx.params;
  const db = getDb();
  const project = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) return jsonError(404, "Project not found");
  return NextResponse.json({ clusters: listClusters(db, id) });
}
