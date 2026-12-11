import { describe, expect, it } from "vitest";
import { readStream } from "../replay/stream";
import {
  DEFAULT_MAX_TOKENS,
  toClaudeRequest,
  UnsupportedRequestError,
  type ClaudeApiRules,
} from "./request";
import { finishReason, toOpenAIChunks } from "./stream";

const strict: ClaudeApiRules = {
  sampling: false,
  forcedToolChoice: false,
  structuredOutputs: true,
};
const lenient: ClaudeApiRules = {
  sampling: true,
  forcedToolChoice: true,
  structuredOutputs: false,
};

const tool = {
  type: "function" as const,
  function: {
    name: "get_order_status",
    description: "Look up an order.",
    parameters: { type: "object", properties: { order_id: { type: "string" } } },
  },
};

describe("toClaudeRequest", () => {
  it("moves system prompts out, keeps turns, streams, and sets max_tokens", () => {
    const { params, dropped } = toClaudeRequest(
      {
        model: "claude-x",
        messages: [
          { role: "system", content: "Be brief." },
          { role: "developer", content: "Use English." },
          { role: "user", content: "Hi" },
          { role: "assistant", content: "Hello!" },
          { role: "user", content: [{ type: "text", text: "Help" }] },
        ],
        stream: true,
        stream_options: { include_usage: true },
        provider: { require_parameters: true },
      },
      strict,
    );
    expect(params).toEqual({
      model: "claude-x",
      max_tokens: DEFAULT_MAX_TOKENS,
      system: "Be brief.\n\nUse English.",
      messages: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: [{ type: "text", text: "Hello!" }] },
        { role: "user", content: [{ type: "text", text: "Help" }] },
      ],
      stream: true,
    });
    expect(dropped).toEqual([]);
  });

  it("converts tools, tool calls and tool results", () => {
    const { params } = toClaudeRequest(
      {
        model: "m",
        messages: [
          { role: "user", content: "Where is OD1?" },
          {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                function: { name: "get_order_status", arguments: '{"order_id":"OD1"}' },
              },
            ],
          },
          { role: "tool", tool_call_id: "call_1", content: "shipped" },
        ],
        tools: [tool],
      },
      strict,
    );
    expect(params.tools).toEqual([
      {
        name: "get_order_status",
        description: "Look up an order.",
        input_schema: { type: "object", properties: { order_id: { type: "string" } } },
      },
    ]);
    expect(params.messages).toEqual([
      { role: "user", content: "Where is OD1?" },
      {
        role: "assistant",
        content: [
          { type: "tool_use", id: "call_1", name: "get_order_status", input: { order_id: "OD1" } },
        ],
      },
      {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "call_1", content: "shipped" }],
      },
    ]);
  });

  it("drops what a model rejects and says so", () => {
    const body = {
      model: "m",
      messages: [{ role: "user", content: "Hi" }],
      tools: [tool],
      tool_choice: "required",
      temperature: 0.7,
      response_format: { type: "json_object" },
    };
    const a = toClaudeRequest(body, strict);
    expect(a.dropped).toEqual(["response_format", "temperature", "tool_choice"]);
    expect(a.params).not.toHaveProperty("temperature");
    expect(a.params).not.toHaveProperty("tool_choice");
    const b = toClaudeRequest(body, lenient);
    expect(b.dropped).toEqual(["response_format"]);
    expect(b.params).toMatchObject({ temperature: 0.7, tool_choice: { type: "any" } });
    const named = toClaudeRequest(
      { ...body, tool_choice: { type: "function", function: { name: "get_order_status" } } },
      lenient,
    );
    expect(named.params.tool_choice).toEqual({ type: "tool", name: "get_order_status" });
  });

  it("maps a JSON Schema response format to structured outputs where supported", () => {
    const schema = {
      type: "object",
      properties: { a: { type: "string" } },
      additionalProperties: false,
    };
    const body = {
      model: "m",
      messages: [{ role: "user", content: "x" }],
      response_format: { type: "json_schema", json_schema: { name: "s", schema } },
    };
    expect(toClaudeRequest(body, strict).params.output_config).toEqual({
      format: { type: "json_schema", schema },
    });
    expect(toClaudeRequest(body, lenient).dropped).toEqual(["response_format"]);
  });

  it("converts images and drops unknown content parts", () => {
    const { params, dropped } = toClaudeRequest(
      {
        model: "m",
        messages: [
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
              { type: "image_url", image_url: { url: "https://x.test/a.png" } },
              { type: "input_audio", input_audio: {} },
            ],
          },
        ],
      },
      strict,
    );
    expect((params.messages as { content: unknown }[])[0]?.content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
      { type: "image", source: { type: "url", url: "https://x.test/a.png" } },
    ]);
    expect(dropped).toEqual(["content_part"]);
  });

  it("refuses conversations Claude cannot take", () => {
    expect(() =>
      toClaudeRequest({ model: "m", messages: [{ role: "assistant", content: "Hi" }] }, strict),
    ).toThrow(UnsupportedRequestError);
    expect(() =>
      toClaudeRequest(
        {
          model: "m",
          messages: [
            { role: "user", content: "x" },
            { role: "tool", content: "y" },
          ],
        },
        strict,
      ),
    ).toThrow(UnsupportedRequestError);
  });
});

