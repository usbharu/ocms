package bff

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io/fs"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
	"ocms/internal/cryptostore"
	"ocms/internal/platform"
)

type session struct {
	Principal, CSRF string
	Expiry          time.Time
}
type flow struct {
	Nonce, Verifier string
	ReturnTo        string
	Expiry          time.Time
}

const (
	defaultMaxSessions   = 10000
	defaultMaxFlows      = 2048
	defaultMaxPrincipals = 10000
	cleanupInterval      = time.Minute
)

type Service struct {
	mu              sync.RWMutex
	sessions        map[string]session
	flows           map[string]flow
	principals      map[string]string
	maxSessions     int
	maxFlows        int
	maxPrincipals   int
	lastCleanup     time.Time
	proxyMu         sync.Mutex
	proxies         map[string]*httputil.ReverseProxy
	lookupPrincipal func(context.Context, string, string) (string, error)
	oauth           oauth2.Config
	verifier        *oidc.IDTokenVerifier
	bearer          bearerVerifier
	corsOrigins     map[string]struct{}
	origin          string
	secure, dev     bool
}

func (s *Service) limits() (int, int, int) {
	sessions, flows, principals := s.maxSessions, s.maxFlows, s.maxPrincipals
	if sessions < 1 {
		sessions = defaultMaxSessions
	}
	if flows < 1 {
		flows = defaultMaxFlows
	}
	if principals < 1 {
		principals = defaultMaxPrincipals
	}
	return sessions, flows, principals
}

func (s *Service) startCleanup(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(cleanupInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				s.cleanupAt(now)
			}
		}
	}()
}

func token() string { return base64.RawURLEncoding.EncodeToString(cryptostore.Random(32)) }
func New(ctx context.Context) (*Service, error) {
	origin := platform.Env("PUBLIC_URL", "http://localhost:8080")
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" || u.Path != "" || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, errors.New("invalid public URL")
	}
	corsOrigins, err := parseCORSOrigins(os.Getenv("CORS_ALLOWED_ORIGINS"))
	if err != nil {
		return nil, err
	}
	s := &Service{sessions: map[string]session{}, flows: map[string]flow{}, principals: map[string]string{}, maxSessions: defaultMaxSessions, maxFlows: defaultMaxFlows, maxPrincipals: defaultMaxPrincipals, corsOrigins: corsOrigins, origin: origin, secure: u.Scheme == "https", dev: platform.Env("AUTH_MODE", "oidc") == "development"}
	s.lookupPrincipal = s.catalogPrincipal
	if s.dev {
		if u.Hostname() != "localhost" && u.Hostname() != "127.0.0.1" {
			return nil, errors.New("development auth requires localhost public URL")
		}
		s.startCleanup(ctx)
		return s, nil
	}
	if os.Getenv("AUTH_MODE") != "" && os.Getenv("AUTH_MODE") != "oidc" {
		return nil, errors.New("invalid authentication mode")
	}
	ctx = oidc.ClientContext(ctx, platform.Client)
	provider, err := oidc.NewProvider(ctx, os.Getenv("OIDC_ISSUER"))
	if err != nil {
		return nil, errors.New("OIDC discovery failed")
	}
	s.oauth = oauth2.Config{ClientID: os.Getenv("OIDC_CLIENT_ID"), ClientSecret: os.Getenv("OIDC_CLIENT_SECRET"), RedirectURL: origin + "/auth/callback", Endpoint: provider.Endpoint(), Scopes: []string{oidc.ScopeOpenID}}
	if s.oauth.ClientID == "" || s.oauth.ClientSecret == "" {
		return nil, errors.New("OIDC client configuration missing")
	}
	s.verifier = provider.Verifier(&oidc.Config{ClientID: s.oauth.ClientID})
	if audience := strings.TrimSpace(os.Getenv("OIDC_API_AUDIENCE")); audience != "" {
		au, err := url.Parse(audience)
		if err != nil || (au.Scheme != "https" && au.Scheme != "http") || au.Host == "" || au.User != nil || au.RawQuery != "" || au.Fragment != "" || strings.ContainsAny(audience, " \t\r\n") {
			return nil, errors.New("invalid OIDC_API_AUDIENCE")
		}
		s.bearer = &oidcBearerVerifier{verifier: provider.Verifier(&oidc.Config{ClientID: audience})}
	}
	s.startCleanup(ctx)
	return s, nil
}

