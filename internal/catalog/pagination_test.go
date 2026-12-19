package catalog

import (
	"net/http/httptest"
	"reflect"
	"testing"
)

func TestListOptions(t *testing.T) {
	for _, tc := range []struct {
		query   string
		want    listOptions
		invalid bool
	}{
		{"", listOptions{limit: 200}, false},
		{"?limit=24&offset=216&kind=image", listOptions{limit: 24, offset: 216, kind: "image"}, false},
		{"?sort=updated_desc", listOptions{limit: 200, sort: "updated_desc"}, false},
		{"?sort=created_asc", listOptions{limit: 200, sort: "created_asc"}, false},
		{"?sort=created_desc&sort=updated_desc", listOptions{limit: 200, sort: "created_desc"}, true},
		{"?sort=unknown", listOptions{limit: 200, sort: "unknown"}, true},
		{"?kind=document", listOptions{limit: 200, kind: "document"}, false},
		{"?kind=series", listOptions{limit: 200, kind: "series"}, false},
		{"?kind=series&series_kind=composite", listOptions{limit: 200, kind: "series", seriesKind: "composite"}, false},
		{"?has_character=true", listOptions{limit: 200, hasCharacter: []bool{true}}, false},
		{"?has_character=false", listOptions{limit: 200, hasCharacter: []bool{false}}, false},
		{"?has_character=", listOptions{limit: 200, hasCharacter: []bool{}}, false},
		{"?has_character=true,false", listOptions{limit: 200, hasCharacter: []bool{true, false}}, false},
		{"?has_character=invalid", listOptions{limit: 200}, true},
		{"?has_character=true&has_character=false", listOptions{limit: 200}, true},
		{"?series_kind=collection", listOptions{limit: 200, seriesKind: "collection"}, false},
		{query: "?series_kind=unknown", invalid: true},
		{query: "?series_kind=collection&series_kind=composite", invalid: true},
		{query: "?limit=0", invalid: true},
		{query: "?limit=201", invalid: true},
		{query: "?offset=-1", invalid: true},
		{query: "?offset=999999999999999999999999", invalid: true},
		{query: "?limit=abc", invalid: true},
		{query: "?offset=", invalid: true},
		{query: "?limit=24&limit=48", invalid: true},
		{query: "?kind=unknown", invalid: true},
	} {
		t.Run(tc.query, func(t *testing.T) {
			got, err := parseListOptions(httptest.NewRequest("GET", "/api/v1/assets"+tc.query, nil))
			if (err != nil) != tc.invalid {
				t.Fatalf("invalid = %v, want %v", err != nil, tc.invalid)
			}
			if err == nil && !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("got %+v, want %+v", got, tc.want)
			}
		})
	}
}
