/**
 * Synthetic workloads for tests, the demo and the mock gateway. Everything here is
 * fake and labelled as such. Four task types with distinct system prompts:
 * support triage (classification), invoice extraction (JSON), order agent (tool calls)
 * and cooking chat (prose). Some messages are Hindi-English mixed.
 */
import type { ChatMessage, ToolDef } from "../ingest/types";
import { pick, randInt, type Rng } from "../random";

export const SYNTHETIC_TASKS = ["triage", "invoice", "orders", "cooking"] as const;
export type SyntheticTask = (typeof SYNTHETIC_TASKS)[number];

export const TRIAGE_SYSTEM =
  "You are the support triage assistant for Acme Pay. Classify the customer's message into exactly one label: billing, refund, technical, account, other. Reply with the label only, in lowercase.";
export const INVOICE_SYSTEM =
  "You extract structured data from invoices. Return a JSON object with keys vendor (string), invoice_number (string), date (YYYY-MM-DD), total (number) and currency (ISO code). Return JSON only.";
export const ORDERS_SYSTEM =
  "You are the order assistant for ShopKart. Use the tools to look up orders, track shipments or cancel orders. Always call a tool when the customer gives an order or tracking ID.";
export const COOKING_SYSTEM =
  "You are a friendly home-cooking assistant. Give practical, concise answers with clear steps. If the user writes in Hinglish, you may answer in Hinglish.";

export const TRIAGE_LABELS = ["billing", "refund", "technical", "account", "other"] as const;
export type TriageLabel = (typeof TRIAGE_LABELS)[number];

const TRIAGE_TEMPLATES: Record<TriageLabel, readonly string[]> = {
  billing: [
    "I was charged twice for my subscription this month, can you check?",
    "Why does my invoice show a higher amount than my plan price?",
    "My card was billed {amount} but I don't recognise this charge.",
    "Bhai mera bill galat aaya hai, {amount} extra charge kyu laga?",
    "The billing statement for {month} has a fee I never agreed to.",
  ],
  refund: [
    "I cancelled my order but haven't received my refund of {amount} yet.",
    "Please refund the payment I made by mistake yesterday.",
    "Refund kab tak aayega? It's been 10 days since I returned the item.",
    "I want my money back for the failed transaction of {amount}.",
    "The merchant said they processed a refund but I don't see it.",
  ],
  technical: [
    "The app crashes every time I open the payments screen.",
    "I can't log in, the OTP never arrives on my phone.",
    "UPI payment stuck on processing for an hour, app hang ho gaya.",
    "Getting error code {code} when I try to add a bank account.",
    "The website shows a blank page after I click pay.",
  ],
  account: [
    "How do I change the email address on my account?",
    "Please close my account and delete my data.",
    "Mujhe apna registered mobile number update karna hai.",
    "My KYC verification has been pending for a week.",
    "I want to add a second user to my business account.",
  ],
  other: [
    "Do you have any job openings in Bangalore?",
    "What are your office hours during Diwali?",
    "Can I partner with Acme Pay for my shop?",
    "Just wanted to say the new update looks great!",
    "Is there a referral program?",
  ],
};

