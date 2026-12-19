package transfer

import (
	"testing"
	"time"
)

func TestChunkIDsAndGCGraceConfiguration(t *testing.T) {
	chunks := chunkIDs([]string{"1", "2", "3", "4", "5"}, 2)
	if len(chunks) != 3 || len(chunks[0]) != 2 || len(chunks[2]) != 1 || chunks[2][0] != "5" {
		t.Fatalf("unexpected chunks: %v", chunks)
	}
	t.Setenv("GC_GRACE_SECONDS", "")
	if gcGrace() != 24*time.Hour {
		t.Fatal("default grace not 24h")
	}
	t.Setenv("GC_GRACE_SECONDS", "90")
	if gcGrace() != 90*time.Second {
		t.Fatal("configured grace ignored")
	}
	t.Setenv("GC_GRACE_SECONDS", "invalid")
	if gcGrace() != 24*time.Hour {
		t.Fatal("invalid grace not rejected")
	}
}
