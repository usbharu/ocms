package search

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ocms/internal/catalog"
	"ocms/internal/contracts"
)

func TestCharacterPresenceFilterAfterAuthorizationBeforeLimit(t *testing.T) {
	t.Setenv("INTERNAL_TOKEN", strings.Repeat("t", 32))
	blob := "blob"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/internal/authorize-blobs" || r.Header.Get("X-Principal") != "reader" {
			t.Error("missing final authorization")
		}
		var input struct {
			Favorites bool `json:"favorites"`
		}
		if json.NewDecoder(r.Body).Decode(&input) != nil || !input.Favorites {
			t.Error("combined character search lost favorites scope")
		}
		json.NewEncoder(w).Encode(map[string]any{"assets": []catalog.Asset{
			{ID: "a-with", Characters: []string{"hero"}, BlobID: &blob},
			{ID: "z-without", Characters: []string{}, BlobID: &blob},
		}})
	}))
	defer server.Close()
	s := &Service{Catalog: server.URL}
	for _, mode := range []string{"keyword", "semantic", "hybrid", "perceptual"} {
		for _, selected := range [][]bool{nil, {}, {true}, {false}} {
			t.Run(mode+string(rune('0'+len(selected))), func(t *testing.T) {
				req := httptest.NewRequest("POST", "/api/v1/search", nil)
				req.Header.Set("X-Principal", "reader")
				w := httptest.NewRecorder()
				s.respond(w, req, query{Mode: mode, Limit: 1, HasCharacter: selected, Favorites: true}, map[string]candidate{blob: {blob: blob, content: "synthetic snippet", rank: 1}}, nil)
				var out struct{ Assets []result }
				if json.Unmarshal(w.Body.Bytes(), &out) != nil || w.Code != 200 {
					t.Fatal("invalid response")
				}
				expectedID := "a-with"
				want := 1
				if selected != nil {
					switch {
					case len(selected) == 0:
						want = 0
					case selected[0]:
						expectedID = "a-with"
					default:
						expectedID = "z-without"
					}
				}
				if len(out.Assets) != want || want == 1 && out.Assets[0].ID != expectedID {
					t.Fatalf("wrong filtered result for %v: %s", selected, w.Body.String())
				}
			})
		}
	}
}

func TestPersonalCandidateCharacterPresence(t *testing.T) {
	cache := personalCache{RecommendationPool: contracts.RecommendationPool{Candidates: []contracts.RecommendationScore{
		{ID: "with", Score: 1},
		{ID: "without", Score: 1},
	}}, Assets: []contracts.RecommendationInput{
		{ID: "with", MIME: "image/png", Characters: []string{"hero"}},
		{ID: "without", MIME: "image/png", Characters: []string{}},
	}}
	for _, tc := range []struct {
		name     string
		selected []bool
		want     []string
	}{
		{"any", nil, []string{"with", "without"}},
		{"with", []bool{true}, []string{"with"}},
		{"without", []bool{false}, []string{"without"}},
		{"none", []bool{}, []string{}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			pool, _ := personalCandidates(cache, personalConditions{Kind: "all", HasCharacter: tc.selected})
			got := make([]string, 0, len(pool))
			for _, candidate := range pool {
				got = append(got, candidate.ID)
			}
			if len(got) != len(tc.want) {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
			for i := range got {
				if got[i] != tc.want[i] {
					t.Fatalf("got %v, want %v", got, tc.want)
				}
			}
		})
	}
}
