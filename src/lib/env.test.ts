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

  it("needs ANTHROPIC_API_KEY only for the direct profile", () => {
    expect(parseEnv(valid).MODEL_PROFILE).toBe("real");
    expect(() => parseEnv({ ...valid, MODEL_PROFILE: "direct" })).toThrow(
      "ANTHROPIC_API_KEY is missing",
    );
    expect(parseEnv({ ...valid, MODEL_PROFILE: "direct", ANTHROPIC_API_KEY: "k" })).toMatchObject({
      MODEL_PROFILE: "direct",
    });
    // Direct mode does not need the gateway or judge endpoints.
    const direct = parseEnv({
      ...valid,
      MODEL_PROFILE: "direct",
      ANTHROPIC_API_KEY: "k",
      GATEWAY_BASE_URL: "",
      GATEWAY_API_KEY: undefined,
      JUDGE_BASE_URL: undefined,
      JUDGE_API_KEY: " ",
    });
    expect(direct.GATEWAY_BASE_URL).toBeUndefined();
    expect(direct.JUDGE_API_KEY).toBeUndefined();
    expect(() => parseEnv({ ...valid, JUDGE_API_KEY: undefined })).toThrow(
      "JUDGE_API_KEY is missing",
    );
  });

  it("rejects an out-of-range quality bar", () => {
    expect(() => parseEnv({ ...valid, QUALITY_BAR: "1.5" })).toThrow(/QUALITY_BAR/);
  });
});
