package transfer

import (
	"net/http/httptest"
	"testing"
)

func TestMediaResponsesAreSandboxedAndSniffSafe(t *testing.T) {
	recorder := httptest.NewRecorder()
	setMediaHeaders(recorder, "image/png")
	if recorder.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing nosniff header")
	}
	if recorder.Header().Get("Content-Security-Policy") != "sandbox" {
		t.Fatal("missing sandbox CSP")
	}
	if recorder.Header().Get("Content-Type") != "image/png" {
		t.Fatal("missing content type")
	}
}
