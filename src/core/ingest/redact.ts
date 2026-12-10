import type { ChatMessage, IncumbentOutput, ReplayableRequest } from "./types";

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// International or local phone numbers: optional +, 7 to 15 digits with common separators.
const PHONE = /(?<![\w])\+?\d[\d\s().-]{6,}\d(?![\w])/g;
const LONG_DIGITS = /\d{9,}/g;

export function redactText(text: string): string {
  return text
    .replace(EMAIL, "[EMAIL]")
    .replace(PHONE, (match) => {
      const digits = match.replace(/\D/g, "").length;
      if (/^\d{4}-\d{2}-\d{2}/.test(match.trim())) return match; // ISO date, not a phone
      return digits >= 7 && digits <= 15 ? "[PHONE]" : match;
    })
    .replace(LONG_DIGITS, "[NUMBER]");
}

function redactMessage(message: ChatMessage): ChatMessage {
  const { content } = message;
  if (typeof content === "string") return { ...message, content: redactText(content) };
  if (Array.isArray(content)) {
    return {
      ...message,
      content: content.map((part) =>
        part.type === "text" && typeof part.text === "string"
          ? { ...part, text: redactText(part.text) }
          : part,
      ),
    };
  }
  return message;
}

export function redactRequest(request: ReplayableRequest): ReplayableRequest {
  return { ...request, messages: request.messages.map(redactMessage) };
}

export function redactOutput(output: IncumbentOutput): IncumbentOutput {
  return {
    content: output.content === null ? null : redactText(output.content),
    toolCalls: output.toolCalls.map((c) => ({
      ...c,
      function: { ...c.function, arguments: redactText(c.function.arguments) },
    })),
  };
}
