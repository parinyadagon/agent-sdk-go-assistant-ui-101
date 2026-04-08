package travel

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/Ingenimax/agent-sdk-go/pkg/interfaces"
)

type TravelTool struct{}

func New() *TravelTool {
	return &TravelTool{}
}

func (t *TravelTool) Name() string {
	return "travel_recommend"
}

func (t *TravelTool) Description() string {
	return "Get travel recommendations for a destination, including top attractions, best time to visit, travel tips, and estimated budget"
}

func (t *TravelTool) Parameters() map[string]interfaces.ParameterSpec {
	return map[string]interfaces.ParameterSpec{
		"destination": {
			Type:        "string",
			Description: "The city or country to get travel recommendations for (e.g., 'Tokyo', 'Thailand', 'Paris')",
			Required:    true,
		},
		"category": {
			Type:        "string",
			Description: "Category of recommendations: attractions, food, budget, tips, or all",
			Required:    false,
			Default:     "all",
			Enum:        []interface{}{"attractions", "food", "budget", "tips", "all"},
		},
	}
}

type destination struct {
	Country     string
	BestMonths  string
	Currency    string
	BudgetLow   int
	BudgetHigh  int
	Attractions []string
	Food        []string
	Tips        []string
}

var destinations = map[string]destination{
	"tokyo": {
		Country:    "Japan",
		BestMonths: "March–April (cherry blossom), October–November (autumn foliage)",
		Currency:   "JPY (¥)",
		BudgetLow:  80,
		BudgetHigh: 200,
		Attractions: []string{
			"Senso-ji Temple (Asakusa)",
			"Shibuya Crossing",
			"teamLab Borderless digital art museum",
			"Meiji Shrine",
			"Shinjuku Gyoen National Garden",
			"Akihabara electronics & anime district",
			"Tokyo Skytree observation deck",
		},
		Food: []string{
			"Ramen at Ichiran or Fuunji",
			"Sushi at Tsukiji Outer Market",
			"Tempura at Tempura Kondo",
			"Yakitori at Yurakucho alley",
			"Conveyor-belt sushi (kaiten-zushi)",
		},
		Tips: []string{
			"Get a Suica IC card for seamless transit",
			"Most places are cash-friendly; carry yen",
			"Shoes that slip on/off easily are helpful at temples",
			"Book popular restaurants 1–2 weeks in advance",
			"7-Eleven and Lawson convenience stores are excellent for cheap meals",
		},
	},
	"thailand": {
		Country:    "Thailand",
		BestMonths: "November–February (cool & dry season)",
		Currency:   "THB (฿)",
		BudgetLow:  30,
		BudgetHigh: 100,
		Attractions: []string{
			"Grand Palace & Wat Phra Kaew (Bangkok)",
			"Phi Phi Islands",
			"Chiang Mai Old City & temples",
			"Ayutthaya Historical Park",
			"Railay Beach (Krabi)",
			"Elephant Nature Park (Chiang Mai)",
			"Floating markets (Damnoen Saduak, Amphawa)",
		},
		Food: []string{
			"Pad Thai at any street stall",
			"Tom Yum Goong (spicy shrimp soup)",
			"Mango sticky rice (khao niao mamuang)",
			"Som Tum (green papaya salad)",
			"Khao San Road night food market",
		},
		Tips: []string{
			"Dress modestly when visiting temples (cover shoulders & knees)",
			"Negotiate prices at markets — it's expected",
			"Grab and Bolt apps work like Uber in most cities",
			"Stay hydrated; heat can be intense March–May",
			"Respect the royal family — it is law",
		},
	},
	"paris": {
		Country:    "France",
		BestMonths: "April–June and September–October",
		Currency:   "EUR (€)",
		BudgetLow:  120,
		BudgetHigh: 300,
		Attractions: []string{
			"Eiffel Tower",
			"Louvre Museum",
			"Musée d'Orsay",
			"Notre-Dame Cathedral",
			"Montmartre & Sacré-Cœur",
			"Versailles Palace & Gardens",
			"Seine River cruise",
		},
		Food: []string{
			"Croissant & café au lait at a local boulangerie",
			"Steak frites at a traditional brasserie",
			"Crêpes at Montmartre street stalls",
			"French onion soup (soupe à l'oignon)",
			"Macarons from Ladurée or Pierre Hermé",
		},
		Tips: []string{
			"Museum Pass saves money if you visit 3+ major museums",
			"Metro is the best way to get around",
			"Many restaurants close between 2–7 PM",
			"Book Eiffel Tower tickets online weeks ahead",
			"Learn basic French phrases — locals appreciate the effort",
		},
	},
	"bali": {
		Country:    "Indonesia",
		BestMonths: "May–September (dry season)",
		Currency:   "IDR (Rp)",
		BudgetLow:  40,
		BudgetHigh: 150,
		Attractions: []string{
			"Tanah Lot Temple (ocean temple at sunset)",
			"Tegallalang Rice Terraces (Ubud)",
			"Sacred Monkey Forest Sanctuary",
			"Mount Batur sunrise hike",
			"Uluwatu Temple & kecak fire dance",
			"Seminyak & Canggu beach clubs",
			"Tirta Empul holy water temple",
		},
		Food: []string{
			"Nasi goreng (fried rice)",
			"Babi guling (suckling pig) at Ibu Oka",
			"Bebek betutu (slow-cooked duck)",
			"Fresh smoothie bowls in Canggu",
			"Warung (local small restaurant) meals for $2–4",
		},
		Tips: []string{
			"Rent a scooter for $5–8/day to get around easily",
			"Wear a sash when entering temples",
			"Bargain at Ubud Art Market",
			"Book villas directly for better rates",
			"Avoid plastic — bring a reusable water bottle",
		},
	},
	"new york": {
		Country:    "USA",
		BestMonths: "April–June and September–November",
		Currency:   "USD ($)",
		BudgetLow:  150,
		BudgetHigh: 400,
		Attractions: []string{
			"Central Park",
			"Metropolitan Museum of Art (The Met)",
			"Times Square",
			"Brooklyn Bridge & DUMBO",
			"Statue of Liberty & Ellis Island",
			"High Line elevated park",
			"One World Observatory",
		},
		Food: []string{
			"New York-style pizza slice",
			"Bagel with lox and cream cheese",
			"Pastrami sandwich at Katz's Delicatessen",
			"Dim sum in Chinatown",
			"Smash burger at various neighborhood joints",
		},
		Tips: []string{
			"Get an unlimited MetroCard for subway & buses",
			"Many top museums have free admission one evening per week",
			"Book Broadway shows in advance for better prices",
			"Walk the neighborhoods — SoHo, West Village, Williamsburg",
			"Tipping 18–20% at restaurants is standard",
		},
	},
}

