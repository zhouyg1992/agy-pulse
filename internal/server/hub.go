package server

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/zhouyg1992/agy-pulse/internal/model"
)

const (
	maxStepsPerSession  = 800
	maxHooksPerSession  = 200
	staleStateTimeout   = 90 * time.Second
	waitingStateTimeout = 10 * time.Minute
)

type sessionStore struct {
	summary      model.SessionSummary
	steps        []model.StepEvent
	hooks        []model.HookEvent
	telemetry    *model.TelemetryEvent
	pendingTools int
	lastEventAt  time.Time
}

// Hub aggregates live transcript steps, hook events, and statusLine telemetry,
// and fans them out to SSE subscribers.
type Hub struct {
	mu             sync.RWMutex
	sessions       map[string]*sessionStore
	subs           map[chan model.SSEEnvelope]struct{}
	hooksInstalled bool
}

// NewHub initializes an empty telemetry Hub.
func NewHub(hooksInstalled bool) *Hub {
	return &Hub{
		sessions:       make(map[string]*sessionStore),
		subs:           make(map[chan model.SSEEnvelope]struct{}),
		hooksInstalled: hooksInstalled,
	}
}

// Subscribe registers an SSE subscriber channel and returns a snapshot plus an unsubscribe func.
func (h *Hub) Subscribe(sessionID string) (model.SnapshotPayload, chan model.SSEEnvelope, func()) {
	ch := make(chan model.SSEEnvelope, 128)
	h.mu.Lock()
	h.subs[ch] = struct{}{}
	snap := h.buildSnapshotLocked(sessionID)
	h.mu.Unlock()

	unsub := func() {
		h.mu.Lock()
		if _, ok := h.subs[ch]; ok {
			delete(h.subs, ch)
			close(ch)
		}
		h.mu.Unlock()
	}
	return snap, ch, unsub
}

// ListSessions returns all known sessions sorted by UpdatedAt descending.
func (h *Hub) ListSessions() []model.SessionSummary {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.listSessionsLocked()
}

// GetSession returns the detail bundle for a specific conversation ID.
func (h *Hub) GetSession(id string) (model.SessionDetail, bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	st, ok := h.sessions[id]
	if !ok {
		return model.SessionDetail{}, false
	}
	return h.buildDetailLocked(st), true
}