async function* events(list: unknown[]) {
  yield* list;
}

const prices = { inputPricePerMTok: 4, outputPricePerMTok: 20 };

describe("toOpenAIChunks", () => {
  it("streams text, skips thinking, and reports usage with list-price cost", async () => {
    let ttft = 0;
    const result = await readStream(
      toOpenAIChunks(
        events([
          { type: "message_start", message: { usage: { input_tokens: 100, output_tokens: 1 } } },
          {
            type: "content_block_start",
            index: 0,
            content_block: { type: "thinking", thinking: "" },
          },
          {
            type: "content_block_delta",
            index: 0,
            delta: { type: "thinking_delta", thinking: "hmm" },
          },
          { type: "content_block_stop", index: 0 },
          { type: "ping" },
          { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
          { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Hel" } },
          { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "lo" } },
          { type: "content_block_stop", index: 1 },
          { type: "some_future_event" },
          {
            type: "message_delta",
            delta: { stop_reason: "end_turn" },
            usage: { output_tokens: 50 },
          },
          { type: "message_stop" },
        ]),
        prices,
      ),
      () => ttft++,
    );
    expect(ttft).toBe(1);
    expect(result).toEqual({
      output: { content: "Hello", toolCalls: [] },
      finishReason: "stop",
      usage: { promptTokens: 100, completionTokens: 50 },
      costUsd: (100 * 4 + 50 * 20) / 1_000_000,
    });
  });

  it("rebuilds tool calls from streamed JSON input", async () => {
    const result = await readStream(
      toOpenAIChunks(
        events([
          { type: "message_start", message: { usage: { input_tokens: 10 } } },
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
          {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "Checking." },
          },
          {
            type: "content_block_start",
            index: 1,
            content_block: { type: "tool_use", id: "toolu_a", name: "get_order_status", input: {} },
          },
          {
            type: "content_block_delta",
            index: 1,
            delta: { type: "input_json_delta", partial_json: '{"order_' },
          },
          {
            type: "content_block_delta",
            index: 1,
            delta: { type: "input_json_delta", partial_json: 'id":"OD1"}' },
          },
          {
            type: "message_delta",
            delta: { stop_reason: "tool_use" },
            usage: { output_tokens: 20 },
          },
          { type: "message_stop" },
        ]),
        { inputPricePerMTok: null, outputPricePerMTok: null },
      ),
      () => undefined,
    );
    expect(result.output).toEqual({
      content: "Checking.",
      toolCalls: [
        {
          id: "toolu_a",
          type: "function",
          function: { name: "get_order_status", arguments: '{"order_id":"OD1"}' },
        },
      ],
    });
    expect(result.finishReason).toBe("tool_calls");
    // No price, no cost: never guessed.
    expect(result.costUsd).toBeNull();
  });

  it("maps stop reasons and fails a stream that never stopped", async () => {
    expect(finishReason("max_tokens")).toBe("length");
    expect(finishReason("refusal")).toBe("content_filter");
    await expect(
      readStream(
        toOpenAIChunks(
          events([
            { type: "message_start", message: {} },
            { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "cut" } },
          ]),
          prices,
        ),
        () => undefined,
      ),
    ).rejects.toMatchObject({ kind: "stream_incomplete" });
  });
});