func normalize(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}

func findDestination(name string) (destination, string, bool) {
	key := normalize(name)
	if d, ok := destinations[key]; ok {
		return d, key, true
	}
	// partial match
	for k, d := range destinations {
		if strings.Contains(k, key) || strings.Contains(key, k) {
			return d, k, true
		}
	}
	return destination{}, "", false
}

// extractDestination picks destination from multiple possible key names.
func extractDestination(input string) (dest string, category string) {
	var m map[string]interface{}
	if err := json.Unmarshal([]byte(input), &m); err != nil {
		return strings.TrimSpace(input), "all"
	}
	for _, key := range []string{"destination", "location", "city", "place", "query"} {
		if v, ok := m[key]; ok {
			if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
				dest = strings.TrimSpace(s)
				break
			}
		}
	}
	if dest == "" {
		dest = strings.TrimSpace(input)
	}
	if v, ok := m["category"]; ok {
		if s, ok := v.(string); ok && s != "" {
			category = s
		}
	}
	if category == "" {
		category = "all"
	}
	return
}

func (t *TravelTool) Run(ctx context.Context, input string) (string, error) {
	dest, category := extractDestination(input)

	d, key, found := findDestination(dest)
	if !found {
		// Return a generic fallback for unknown destinations
		result := map[string]any{
			"destination": dest,
			"note":        fmt.Sprintf("No curated data for '%s'. General travel advice: research visa requirements, book accommodation early, check travel advisories, and get travel insurance.", dest),
		}
		b, _ := json.Marshal(result)
		return string(b), nil
	}

	result := map[string]any{
		"destination": fmt.Sprintf("%s, %s", cases(key), d.Country),
		"best_time":   d.BestMonths,
		"currency":    d.Currency,
		"budget_per_day_usd": map[string]any{
			"budget": d.BudgetLow,
			"mid":    (d.BudgetLow + d.BudgetHigh) / 2,
			"luxury": d.BudgetHigh,
		},
	}

	if category == "all" || category == "attractions" {
		result["top_attractions"] = d.Attractions
	}
	if category == "all" || category == "food" {
		result["must_try_food"] = d.Food
	}
	if category == "all" || category == "tips" {
		result["travel_tips"] = d.Tips
	}

	b, err := json.Marshal(result)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func (t *TravelTool) Execute(ctx context.Context, args string) (string, error) {
	return t.Run(ctx, args)
}

// cases title-cases a slug like "new york" → "New York"
func cases(s string) string {
	words := strings.Fields(s)
	for i, w := range words {
		if len(w) > 0 {
			words[i] = strings.ToUpper(w[:1]) + w[1:]
		}
	}
	return strings.Join(words, " ")
}