// IngestSteps processes newly parsed transcript steps for a conversation.
func (h *Hub) IngestSteps(steps []model.StepEvent, pendingTools int, isInitial bool) {
	if len(steps) == 0 {
		return
	}
	convID := steps[0].ConversationID
	if convID == "" {
		return
	}

	var toBroadcast []model.SSEEnvelope

	h.mu.Lock()
	st := h.getOrCreateLocked(convID)
	st.pendingTools = pendingTools

	for _, step := range steps {
		st.steps = append(st.steps, step)
		if len(st.steps) > maxStepsPerSession {
			st.steps = st.steps[len(st.steps)-maxStepsPerSession:]
		}
		st.summary.StepCount++
		if step.Provider != "" {
			st.summary.Provider = step.Provider
		} else if st.summary.Provider == "" {
			st.summary.Provider = "agy"
		}
		if step.CreatedAt != "" {
			st.summary.UpdatedAt = step.CreatedAt
		}
		if step.Model != "" {
			st.summary.Model = step.Model
		}
		switch step.Kind {
		case "user_input":
			if st.summary.Title == "" || st.summary.Title == shortID(convID) {
				if title := makeTitle(step.Content); title != "" {
					st.summary.Title = title
				}
			}
			st.summary.LiveState = "thinking"
			st.summary.WaitingReason = ""
			if st.summary.Provider == "codex" {
				st.summary.LastActivity = "Prompt sent to Codex"
			} else {
				st.summary.LastActivity = "Prompt sent to AGY"
			}
		case "llm_turn":
			st.summary.LLMRounds++
			st.summary.TotalInputTokens += step.InputTokens
			st.summary.TotalCacheReadTokens += step.CacheReadTokens
			st.summary.TotalOutputTokens += step.OutputTokens
			st.summary.ToolCallsCount += len(step.ToolCalls)
			if len(step.ToolCalls) > 0 {
				if reason, label, waiting := detectWaitingFromToolCalls(step.ToolCalls); waiting {
					st.summary.LiveState = "waiting_user"
					st.summary.WaitingReason = reason
					st.summary.LastActivity = label
				} else {
					st.summary.LiveState = "tool_running"
					st.summary.WaitingReason = ""
					st.summary.LastActivity = fmt.Sprintf("Dispatched %d tool(s)", len(step.ToolCalls))
				}
			} else {
				st.summary.LiveState = "idle"
				st.summary.WaitingReason = ""
				st.summary.LastActivity = "Response complete"
			}
		case "tool_result":
			st.summary.WaitingReason = ""
			if pendingTools > 0 {
				st.summary.LiveState = "tool_running"
				st.summary.LastActivity = fmt.Sprintf("Tool done (%s), %d remaining", step.MatchedTool, pendingTools)
			} else {
				st.summary.LiveState = "thinking"
				st.summary.LastActivity = "Feeding tool results back to LLM"
			}
		}

		if !isInitial {
			toBroadcast = append(toBroadcast, model.SSEEnvelope{
				Type:      "step",
				Timestamp: nowRFC3339(),
				Data:      step,
			})
		}
	}

	if isInitial {
		// Historical transcripts settle to idle unless updated within the last 15s.
		if parsed := parseTimeBestEffort(st.summary.UpdatedAt); parsed.IsZero() || time.Since(parsed) > 15*time.Second {
			st.summary.LiveState = "idle"
			st.summary.WaitingReason = ""
		}
		st.lastEventAt = parseTimeBestEffort(st.summary.UpdatedAt)
	} else {
		st.lastEventAt = time.Now().UTC()
	}

	if !isInitial {
		toBroadcast = append(toBroadcast, model.SSEEnvelope{
			Type:      "session_update",
			Timestamp: nowRFC3339(),
			Data:      st.summary,
		})
	}
	h.broadcastLocked(toBroadcast...)
	h.mu.Unlock()
}

// IngestHook processes a live lifecycle hook event.
func (h *Hub) IngestHook(ev model.HookEvent) {
	if ev.Timestamp == "" {
		ev.Timestamp = nowRFC3339()
	}
	convID := ev.ConversationID
	if convID == "" {
		convID = h.mostRecentSessionID()
		ev.ConversationID = convID
	}
	if convID == "" {
		return
	}

	h.mu.Lock()
	st := h.getOrCreateLocked(convID)
	st.hooks = append(st.hooks, ev)
	if len(st.hooks) > maxHooksPerSession {
		st.hooks = st.hooks[len(st.hooks)-maxHooksPerSession:]
	}
	st.lastEventAt = time.Now().UTC()
	if ev.Timestamp != "" {
		st.summary.UpdatedAt = ev.Timestamp
	}
	if ev.ModelName != "" && ev.ModelName != "auto" && st.summary.Model == "" {
		st.summary.Model = ev.ModelName
	}

	switch ev.Event {
	case "SessionStart":
		st.summary.LiveState = "active"
		st.summary.WaitingReason = ""
		st.summary.LastActivity = "Session started"
	case "PreInvocation":
		st.summary.LiveState = "thinking"
		st.summary.WaitingReason = ""
		if ev.InvocationNum > 0 {
			st.summary.LastActivity = fmt.Sprintf("Invoking LLM (round #%d)", ev.InvocationNum)
		} else {
			st.summary.LastActivity = "Invoking LLM…"
		}
	case "PostToolUse":
		st.summary.LiveState = "tool_running"
		st.summary.WaitingReason = ""
		if ev.ToolName != "" {
			st.summary.LastActivity = fmt.Sprintf("Tool completed: %s", ev.ToolName)
		} else {
			st.summary.LastActivity = "Tool completed"
		}
	case "PostInvocation":
		st.summary.LiveState = "thinking"
		st.summary.WaitingReason = ""
		st.summary.LastActivity = "Sending tool results to LLM"
	case "Stop":
		st.summary.LiveState = "idle"
		st.summary.WaitingReason = ""
		if ev.TerminationReason != "" {
			st.summary.LastActivity = "Turn ended (" + ev.TerminationReason + ")"
		} else {
			st.summary.LastActivity = "Turn idle"
		}
	}

	h.broadcastLocked(
		model.SSEEnvelope{Type: "hook", Timestamp: ev.Timestamp, Data: ev},
		model.SSEEnvelope{Type: "session_update", Timestamp: ev.Timestamp, Data: st.summary},
	)
	h.mu.Unlock()
}

