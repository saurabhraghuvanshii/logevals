/**
 * The mock judge (`mock/judge`). It reads our judge prompt back, works out the right
 * answer with the oracle, and prefers the answer closer to it. Like a real judge it
 * has a small position bias: on some ties it says "A". Synthetic data only.
 */
import { canonicalJson } from "../ingest/hash";
import { lastUserMessage, messageText } from "../ingest/text";
import type { ChatMessage, IncumbentOutput } from "../ingest/types";
import { normaliseLabel, parseJson } from "../score/hardChecks";
import { readJudgePrompt } from "../score/judge";
import { detectSyntheticTask, oracleAnswer } from "./oracle";
import { cookingKeywords } from "./synthetic";

/** Share of ties the mock judge calls for answer A. */
export const MOCK_POSITION_BIAS = 0.15;
/** Share of replies wrapped in a ```json fence, to exercise lenient parsing. */
const FENCED = 0.2;

function firstCallKey(output: IncumbentOutput): [string, string] | null {
  const call = output.toolCalls[0];
  if (!call) return null;
  const args = parseJson(call.function.arguments);
  return [call.function.name, args.ok ? canonicalJson(args.value) : call.function.arguments];
}

/** How close an answer is to the oracle's, from 0 to 1. */
export function answerQuality(messages: ChatMessage[], answer: IncumbentOutput): number {
  const task = detectSyntheticTask(messages);
  const good = oracleAnswer(messages);
  if (!task || !good) return (answer.content ?? "").trim() ? 0.5 : 0;
  switch (task) {
    case "triage":
      return normaliseLabel(answer.content ?? "") === good.content ? 1 : 0;
    case "invoice": {
      const want = parseJson(good.content);
      const got = parseJson(answer.content);
      if (!got.ok || !want.ok) return 0;
      if (canonicalJson(got.value) === canonicalJson(want.value)) return 1;
      const keys = (v: unknown) =>
        typeof v === "object" && v !== null ? Object.keys(v).sort().join() : "";
      return keys(got.value) === keys(want.value) ? 0.5 : 0.25;
    }
    case "orders": {
      const want = firstCallKey(good);
      const got = firstCallKey(answer);
      if (!want) return got === null && (answer.content ?? "").trim() ? 1 : 0;
      if (!got) return 0;
      if (got[0] === want[0] && got[1] === want[1]) return 1;
      return got[0] === want[0] ? 0.5 : 0;
    }
    case "cooking": {
      const text = (answer.content ?? "").toLowerCase();
      const keywords = cookingKeywords(lastUserMessage(messages));
      if (keywords.length === 0) return text.length > 100 ? 1 : 0.5;
      return keywords.filter((k) => text.includes(k.toLowerCase())).length / keywords.length;
    }
  }
}

/** The mock judge's reply text for a judge request. `unit` is the mock's keyed randomness. */
export function mockJudgeReply(messages: ChatMessage[], unit: (key: string) => number): string {
  const prompt = readJudgePrompt(messages.map(messageText).join("\n\n"));
  if (!prompt) return JSON.stringify({ winner: "tie", reason: "Could not read the request." });
  const key = canonicalJson(prompt);
  const qa = answerQuality(prompt.messages, prompt.a);
  const qb = answerQuality(prompt.messages, prompt.b);
  let reply: { winner: "A" | "B" | "tie"; reason: string };
  if (qa - qb > 0.2)
    reply = { winner: "A", reason: "Answer A is closer to what the request asks." };
  else if (qb - qa > 0.2)
    reply = { winner: "B", reason: "Answer B is closer to what the request asks." };
  else if (unit(`${key}|bias`) < MOCK_POSITION_BIAS)
    reply = { winner: "A", reason: "Both are similar; A reads slightly better." };
  else reply = { winner: "tie", reason: "Both answers are about equally good." };
  const json = JSON.stringify(reply);
  return unit(`${key}|fence`) < FENCED ? `\`\`\`json\n${json}\n\`\`\`` : json;
}
