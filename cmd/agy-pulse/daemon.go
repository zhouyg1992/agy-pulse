package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/zhouyg1992/agy-pulse/internal/auth"
)

type pidMetadata struct {
	PID       int    `json:"pid"`
	Addr      string `json:"addr"`
	URL       string `json:"url"`
	Source    string `json:"source"`
	StartedAt string `json:"startedAt"`
}

func stateDir() string {
	return auth.StateDir()
}

func pidFilePath() string {
	return filepath.Join(stateDir(), "agy-pulse.pid")
}

func logFilePath() string {
	return filepath.Join(stateDir(), "agy-pulse.log")
}

func normalizeDashboardURL(addr string) string {
	trimmed := strings.TrimSpace(addr)
	if trimmed == "" {
		return defaultURL
	}
	if strings.HasPrefix(trimmed, ":") {
		return "http://127.0.0.1" + trimmed
	}
	host, port, err := net.SplitHostPort(trimmed)
	if err != nil {
		return "http://" + trimmed
	}
	switch host {
	case "", "0.0.0.0", "::", "[::]":
		host = "127.0.0.1"
	}
	return "http://" + net.JoinHostPort(host, port)
}

func readPIDFile(path string) (pidMetadata, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return pidMetadata{}, err
	}
	var meta pidMetadata
	if err := json.Unmarshal(data, &meta); err != nil {
		return pidMetadata{}, err
	}
	if meta.PID <= 0 {
		return pidMetadata{}, errors.New("invalid pid in pidfile")
	}
	return meta, nil
}

func writePIDFile(path string, meta pidMetadata) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(data, '\n'), 0o644)
}

func removePIDFileIfMatches(path string, pid int) {
	meta, err := readPIDFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return
		}
		_ = os.Remove(path)
		return
	}
	if meta.PID == pid {
		_ = os.Remove(path)
	}
}

func isProcessAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	err := syscall.Kill(pid, 0)
	return err == nil || errors.Is(err, syscall.EPERM)
}

func waitForHealth(baseURL string, pid int, timeout time.Duration) error {
	healthURL := strings.TrimRight(baseURL, "/") + "/api/health"
	client := &http.Client{Timeout: 400 * time.Millisecond}
	deadline := time.Now().Add(timeout)

	for {
		if pid > 0 && !isProcessAlive(pid) {
			return fmt.Errorf("process %d exited prematurely", pid)
		}
		resp, err := client.Get(healthURL)
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				return nil
			}
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("timed out waiting for %s", healthURL)
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "linux":
		cmd = exec.Command("xdg-open", url)
	default:
		return
	}
	_ = cmd.Start()
}

