package weather

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand"
	"strings"
	"time"

	"github.com/Ingenimax/agent-sdk-go/pkg/interfaces"
)

type WeatherTool struct {
	apiKey string
}

func New(apiKey string) *WeatherTool {
	return &WeatherTool{
		apiKey: apiKey,
	}
}

func (t *WeatherTool) Name() string {
	return "weather"
}

func (t *WeatherTool) Description() string {
	return "Get current weather information for a location"
}

func (t *WeatherTool) Parameters() map[string]interfaces.ParameterSpec {
	return map[string]interfaces.ParameterSpec{
		"location": {
			Type:        "string",
			Description: "The location to get weather for (e.g., 'New York','Tokyo')",
			Required:    true,
		},
		"units": {
			Type:        "string",
			Description: "The units to use (metric or imperial)",
			Required:    false,
			Default:     "metric",
			Enum:        []interface{}{"metric", "imperial"},
		},
	}
}

func buildWeatherResponse(location string) (any, error) {
	now := time.Now().UTC()
	localTimeOfDay := float64(now.Hour()*3600+now.Minute()*60+now.Second()) / 86400.0
	weekdays := []string{"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}
	conditions := []string{"clear", "partly-cloudy", "cloudy", "rain", "thunderstorm", "snow", "windy"}

	// Random current conditions
	currentTemp := 10 + rand.Intn(25)
	currentTempMin := currentTemp - rand.Intn(5)
	currentTempMax := currentTemp + rand.Intn(10)
	currentCondition := conditions[rand.Intn(len(conditions))]

	// Random forecast
	forecast := make([]map[string]any, 5)
	baseTemp := 15 + rand.Intn(30)
	for i := range forecast {
		day := now.AddDate(0, 0, i+1)
		tempMin := baseTemp - rand.Intn(5) + i
		tempMax := tempMin + 5 + rand.Intn(10)
		forecast[i] = map[string]any{
			"label":         weekdays[day.Weekday()],
			"tempMin":       tempMin,
			"tempMax":       tempMax,
			"conditionCode": conditions[rand.Intn(len(conditions))],
		}
	}

	return map[string]any{
		"version":   "3.1",
		"id":        fmt.Sprintf("weather-%d", now.UnixMilli()),
		"location":  map[string]any{"name": location},
		"units":     map[string]any{"temperature": "celsius"},
		"current":   map[string]any{"temperature": currentTemp, "tempMin": currentTempMin, "tempMax": currentTempMax, "conditionCode": currentCondition},
		"forecast":  forecast,
		"time":      map[string]any{"localTimeOfDay": localTimeOfDay},
		"updatedAt": now.Format(time.RFC3339),
	}, nil
}

// extractLocation picks the first non-empty value from a set of common key names.
func extractLocation(input string) string {
	var m map[string]interface{}
	if err := json.Unmarshal([]byte(input), &m); err != nil {
		// not JSON — use raw input as-is
		return strings.TrimSpace(input)
	}
	for _, key := range []string{"location", "city", "place", "destination", "query"} {
		if v, ok := m[key]; ok {
			if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
				return strings.TrimSpace(s)
			}
		}
	}
	// last resort: return raw input
	return strings.TrimSpace(input)
}

func (t *WeatherTool) Run(ctx context.Context, input string) (string, error) {
	location := extractLocation(input)
	result, err := buildWeatherResponse(location)
	if err != nil {
		return "", err
	}
	b, err := json.Marshal(result)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func (t *WeatherTool) Execute(ctx context.Context, args string) (string, error) {
	return t.Run(ctx, args)
}
