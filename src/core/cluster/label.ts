import { z } from "zod";

/** A chat call that returns the assistant's text. Injected so tests never hit the network. */
export type ChatComplete = (
  messages: { role: "system" | "user"; content: string }[],
) => Promise<string>;

export type LabelExample = { system: string; user: string; output: string };

export const LABEL_EXAMPLES = 8;

export const labelSchema = z.object({
  label: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(300),
});

export type ClusterLabel = z.infer<typeof labelSchema> & {
  source: "model" | "fallback";
  /** Why the fallback was used. */
  failure?: "invalid_json" | "call_failed";
  /** Error class name when the call failed, for logs. Never the message body. */
  errorName?: string;
};

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

const INSTRUCTIONS = `You name groups of LLM requests taken from one product's production logs.
You get example requests from one group. Reply with JSON only, no prose:
{"label": "<2 to 5 words naming the task>", "description": "<one sentence on what these requests ask the model to do>"}
Name the task, not the topic of one example. Do not copy personal data from the examples.`;

export function buildLabelMessages(examples: readonly LabelExample[]) {
  const body = examples
    .map(
      (e, i) =>
        `Example ${i + 1}\nSystem: ${clip(e.system, 500) || "(none)"}\nUser: ${clip(e.user, 400)}\nAnswer: ${clip(e.output, 200)}`,
    )
    .join("\n\n");
  return [
    { role: "system" as const, content: INSTRUCTIONS },
    { role: "user" as const, content: body },
  ];
}

/** Parses the labeller's reply. Accepts a ```json fence. Returns null if invalid. */
export function parseLabel(text: string): z.infer<typeof labelSchema> | null {
  const unfenced = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  let raw: unknown;
  try {
    raw = JSON.parse(unfenced);
  } catch {
    return null;
  }
  const parsed = labelSchema.safeParse(raw);
  if (!parsed.success) return null;
  return { label: parsed.data.label.replace(/\s+/g, " "), description: parsed.data.description };
}

export function fallbackLabel(
  index: number,
  failure: NonNullable<ClusterLabel["failure"]>,
): ClusterLabel {
  return {
    label: `Cluster ${index + 1}`,
    description:
      failure === "invalid_json"
        ? "Not named: the labelling model returned invalid JSON twice."
        : "Not named: the labelling model could not be reached.",
    source: "fallback",
    failure,
  };
}

/** Asks the model for a name; one retry on invalid JSON; falls back to "Cluster N". */
export async function labelCluster(
  index: number,
  examples: readonly LabelExample[],
  complete: ChatComplete,
): Promise<ClusterLabel> {
  const messages = buildLabelMessages(examples);
  for (let attempt = 0; attempt < 2; attempt++) {
    let reply: string;
    try {
      reply = await complete(messages);
    } catch (err) {
      // SDK errors often keep name "Error"; the class name (e.g. APIConnectionError) says more.
      const errorName =
        err instanceof Error
          ? err.name !== "Error"
            ? err.name
            : err.constructor.name
          : "UnknownError";
      return { ...fallbackLabel(index, "call_failed"), errorName };
    }
    const parsed = parseLabel(reply);
    if (parsed) return { ...parsed, source: "model" };
  }
  return fallbackLabel(index, "invalid_json");
}
