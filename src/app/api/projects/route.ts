import { desc } from "drizzle-orm";
import { nanoid } from "nanoid";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { projects } from "@/db/schema";
import { parseBody } from "@/lib/api";

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  redact: z.boolean().default(false),
});

export async function GET() {
  const rows = getDb().select().from(projects).orderBy(desc(projects.createdAt)).all();
  return NextResponse.json({ projects: rows });
}

export async function POST(request: Request) {
  const body = await parseBody(request, createSchema);
  if (!body.ok) return body.response;
  const project = getDb()
    .insert(projects)
    .values({ id: nanoid(10), name: body.data.name, redact: body.data.redact })
    .returning()
    .get();
  return NextResponse.json({ project }, { status: 201 });
}
