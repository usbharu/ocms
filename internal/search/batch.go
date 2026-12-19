package search

import (
	"context"

	"ocms/internal/catalog"
	"ocms/internal/platform"
)

func uniqueIDs(ids []string) []string {
	seen := make(map[string]bool, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

func (s *Service) fetchAssets(ctx context.Context, principal string, ids []string) (map[string]catalog.Asset, error) {
	unique := uniqueIDs(ids)
	out := make(map[string]catalog.Asset, len(unique))
	for _, id := range unique {
		if !platform.ValidID(id) {
			return nil, &platform.HTTPError{Status: 404}
		}
	}
	for start := 0; start < len(unique); start += 500 {
		end := min(start+500, len(unique))
		var response struct {
			Assets []catalog.Asset `json:"assets"`
		}
		if err := platform.Call(ctx, "POST", platform.URLPath(s.Catalog, "internal", "assets", "batch"), principal, map[string]any{"asset_ids": unique[start:end]}, &response); err != nil {
			return nil, err
		}
		for _, a := range response.Assets {
			out[a.ID] = a
		}
	}
	return out, nil
}