func (s *Service) catalogPrincipal(ctx context.Context, issuer, subject string) (string, error) {
	var out struct {
		ID string `json:"principal_id"`
	}
	if err := platform.Call(ctx, "POST", os.Getenv("CATALOG_URL")+"/internal/principals", "", map[string]string{"issuer": issuer, "subject": subject}, &out); err != nil {
		return "", err
	}
	if out.ID == "" {
		return "", errors.New("principal lookup failed")
	}
	return out.ID, nil
}

func (s *Service) principalFor(ctx context.Context, issuer, subject string) (string, error) {
	key := issuer + "\x00" + subject
	s.mu.RLock()
	id, ok := s.principals[key]
	s.mu.RUnlock()
	if ok {
		return id, nil
	}
	lookup := s.lookupPrincipal
	if lookup == nil {
		lookup = s.catalogPrincipal
	}
	id, err := lookup(ctx, issuer, subject)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	if s.principals == nil {
		s.principals = map[string]string{}
	}
	_, _, maxPrincipals := s.limits()
	if len(s.principals) >= maxPrincipals {
		for old := range s.principals {
			delete(s.principals, old)
			break
		}
	}
	s.principals[key] = id
	s.mu.Unlock()
	return id, nil
}
func (s *Service) cookie(w http.ResponseWriter, name, value string, max int) {
	http.SetCookie(w, &http.Cookie{Name: name, Value: value, Path: "/", HttpOnly: true, Secure: s.secure, SameSite: http.SameSiteLaxMode, MaxAge: max})
}
func (s *Service) cleanupLocked(now time.Time) {
	for k, v := range s.sessions {
		if now.After(v.Expiry) {
			delete(s.sessions, k)
		}
	}
	for k, v := range s.flows {
		if now.After(v.Expiry) {
			delete(s.flows, k)
		}
	}
	s.lastCleanup = now
}

func (s *Service) cleanupAt(now time.Time) {
	s.mu.Lock()
	s.cleanupLocked(now)
	s.mu.Unlock()
}

func (s *Service) maybeCleanupLocked(now time.Time) {
	if s.lastCleanup.IsZero() || now.Sub(s.lastCleanup) >= cleanupInterval {
		s.cleanupLocked(now)
	}
}

