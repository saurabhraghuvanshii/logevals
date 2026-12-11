/**
 * Deterministic checks of a candidate's answer against the incumbent's, per task kind.
 * They run before the judge: a failed check makes the verdict `worse` with no judge call.
 */
import { Ajv, type ValidateFunction } from "ajv";
import { canonicalJson } from "../ingest/hash";
import type { IncumbentOutput, ReplayableRequest, ToolCall } from "../ingest/types";
import { stripCodeFence } from "../ingest/taskKind";
import type { CheckResult, Decision, ScoreInput } from "./types";

/** Chat answers more than this many times longer or shorter than the incumbent's fail. */
export const MAX_LENGTH_RATIO = 5;
/** The length check is skipped when the incumbent's answer is shorter than this. */
export const MIN_LENGTH_FOR_RATIO = 40;

// Formats ("date", "email", ...) need ajv-formats; without it they are not checked.
const ajv = new Ajv({ strict: false, allErrors: false, validateFormats: false });
const compiled = new Map<string, ValidateFunction | null>();

/** Compiled validator for a JSON Schema, or null if the schema itself is unusable. */
function validatorFor(schema: unknown): ValidateFunction | null {
  if (typeof schema !== "object" || schema === null) return null;
  const key = canonicalJson(schema);
  if (compiled.has(key)) return compiled.get(key) ?? null;
  let fn: ValidateFunction | null;
  try {
    fn = ajv.compile(schema);
  } catch {
    fn = null;
  }
  compiled.set(key, fn);
  return fn;
}

/** Validates against a schema. `detail` is the first rule that failed, e.g. "/total must be number". */
function schemaCheck(name: string, schema: unknown, value: unknown): CheckResult {
  const validate = validatorFor(schema);
  if (!validate) return { name, passed: true, detail: "schema unusable, not checked" };
  if (validate(value)) return { name, passed: true };
  const first = validate.errors?.[0];
  const detail = first
    ? `${first.instancePath || "/"} ${first.message ?? "is invalid"}`
    : "invalid";
  return { name, passed: false, detail };
}

type Parsed = { ok: true; value: unknown } | { ok: false };

