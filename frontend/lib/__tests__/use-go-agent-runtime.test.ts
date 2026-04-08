import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import type { RefObject } from "react";

// ---------------------------------------------------------------------------
// Helpers to build SSE chunks
// ---------------------------------------------------------------------------

function sseChunk(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function toUint8(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

/** Build a ReadableStream that yields each chunk in sequence */
function mockReadableStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let idx = 0;
  return new ReadableStream({
    pull(controller) {
      if (idx < chunks.length) {
        controller.enqueue(chunks[idx++]);
      } else {
        controller.close();
      }
    },
  });
}

// ---------------------------------------------------------------------------
// Import the adapter factory directly (no React hooks needed)
// ---------------------------------------------------------------------------

import { createGoAgentAdapter, type GoAgentRuntimeOptions } from "../use-go-agent-runtime";

// ---------------------------------------------------------------------------
// Helper: create an adapter and run it, collecting all yields
// ---------------------------------------------------------------------------

interface RunResult {
  content?: Array<{ type: string; [k: string]: unknown }>;
  metadata?: Record<string, unknown>;
}

function makeOptsRef(opts: GoAgentRuntimeOptions = {}): RefObject<GoAgentRuntimeOptions> {
  return { current: opts } as RefObject<GoAgentRuntimeOptions>;
}

async function runAdapter(
  sseChunks: string[],
  opts: {
    status?: number;
    statusText?: string;
    body?: ReadableStream<Uint8Array> | null;
    headers?: Record<string, string> | (() => Record<string, string>);
    onToolCall?: Mock;
    onThinking?: Mock;
    onError?: Mock;
    threadId?: string;
  } = {},
): Promise<RunResult[]> {
  const chunks = sseChunks.map((c) => toUint8(c));
  const body = opts.body !== undefined ? opts.body : mockReadableStream(chunks);

  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: opts.status ? opts.status >= 200 && opts.status < 300 : true,
    status: opts.status ?? 200,
    statusText: opts.statusText ?? "OK",
    body,
  } as unknown as Response);

  const optsRef = makeOptsRef({
    headers: opts.headers,
    onToolCall: opts.onToolCall,
    onThinking: opts.onThinking,
    onError: opts.onError,
  });

  const adapter = createGoAgentAdapter("http://localhost:8088", optsRef);

  const abortController = new AbortController();
  const options = {
    messages: [
      {
        role: "user" as const,
        content: [{ type: "text" as const, text: "Hello" }],
      },
    ],
    abortSignal: abortController.signal,
    runConfig: {},
    context: {},
    config: {},
    ...(opts.threadId ? { unstable_threadId: opts.threadId } : {}),
  };

  const results: RunResult[] = [];
  const gen = adapter.run(options as any) as AsyncGenerator<RunResult>;
  for await (const result of gen) {
    results.push(structuredClone(result) as RunResult);
  }
  return results;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("use-go-agent-runtime", () => {
  // ── content events ──────────────────────────────────────────────────

  describe("content events", () => {
    it("should stream text content incrementally", async () => {
      const results = await runAdapter([sseChunk("content", { content: "Hello" }), sseChunk("content", { content: " world" })]);

      expect(results).toHaveLength(2);
      expect(results[0].content).toEqual([{ type: "text", text: "Hello" }]);
      expect(results[1].content).toEqual([{ type: "text", text: "Hello world" }]);
    });

    it("should handle empty content gracefully", async () => {
      const results = await runAdapter([sseChunk("content", { content: "" })]);
      expect(results).toHaveLength(1);
      expect(results[0].content).toEqual([{ type: "text", text: "" }]);
    });
  });

  // ── thinking events ───────────────────────────────────────────────

  describe("thinking events", () => {
    it("should accumulate thinking as ReasoningMessagePart", async () => {
      const onThinking = vi.fn();
      const results = await runAdapter(
        [sseChunk("thinking", { thinking_step: "Step 1: " }), sseChunk("thinking", { thinking_step: "analyze data" })],
        { onThinking },
      );

      expect(results).toHaveLength(2);
      expect(results[0].content).toEqual([{ type: "reasoning", text: "Step 1: " }]);
      expect(results[1].content).toEqual([{ type: "reasoning", text: "Step 1: analyze data" }]);
      expect(onThinking).toHaveBeenCalledTimes(2);
      expect(onThinking).toHaveBeenNthCalledWith(1, "Step 1: ");
      expect(onThinking).toHaveBeenNthCalledWith(2, "analyze data");
    });

    it("should accept thinking via data.content fallback", async () => {
      const results = await runAdapter([sseChunk("thinking", { content: "Hmm..." })]);
      expect(results[0].content).toEqual([{ type: "reasoning", text: "Hmm..." }]);
    });

    it("should place thinking before text when interleaved", async () => {
      const results = await runAdapter([
        sseChunk("thinking", { thinking_step: "Let me think" }),
        sseChunk("content", { content: "The answer is 42" }),
      ]);

      expect(results).toHaveLength(2);
      const last = results[1].content!;
      expect(last[0]).toEqual({ type: "reasoning", text: "Let me think" });
      expect(last[1]).toEqual({ type: "text", text: "The answer is 42" });
    });
  });

  // ── tool_call events ──────────────────────────────────────────────

  describe("tool_call events", () => {
    it("should create a ToolCallMessagePart", async () => {
      const results = await runAdapter([
        sseChunk("tool_call", {
          tool_call: { id: "c1", name: "weather", arguments: '{"city":"Tokyo"}' },
        }),
      ]);

      expect(results).toHaveLength(1);
      const part = results[0].content![0] as Record<string, unknown>;
      expect(part.type).toBe("tool-call");
      expect(part.toolCallId).toBe("c1");
      expect(part.toolName).toBe("weather");
      expect(part.args).toEqual({ city: "Tokyo" });
      expect(part.argsText).toBe('{"city":"Tokyo"}');
    });

    it("should use name as toolCallId fallback when no id", async () => {
      const results = await runAdapter([sseChunk("tool_call", { tool_call: { name: "calculator", arguments: "{}" } })]);

      const part = results[0].content![0] as Record<string, unknown>;
      expect(part.toolCallId).toBe("calculator");
    });

    it("should be idempotent — duplicate tool_call with same id is ignored", async () => {
      const results = await runAdapter([
        sseChunk("tool_call", { tool_call: { id: "c1", name: "weather", arguments: "{}" } }),
        sseChunk("tool_call", { tool_call: { id: "c1", name: "weather", arguments: "{}" } }),
      ]);

      expect(results).toHaveLength(1);
    });
  });

  // ── tool_progress events ──────────────────────────────────────────

  describe("tool_progress events", () => {
    it("should update tool args with _progress field", async () => {
      const results = await runAdapter([
        sseChunk("tool_call", { tool_call: { id: "c1", name: "search", arguments: '{"q":"test"}' } }),
        sseChunk("tool_progress", { tool_call: { id: "c1", name: "search", progress: "50%" } }),
      ]);

      expect(results).toHaveLength(2);
      const part = results[1].content![0] as Record<string, unknown>;
      expect((part.args as Record<string, unknown>)._progress).toBe("50%");
    });

    it("should ignore tool_progress for unknown tool_call id", async () => {
      const results = await runAdapter([sseChunk("tool_progress", { tool_call: { id: "unknown", name: "x", progress: "50%" } })]);

      expect(results).toHaveLength(0);
    });
  });

  // ── tool_result events ────────────────────────────────────────────

  describe("tool_result events", () => {
    it("should update existing tool part with result", async () => {
      const onToolCall = vi.fn();
      const results = await runAdapter(
        [
          sseChunk("tool_call", { tool_call: { id: "c1", name: "weather", arguments: '{"city":"NY"}' } }),
          sseChunk("tool_result", {
            tool_call: { id: "c1", name: "weather", result: '{"temp":72}', status: "completed" },
          }),
        ],
        { onToolCall },
      );

      expect(results).toHaveLength(2);
      const part = results[1].content![0] as Record<string, unknown>;
      expect(part.result).toEqual({ temp: 72 });
      expect(part.isError).toBe(false);
      expect(onToolCall).toHaveBeenCalledWith("weather", { city: "NY" });
    });

    it("should create tool part on-the-fly if tool_call event was missed", async () => {
      const results = await runAdapter([
        sseChunk("tool_result", {
          tool_call: {
            id: "c1",
            name: "weather",
            arguments: '{"city":"SF"}',
            result: '"sunny"',
            status: "completed",
          },
        }),
      ]);

      expect(results).toHaveLength(1);
      const part = results[0].content![0] as Record<string, unknown>;
      expect(part.type).toBe("tool-call");
      expect(part.toolName).toBe("weather");
      expect(part.result).toBe("sunny");
    });

    it("should set isError and NOT call onToolCall on error status", async () => {
      const onToolCall = vi.fn();
      const results = await runAdapter(
        [
          sseChunk("tool_call", { tool_call: { id: "c1", name: "weather", arguments: "{}" } }),
          sseChunk("tool_result", {
            tool_call: { id: "c1", name: "weather", result: '"API down"', status: "error" },
          }),
        ],
        { onToolCall },
      );

      const part = results[1].content![0] as Record<string, unknown>;
      expect(part.isError).toBe(true);
      expect(part.result).toBe("API down");
      expect(onToolCall).not.toHaveBeenCalled();
    });
  });

  // ── error events ──────────────────────────────────────────────────

  describe("error events", () => {
    it("should call onError callback", async () => {
      const onError = vi.fn();
      await runAdapter([sseChunk("error", { error: "something went wrong" })], { onError });

      expect(onError).toHaveBeenCalledWith("something went wrong");
    });
  });

  // ── full flow ─────────────────────────────────────────────────────

  describe("full flow (thinking → tool_call → tool_result → content)", () => {
    it("should accumulate all part types correctly", async () => {
      const onThinking = vi.fn();
      const onToolCall = vi.fn();

      const results = await runAdapter(
        [
          sseChunk("thinking", { thinking_step: "I should check the weather" }),
          sseChunk("tool_call", {
            tool_call: { id: "c1", name: "weather", arguments: '{"city":"Tokyo"}' },
          }),
          sseChunk("tool_result", {
            tool_call: { id: "c1", name: "weather", result: '{"temp":25}', status: "completed" },
          }),
          sseChunk("content", { content: "It's 25°C in Tokyo." }),
        ],
        { onThinking, onToolCall },
      );

      expect(results).toHaveLength(4);

      // Final state: reasoning + tool-call (with result) + text
      const final = results[3].content!;
      expect(final).toHaveLength(3);
      expect(final[0]).toMatchObject({ type: "reasoning", text: "I should check the weather" });
      expect(final[1]).toMatchObject({
        type: "tool-call",
        toolName: "weather",
        result: { temp: 25 },
      });
      expect(final[2]).toMatchObject({ type: "text", text: "It's 25°C in Tokyo." });

      expect(onThinking).toHaveBeenCalledWith("I should check the weather");
      expect(onToolCall).toHaveBeenCalledWith("weather", { city: "Tokyo" });
    });
  });

  // ── fetch / request handling ──────────────────────────────────────

  describe("fetch request", () => {
    it("should send POST to correct URL with input", async () => {
      await runAdapter([]);

      expect(globalThis.fetch).toHaveBeenCalledWith(
        "http://localhost:8088/api/v1/agent/stream",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({ "Content-Type": "application/json" }),
        }),
      );
      const body = JSON.parse((globalThis.fetch as Mock).mock.calls[0][1].body);
      expect(body.input).toBe("Hello");
    });

    it("should include thread_id when unstable_threadId is provided", async () => {
      await runAdapter([], { threadId: "t-123" });

      const body = JSON.parse((globalThis.fetch as Mock).mock.calls[0][1].body);
      expect(body.thread_id).toBe("t-123");
    });

    it("should not include thread_id when unstable_threadId is absent", async () => {
      await runAdapter([]);

      const body = JSON.parse((globalThis.fetch as Mock).mock.calls[0][1].body);
      expect(body.thread_id).toBeUndefined();
    });

    it("should include static extra headers", async () => {
      await runAdapter([], { headers: { Authorization: "Bearer token" } });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: "Bearer token" }),
        }),
      );
    });

    it("should include async function headers", async () => {
      await runAdapter([], { headers: () => ({ "X-Custom": "value" }) });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({ "X-Custom": "value" }),
        }),
      );
    });
  });

  // ── error handling ────────────────────────────────────────────────

  describe("error handling", () => {
    it("should throw on non-ok response", async () => {
      await expect(runAdapter([], { status: 500, statusText: "Internal Server Error" })).rejects.toThrow("Go agent error: 500 Internal Server Error");
    });

    it("should throw when response body is null", async () => {
      await expect(runAdapter([], { body: null })).rejects.toThrow("response body is null");
    });

    it("should silently return on AbortError", async () => {
      let readCount = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (readCount === 0) {
            readCount++;
            controller.enqueue(toUint8(sseChunk("content", { content: "Hi" })));
          } else {
            const err = new DOMException("The operation was aborted", "AbortError");
            controller.error(err);
          }
        },
      });

      // Should not throw
      const results = await runAdapter([], { body });
      expect(results.length).toBeGreaterThanOrEqual(0);
    });

    it("should skip malformed JSON data lines", async () => {
      const raw = "event: content\ndata: {invalid json\n\n" + sseChunk("content", { content: "OK" });
      const body = mockReadableStream([toUint8(raw)]);

      const results = await runAdapter([], { body });
      expect(results).toHaveLength(1);
      expect(results[0].content).toEqual([{ type: "text", text: "OK" }]);
    });
  });

  // ── edge cases ────────────────────────────────────────────────────

  describe("edge cases", () => {
    it("should yield nothing when no user message exists", async () => {
      globalThis.fetch = vi.fn();
      const adapter = createGoAgentAdapter("http://localhost:8088", makeOptsRef());

      const results: RunResult[] = [];
      const gen = adapter.run({
        messages: [],
        abortSignal: new AbortController().signal,
        runConfig: {},
        context: {},
        config: {},
      } as any) as AsyncGenerator<RunResult>;
      for await (const r of gen) {
        results.push(r as RunResult);
      }

      expect(results).toHaveLength(0);
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it("should handle SSE data split across multiple chunks", async () => {
      const full = sseChunk("content", { content: "split" });
      const mid = Math.floor(full.length / 2);
      const chunk1 = toUint8(full.slice(0, mid));
      const chunk2 = toUint8(full.slice(mid));

      const body = mockReadableStream([chunk1, chunk2]);
      const results = await runAdapter([], { body });

      expect(results).toHaveLength(1);
      expect(results[0].content).toEqual([{ type: "text", text: "split" }]);
    });

    it("should handle multiple tool calls in the same stream", async () => {
      const results = await runAdapter([
        sseChunk("tool_call", {
          tool_call: { id: "c1", name: "weather", arguments: '{"city":"NY"}' },
        }),
        sseChunk("tool_call", {
          tool_call: { id: "c2", name: "calculator", arguments: '{"expr":"2+2"}' },
        }),
        sseChunk("tool_result", {
          tool_call: { id: "c1", name: "weather", result: '"sunny"', status: "completed" },
        }),
        sseChunk("tool_result", {
          tool_call: { id: "c2", name: "calculator", result: '"4"', status: "completed" },
        }),
      ]);

      const final = results[results.length - 1].content!;
      expect(final).toHaveLength(2);
      expect(final[0]).toMatchObject({ type: "tool-call", toolName: "weather", result: "sunny" });
      expect(final[1]).toMatchObject({
        type: "tool-call",
        toolName: "calculator",
        result: "4",
      });
    });

    it("should handle tryParseJSON returning raw string on invalid JSON result", async () => {
      const results = await runAdapter([
        sseChunk("tool_call", { tool_call: { id: "c1", name: "test", arguments: "not-json" } }),
        sseChunk("tool_result", {
          tool_call: { id: "c1", name: "test", result: "plain text", status: "completed" },
        }),
      ]);

      const part = results[1].content![0] as Record<string, unknown>;
      expect(part.args).toBe("not-json");
      expect(part.result).toBe("plain text");
    });
  });
});
