package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/zhouyg1992/agy-pulse/internal/auth"
	"github.com/zhouyg1992/agy-pulse/internal/hooks"
	"github.com/zhouyg1992/agy-pulse/internal/server"
	"github.com/zhouyg1992/agy-pulse/internal/transcript"
	"github.com/zhouyg1992/agy-pulse/web"
)

var version = "0.7.0"

const defaultAddr = "127.0.0.1:4318"
const defaultURL = "http://" + defaultAddr

func main() {
	if len(os.Args) < 2 {
		os.Exit(runServe(nil))
	}

	sub := os.Args[1]
	switch sub {
	case "version", "-v", "--version":
		fmt.Printf("agy-pulse %s\n", version)
		os.Exit(0)
	case "help", "-h", "--help":
		printUsage()
		os.Exit(0)
	}

	if strings.HasPrefix(sub, "-") {
		os.Exit(runServe(os.Args[1:]))
	}

	switch sub {
	case "serve":
		os.Exit(runServe(os.Args[2:]))
	case "start":
		os.Exit(runStart(os.Args[2:]))
	case "stop":
		os.Exit(runStop(os.Args[2:]))
	case "restart":
		os.Exit(runRestart(os.Args[2:]))
	case "status":
		os.Exit(runStatus(os.Args[2:]))
	case "logs":
		os.Exit(runLogs(os.Args[2:]))
	case "token":
		os.Exit(runToken(os.Args[2:]))
	case "hook":
		os.Exit(runHook(os.Args[2:]))
	case "install-hooks":
		os.Exit(runInstallHooks(os.Args[2:]))
	case "uninstall-hooks":
		os.Exit(runUninstallHooks(os.Args[2:]))
	case "statusline-tee":
		os.Exit(runStatusLineTee(os.Args[2:]))
	default:
		fmt.Fprintf(os.Stderr, "unknown subcommand %q\n\n", sub)
		printUsage()
		os.Exit(2)
	}
}

