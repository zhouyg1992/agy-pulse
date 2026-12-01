package transcript

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"agy-pulse/internal/model"
)

func TestWatcherHandlesPartialLinesAndLargePayloads(t *testing.T) {
	brainDir := t.TempDir()
	logsDir := filepath.Join(brainDir, "conv-abc", ".system_generated", "logs")
	if err := os.MkdirAll(logsDir, 0o755); err != nil {
		t.Fatalf("mkdir failed: %v", err)
	}
	tPath := filepath.Join(logsDir, "transcript.jsonl")

	line1 := `{"step_index":0,"source":"USER_EXPLICIT","type":"USER_INPUT","status":"DONE","created_at":"2026-12-01T03:15:11Z","content":"<USER_REQUEST>\nFirst message\n</USER_REQUEST>"}` + "\n"
	if err := os.WriteFile(tPath, []byte(line1), 0o644); err != nil {
		t.Fatalf("write failed: %v", err)
	}

	var mu sync.Mutex
	var got []model.StepEvent
	w := NewWatcher([]string{brainDir}, func(steps []model.StepEvent, pending int, isInitial bool) {
		mu.Lock()
		defer mu.Unlock()
		got = append(got, steps...)
	})

	if err := w.SyncInitial(); err != nil {
		t.Fatalf("SyncInitial failed: %v", err)
	}
	mu.Lock()
	if len(got) != 1 || got[0].Content != "First message" {
		t.Fatalf("unexpected initial steps: %+v", got)
	}
	mu.Unlock()

	// Append a partial line without trailing newline, plus a huge (>100KB) completed line before it?
	// First append a complete >100KB line followed by a partial line without newline.
	bigPayload, _ := json.Marshal(map[string]any{
		"step_index": 1,
		"source":     "MODEL",
		"type":       "PLANNER_RESPONSE",
		"status":     "DONE",
		"created_at": "2026-12-01T03:15:12Z",
		"model":      "gemini-4-neon-high",
		"content":    strings.Repeat("x", 110*1024),
	})
	partial := `{"step_index":2,"source":"MODEL","type":"GENERIC"` // no newline yet

	f, err := os.OpenFile(tPath, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatalf("open append failed: %v", err)
	}
	if _, err := f.Write(append(bigPayload, '\n')); err != nil {
		t.Fatalf("write big line failed: %v", err)
	}
	if _, err := f.WriteString(partial); err != nil {
		t.Fatalf("write partial failed: %v", err)
	}
	f.Close()

	w.PollOnce()

	mu.Lock()
	if len(got) != 2 {
		t.Fatalf("expected 2 steps (partial line must wait), got %d", len(got))
	}
	if got[1].StepIndex != 1 || !got[1].Truncated {
		t.Fatalf("expected truncated step 1, got %+v", got[1])
	}
	mu.Unlock()

	// Finish writing the partial line
	f, err = os.OpenFile(tPath, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatalf("open append 2 failed: %v", err)
	}
	if _, err := f.WriteString(`,"status":"DONE","created_at":"2026-12-01T03:15:13Z","content":"done"}` + "\n"); err != nil {
		t.Fatalf("finish partial failed: %v", err)
	}
	f.Close()

	w.PollOnce()

	mu.Lock()
	if len(got) != 3 || got[2].StepIndex != 2 || got[2].Content != "done" {
		t.Fatalf("expected step 2 after partial line completed, got %+v", got)
	}
	mu.Unlock()
}