func (s *Service) loginSession(w http.ResponseWriter, r *http.Request, issuer, sub, returnTo string) {
	principal, err := s.principalFor(r.Context(), issuer, sub)
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	value := token()
	now := time.Now()
	s.mu.Lock()
	if s.sessions == nil {
		s.sessions = map[string]session{}
	}
	maxSessions, _, _ := s.limits()
	s.maybeCleanupLocked(now)
	if len(s.sessions) >= maxSessions {
		s.mu.Unlock()
		platform.Error(w, 429, "AUTH_BUSY")
		return
	}
	s.sessions[value] = session{Principal: principal, CSRF: token(), Expiry: now.Add(12 * time.Hour)}
	s.mu.Unlock()
	s.cookie(w, "ocms_session", value, 43200)
	platform.Audit(r.Context(), "auth.login", principal, "")
	http.Redirect(w, r, returnTo, http.StatusSeeOther)
}
func (s *Service) Handler(assets fs.FS) http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /auth/config", func(w http.ResponseWriter, r *http.Request) {
		platform.JSON(w, 200, map[string]bool{"development": s.dev})
	})
	m.HandleFunc("POST /auth/dev-login", func(w http.ResponseWriter, r *http.Request) {
		if !s.dev {
			platform.Error(w, 404, "NOT_FOUND")
			return
		}
		if r.Header.Get("Origin") != s.origin {
			platform.Error(w, 403, "FORBIDDEN")
			return
		}
		var in struct {
			User string `json:"user"`
		}
		if !platform.Decode(w, r, &in) {
			return
		}
		if in.User != "alice" && in.User != "bob" {
			platform.Error(w, 400, "INVALID_REQUEST")
			return
		}
		s.loginSession(w, r, "urn:ocms:development", in.User, "/")
	})
	m.HandleFunc("GET /auth/login", func(w http.ResponseWriter, r *http.Request) {
		target, ok := returnTarget(r.URL.Query().Get("return_to"))
		if !ok {
			platform.Error(w, 400, "INVALID_RETURN_TO")
			return
		}
		if s.dev {
			http.Redirect(w, r, target, 303)
			return
		}
		state, nonce, verifier := token(), token(), oauth2.GenerateVerifier()
		now := time.Now()
		s.mu.Lock()
		if s.flows == nil {
			s.flows = map[string]flow{}
		}
		_, maxFlows, _ := s.limits()
		s.maybeCleanupLocked(now)
		if len(s.flows) >= maxFlows {
			s.mu.Unlock()
			platform.Error(w, 429, "AUTH_BUSY")
			return
		}
		s.flows[state] = flow{Nonce: nonce, Verifier: verifier, ReturnTo: target, Expiry: now.Add(5 * time.Minute)}
		s.mu.Unlock()
		s.cookie(w, "ocms_state", state, 300)
		http.Redirect(w, r, s.oauth.AuthCodeURL(state, oidc.Nonce(nonce), oauth2.S256ChallengeOption(verifier)), 302)
	})
	m.HandleFunc("GET /auth/callback", func(w http.ResponseWriter, r *http.Request) {
		if s.dev {
			platform.Error(w, 404, "NOT_FOUND")
			return
		}
		state := r.URL.Query().Get("state")
		c, err := r.Cookie("ocms_state")
		if err != nil || state == "" || subtle.ConstantTimeCompare([]byte(state), []byte(c.Value)) != 1 {
			platform.Error(w, 400, "OIDC_STATE_INVALID")
			return
		}
		s.mu.Lock()
		f, ok := s.flows[state]
		delete(s.flows, state)
		s.mu.Unlock()
		s.cookie(w, "ocms_state", "", -1)
		if !ok || time.Now().After(f.Expiry) {
			platform.Error(w, 400, "OIDC_STATE_INVALID")
			return
		}
		tok, err := s.oauth.Exchange(oidc.ClientContext(r.Context(), platform.Client), r.URL.Query().Get("code"), oauth2.VerifierOption(f.Verifier))
		if err != nil {
			platform.Error(w, 401, "OIDC_EXCHANGE_FAILED")
			return
		}
		raw, ok := tok.Extra("id_token").(string)
		if !ok {
			platform.Error(w, 401, "OIDC_TOKEN_INVALID")
			return
		}
		identity, err := s.verifier.Verify(r.Context(), raw)
		if err != nil || identity.Nonce != f.Nonce {
			platform.Error(w, 401, "OIDC_TOKEN_INVALID")
			return
		}
		s.loginSession(w, r, identity.Issuer, identity.Subject, f.ReturnTo)
	})
	m.HandleFunc("/api", func(w http.ResponseWriter, r *http.Request) { http.NotFound(w, r) })
	m.Handle("/api/", s.auth(http.HandlerFunc(s.proxy)))
	m.Handle("POST /auth/logout", s.auth(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, _ := r.Cookie("ocms_session")
		s.mu.Lock()
		delete(s.sessions, c.Value)
		s.mu.Unlock()
		s.cookie(w, "ocms_session", "", -1)
		w.WriteHeader(204)
	})))
	m.Handle("/", spaHandler(assets))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; font-src 'self' blob:; img-src 'self' blob:; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'")
		if s.handleCORS(w, r) {
			return
		}
		m.ServeHTTP(w, r)
	})
}

