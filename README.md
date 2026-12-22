<div align="center">

# AGY Pulse

**Real-time telemetry & 3D canvas visualization dashboard for Antigravity CLI (`agy`) and OpenAI Codex CLI — zero-dependency single Go binary.**

<p>
  <a href="https://github.com/zhouyg1992/agy-pulse/releases"><img src="https://img.shields.io/github/v/release/zhouyg1992/agy-pulse?color=orange&label=release" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-brightgreen" alt="License" /></a>
  <a href="https://go.dev/"><img src="https://img.shields.io/badge/Go-1.24+-00ADD8?logo=go&logoColor=white" alt="Go Version" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey" alt="Platform" />
  <a href="https://github.com/zhouyg1992/agy-pulse/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/zhouyg1992/agy-pulse/ci.yml?branch=main&logo=github&label=ci" alt="CI" /></a>
</p>

<p>
  <strong>English</strong> ·
  <a href="./README.zh-CN.md">简体中文</a>
</p>

</div>

---

## Features

- **Dual-Agent Zero-Config Sidecar Watching** — Incrementally tails both Antigravity (`~/.gemini/antigravity-cli/brain/*/transcript.jsonl`) and Codex CLI (`~/.codex/sessions/**/rollout-*.jsonl`, skipping background `guardian_review` rollouts). Seeds EOF baseline offsets for older historical sessions on startup to avoid SSE flooding.
- **Topbar Agent Switcher & Anti-Thrash Locking** — Switch seamlessly between **`All` | `AGY` | `Codex`** with live activity indicator dots, `Auto-Follow` cooldown protection, and automatic lock-on when selecting a session manually.
- **Animated Interactive Topology** — Horizontal `USER` — `AGY CORE` / `CODEX CORE (Runtime)` — `LLM ENGINE` main rail with single-line optical laser pulses, **8 draggable 3D LLM engine visual styles** (`Morph Matrix` default, `Point Cloud`, `Prism Sphere`, `Event Horizon`, `Dyson Rings`, `Toroidal Flux`, `4D Tesseract`, `Neural Lattice`) that dynamically accelerate and morph by live state and tool category, and orthogonal bus conduits feeding the `Tool Execution Dock` (`FS`, `SHELL`, `WEB`, `AGENT`, `MCP`).
- **Procedural Web Audio Telemetry FX** — Zero-dependency Web Audio API synthesizer with 3 presets (`Telemetry`, `Ambient`, `Notify`), per-node spatial stereo panning, volume slider, and background-tab filtering (playing `Done` & `Error` cues only when backgrounded).
- **Token & Prompt-Cache Waterfall** — Per-round breakdown of uncached `input_tokens`, `cache_read_tokens`, `output_tokens`, and cache hit percentage across both `agy` transcripts and Codex `token_usage_record` / `token_count` events.
- **Dark / Light Themes & Simulation** — Persistent dark/light theme toggle, historical session replay, and an interactive `Simulate Loop` demo mode.
- **Optional Millisecond Hooks & [`agybar`](https://github.com/zhouyg1992/agybar) Tee** — Merge non-blocking lifecycle hooks into `~/.gemini/config/hooks.json` (omitting `PreToolUse` so tool permission prompts remain untouched) or mirror `statusLine` telemetry while forwarding stdin/stdout to `agybar`.

---

## Installation

### Option 1: One-Line Installer (Recommended)

Downloads the prebuilt binary for your OS/architecture from GitHub Releases with SHA-256 checksum verification (no Go toolchain required):

```bash
curl -fsSL https://raw.githubusercontent.com/zhouyg1992/agy-pulse/main/install.sh | sh
```

Start the dashboard as a background daemon and open `http://127.0.0.1:4318`:

```bash
agy-pulse start --open
```

PID metadata and logs are stored in `~/.local/state/agy-pulse/` (you can also pass `-d` / `--daemon` to `agy-pulse serve`, or run `agy-pulse serve` in the foreground).

**Installer flags & environment variables:**

| Option / Env Var | Description |
| :--- | :--- |
| `--version vX.Y.Z` / `AGY_PULSE_VERSION` | Install a specific tag (defaults to latest release) |
| `--dir DIR` / `AGY_PULSE_BIN_DIR` | Target binary directory (defaults to `~/.local/bin`) |
| `--with-hooks` | Also run `agy-pulse install-hooks` after installing the binary |
| `--hooks-file PATH` | Custom `hooks.json` path when `--with-hooks` is set |
| `AGY_PULSE_DOWNLOAD_BASE` | Override release download base URL (mirrors/proxies) |

### Option 2: `go install`

```bash
go install github.com/zhouyg1992/agy-pulse/cmd/agy-pulse@latest
```

### Option 3: Build from Source

```bash
git clone https://github.com/zhouyg1992/agy-pulse.git
cd agy-pulse
go build -o agy-pulse ./cmd/agy-pulse
./agy-pulse serve
```

---

## Usage & CLI Reference

| Command / Flag | Description |
| :--- | :--- |
| `agy-pulse start [--open]` | Start as a background daemon (`--open` launches your browser with auth; accepts all `serve` flags) |
| `agy-pulse stop` | Stop the running background daemon |
| `agy-pulse restart` | Restart the background daemon |
| `agy-pulse status` | Show daemon running status, PID, URL, source, and log path |
| `agy-pulse logs [-n 50]` | Print the last `N` lines from `~/.local/state/agy-pulse/agy-pulse.log` |
| `agy-pulse token [--rotate]` | Print the current access token and login URL (pass `--rotate` to generate a new token) |
| `agy-pulse [serve] [-d]` | Start the sidecar HTTP/SSE server (`127.0.0.1:4318`; pass `-d`/`--daemon` for background) |
| `--token <tok>` / `--no-auth` | Provide a custom access token or disable auth (also configurable via `AGY_PULSE_TOKEN`) |
| `--source all\|agy\|codex` | Filter session discovery: all providers, Antigravity only, or Codex only |
| `--addr 127.0.0.1:4318` | Custom HTTP listen address |
| `--brain-dir <dirs>` | Comma-separated custom AGY brain root directories |
| `--codex-dir <dirs>` | Comma-separated custom Codex session root directories |
| `--dev-web <dir>` | Serve frontend assets from disk instead of embedded FS |
| `agy-pulse install-hooks` | Optional: install non-blocking `agy-pulse` hooks into `~/.gemini/config/hooks.json` |
| `agy-pulse uninstall-hooks` | Optional: remove `agy-pulse` hooks from `hooks.json` |
| `agy-pulse statusline-tee -- <cmd>` | Optional: mirror `agy` `statusLine` telemetry while passing stdin/stdout to `<cmd>` |
| `agy-pulse version` | Print the installed version |

### Token Security (Enabled by Default)

- On first startup, `agy-pulse` generates a random `ap_...` access token and persists it with `0600` permissions at `~/.local/state/agy-pulse/auth.token`.
- All `/api/sessions`, `/api/events`, `/api/hook`, and `/api/telemetry` endpoints require authentication (leaving `/api/health` and `/api/auth*` open for liveness checks and browser login).
- Passing `?token=...` (such as via `agy-pulse start --open`) sets an `HttpOnly` session cookie and strips the token from the URL bar; alternatively paste the token from `agy-pulse token` into the login prompt.
- `agy-pulse hook` and `agy-pulse statusline-tee` automatically read `auth.token` (or `AGY_PULSE_TOKEN`) and send `Authorization: Bearer <token>`.
- Rotate anytime with `agy-pulse token --rotate && agy-pulse restart`.

### Optional: `statusLine` Tee with `agybar`

Wrap `agybar` in `~/.gemini/antigravity-cli/settings.json`:

```json
{
  "statusLine": {
    "type": "command",
    "command": "~/.local/bin/agy-pulse statusline-tee -- ~/.local/bin/agybar",
    "enabled": true
  }
}
```

---

## Releasing via GitHub Actions

[`.github/workflows/ci.yml`](./.github/workflows/ci.yml) and [`.github/workflows/release.yml`](./.github/workflows/release.yml) run tests on `main`, cross-compile binaries for `darwin/arm64`, `darwin/amd64`, `linux/amd64`, and `linux/arm64` when a `v*` tag is pushed, generate `checksums.txt`, and publish the GitHub Release alongside `install.sh`:

```bash
git tag v0.1.0
git push origin v0.1.0
```

---

## License

[MIT](./LICENSE)
