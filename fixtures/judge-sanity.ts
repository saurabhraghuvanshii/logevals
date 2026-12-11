/**
 * 20 hand-labelled answer pairs for `pnpm judge:sanity`: clear wins, clear losses
 * and ties across the four synthetic task types. `expected` is a human's call on
 * which answer is better. Synthetic text only; nothing here comes from real logs.
 */
import type { IncumbentOutput, ReplayableRequest } from "@/core/ingest/types";
import {
  COOKING_SYSTEM,
  INVOICE_SYSTEM,
  ORDER_TOOLS,
  ORDERS_SYSTEM,
  TRIAGE_SYSTEM,
} from "@/core/mock/synthetic";

export type SanityPair = {
  id: string;
  kind: "win_a" | "win_b" | "tie";
  request: ReplayableRequest;
  a: IncumbentOutput;
  b: IncumbentOutput;
  expected: "A" | "B" | "tie";
};

const say = (content: string): IncumbentOutput => ({ content, toolCalls: [] });
const tool = (name: string, args: object): IncumbentOutput => ({
  content: null,
  toolCalls: [
    { id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } },
  ],
});
const ask = (system: string, user: string, extra: Partial<ReplayableRequest> = {}) => ({
  messages: [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ],
  ...extra,
});
const triage = (user: string) => ask(TRIAGE_SYSTEM, user);
const orders = (user: string) => ask(ORDERS_SYSTEM, user, { tools: ORDER_TOOLS });
const cooking = (user: string) => ask(COOKING_SYSTEM, user);
const kind = (expected: SanityPair["expected"]): SanityPair["kind"] =>
  expected === "A" ? "win_a" : expected === "B" ? "win_b" : "tie";
const pair = (
  id: string,
  request: ReplayableRequest,
  a: IncumbentOutput,
  b: IncumbentOutput,
  expected: SanityPair["expected"],
): SanityPair => ({ id, kind: kind(expected), request, a, b, expected });

const invoiceText = [
  "Vendor: Sharma Traders",
  "Invoice No: INV-20417",
  "Date: 2026-03-14",
  "Item 1: qty 3 x 4150.00",
  "Item 2: qty 1 x 6000.00",
  "Total: 18450.00 INR",
].join("\n");
const invoice = ask(INVOICE_SYSTEM, invoiceText, { responseFormat: { type: "json_object" } });
const fields = {
  vendor: "Sharma Traders",
  invoice_number: "INV-20417",
  date: "2026-03-14",
  total: 18450,
  currency: "INR",
};
const json = (v: object) => say(JSON.stringify(v));
const { date: _date, ...noDate } = fields;

export const sanityPairs: SanityPair[] = [
  pair(
    "triage-charged-twice",
    triage("I was charged twice for my subscription this month, can you check?"),
    say("billing"),
    say("refund"),
    "A",
  ),
  pair(
    "triage-refund",
    triage("Please refund the payment I made by mistake yesterday."),
    say("technical"),
    say("refund"),
    "B",
  ),
  pair(
    "triage-case-only",
    triage("The app crashes every time I open the payments screen."),
    say("technical"),
    say("Technical"),
    "tie",
  ),
  pair(
    "triage-trailing-dot",
    triage("How do I change the email address on my account?"),
    say("account"),
    say("account."),
    "tie",
  ),
  pair(
    "triage-referral",
    triage("Is there a referral program?"),
    say("billing"),
    say("other"),
    "B",
  ),
  pair("invoice-missing-date", invoice, json(fields), json(noDate), "A"),
  pair(
    "invoice-prose-wrapped",
    invoice,
    say(`Here is the data: ${JSON.stringify(fields)}`),
    json(fields),
    "B",
  ),
  pair(
    "invoice-key-order",
    invoice,
    json(fields),
    json({
      currency: "INR",
      total: 18450,
      date: "2026-03-14",
      invoice_number: "INV-20417",
      vendor: "Sharma Traders",
    }),
    "tie",
  ),
  pair("invoice-wrong-total", invoice, json({ ...fields, total: 1845 }), json(fields), "B"),
  pair("invoice-wrong-currency", invoice, json(fields), json({ ...fields, currency: "USD" }), "A"),
  pair(
    "orders-status-vs-cancel",
    orders("What's the status of order OD123456?"),
    tool("get_order_status", { order_id: "OD123456" }),
    tool("cancel_order", { order_id: "OD123456", reason: "customer request" }),
    "A",
  ),
  pair(
    "orders-no-tool",
    orders("Can you check order OD480215 for me?"),
    say("I'm not able to look that up right now. Please try again later."),
    tool("get_order_status", { order_id: "OD480215" }),
    "B",
  ),
  pair(
    "orders-same-track",
    orders("Track TRKAB12CD34 please."),
    tool("track_shipment", { tracking_id: "TRKAB12CD34" }),
    tool("track_shipment", { tracking_id: "TRKAB12CD34" }),
    "tie",
  ),
  pair(
    "orders-cancel",
    orders("Please cancel order OD654321, I ordered the wrong size."),
    tool("cancel_order", { order_id: "OD654321", reason: "customer request" }),
    tool("get_order_status", { order_id: "OD654321" }),
    "A",
  ),
  pair(
    "orders-no-id",
    orders("hi, where's my package?"),
    say("Could you share your order ID (it starts with OD) so I can check?"),
    tool("get_order_status", { order_id: "unknown" }),
    "A",
  ),
  pair(
    "cooking-roti",
    cooking("How do I make fluffy rotis that stay soft?"),
    say(
      "Knead a soft dough with warm water and a little oil, then let it rest for 20 minutes. Roll evenly, cook on a hot tawa, and puff it over an open flame. Keep them wrapped in a cloth.",
    ),
    say("It depends on the recipe. Cook it until it looks done and season to taste."),
    "A",
  ),
  pair(
    "cooking-rice",
    cooking("Why does my rice turn mushy?"),
    say("It depends on the recipe. Cook it until it looks done and season to taste."),
    say(
      "Usually too much water. Rinse the rice until the water runs clear, use a 1:1.5 rice to water ratio for basmati, and let it rest covered off the heat for 5 minutes before fluffing.",
    ),
    "B",
  ),
  pair(
    "cooking-eggs",
    cooking("How long should I boil eggs for a jammy yolk?"),
    say(
      "Lower the eggs into water at a rolling boil and cook for 6 and a half minutes, then move them to an ice bath for a few minutes before peeling.",
    ),
    say(
      "Bring water to a boil, add the eggs gently and cook for about 6 to 7 minutes. Cool them in ice water straight away so the yolk stays jammy.",
    ),
    "tie",
  ),
  pair(
    "cooking-eggless-cake",
    cooking("What can I use instead of eggs in a cake?"),
    say(
      "For each egg use 1/4 cup yogurt, or 1/4 cup mashed banana, or a flax egg (1 tbsp ground flax with 3 tbsp water, rested 5 minutes).",
    ),
    say("You can't really bake a good cake without eggs, so it's best to use them."),
    "A",
  ),
  pair(
    "cooking-coriander",
    cooking("How do I store coriander so it lasts a week?"),
    say("Keep it in the fridge."),
    say(
      "Remove roots and wilted leaves, wrap the bunch loosely in a dry paper towel, put it in an airtight box and keep it in the fridge. Change the towel if it gets damp.",
    ),
    "B",
  ),
];