func runServe(args []string) int {
	fsFlags := flag.NewFlagSet("serve", flag.ContinueOnError)
	addr := fsFlags.String("addr", defaultAddr, "HTTP listen address (host:port)")
	brainDirsFlag := fsFlags.String("brain-dir", "", "Comma-separated brain directories to watch (defaults to ~/.gemini/antigravity-cli/brain)")
	codexDirsFlag := fsFlags.String("codex-dir", "", "Comma-separated Codex session directories to watch (defaults to ~/.codex/sessions)")
	sourceFlag := fsFlags.String("source", "all", "Session sources to watch: all, agy, or codex")
	devWeb := fsFlags.String("dev-web", "", "Serve web assets from local directory instead of embedded FS")
	tokenFlag := fsFlags.String("token", "", "Access token (auto-generated in auth.token if omitted)")
	noAuth := fsFlags.Bool("no-auth", false, "Disable token authentication (not recommended)")
	var daemon bool
	fsFlags.BoolVar(&daemon, "d", false, "Run in background daemon mode")
	fsFlags.BoolVar(&daemon, "daemon", false, "Run in background daemon mode")
	if err := fsFlags.Parse(args); err != nil {
		return 2
	}

	if daemon {
		forwarded := []string{"--addr", *addr, "--source", *sourceFlag}
		if strings.TrimSpace(*brainDirsFlag) != "" {
			forwarded = append(forwarded, "--brain-dir", *brainDirsFlag)
		}
		if strings.TrimSpace(*codexDirsFlag) != "" {
			forwarded = append(forwarded, "--codex-dir", *codexDirsFlag)
		}
		if strings.TrimSpace(*devWeb) != "" {
			forwarded = append(forwarded, "--dev-web", *devWeb)
		}
		if *noAuth {
			forwarded = append(forwarded, "--no-auth")
		} else if strings.TrimSpace(*tokenFlag) != "" {
			forwarded = append(forwarded, "--token", strings.TrimSpace(*tokenFlag))
		}
		return runStart(forwarded)
	}

	var authToken string
	tokenFile := auth.DefaultTokenFilePath()
	if !*noAuth {
		var err error
		authToken, err = auth.LoadOrCreateToken(*tokenFlag, tokenFile)
		if err != nil {
			fmt.Fprintf(os.Stderr, "resolve auth token: %v\n", err)
			return 1
		}
	}

	defer removePIDFileIfMatches(pidFilePath(), os.Getpid())

	srcMode := strings.ToLower(strings.TrimSpace(*sourceFlag))
	if srcMode == "" {
		srcMode = "all"
	}
	if srcMode != "all" && srcMode != "agy" && srcMode != "codex" {
		fmt.Fprintf(os.Stderr, "invalid --source %q (must be all, agy, or codex)\n", *sourceFlag)
		return 2
	}

	var brainDirs []string
	if srcMode == "all" || srcMode == "agy" {
		if strings.TrimSpace(*brainDirsFlag) != "" {
			for _, p := range strings.Split(*brainDirsFlag, ",") {
				if trimmed := strings.TrimSpace(p); trimmed != "" {
					brainDirs = append(brainDirs, trimmed)
				}
			}
		} else {
			brainDirs = transcript.DefaultBrainDirs()
		}
	}

	var codexDirs []string
	if srcMode == "all" || srcMode == "codex" {
		if strings.TrimSpace(*codexDirsFlag) != "" {
			for _, p := range strings.Split(*codexDirsFlag, ",") {
				if trimmed := strings.TrimSpace(p); trimmed != "" {
					codexDirs = append(codexDirs, trimmed)
				}
			}
		} else {
			codexDirs = transcript.DefaultCodexDirs()
		}
	}

	hooksInstalled := hooks.IsInstalled(hooks.DefaultHooksFilePath())
	hub := server.NewHub(hooksInstalled)

	watcher := transcript.NewMultiWatcher(brainDirs, codexDirs, hub.IngestSteps)
	if err := watcher.SyncInitial(); err != nil {
		fmt.Fprintf(os.Stderr, "initial transcript sync warning: %v\n", err)
	}

	var staticFS fs.FS = web.Assets
	if strings.TrimSpace(*devWeb) != "" {
		staticFS = os.DirFS(*devWeb)
	}

	httpServer := &http.Server{
		Addr:              *addr,
		Handler:           server.NewHandlerWithToken(hub, staticFS, authToken),
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go watcher.Run(ctx)

	go func() {
		pingTicker := time.NewTicker(15 * time.Second)
		defer pingTicker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-pingTicker.C:
				hub.DecayStaleStates()
				hub.BroadcastPing()
			}
		}
	}()

	go func() {
		<-ctx.Done()
		shutCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(shutCtx)
	}()

	dashURL := normalizeDashboardURL(*addr)
	if authToken != "" {
		fmt.Printf("AGY Pulse running at %s\n", buildLoginURL(dashURL, authToken))
		fmt.Printf("Auth token file: %s\n", tokenFile)
	} else {
		fmt.Printf("AGY Pulse running at %s (auth disabled)\n", dashURL)
	}
	if len(brainDirs) > 0 {
		fmt.Printf("Watching AGY brain dir(s): %s\n", strings.Join(brainDirs, ", "))
	}
	if len(codexDirs) > 0 {
		fmt.Printf("Watching Codex session dir(s): %s\n", strings.Join(codexDirs, ", "))
	}
	fmt.Printf("Hooks installed: %v\n", hooksInstalled)

	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		fmt.Fprintf(os.Stderr, "server error: %v\n", err)
		return 1
	}
	return 0
}

func runHook(args []string) int {
	fsFlags := flag.NewFlagSet("hook", flag.ContinueOnError)
	targetURL := fsFlags.String("url", defaultURL, "AGY Pulse server URL")
	tokenFlag := fsFlags.String("token", "", "Bearer auth token (defaults to AGY_PULSE_TOKEN or auth.token)")
	if err := fsFlags.Parse(args); err != nil {
		fmt.Println("{}")
		return 0
	}
	eventName := ""
	if fsFlags.NArg() > 0 {
		eventName = fsFlags.Arg(0)
	}
	tok := auth.ReadStoredToken(*tokenFlag, auth.DefaultTokenFilePath())
	_ = hooks.SendHookWithToken(eventName, os.Stdin, os.Stdout, *targetURL, tok)
	return 0
}

