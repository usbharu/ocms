package platform

import "testing"

func TestValidID(t *testing.T) {
	if !ValidID("00000000-0000-4000-8000-000000000001") {
		t.Fatal("canonical UUID rejected")
	}
	for _, value := range []string{"", "test-job", "00000000-0000-4000-8000-00000000000", "00000000-0000-4000-8000-00000000000Z", "00000000-0000-4000-8000-00000000000?"} {
		if ValidID(value) {
			t.Fatalf("invalid ID accepted: %q", value)
		}
	}
}

func TestURLPathEscapesSegments(t *testing.T) {
	got := URLPath("http://catalog:8080/", "internal", "assets", "a/../b?c#d")
	want := "http://catalog:8080/internal/assets/a%2F..%2Fb%3Fc%23d"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}