func tailFileLines(path string, n int) ([]string, error) {
	if n <= 0 {
		return nil, nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	text := strings.ReplaceAll(string(data), "\r\n", "\n")
	text = strings.TrimRight(text, "\n")
	if text == "" {
		return nil, nil
	}
	lines := strings.Split(text, "\n")
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return lines, nil
}

func runStart(args []string) int {
	fsFlags := flag.NewFlagSet("start", flag.ContinueOnError)
	addr := fsFlags.String("addr", defaultAddr, "HTTP listen address (host:port)")
	brainDirs := fsFlags.String("brain-dir", "", "Comma-separated brain directories to watch")
	codexDirs := fsFlags.String("codex-dir", "", "Comma-separated Codex session directories to watch")
	source := fsFlags.String("source", "all", "Session sources to watch: all, agy, or codex")
	devWeb := fsFlags.String("dev-web", "", "Serve web assets from local directory")
	tokenFlag := fsFlags.String("token", "", "Access token (auto-generated in auth.token if omitted)")
	noAuth := fsFlags.Bool("no-auth", false, "Disable token authentication (not recommended)")
	openFlag := fsFlags.Bool("open", false, "Open dashboard in default browser after starting")
	if err := fsFlags.Parse(args); err != nil {
		return 2
	}

	var authToken string
	if !*noAuth {
		var err error
		authToken, err = auth.LoadOrCreateToken(*tokenFlag, auth.DefaultTokenFilePath())
		if err != nil {
			fmt.Fprintf(os.Stderr, "resolve auth token: %v\n", err)
			return 1
		}
	}

	pidPath := pidFilePath()
	if meta, err := readPIDFile(pidPath); err == nil {
		if isProcessAlive(meta.PID) {
			dashURL := meta.URL
			if dashURL == "" {
				dashURL = normalizeDashboardURL(meta.Addr)
			}
			fmt.Printf("AGY Pulse is already running (pid %d) at %s\n", meta.PID, dashURL)
			if authToken != "" {
				fmt.Println("Run 'agy-pulse token' to view access URL.")
			}
			if *openFlag {
				openBrowser(buildLoginURL(dashURL, authToken))
			}
			return 0
		}
		_ = os.Remove(pidPath)
	}

	exe, err := os.Executable()
	if err != nil {
		fmt.Fprintf(os.Stderr, "resolve executable: %v\n", err)
		return 1
	}

	logPath := logFilePath()
	if err := os.MkdirAll(filepath.Dir(logPath), 0o755); err != nil {
		fmt.Fprintf(os.Stderr, "create state dir: %v\n", err)
		return 1
	}
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		fmt.Fprintf(os.Stderr, "open log file: %v\n", err)
		return 1
	}
	defer logFile.Close()

	childArgs := []string{"serve", "--addr", *addr, "--source", *source}
	if strings.TrimSpace(*brainDirs) != "" {
		childArgs = append(childArgs, "--brain-dir", *brainDirs)
	}
	if strings.TrimSpace(*codexDirs) != "" {
		childArgs = append(childArgs, "--codex-dir", *codexDirs)
	}
	if strings.TrimSpace(*devWeb) != "" {
		childArgs = append(childArgs, "--dev-web", *devWeb)
	}
	if *noAuth {
		childArgs = append(childArgs, "--no-auth")
	} else if strings.TrimSpace(*tokenFlag) != "" {
		childArgs = append(childArgs, "--token", strings.TrimSpace(*tokenFlag))
	}

	cmd := exec.Command(exe, childArgs...)
	cmd.Stdin = nil
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}

	if err := cmd.Start(); err != nil {
		fmt.Fprintf(os.Stderr, "failed to start daemon: %v\n", err)
		return 1
	}

	dashURL := normalizeDashboardURL(*addr)
	meta := pidMetadata{
		PID:       cmd.Process.Pid,
		Addr:      *addr,
		URL:       dashURL,
		Source:    *source,
		StartedAt: time.Now().UTC().Format(time.RFC3339),
	}
	if err := writePIDFile(pidPath, meta); err != nil {
		_ = cmd.Process.Kill()
		fmt.Fprintf(os.Stderr, "write pidfile: %v\n", err)
		return 1
	}

	if err := waitForHealth(dashURL, cmd.Process.Pid, 3*time.Second); err != nil {
		_ = cmd.Process.Kill()
		removePIDFileIfMatches(pidPath, cmd.Process.Pid)
		fmt.Fprintf(os.Stderr, "AGY Pulse failed to become ready: %v\n", err)
		if lines, lerr := tailFileLines(logPath, 20); lerr == nil && len(lines) > 0 {
			fmt.Fprintln(os.Stderr, "--- recent log output ---")
			for _, ln := range lines {
				fmt.Fprintln(os.Stderr, ln)
			}
		}
		return 1
	}

	_ = cmd.Process.Release()
	fmt.Printf("AGY Pulse started in background (pid %d)\n", meta.PID)
	fmt.Printf("Dashboard: %s\n", dashURL)
	if authToken != "" {
		fmt.Println("Auth:      enabled (run 'agy-pulse token' to view access URL)")
	} else {
		fmt.Println("Auth:      disabled (--no-auth)")
	}
	fmt.Printf("Logs:      %s\n", logPath)
	if *openFlag {
		openBrowser(buildLoginURL(dashURL, authToken))
	}
	return 0
}

func buildLoginURL(baseURL, token string) string {
	trimmed := strings.TrimRight(baseURL, "/")
	if strings.TrimSpace(token) == "" {
		return trimmed
	}
	return trimmed + "/?token=" + url.QueryEscape(token)
}