func runInstallHooks(args []string) int {
	fsFlags := flag.NewFlagSet("install-hooks", flag.ContinueOnError)
	hooksFile := fsFlags.String("hooks-file", hooks.DefaultHooksFilePath(), "Path to hooks.json")
	targetURL := fsFlags.String("url", defaultURL, "AGY Pulse server URL")
	if err := fsFlags.Parse(args); err != nil {
		return 2
	}

	exe, err := os.Executable()
	if err != nil {
		fmt.Fprintf(os.Stderr, "resolve executable path: %v\n", err)
		return 1
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}

	urlArg := ""
	if *targetURL != defaultURL {
		urlArg = *targetURL
	}
	if err := hooks.InstallHooks(*hooksFile, exe, urlArg); err != nil {
		fmt.Fprintf(os.Stderr, "install hooks failed: %v\n", err)
		return 1
	}
	fmt.Printf("Installed agy-pulse hooks into %s (preserved all existing hooks).\n", *hooksFile)
	return 0
}

func runUninstallHooks(args []string) int {
	fsFlags := flag.NewFlagSet("uninstall-hooks", flag.ContinueOnError)
	hooksFile := fsFlags.String("hooks-file", hooks.DefaultHooksFilePath(), "Path to hooks.json")
	if err := fsFlags.Parse(args); err != nil {
		return 2
	}
	if err := hooks.UninstallHooks(*hooksFile); err != nil {
		fmt.Fprintf(os.Stderr, "uninstall hooks failed: %v\n", err)
		return 1
	}
	fmt.Printf("Removed agy-pulse hooks from %s.\n", *hooksFile)
	return 0
}

func runStatusLineTee(args []string) int {
	fsFlags := flag.NewFlagSet("statusline-tee", flag.ContinueOnError)
	targetURL := fsFlags.String("url", defaultURL, "AGY Pulse server URL")
	tokenFlag := fsFlags.String("token", "", "Bearer auth token (defaults to AGY_PULSE_TOKEN or auth.token)")
	if err := fsFlags.Parse(args); err != nil {
		return 2
	}
	downstream := fsFlags.Args()
	tok := auth.ReadStoredToken(*tokenFlag, auth.DefaultTokenFilePath())
	if err := hooks.StatusLineTeeWithToken(os.Stdin, os.Stdout, os.Stderr, *targetURL, tok, downstream); err != nil {
		return 1
	}
	return 0
}

func printUsage() {
	fmt.Print(`AGY Pulse — Real-time sidecar telemetry dashboard for agy & Codex CLI

Usage:
  agy-pulse start [--open] [--addr 127.0.0.1:4318] [--source all|agy|codex] [--token <tok>|--no-auth] [--brain-dir <dir>] [--codex-dir <dir>]
  agy-pulse stop | restart | status | logs [-n 50]
  agy-pulse token [--rotate] [--addr 127.0.0.1:4318]
  agy-pulse [serve] [-d|--daemon] [--addr 127.0.0.1:4318] [--source all|agy|codex] [--token <tok>|--no-auth] [--brain-dir <dir>] [--codex-dir <dir>] [--dev-web <dir>]
  agy-pulse hook <EventName> [--url http://127.0.0.1:4318] [--token <tok>]
  agy-pulse install-hooks [--hooks-file ~/.gemini/config/hooks.json] [--url http://127.0.0.1:4318]
  agy-pulse uninstall-hooks [--hooks-file ~/.gemini/config/hooks.json]
  agy-pulse statusline-tee [--url http://127.0.0.1:4318] [--token <tok>] -- <cmd> [args...]
  agy-pulse version
`)
}
