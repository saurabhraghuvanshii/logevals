import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { getProjectOverview } from "@/db/pipeline";
import { projects } from "@/db/schema";
import { jsonError, parseBody } from "@/lib/api";

/** Pipeline status of a project: counts, step states and the latest job of each step. */
export async function GET(_request: Request, ctx: RouteContext<"/api/projects/[id]">) {
  const { id } = await ctx.params;
  const overview = getProjectOverview(getDb(), id);
  if (!overview) return jsonError(404, "Project not found");
  return NextResponse.json(overview);
}

const patchSchema = z
  .object({ name: z.string().trim().min(1).max(120).optional(), redact: z.boolean().optional() })
  .refine((b) => b.name !== undefined || b.redact !== undefined, {
    message: "Send a name or redact",
  });

/** Rename a project or change redaction (applies to uploads from now on). */
export async function PATCH(request: Request, ctx: RouteContext<"/api/projects/[id]">) {
  const { id } = await ctx.params;
  const body = await parseBody(request, patchSchema);
  if (!body.ok) return body.response;
  const project = getDb()
    .update(projects)
    .set({
      ...(body.data.name === undefined ? {} : { name: body.data.name }),
      ...(body.data.redact === undefined ? {} : { redact: body.data.redact }),
    })
    .where(eq(projects.id, id))
    .returning()
    .get();
  if (!project) return jsonError(404, "Project not found");
  return NextResponse.json({ project });
}
