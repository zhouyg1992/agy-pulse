package transcript

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/zhouyg1992/agy-pulse/internal/model"
)

type codexEnvelope struct {
	Timestamp string          `json:"timestamp"`
	Type      string          `json:"type"`
	Payload   json.RawMessage `json:"payload"`
}

type codexUsage struct {
	InputTokens       int64 `json:"input_tokens"`
	CachedInputTokens int64 `json:"cached_input_tokens"`
	OutputTokens      int64 `json:"output_tokens"`
}

type codexContentPart struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type codexSummaryPart struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

// CodexParser maintains incremental per-conversation state while parsing Codex rollout JSONL lines.
type CodexParser struct {
	ConversationID string

	currentModel     string
	seenTurnContext  bool
	lastUserMsg      string
	stepCounter      int
	pendingThinking  string
	pendingAssistant string
	pendingToolCalls []model.ToolCall
	pendingByCallID  map[string]pendingTool
	pendingOrder     []string
}

// NewCodexParser creates a stateful parser for a Codex CLI rollout JSONL file.
func NewCodexParser(conversationID string) *CodexParser {
	return &CodexParser{
		ConversationID:  conversationID,
		pendingByCallID: make(map[string]pendingTool),
	}
}

// ParseLines parses a single NDJSON line from a Codex rollout file into zero or more normalized StepEvents.
func (p *CodexParser) ParseLines(line []byte) ([]model.StepEvent, error) {
	trimmed := strings.TrimSpace(string(line))
	if trimmed == "" {
		return nil, nil
	}

	var env codexEnvelope
	if err := json.Unmarshal([]byte(trimmed), &env); err != nil {
		return nil, fmt.Errorf("unmarshal codex line: %w", err)
	}

	switch env.Type {
	case "turn_context":
		var tc struct {
			Model string `json:"model"`
		}
		if err := json.Unmarshal(env.Payload, &tc); err == nil {
			if strings.TrimSpace(tc.Model) != "" {
				p.currentModel = strings.TrimSpace(tc.Model)
			}
			p.seenTurnContext = true
		}
		return nil, nil

	case "event_msg":
		return p.parseEventMsg(env)

	case "response_item":
		return p.parseResponseItem(env)

	case "token_usage_record":
		var rec struct {
			Usage *codexUsage `json:"usage"`
		}
		if err := json.Unmarshal(env.Payload, &rec); err != nil || rec.Usage == nil {
			return nil, nil
		}
		uncached := rec.Usage.InputTokens - rec.Usage.CachedInputTokens
		if uncached < 0 {
			uncached = 0
		}
		ev := p.flushLLMTurn(env.Timestamp, "token_usage_record", uncached, rec.Usage.CachedInputTokens, rec.Usage.OutputTokens)
		return []model.StepEvent{ev}, nil

	default:
		return nil, nil
	}
}

// PendingCount returns how many Codex tool calls are awaiting a corresponding output event.
func (p *CodexParser) PendingCount() int {
	return len(p.pendingByCallID)
}

