import { describe, expect, it } from "vitest";
import { assertLoggable, createLogger, ForbiddenLogFieldError, type LogLevel } from "./logger";

function capture() {
  const lines: { level: LogLevel; record: Record<string, unknown> }[] = [];
  const log = createLogger({ component: "test" }, (level, line) => {
    lines.push({ level, record: JSON.parse(line) as Record<string, unknown> });
  });
  return { log, lines };
}

describe("logger", () => {
  it("writes structured lines with bindings", () => {
    const { log, lines } = capture();
    log.child({ jobId: "j1" }).info("job done", { count: 3 });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.record).toMatchObject({
      level: "info",
      msg: "job done",
      component: "test",
      jobId: "j1",
      count: 3,
    });
  });

  it.each(["messages", "content", "output"])("refuses a top-level %s key", (key) => {
    const { log, lines } = capture();
    expect(() => log.info("x", { [key]: "secret" })).toThrow(ForbiddenLogFieldError);
    expect(lines).toHaveLength(0);
  });

  it("refuses forbidden keys nested in objects and arrays", () => {
    const { log } = capture();
    expect(() => log.warn("x", { record: { request: { messages: [] } } })).toThrow(
      /record\.request\.messages/,
    );
    expect(() => log.warn("x", { items: [{ ok: 1 }, { content: "hi" }] })).toThrow(
      /items\[1\]\.content/,
    );
  });

  it("refuses forbidden keys in child bindings", () => {
    const { log } = capture();
    expect(() => log.child({ output: "x" })).toThrow(ForbiddenLogFieldError);
  });

  it("checks circular objects without looping", () => {
    const a: Record<string, unknown> = { id: 1 };
    a.self = a;
    expect(() => assertLoggable({ a })).not.toThrow();
    a.content = "secret";
    expect(() => assertLoggable({ a })).toThrow(ForbiddenLogFieldError);
  });

  it("serialises errors by name and message", () => {
    const { log, lines } = capture();
    log.error("failed", { error: new TypeError("boom") });
    expect(lines[0]?.record.error).toEqual({ errorName: "TypeError", errorMessage: "boom" });
  });
});
