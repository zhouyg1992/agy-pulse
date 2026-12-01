package transcript

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/zhouyg1992/agy-pulse/internal/model"
)

func TestCodexParserFullTurnWithToolsAndUsage(t *testing.T) {
	p := NewCodexParser("codex:01a22b51-50a4-7691-ba80-1986663c97ef")

	lines := []string{
		`{"timestamp":"2026-12-01T07:00:00.000Z","type":"session_meta","payload":{"id":"01a22b51-50a4-7691-ba80-1986663c97ef","source":"cli"}}`,
		`{"timestamp":"2026-12-01T07:00:00.010Z","type":"turn_context","payload":{"model":"gpt-5.3-codex"}}`,
		`{"timestamp":"2026-12-01T07:00:00.020Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>\n<cwd>/tmp</cwd>\n</environment_context>"}]}}`,
		`{"timestamp":"2026-12-01T07:00:00.030Z","type":"event_msg","payload":{"type":"user_message","message":"Inspect hub.go and run tests."}}`,
		`{"timestamp":"2026-12-01T07:00:00.031Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Inspect hub.go and run tests."}]}}`,
		`{"timestamp":"2026-12-01T07:00:01.000Z","type":"event_msg","payload":{"type":"agent_reasoning","text":"Checking hub implementation first."}}`,
		`{"timestamp":"2026-12-01T07:00:01.100Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Running tests and patching hub."}]}}`,
		`{"timestamp":"2026-12-01T07:00:01.200Z","type":"response_item","payload":{"type":"function_call","name":"exec_command","arguments":"{\"cmd\":\"go test ./...\"}","call_id":"call_exec"}}`,
		`{"timestamp":"2026-12-01T07:00:01.250Z","type":"response_item","payload":{"type":"custom_tool_call","name":"apply_patch","input":"*** Begin Patch\n*** Update File: internal/server/hub.go\n@@\n+ // ok\n*** End Patch","call_id":"call_patch"}}`,
		`{"timestamp":"2026-12-01T07:00:01.300Z","type":"token_usage_record","payload":{"usage":{"input_tokens":15003,"cached_input_tokens":7040,"output_tokens":1445}}}`,
		`{"timestamp":"2026-12-01T07:00:01.550Z","type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"call_patch","output":"Success. Updated the following files:\nM internal/server/hub.go"}}`,
		`{"timestamp":"2026-12-01T07:00:02.200Z","type":"response_item","payload":{"type":"function_call_output","call_id":"call_exec","output":"ok   agy-pulse/internal/server   0.200s"}}`,
		`{"timestamp":"2026-12-01T07:00:02.250Z","type":"event_msg","payload":{"type":"task_complete","last_agent_message":"Running tests and patching hub."}}`,
	}

	var emitted []model.StepEvent
	for _, line := range lines {
		evs, err := p.ParseLines([]byte(line))
		if err != nil {
			t.Fatalf("ParseLines error on %s: %v", line, err)
		}
		emitted = append(emitted, evs...)
	}

	if len(emitted) != 4 {
		t.Fatalf("expected 4 emitted steps (user_input, llm_turn, 2 tool_result), got %d: %#v", len(emitted), emitted)
	}

	userEv := emitted[0]
	if userEv.Kind != "user_input" || userEv.Provider != "codex" || userEv.Model != "gpt-5.3-codex" {
		t.Fatalf("unexpected user_input event: %#v", userEv)
	}
	if userEv.Content != "Inspect hub.go and run tests." {
		t.Fatalf("unexpected user content: %q", userEv.Content)
	}

	llmEv := emitted[1]
	if llmEv.Kind != "llm_turn" || llmEv.InputTokens != 7963 || llmEv.CacheReadTokens != 7040 || llmEv.OutputTokens != 1445 {
		t.Fatalf("unexpected llm_turn tokens: %#v", llmEv)
	}
	if llmEv.Thinking != "Checking hub implementation first." {
		t.Fatalf("unexpected thinking: %q", llmEv.Thinking)
	}
	if len(llmEv.ToolCalls) != 2 {
		t.Fatalf("expected 2 tool calls, got %d", len(llmEv.ToolCalls))
	}
	if llmEv.ToolCalls[0].Summary != "exec_command(go test ./...)" {
		t.Fatalf("unexpected exec_command summary: %q", llmEv.ToolCalls[0].Summary)
	}
	if llmEv.ToolCalls[1].Summary != "apply_patch(hub.go)" {
		t.Fatalf("unexpected apply_patch summary: %q", llmEv.ToolCalls[1].Summary)
	}

	patchOut := emitted[2]
	if patchOut.Kind != "tool_result" || patchOut.MatchedTool != "apply_patch" || patchOut.DurationMs != 300 {
		t.Fatalf("unexpected out-of-order patch tool_result: %#v", patchOut)
	}

	execOut := emitted[3]
	if execOut.Kind != "tool_result" || execOut.MatchedTool != "exec_command" || execOut.DurationMs != 1000 {
		t.Fatalf("unexpected exec tool_result: %#v", execOut)
	}

	if p.PendingCount() != 0 {
		t.Fatalf("expected 0 pending tools, got %d", p.PendingCount())
	}
}

