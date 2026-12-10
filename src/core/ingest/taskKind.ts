import type { IncumbentOutput, ReplayableRequest, TaskKind } from "./types";

/** Outputs this short, on one line, look like a label rather than prose. */
export const CLASSIFICATION_MAX_CHARS = 40;
export const CLASSIFICATION_MAX_WORDS = 4;

export function parsesAsJsonObject(text: string): boolean {
  const trimmed = stripCodeFence(text.trim());
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return false;
  try {
    const value: unknown = JSON.parse(trimmed);
    return typeof value === "object" && value !== null;
  } catch {
    return false;
  }
}

export function stripCodeFence(text: string): string {
  const match = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(text.trim());
  return match?.[1] ?? text;
}

function wantsJson(responseFormat: unknown): boolean {
  if (typeof responseFormat !== "object" || responseFormat === null) return false;
  const type = (responseFormat as { type?: unknown }).type;
  return type === "json_object" || type === "json_schema";
}

export function looksLikeLabel(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > CLASSIFICATION_MAX_CHARS) return false;
  if (trimmed.includes("\n")) return false;
  return trimmed.split(/\s+/).length <= CLASSIFICATION_MAX_WORDS;
}

export function detectTaskKind(request: ReplayableRequest, output: IncumbentOutput): TaskKind {
  if ((request.tools?.length ?? 0) > 0 && output.toolCalls.length > 0) return "tool_call";
  const content = output.content ?? "";
  if (wantsJson(request.responseFormat) || parsesAsJsonObject(content)) return "extraction";
  if (looksLikeLabel(content)) return "classification";
  if (content.trim().length > 0) return "chat";
  return "other";
}
