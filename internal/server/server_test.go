package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/zhouyg1992/agy-pulse/internal/model"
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
