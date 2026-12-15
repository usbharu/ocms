package bff

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"sort"
	"strings"

	"github.com/coreos/go-oidc/v3/oidc"
	"ocms/internal/platform"
)

const uploadScope = "uploads:write"

type bearerToken struct {
	Issuer, Subject string
	Scopes          []string
}

func (t bearerToken) hasScope(required string) bool {
	for _, scope := range t.Scopes {
		if scope == required {
			return true
		}
	}
	return false
}

type bearerVerifier interface {
	Verify(ctx context.Context, raw string) (bearerToken, error)
}

type oidcBearerVerifier struct {
	verifier *oidc.IDTokenVerifier
}

func (v *oidcBearerVerifier) Verify(ctx context.Context, raw string) (bearerToken, error) {
	token, err := v.verifier.Verify(ctx, raw)
	if err != nil {
		return bearerToken{}, err
	}
	if token.Subject == "" {
		return bearerToken{}, errors.New("bearer token missing subject")
	}
	var claims struct {
		Scope json.RawMessage `json:"scope"`
		SCP   json.RawMessage `json:"scp"`
	}
	if err := token.Claims(&claims); err != nil {
		return bearerToken{}, err
	}
	return bearerToken{Issuer: token.Issuer, Subject: token.Subject, Scopes: mergeScopes(claims.Scope, claims.SCP)}, nil
}

func parseScopeClaim(raw json.RawMessage) []string {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	var list []string
	if err := json.Unmarshal(raw, &list); err == nil {
		out := []string{}
		for _, value := range list {
			out = append(out, strings.Fields(value)...)
		}
		return out
	}
	var value string
	if err := json.Unmarshal(raw, &value); err == nil {
		return strings.Fields(value)
	}
	return nil
}

func mergeScopes(claims ...json.RawMessage) []string {
	seen := map[string]struct{}{}
	out := []string{}
	for _, raw := range claims {
		for _, scope := range parseScopeClaim(raw) {
			if _, ok := seen[scope]; ok {
				continue
			}
			seen[scope] = struct{}{}
			out = append(out, scope)
		}
	}
	sort.Strings(out)
	return out
}

func bearerCredentials(header string) (string, bool) {
	fields := strings.Fields(header)
	if len(fields) != 2 || !strings.EqualFold(fields[0], "Bearer") {
		return "", false
	}
	return fields[1], true
}

// requiredBearerScope returns the scope a bearer token needs for this route.
// ok=false means the route is not reachable with an external access token.
func requiredBearerScope(method, path string) (string, bool) {
	if path == "/api/v1/me" && method == http.MethodGet {
		return "", true
	}
	if path == "/api/v1/groups" && method == http.MethodGet {
		return uploadScope, true
	}
	if path == "/api/v1/uploads" || strings.HasPrefix(path, "/api/v1/uploads/") {
		return uploadScope, true
	}
	return "", false
}

func parseCORSOrigins(value string) (map[string]struct{}, error) {
	origins := map[string]struct{}{}
	for _, raw := range strings.Split(value, ",") {
		origin := strings.TrimSpace(raw)
		if origin == "" {
			continue
		}
		u, err := url.Parse(origin)
		if err != nil || u.Scheme == "" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") {
			return nil, errors.New("invalid CORS_ALLOWED_ORIGINS")
		}
		switch strings.ToLower(u.Scheme) {
		case "https", "http", "chrome-extension", "moz-extension":
		default:
			return nil, errors.New("invalid CORS_ALLOWED_ORIGINS")
		}
		origins[strings.ToLower(u.Scheme+"://"+u.Host)] = struct{}{}
	}
	return origins, nil
}

func (s *Service) handleCORS(w http.ResponseWriter, r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" || !strings.HasPrefix(r.URL.Path, "/api/") {
		return false
	}
	if _, ok := s.corsOrigins[strings.ToLower(origin)]; !ok {
		return false
	}
	if r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "" {
		switch strings.ToUpper(strings.TrimSpace(r.Header.Get("Access-Control-Request-Method"))) {
		case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		default:
			platform.Error(w, 403, "FORBIDDEN")
			return true
		}
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Add("Vary", "Origin")
		w.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, PATCH, DELETE")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key, Range, If-None-Match")
		w.Header().Set("Access-Control-Max-Age", "600")
		w.WriteHeader(http.StatusNoContent)
		return true
	}
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Add("Vary", "Origin")
	w.Header().Set("Access-Control-Expose-Headers", "ETag, Content-Range, Content-Length, Retry-After")
	return false
}
