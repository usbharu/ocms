package contracts

import (
	"errors"
	"net/url"
	"strings"
)

// NormalizeCharacterPresence deduplicates and orders a character-presence
// selection. A nil selection means no filter; a non-nil empty selection matches
// no Assets.
func NormalizeCharacterPresence(selected []bool) []bool {
	if selected == nil {
		return nil
	}
	withCharacters, withoutCharacters := false, false
	for _, value := range selected {
		if value {
			withCharacters = true
		} else {
			withoutCharacters = true
		}
	}
	out := make([]bool, 0, 2)
	if withCharacters {
		out = append(out, true)
	}
	if withoutCharacters {
		out = append(out, false)
	}
	return out
}

// MatchesCharacterPresence reports whether an Asset with the given characters
// satisfies the selected presence states.
func MatchesCharacterPresence(characters []string, selected []bool) bool {
	if selected == nil {
		return true
	}
	hasCharacters := len(characters) > 0
	for _, value := range selected {
		if hasCharacters == value {
			return true
		}
	}
	return false
}

// ParseCharacterPresence parses has_character=true|false (comma-separated).
// Omitted means no filter; an explicitly empty value matches no Assets.
func ParseCharacterPresence(query url.Values) ([]bool, error) {
	values, ok := query["has_character"]
	if !ok {
		return nil, nil
	}
	if len(values) != 1 {
		return nil, errors.New("duplicate character presence filter")
	}
	selected := []bool{}
	if values[0] == "" {
		return selected, nil
	}
	for _, raw := range strings.Split(values[0], ",") {
		switch raw {
		case "true":
			selected = append(selected, true)
		case "false":
			selected = append(selected, false)
		default:
			return nil, errors.New("invalid character presence filter")
		}
	}
	return NormalizeCharacterPresence(selected), nil
}
