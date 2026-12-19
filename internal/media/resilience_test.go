package media

import (
	"context"
	"testing"
)

func TestRetryDelayGrowsAndCaps(t *testing.T) {
	if retryDelay(0) != 30 || retryDelay(1) != 30 {
		t.Fatal("unexpected initial retry delay")
	}
	if retryDelay(2) != 120 || retryDelay(3) != 270 || retryDelay(4) != 480 {
		t.Fatal("retry delay did not grow quadratically")
	}
	if retryDelay(100) != 3600 {
		t.Fatal("retry delay not capped")
	}
}

func TestSafeJobAndTickRecoverPanics(t *testing.T) {
	err := safeJob(func() error { panic("private media content") })
	if errorCode(err) != "PROCESSING_PANIC" {
		t.Fatalf("panic not converted: %v", err)
	}
	err = safeTick(context.Background(), func(context.Context) error { panic("private media content") })
	if errorCode(err) != "PROCESSING_PANIC" {
		t.Fatalf("worker panic not converted: %v", err)
	}
}
