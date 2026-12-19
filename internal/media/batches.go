package media

import (
	"context"
	"encoding/json"

	"ocms/internal/contracts"
	"ocms/internal/platform"
)

const indexBatchBytes = 4 << 20

func splitItems[T any](blobID string, items []T, add func(*contracts.Index, T)) []contracts.Index {
	if len(items) == 0 {
		return []contracts.Index{{BlobID: blobID}}
	}
	out := []contracts.Index{}
	current := contracts.Index{BlobID: blobID}
	size := 0
	for _, item := range items {
		raw, _ := json.Marshal(item)
		itemSize := len(raw) + 1
		if size > 0 && size+itemSize > indexBatchBytes {
			out = append(out, current)
			current = contracts.Index{BlobID: blobID}
			size = 0
		}
		add(&current, item)
		size += itemSize
	}
	return append(out, current)
}

func splitIndex(index contracts.Index) []contracts.Index {
	batches := []contracts.Index{}
	if len(index.Passages) > 0 {
		batches = append(batches, splitItems(index.BlobID, index.Passages, func(batch *contracts.Index, p contracts.Passage) {
			batch.Passages = append(batch.Passages, p)
		})...)
	}
	if len(index.Hashes) > 0 {
		batches = append(batches, splitItems(index.BlobID, index.Hashes, func(batch *contracts.Index, h contracts.Hash) {
			batch.Hashes = append(batch.Hashes, h)
		})...)
	}
	if len(batches) == 0 {
		batches = []contracts.Index{{BlobID: index.BlobID}}
	}
	batches[0].Fingerprint = index.Fingerprint
	batches[0].Duration = index.Duration
	return batches
}

func splitEmbeddings(index contracts.Index) []contracts.Index {
	return splitItems(index.BlobID, index.Embeddings, func(batch *contracts.Index, e contracts.Embedding) {
		batch.Embeddings = append(batch.Embeddings, e)
	})
}

func (s *Service) storeIndex(ctx context.Context, index contracts.Index) error {
	batches := splitIndex(index)
	for i, batch := range batches {
		endpoint := platform.URLPath(s.Search, "internal", "index")
		if i > 0 {
			endpoint += "?append=1"
		}
		if err := platform.Call(ctx, "POST", endpoint, "", batch, nil); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) storeEmbeddings(ctx context.Context, index contracts.Index) error {
	batches := splitEmbeddings(index)
	for i, batch := range batches {
		endpoint := platform.URLPath(s.Search, "internal", "embeddings")
		if i > 0 {
			endpoint += "?append=1"
		}
		if err := platform.Call(ctx, "POST", endpoint, "", batch, nil); err != nil {
			return err
		}
	}
	return nil
}