func (p *CodexParser) parseEventMsg(env codexEnvelope) ([]model.StepEvent, error) {
	var msg struct {
		Type             string `json:"type"`
		Message          string `json:"message"`
		Text             string `json:"text"`
		LastAgentMessage string `json:"last_agent_message"`
		Info             *struct {
			LastTokenUsage *codexUsage `json:"last_token_usage"`
		} `json:"info"`
	}
	if err := json.Unmarshal(env.Payload, &msg); err != nil {
		return nil, nil
	}

	switch msg.Type {
	case "user_message":
		text := strings.TrimSpace(msg.Message)
		if text == "" {
			return nil, nil
		}
		p.lastUserMsg = text
		p.resetPendingState()
		return []model.StepEvent{p.newUserEvent(env.Timestamp, "user_message", text)}, nil

	case "agent_reasoning":
		if txt := strings.TrimSpace(msg.Text); txt != "" {
			p.appendThinking(txt)
		}
		return nil, nil

	case "agent_message":
		if strings.TrimSpace(p.pendingAssistant) == "" {
			if txt := strings.TrimSpace(msg.Message); txt != "" {
				p.pendingAssistant = txt
			}
		}
		return nil, nil

	case "token_count":
		if !p.hasBufferedLLMTurn() {
			return nil, nil
		}
		if msg.Info == nil || msg.Info.LastTokenUsage == nil {
			return nil, nil
		}
		u := msg.Info.LastTokenUsage
		uncached := u.InputTokens - u.CachedInputTokens
		if uncached < 0 {
			uncached = 0
		}
		ev := p.flushLLMTurn(env.Timestamp, "token_count", uncached, u.CachedInputTokens, u.OutputTokens)
		return []model.StepEvent{ev}, nil

	case "task_complete":
		if !p.hasBufferedLLMTurn() {
			return nil, nil
		}
		if strings.TrimSpace(p.pendingAssistant) == "" && strings.TrimSpace(msg.LastAgentMessage) != "" {
			p.pendingAssistant = strings.TrimSpace(msg.LastAgentMessage)
		}
		ev := p.flushLLMTurn(env.Timestamp, "task_complete", 0, 0, 0)
		return []model.StepEvent{ev}, nil

	default:
		return nil, nil
	}
}

func (p *CodexParser) parseResponseItem(env codexEnvelope) ([]model.StepEvent, error) {
	var item struct {
		Type      string             `json:"type"`
		Role      string             `json:"role"`
		Content   json.RawMessage    `json:"content"`
		Summary   []codexSummaryPart `json:"summary"`
		Name      string             `json:"name"`
		Arguments string             `json:"arguments"`
		Input     string             `json:"input"`
		CallID    string             `json:"call_id"`
		Output    json.RawMessage    `json:"output"`
	}
	if err := json.Unmarshal(env.Payload, &item); err != nil {
		return nil, nil
	}

	switch item.Type {
	case "message":
		text := extractCodexMessageText(item.Content)
		if text == "" {
			return nil, nil
		}
		switch item.Role {
		case "user":
			if !p.seenTurnContext || isCodexSystemWrapper(text) || text == p.lastUserMsg {
				return nil, nil
			}
			p.lastUserMsg = text
			p.resetPendingState()
			return []model.StepEvent{p.newUserEvent(env.Timestamp, "message", text)}, nil
		case "assistant":
			if strings.TrimSpace(p.pendingAssistant) == "" {
				p.pendingAssistant = text
			} else {
				p.pendingAssistant += "\n\n" + text
			}
		}
		return nil, nil

	case "reasoning":
		if strings.TrimSpace(p.pendingThinking) == "" && len(item.Summary) > 0 {
			var parts []string
			for _, sp := range item.Summary {
				if t := strings.TrimSpace(sp.Text); t != "" {
					parts = append(parts, t)
				}
			}
			if len(parts) > 0 {
				p.pendingThinking = strings.Join(parts, "\n")
			}
		}
		return nil, nil

	case "function_call", "custom_tool_call":
		name := strings.TrimSpace(item.Name)
		if name == "" {
			name = item.Type
		}
		var cleanArgs map[string]any
		var summary string
		if item.Type == "function_call" {
			if rawArgs := parseJSONObject(item.Arguments); len(rawArgs) > 0 {
				cleanArgs = normalizeArgs(rawArgs)
			}
			summary = summarizeToolCall(name, cleanArgs)
		} else {
			cleanArgs, summary = summarizeCustomToolCall(name, item.Input)
		}

		p.pendingToolCalls = append(p.pendingToolCalls, model.ToolCall{
			Name:    name,
			Args:    cleanArgs,
			Summary: summary,
		})

		callID := strings.TrimSpace(item.CallID)
		if callID == "" {
			callID = fmt.Sprintf("_anon_%d", len(p.pendingOrder)+1)
		}
		p.pendingByCallID[callID] = pendingTool{
			Name:        name,
			PlannerTime: parseTimestamp(env.Timestamp),
		}
		p.pendingOrder = append(p.pendingOrder, callID)
		return nil, nil

	case "function_call_output", "custom_tool_call_output":
		var outEvents []model.StepEvent
		if len(p.pendingToolCalls) > 0 {
			outEvents = append(outEvents, p.flushLLMTurn(env.Timestamp, item.Type, 0, 0, 0))
		}

		matched, ok := p.popPendingTool(strings.TrimSpace(item.CallID))
		outText := extractCodexOutputText(item.Output)
		preview, fullLen, truncated := truncateRunes(outText, maxContentPreviewRunes)

		ev := model.StepEvent{
			ConversationID: p.ConversationID,
			StepIndex:      p.nextStepIndex(),
			Source:         "CODEX",
			Provider:       "codex",
			Kind:           "tool_result",
			RawType:        item.Type,
			Status:         "DONE",
			CreatedAt:      env.Timestamp,
			Model:          p.currentModel,
			Content:        preview,
			ContentLength:  fullLen,
			Truncated:      truncated,
		}
		if ok {
			ev.MatchedTool = matched.Name
			stepTime := parseTimestamp(env.Timestamp)
			if !matched.PlannerTime.IsZero() && !stepTime.IsZero() {
				if dur := stepTime.Sub(matched.PlannerTime).Milliseconds(); dur >= 0 {
					ev.DurationMs = dur
				}
			}
		}
		outEvents = append(outEvents, ev)
		return outEvents, nil

	default:
		return nil, nil
	}
}

