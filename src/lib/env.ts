import { z } from "zod";

const required = z.string().trim().min(1, "is missing");
const url = required.pipe(z.url("must be a URL"));
const positiveInt = required.transform(Number).pipe(z.number().int().positive());
const fraction = required.transform(Number).pipe(z.number().min(0).max(1));

export const envSchema = z.object({
  GATEWAY_BASE_URL: url,
  GATEWAY_API_KEY: required,
  JUDGE_BASE_URL: url,
  JUDGE_API_KEY: required,
  JUDGE_MODEL: required,
  LABELER_MODEL: required,
  MODEL_CATALOG_URL: url,
  DATABASE_URL: required,
  UPLOAD_DIR: required,
  EMBEDDING_MODEL: required,
  REPLAY_CONCURRENCY: positiveInt,
  QUALITY_BAR: fraction,
  MAX_EVAL_CASES_PER_CLUSTER: positiveInt,
  /**
   * `real`: RouterPlus with models.config.ts. `mock`: the local mock gateway.
   * `direct`: the Claude API with models.direct.config.ts (needs ANTHROPIC_API_KEY).
   */
  MODEL_PROFILE: z.enum(["real", "mock", "direct"], "must be real, mock or direct").default("real"),
  /** Claude API key, used when MODEL_PROFILE=direct (replays, judge and labeller). */
  ANTHROPIC_API_KEY: z.string().trim().optional(),
  /** Runs whose estimated cost is above this need explicit confirmation. */
  RUN_BUDGET_USD: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? Number(v) : 5))
    .pipe(z.number("must be a number").positive()),
});

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/**
 * The direct profile calls the Claude API for replays, the judge and the labeller,
 * so it needs ANTHROPIC_API_KEY and not the gateway or judge endpoints (keep them
 * set if you want to switch back to RouterPlus).
 */
const directEnvSchema = envSchema.extend({
  GATEWAY_BASE_URL: z.preprocess(blankToUndefined, url.optional()),
  GATEWAY_API_KEY: z.preprocess(blankToUndefined, required.optional()),
  JUDGE_BASE_URL: z.preprocess(blankToUndefined, url.optional()),
  JUDGE_API_KEY: z.preprocess(blankToUndefined, required.optional()),
  ANTHROPIC_API_KEY: required,
});

/** Either profile: gateway and judge settings may be absent in direct mode, the Claude key outside it. */
export type Env = Omit<z.infer<typeof directEnvSchema>, "ANTHROPIC_API_KEY"> & {
  ANTHROPIC_API_KEY?: string | undefined;
};

export class EnvError extends Error {
  override readonly name = "EnvError";
  constructor(readonly problems: readonly string[]) {
    super(
      `Invalid environment. Copy .env.example to .env.local and fill in:\n${problems
        .map((p) => `  - ${p}`)
        .join("\n")}`,
    );
  }
}

type RawEnv = Record<string, string | undefined>;

/** Validates a raw env object. Error messages name variables, never their values. */
export function parseEnv(raw: RawEnv): Env {
  const direct = raw.MODEL_PROFILE?.trim() === "direct";
  return direct ? parseEnvSubset(directEnvSchema, raw) : parseEnvSubset(envSchema, raw);
}

/** For scripts that need only some variables, e.g. `envSchema.pick({ MODEL_CATALOG_URL: true })`. */
export function parseEnvSubset<T extends z.ZodType>(schema: T, raw: RawEnv): z.infer<T> {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => {
    const key = issue.path.join(".");
    const isMissing = raw[key] === undefined || raw[key].trim() === "";
    return isMissing ? `${key} is missing` : `${key} ${issue.message}`;
  });
  throw new EnvError(problems);
}

let cached: Env | undefined;

/** Server-only. Reads and validates process.env once. */
export function getEnv(): Env {
  if (typeof window !== "undefined") {
    throw new Error("getEnv() must not run in the browser");
  }
  cached ??= parseEnv(process.env);
  return cached;
}
