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
  /** `mock` uses the synthetic models of the local mock gateway; `real` uses models.config.ts. */
  MODEL_PROFILE: z.enum(["real", "mock"], "must be real or mock").default("real"),
  /** Runs whose estimated cost is above this need explicit confirmation. */
  RUN_BUDGET_USD: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? Number(v) : 5))
    .pipe(z.number("must be a number").positive()),
});

export type Env = z.infer<typeof envSchema>;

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
  return parseEnvSubset(envSchema, raw);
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
