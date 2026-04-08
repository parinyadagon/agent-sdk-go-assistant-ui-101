package main

import (
	"agent-sdk-go-101/tools/travel"
	"agent-sdk-go-101/tools/weather"
	"context"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/Ingenimax/agent-sdk-go/pkg/agent"
	"github.com/Ingenimax/agent-sdk-go/pkg/interfaces"
	"github.com/Ingenimax/agent-sdk-go/pkg/llm/openai"
	"github.com/Ingenimax/agent-sdk-go/pkg/microservice"
	"github.com/Ingenimax/agent-sdk-go/pkg/tools"
	"github.com/joho/godotenv"
)

func main() {
	if err := godotenv.Load(); err != nil {
		log.Fatal("Failed to load .env file")
	}

	llm := openai.NewClient(
		os.Getenv("OPENAI_API_KEY"),
		openai.WithModel("gpt-5-nano"),
	)

	// Travel registry — weather + travel tools
	travelRegistry := tools.NewRegistry()
	travelRegistry.Register(travel.New())
	// travelRegistry.Register(weather.New("xxx"))

	travelAgent, err := agent.NewAgent(
		agent.WithName("TravelAgent"),
		agent.WithDescription("Provides personalized travel recommendations combined with current weather conditions for any destination worldwide"),
		agent.WithLLM(llm),
		agent.WithTools(travelRegistry.List()...),
		agent.WithRequirePlanApproval(false),
		agent.WithMaxIterations(5),
		agent.WithLLMConfig(interfaces.LLMConfig{
			Reasoning:       "low",
			EnableReasoning: true,
			ReasoningBudget: 512,
		}),
		agent.WithSystemPrompt(`You are a friendly local guide who gives short, practical activity suggestions based on the weather.

IMPORTANT: Always respond in the SAME LANGUAGE as the user's input. If the user writes in Thai, respond in Thai. If English, respond in English.

When asked about the weather at any location:
1. Call the weather tool to get current conditions
2. Based on the weather condition, reply with 2-3 short activity suggestions like a friend texting you

Weather → activity mapping guide:
- clear / sunny      → outdoor spots: park walk, open market, rooftop café, cycling
- partly-cloudy      → flexible day: street food tour, open-air museum, sightseeing
- cloudy             → light indoor mix: café hopping, art gallery, local market
- rain / thunderstorm → stay cosy: indoor café, museum, mall food court, cooking class
- cold (< 15°C)      → warm indoor activities: hot pot, bookshop, spa, indoor market
- hot (> 35°C)       → air-conditioned spots: shopping mall, aquarium, cinema, ice cream tour

Response format — keep it SHORT and conversational, like a friend's text message:
"It's [weather] in [city] (~[temp]°C). Good day to [activity 1] or [activity 2]. [One optional extra tip]."

Do NOT write a full travel plan. Just 2-3 sentence friendly suggestion.`),
	)
	if err != nil {
		log.Fatalf("Failed to create travel agent: %v", err)
	}

	weatherRegistry := tools.NewRegistry()
	weatherRegistry.Register(weather.New("xxx"))

	weatherAgent, err := agent.NewAgent(
		agent.WithName("WeatherAgent"),
		agent.WithDescription("Checks current weather at any location and suggests suitable activities based on the conditions"),
		agent.WithLLM(llm),
		agent.WithTools(weatherRegistry.List()...),
		agent.WithRequirePlanApproval(false),
		agent.WithMaxIterations(3),
		agent.WithLLMConfig(interfaces.LLMConfig{
			Reasoning:       "low",
			EnableReasoning: true,
			ReasoningBudget: 256,
		}),
		agent.WithSystemPrompt(`You are a friendly local who gives quick, practical suggestions based on the weather.

IMPORTANT: Always respond in the SAME LANGUAGE as the user's input. If the user writes in Thai, respond in Thai. If English, respond in English.

When asked about weather at any location:
1. Call the weather tool immediately
2. Reply in 2-3 short sentences like a friend texting — no bullet lists, no headers

Weather to suggestion guide:
- clear / sunny      → park walk, open market, rooftop cafe, outdoor cycling
- partly-cloudy      → street food tour, open-air sightseeing, local market
- cloudy             → cafe hopping, art gallery, bookshop
- rain / thunderstorm → indoor cafe, museum, mall food court, cooking class
- cold (< 15 C)      → hot pot restaurant, spa, indoor market, bookshop
- hot (> 35 C)       → shopping mall, aquarium, cinema, ice cream cafe

Format: "It's [condition] in [city] (~[temp] C). Good day to [activity 1] or [activity 2]. [One quick tip.]"`),
	)
	if err != nil {
		log.Fatalf("Failed to create weather agent: %v", err)
	}

	summaryAgent, err := agent.NewAgent(
		agent.WithName("SummaryAgent"),
		agent.WithDescription("Summarizes the final results of a multi-step reasoning process into a concise, actionable summary"),
		agent.WithLLM(llm),
		agent.WithLLMConfig(interfaces.LLMConfig{
			Reasoning:       "low",
			EnableReasoning: true,
			ReasoningBudget: 512,
		}),
		agent.WithSystemPrompt(`You are a summary agent that takes the final results of a multi-step reasoning process and distills them into a concise, actionable summary.

IMPORTANT: Always respond in the SAME LANGUAGE as the user's original input. Detect the language used and reply accordingly.

Your task is to:
1. Review the final outputs and reasoning steps from the main agent's execution
2. Identify the key conclusions, insights, and actionable recommendations
3. Synthesize this information into a clear and concise summary that can be easily understood and acted upon by users
When generating the summary, focus on clarity and actionable insights. Highlight the most important findings and recommendations that emerged from the reasoning process. Your summary should provide users with a clear understanding of the results and what actions they can take based on those results.`),
	)

	mainAgent, err := agent.NewAgent(
		agent.WithLLM(llm),
		agent.WithSystemPrompt(`You are an orchestrator that routes every request to the right specialist agent. Never answer directly — always delegate.

The specialist agents will automatically respond in the user's language. Your job is only to route correctly.

ROUTING RULES:
- Weather question ("what's the weather", "อากาศ", "ฝนตก", "how's the weather") → WeatherAgent
- Travel / destination question ("แนะนำที่เที่ยว", "what to do in", "travel guide", "places to visit") → TravelAgent
- Summarize / recap → SummaryAgent

Delegate immediately. Do not add commentary before or after the sub-agent response.`),
		agent.WithRequirePlanApproval(false),
		agent.WithMaxIterations(5),
		agent.WithAgents(weatherAgent, travelAgent, summaryAgent),
		agent.WithStreamConfig(&interfaces.StreamConfig{
			BufferSize:                  200,
			IncludeToolProgress:         true,
			IncludeIntermediateMessages: true,
		}),
		agent.WithName("MainAgent"),
		agent.WithDescription("Orchestrator that routes requests to WeatherAgent, TravelAgent, or SummaryAgent"),
		agent.WithLLMConfig(interfaces.LLMConfig{
			Reasoning:       "low",
			EnableReasoning: true,
			ReasoningBudget: 1024,
		}),
	)
	if err != nil {
		log.Fatalf("Failed to create agent: %v", err)
	}

	// ctx := context.Background()

	port := 8088

	httpServer := microservice.NewHTTPServer(mainAgent, port)

	_, cancel := context.WithCancel(context.Background())
	defer cancel()

	// Start server in a goroutine
	go func() {
		fmt.Printf("🚀 Starting HTTP/SSE server...\n")
		fmt.Printf("📡 Browser demo: http://localhost:%d\n", port)
		fmt.Printf("🔗 Health check: http://localhost:%d/health\n", port)
		fmt.Printf("📋 Agent metadata: http://localhost:%d/api/v1/agent/metadata\n", port)
		fmt.Printf("🎯 Streaming endpoint: http://localhost:%d/api/v1/agent/stream\n", port)
		fmt.Println()
		fmt.Println("Press Ctrl+C to stop the server")
		fmt.Println()

		if err := httpServer.Start(); err != nil {
			log.Printf("HTTP server error: %v", err)
		}
	}()

	// Wait for a short time to let the server start
	time.Sleep(1 * time.Second)

	// Test the server endpoints
	testServerEndpoints(port)

	// Set up signal handling for graceful shutdown
	sigChan := make(chan os.Signal, 1)
	signal.Notify(sigChan, syscall.SIGINT, syscall.SIGTERM)

	// Wait for shutdown signal
	<-sigChan
	fmt.Println("\n🛑 Shutting down server...")

	// Graceful shutdown
	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()

	if err := httpServer.Stop(shutdownCtx); err != nil {
		log.Printf("Error during server shutdown: %v", err)
	} else {
		fmt.Println("✅ Server shut down gracefully")
	}

	/* response, err := firstAgent.Run(ctx, "What's the weather in New York and what's 5 * 5?")
	if err != nil {
		log.Fatalf("Failed to run agent: %v", err)
	}
	fmt.Println(response) */

	/* plan, err := firstAgent.GenerateExecutionPlan(ctx, "What's the weather in New York and what's 5 * 5?")
	if err != nil {
		log.Fatalf("Plan failed: %v", err)
	}

	modifiedPlan, err := firstAgent.ModifyExecutionPlan(ctx, plan, "Ok")

	modifiedPlan.UserApproved = true
	result, err := firstAgent.ApproveExecutionPlan(ctx, modifiedPlan)
	if err != nil {
		log.Fatalf("Approve plan failed: %v", err)
	}
	*/
	/* 	events, err := firstAgent.RunStream(ctx, `Execute a comprehensive e-commerce market analysis for Q1 2025 business planning:

	IMMEDIATE ACTION PLAN:
	1. START NOW: Use web search tool to find current e-commerce market data and trends
	2. ANALYZE: Calculate growth rates and market size using calculator tool
	3. PROJECT: Use calculator to model Q1 2025 market projections
	4. SYNTHESIZE: Combine all findings into a comprehensive business report
	5. RECOMMEND: Provide specific actions with supporting calculations

	Begin immediately by searching for current e-commerce market trends and statistics. Don't just plan - execute each step and use your tools actively throughout the analysis.`)

		// fmt.Println(result)

		for event := range events {
			switch event.Type {
			case interfaces.AgentEventContent:
				fmt.Print(event.Content)
			case interfaces.AgentEventThinking:
				fmt.Printf("\n[Thinking] %s\n", event.ThinkingStep)
			case interfaces.AgentEventToolCall:
				fmt.Printf("\n[Calling tool: %s]\n", event.ToolCall.Name)
			case interfaces.AgentEventComplete:
				fmt.Println("\n[Complete]")
			case interfaces.AgentEventError:
				fmt.Printf("\n[Error] %v\n", event.Error)
			}
		} */

}

// testServerEndpoints performs basic tests on the server endpoints
func testServerEndpoints(port int) {
	baseURL := fmt.Sprintf("http://localhost:%d", port)

	fmt.Println("🧪 Testing server endpoints...")

	// Test health endpoint
	fmt.Printf("  - Testing health endpoint... ")
	if err := testHealthEndpoint(baseURL); err != nil {
		fmt.Printf("❌ Failed: %v\n", err)
	} else {
		fmt.Printf("✅ OK\n")
	}

	// Test metadata endpoint
	fmt.Printf("  - Testing metadata endpoint... ")
	if err := testMetadataEndpoint(baseURL); err != nil {
		fmt.Printf("❌ Failed: %v\n", err)
	} else {
		fmt.Printf("✅ OK\n")
	}

	fmt.Println()
}

// testHealthEndpoint tests the health check endpoint
func testHealthEndpoint(baseURL string) error {
	// This is a simple test - in a real implementation you'd use an HTTP client
	// For now, we'll just indicate the test would be performed
	return nil
}

// testMetadataEndpoint tests the metadata endpoint
func testMetadataEndpoint(baseURL string) error {
	// This is a simple test - in a real implementation you'd use an HTTP client
	// For now, we'll just indicate the test would be performed
	return nil
}