type rawStatusLinePayload struct {
	ConversationID    string `json:"conversation_id"`
	ConversationTitle string `json:"conversation_title"`
	AgentState        string `json:"agent_state"`
	CycleMode         string `json:"cycle_mode"`
	Model             *struct {
		ID          string `json:"id"`
		DisplayName string `json:"display_name"`
		Effort      string `json:"effort"`
	} `json:"model"`
	ContextWindow *struct {
		TotalInputTokens    int64    `json:"total_input_tokens"`
		TotalOutputTokens   int64    `json:"total_output_tokens"`
		ContextWindowSize   int64    `json:"context_window_size"`
		UsedPercentage      *float64 `json:"used_percentage"`
		RemainingPercentage *float64 `json:"remaining_percentage"`
	} `json:"context_window"`
	Subagents []model.SubagentInfo `json:"subagents"`
}

// IngestTelemetry processes a raw statusLine JSON payload forwarded by statusline-tee.
func (h *Hub) IngestTelemetry(raw []byte) error {
	var p rawStatusLinePayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return err
	}
	convID := strings.TrimSpace(p.ConversationID)
	if convID == "" {
		convID = h.mostRecentSessionID()
	}
	if convID == "" {
		return nil
	}

	ts := nowRFC3339()
	tel := &model.TelemetryEvent{
		ConversationID:    convID,
		ConversationTitle: p.ConversationTitle,
		AgentState:        strings.ToLower(strings.TrimSpace(p.AgentState)),
		CycleMode:         p.CycleMode,
		Subagents:         p.Subagents,
		Timestamp:         ts,
	}
	if p.Model != nil {
		tel.ModelDisplayName = p.Model.DisplayName
		if tel.ModelDisplayName == "" {
			tel.ModelDisplayName = p.Model.ID
		}
		tel.ModelEffort = p.Model.Effort
	}
	if p.ContextWindow != nil {
		tel.ContextWindowSize = p.ContextWindow.ContextWindowSize
		if p.ContextWindow.UsedPercentage != nil {
			v := *p.ContextWindow.UsedPercentage
			tel.ContextUsedPct = &v
		} else if p.ContextWindow.RemainingPercentage != nil {
			v := 100 - *p.ContextWindow.RemainingPercentage
			tel.ContextUsedPct = &v
		} else if p.ContextWindow.ContextWindowSize > 0 {
			v := float64(p.ContextWindow.TotalInputTokens+p.ContextWindow.TotalOutputTokens) / float64(p.ContextWindow.ContextWindowSize) * 100
			tel.ContextUsedPct = &v
		}
	}

	h.mu.Lock()
	st := h.getOrCreateLocked(convID)
	st.telemetry = tel
	st.summary.Telemetry = tel
	st.lastEventAt = time.Now().UTC()
	if p.ConversationTitle != "" {
		st.summary.Title = p.ConversationTitle
	}
	if tel.ModelDisplayName != "" {
		st.summary.Model = tel.ModelDisplayName
	}
	switch tel.AgentState {
	case "thinking", "processing":
		st.summary.LiveState = "thinking"
		st.summary.WaitingReason = ""
	case "running", "tool_running", "tools":
		st.summary.LiveState = "tool_running"
		st.summary.WaitingReason = ""
	case "idle":
		st.summary.LiveState = "idle"
		st.summary.WaitingReason = ""
	case "waiting", "waiting_for_user", "waiting_user",
		"waiting_for_approval", "awaiting_approval", "needs_approval", "approval",
		"permission", "confirmation", "input", "input_required", "awaiting_input":
		st.summary.LiveState = "waiting_user"
		if strings.Contains(tel.AgentState, "approv") ||
			strings.Contains(tel.AgentState, "perm") ||
			strings.Contains(tel.AgentState, "confirm") {
			st.summary.WaitingReason = "approval"
		} else {
			st.summary.WaitingReason = "input"
		}
		st.summary.LastActivity = "Waiting for user confirmation / input"
	}

	h.broadcastLocked(
		model.SSEEnvelope{Type: "telemetry", Timestamp: ts, Data: tel},
		model.SSEEnvelope{Type: "session_update", Timestamp: ts, Data: st.summary},
	)
	h.mu.Unlock()
	return nil
}

