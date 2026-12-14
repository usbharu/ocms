package bff

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"
)

type stubBearerVerifier struct {
	tokens map[string]bearerToken
}

func (s stubBearerVerifier) Verify(_ context.Context, raw string) (bearerToken, error) {
	token, ok := s.tokens[raw]
	if !ok {
		return bearerToken{}, errors.New("invalid token")
	}
	return token, nil
}

func newBearerTestService(t *testing.T) *Service {
	t.Helper()
	t.Setenv("AUTH_MODE", "development")
	t.Setenv("PUBLIC_URL", "http://localhost:8080")
	t.Setenv("INTERNAL_TOKEN", "test-internal-token")
	s, err := New(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	s.bearer = stubBearerVerifier{tokens: map[string]bearerToken{
		"alice-upload": {Issuer: "https://id.example", Subject: "alice", Scopes: []string{"openid", "uploads:write"}},
		"alice-openid": {Issuer: "https://id.example", Subject: "alice", Scopes: []string{"openid"}},
	}}
	s.lookupPrincipal = func(_ context.Context, _, subject string) (string, error) {
		return subject + "-principal", nil
	}
	return s
}

func TestBearerUploadScopeAndIdentityBoundary(t *testing.T) {
	s := newBearerTestService(t)
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("X-Principal") != "alice-principal" || r.Header.Get("X-Service-Token") != "test-internal-token" {
			t.Error("proxy did not replace external identity or service credentials")
		}
		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Error("proxy forwarded external credentials to upstream")
		}
		if r.Method == "POST" && r.URL.Path == "/api/v1/uploads" {
			var in struct {
				GroupID string `json:"group_id"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil || in.GroupID != "11111111-1111-4111-8111-111111111111" {
				t.Errorf("upload group destination was not forwarded: %+v (%v)", in, err)
			}
		}
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/api/v1/groups" {
			_, _ = w.Write([]byte(`{"groups":[{"group_id":"g1","name":"Work","builtin":false}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer upstream.Close()
	t.Setenv("CATALOG_URL", upstream.URL)
	s.sessions["session"] = session{Principal: "session-principal", CSRF: "csrf", Expiry: time.Now().Add(time.Hour)}

	request := func(method, path, authorization string, cookie bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(`{"group_id":"11111111-1111-4111-8111-111111111111","filename":"a.png","mime_type":"image/png","size_bytes":1}`))
		if authorization != "" {
			r.Header.Set("Authorization", authorization)
		}
		if cookie {
			r.AddCookie(&http.Cookie{Name: "ocms_session", Value: "session"})
		}
		r.Header.Set("X-Principal", "forged")
		r.Header.Set("X-Service-Token", "forged")
		r.Header.Set("Cookie", "ocms_session=session")
		w := httptest.NewRecorder()
		s.Handler(fstest.MapFS{}).ServeHTTP(w, r)
		return w
	}

	if w := request("POST", "/api/v1/uploads", "Bearer alice-upload", true); w.Code != 200 {
		t.Fatalf("upload with bearer got %d: %s", w.Code, w.Body.String())
	}
	if w := request("GET", "/api/v1/uploads/id", "Bearer alice-upload", false); w.Code != 200 {
		t.Fatalf("upload status with bearer got %d", w.Code)
	}
	if w := request("GET", "/api/v1/groups", "Bearer alice-upload", false); w.Code != 200 || !strings.Contains(w.Body.String(), `"group_id":"g1"`) {
		t.Fatalf("group list with upload bearer got %d: %s", w.Code, w.Body.String())
	}
	before := calls.Load()
	if w := request("GET", "/api/v1/groups", "Bearer alice-openid", false); w.Code != 403 || !strings.Contains(w.Header().Get("WWW-Authenticate"), "insufficient_scope") {
		t.Fatalf("group list without scope got %d %v", w.Code, w.Header())
	}
	if w := request("POST", "/api/v1/groups", "Bearer alice-upload", false); w.Code != 403 {
		t.Fatalf("group creation with upload bearer got %d", w.Code)
	}
	if w := request("POST", "/api/v1/uploads", "Bearer alice-openid", false); w.Code != 403 || !strings.Contains(w.Header().Get("WWW-Authenticate"), "insufficient_scope") {
		t.Fatalf("missing upload scope got %d %v", w.Code, w.Header())
	}
	if w := request("GET", "/api/v1/assets", "Bearer alice-upload", false); w.Code != 403 {
		t.Fatalf("route outside upload scope got %d", w.Code)
	}
	if w := request("GET", "/api/v1/me", "Bearer alice-upload", false); w.Code != 200 {
		var me map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &me); err != nil {
			t.Fatal(err)
		}
		if me["principal_id"] != "alice-principal" || me["csrf_token"] != nil || me["scopes"] == nil {
			t.Fatalf("unexpected bearer identity response: %s", w.Body.String())
		}
	}
	for _, header := range []string{"Bearer invalid", "Basic dXNlcjpwYXNz"} {
		if w := request("GET", "/api/v1/me", header, true); w.Code != 401 || w.Header().Get("WWW-Authenticate") == "" {
			t.Fatalf("invalid %q with session cookie got %d %v", header, w.Code, w.Header())
		}
	}
	if calls.Load() != before {
		t.Fatal("rejected or anonymous requests reached upstream")
	}
}

func TestBearerCORSPreflightAndResponse(t *testing.T) {
	t.Setenv("AUTH_MODE", "development")
	t.Setenv("PUBLIC_URL", "http://localhost:8080")
	t.Setenv("CORS_ALLOWED_ORIGINS", "chrome-extension://abcdefghijklmnop, https://extension.example")
	s, err := New(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	s.bearer = stubBearerVerifier{tokens: map[string]bearerToken{
		"alice-upload": {Issuer: "https://id.example", Subject: "alice", Scopes: []string{"uploads:write"}},
	}}
	s.lookupPrincipal = func(context.Context, string, string) (string, error) { return "alice-principal", nil }
	handler := s.Handler(fstest.MapFS{})

	preflight := httptest.NewRequest("OPTIONS", "/api/v1/uploads", nil)
	preflight.Header.Set("Origin", "chrome-extension://abcdefghijklmnop")
	preflight.Header.Set("Access-Control-Request-Method", "POST")
	preflight.Header.Set("Access-Control-Request-Headers", "authorization,content-type")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, preflight)
	if w.Code != 204 || w.Header().Get("Access-Control-Allow-Origin") != "chrome-extension://abcdefghijklmnop" || !strings.Contains(w.Header().Get("Access-Control-Allow-Headers"), "Authorization") || w.Header().Get("Access-Control-Allow-Credentials") != "" {
		t.Fatalf("unexpected preflight response: %d %v", w.Code, w.Header())
	}

	disallowed := httptest.NewRequest("OPTIONS", "/api/v1/uploads", nil)
	disallowed.Header.Set("Origin", "chrome-extension://other")
	disallowed.Header.Set("Access-Control-Request-Method", "POST")
	w = httptest.NewRecorder()
	handler.ServeHTTP(w, disallowed)
	if w.Code != 401 || w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("disallowed origin preflight got %d %v", w.Code, w.Header())
	}

	me := httptest.NewRequest("GET", "/api/v1/me", nil)
	me.Header.Set("Origin", "https://extension.example")
	me.Header.Set("Authorization", "Bearer alice-upload")
	w = httptest.NewRecorder()
	handler.ServeHTTP(w, me)
	if w.Code != 200 || w.Header().Get("Access-Control-Allow-Origin") != "https://extension.example" || w.Header().Get("Access-Control-Allow-Credentials") != "" {
		t.Fatalf("unexpected CORS response: %d %v", w.Code, w.Header())
	}

	for _, origins := range []string{"*", "https://extension.example/path", "file:///tmp/x"} {
		t.Setenv("CORS_ALLOWED_ORIGINS", origins)
		if _, err := New(context.Background()); err == nil {
			t.Fatalf("invalid CORS origin %q accepted", origins)
		}
	}
}

func TestScopeClaimsFromProviders(t *testing.T) {
	scopes := mergeScopes(
		json.RawMessage(`"openid uploads:write uploads:write"`),
		json.RawMessage(`["offline_access","uploads:write"]`),
	)
	got := strings.Join(scopes, " ")
	if got != "offline_access openid uploads:write" {
		t.Fatalf("unexpected merged scopes: %q", got)
	}
	if scopes := mergeScopes(json.RawMessage(`null`), json.RawMessage(`123`)); len(scopes) != 0 {
		t.Fatalf("invalid scope claims accepted: %v", scopes)
	}
	if token, ok := bearerCredentials("bEaReR token"); !ok || token != "token" {
		t.Fatal("case-insensitive bearer scheme rejected")
	}
	for _, header := range []string{"Bearer", "Bearer a b", "Basic token", ""} {
		if _, ok := bearerCredentials(header); ok {
			t.Fatalf("malformed authorization %q accepted", header)
		}
	}
	if scope, ok := requiredBearerScope("POST", "/api/v1/uploads"); !ok || scope != uploadScope {
		t.Fatal("upload creation must require upload scope")
	}
	if scope, ok := requiredBearerScope("GET", "/api/v1/groups"); !ok || scope != uploadScope {
		t.Fatal("group listing for upload destination must require upload scope")
	}
	if _, ok := requiredBearerScope("POST", "/api/v1/groups"); ok {
		t.Fatal("group mutations must not be reachable with upload tokens")
	}
	if _, ok := requiredBearerScope("GET", "/api/v1/assets"); ok {
		t.Fatal("asset routes must not be reachable with upload tokens")
	}
}
