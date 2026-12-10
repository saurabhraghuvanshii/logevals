import type { ChatMessage, IncumbentOutput, ToolDef } from "./types";
import { messageText } from "./text";

/** Rough English average: about 4 characters per token. Used only when `usage` is missing. */
export const CHARS_PER_TOKEN = 4;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function estimatePromptTokens(
  messages: ChatMessage[],
  tools: ToolDef[] | undefined,
): number {
  const text = messages.map(messageText).join("\n") + (tools ? JSON.stringify(tools) : "");
  return estimateTokens(text);
}

export function estimateCompletionTokens(output: IncumbentOutput): number {
  const calls = output.toolCalls.map((c) => c.function.name + c.function.arguments).join("");
  return estimateTokens((output.content ?? "") + calls);
}
