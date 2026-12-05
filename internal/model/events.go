package model

// ToolCall represents a single tool invocation emitted by the LLM planner.
type ToolCall struct {
	Name    string         `json:"name"`
	Args    map[string]any `json:"args,omitempty"`
	Summary string         `json:"summary,omitempty"`
}

// StepEvent represents a normalized step parsed from transcript.jsonl or Codex rollout JSONL.
type StepEvent struct {
	ConversationID  string     `json:"conversationId"`
	StepIndex       int        `json:"stepIndex"`
	Source          string     `json:"source"`
	Provider        string     `json:"provider,omitempty"` // agy, codex
	Kind            string     `json:"kind"`               // user_input, llm_turn, tool_result, other
	RawType         string     `json:"rawType"`
	Status          string     `json:"status"`
	CreatedAt       string     `json:"createdAt"`
	Model           string     `json:"model,omitempty"`
	InputTokens     int64      `json:"inputTokens,omitempty"`
	CacheReadTokens int64      `json:"cacheReadTokens,omitempty"`
	OutputTokens    int64      `json:"outputTokens,omitempty"`
	Thinking        string     `json:"thinking,omitempty"`
	Content         string     `json:"content,omitempty"`
	ContentLength   int        `json:"contentLength,omitempty"`
	Truncated       bool       `json:"truncated,omitempty"`
	ToolCalls       []ToolCall `json:"toolCalls,omitempty"`
	MatchedTool     string     `json:"matchedTool,omitempty"`
	DurationMs      int64      `json:"durationMs,omitempty"`
}

// HookEvent represents a lifecycle hook signal posted by `agy-pulse hook <EventName>`.
type HookEvent struct {
	Event             string         `json:"event"`
	ConversationID    string         `json:"conversationId"`
	ModelName         string         `json:"modelName,omitempty"`
	ToolName          string         `json:"toolName,omitempty"`
	ToolArgs          map[string]any `json:"toolArgs,omitempty"`
	Error             string         `json:"error,omitempty"`
	TerminationReason string         `json:"terminationReason,omitempty"`
	InvocationNum     int            `json:"invocationNum,omitempty"`
	Timestamp         string         `json:"timestamp"`
}

// SubagentInfo mirrors active subagent metadata from statusLine telemetry.
type SubagentInfo struct {
	Name   string `json:"name"`
	Role   string `json:"role"`
	Status string `json:"status"`
}

// TelemetryEvent represents a normalized statusLine telemetry snapshot.
type TelemetryEvent struct {
	ConversationID    string         `json:"conversationId"`
	ConversationTitle string         `json:"conversationTitle,omitempty"`
	AgentState        string         `json:"agentState,omitempty"`
	ModelDisplayName  string         `json:"modelDisplayName,omitempty"`
	ModelEffort       string         `json:"modelEffort,omitempty"`
	CycleMode         string         `json:"cycleMode,omitempty"`
	ContextUsedPct    *float64       `json:"contextUsedPct,omitempty"`
	ContextWindowSize int64          `json:"contextWindowSize,omitempty"`
	Subagents         []SubagentInfo `json:"subagents,omitempty"`
	Timestamp         string         `json:"timestamp"`
}

// SessionSummary captures live aggregated metrics and status for a conversation.
type SessionSummary struct {
	ID                   string          `json:"id"`
	Title                string          `json:"title"`
	Provider             string          `json:"provider,omitempty"` // agy, codex
	Model                string          `json:"model,omitempty"`
	UpdatedAt            string          `json:"updatedAt"`
	StepCount            int             `json:"stepCount"`
	LiveState            string          `json:"liveState"` // idle, thinking, tool_running, waiting_user, active
	WaitingReason        string          `json:"waitingReason,omitempty"`
	TotalInputTokens     int64           `json:"totalInputTokens"`
	TotalCacheReadTokens int64           `json:"totalCacheReadTokens"`
	TotalOutputTokens    int64           `json:"totalOutputTokens"`
	LLMRounds            int             `json:"llmRounds"`
	ToolCallsCount       int             `json:"toolCallsCount"`
	LastActivity         string          `json:"lastActivity,omitempty"`
	Telemetry            *TelemetryEvent `json:"telemetry,omitempty"`
}

// SessionDetail bundles full timeline data for a single session.
type SessionDetail struct {
	Summary   SessionSummary  `json:"summary"`
	Steps     []StepEvent     `json:"steps"`
	Hooks     []HookEvent     `json:"hooks"`
	Telemetry *TelemetryEvent `json:"telemetry,omitempty"`
}

// SnapshotPayload is delivered to SSE clients upon initial connection.
type SnapshotPayload struct {
	Sessions      []SessionSummary `json:"sessions"`
	ActiveSession *SessionDetail   `json:"activeSession,omitempty"`
	HooksInstalled bool            `json:"hooksInstalled"`
}

// SSEEnvelope wraps every event pushed over /api/events.
type SSEEnvelope struct {
	Type      string `json:"type"` // snapshot, step, hook, telemetry, session_update, ping
	Timestamp string `json:"timestamp"`
	Data      any    `json:"data"`
}