func stripExternalHeaders(r *http.Request) {
	// Never forward client-supplied identity, credentials or trace baggage to services.
	r.Header.Del("X-Principal")
	r.Header.Del("X-Service-Token")
	r.Header.Del("Authorization")
	r.Header.Del("Cookie")
	r.Header.Del("Baggage")
	r.Header.Del("X-Job-ID")
	r.Header.Del("X-Job-Lease")
}

func bearerChallenge(w http.ResponseWriter, code string) {
	if code == "" {
		w.Header().Set("WWW-Authenticate", "Bearer")
		return
	}
	w.Header().Set("WWW-Authenticate", `Bearer error="`+code+`"`)
}

func (s *Service) bearerAuth(w http.ResponseWriter, r *http.Request, raw string) (string, []string, bool) {
	if s.bearer == nil {
		bearerChallenge(w, "invalid_token")
		platform.Error(w, 401, "AUTH_REQUIRED")
		return "", nil, false
	}
	token, err := s.bearer.Verify(r.Context(), raw)
	if err != nil {
		bearerChallenge(w, "invalid_token")
		platform.Error(w, 401, "AUTH_REQUIRED")
		return "", nil, false
	}
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		platform.Error(w, 403, "FORBIDDEN")
		return "", nil, false
	}
	required, ok := requiredBearerScope(r.Method, r.URL.Path)
	if !ok {
		platform.Error(w, 403, "FORBIDDEN")
		return "", nil, false
	}
	if required != "" && !token.hasScope(required) {
		w.Header().Set("WWW-Authenticate", `Bearer error="insufficient_scope", scope="`+required+`"`)
		platform.Error(w, 403, "FORBIDDEN")
		return "", nil, false
	}
	principal, err := s.principalFor(r.Context(), token.Issuer, token.Subject)
	if err != nil {
		platform.RespondError(w, err)
		return "", nil, false
	}
	return principal, token.Scopes, true
}

func (s *Service) auth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			raw, ok := bearerCredentials(r.Header.Get("Authorization"))
			if !ok {
				bearerChallenge(w, "invalid_request")
				platform.Error(w, 401, "AUTH_REQUIRED")
				return
			}
			principal, scopes, ok := s.bearerAuth(w, r, raw)
			if !ok {
				return
			}
			stripExternalHeaders(r)
			r.Header.Set("X-Principal", principal)
			if r.URL.Path == "/api/v1/me" {
				if r.Method != "GET" {
					platform.Error(w, 405, "METHOD_NOT_ALLOWED")
					return
				}
				platform.JSON(w, 200, map[string]any{"principal_id": principal, "scopes": scopes})
				return
			}
			next.ServeHTTP(w, r)
			return
		}
		c, err := r.Cookie("ocms_session")
		if err != nil {
			platform.Error(w, 401, "AUTH_REQUIRED")
			return
		}
		s.mu.RLock()
		sess, ok := s.sessions[c.Value]
		s.mu.RUnlock()
		if !ok || time.Now().After(sess.Expiry) {
			platform.Error(w, 401, "AUTH_REQUIRED")
			return
		}
		if r.Method != "GET" && r.Method != "HEAD" {
			if r.Header.Get("Origin") != s.origin || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-CSRF-Token")), []byte(sess.CSRF)) != 1 {
				platform.Error(w, 403, "CSRF_INVALID")
				return
			}
		}
		stripExternalHeaders(r)
		r.Header.Set("X-Principal", sess.Principal)
		if r.URL.Path == "/api/v1/me" {
			if r.Method != "GET" {
				platform.Error(w, 405, "METHOD_NOT_ALLOWED")
				return
			}
			platform.JSON(w, 200, map[string]string{"principal_id": sess.Principal, "csrf_token": sess.CSRF})
			return
		}
		// Logout needs its session cookie locally, but it is never forwarded to a service.
		if r.URL.Path == "/auth/logout" {
			r.AddCookie(c)
		}
		next.ServeHTTP(w, r)
	})
}

type proxyStateKey struct{}
type proxyState struct{ cacheable bool }

type cacheAwareWriter struct {
	http.ResponseWriter
	state *proxyState
}

