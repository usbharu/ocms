package contracts

import (
	"encoding/json"
	"errors"
)

var ErrInvalidGroup = errors.New("invalid group")

// GroupIDs accepts either a single group_id string or an array of group IDs.
// It is shared by the public search APIs and the internal Catalog calls.
type GroupIDs []string

func (g *GroupIDs) UnmarshalJSON(data []byte) error {
	if string(data) == "null" {
		*g = nil
		return nil
	}
	var one string
	if err := json.Unmarshal(data, &one); err == nil {
		*g = []string{one}
		return nil
	}
	var many []string
	if err := json.Unmarshal(data, &many); err != nil {
		return err
	}
	*g = many
	return nil
}

func (g GroupIDs) MarshalJSON() ([]byte, error) {
	if len(g) == 1 {
		return json.Marshal(g[0])
	}
	return json.Marshal([]string(g))
}

func (g GroupIDs) Value() any {
	if len(g) == 1 {
		return g[0]
	}
	return []string(g)
}

// NormalizeGroupIDs removes duplicates and rejects empty IDs and combinations
// that mix the exclusive all group with another group.
func NormalizeGroupIDs(in []string) (GroupIDs, error) {
	if len(in) == 0 {
		return nil, nil
	}
	seen := map[string]bool{}
	out := make(GroupIDs, 0, len(in))
	for _, id := range in {
		if id == "" {
			return nil, ErrInvalidGroup
		}
		if seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	if seen["all"] && len(out) > 1 {
		return nil, ErrInvalidGroup
	}
	return out, nil
}