export function parseJson(text: string | null): Parsed {
  if (text === null) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(stripCodeFence(text.trim())) };
  } catch {
    return { ok: false };
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The JSON Schema from `response_format: { type: "json_schema", json_schema: { schema } }`. */
export function responseSchema(responseFormat: unknown): unknown {
  if (!isPlainObject(responseFormat) || responseFormat.type !== "json_schema") return undefined;
  const spec = responseFormat.json_schema;
  return isPlainObject(spec) ? spec.schema : undefined;
}

export function checkExtraction(input: ScoreInput): CheckResult[] {
  const candidate = parseJson(input.candidate.content);
  if (!candidate.ok) return [{ name: "valid_json", passed: false }];
  const checks: CheckResult[] = [{ name: "valid_json", passed: true }];
  const schema = responseSchema(input.request.responseFormat);
  if (schema !== undefined) checks.push(schemaCheck("matches_schema", schema, candidate.value));
  const incumbent = parseJson(input.incumbent.content);
  if (incumbent.ok) {
    if (isPlainObject(incumbent.value) && isPlainObject(candidate.value)) {
      const want = Object.keys(incumbent.value).sort();
      const got = new Set(Object.keys(candidate.value));
      const missing = want.filter((k) => !got.has(k));
      const extra = [...got].filter((k) => !want.includes(k)).sort();
      const passed = missing.length === 0 && extra.length === 0;
      checks.push({
        name: "same_keys",
        passed,
        ...(passed
          ? {}
          : {
              detail: [
                missing.length ? `missing ${missing.join(", ")}` : "",
                extra.length ? `extra ${extra.join(", ")}` : "",
              ]
                .filter(Boolean)
                .join("; "),
            }),
      });
    } else {
      const shape = (v: unknown) => (Array.isArray(v) ? "array" : typeof v);
      const passed = shape(incumbent.value) === shape(candidate.value);
      checks.push({
        name: "same_keys",
        passed,
        ...(passed ? {} : { detail: `expected ${shape(incumbent.value)}` }),
      });
    }
  }
  return checks;
}

/** Arguments as a value. Empty arguments mean "no arguments". */
function parseArgs(call: ToolCall): Parsed {
  if (call.function.arguments.trim() === "") return { ok: true, value: {} };
  return parseJson(call.function.arguments);
}

const sortedNames = (calls: readonly ToolCall[]) => calls.map((c) => c.function.name).sort();

function toolSchema(request: ReplayableRequest, name: string): unknown {
  return request.tools?.find((t) => t.function.name === name)?.function.parameters;
}

export function checkToolCall(input: ScoreInput): CheckResult[] {
  const { candidate, incumbent } = input;
  if (incumbent.toolCalls.length > 0 && candidate.toolCalls.length === 0) {
    return [{ name: "tool_called", passed: false }];
  }
  const checks: CheckResult[] = [{ name: "tool_called", passed: true }];
  const want = sortedNames(incumbent.toolCalls);
  const got = sortedNames(candidate.toolCalls);
  const sameNames = canonicalJson(want) === canonicalJson(got);
  checks.push({
    name: "tool_name",
    passed: sameNames,
    ...(sameNames ? {} : { detail: `expected ${want.join(", ")}; got ${got.join(", ")}` }),
  });
  const badJson = candidate.toolCalls.filter((c) => !parseArgs(c).ok);
  checks.push({
    name: "args_json",
    passed: badJson.length === 0,
    ...(badJson.length ? { detail: `not JSON: ${sortedNames(badJson).join(", ")}` } : {}),
  });
  for (const call of candidate.toolCalls) {
    const args = parseArgs(call);
    const schema = toolSchema(input.request, call.function.name);
    if (!args.ok || schema === undefined) continue;
    const result = schemaCheck("args_schema", schema, args.value);
    if (!result.passed) {
      checks.push({ ...result, detail: `${call.function.name}: ${result.detail ?? "invalid"}` });
      return checks;
    }
  }
  checks.push({ name: "args_schema", passed: true });
  return checks;
}

/** Lowercase, no surrounding quotes or markdown, no trailing punctuation, single spaces. */
export function normaliseLabel(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^["'`*_\s]+|["'`*_\s]+$/g, "")
    .replace(/[.!?:;,]+$/, "")
    .replace(/\s+/g, " ");
}

export function checkClassification(input: ScoreInput): CheckResult[] {
  const want = normaliseLabel(input.incumbent.content ?? "");
  const got = normaliseLabel(input.candidate.content ?? "");
  return [{ name: "same_label", passed: want === got }];
}

const REFUSAL =
  /^(?:(?:i'?m|i am) sorry|sorry|i apologi[sz]e|unfortunately)?[\s,.!-]*(?:but\s+)?(?:as an ai[^,.]*,\s*)?(?:i|we)\s+(?:can(?:'|no)?t|cannot|am unable to|'m unable to|am not able to|'m not able to|won'?t be able to|must decline to)\s+(?:help|assist|provide|comply|answer|fulfil|do (?:that|this)|share|support)/i;

/** A short "I can't help with that" style answer. Only the start of the answer is checked. */
export function isRefusal(text: string): boolean {
  return REFUSAL.test(text.trim().slice(0, 200));
}

export function checkChat(input: ScoreInput): CheckResult[] {
  const got = (input.candidate.content ?? "").trim();
  if (got === "") return [{ name: "non_empty", passed: false }];
  const want = (input.incumbent.content ?? "").trim();
  const checks: CheckResult[] = [{ name: "non_empty", passed: true }];
  checks.push({ name: "not_refusal", passed: isRefusal(want) || !isRefusal(got) });
  if (want.length >= MIN_LENGTH_FOR_RATIO) {
    const ratio = got.length / want.length;
    const passed = ratio <= MAX_LENGTH_RATIO && ratio >= 1 / MAX_LENGTH_RATIO;
    checks.push({
      name: "length_ratio",
      passed,
      ...(passed ? {} : { detail: `${ratio.toFixed(2)}x the incumbent's length` }),
    });
  }
  return checks;
}

/** Anything not recognised as a task kind only has to answer. */
function checkOther(input: ScoreInput): CheckResult[] {
  const answered =
    (input.candidate.content ?? "").trim() !== "" || input.candidate.toolCalls.length > 0;
  return [{ name: "non_empty", passed: answered }];
}

export function runHardChecks(input: ScoreInput): CheckResult[] {
  switch (input.taskKind) {
    case "extraction":
      return checkExtraction(input);
    case "tool_call":
      return checkToolCall(input);
    case "classification":
      return checkClassification(input);
    case "chat":
      return checkChat(input);
    case "other":
      return checkOther(input);
  }
}

/** Tool calls compared by name and parsed arguments; call IDs are ignored. */
function callKey(calls: readonly ToolCall[]): string {
  return canonicalJson(
    calls.map((c) => {
      const args = parseArgs(c);
      return [c.function.name, args.ok ? args.value : c.function.arguments];
    }),
  );
}

export function sameOutput(a: IncumbentOutput, b: IncumbentOutput): boolean {
  return (
    (a.content ?? "").trim() === (b.content ?? "").trim() &&
    callKey(a.toolCalls) === callKey(b.toolCalls)
  );
}

/**
 * Decides what it can without the judge: identical answers are `equal`, a failed
 * check is `worse`, a matching label or identical JSON / tool calls are `equal`.
 * Returns verdict null when the judge must decide.
 */
export function decideWithoutJudge(input: ScoreInput): Decision {
  const checks = runHardChecks(input);
  if (sameOutput(input.incumbent, input.candidate)) {
    return { checks, verdict: "equal", method: "identical" };
  }
  if (checks.some((c) => !c.passed)) return { checks, verdict: "worse", method: "hard_check" };
  if (input.taskKind === "classification") {
    return { checks, verdict: "equal", method: "label_match" };
  }
  if (input.taskKind === "extraction") {
    const a = parseJson(input.incumbent.content);
    const b = parseJson(input.candidate.content);
    if (a.ok && b.ok && canonicalJson(a.value) === canonicalJson(b.value)) {
      return { checks, verdict: "equal", method: "exact_match" };
    }
  }
  if (
    input.taskKind === "tool_call" &&
    callKey(input.incumbent.toolCalls) === callKey(input.candidate.toolCalls)
  ) {
    return { checks, verdict: "equal", method: "exact_match" };
  }
  return { checks, verdict: null, method: null };
}
