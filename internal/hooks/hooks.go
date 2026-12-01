package hooks

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/zhouyg1992/agy-pulse/internal/auth"
	"github.com/zhouyg1992/agy-pulse/internal/model"
)

const HookKey = "agy-pulse"

type rawHookStdin struct {
	ConversationID    string `json:"conversationId"`
	ModelName         string `json:"modelName"`
	HookEventName     string `json:"hookEventName"`
	Error             string `json:"error"`
	TerminationReason string `json:"terminationReason"`
	InvocationNum     int    `json:"invocationNum"`
	ToolCall          *struct {
		Name string         `json:"name"`
		Args map[string]any `json:"args"`
	} `json:"toolCall"`
}

// DefaultHooksFilePath returns ~/.gemini/config/hooks.json.
func DefaultHooksFilePath() string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return filepath.Join(".gemini", "config", "hooks.json")
	}
	return filepath.Join(home, ".gemini", "config", "hooks.json")
}

// IsInstalled reports whether hooks.json contains the "agy-pulse" hook entry.
func IsInstalled(hooksFilePath string) bool {
	if hooksFilePath == "" {
		hooksFilePath = DefaultHooksFilePath()
	}
	data, err := os.ReadFile(hooksFilePath)
	if err != nil {
		return false
	}
	var root map[string]any
	if err := json.Unmarshal(data, &root); err != nil {
		return false
	}
	_, ok := root[HookKey]
	return ok
}

// SendHook reads an agy hook payload from stdin, forwards a normalized HookEvent
// to targetURL/api/hook with a strict 200ms timeout (using stored auth token if any),
// and always writes "{}\n" to stdout.
func SendHook(eventName string, stdin io.Reader, stdout io.Writer, targetURL string) error {
	return SendHookWithToken(eventName, stdin, stdout, targetURL, auth.ReadStoredToken("", auth.DefaultTokenFilePath()))
}

// SendHookWithToken forwards a normalized HookEvent using an explicit Bearer token when non-empty.
func SendHookWithToken(eventName string, stdin io.Reader, stdout io.Writer, targetURL, token string) error {
	defer func() {
		_, _ = io.WriteString(stdout, "{}\n")
	}()

	rawBytes, _ := io.ReadAll(io.LimitReader(stdin, 512*1024))
	var in rawHookStdin
	if len(bytes.TrimSpace(rawBytes)) > 0 {
		_ = json.Unmarshal(rawBytes, &in)
	}

	evName := strings.TrimSpace(eventName)
	if evName == "" {
		evName = in.HookEventName
	}

	ev := model.HookEvent{
		Event:             evName,
		ConversationID:    in.ConversationID,
		ModelName:         in.ModelName,
		Error:             in.Error,
		TerminationReason: in.TerminationReason,
		InvocationNum:     in.InvocationNum,
		Timestamp:         time.Now().UTC().Format(time.RFC3339Nano),
	}
	if in.ToolCall != nil {
		ev.ToolName = in.ToolCall.Name
		ev.ToolArgs = in.ToolCall.Args
	}

	body, err := json.Marshal(ev)
	if err != nil {
		return nil
	}

	endpoint := strings.TrimRight(targetURL, "/") + "/api/hook"
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil
	}
	req.Header.Set("Content-Type", "application/json")
	if tok := strings.TrimSpace(token); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}

	client := &http.Client{Timeout: 200 * time.Millisecond}
	resp, err := client.Do(req)
	if err == nil && resp != nil {
		_ = resp.Body.Close()
	}
	return nil
}

