"use client";

import { useAssistantToolUI } from "@assistant-ui/react";
import { WeatherWidget, type WeatherWidgetProps } from "@/components/tool-ui/weather-widget/runtime";

function parseWeatherResult(result: unknown, fallbackId: string): WeatherWidgetProps | null {
  if (typeof result !== "object" || result === null) return null;
  const d = result as Record<string, unknown>;
  if (!d.current || !d.forecast || !d.location || !d.units || !d.time) return null;
  return {
    version: "3.1",
    ...(d as Omit<WeatherWidgetProps, "version">),
    id: (d.id as string | undefined) ?? fallbackId,
  };
}

export function WeatherToolUI() {
  useAssistantToolUI({
    toolName: "weather",
    render: ({ result, toolCallId }) => {
      console.log("🚀 ~ WeatherToolUI ~ result:", result);
      const props = parseWeatherResult(result, `weather-${toolCallId}`);
      if (!props) return null;
      return <WeatherWidget {...props} />;
    },
  });
  return null;
}
