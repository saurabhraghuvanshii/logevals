/**
 * The "right answer" for synthetic requests, computed from the request text. The mock
 * gateway uses it as the base answer before degrading it per model, and the mock judge
 * uses it to decide which of two answers is closer to correct.
 */
import type { ChatMessage, IncumbentOutput } from "../ingest/types";
import { lastUserMessage, systemPrompt } from "../ingest/text";
import {
  COOKING_SYSTEM,
  cookingKeywords,
  INVOICE_SYSTEM,
  ORDERS_SYSTEM,
  TRIAGE_SYSTEM,
  triageTemplateLabel,
  type SyntheticTask,
} from "./synthetic";

export function detectSyntheticTask(messages: ChatMessage[]): SyntheticTask | null {
  const system = systemPrompt(messages);
  if (system === TRIAGE_SYSTEM) return "triage";
  if (system === INVOICE_SYSTEM) return "invoice";
  if (system === ORDERS_SYSTEM) return "orders";
  if (system === COOKING_SYSTEM) return "cooking";
  return null;
}

export type InvoiceFields = {
  vendor: string;
  invoice_number: string;
  date: string;
  total: number;
  currency: string;
};

export function parseInvoice(text: string): InvoiceFields | null {
  const lines = text.split("\n");
  const first = lines[0] ?? "";
  const vendorLine = /^Vendor: (.+)$/.exec(first);
  const vendor = vendorLine?.[1] ?? first.replace(/\b\w+/g, (w) => w[0] + w.slice(1).toLowerCase());
  const num = /(INV-\d+)/.exec(text)?.[1];
  const date = /(\d{4}-\d{2}-\d{2})/.exec(text)?.[1];
  const totalA = /Total: ([\d.]+) ([A-Z]{3})/.exec(text);
  const totalB = /Amount due \(([A-Z]{3})\): ([\d.]+)/.exec(text);
  const total = totalA ? Number(totalA[1]) : totalB ? Number(totalB[2]) : NaN;
  const currency = totalA?.[2] ?? totalB?.[1];
  if (!num || !date || !currency || Number.isNaN(total)) return null;
  return { vendor, invoice_number: num, date, total, currency };
}

function cookingAnswer(question: string): string {
  const k = cookingKeywords(question);
  const [a = "technique", b = "timing", c = "storage"] = k;
  return [
    `Good question! Here's what works reliably:`,
    `1. Start with the ${a}: it matters more than most people think.`,
    `2. Pay attention to ${b}; going slow here gives a much better result.`,
    `3. Finish with ${c} in mind so it keeps its texture.`,
    `Tip: make a small test batch first and adjust to your taste.`,
  ].join("\n");
}

function ordersAnswer(user: string): IncumbentOutput {
  const order = /(OD\d{6})/.exec(user)?.[1];
  const trk = /(TRK[A-Z0-9]{8})/.exec(user)?.[1];
  const isCancel = /cancel/i.test(user);
  const call = (name: string, args: Record<string, string>) => ({
    id: `call_${name}`,
    type: "function" as const,
    function: { name, arguments: JSON.stringify(args) },
  });
  if (trk) return { content: null, toolCalls: [call("track_shipment", { tracking_id: trk })] };
  if (order && isCancel)
    return {
      content: null,
      toolCalls: [call("cancel_order", { order_id: order, reason: "customer request" })],
    };
  if (order) return { content: null, toolCalls: [call("get_order_status", { order_id: order })] };
  return {
    content: "Could you share your order ID (it starts with OD) so I can check?",
    toolCalls: [],
  };
}

/** Correct answer for a synthetic request, or null if the request is not synthetic. */
export function oracleAnswer(messages: ChatMessage[]): IncumbentOutput | null {
  const task = detectSyntheticTask(messages);
  const user = lastUserMessage(messages);
  switch (task) {
    case "triage":
      return { content: triageTemplateLabel(user) ?? "other", toolCalls: [] };
    case "invoice": {
      const fields = parseInvoice(user);
      return { content: fields ? JSON.stringify(fields) : "{}", toolCalls: [] };
    }
    case "orders":
      return ordersAnswer(user);
    case "cooking":
      return { content: cookingAnswer(user), toolCalls: [] };
    case null:
      return null;
  }
}
