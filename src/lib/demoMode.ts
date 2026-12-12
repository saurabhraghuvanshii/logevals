import { z } from "zod";

const schema = z.object({
  /** "true" turns the app into a read-only demo: no uploads, runs or edits. */
  READ_ONLY_DEMO: z
    .string()
    .trim()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /** Requests per client per minute. Generous: an open run page polls about 60 times a minute. */
  RATE_LIMIT_PER_MINUTE: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? Number(v) : 300))
    .pipe(z.number("must be a number").int().positive()),
});

export type DemoMode = { readOnly: boolean; rateLimitPerMinute: number };

let cached: DemoMode | undefined;

/** Server-only. Settings for a publicly hosted demo, read from process.env once. */
export function demoMode(): DemoMode {
  if (!cached) {
    const env = schema.parse({
      READ_ONLY_DEMO: process.env.READ_ONLY_DEMO,
      RATE_LIMIT_PER_MINUTE: process.env.RATE_LIMIT_PER_MINUTE,
    });
    cached = { readOnly: env.READ_ONLY_DEMO, rateLimitPerMinute: env.RATE_LIMIT_PER_MINUTE };
  }
  return cached;
}
