import { describe, expect, it } from "vitest";
import { buildLabelMessages, labelCluster, parseLabel, type ChatComplete } from "./label";

const examples = [{ system: "Sort tickets", user: "my bill is wrong", output: "billing" }];

function scripted(...replies: (string | Error)[]): ChatComplete & { calls: number } {
  const fn = Object.assign(
    async () => {
      const next = replies[fn.calls++];
      if (next instanceof Error) throw next;
      return next ?? "";
    },
    { calls: 0 },
  );
  return fn;
}

describe("parseLabel", () => {
  it("accepts plain and fenced JSON", () => {
    const want = { label: "Ticket triage", description: "Sorts support tickets." };
    expect(parseLabel(JSON.stringify(want))).toEqual(want);
    expect(parseLabel("```json\n" + JSON.stringify(want) + "\n```")).toEqual(want);
  });

  it("rejects prose, missing fields and over-long labels", () => {
    expect(parseLabel("Ticket triage")).toBeNull();
    expect(parseLabel('{"label": "x"}')).toBeNull();
    expect(parseLabel(JSON.stringify({ label: "x".repeat(61), description: "d" }))).toBeNull();
  });
});

describe("labelCluster", () => {
  it("uses the model's label", async () => {
    const complete = scripted('{"label": "Ticket triage", "description": "Sorts tickets."}');
    expect(await labelCluster(0, examples, complete)).toEqual({
      label: "Ticket triage",
      description: "Sorts tickets.",
      source: "model",
    });
  });

  it("retries once on invalid JSON", async () => {
    const complete = scripted("sure!", '{"label": "Triage", "description": "Sorts."}');
    expect((await labelCluster(0, examples, complete)).label).toBe("Triage");
    expect(complete.calls).toBe(2);
  });

  it("falls back to Cluster N after two invalid replies", async () => {
    const complete = scripted("no", "still no", "never asked");
    const label = await labelCluster(2, examples, complete);
    expect(label).toMatchObject({
      label: "Cluster 3",
      source: "fallback",
      failure: "invalid_json",
    });
    expect(complete.calls).toBe(2);
  });

  it("falls back when the call fails and records only the error name", async () => {
    const err = Object.assign(new Error("429 insufficient_quota"), { name: "RateLimitError" });
    const label = await labelCluster(0, examples, scripted(err));
    expect(label).toMatchObject({
      label: "Cluster 1",
      failure: "call_failed",
      errorName: "RateLimitError",
    });
  });
});

describe("buildLabelMessages", () => {
  it("clips long example text", () => {
    const [, user] = buildLabelMessages([{ system: "s", user: "u".repeat(1000), output: "o" }]);
    expect(user?.content).toContain(`User: ${"u".repeat(400)}…`);
    expect(user?.content).not.toContain("u".repeat(401));
  });
});