// DecayStaleStates transitions sessions with no recent activity back to idle.
func (h *Hub) DecayStaleStates() {
	now := time.Now().UTC()
	h.mu.Lock()
	var updates []model.SSEEnvelope
	for _, st := range h.sessions {
		timeout := staleStateTimeout
		if st.summary.LiveState == "waiting_user" {
			timeout = waitingStateTimeout
		}
		if st.summary.LiveState != "idle" && !st.lastEventAt.IsZero() && now.Sub(st.lastEventAt) > timeout {
			st.summary.LiveState = "idle"
			st.summary.WaitingReason = ""
			st.summary.LastActivity = "Idle"
			updates = append(updates, model.SSEEnvelope{
				Type:      "session_update",
				Timestamp: now.Format(time.RFC3339Nano),
				Data:      st.summary,
			})
		}
	}
	if len(updates) > 0 {
		h.broadcastLocked(updates...)
	}
	h.mu.Unlock()
}

// BroadcastPing sends a lightweight keepalive ping to all SSE subscribers.
func (h *Hub) BroadcastPing() {
	h.mu.RLock()
	h.broadcastLocked(model.SSEEnvelope{
		Type:      "ping",
		Timestamp: nowRFC3339(),
		Data:      map[string]int{"sessions": len(h.sessions)},
	})
	h.mu.RUnlock()
}

func (h *Hub) getOrCreateLocked(convID string) *sessionStore {
	if st, ok := h.sessions[convID]; ok {
		return st
	}
	st := &sessionStore{
		summary: model.SessionSummary{
			ID:        convID,
			Title:     shortID(convID),
			UpdatedAt: nowRFC3339(),
			LiveState: "idle",
		},
	}
	h.sessions[convID] = st
	return st
}

func (h *Hub) mostRecentSessionID() string {
	h.mu.RLock()
	defer h.mu.RUnlock()
	list := h.listSessionsLocked()
	if len(list) == 0 {
		return ""
	}
	return list[0].ID
}

func (h *Hub) listSessionsLocked() []model.SessionSummary {
	out := make([]model.SessionSummary, 0, len(h.sessions))
	for _, st := range h.sessions {
		out = append(out, st.summary)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].UpdatedAt == out[j].UpdatedAt {
			return out[i].ID < out[j].ID
		}
		return out[i].UpdatedAt > out[j].UpdatedAt
	})
	return out
}

func (h *Hub) buildDetailLocked(st *sessionStore) model.SessionDetail {
	stepsCopy := make([]model.StepEvent, len(st.steps))
	copy(stepsCopy, st.steps)
	hooksCopy := make([]model.HookEvent, len(st.hooks))
	copy(hooksCopy, st.hooks)
	return model.SessionDetail{
		Summary:   st.summary,
		Steps:     stepsCopy,
		Hooks:     hooksCopy,
		Telemetry: st.telemetry,
	}
}

func (h *Hub) buildSnapshotLocked(requestedID string) model.SnapshotPayload {
	sessions := h.listSessionsLocked()
	snap := model.SnapshotPayload{
		Sessions:       sessions,
		HooksInstalled: h.hooksInstalled,
	}
	targetID := requestedID
	if targetID == "" && len(sessions) > 0 {
		targetID = sessions[0].ID
	}
	if targetID != "" {
		if st, ok := h.sessions[targetID]; ok {
			detail := h.buildDetailLocked(st)
			snap.ActiveSession = &detail
		}
	}
	return snap
}

func (h *Hub) broadcastLocked(envs ...model.SSEEnvelope) {
	if len(envs) == 0 || len(h.subs) == 0 {
		return
	}
	for ch := range h.subs {
		for _, env := range envs {
			select {
			case ch <- env:
			default:
				// Never block hub producers if a browser tab falls behind.
			}
		}
	}
}

