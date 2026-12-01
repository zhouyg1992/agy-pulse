# AGY Pulse

Zero-dependency Go + HTML5 Canvas sidecar dashboard for visualizing live `agy` CLI ↔ LLM interactions in real time (方案 A).

## Features
- **Zero-change sidecar watching**: Incrementally tails `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl` (supports arbitrarily large NDJSON lines and partial writes).
- **Animated Topology Canvas**: Live particle streams between `USER / TUI`, `AGY CORE`, `LLM ENGINE`, and `TOOL SANDBOX` (`FS`, `SHELL`, `WEB`, `AGENT`, `MCP`).
- **Token & Prompt-Cache Waterfall**: Per-round stacked bar breakdown of `cache_read_tokens`, `input_tokens`, and `output_tokens` plus cache hit rate.
- **Optional Millisecond Lifecycle Hooks**: Non-intrusive `SessionStart`, `PreInvocation`, `PostToolUse`, `PostInvocation`, `Stop` hooks (intentionally omits `PreToolUse` so tool permission prompts are never altered).
- **Optional `statusLine` Tee**: Mirrors `agy` statusLine telemetry (context window %, model effort, subagents) while forwarding untouched stdin/stdout to `agybar`.

## Quickstart

```bash
go build -o agy-pulse ./cmd/agy-pulse
./agy-pulse
```

Open `http://127.0.0.1:4318`.

## Optional: Enable Millisecond Hook Precision

```bash
./agy-pulse install-hooks
```

This merges the `"agy-pulse"` key into `~/.gemini/config/hooks.json` while preserving all existing entries (such as `_otty`). Remove anytime with:

```bash
./agy-pulse uninstall-hooks
```

## Optional: `statusLine` Tee with `agybar`

In `~/.gemini/antigravity-cli/settings.json`, you can wrap `agybar`:

```json
"statusLine": {
  "type": "command",
  "command": "/Users/presence/code/github/agy-pulse/agy-pulse statusline-tee -- /Users/presence/.local/bin/agybar",
  "enabled": true
}
```
