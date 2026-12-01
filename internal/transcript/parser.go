package transcript

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/zhouyg1992/agy-pulse/internal/model"
)

const maxContentPreviewRunes = 4000

var (
	reUserRequest   = regexp.MustCompile(`(?s)<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>`)
	reMetaBlock     = regexp.MustCompile(`(?s)<ADDITIONAL_METADATA>.*?</ADDITIONAL_METADATA>`)
	reSettingsBlock = regexp.MustCompile(`(?s)<USER_SETTINGS_CHANGE>.*?</USER_SETTINGS_CHANGE>`)
)

type rawToolCall struct {
	Name string         `json:"name"`
	Args map[string]any `json:"args"`
}

type rawStep struct {
	StepIndex       int           `json:"step_index"`
	Source          string        `json:"source"`
	Type            string        `json:"type"`
	Status          string        `json:"status"`
	CreatedAt       string        `json:"created_at"`
	Model           string        `json:"model"`
	InputTokens     int64         `json:"input_tokens"`
	CacheReadTokens int64         `json:"cache_read_tokens"`
	OutputTokens    int64         `json:"output_tokens"`
	Thinking        string        `json:"thinking"`
	Content         string        `json:"content"`
	ToolCalls       []rawToolCall `json:"tool_calls"`
}

type pendingTool struct {
	Name        string
	PlannerTime time.Time
}

// LineParser parses individual NDJSON transcript lines into normalized StepEvents.
type LineParser interface {
	ParseLines(line []byte) ([]model.StepEvent, error)
	PendingCount() int
}

// ConvParser maintains incremental per-conversation state while parsing NDJSON lines.
type ConvParser struct {
	ConversationID string
	pending        []pendingTool
}

// NewConvParser creates a stateful parser for a single conversation's transcript.
func NewConvParser(conversationID string) *ConvParser {
	return &ConvParser{ConversationID: conversationID}
}

// ParseLines adapts ParseLine to LineParser and tags emitted events with provider "agy".
func (p *ConvParser) ParseLines(line []byte) ([]model.StepEvent, error) {
	ev, err := p.ParseLine(line)
	if err != nil || ev == nil {
		return nil, err
	}
	ev.Provider = "agy"
	return []model.StepEvent{*ev}, nil
}

// ParseLine parses one complete NDJSON line from transcript.jsonl into a StepEvent.
func (p *ConvParser) ParseLine(line []byte) (*model.StepEvent, error) {
	trimmed := strings.TrimSpace(string(line))
	if trimmed == "" {
		return nil, nil
	}

	var raw rawStep
	if err := json.Unmarshal([]byte(trimmed), &raw); err != nil {
		return nil, fmt.Errorf("unmarshal transcript line: %w", err)
	}

	ev := &model.StepEvent{
		ConversationID:  p.ConversationID,
		StepIndex:       raw.StepIndex,
		Source:          raw.Source,
		RawType:         raw.Type,
		Status:          raw.Status,
		CreatedAt:       raw.CreatedAt,
		Model:           raw.Model,
		InputTokens:     raw.InputTokens,
		CacheReadTokens: raw.CacheReadTokens,
		OutputTokens:    raw.OutputTokens,
		Thinking:        strings.TrimSpace(raw.Thinking),
	}

	switch {
	case raw.Type == "USER_INPUT" || raw.Source == "USER_EXPLICIT":
		ev.Kind = "user_input"
		cleaned := CleanUserPrompt(raw.Content)
		ev.Content, ev.ContentLength, ev.Truncated = truncateRunes(cleaned, maxContentPreviewRunes)
		p.pending = nil
	case raw.Type == "PLANNER_RESPONSE":
		ev.Kind = "llm_turn"
		ev.Content, ev.ContentLength, ev.Truncated = truncateRunes(raw.Content, maxContentPreviewRunes)
		plannerTime := parseTimestamp(raw.CreatedAt)
		if len(raw.ToolCalls) > 0 {
			ev.ToolCalls = make([]model.ToolCall, 0, len(raw.ToolCalls))
			for _, tc := range raw.ToolCalls {
				cleanArgs := normalizeArgs(tc.Args)
				summary := summarizeToolCall(tc.Name, cleanArgs)
				ev.ToolCalls = append(ev.ToolCalls, model.ToolCall{
					Name:    tc.Name,
					Args:    cleanArgs,
					Summary: summary,
				})
				p.pending = append(p.pending, pendingTool{
					Name:        tc.Name,
					PlannerTime: plannerTime,
				})
			}
		} else {
			p.pending = nil
		}
	case raw.Type == "GENERIC" && raw.Source == "MODEL":
		ev.Kind = "tool_result"
		ev.Content, ev.ContentLength, ev.Truncated = truncateRunes(raw.Content, maxContentPreviewRunes)
		if len(p.pending) > 0 {
			matched := p.pending[0]
			p.pending = p.pending[1:]
			ev.MatchedTool = matched.Name
			stepTime := parseTimestamp(raw.CreatedAt)
			if !matched.PlannerTime.IsZero() && !stepTime.IsZero() {
				dur := stepTime.Sub(matched.PlannerTime).Milliseconds()
				if dur >= 0 {
					ev.DurationMs = dur
				}
			}
		}
	default:
		ev.Kind = "other"
		ev.Content, ev.ContentLength, ev.Truncated = truncateRunes(raw.Content, maxContentPreviewRunes)
	}

	return ev, nil
}

