package transcript

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/zhouyg1992/agy-pulse/internal/model"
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

func TestWatcherDoesNotFloodHistoricalSessionsOnPollOnce(t *testing.T) {
	brainDir := t.TempDir()
	now := time.Now()
	olderPath := ""

	for i := 0; i < 6; i++ {
		convID := "conv-" + string(rune('a'+i))
		logsDir := filepath.Join(brainDir, convID, ".system_generated", "logs")
		if err := os.MkdirAll(logsDir, 0o755); err != nil {
			t.Fatalf("mkdir failed: %v", err)
		}
		tPath := filepath.Join(logsDir, "transcript.jsonl")
		line := `{"step_index":0,"source":"USER_EXPLICIT","type":"USER_INPUT","status":"DONE","created_at":"2026-12-01T03:00:00Z","content":"old prompt"}` + "\n"
		if err := os.WriteFile(tPath, []byte(line), 0o644); err != nil {
			t.Fatalf("write failed: %v", err)
		}
		// Give conv-f and conv-e the newest modTimes; conv-a..conv-d are older.
		mtime := now.Add(time.Duration(i-10) * time.Minute)
		if err := os.Chtimes(tPath, mtime, mtime); err != nil {
			t.Fatalf("chtimes failed: %v", err)
		}
		if i == 0 {
			olderPath = tPath
		}
	}

	type batch struct {
		convID    string
		isInitial bool
		steps     []model.StepEvent
	}
	var mu sync.Mutex
	var batches []batch

	w := NewWatcher([]string{brainDir}, func(steps []model.StepEvent, _ int, isInitial bool) {
		mu.Lock()
		defer mu.Unlock()
		batches = append(batches, batch{convID: steps[0].ConversationID, isInitial: isInitial, steps: steps})
	})
	w.initialMaxSess = 2

	if err := w.SyncInitial(); err != nil {
		t.Fatalf("SyncInitial failed: %v", err)
	}

	mu.Lock()
	if len(batches) != 2 {
		t.Fatalf("expected only 2 initial sessions loaded, got %d", len(batches))
	}
	for _, b := range batches {
		if !b.isInitial {
			t.Fatalf("expected isInitial=true for startup batch %s", b.convID)
		}
	}
	batches = nil
	mu.Unlock()

	// Subsequent PollOnce with no file changes must emit 0 events for older skipped sessions.
	w.PollOnce()

	mu.Lock()
	if len(batches) != 0 {
		t.Fatalf("expected 0 live events on idle PollOnce, got %d (%+v)", len(batches), batches)
	}
	mu.Unlock()

	// Appending a new line to an older skipped transcript should emit ONLY the new line (not line 0).
	f, err := os.OpenFile(olderPath, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatalf("open older transcript failed: %v", err)
	}
	if _, err := f.WriteString(`{"step_index":1,"source":"USER_EXPLICIT","type":"USER_INPUT","status":"DONE","created_at":"2026-12-01T04:00:00Z","content":"resumed live"}` + "\n"); err != nil {
		t.Fatalf("append failed: %v", err)
	}
	_ = f.Close()

	w.PollOnce()

	mu.Lock()
	defer mu.Unlock()
	if len(batches) != 1 {
		t.Fatalf("expected 1 live batch for appended line, got %d", len(batches))
	}
	if batches[0].convID != "conv-a" || batches[0].isInitial {
		t.Fatalf("unexpected live batch metadata: %+v", batches[0])
	}
	if len(batches[0].steps) != 1 || batches[0].steps[0].Content != "resumed live" {
		t.Fatalf("expected only the newly appended line, got %+v", batches[0].steps)
	}
}
