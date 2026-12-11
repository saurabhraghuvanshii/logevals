import { lastUserMessage, systemPrompt } from "@/core/ingest/text";
import type { ReplayableRequest } from "@/core/ingest/types";

/** MiniLM reads about 256 tokens, so longer text adds nothing. */
export const MAX_EMBED_CHARS = 1000;

/**
 * The two texts embedded for one record.
 * `context` (system prompt + tool names) usually identifies the task and is shared
 * by many records, so it is embedded once per unique text. `query` is the last user message.
 */
export type EmbedTexts = { context: string | null; query: string };

const squash = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, MAX_EMBED_CHARS);

export function buildEmbedTexts(request: ReplayableRequest): EmbedTexts {
  const tools = (request.tools ?? []).map((t) => t.function.name).sort();
  const parts = [squash(systemPrompt(request.messages))];
  if (tools.length > 0) parts.push(`Tools: ${tools.join(", ")}`);
  const context = squash(parts.filter(Boolean).join("\n"));
  return { context: context || null, query: squash(lastUserMessage(request.messages)) };
}