// PendingCount returns how many tool calls are still awaiting tool_result steps.
func (p *ConvParser) PendingCount() int {
	return len(p.pending)
}

// CleanUserPrompt extracts the inner <USER_REQUEST> text and strips system XML metadata blocks.
func CleanUserPrompt(content string) string {
	if content == "" {
		return ""
	}
	if m := reUserRequest.FindStringSubmatch(content); len(m) == 2 {
		return strings.TrimSpace(m[1])
	}
	cleaned := reMetaBlock.ReplaceAllString(content, "")
	cleaned = reSettingsBlock.ReplaceAllString(cleaned, "")
	return strings.TrimSpace(cleaned)
}

func normalizeArgs(args map[string]any) map[string]any {
	if len(args) == 0 {
		return nil
	}
	out := make(map[string]any, len(args))
	for k, v := range args {
		if s, ok := v.(string); ok {
			out[k] = unquoteIfWrapped(s)
		} else {
			out[k] = v
		}
	}
	return out
}

func unquoteIfWrapped(s string) string {
	trimmed := strings.TrimSpace(s)
	if len(trimmed) >= 2 && trimmed[0] == '"' && trimmed[len(trimmed)-1] == '"' {
		if unq, err := strconv.Unquote(trimmed); err == nil {
			return unq
		}
	}
	return s
}

func summarizeToolCall(name string, args map[string]any) string {
	if len(args) == 0 {
		return name + "()"
	}
	priorityKeys := []string{"Path", "path", "CommandLine", "command", "cmd", "Query", "query", "Pattern", "pattern", "Role", "TypeName", "URL", "url", "TaskId", "Action"}
	for _, key := range priorityKeys {
		if rawVal, ok := args[key]; ok {
			val := strings.TrimSpace(fmt.Sprintf("%v", rawVal))
			if val == "" {
				continue
			}
			if key == "Path" || key == "path" {
				val = filepath.Base(val)
			}
			val = singleLineTruncate(val, 44)
			return fmt.Sprintf("%s(%s)", name, val)
		}
	}
	for _, rawVal := range args {
		val := singleLineTruncate(strings.TrimSpace(fmt.Sprintf("%v", rawVal)), 44)
		if val != "" {
			return fmt.Sprintf("%s(%s)", name, val)
		}
	}
	return name + "()"
}

func singleLineTruncate(s string, maxRunes int) string {
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	if maxRunes <= 1 {
		return string(runes[:maxRunes])
	}
	return string(runes[:maxRunes-1]) + "…"
}

func truncateRunes(s string, maxRunes int) (preview string, fullLen int, truncated bool) {
	fullLen = utf8.RuneCountInString(s)
	if fullLen <= maxRunes {
		return s, fullLen, false
	}
	runes := []rune(s)
	return string(runes[:maxRunes]) + "\n… [truncated for live telemetry]", fullLen, true
}

func parseTimestamp(ts string) time.Time {
	if ts == "" {
		return time.Time{}
	}
	t, err := time.Parse(time.RFC3339Nano, ts)
	if err == nil {
		return t
	}
	t, err = time.Parse(time.RFC3339, ts)
	if err == nil {
		return t
	}
	return time.Time{}
}
