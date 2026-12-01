package transcript

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestCleanUserPromptAndUserInput(t *testing.T) {
	p := NewConvParser("conv-1")
	line := `{"step_index":0,"source":"USER_EXPLICIT","type":"USER_INPUT","status":"DONE","created_at":"2026-12-01T03:15:11Z","content":"<USER_REQUEST>\nHello AGY!\nBuild something cool.\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-01\n</ADDITIONAL_METADATA>\n<USER_SETTINGS_CHANGE>\nChanged model\n</USER_SETTINGS_CHANGE>"}`

	ev, err := p.ParseLine([]byte(line))
	if err != nil {
		t.Fatalf("ParseLine failed: %v", err)
	}
	if ev.Kind != "user_input" {
		t.Fatalf("expected kind user_input, got %q", ev.Kind)
	}
	want := "Hello AGY!\nBuild something cool."
	if ev.Content != want {
		t.Fatalf("expected %q, got %q", want, ev.Content)
	}
}

func TestToolCallPairingAndUnquoting(t *testing.T) {
	p := NewConvParser("conv-2")

	plannerLine := `{"step_index":1,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-12-01T03:15:11Z","model":"gemini-4-neon-high","input_tokens":15838,"cache_read_tokens":12000,"output_tokens":621,"thinking":"Checking files","tool_calls":[{"name":"read_file","args":{"Path":"\"/Users/presence/SKILL.md\""}},{"name":"run_command","args":{"CommandLine":"\"go test ./...\""}}]}`
	ev1, err := p.ParseLine([]byte(plannerLine))
	if err != nil {
		t.Fatalf("planner ParseLine failed: %v", err)
	}
	if ev1.Kind != "llm_turn" {
		t.Fatalf("expected llm_turn, got %q", ev1.Kind)
	}
	if len(ev1.ToolCalls) != 2 {
		t.Fatalf("expected 2 tool calls, got %d", len(ev1.ToolCalls))
	}
	if got := ev1.ToolCalls[0].Args["Path"]; got != "/Users/presence/SKILL.md" {
		t.Fatalf("expected unquoted Path, got %q", got)
	}
	if got := ev1.ToolCalls[0].Summary; got != "read_file(SKILL.md)" {
		t.Fatalf("expected summary read_file(SKILL.md), got %q", got)
	}
	if got := ev1.ToolCalls[1].Summary; got != "run_command(go test ./...)" {
		t.Fatalf("expected summary run_command(go test ./...), got %q", got)
	}
	if p.PendingCount() != 2 {
		t.Fatalf("expected 2 pending tools, got %d", p.PendingCount())
	}

	tool1Line := `{"step_index":2,"source":"MODEL","type":"GENERIC","status":"DONE","created_at":"2026-12-01T03:15:12.250Z","content":"file body"}`
	ev2, err := p.ParseLine([]byte(tool1Line))
	if err != nil {
		t.Fatalf("tool1 ParseLine failed: %v", err)
	}
	if ev2.Kind != "tool_result" || ev2.MatchedTool != "read_file" {
		t.Fatalf("expected tool_result matched to read_file, got kind=%q matched=%q", ev2.Kind, ev2.MatchedTool)
	}
	if ev2.DurationMs != 1250 {
		t.Fatalf("expected duration 1250ms, got %d", ev2.DurationMs)
	}

	tool2Line := `{"step_index":3,"source":"MODEL","type":"GENERIC","status":"DONE","created_at":"2026-12-01T03:15:13Z","content":"ok"}`
	ev3, err := p.ParseLine([]byte(tool2Line))
	if err != nil {
		t.Fatalf("tool2 ParseLine failed: %v", err)
	}
	if ev3.MatchedTool != "run_command" {
		t.Fatalf("expected matched run_command, got %q", ev3.MatchedTool)
	}
	if p.PendingCount() != 0 {
		t.Fatalf("expected 0 pending tools, got %d", p.PendingCount())
	}
}

func TestLargeLineOver100KB(t *testing.T) {
	p := NewConvParser("conv-big")
	huge := strings.Repeat("A", 120*1024)
	payload, err := json.Marshal(map[string]any{
		"step_index": 2,
		"source":     "MODEL",
		"type":       "GENERIC",
		"status":     "DONE",
		"created_at": "2026-12-01T03:15:22Z",
		"content":    huge,
	})
	if err != nil {
		t.Fatalf("marshal failed: %v", err)
	}

	ev, err := p.ParseLine(payload)
	if err != nil {
		t.Fatalf("ParseLine failed for >100KB line: %v", err)
	}
	if !ev.Truncated {
		t.Fatalf("expected Truncated=true")
	}
	if ev.ContentLength != len(huge) {
		t.Fatalf("expected ContentLength %d, got %d", len(huge), ev.ContentLength)
	}
}
