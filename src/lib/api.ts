import { NextResponse } from "next/server";
import { z } from "zod";

export function jsonError(status: number, message: string, details?: unknown): NextResponse {
  return NextResponse.json(
    { error: message, ...(details === undefined ? {} : { details }) },
    { status },
  );
}

/**
 * Parses a JSON request body with Zod. Returns a 400 response on failure.
 * With `optional`, an empty body is parsed as `{}`.
 */
export async function parseBody<T extends z.ZodType>(
  request: Request,
  schema: T,
  opts: { optional?: boolean } = {},
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: NextResponse }> {
  let raw: unknown = {};
  const text = await request.text();
  if (!opts.optional || text.trim() !== "") {
    try {
      raw = JSON.parse(text);
    } catch {
      return { ok: false, response: jsonError(400, "Body must be JSON") };
    }
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const { formErrors, fieldErrors } = z.flattenError(parsed.error);
    return {
      ok: false,
      response: jsonError(400, formErrors[0] ?? "Invalid body", fieldErrors),
    };
  }
  return { ok: true, data: parsed.data };
}
