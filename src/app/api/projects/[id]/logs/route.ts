import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { projects } from "@/db/schema";
import { jsonError } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { enqueueJob } from "@/worker/queue";

/**
 * Upload a JSONL log file as the raw request body (not multipart), so large files
 * stream to disk instead of being buffered. Parsing happens in the worker.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/projects/[id]/logs">) {
  const { id } = await ctx.params;
  const db = getDb();
  const project = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) return jsonError(404, "Project not found");
  if (!request.body) return jsonError(400, "Send the JSONL file as the request body");

  const dir = resolve(getEnv().UPLOAD_DIR, project.id);
  await mkdir(dir, { recursive: true });
  const filePath = join(dir, `${nanoid(10)}.jsonl`);
  try {
    await pipeline(
      Readable.fromWeb(request.body as unknown as NodeWebReadableStream<Uint8Array>),
      createWriteStream(filePath),
    );
  } catch {
    await rm(filePath, { force: true });
    return jsonError(400, "Upload interrupted");
  }

  const jobId = enqueueJob(db, "ingest", { projectId: project.id, filePath });
  return NextResponse.json({ jobId }, { status: 202 });
}
