/**
 * Pairwise judge: the judge model sees the request and two answers and picks a
 * winner. Each case is judged twice with the answers swapped; if the two calls
 * disagree the verdict is `equal`, so a judge that favours a position cannot tip it.
 */
import { z } from "zod";
import { messageText } from "../ingest/text";
import type { ChatMessage, IncumbentOutput, ReplayableRequest } from "../ingest/types";
import { hashString } from "../random";
import { responseSchema } from "./hardChecks";
import type { Verdict } from "./types";

export type JudgeMessage = { role: "system" | "user" | "assistant"; content: string };

/** One judge call. Throws on transport failure; the caller decides what is fatal. */
export type JudgeCall = (
  messages: JudgeMessage[],
  signal: AbortSignal,
) => Promise<{ text: string; costUsd: number | null; catalogCostUsd: number | null }>;

export const JUDGE_LIMITS = { messageChars: 2000, requestChars: 12_000, answerChars: 4000 };

export const JUDGE_SYSTEM = `You compare two answers to the same request, taken from a production LLM application.
Decide which answer better does what the request asks. Judge correctness first, then whether it follows the system prompt's instructions and required format, then completeness.
Do not prefer an answer because it is longer, more polite, or shown first. If both are equally good, equally bad, or differ only in wording, the result is a tie.
Reply with JSON only, no prose and no code fence:
{"winner": "A" | "B" | "tie", "reason": "<one short sentence>"}`;

const RETRY_PROMPT =
  'That reply was not valid. Reply with only the JSON object: {"winner": "A" | "B" | "tie", "reason": "<one short sentence>"}';

/** Tags that delimit the parts of the judge prompt. `readJudgePrompt` parses them back. */
const TAG = { request: "request", a: "answer_a", b: "answer_b" } as const;
const NO_TEXT = "(no text)";
const TOOL_CALL = "[tool call] ";

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}… [truncated]` : text;

function renderMessage(m: ChatMessage): string {
  const calls = (m.tool_calls ?? []).map(
    (c) => `${TOOL_CALL}${c.function.name} ${c.function.arguments}`,
  );
  const text = clip(messageText(m), JUDGE_LIMITS.messageChars);
  return [`[${m.role}]`, text, ...calls].filter((line) => line !== "").join("\n");
}

/** System prompt plus as many of the latest messages as fit. */
function renderConversation(messages: readonly ChatMessage[]): string {
  const blocks = messages.map(renderMessage);
  const firstNonSystem = messages.findIndex((m) => m.role !== "system" && m.role !== "developer");
  const head = firstNonSystem === -1 ? blocks : blocks.slice(0, firstNonSystem);
  const tail = firstNonSystem === -1 ? [] : blocks.slice(firstNonSystem);
  let budget = JUDGE_LIMITS.requestChars - head.join("\n").length;
  const kept: string[] = [];
  for (let i = tail.length - 1; i >= 0; i--) {
    const block = tail[i] ?? "";
    if (budget - block.length < 0 && kept.length > 0) break;
    kept.unshift(block);
    budget -= block.length;
  }
  const dropped = tail.length - kept.length;
  return [...head, ...(dropped > 0 ? [`[${dropped} earlier messages omitted]`] : []), ...kept].join(
    "\n\n",
  );
}

function renderRequirements(request: ReplayableRequest): string[] {
  const lines: string[] = [];
  if ((request.tools?.length ?? 0) > 0) {
    const names = (request.tools ?? []).map((t) => t.function.name);
    lines.push(`Tools the model could call: ${names.join(", ")}`);
  }
  const schema = responseSchema(request.responseFormat);
  if (schema !== undefined) {
    lines.push(`Required output: JSON matching ${clip(JSON.stringify(schema), 1500)}`);
  } else if (request.responseFormat !== undefined) {
    lines.push("Required output: JSON");
  }
  return lines;
}

export function renderAnswer(output: IncumbentOutput): string {
  const text = output.content?.trim() ? clip(output.content.trim(), JUDGE_LIMITS.answerChars) : "";
  const calls = output.toolCalls.map(
    (c) => `${TOOL_CALL}${c.function.name} ${c.function.arguments}`,
  );
  const lines = [text, ...calls].filter((l) => l !== "");
  return lines.length > 0 ? lines.join("\n") : NO_TEXT;
}

const wrap = (tag: string, body: string) => `<${tag}>\n${body}\n</${tag}>`;

export function buildJudgeMessages(
  request: ReplayableRequest,
  a: IncumbentOutput,
  b: IncumbentOutput,
): JudgeMessage[] {
  const parts = [
    wrap(TAG.request, renderConversation(request.messages)),
    ...renderRequirements(request),
    wrap(TAG.a, renderAnswer(a)),
    wrap(TAG.b, renderAnswer(b)),
  ];
  return [
    { role: "system", content: JUDGE_SYSTEM },
    { role: "user", content: parts.join("\n\n") },
  ];
}

/**
 * Parses a judge prompt back into its parts. Used by the mock judge, which needs
 * the request to work out the right answer. Returns null if the format is not ours.
 */
export function readJudgePrompt(
  text: string,
): { messages: ChatMessage[]; a: IncumbentOutput; b: IncumbentOutput } | null {
  const section = (tag: string) =>
    new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(text)?.[1];
  const request = section(TAG.request);
  const a = section(TAG.a);
  const b = section(TAG.b);
  if (request === undefined || a === undefined || b === undefined) return null;
  const messages: ChatMessage[] = [];
  for (const block of request.split(/\n\n(?=\[(?:system|developer|user|assistant|tool)\]\n?)/)) {
    const m = /^\[(system|developer|user|assistant|tool)\]\n?([\s\S]*)$/.exec(block);
    if (m?.[1]) {
      const role = m[1] as ChatMessage["role"];
      messages.push({ role, content: m[2] ?? "" });
    }
  }
  return { messages, a: readAnswer(a), b: readAnswer(b) };
}

function readAnswer(body: string): IncumbentOutput {
  if (body === NO_TEXT) return { content: null, toolCalls: [] };
  const lines = body.split("\n");
  const toolCalls = lines
    .filter((l) => l.startsWith(TOOL_CALL))
    .map((l, i) => {
      const rest = l.slice(TOOL_CALL.length);
      const space = rest.indexOf(" ");
      const name = space === -1 ? rest : rest.slice(0, space);
      return {
        id: `call_${i}`,
        type: "function" as const,
        function: { name, arguments: space === -1 ? "" : rest.slice(space + 1) },
      };
    });
  const content = lines.filter((l) => !l.startsWith(TOOL_CALL)).join("\n");
  return { content: content === "" ? null : content, toolCalls };
}

const winnerSchema = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
  z.enum(["a", "b", "tie"]),
);
export const judgeReplySchema = z.object({
  winner: winnerSchema.transform((w): "A" | "B" | "tie" =>
    w === "a" ? "A" : w === "b" ? "B" : "tie",
  ),
  reason: z.string().trim().max(1000).default(""),
});
export type JudgeReply = z.infer<typeof judgeReplySchema>;

/** Parses the judge's reply. Accepts a ```json fence. Null if invalid. */
export function parseJudgeReply(text: string): JudgeReply | null {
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
  const parsed = judgeReplySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Order of the first call, from a stable seed (e.g. the replay ID): true = candidate is A. */
export function candidateGoesFirst(seed: string): boolean {
  return hashString(seed) % 2 === 0;
}

export type Vote = {
  /** Which letter the candidate had in this call. */
  candidateIs: "A" | "B";
  winner: "A" | "B" | "tie";
  reason: string;
};

export function voteVerdict(vote: Vote): Verdict {
  if (vote.winner === "tie") return "equal";
  return vote.winner === vote.candidateIs ? "better" : "worse";
}

/** Two votes with the order swapped: agreement keeps the verdict, disagreement is `equal`. */
export function combineVotes(first: Vote, second: Vote): Verdict {
  const a = voteVerdict(first);
  return a === voteVerdict(second) ? a : "equal";
}

export type JudgeResult = {
  verdict: Verdict | null;
  votes: Vote[];
  reason: string;
  calls: number;
  /** Sum over all calls; null if any call had no `usage.cost`. */
  costUsd: number | null;
  catalogCostUsd: number | null;
  /** The judge returned invalid JSON twice in one of the orders. */
  invalidOutput: boolean;
};

const addCost = (total: number | null, add: number | null) =>
  total === null || add === null ? null : total + add;

async function judgeOneOrder(
  call: JudgeCall,
  messages: JudgeMessage[],
  signal: AbortSignal,
): Promise<{
  reply: JudgeReply | null;
  calls: number;
  costUsd: number | null;
  catalogCostUsd: number | null;
}> {
  let costUsd: number | null = 0;
  let catalogCostUsd: number | null = 0;
  let convo = messages;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await call(convo, signal);
    costUsd = addCost(costUsd, res.costUsd);
    catalogCostUsd = addCost(catalogCostUsd, res.catalogCostUsd);
    const reply = parseJudgeReply(res.text);
    if (reply) return { reply, calls: attempt + 1, costUsd, catalogCostUsd };
    convo = [
      ...messages,
      { role: "assistant", content: res.text },
      { role: "user", content: RETRY_PROMPT },
    ];
  }
  return { reply: null, calls: 2, costUsd, catalogCostUsd };
}

