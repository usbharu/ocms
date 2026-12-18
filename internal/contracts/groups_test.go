package contracts

import (
	"encoding/json"
	"testing"
)

func TestGroupIDsDecodeAndNormalize(t *testing.T) {
	for _, tc := range []struct {
		raw  string
		want GroupIDs
		ok   bool
	}{
		{`"default"`, GroupIDs{"default"}, true},
		{`["g1","g2"]`, GroupIDs{"g1", "g2"}, true},
		{`null`, nil, true},
		{`["g1","g1","g2"]`, GroupIDs{"g1", "g2"}, true},
		{`""`, nil, false},
		{`[""]`, nil, false},
		{`["all","g1"]`, nil, false},
		{`"all"`, GroupIDs{"all"}, true},
	} {
		var decoded GroupIDs
		if err := json.Unmarshal([]byte(tc.raw), &decoded); err != nil {
			t.Fatalf("decode %s: %v", tc.raw, err)
		}
		got, err := NormalizeGroupIDs(decoded)
		if tc.ok && (err != nil || string(mustJSON(t, got)) != string(mustJSON(t, tc.want))) {
			t.Fatalf("normalize %s: got %v err %v want %v", tc.raw, got, err, tc.want)
		}
		if !tc.ok && err == nil {
			t.Fatalf("normalize %s accepted invalid groups", tc.raw)
		}
	}
	if got := (GroupIDs{"all"}).Value(); got != "all" {
		t.Fatalf("single group value = %v", got)
	}
}

func mustJSON(t *testing.T, v any) []byte {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}
