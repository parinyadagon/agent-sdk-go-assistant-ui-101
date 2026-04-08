"use client";

import { useLocalRuntime, type ChatModelAdapter, type ChatModelRunOptions } from "@assistant-ui/react";
import type { TextMessagePart, ReasoningMessagePart, ToolCallMessagePart, ThreadAssistantMessagePart } from "@assistant-ui/core";
import type { ReadonlyJSONValue } from "assistant-stream/utils";
import { useMemo, useRef, type RefObject } from "react";

export interface GoAgentRuntimeOptions {
  /** Extra headers sent with every request (e.g. Authorization) */
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  /** Called when the agent emits a tool_result event with a successful result */
  onToolCall?: (name: string, args: unknown) => void;
  /** Called when the agent emits a thinking event */
  onThinking?: (thinkingStep: string) => void;
  /** Called when the agent emits an error event */
  onError?: (error: string) => void;
}

function extractInput(options: ChatModelRunOptions): string {
  const lastUser = [...options.messages].reverse().find((m) => m.role === "user");
  if (!lastUser) return "";
  return lastUser.content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text)
    .join(" ");
}

function tryParseJSON(str: string): unknown {
  try {
    return JSON.parse(str);
  } catch {
    return str;
  }
}

export function createGoAgentAdapter(baseUrl: string, optsRef: RefObject<GoAgentRuntimeOptions>): ChatModelAdapter {
  return {
    async *run(options) {
      const input = extractInput(options);
      if (!input) return;

      const opts = optsRef.current;
      const extraHeaders = typeof opts.headers === "function" ? await opts.headers() : (opts.headers ?? {});

      const response = await fetch(`${baseUrl}/api/v1/agent/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...extraHeaders,
        },
        body: JSON.stringify({
          input,
          ...(options.unstable_threadId ? { thread_id: options.unstable_threadId } : {}),
        }),
        signal: options.abortSignal,
      });

      if (!response.ok) {
        throw new Error(`Go agent error: ${response.status} ${response.statusText}`);
      }

      if (!response.body) {
        throw new Error("Go agent error: response body is null");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      const contentParts: ThreadAssistantMessagePart[] = [];
      const toolCallIndexMap = new Map<string, number>();
      let textPartIndex = -1;
      let buffer = "";
      let eventType = "";
      let reasoningPartIndex = -1;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            if (line.startsWith("event: ")) {
              eventType = line.slice(7).trim();
            } else if (line.startsWith("data: ") && eventType) {
              try {
                const data = JSON.parse(line.slice(6));

                if (eventType === "content" && data.content != null) {
                  if (textPartIndex === -1) {
                    textPartIndex = contentParts.length;
                    contentParts.push({ type: "text", text: "" } satisfies TextMessagePart);
                  }
                  contentParts[textPartIndex] = {
                    type: "text",
                    text: (contentParts[textPartIndex] as TextMessagePart).text + data.content,
                  };
                  yield { content: [...contentParts] };
                } else if (eventType === "thinking" && (data.thinking_step || data.content)) {
                  const thinkingText = data.thinking_step ?? data.content;
                  if (reasoningPartIndex === -1) {
                    reasoningPartIndex = contentParts.length;
                    contentParts.push({ type: "reasoning", text: "" } satisfies ReasoningMessagePart);
                  }
                  contentParts[reasoningPartIndex] = {
                    type: "reasoning",
                    text: (contentParts[reasoningPartIndex] as ReasoningMessagePart).text + thinkingText,
                  };
                  opts.onThinking?.(thinkingText);
                  yield { content: [...contentParts] };
                } else if (eventType === "tool_call" && data.tool_call) {
                  const tc = data.tool_call as { id?: string; name: string; arguments?: string; status?: string };
                  const toolCallId = tc.id ?? tc.name;
                  if (!toolCallIndexMap.has(toolCallId)) {
                    const parsedArgs = (tc.arguments ? tryParseJSON(tc.arguments) : {}) as Record<string, unknown> &
                      Record<string, ReadonlyJSONValue>;
                    toolCallIndexMap.set(toolCallId, contentParts.length);
                    contentParts.push({
                      type: "tool-call",
                      toolCallId,
                      toolName: tc.name,
                      args: parsedArgs,
                      argsText: tc.arguments ?? "{}",
                    } satisfies ToolCallMessagePart);
                    yield { content: [...contentParts] };
                  }
                } else if (eventType === "tool_progress" && data.tool_call) {
                  const tc = data.tool_call as { id?: string; name: string; progress?: string };
                  const toolCallId = tc.id ?? tc.name;
                  const idx = toolCallIndexMap.get(toolCallId);
                  if (idx !== undefined) {
                    const prev = contentParts[idx] as ToolCallMessagePart;
                    contentParts[idx] = {
                      ...prev,
                      args: { ...prev.args, _progress: tc.progress ?? "" } as Record<string, unknown> & Record<string, ReadonlyJSONValue>,
                    };
                    yield { content: [...contentParts] };
                  }
                } else if (eventType === "tool_result" && data.tool_call) {
                  const tc = data.tool_call as { id?: string; name: string; arguments?: string; result?: string; status?: string };
                  const toolCallId = tc.id ?? tc.name;
                  let idx = toolCallIndexMap.get(toolCallId);
                  if (idx === undefined) {
                    // tool_call event was missed — create the part now
                    const parsedArgs = (tc.arguments ? tryParseJSON(tc.arguments) : {}) as Record<string, unknown> &
                      Record<string, ReadonlyJSONValue>;
                    idx = contentParts.length;
                    toolCallIndexMap.set(toolCallId, idx);
                    contentParts.push({
                      type: "tool-call",
                      toolCallId,
                      toolName: tc.name,
                      args: parsedArgs,
                      argsText: tc.arguments ?? "{}",
                    } satisfies ToolCallMessagePart);
                  }
                  const prev = contentParts[idx] as ToolCallMessagePart;
                  const isError = tc.status === "error";
                  contentParts[idx] = {
                    ...prev,
                    result: tc.result ? tryParseJSON(tc.result) : undefined,
                    isError,
                  };
                  yield { content: [...contentParts] };
                  if (!isError) opts.onToolCall?.(tc.name, prev.args);
                } else if (eventType === "error" && data.error) {
                  opts.onError?.(data.error);
                }
              } catch {
                // malformed JSON — skip
              }
              eventType = "";
            }
          }
        }
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
        throw error;
      } finally {
        reader.releaseLock();
      }
    },
  };
}

/**
 * Connect assistant-ui to a Go agent-sdk-go backend.
 *
 * @example
 * const runtime = useGoAgentRuntime("http://localhost:8088");
 * return (
 *   <AssistantRuntimeProvider runtime={runtime}>
 *     <Thread />
 *   </AssistantRuntimeProvider>
 * );
 */
export function useGoAgentRuntime(baseUrl: string, opts: GoAgentRuntimeOptions = {}) {
  const optsRef = useRef<GoAgentRuntimeOptions>(opts);
  optsRef.current = opts;

  const adapter = useMemo(() => createGoAgentAdapter(baseUrl, optsRef), [baseUrl]);
  return useLocalRuntime(adapter);
}