func (p *CodexParser) newUserEvent(ts, rawType, text string) model.StepEvent {
	preview, fullLen, truncated := truncateRunes(text, maxContentPreviewRunes)
	return model.StepEvent{
		ConversationID: p.ConversationID,
		StepIndex:      p.nextStepIndex(),
		Source:         "CODEX",
		Provider:       "codex",
		Kind:           "user_input",
		RawType:        rawType,
		Status:         "DONE",
		CreatedAt:      ts,
		Model:          p.currentModel,
		Content:        preview,
		ContentLength:  fullLen,
		Truncated:      truncated,
	}
}

func (p *CodexParser) flushLLMTurn(ts, rawType string, inTok, cacheTok, outTok int64) model.StepEvent {
	preview, fullLen, truncated := truncateRunes(strings.TrimSpace(p.pendingAssistant), maxContentPreviewRunes)
	thinkingPreview, _, _ := truncateRunes(strings.TrimSpace(p.pendingThinking), maxContentPreviewRunes)

	var calls []model.ToolCall
	if len(p.pendingToolCalls) > 0 {
		calls = make([]model.ToolCall, len(p.pendingToolCalls))
		copy(calls, p.pendingToolCalls)
	}

	ev := model.StepEvent{
		ConversationID:  p.ConversationID,
		StepIndex:       p.nextStepIndex(),
		Source:          "CODEX",
		Provider:        "codex",
		Kind:            "llm_turn",
		RawType:         rawType,
		Status:          "DONE",
		CreatedAt:       ts,
		Model:           p.currentModel,
		InputTokens:     inTok,
		CacheReadTokens: cacheTok,
		OutputTokens:    outTok,
		Thinking:        thinkingPreview,
		Content:         preview,
		ContentLength:   fullLen,
		Truncated:       truncated,
		ToolCalls:       calls,
	}

	p.pendingThinking = ""
	p.pendingAssistant = ""
	p.pendingToolCalls = nil
	return ev
}

func (p *CodexParser) hasBufferedLLMTurn() bool {
	return len(p.pendingToolCalls) > 0 ||
		strings.TrimSpace(p.pendingAssistant) != "" ||
		strings.TrimSpace(p.pendingThinking) != ""
}

func (p *CodexParser) resetPendingState() {
	p.pendingThinking = ""
	p.pendingAssistant = ""
	p.pendingToolCalls = nil
	p.pendingByCallID = make(map[string]pendingTool)
	p.pendingOrder = nil
}

