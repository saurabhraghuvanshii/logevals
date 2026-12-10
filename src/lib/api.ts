import { NextResponse } from "next/server";
import { z } from "zod";

export function jsonError(status: number, message: string, details?: unknown): NextResponse {
  return NextResponse.json(
    { error: message, ...(details === undefined ? {} : { details }) },
    { status },
  );
}

/** Parses a JSON request body with Zod. Returns a 400 response on failure. */
export async function parseBody<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: jsonError(400, "Body must be JSON") };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: jsonError(400, "Invalid body", z.flattenError(parsed.error).fieldErrors),
    };
  }
  return { ok: true, data: parsed.data };
}