// InstallHooks merges the non-intrusive "agy-pulse" hook entry into hooksFilePath
// without disturbing existing keys such as "_otty".
// Note: PreToolUse is intentionally omitted so agy-pulse never alters tool permission decisions.
func InstallHooks(hooksFilePath, binaryPath, targetURL string) error {
	if hooksFilePath == "" {
		hooksFilePath = DefaultHooksFilePath()
	}
	root, err := readJSONObject(hooksFilePath)
	if err != nil {
		return err
	}

	urlFlag := ""
	if trimmed := strings.TrimSpace(targetURL); trimmed != "" {
		urlFlag = fmt.Sprintf(" --url %s", shellQuote(trimmed))
	}
	cmdFor := func(event string) string {
		return fmt.Sprintf("%s hook %s%s", shellQuote(binaryPath), event, urlFlag)
	}
	flatHandler := func(event string) []map[string]any {
		return []map[string]any{
			{
				"type":    "command",
				"command": cmdFor(event),
				"timeout": 1,
			},
		}
	}

	root[HookKey] = map[string]any{
		"SessionStart":   flatHandler("SessionStart"),
		"PreInvocation":  flatHandler("PreInvocation"),
		"PostInvocation": flatHandler("PostInvocation"),
		"Stop":           flatHandler("Stop"),
		"PostToolUse": []map[string]any{
			{
				"matcher": "*",
				"hooks":   flatHandler("PostToolUse"),
			},
		},
	}

	return writeJSONObjectAtomic(hooksFilePath, root)
}

// UninstallHooks removes the "agy-pulse" key from hooksFilePath while preserving all other entries.
func UninstallHooks(hooksFilePath string) error {
	if hooksFilePath == "" {
		hooksFilePath = DefaultHooksFilePath()
	}
	if _, err := os.Stat(hooksFilePath); os.IsNotExist(err) {
		return nil
	}
	root, err := readJSONObject(hooksFilePath)
	if err != nil {
		return err
	}
	delete(root, HookKey)
	return writeJSONObjectAtomic(hooksFilePath, root)
}

// StatusLineTee reads statusLine JSON from stdin, asynchronously forwards a copy to targetURL/api/telemetry
// (attaching the stored auth token if present), and executes downstreamCmd with identical stdin/stdout/stderr.
func StatusLineTee(stdin io.Reader, stdout, stderr io.Writer, targetURL string, downstreamCmd []string) error {
	return StatusLineTeeWithToken(stdin, stdout, stderr, targetURL, auth.ReadStoredToken("", auth.DefaultTokenFilePath()), downstreamCmd)
}

// StatusLineTeeWithToken forwards statusLine telemetry with an explicit Bearer token when non-empty.
func StatusLineTeeWithToken(stdin io.Reader, stdout, stderr io.Writer, targetURL, token string, downstreamCmd []string) error {
	rawBytes, err := io.ReadAll(io.LimitReader(stdin, 2*1024*1024))
	if err != nil {
		return err
	}

	doneCh := make(chan struct{})
	go func() {
		defer close(doneCh)
		if len(bytes.TrimSpace(rawBytes)) == 0 {
			return
		}
		endpoint := strings.TrimRight(targetURL, "/") + "/api/telemetry"
		ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
		defer cancel()
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(rawBytes))
		if reqErr != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		if tok := strings.TrimSpace(token); tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		client := &http.Client{Timeout: 100 * time.Millisecond}
		resp, doErr := client.Do(req)
		if doErr == nil && resp != nil {
			_ = resp.Body.Close()
		}
	}()

	var cmdErr error
	if len(downstreamCmd) > 0 {
		cmd := exec.Command(downstreamCmd[0], downstreamCmd[1:]...)
		cmd.Stdin = bytes.NewReader(rawBytes)
		cmd.Stdout = stdout
		cmd.Stderr = stderr
		cmdErr = cmd.Run()
	}

	select {
	case <-doneCh:
	case <-time.After(110 * time.Millisecond):
	}
	return cmdErr
}

func readJSONObject(path string) (map[string]any, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return map[string]any{}, nil
		}
		return nil, err
	}
	if len(bytes.TrimSpace(data)) == 0 {
		return map[string]any{}, nil
	}
	var root map[string]any
	if err := json.Unmarshal(data, &root); err != nil {
		return nil, fmt.Errorf("parse %s: %w", path, err)
	}
	if root == nil {
		root = map[string]any{}
	}
	return root, nil
}

func writeJSONObjectAtomic(path string, obj map[string]any) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	out, err := json.MarshalIndent(obj, "", "  ")
	if err != nil {
		return err
	}
	out = append(out, '\n')

	tmp, err := os.CreateTemp(dir, ".hooks-*.json")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(out); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return os.Rename(tmpPath, path)
}

func shellQuote(s string) string {
	if s == "" {
		return "''"
	}
	if !strings.ContainsAny(s, " \t\n'\"\\$`!*?&()[]{}<>|;") {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", "'\\''") + "'"
}