const VENDORS = [
  "Sharma Traders",
  "Bluefin Logistics",
  "Northwind Supplies",
  "Kaveri Electricals",
  "Orbit Cloud Ltd",
  "Patel & Sons",
];
const CURRENCIES = ["INR", "USD", "EUR"] as const;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const ORDER_TOOLS: ToolDef[] = [
  {
    type: "function",
    function: {
      name: "get_order_status",
      description: "Look up the status of an order by its ID.",
      parameters: {
        type: "object",
        properties: { order_id: { type: "string", pattern: "^OD\\d{6}$" } },
        required: ["order_id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "track_shipment",
      description: "Track a shipment by its tracking ID.",
      parameters: {
        type: "object",
        properties: { tracking_id: { type: "string", pattern: "^TRK[A-Z0-9]{8}$" } },
        required: ["tracking_id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cancel_order",
      description: "Cancel an order that has not shipped yet.",
      parameters: {
        type: "object",
        properties: {
          order_id: { type: "string", pattern: "^OD\\d{6}$" },
          reason: { type: "string" },
        },
        required: ["order_id", "reason"],
        additionalProperties: false,
      },
    },
  },
];

const ORDER_TEMPLATES = {
  status: [
    "What's the status of order {order}?",
    "Order {order} kab deliver hoga?",
    "Has my order {order} been packed yet?",
    "Can you check order {order} for me?",
  ],
  track: [
    "Where is my package? Tracking number {trk}.",
    "Track {trk} please.",
    "My shipment {trk} hasn't moved in 3 days.",
  ],
  cancel: [
    "Please cancel order {order}, I ordered the wrong size.",
    "Cancel {order}, I found it cheaper elsewhere.",
    "Order {order} cancel kar do, ab nahi chahiye.",
  ],
} as const;

const COOKING_TOPICS = [
  { q: "How do I make fluffy rotis that stay soft?", k: ["dough", "rest", "flame"] },
  { q: "What can I use instead of eggs in a cake?", k: ["yogurt", "banana", "flax"] },
  { q: "Dal makhani ko creamy kaise banaye bina zyada butter ke?", k: ["soak", "slow", "cream"] },
  { q: "How long should I boil eggs for a jammy yolk?", k: ["minutes", "ice", "boil"] },
  { q: "Give me a quick 15-minute dinner idea with paneer.", k: ["paneer", "capsicum", "spices"] },
  { q: "Why does my rice turn mushy?", k: ["water", "rinse", "ratio"] },
  { q: "How do I store coriander so it lasts a week?", k: ["paper", "towel", "fridge"] },
  { q: "Biryani mein rice ko perfectly kaise layer kare?", k: ["layer", "dum", "saffron"] },
  {
    q: "What's the difference between baking soda and baking powder?",
    k: ["acid", "rise", "powder"],
  },
  { q: "How do I make my tomato chutney last longer?", k: ["oil", "jar", "fridge"] },
] as const;

export type SyntheticCase = {
  task: SyntheticTask;
  messages: ChatMessage[];
  tools?: ToolDef[];
  responseFormat?: { type: "json_object" };
  temperature: number;
};

function fill(template: string, rng: Rng): string {
  return template
    .replace("{amount}", `₹${randInt(rng, 99, 9999)}`)
    .replace("{month}", pick(rng, MONTHS))
    .replace("{code}", `E${randInt(rng, 100, 999)}`)
    .replace("{order}", `OD${randInt(rng, 100000, 999999)}`)
    .replace(
      "{trk}",
      `TRK${Math.floor(rng() * 36 ** 8)
        .toString(36)
        .toUpperCase()
        .padStart(8, "0")}`,
    );
}

function invoiceText(rng: Rng): string {
  const vendor = pick(rng, VENDORS);
  const num = `INV-${randInt(rng, 1000, 99999)}`;
  const date = `2026-${String(randInt(rng, 1, 11)).padStart(2, "0")}-${String(randInt(rng, 1, 28)).padStart(2, "0")}`;
  const currency = pick(rng, CURRENCIES);
  const lines = Array.from({ length: randInt(rng, 1, 4) }, (_, i) => {
    const qty = randInt(rng, 1, 20);
    const price = randInt(rng, 50, 5000);
    return { text: `Item ${i + 1}: qty ${qty} x ${price}.00`, amount: qty * price };
  });
  const total = lines.reduce((s, l) => s + l.amount, 0);
  const layout = randInt(rng, 0, 1);
  return layout === 0
    ? [
        `Vendor: ${vendor}`,
        `Invoice No: ${num}`,
        `Date: ${date}`,
        ...lines.map((l) => l.text),
        `Total: ${total}.00 ${currency}`,
      ].join("\n")
    : [
        `${vendor.toUpperCase()}`,
        `TAX INVOICE ${num}`,
        `Issued ${date}`,
        ...lines.map((l) => l.text),
        `Amount due (${currency}): ${total}.00`,
      ].join("\n");
}

export function generateCase(task: SyntheticTask, rng: Rng): SyntheticCase {
  switch (task) {
    case "triage": {
      const label = pick(rng, TRIAGE_LABELS);
      return {
        task,
        messages: [
          { role: "system", content: TRIAGE_SYSTEM },
          { role: "user", content: fill(pick(rng, TRIAGE_TEMPLATES[label]), rng) },
        ],
        temperature: 0,
      };
    }
    case "invoice":
      return {
        task,
        messages: [
          { role: "system", content: INVOICE_SYSTEM },
          { role: "user", content: invoiceText(rng) },
        ],
        responseFormat: { type: "json_object" },
        temperature: 0,
      };
    case "orders": {
      const kind = pick(rng, ["status", "status", "track", "cancel"] as const);
      return {
        task,
        messages: [
          { role: "system", content: ORDERS_SYSTEM },
          { role: "user", content: fill(pick(rng, ORDER_TEMPLATES[kind]), rng) },
        ],
        tools: ORDER_TOOLS,
        temperature: 0.2,
      };
    }
    case "cooking": {
      const topic = pick(rng, COOKING_TOPICS);
      const messages: ChatMessage[] = [{ role: "system", content: COOKING_SYSTEM }];
      if (rng() < 0.25) {
        messages.push({ role: "user", content: "Hi! I need some kitchen help." });
        messages.push({ role: "assistant", content: "Of course! What are you cooking today?" });
      }
      messages.push({ role: "user", content: topic.q });
      return { task, messages, temperature: 0.7 };
    }
  }
}

/** Keywords of the cooking topic the question contains (demo prompts add context around it). */
export function cookingKeywords(question: string): readonly string[] {
  return COOKING_TOPICS.find((t) => question.includes(t.q))?.k ?? [];
}

/** Label of the triage template the text contains (demo prompts add a greeting or sign-off). */
export function triageTemplateLabel(text: string): TriageLabel | null {
  for (const label of TRIAGE_LABELS) {
    for (const template of TRIAGE_TEMPLATES[label]) {
      const pattern = new RegExp(
        template
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\\\{(amount|month|code|order|trk)\\\}/g, ".+?"),
      );
      if (pattern.test(text)) return label;
    }
  }
  return null;
}
