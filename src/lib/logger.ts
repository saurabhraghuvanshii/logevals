/**
 * Small structured logger. Logs are JSON lines on stdout/stderr.
 *
 * Uploaded logs are real user conversations, so this logger refuses any
 * fields object that contains a `messages`, `content` or `output` key at
 * any depth. Log IDs and counts only.
 */

const FORBIDDEN_KEYS = new Set(["messages", "content", "output"]);

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

export class ForbiddenLogFieldError extends Error {
  override readonly name = "ForbiddenLogFieldError";
  constructor(readonly path: string) {
    super(`Refusing to log field "${path}": it may contain user log content`);
  }
}

function findForbiddenKey(value: unknown, path: string, seen: Set<object>): string | null {
  if (typeof value !== "object" || value === null) return null;
  if (seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      const hit = findForbiddenKey(item, `${path}[${i}]`, seen);
      if (hit) return hit;
    }
    return null;
  }
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if (FORBIDDEN_KEYS.has(key)) return childPath;
    const hit = findForbiddenKey(child, childPath, seen);
    if (hit) return hit;
  }
  return null;
}

/** Throws ForbiddenLogFieldError if `fields` holds a forbidden key. */
export function assertLoggable(fields: LogFields): void {
  const hit = findForbiddenKey(fields, "", new Set());
  if (hit) throw new ForbiddenLogFieldError(hit);
}

function serialiseError(err: Error): LogFields {
  return { errorName: err.name, errorMessage: err.message };
}

export type Logger = {
  [L in LogLevel]: (msg: string, fields?: LogFields) => void;
} & { child: (bindings: LogFields) => Logger };

type Sink = (level: LogLevel, line: string) => void;

const defaultSink: Sink = (level, line) => {
  if (level === "error" || level === "warn") process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
};

export function createLogger(bindings: LogFields = {}, sink: Sink = defaultSink): Logger {
  assertLoggable(bindings);
  const write = (level: LogLevel, msg: string, fields: LogFields = {}) => {
    assertLoggable(fields);
    const normalised: LogFields = {};
    for (const [key, value] of Object.entries(fields)) {
      normalised[key] = value instanceof Error ? serialiseError(value) : value;
    }
    sink(
      level,
      JSON.stringify({ ts: new Date().toISOString(), level, msg, ...bindings, ...normalised }),
    );
  };
  return {
    debug: (msg, fields) => write("debug", msg, fields),
    info: (msg, fields) => write("info", msg, fields),
    warn: (msg, fields) => write("warn", msg, fields),
    error: (msg, fields) => write("error", msg, fields),
    child: (more) => createLogger({ ...bindings, ...more }, sink),
  };
}

export const logger = createLogger();