func TestCodexParserFallbackTokenCountAndTaskComplete(t *testing.T) {
	p := NewCodexParser("codex:fallback")

	lines := []string{
		`{"timestamp":"2026-12-01T07:05:00.000Z","type":"turn_context","payload":{"model":"o3"}}`,
		`{"timestamp":"2026-12-01T07:05:00.050Z","type":"event_msg","payload":{"type":"agent_reasoning","text":"Thinking via fallback"}}`,
		`{"timestamp":"2026-12-01T07:05:01.000Z","type":"event_msg","payload":{"type":"agent_message","message":"Answer 1"}}`,
		`{"timestamp":"2026-12-01T07:05:01.010Z","type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":500,"cached_input_tokens":200,"output_tokens":40}}}}`,
		`{"timestamp":"2026-12-01T07:05:02.000Z","type":"event_msg","payload":{"type":"agent_reasoning","text":"Second thought"}}`,
		`{"timestamp":"2026-12-01T07:05:02.500Z","type":"event_msg","payload":{"type":"task_complete","last_agent_message":"Final answer from task_complete"}}`,
	}

	var emitted []model.StepEvent
	for _, line := range lines {
		evs, err := p.ParseLines([]byte(line))
		if err != nil {
			t.Fatalf("ParseLines error: %v", err)
		}
		emitted = append(emitted, evs...)
	}

	if len(emitted) != 2 {
		t.Fatalf("expected 2 llm_turn events, got %d: %#v", len(emitted), emitted)
	}
	if emitted[0].InputTokens != 300 || emitted[0].CacheReadTokens != 200 || emitted[0].OutputTokens != 40 || emitted[0].Content != "Answer 1" {
		t.Fatalf("unexpected token_count fallback event: %#v", emitted[0])
	}
	if emitted[1].Thinking != "Second thought" || emitted[1].Content != "Final answer from task_complete" {
		t.Fatalf("unexpected task_complete fallback event: %#v", emitted[1])
	}
}

func TestMultiWatcherDiscoversCodexAndAgyIncrementally(t *testing.T) {
	tmp := t.TempDir()
	brainRoot := filepath.Join(tmp, "brain")
	codexRoot := filepath.Join(tmp, "codex-sessions")

	agyDir := filepath.Join(brainRoot, "conv-agy-1", ".system_generated", "logs")
	if err := os.MkdirAll(agyDir, 0o755); err != nil {
		t.Fatal(err)
	}
	agyFile := filepath.Join(agyDir, "transcript.jsonl")
	if err := os.WriteFile(agyFile, []byte(`{"step_index":0,"type":"USER_INPUT","source":"USER_EXPLICIT","status":"DONE","created_at":"2026-12-01T07:00:00Z","content":"hello agy"}`+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	dayDir := filepath.Join(codexRoot, "2026", "12", "01")
	if err := os.MkdirAll(dayDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// Guardian review rollout should be skipped cleanly.
	guardianFile := filepath.Join(dayDir, "rollout-2026-12-01T07-00-00-11111111-1111-1111-1111-111111111111.jsonl")
	if err := os.WriteFile(guardianFile, []byte(`{"timestamp":"2026-12-01T07:00:00Z","type":"session_meta","payload":{"thread_source":"guardian_review"}}`+"\n"+`{"timestamp":"2026-12-01T07:00:01Z","type":"event_msg","payload":{"type":"user_message","message":"skip me"}}`+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	codexFile := filepath.Join(dayDir, "rollout-2026-12-01T07-01-00-22222222-2222-2222-2222-222222222222.jsonl")
	if err := os.WriteFile(codexFile, []byte(`{"timestamp":"2026-12-01T07:01:00Z","type":"session_meta","payload":{"source":"cli"}}`+"\n"+`{"timestamp":"2026-12-01T07:01:01Z","type":"event_msg","payload":{"type":"user_message","message":"hello codex"}}`+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	var got []model.StepEvent
	w := NewMultiWatcher([]string{brainRoot}, []string{codexRoot}, func(steps []model.StepEvent, _ int, _ bool) {
		got = append(got, steps...)
	})
	if err := w.SyncInitial(); err != nil {
		t.Fatalf("SyncInitial failed: %v", err)
	}

	if len(got) != 2 {
		t.Fatalf("expected 2 initial steps (1 agy + 1 codex, skipping guardian_review), got %d: %#v", len(got), got)
	}

	byConv := make(map[string]model.StepEvent)
	for _, ev := range got {
		byConv[ev.ConversationID] = ev
	}
	if byConv["conv-agy-1"].Provider != "agy" {
		t.Fatalf("expected agy provider on conv-agy-1, got %#v", byConv["conv-agy-1"])
	}
	codexID := "codex:22222222-2222-2222-2222-222222222222"
	if byConv[codexID].Provider != "codex" || byConv[codexID].Content != "hello codex" {
		t.Fatalf("expected codex provider & content on %s, got %#v", codexID, byConv[codexID])
	}

	// Partial write should remain buffered until newline completes.
	f, err := os.OpenFile(codexFile, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString(`{"timestamp":"2026-12-01T07:01:02Z","type":"token_usage_record","payload":{"usage":{"input_tokens":120,`); err != nil {
		t.Fatal(err)
	}
	_ = f.Close()

	got = nil
	w.PollOnce()
	if len(got) != 0 {
		t.Fatalf("expected 0 steps for partial codex line, got %d", len(got))
	}

	f, err = os.OpenFile(codexFile, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString(`"cached_input_tokens":20,"output_tokens":15}}}` + "\n"); err != nil {
		t.Fatal(err)
	}
	_ = f.Close()

	w.PollOnce()
	if len(got) != 1 || got[0].Kind != "llm_turn" || got[0].InputTokens != 100 || got[0].CacheReadTokens != 20 {
		t.Fatalf("expected completed codex llm_turn after newline, got %#v", got)
	}
}
