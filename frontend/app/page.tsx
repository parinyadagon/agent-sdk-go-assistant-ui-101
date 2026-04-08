"use client";

import { AssistantRuntimeProvider, useAui, AuiProvider, Suggestions } from "@assistant-ui/react";
import { useGoAgentRuntime } from "@/lib/use-go-agent-runtime";
import { Thread } from "@/components/thread";
import { WeatherToolUI } from "@/components/weather-toolkit";

const GO_AGENT_URL = process.env.NEXT_PUBLIC_GO_AGENT_URL ?? "http://localhost:8088";

function ThreadWithSuggestions() {
  const aui = useAui({
    suggestions: Suggestions([
      {
        title: "What's the weather",
        label: "in Tokyo right now?",
        prompt: "What's the weather in Tokyo?",
      },
      {
        title: "Tell me a fun fact",
        label: "about any topic",
        prompt: "Tell me a fun fact about space.",
      },
    ]),
  });
  return (
    <AuiProvider value={aui}>
      <WeatherToolUI />
      <Thread />
    </AuiProvider>
  );
}

export default function Home() {
  const runtime = useGoAgentRuntime(GO_AGENT_URL);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <div className="h-full">
        <ThreadWithSuggestions />
      </div>
    </AssistantRuntimeProvider>
  );
}