func (p *CodexParser) appendThinking(txt string) {
	if strings.TrimSpace(p.pendingThinking) == "" {
		p.pendingThinking = txt
	} else {
		p.pendingThinking += "\n\n" + txt
	}
}

func (p *CodexParser) nextStepIndex() int {
	idx := p.stepCounter
	p.stepCounter++
	return idx
}

func (p *CodexParser) popPendingTool(callID string) (pendingTool, bool) {
	if callID != "" {
		if matched, ok := p.pendingByCallID[callID]; ok {
			delete(p.pendingByCallID, callID)
			p.removePendingOrder(callID)
			return matched, true
		}
	}
	for len(p.pendingOrder) > 0 {
		oldest := p.pendingOrder[0]
		p.pendingOrder = p.pendingOrder[1:]
		if matched, ok := p.pendingByCallID[oldest]; ok {
			delete(p.pendingByCallID, oldest)
			return matched, true
		}
	}
	return pendingTool{}, false
}

func (p *CodexParser) removePendingOrder(callID string) {
	for i, id := range p.pendingOrder {
		if id == callID {
			p.pendingOrder = append(p.pendingOrder[:i], p.pendingOrder[i+1:]...)
			return
		}
	}
}

func parseJSONObject(raw string) map[string]any {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || !strings.HasPrefix(trimmed, "{") {
		return nil
	}
	var obj map[string]any
	if err := json.Unmarshal([]byte(trimmed), &obj); err != nil {
		return nil
	}
	return obj
}

func summarizeCustomToolCall(name, input string) (map[string]any, string) {
	if name == "apply_patch" {
		if file := extractApplyPatchTarget(input); file != "" {
			base := filepath.Base(file)
			return map[string]any{"path": file}, fmt.Sprintf("apply_patch(%s)", singleLineTruncate(base, 44))
		}
	}
	if obj := parseJSONObject(input); len(obj) > 0 {
		clean := normalizeArgs(obj)
		return clean, summarizeToolCall(name, clean)
	}
	trimmed := strings.TrimSpace(input)
	if trimmed == "" {
		return nil, name + "()"
	}
	snip := singleLineTruncate(trimmed, 44)
	return map[string]any{"input": snip}, fmt.Sprintf("%s(%s)", name, snip)
}

func extractApplyPatchTarget(patch string) string {
	prefixes := []string{"*** Update File:", "*** Add File:", "*** Delete File:"}
	for _, line := range strings.Split(patch, "\n") {
		trimmed := strings.TrimSpace(line)
		for _, pref := range prefixes {
			if strings.HasPrefix(trimmed, pref) {
				target := strings.TrimSpace(strings.TrimPrefix(trimmed, pref))
				if target != "" {
					return target
				}
			}
		}
	}
	return ""
}

func extractCodexMessageText(raw json.RawMessage) string {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return ""
	}
	var single string
	if err := json.Unmarshal(raw, &single); err == nil {
		return strings.TrimSpace(single)
	}
	var parts []codexContentPart
	if err := json.Unmarshal(raw, &parts); err == nil {
		var out []string
		for _, part := range parts {
			switch part.Type {
			case "input_text", "output_text", "text", "":
				if t := strings.TrimSpace(part.Text); t != "" {
					out = append(out, t)
				}
			}
		}
		return strings.TrimSpace(strings.Join(out, "\n"))
	}
	return ""
}

func extractCodexOutputText(raw json.RawMessage) string {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return ""
	}
	var plain string
	if err := json.Unmarshal(raw, &plain); err == nil {
		return strings.TrimSpace(plain)
	}
	return trimmed
}

func isCodexSystemWrapper(text string) bool {
	trimmed := strings.TrimSpace(text)
	prefixes := []string{
		"<environment_context>",
		"<permissions",
		"# AGENTS.md",
		"<INSTRUCTIONS>",
		"<collaboration_mode>",
	}
	for _, pref := range prefixes {
		if strings.HasPrefix(trimmed, pref) {
			return true
		}
	}
	return false
}
