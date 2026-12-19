package media

import (
	"encoding/json"
	"testing"

	"ocms/internal/contracts"
)

func TestSplitIndexKeepsMetaOnFirstBatchAndStaysUnderLimit(t *testing.T) {
	passages := make([]contracts.Passage, 0, 40)
	for i := range 40 {
		passages = append(passages, contracts.Passage{Kind: "pdf_text", Ordinal: i, Content: string(make([]byte, 300<<10))})
	}
	hash := "0010101011010101000011101010110000011111100000110011000011011011"
	index := contracts.Index{
		BlobID:      "00000000-0000-4000-8000-000000000001",
		Passages:    passages,
		Hashes:      []contracts.Hash{{Kind: "image", Ordinal: 0, Hash: hash}},
		Fingerprint: []int32{1, 2, 3},
		Duration:    1234,
	}
	batches := splitIndex(index)
	if len(batches) < 2 {
		t.Fatal("large index was not split")
	}
	if len(batches[0].Fingerprint) != 3 || batches[0].Duration != 1234 {
		t.Fatal("metadata missing from first batch")
	}
	for i, batch := range batches {
		if batch.BlobID != index.BlobID {
			t.Fatal("blob ID lost")
		}
		if i > 0 && (batch.Fingerprint != nil || batch.Duration != 0) {
			t.Fatal("metadata duplicated on append batch")
		}
		raw, err := json.Marshal(batch)
		if err != nil {
			t.Fatal(err)
		}
		if len(raw) >= 16<<20 {
			t.Fatal("batch exceeds Search body limit")
		}
	}
	total := 0
	for _, batch := range batches {
		total += len(batch.Passages)
	}
	if total != len(passages) {
		t.Fatalf("passages lost: %d != %d", total, len(passages))
	}
	empty := splitIndex(contracts.Index{BlobID: index.BlobID})
	if len(empty) != 1 || len(empty[0].Passages) != 0 || len(empty[0].Hashes) != 0 {
		t.Fatal("empty index must still replace stored rows")
	}
}

func TestSplitEmbeddingsBoundsBatches(t *testing.T) {
	embeddings := make([]contracts.Embedding, 0, 1000)
	vector := make([]float64, 768)
	for i := range vector {
		vector[i] = 0.125
	}
	for i := range 1000 {
		embeddings = append(embeddings, contracts.Embedding{Source: "pdf_page", Ordinal: i, Model: "m", Revision: "r", Vector: vector})
	}
	batches := splitEmbeddings(contracts.Index{BlobID: "00000000-0000-4000-8000-000000000001", Embeddings: embeddings})
	if len(batches) < 2 {
		t.Fatal("large embedding set was not split")
	}
	total := 0
	for _, batch := range batches {
		raw, err := json.Marshal(batch)
		if err != nil {
			t.Fatal(err)
		}
		if len(raw) >= 16<<20 {
			t.Fatal("embedding batch exceeds Search body limit")
		}
		total += len(batch.Embeddings)
	}
	if total != len(embeddings) {
		t.Fatalf("embeddings lost: %d != %d", total, len(embeddings))
	}
}
