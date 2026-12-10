import { createHash } from "node:crypto";
import type { ChatMessage, ToolDef } from "./types";

/** JSON with object keys sorted at every level, so key order never changes the hash. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function recordHash(
  model: string,
  messages: ChatMessage[],
  tools: ToolDef[] | undefined,
): string {
  return createHash("sha256")
    .update(canonicalJson({ model, messages, tools: tools ?? [] }))
    .digest("hex");
}
