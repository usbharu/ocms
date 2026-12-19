package catalog

import (
	"net/http/httptest"
	"testing"
)

func TestParseListOptionsAndOrdering(t *testing.T) {
	for _, tc := range []struct {
		query string
		ok    bool
		limit int
	}{
		{"", true, 200},
		{"?limit=20&offset=40&kind=image&sort=updated_asc", true, 20},
		{"?limit=0", false, 0},
		{"?limit=201", false, 0},
		{"?limit=1&limit=2", false, 0},
		{"?kind=bad", false, 0},
		{"?sort=bad", false, 0},
	} {
		req := httptest.NewRequest("GET", "/api/v1/assets"+tc.query, nil)
		options, err := parseListOptions(req)
		if (err == nil) != tc.ok {
			t.Fatalf("query %q: err=%v ok=%v", tc.query, err, tc.ok)
		}
		if err == nil && options.limit != tc.limit {
			t.Fatalf("query %q: limit=%d want=%d", tc.query, options.limit, tc.limit)
		}
	}
	if assetOrder("created_asc") != " ORDER BY a.created_at ASC,a.id ASC" || assetOrder("unknown") != " ORDER BY a.created_at DESC,a.id DESC" {
		t.Fatal("asset order changed")
	}
}

func TestFavoriteFilterValidation(t *testing.T) {
	for _, tc := range []struct {
		query string
		want  bool
		ok    bool
	}{
		{"", false, true},
		{"?favorites=false", false, true},
		{"?favorites=true", true, true},
		{"?favorites=yes", false, false},
		{"?favorites=true&favorites=false", false, false},
	} {
		req := httptest.NewRequest("GET", "/api/v1/assets"+tc.query, nil)
		got, err := favoriteFilter(req)
		if (err == nil) != tc.ok || (err == nil && got != tc.want) {
			t.Fatalf("query %q: got=%v err=%v", tc.query, got, err)
		}
	}
}

func TestSeriesAndCharacterValidation(t *testing.T) {
	id := "00000000-0000-4000-8000-000000000001"
	if !validSeries(seriesInput{Name: "x", Kind: "collection", MemberIDs: []string{id, "00000000-0000-4000-8000-000000000002"}}) {
		t.Fatal("valid series rejected")
	}
	for _, in := range []seriesInput{
		{Name: "", Kind: "collection", MemberIDs: []string{id, id}},
		{Name: "x", Kind: "bad", MemberIDs: []string{id, id}},
		{Name: "x", Kind: "collection", MemberIDs: []string{id}},
	} {
		if validSeries(in) {
			t.Fatalf("invalid series accepted: %+v", in)
		}
	}
	if !validCharacters([]string{"hero"}) || validCharacters([]string{" "}) || validCharacters(make([]string, 513)) {
		t.Fatal("character validation mismatch")
	}
	if !validID(id) || validID("not-a-uuid") {
		t.Fatal("ID validation mismatch")
	}
}