func runToken(args []string) int {
	fsFlags := flag.NewFlagSet("token", flag.ContinueOnError)
	rotate := fsFlags.Bool("rotate", false, "Generate and save a new random token")
	addr := fsFlags.String("addr", "", "Dashboard address used in printed access URL")
	if err := fsFlags.Parse(args); err != nil {
		return 2
	}

	tokPath := auth.DefaultTokenFilePath()
	var tok string
	var err error
	if *rotate {
		tok, err = auth.RotateToken(tokPath)
	} else {
		tok, err = auth.LoadOrCreateToken("", tokPath)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "token error: %v\n", err)
		return 1
	}

	dashURL := defaultURL
	daemonRunning := false
	if meta, perr := readPIDFile(pidFilePath()); perr == nil && isProcessAlive(meta.PID) {
		daemonRunning = true
		if meta.URL != "" {
			dashURL = meta.URL
		} else if meta.Addr != "" {
			dashURL = normalizeDashboardURL(meta.Addr)
		}
	}
	if strings.TrimSpace(*addr) != "" {
		dashURL = normalizeDashboardURL(*addr)
	}

	fmt.Printf("Token:      %s\n", tok)
	fmt.Printf("Token file: %s\n", tokPath)
	fmt.Printf("Login URL:  %s\n", buildLoginURL(dashURL, tok))
	if *rotate && daemonRunning {
		fmt.Println("Note: daemon is running; run 'agy-pulse restart' to apply the rotated token.")
	}
	return 0
}

func runStop(args []string) int {
	fsFlags := flag.NewFlagSet("stop", flag.ContinueOnError)
	if err := fsFlags.Parse(args); err != nil {
		return 2
	}

	pidPath := pidFilePath()
	meta, err := readPIDFile(pidPath)
	if err != nil {
		if !os.IsNotExist(err) {
			_ = os.Remove(pidPath)
		}
		fmt.Println("AGY Pulse is not running.")
		return 0
	}

	if !isProcessAlive(meta.PID) {
		_ = os.Remove(pidPath)
		fmt.Println("AGY Pulse is not running (cleaned up stale PID file).")
		return 0
	}

	_ = syscall.Kill(meta.PID, syscall.SIGTERM)
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if !isProcessAlive(meta.PID) {
			break
		}
		time.Sleep(80 * time.Millisecond)
	}
	if isProcessAlive(meta.PID) {
		_ = syscall.Kill(meta.PID, syscall.SIGKILL)
		time.Sleep(100 * time.Millisecond)
	}

	removePIDFileIfMatches(pidPath, meta.PID)
	fmt.Printf("Stopped AGY Pulse (pid %d).\n", meta.PID)
	return 0
}

func runRestart(args []string) int {
	_ = runStop(nil)
	return runStart(args)
}

func runStatus(args []string) int {
	fsFlags := flag.NewFlagSet("status", flag.ContinueOnError)
	if err := fsFlags.Parse(args); err != nil {
		return 2
	}

	pidPath := pidFilePath()
	logPath := logFilePath()
	meta, err := readPIDFile(pidPath)
	if err != nil || !isProcessAlive(meta.PID) {
		if err == nil {
			_ = os.Remove(pidPath)
		}
		fmt.Println("Status: stopped")
		fmt.Printf("Logs:   %s\n", logPath)
		return 1
	}

	dashURL := meta.URL
	if dashURL == "" {
		dashURL = normalizeDashboardURL(meta.Addr)
	}
	healthy := waitForHealth(dashURL, meta.PID, 350*time.Millisecond) == nil
	healthLabel := "running"
	if !healthy {
		healthLabel = "running (healthcheck unreachable)"
	}

	fmt.Printf("Status:  %s\n", healthLabel)
	fmt.Printf("PID:     %d\n", meta.PID)
	fmt.Printf("URL:     %s\n", dashURL)
	if meta.Source != "" {
		fmt.Printf("Source:  %s\n", meta.Source)
	}
	if meta.StartedAt != "" {
		fmt.Printf("Started: %s\n", meta.StartedAt)
	}
	fmt.Printf("Logs:    %s\n", logPath)
	return 0
}

func runLogs(args []string) int {
	fsFlags := flag.NewFlagSet("logs", flag.ContinueOnError)
	n := fsFlags.Int("n", 50, "Number of trailing log lines to show")
	if err := fsFlags.Parse(args); err != nil {
		return 2
	}

	logPath := logFilePath()
	lines, err := tailFileLines(logPath, *n)
	if err != nil {
		if os.IsNotExist(err) {
			fmt.Printf("No logs yet at %s\n", logPath)
			return 0
		}
		fmt.Fprintf(os.Stderr, "read log file: %v\n", err)
		return 1
	}
	for _, ln := range lines {
		fmt.Println(ln)
	}
	return 0
}