func (w *cacheAwareWriter) WriteHeader(status int) {
	if w.state.cacheable {
		w.ResponseWriter.Header().Set("Cache-Control", "private, no-cache")
	}
	w.ResponseWriter.WriteHeader(status)
}

func (s *Service) proxyFor(upstream string) (*httputil.ReverseProxy, error) {
	target, err := url.Parse(upstream)
	if err != nil || target.Scheme == "" || target.Host == "" {
		return nil, errors.New("invalid upstream")
	}
	s.proxyMu.Lock()
	defer s.proxyMu.Unlock()
	if s.proxies == nil {
		s.proxies = map[string]*httputil.ReverseProxy{}
	}
	if proxy := s.proxies[upstream]; proxy != nil {
		return proxy, nil
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.Transport = platform.Client.Transport
	original := proxy.Director
	proxy.Director = func(req *http.Request) {
		original(req)
		req.Header.Set("X-Service-Token", os.Getenv("INTERNAL_TOKEN"))
		req.Header.Del("X-CSRF-Token")
	}
	proxy.ModifyResponse = func(response *http.Response) error {
		state, _ := response.Request.Context().Value(proxyStateKey{}).(*proxyState)
		if state == nil {
			return nil
		}
		path := response.Request.URL.Path
		method := response.Request.Method
		// ReverseProxy adds upstream headers to the default no-store header.
		// Only successful media responses may replace that default.
		if strings.HasPrefix(path, "/api/v1/assets/") && (strings.HasSuffix(path, "/content") || strings.HasSuffix(path, "/preview")) &&
			(method == "GET" || method == "HEAD") &&
			(response.StatusCode == 200 || response.StatusCode == 206 || response.StatusCode == 304) &&
			response.Header.Get("Cache-Control") == "private, no-cache" {
			state.cacheable = true
			response.Header.Add("Vary", "Cookie")
		} else {
			response.Header.Del("Cache-Control")
		}
		return nil
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) { platform.Error(w, 503, "SERVICE_UNAVAILABLE") }
	s.proxies[upstream] = proxy
	return proxy, nil
}

func (s *Service) proxy(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	upstream := os.Getenv("CATALOG_URL")
	switch {
	case path == "/api/v1/series/suggestions" || path == "/api/v1/search" || strings.HasSuffix(path, "/similar") || strings.HasSuffix(path, "/recommendations"):
		upstream = os.Getenv("SEARCH_URL")
	case (strings.HasPrefix(path, "/api/v1/uploads/") && (strings.Contains(path, "/parts") || strings.HasSuffix(path, "/complete"))) || strings.HasSuffix(path, "/content") || strings.HasSuffix(path, "/preview"):
		upstream = os.Getenv("TRANSFER_URL")
	case strings.HasPrefix(path, "/api/v1/jobs/") || strings.HasSuffix(path, "/renditions") || strings.HasSuffix(path, "/jobs"):
		upstream = os.Getenv("MEDIA_URL")
	case path == "/api/v1/groups" || strings.HasPrefix(path, "/api/v1/groups/") || strings.HasPrefix(path, "/api/v1/series") || path == "/api/v1/tags" || path == "/api/v1/characters" || strings.HasPrefix(path, "/api/v1/characters/") || strings.HasPrefix(path, "/api/v1/assets") || strings.HasPrefix(path, "/api/v1/uploads"):
	default:
		platform.Error(w, 404, "NOT_FOUND")
		return
	}
	proxy, err := s.proxyFor(upstream)
	if err != nil {
		platform.Error(w, 503, "SERVICE_UNAVAILABLE")
		return
	}
	state := &proxyState{}
	r = r.WithContext(context.WithValue(r.Context(), proxyStateKey{}, state))
	proxy.ServeHTTP(&cacheAwareWriter{ResponseWriter: w, state: state}, r)
}

// SessionDigest is suitable for future shared session storage without persisting cookies.
func SessionDigest(v string) string { h := sha256.Sum256([]byte(v)); return hex.EncodeToString(h[:]) }
