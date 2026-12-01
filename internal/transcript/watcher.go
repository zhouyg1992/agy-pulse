package transcript

import (
	"bytes"
	"context"
	"io"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"

	"agy-pulse/internal/model"
)

const (
	defaultPollInterval   = 250 * time.Millisecond
	defaultInitialMaxSess = 20
)

// EventHandler is invoked whenever new parsed steps are discovered for a conversation.
type EventHandler func(steps []model.StepEvent, pendingTools int, isInitial bool)

type fileState struct {
	path   string
	convID string
	offset int64
	parser *ConvParser
}

type discoveredTranscript struct {
	convID  string
	path    string
	modTime time.Time
}

// Watcher incrementally tails transcript.jsonl files across one or more brain directories.
type Watcher struct {
	brainDirs      []string
	pollInterval   time.Duration
	initialMaxSess int
	handler        EventHandler

	mu    sync.Mutex
	files map[string]*fileState // keyed by conversation ID
}

// NewWatcher creates a new Watcher for the provided brain root directories.
func NewWatcher(brainDirs []string, handler EventHandler) *Watcher {
	return &Watcher{
		brainDirs:      brainDirs,
		pollInterval:   defaultPollInterval,
		initialMaxSess: defaultInitialMaxSess,
		handler:        handler,
		files:          make(map[string]*fileState),
	}
}

// DefaultBrainDirs returns standard local Antigravity brain directories that exist (or CLI default).
func DefaultBrainDirs() []string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return nil
	}
	cliBrain := filepath.Join(home, ".gemini", "antigravity-cli", "brain")
	appBrain := filepath.Join(home, ".gemini", "antigravity", "brain")
	dirs := []string{cliBrain}
	if info, err := os.Stat(appBrain); err == nil && info.IsDir() {
		dirs = append(dirs, appBrain)
	}
	return dirs
}

// SyncInitial discovers up to the N most recently modified transcripts and reads them from byte 0.
func (w *Watcher) SyncInitial() error {
	found := w.discoverTranscripts()
	sort.Slice(found, func(i, j int) bool {
		return found[i].modTime.After(found[j].modTime)
	})
	if len(found) > w.initialMaxSess {
		found = found[:w.initialMaxSess]
	}
	// Process oldest first among the top N so session order / updates settle nicely.
	for i := len(found) - 1; i >= 0; i-- {
		w.processFile(found[i], true)
	}
	return nil
}

// PollOnce scans for newly updated transcripts and emits any newly appended complete lines.
func (w *Watcher) PollOnce() {
	found := w.discoverTranscripts()
	sort.Slice(found, func(i, j int) bool {
		return found[i].modTime.Before(found[j].modTime)
	})
	for _, item := range found {
		w.processFile(item, false)
	}
}

// Run performs an initial sync and then polls until ctx is cancelled.
func (w *Watcher) Run(ctx context.Context) {
	_ = w.SyncInitial()
	ticker := time.NewTicker(w.pollInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			w.PollOnce()
		}
	}
}

func (w *Watcher) discoverTranscripts() []discoveredTranscript {
	var out []discoveredTranscript
	seen := make(map[string]struct{})
	for _, root := range w.brainDirs {
		if root == "" {
			continue
		}
		entries, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			convID := entry.Name()
			if convID == "" || convID[0] == '.' {
				continue
			}
			if _, dup := seen[convID]; dup {
				continue
			}
			tPath := filepath.Join(root, convID, ".system_generated", "logs", "transcript.jsonl")
			info, err := os.Stat(tPath)
			if err != nil || info.IsDir() {
				continue
			}
			seen[convID] = struct{}{}
			out = append(out, discoveredTranscript{
				convID:  convID,
				path:    tPath,
				modTime: info.ModTime(),
			})
		}
	}
	return out
}

func (w *Watcher) processFile(item discoveredTranscript, isInitial bool) {
	w.mu.Lock()
	st, ok := w.files[item.convID]
	if !ok {
		st = &fileState{
			path:   item.path,
			convID: item.convID,
			offset: 0,
			parser: NewConvParser(item.convID),
		}
		w.files[item.convID] = st
	} else if st.path != item.path {
		st.path = item.path
		st.offset = 0
		st.parser = NewConvParser(item.convID)
	}
	w.mu.Unlock()

	f, err := os.Open(st.path)
	if err != nil {
		return
	}
	defer f.Close()

	info, err := f.Stat()
	if err != nil {
		return
	}
	size := info.Size()
	if size < st.offset {
		// File was truncated or replaced; reset cleanly.
		st.offset = 0
		st.parser = NewConvParser(item.convID)
	}
	if size == st.offset {
		return
	}

	if _, err := f.Seek(st.offset, io.SeekStart); err != nil {
		return
	}
	chunk, err := io.ReadAll(f)
	if err != nil || len(chunk) == 0 {
		return
	}

	// Only parse complete lines ending with '\n' so partial writes stay buffered until next poll.
	lastNL := bytes.LastIndexByte(chunk, '\n')
	if lastNL < 0 {
		return
	}

	complete := chunk[:lastNL+1]
	st.offset += int64(len(complete))

	lines := bytes.Split(complete, []byte{'\n'})
	steps := make([]model.StepEvent, 0, len(lines))
	for _, line := range lines {
		if len(bytes.TrimSpace(line)) == 0 {
			continue
		}
		ev, err := st.parser.ParseLine(line)
		if err != nil || ev == nil {
			continue
		}
		steps = append(steps, *ev)
	}

	if len(steps) > 0 && w.handler != nil {
		w.handler(steps, st.parser.PendingCount(), isInitial)
	}
}
