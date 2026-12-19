package bff

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
	"time"

	"golang.org/x/oauth2"
)

func TestFlowLimitRejectsNewLoginWhenFull(t *testing.T) {
	s := &Service{
		sessions:    map[string]session{},
		flows:       map[string]flow{},
		principals:  map[string]string{},
		maxSessions: 2,
		maxFlows:    1,
		origin:      "https://media.example.com",
		secure:      true,
		oauth: oauth2.Config{
			ClientID: "client",
			Endpoint: oauth2.Endpoint{AuthURL: "https://issuer.example/auth", TokenURL: "https://issuer.example/token"},
		},
		lastCleanup: time.Now(),
	}
	handler := s.Handler(fstest.MapFS{"index.html": {Data: []byte("ok")}})
	request := func() *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/auth/login", nil)
		handler.ServeHTTP(rec, req)
		return rec
	}
	if rec := request(); rec.Code != http.StatusFound {
		t.Fatalf("first login flow status=%d", rec.Code)
	}
	if rec := request(); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("flow cap not enforced: %d", rec.Code)
	}
	s.mu.Lock()
	for key, value := range s.flows {
		value.Expiry = time.Now().Add(-time.Second)
		s.flows[key] = value
	}
	s.mu.Unlock()
	s.cleanupAt(time.Now())
	s.mu.RLock()
	remaining := len(s.flows)
	s.mu.RUnlock()
	if remaining != 0 {
		t.Fatal("expired flows were not cleaned")
	}
	if rec := request(); rec.Code != http.StatusFound {
		t.Fatalf("login flow unavailable after cleanup: %d", rec.Code)
	}
}

func TestSessionLimitAndCleanup(t *testing.T) {
	s := &Service{
		sessions:      map[string]session{},
		flows:         map[string]flow{},
		principals:    map[string]string{},
		maxSessions:   1,
		maxFlows:      2,
		maxPrincipals: 2,
		lastCleanup:   time.Now(),
		lookupPrincipal: func(context.Context, string, string) (string, error) {
			return "principal", nil
		},
	}
	req := httptest.NewRequest("GET", "/auth/callback", nil)
	rec := httptest.NewRecorder()
	s.loginSession(rec, req, "issuer", "subject", "/")
	if rec.Code != http.StatusSeeOther {
		t.Fatalf("first session status=%d", rec.Code)
	}
	rec = httptest.NewRecorder()
	s.loginSession(rec, req, "issuer", "subject", "/")
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("session cap not enforced: %d", rec.Code)
	}
	s.mu.Lock()
	for key, value := range s.sessions {
		value.Expiry = time.Now().Add(-time.Second)
		s.sessions[key] = value
	}
	s.mu.Unlock()
	s.cleanupAt(time.Now())
	rec = httptest.NewRecorder()
	s.loginSession(rec, req, "issuer", "subject", "/")
	if rec.Code != http.StatusSeeOther {
		t.Fatalf("session unavailable after cleanup: %d", rec.Code)
	}
	for _, issuer := range []string{"a", "b", "c"} {
		if _, err := s.principalFor(context.Background(), issuer, "subject"); err != nil {
			t.Fatal(err)
		}
	}
	s.mu.RLock()
	principals := len(s.principals)
	s.mu.RUnlock()
	if principals != 2 {
		t.Fatalf("principal cache unbounded: %d", principals)
	}
}