func shortID(id string) string {
	if len(id) <= 8 {
		return id
	}
	return id[:8]
}

func makeTitle(content string) string {
	clean := strings.Join(strings.Fields(content), " ")
	if clean == "" {
		return ""
	}
	const maxRunes = 72
	if utf8.RuneCountInString(clean) <= maxRunes {
		return clean
	}
	runes := []rune(clean)
	return string(runes[:maxRunes-1]) + "…"
}

func nowRFC3339() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}

func parseTimeBestEffort(ts string) time.Time {
	if ts == "" {
		return time.Time{}
	}
	if t, err := time.Parse(time.RFC3339Nano, ts); err == nil {
		return t
	}
	if t, err := time.Parse(time.RFC3339, ts); err == nil {
		return t
	}
	return time.Time{}
}

func detectWaitingFromToolCalls(calls []model.ToolCall) (reason string, label string, waiting bool) {
	bestPriority := 0
	for _, tc := range calls {
		nameLower := strings.ToLower(strings.TrimSpace(tc.Name))
		switch nameLower {
		case "ask_question", "request_user_input", "ask_user", "ask_user_question",
			"confirm", "user_confirmation", "prompt_user":
			return "question", fmt.Sprintf("Waiting for user decision (%s)", tc.Name), true
		}

		if bestPriority < 2 && isApprovalRequired(tc.Args) {
			bestPriority = 2
			target := strings.TrimSpace(tc.Summary)
			if target == "" {
				target = tc.Name
			}
			reason = "approval"
			label = fmt.Sprintf("Waiting for approval (%s)", target)
			waiting = true
			continue
		}

		if bestPriority < 1 && isFeedbackRequested(tc.Args) {
			bestPriority = 1
			reason = "feedback"
			label = fmt.Sprintf("Waiting for feedback (%s)", tc.Name)
			waiting = true
		}
	}
	return reason, label, waiting
}

func lookupArgFold(args map[string]any, key string) (any, bool) {
	for k, v := range args {
		if strings.EqualFold(strings.TrimSpace(k), key) {
			return v, true
		}
	}
	return nil, false
}

func isArgBoolTrue(v any) bool {
	switch val := v.(type) {
	case bool:
		return val
	case string:
		return strings.EqualFold(strings.TrimSpace(val), "true")
	default:
		return false
	}
}

func isArgBoolFalse(v any) bool {
	switch val := v.(type) {
	case bool:
		return !val
	case string:
		return strings.EqualFold(strings.TrimSpace(val), "false")
	default:
		return false
	}
}

func isApprovalRequired(args map[string]any) bool {
	if len(args) == 0 {
		return false
	}
	if v, ok := lookupArgFold(args, "BypassSandbox"); ok && isArgBoolTrue(v) {
		return true
	}
	if v, ok := lookupArgFold(args, "with_escalated_permissions"); ok && isArgBoolTrue(v) {
		return true
	}
	if v, ok := lookupArgFold(args, "SafeToAutoRun"); ok && isArgBoolFalse(v) {
		return true
	}
	if v, ok := lookupArgFold(args, "sandbox_permissions"); ok {
		if s, isStr := v.(string); isStr && strings.EqualFold(strings.TrimSpace(s), "require_escalated") {
			return true
		}
	}
	return false
}

func isFeedbackRequested(args map[string]any) bool {
	if len(args) == 0 {
		return false
	}
	rawMeta, ok := lookupArgFold(args, "ArtifactMetadata")
	if !ok || rawMeta == nil {
		return false
	}
	switch meta := rawMeta.(type) {
	case map[string]any:
		if v, exists := lookupArgFold(meta, "RequestFeedback"); exists && isArgBoolTrue(v) {
			return true
		}
	case string:
		var parsed map[string]any
		if err := json.Unmarshal([]byte(meta), &parsed); err == nil {
			if v, exists := lookupArgFold(parsed, "RequestFeedback"); exists && isArgBoolTrue(v) {
				return true
			}
		}
		compact := strings.ReplaceAll(strings.ToLower(meta), " ", "")
		if strings.Contains(compact, `"requestfeedback":true`) {
			return true
		}
	}
	return false
}
