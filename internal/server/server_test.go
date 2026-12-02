package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/zhouyg1992/agy-pulse/internal/model"
	"github.com/zhouyg1992/agy-pulse/web"
)

func TestServerSSEAndEndpoints(t *testing.T) {
	hub := NewHub(false)
	hub.IngestSteps([]model.StepEvent{
		{
			ConversationID: "conv-1",
			StepIndex:      0,
			Kind:           "user_input",
			Content:        "Analyze codebase",
			CreatedAt:      "2026-12-01T03:00:00Z",
		},
		{
			ConversationID:  "conv-1",
			StepIndex:       1,
			Kind:            "llm_turn",
			Model:           "gemini-4-neon-high",
			InputTokens:     1000,
			CacheReadTokens: 800,
			OutputTokens:    120,
			CreatedAt:       "2026-12-01T03:00:02Z",
		},
	}, 0, true)

	ts := httptest.NewServer(NewHandler(hub, nil))
	defer ts.Close()

	// 1. Check /api/sessions
	resp, err := http.Get(ts.URL + "/api/sessions")
	if err != nil {
		t.Fatalf("GET /api/sessions: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("unexpected status %d", resp.StatusCode)
	}
	var listRes struct {
		Sessions []model.SessionSummary `json:"sessions"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&listRes); err != nil {
		t.Fatalf("decode sessions: %v", err)
	}
	if len(listRes.Sessions) != 1 || listRes.Sessions[0].Title != "Analyze codebase" {
		t.Fatalf("unexpected sessions: %+v", listRes.Sessions)
	}

	// 2. Connect SSE /api/events and verify snapshot + live POST /api/hook delivery
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, ts.URL+"/api/events", nil)
	sseResp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET /api/events: %v", err)
	}
	defer sseResp.Body.Close()

	scanner := bufio.NewScanner(sseResp.Body)
	var gotSnapshot bool
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "event: snapshot") {
			gotSnapshot = true
			break
		}
	}
	if !gotSnapshot {
		t.Fatalf("expected snapshot SSE event")
	}

	hookBody := `{"event":"PreInvocation","conversationId":"conv-1","modelName":"gemini-4-neon-high","invocationNum":2}`
	postResp, err := http.Post(ts.URL+"/api/hook", "application/json", bytes.NewBufferString(hookBody))
	if err != nil {
		t.Fatalf("POST /api/hook: %v", err)
	}
	postResp.Body.Close()
	if postResp.StatusCode != http.StatusAccepted {
		t.Fatalf("expected 202, got %d", postResp.StatusCode)
	}

	var gotHook bool
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "event: hook") {
			gotHook = true
			break
		}
	}
	if !gotHook {
		t.Fatalf("expected live hook SSE event")
	}

	// 3. Check telemetry ingestion updates session
	telBody := `{"conversation_id":"conv-1","agent_state":"thinking","context_window":{"used_percentage":42.5,"context_window_size":1000000}}`
	telResp, err := http.Post(ts.URL+"/api/telemetry", "application/json", bytes.NewBufferString(telBody))
	if err != nil {
		t.Fatalf("POST /api/telemetry: %v", err)
	}
	telResp.Body.Close()
	if telResp.StatusCode != http.StatusAccepted {
		t.Fatalf("expected 202 from telemetry, got %d", telResp.StatusCode)
	}

	detail, ok := hub.GetSession("conv-1")
	if !ok || detail.Telemetry == nil || detail.Telemetry.ContextUsedPct == nil || *detail.Telemetry.ContextUsedPct != 42.5 {
		t.Fatalf("expected telemetry context pct 42.5, got %+v", detail.Telemetry)
	}
}

func TestServerAuthTokenEnforcement(t *testing.T) {
	hub := NewHub(false)
	const secret = "ap_test_secret_token_123456"
	ts := httptest.NewServer(NewHandlerWithToken(hub, nil, secret))
	defer ts.Close()

	// 1. /api/health and /api/auth/status remain public; protected endpoints reject unauthenticated requests.
	healthResp, err := http.Get(ts.URL + "/api/health")
	if err != nil {
		t.Fatalf("GET /api/health: %v", err)
	}
	healthResp.Body.Close()
	if healthResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on /api/health, got %d", healthResp.StatusCode)
	}

	unauthResp, err := http.Get(ts.URL + "/api/sessions")
	if err != nil {
		t.Fatalf("GET /api/sessions: %v", err)
	}
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on unauthenticated /api/sessions, got %d", unauthResp.StatusCode)
	}

	hookUnauth, err := http.Post(ts.URL+"/api/hook", "application/json", bytes.NewBufferString(`{"event":"Stop","conversationId":"c1"}`))
	if err != nil {
		t.Fatalf("POST /api/hook unauth: %v", err)
	}
	hookUnauth.Body.Close()
	if hookUnauth.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on unauthenticated /api/hook, got %d", hookUnauth.StatusCode)
	}

	// 2. Bearer Authorization header succeeds.
	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/sessions", nil)
	req.Header.Set("Authorization", "Bearer "+secret)
	authResp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET /api/sessions with Bearer: %v", err)
	}
	authResp.Body.Close()
	if authResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with Bearer token, got %d", authResp.StatusCode)
	}

	// 3. POST /api/auth rejects wrong token and sets cookie on valid token.
	badLogin, err := http.Post(ts.URL+"/api/auth", "application/json", bytes.NewBufferString(`{"token":"wrong"}`))
	if err != nil {
		t.Fatalf("POST /api/auth wrong: %v", err)
	}
	badLogin.Body.Close()
	if badLogin.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong login token, got %d", badLogin.StatusCode)
	}

	goodLogin, err := http.Post(ts.URL+"/api/auth", "application/json", bytes.NewBufferString(`{"token":"`+secret+`"}`))
	if err != nil {
		t.Fatalf("POST /api/auth valid: %v", err)
	}
	cookies := goodLogin.Cookies()
	goodLogin.Body.Close()
	if goodLogin.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for valid login token, got %d", goodLogin.StatusCode)
	}
	var authCookie *http.Cookie
	for _, c := range cookies {
		if c.Name == authCookieName {
			authCookie = c
		}
	}
	if authCookie == nil || authCookie.Value != secret {
		t.Fatalf("expected %s cookie to be set, got %+v", authCookieName, cookies)
	}

	cookieReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/sessions", nil)
	cookieReq.AddCookie(authCookie)
	cookieResp, err := http.DefaultClient.Do(cookieReq)
	if err != nil {
		t.Fatalf("GET /api/sessions with cookie: %v", err)
	}
	cookieResp.Body.Close()
	if cookieResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with auth cookie, got %d", cookieResp.StatusCode)
	}

	// 4. POST /api/auth/logout clears cookie.
	logoutResp, err := http.Post(ts.URL+"/api/auth/logout", "application/json", nil)
	if err != nil {
		t.Fatalf("POST /api/auth/logout: %v", err)
	}
	logoutResp.Body.Close()
	if logoutResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on logout, got %d", logoutResp.StatusCode)
	}
}

func TestEmbeddedStaticAssets(t *testing.T) {
	hub := NewHub(false)
	ts := httptest.NewServer(NewHandler(hub, web.Assets))
	defer ts.Close()

	for _, path := range []string{"/", "/styles.css", "/app.js", "/audio.js"} {
		resp, err := http.Get(ts.URL + path)
		if err != nil {
			t.Fatalf("GET %s: %v", path, err)
		}
		body, readErr := io.ReadAll(resp.Body)
		resp.Body.Close()
		if readErr != nil {
			t.Fatalf("read %s: %v", path, readErr)
		}
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("GET %s: expected 200, got %d", path, resp.StatusCode)
		}
		if len(body) == 0 {
			t.Fatalf("GET %s: expected non-empty body", path)
		}
	}
}