/**
 * Judges candidate vs incumbent in both orders. Which order goes first comes from
 * `seed`. Errors thrown by `call` propagate.
 */
export async function judgePair(
  call: JudgeCall,
  args: {
    request: ReplayableRequest;
    incumbent: IncumbentOutput;
    candidate: IncumbentOutput;
    seed: string;
    signal: AbortSignal;
  },
): Promise<JudgeResult> {
  const first: Vote["candidateIs"] = candidateGoesFirst(args.seed) ? "A" : "B";
  const orders: Vote["candidateIs"][] = [first, first === "A" ? "B" : "A"];
  const results = await Promise.all(
    orders.map((candidateIs) => {
      const [a, b] =
        candidateIs === "A" ? [args.candidate, args.incumbent] : [args.incumbent, args.candidate];
      return judgeOneOrder(call, buildJudgeMessages(args.request, a, b), args.signal);
    }),
  );
  const calls = results.reduce((n, r) => n + r.calls, 0);
  const costUsd = results.reduce<number | null>((t, r) => addCost(t, r.costUsd), 0);
  const catalogCostUsd = results.reduce<number | null>((t, r) => addCost(t, r.catalogCostUsd), 0);
  const votes = results.flatMap((r, i) =>
    r.reply
      ? [{ candidateIs: orders[i] ?? "A", winner: r.reply.winner, reason: r.reply.reason }]
      : [],
  );
  const [v1, v2] = votes;
  if (!v1 || !v2) {
    return {
      verdict: null,
      votes,
      reason: "",
      calls,
      costUsd,
      catalogCostUsd,
      invalidOutput: true,
    };
  }
  const verdict = combineVotes(v1, v2);
  const reason =
    voteVerdict(v1) === voteVerdict(v2)
      ? v1.reason
      : "The two judge calls disagreed when the answers were swapped, so the result is equal.";
  return { verdict, votes, reason, calls, costUsd, catalogCostUsd, invalidOutput: false };
}
