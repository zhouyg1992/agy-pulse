package hooks

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/zhouyg1992/agy-pulse/internal/model"
)

func TestInstallAndUninstallHooksPreservesOtty(t *testing.T) {
	dir := t.TempDir()
	hooksPath := filepath.Join(dir, "hooks.json")

	initial := `{
  "_otty": {
    "PreInvocation": [
      {
        "command": "/Applications/Otty.app/otty-hook.sh processing",
        "type": "command"
      }
    ],
    "Stop": [
      {
        "command": "/Applications/Otty.app/otty-hook.sh idle",
        "type": "command"
      }
    ]
  }
}
`
	if err := os.WriteFile(hooksPath, []byte(initial), 0o644); err != nil {
		t.Fatalf("write initial hooks: %v", err)
	}

	if err := InstallHooks(hooksPath, "/usr/local/bin/agy-pulse", "http://127.0.0.1:4318"); err != nil {
		t.Fatalf("InstallHooks failed: %v", err)
	}
	if !IsInstalled(hooksPath) {
		t.Fatalf("expected IsInstalled=true")
	}

	rawAfterInstall, err := os.ReadFile(hooksPath)
	if err != nil {
		t.Fatalf("read after install: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(rawAfterInstall, &parsed); err != nil {
		t.Fatalf("unmarshal after install: %v", err)
	}
	if _, ok := parsed["_otty"]; !ok {
		t.Fatalf("_otty entry was lost during InstallHooks")
	}
	pulseCfg, ok := parsed[HookKey].(map[string]any)
	if !ok {
		t.Fatalf("missing %s entry", HookKey)
	}
	if _, hasPreTool := pulseCfg["PreToolUse"]; hasPreTool {
		t.Fatalf("PreToolUse must NOT be installed to avoid altering permission decisions")
	}
	for _, ev := range []string{"SessionStart", "PreInvocation", "PostToolUse", "PostInvocation", "Stop"} {
		if _, exists := pulseCfg[ev]; !exists {
			t.Fatalf("expected hook event %s to be installed", ev)
		}
	}

	if err := UninstallHooks(hooksPath); err != nil {
		t.Fatalf("UninstallHooks failed: %v", err)
	}
	if IsInstalled(hooksPath) {
		t.Fatalf("expected IsInstalled=false after uninstall")
	}
	rawAfterUninstall, _ := os.ReadFile(hooksPath)
	var parsedAfter map[string]any
	if err := json.Unmarshal(rawAfterUninstall, &parsedAfter); err != nil {
		t.Fatalf("unmarshal after uninstall: %v", err)
	}
	if _, ok := parsedAfter["_otty"]; !ok {
		t.Fatalf("_otty entry was lost during UninstallHooks")
	}
	if _, ok := parsedAfter[HookKey]; ok {
		t.Fatalf("expected %s to be removed", HookKey)
	}
}

func TestSendHookPostsAndAlwaysReturnsEmptyJSON(t *testing.T) {
	var received model.HookEvent
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/hook" {
			t.Fatalf("unexpected path %s", r.URL.Path)
		}
		if err := json.NewDecoder(r.Body).Decode(&received); err != nil {
			t.Fatalf("decode hook event: %v", err)
		}
		w.WriteHeader(http.StatusAccepted)
	}))
	defer srv.Close()

	stdin := strings.NewReader(`{"conversationId":"conv-99","modelName":"gemini-4-neon-high","invocationNum":2,"toolCall":{"name":"read_file","args":{"Path":"foo.go"}}}`)
	var stdout bytes.Buffer
	if err := SendHook("PostToolUse", stdin, &stdout, srv.URL); err != nil {
		t.Fatalf("SendHook failed: %v", err)
	}
	if strings.TrimSpace(stdout.String()) != "{}" {
		t.Fatalf("expected {}, got %q", stdout.String())
	}
	if received.Event != "PostToolUse" || received.ConversationID != "conv-99" || received.ToolName != "read_file" {
		t.Fatalf("unexpected received hook: %+v", received)
	}
}

func TestSendHookSilentWhenServerDown(t *testing.T) {
	stdin := strings.NewReader(`{"conversationId":"conv-down"}`)
	var stdout bytes.Buffer
	if err := SendHook("PreInvocation", stdin, &stdout, "http://127.0.0.1:1"); err != nil {
		t.Fatalf("SendHook should never fail when server is down: %v", err)
	}
	if strings.TrimSpace(stdout.String()) != "{}" {
		t.Fatalf("expected {}, got %q", stdout.String())
	}
}

func TestStatusLineTeeForwardsBoth(t *testing.T) {
	var gotTelemetry string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var buf bytes.Buffer
		_, _ = buf.ReadFrom(r.Body)
		gotTelemetry = buf.String()
		w.WriteHeader(http.StatusAccepted)
	}))
	defer srv.Close()

	payload := `{"conversation_id":"conv-tee","agent_state":"thinking"}`
	var stdout, stderr bytes.Buffer
	err := StatusLineTee(strings.NewReader(payload), &stdout, &stderr, srv.URL, []string{"cat"})
	if err != nil {
		t.Fatalf("StatusLineTee failed: %v", err)
	}
	if stdout.String() != payload {
		t.Fatalf("expected downstream stdout %q, got %q", payload, stdout.String())
	}
	if gotTelemetry != payload {
		t.Fatalf("expected telemetry POST %q, got %q", payload, gotTelemetry)
	}
}

func TestHookAndTelemetryAttachBearerToken(t *testing.T) {
	const testToken = "ap_hook_secret_1234"
	var hookAuth string
	var telAuth string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/hook":
			hookAuth = r.Header.Get("Authorization")
		case "/api/telemetry":
			telAuth = r.Header.Get("Authorization")
		}
		w.WriteHeader(http.StatusAccepted)
	}))
	defer srv.Close()

	var stdout bytes.Buffer
	if err := SendHookWithToken("Stop", strings.NewReader(`{"conversationId":"conv-auth"}`), &stdout, srv.URL, testToken); err != nil {
		t.Fatalf("SendHookWithToken failed: %v", err)
	}
	if hookAuth != "Bearer "+testToken {
		t.Fatalf("expected Authorization Bearer %s on /api/hook, got %q", testToken, hookAuth)
	}

	var telOut, telErr bytes.Buffer
	if err := StatusLineTeeWithToken(strings.NewReader(`{"conversation_id":"conv-auth"}`), &telOut, &telErr, srv.URL, testToken, nil); err != nil {
		t.Fatalf("StatusLineTeeWithToken failed: %v", err)
	}
	if telAuth != "Bearer "+testToken {
		t.Fatalf("expected Authorization Bearer %s on /api/telemetry, got %q", testToken, telAuth)
	}
}
