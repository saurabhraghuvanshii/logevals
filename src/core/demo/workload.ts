/**
 * The synthetic demo workload: requests for four task types spread over a week
 * with daily peaks. Everything here is fake and must be labelled as synthetic
 * wherever it is shown. The incumbent's answers are not generated here; the
 * `demo:seed` script gets them by calling the configured incumbent model.
 *
 * Requests carry only `messages` and `tools`: no `temperature` or
 * `response_format`, so every model accepts them unchanged and a replay differs
 * from the log in the model alone.
 */
import { recordHash } from "../ingest/hash";
import type { ChatMessage, IncumbentOutput, ToolDef } from "../ingest/types";
import { generateCase, type SyntheticTask } from "../mock/synthetic";
import { createRng, pick, randInt, type Rng } from "../random";

/** Share of traffic per task: a support product with a small open-chat feature. */
export const DEMO_SHARES: Record<SyntheticTask, number> = {
  triage: 0.4,
  invoice: 0.25,
  orders: 0.25,
  cooking: 0.1,
};

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Relative load per UTC hour: a morning and an afternoon peak for an Indian
 * working day (10:30-12:30 and 15:30-17:30 IST), quiet nights.
 */
export const HOUR_WEIGHTS = [
  1, 1, 2, 4, 7, 10, 10, 8, 6, 7, 10, 11, 8, 6, 5, 4, 3, 2, 2, 1, 1, 1, 1, 1,
] as const;
const WEEKEND_FACTOR = 0.45;

function weighted(rng: Rng, weights: readonly number[]): number {
  const total = weights.reduce((s, w) => s + w, 0);
  let x = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    x -= weights[i] ?? 0;
    if (x < 0) return i;
  }
  return weights.length - 1;
}

/** A timestamp inside `[start, start + days)`, more likely on weekdays and at peak hours. */
export function demoTimestamp(rng: Rng, start: Date, days: number): Date {
  const dayWeights = Array.from({ length: days }, (_, d) => {
    const weekday = new Date(start.getTime() + d * DAY_MS).getUTCDay();
    return weekday === 0 || weekday === 6 ? WEEKEND_FACTOR : 1;
  });
  const day = weighted(rng, dayWeights);
  const hour = weighted(rng, HOUR_WEIGHTS);
  return new Date(start.getTime() + day * DAY_MS + hour * HOUR_MS + Math.floor(rng() * HOUR_MS));
}

const GREETINGS = ["", "", "", "Hi, ", "Hello team, ", "Namaste, ", "Hey, ", "Urgent: "];
const SIGN_OFFS = [
  "",
  "",
  " Please help.",
  " Thanks.",
  " Jaldi dekh lijiye please.",
  " My customer ID is C{n}.",
  " Ticket ref #{n}.",
  " I already wrote to you last week about this.",
];
const COOKING_CONTEXT = [
  "",
  " I'm cooking for {k} people.",
  " I only have a pressure cooker.",
  " There's no oven at home.",
  " Mere paas sirf induction hai.",
  " It's for my kid's tiffin tomorrow.",
  " I have about {m} minutes.",
  " I'm a complete beginner.",
];
const NO_ID_ORDERS = [
  "Where is my order? It was supposed to come yesterday.",
  "Mera order abhi tak nahi aaya, please check.",
  "I want to cancel what I ordered this morning.",
  "Can you tell me when my parcel arrives?",
];

const fillNumbers = (text: string, rng: Rng) =>
  text
    .replace("{n}", String(randInt(rng, 10_000, 99_999)))
    .replace("{k}", String(randInt(rng, 2, 12)))
    .replace("{m}", String(randInt(rng, 10, 45)));

function withLastUser(messages: ChatMessage[], rewrite: (text: string) => string): ChatMessage[] {
  const last = messages.length - 1;
  return messages.map((m, i) =>
    i === last && typeof m.content === "string" ? { ...m, content: rewrite(m.content) } : m,
  );
}

export type DemoRequest = { messages: ChatMessage[]; tools?: ToolDef[] };

/** One request of a task, varied enough that thousands of them stay distinct. */
export function demoRequest(task: SyntheticTask, rng: Rng): DemoRequest {
  const base = generateCase(task, rng);
  switch (task) {
    case "triage": {
      const greeting = pick(rng, GREETINGS);
      const signOff = fillNumbers(pick(rng, SIGN_OFFS), rng);
      return { messages: withLastUser(base.messages, (t) => `${greeting}${t}${signOff}`) };
    }
    case "cooking": {
      const context = fillNumbers(pick(rng, COOKING_CONTEXT), rng);
      return { messages: withLastUser(base.messages, (t) => `${t}${context}`) };
    }
    case "orders": {
      const tools = base.tools ?? [];
      // A few customers give no ID, so the right move is to ask, not to call a tool.
      if (rng() < 0.08) {
        return { messages: withLastUser(base.messages, () => pick(rng, NO_ID_ORDERS)), tools };
      }
      return { messages: base.messages, tools };
    }
    case "invoice":
      return { messages: base.messages };
  }
}

export type DemoRecord = DemoRequest & { id: string; ts: Date; task: SyntheticTask };

export type DemoOptions = {
  records: number;
  seed: number;
  /** First day of the log window (UTC midnight is used). */
  start: Date;
  days: number;
};

/**
 * The demo requests in time order, with stable IDs. Requests whose content
 * repeats (ingest would drop them as duplicates) are redrawn a few times, so a
 * small number may be missing when a task's templates run out of variety.
 */
export function generateDemoRecords(opts: DemoOptions): DemoRecord[] {
  const rng = createRng(opts.seed);
  const start = new Date(
    Date.UTC(opts.start.getUTCFullYear(), opts.start.getUTCMonth(), opts.start.getUTCDate()),
  );
  const tasks = Object.keys(DEMO_SHARES) as SyntheticTask[];
  const shares = tasks.map((t) => DEMO_SHARES[t]);
  const seen = new Set<string>();
  const out: Omit<DemoRecord, "id">[] = [];
  for (let i = 0; i < opts.records; i++) {
    const task = tasks[weighted(rng, shares)] ?? "triage";
    for (let attempt = 0; attempt < 8; attempt++) {
      const request = demoRequest(task, rng);
      const key = recordHash("", request.messages, request.tools);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...request, task, ts: demoTimestamp(rng, start, opts.days) });
      break;
    }
  }
  out.sort((a, b) => a.ts.getTime() - b.ts.getTime());
  return out.map((r, i) => ({ ...r, id: `demo_${String(i + 1).padStart(6, "0")}` }));
}

export type DemoAnswer = {
  output: IncumbentOutput;
  usage: { promptTokens: number; completionTokens: number } | null;
  latencyMs: number;
};

/** One JSONL log line in the wrapped request/response shape the ingester reads. */
export function toDemoLogLine(record: DemoRecord, model: string, answer: DemoAnswer): string {
  const message =
    answer.output.toolCalls.length > 0
      ? { role: "assistant", content: answer.output.content, tool_calls: answer.output.toolCalls }
      : { role: "assistant", content: answer.output.content };
  return JSON.stringify({
    id: record.id,
    timestamp: record.ts.toISOString(),
    model,
    synthetic: true,
    request: { messages: record.messages, ...(record.tools ? { tools: record.tools } : {}) },
    response: { choices: [{ message }] },
    ...(answer.usage
      ? {
          usage: {
            prompt_tokens: answer.usage.promptTokens,
            completion_tokens: answer.usage.completionTokens,
          },
        }
      : {}),
    latency_ms: Math.round(answer.latencyMs),
  });
}
