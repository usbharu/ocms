package contracts

import (
	"net/url"
	"reflect"
	"testing"
)

func TestCharacterPresenceFilters(t *testing.T) {
	for _, tc := range []struct {
		query   string
		want    []bool
		invalid bool
	}{
		{"", nil, false},
		{"has_character=", []bool{}, false},
		{"has_character=true", []bool{true}, false},
		{"has_character=false", []bool{false}, false},
		{"has_character=false,true", []bool{true, false}, false},
		{"has_character=true,true,false", []bool{true, false}, false},
		{"has_character=yes", nil, true},
		{"has_character=true&has_character=false", nil, true},
		{"has_character=true,", nil, true},
	} {
		q, _ := url.ParseQuery(tc.query)
		got, err := ParseCharacterPresence(q)
		if (err != nil) != tc.invalid || (err == nil && !reflect.DeepEqual(got, tc.want)) {
			t.Fatalf("%s: %v %v", tc.query, got, err)
		}
	}
	if !MatchesCharacterPresence([]string{"hero"}, nil) ||
		!MatchesCharacterPresence([]string{}, nil) ||
		MatchesCharacterPresence([]string{"hero"}, []bool{}) ||
		!MatchesCharacterPresence([]string{"hero"}, []bool{true}) ||
		MatchesCharacterPresence([]string{}, []bool{true}) ||
		!MatchesCharacterPresence([]string{}, []bool{false}) ||
		MatchesCharacterPresence([]string{"hero"}, []bool{false}) ||
		!MatchesCharacterPresence([]string{}, []bool{true, false}) {
		t.Fatal("character presence semantics changed")
	}
}
