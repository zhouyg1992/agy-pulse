package transcript

import (
	"bufio"
	"bytes"
	"context"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"agy-pulse/internal/model"
)

const (
	defaultPollInterval   = 250 * time.Millisecond
	defaultInitialMaxSess = 20
)

var reCodexRolloutUUID = regexp.MustCompile(`([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$`)

// EventHandler is invoked whenever new parsed steps are discovered for a conversation.
type EventHandler func(steps []model.StepEvent, pendingTools int, isInitial bool)

type fileState struct {
	path     string
	convID   string
	provider string
	offset   int64
	parser   LineParser
}

type discoveredTranscript struct {
	convID   string
	provider string
	path     string
	modTime  time.Time
}

// Watcher incrementally tails transcript.jsonl and Codex rollout JSONL files.
type Watcher struct {
	brainDirs      []string
	codexDirs      []string
	pollInterval   time.Duration
	initialMaxSess int
	handler        EventHandler

	mu           sync.Mutex
	files        map[string]*fileState // keyed by conversation ID
	ignoredPaths map[string]bool
}

// NewWatcher creates a new Watcher for the provided Antigravity brain root directories.
func NewWatcher(brainDirs []string, handler EventHandler) *Watcher {
	return NewMultiWatcher(brainDirs, nil, handler)
}

// NewMultiWatcher creates a Watcher observing both Antigravity brainDirs and Codex session dirs.
func NewMultiWatcher(brainDirs, codexDirs []string, handler EventHandler) *Watcher {
	return &Watcher{
		brainDirs:      brainDirs,
		codexDirs:      codexDirs,
		pollInterval:   defaultPollInterval,
		initialMaxSess: defaultInitialMaxSess,
		handler:        handler,
		files:          make(map[string]*fileState),
		ignoredPaths:   make(map[string]bool),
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

// DefaultCodexDirs returns ~/.codex/sessions if the directory exists locally.
func DefaultCodexDirs() []string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return nil
	}
	sessionsDir := filepath.Join(home, ".codex", "sessions")
	if info, err := os.Stat(sessionsDir); err == nil && info.IsDir() {
		return []string{sessionsDir}
	}
	return nil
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
				convID:   convID,
				provider: "agy",
				path:     tPath,
				modTime:  info.ModTime(),
			})
		}
	}

	for _, root := range w.codexDirs {
		if root == "" {
			continue
		}
		_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			name := d.Name()
			if !strings.HasPrefix(name, "rollout-") || !strings.HasSuffix(name, ".jsonl") {
				return nil
			}
			convID := codexConvIDFromName(name)
			if _, dup := seen[convID]; dup {
				return nil
			}
			if w.isIgnoredCodexRollout(convID, path) {
				return nil
			}
			info, err := d.Info()
			if err != nil {
				return nil
			}
			seen[convID] = struct{}{}
			out = append(out, discoveredTranscript{
				convID:   convID,
				provider: "codex",
				path:     path,
				modTime:  info.ModTime(),
			})
			return nil
		})
	}
	return out
}

func codexConvIDFromName(name string) string {
	stem := strings.TrimSuffix(name, ".jsonl")
	if m := reCodexRolloutUUID.FindStringSubmatch(stem); len(m) == 2 {
		return "codex:" + m[1]
	}
	return "codex:" + stem
}

func (w *Watcher) isIgnoredCodexRollout(convID, path string) bool {
	w.mu.Lock()
	if w.ignoredPaths[path] {
		w.mu.Unlock()
		return true
	}
	_, alreadyTracked := w.files[convID]
	w.mu.Unlock()
	if alreadyTracked {
		return false
	}

	f, err := os.Open(path)
	if err != nil {
		return false
	}
	r := bufio.NewReaderSize(f, 32*1024)
	firstLine, err := r.ReadString('\n')
	_ = f.Close()
	if err != nil && firstLine == "" {
		return false
	}

	if strings.Contains(firstLine, `"guardian_review"`) {
		w.mu.Lock()
		w.ignoredPaths[path] = true
		w.mu.Unlock()
		return true
	}
	return false
}

func newLineParser(convID, provider string) LineParser {
	if provider == "codex" {
		return NewCodexParser(convID)
	}
	return NewConvParser(convID)
}

func (w *Watcher) processFile(item discoveredTranscript, isInitial bool) {
	w.mu.Lock()
	st, ok := w.files[item.convID]
	if !ok {
		st = &fileState{
			path:     item.path,
			convID:   item.convID,
			provider: item.provider,
			offset:   0,
			parser:   newLineParser(item.convID, item.provider),
		}
		w.files[item.convID] = st
	} else if st.path != item.path || st.provider != item.provider {
		st.path = item.path
		st.provider = item.provider
		st.offset = 0
		st.parser = newLineParser(item.convID, item.provider)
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
		st.parser = newLineParser(item.convID, item.provider)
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
		parsed, err := st.parser.ParseLines(line)
		if err != nil || len(parsed) == 0 {
			continue
		}
		steps = append(steps, parsed...)
	}

	if len(steps) > 0 && w.handler != nil {
		w.handler(steps, st.parser.PendingCount(), isInitial)
	}
}
