import { describe, expect, it } from "vitest";
import { EnvError, parseEnv } from "./env";

const valid = {
  GATEWAY_BASE_URL: "https://gateway.example.test/v1",
  GATEWAY_API_KEY: "test-gateway-key",
  JUDGE_BASE_URL: "https://judge.example.test/v1",
  JUDGE_API_KEY: "test-judge-key",
  JUDGE_MODEL: "judge-model",
  LABELER_MODEL: "labeler-model",
  MODEL_CATALOG_URL: "https://catalog.example.test/models.json",
  DATABASE_URL: "file:./data/app.db",
  UPLOAD_DIR: "./data/uploads",
  EMBEDDING_MODEL: "Xenova/all-MiniLM-L6-v2",
  REPLAY_CONCURRENCY: "8",
  QUALITY_BAR: "0.92",
  MAX_EVAL_CASES_PER_CLUSTER: "60",
};

describe("parseEnv", () => {
  it("parses a complete env and coerces numbers", () => {
    const env = parseEnv(valid);
    expect(env.REPLAY_CONCURRENCY).toBe(8);
    expect(env.QUALITY_BAR).toBe(0.92);
  });

  it("names every missing variable", () => {
    let caught: unknown;
    try {
      parseEnv({});
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(EnvError);
    const { problems } = caught as EnvError;
    for (const key of Object.keys(valid)) expect(problems).toContain(`${key} is missing`);
  });

  it("treats blank values as missing", () => {
    expect(() => parseEnv({ ...valid, GATEWAY_API_KEY: "  " })).toThrow(
      "GATEWAY_API_KEY is missing",
    );
  });

  it("never echoes secret values in the error", () => {
    const secret = "sk-should-never-appear";
    try {
      parseEnv({ ...valid, GATEWAY_API_KEY: secret, GATEWAY_BASE_URL: secret });
      expect.unreachable();
    } catch (err) {
      expect(String(err)).toContain("GATEWAY_BASE_URL");
      expect(String(err)).not.toContain(secret);
    }
  });

  it("rejects an out-of-range quality bar", () => {
    expect(() => parseEnv({ ...valid, QUALITY_BAR: "1.5" })).toThrow(/QUALITY_BAR/);
  });
});
