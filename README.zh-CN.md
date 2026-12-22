<div align="center">

# AGY Pulse

**面向 Antigravity CLI (`agy`) 与 OpenAI Codex CLI 的零依赖 Go + HTML5 Canvas 实时遥测与 3D 可视化看板。**

<p>
  <a href="https://github.com/zhouyg1992/agy-pulse/releases"><img src="https://img.shields.io/github/v/release/zhouyg1992/agy-pulse?color=orange&label=release" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-brightgreen" alt="License" /></a>
  <a href="https://go.dev/"><img src="https://img.shields.io/badge/Go-1.24+-00ADD8?logo=go&logoColor=white" alt="Go Version" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey" alt="Platform" />
  <a href="https://github.com/zhouyg1992/agy-pulse/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/zhouyg1992/agy-pulse/ci.yml?branch=main&logo=github&label=ci" alt="CI" /></a>
</p>

<p>
  <a href="./README.md">English</a> ·
  <strong>简体中文</strong>
</p>

</div>

---

## 核心特性

- **双 Agent 零侵入实时监听** — 自动增量追踪 Antigravity（`~/.gemini/antigravity-cli/brain/*/transcript.jsonl`）与 Codex CLI（`~/.codex/sessions/**/rollout-*.jsonl`，自动跳过后台 `guardian_review`），启动时仅为历史老会话建立基线偏移，绝不刷屏或抢切画面。
- **顶部 Agent 切换器 & 防乱跳锁定** — 支持 **`All` | `AGY` | `Codex`** 一键切换并附带实时活跃绿灯；自带 `Auto-Follow` 防抖冷却与手动选择锁定，双端并行不串线。
- **动态互动拓扑画布** — `USER` — `AGY CORE` / `CODEX CORE (Runtime)` — `LLM ENGINE` 水平主轴搭配单线激光脉冲信号，并通过正交总线通道连接下方 `Tool Execution Dock`（`FS`、`SHELL`、`WEB`、`AGENT`、`MCP`）；LLM 核心内置 **8 种可鼠标 3D 拖拽的引擎视觉样式**（`Morph Matrix` 点阵粒子变形（默认）、`Point Cloud` 点阵球、`Prism Sphere` 拖尾光球、`Event Horizon` 黑洞吸积盘、`Dyson Rings` 戴森陀螺仪星环、`Toroidal Flux` 托卡马克磁环、`4D Tesseract` 四维超立方体、`Neural Lattice` 测地神经网络晶格），随思考阶段与工具类别动态变形加速。
- **Web Audio 实时遥测音效** — 零依赖纯 Web Audio API 程序化合成音效引擎，内置 3 种预设（`Telemetry`、`Ambient`、`Notify`），支持按节点立体声像定位、音量滑块调节与后台标签页智能降噪（切到后台时仅提示 `Done` 与 `Error`）。
- **Token 与 Prompt-Cache 瀑布图** — 逐轮展示非缓存输入（`input_tokens`）、缓存命中（`cache_read_tokens`）与输出 Token 分布及缓存命中率，兼容 Codex 的 `token_usage_record` / `token_count`。
- **黑/白双主题 & 一键模拟演示** — 支持深空暗黑与浅色主题持久化切换，支持重放历史会话与交互式 `Simulate Loop` 动画预览。
- **可选毫秒级 Hook 与 [`agybar`](https://github.com/zhouyg1992/agybar) 联动** — `install-hooks` 可将非阻塞生命周期 Hook 合并进 `~/.gemini/config/hooks.json`（保留现有条目并刻意跳过 `PreToolUse` 以免改动工具授权弹窗）；`statusline-tee` 可在镜像上下文占比、子代理等遥测数据的同时无损透传给 `agybar`。

---

## 安装方式

### 方式 1：一行命令安装（推荐）

直接从 GitHub Releases 下载对应平台的预编译单文件二进制（自动校验 SHA-256，无需安装 Go）：

```bash
curl -fsSL https://raw.githubusercontent.com/zhouyg1992/agy-pulse/main/install.sh | sh
```

安装完成后推荐以后台守护进程方式启动并自动打开浏览器：

```bash
agy-pulse start --open
```

访问 `http://127.0.0.1:4318`（PID 与运行日志保存在 `~/.local/state/agy-pulse/`，也可以用 `agy-pulse serve -d` 后台启动，或直接 `agy-pulse serve` 在前台运行）。

**常用安装脚本参数：**

| 参数 / 环境变量 | 说明 |
| :--- | :--- |
| `--version vX.Y.Z` / `AGY_PULSE_VERSION` | 安装指定版本（默认安装最新 Release） |
| `--dir DIR` / `AGY_PULSE_BIN_DIR` | 指定安装目录（默认 `~/.local/bin`） |
| `--with-hooks` | 安装二进制后顺便执行 `agy-pulse install-hooks` |
| `--hooks-file PATH` | 配合 `--with-hooks` 指定自定义 `hooks.json` 路径 |
| `AGY_PULSE_DOWNLOAD_BASE` | 覆盖默认的 GitHub Releases 下载前缀（镜像加速场景） |

### 方式 2：`go install`

```bash
go install github.com/zhouyg1992/agy-pulse/cmd/agy-pulse@latest
```

### 方式 3：源码编译

```bash
git clone https://github.com/zhouyg1992/agy-pulse.git
cd agy-pulse
go build -o agy-pulse ./cmd/agy-pulse
./agy-pulse serve
```

---

## 使用与 CLI 命令

| 命令 | 说明 |
| :--- | :--- |
| `agy-pulse start [--open]` | 以后台守护进程启动看板（`--open` 自动带 Token 打开浏览器，支持所有 `serve` 参数） |
| `agy-pulse stop` | 停止后台守护进程并清理 PID 文件 |
| `agy-pulse restart` | 重启后台守护进程 |
| `agy-pulse status` | 查看运行状态、PID、访问地址、监听来源与日志路径 |
| `agy-pulse logs [-n 50]` | 查看后台日志最后 `N` 行（默认 `~/.local/state/agy-pulse/agy-pulse.log`） |
| `agy-pulse token [--rotate]` | 查看当前访问 Token 与登录 URL（加 `--rotate` 轮换新 Token） |
| `agy-pulse [serve] [-d]` | 启动内置 HTTP/SSE 看板服务（前台运行；加 `-d`/`--daemon` 转后台） |
| `--token <tok>` / `--no-auth` | 自定义访问 Token 或显式关闭鉴权（也可通过 `AGY_PULSE_TOKEN` 环境变量传入） |
| `--source all\|agy\|codex` | 指定监听来源：全部、仅 Antigravity 或仅 Codex |
| `--addr 127.0.0.1:4318` | 自定义 HTTP 监听地址 |
| `--brain-dir <dirs>` | 自定义逗号分隔的 AGY brain 根目录 |
| `--codex-dir <dirs>` | 自定义逗号分隔的 Codex sessions 根目录 |
| `--dev-web <dir>` | 从本地目录热加载前端静态资源（调试用） |
| `agy-pulse install-hooks` | 可选：向 `~/.gemini/config/hooks.json` 写入非阻塞 `agy-pulse` Hook |
| `agy-pulse uninstall-hooks` | 可选：安全移除 `hooks.json` 中的 `agy-pulse` 条目 |
| `agy-pulse statusline-tee -- <cmd>` | 可选：分流 `agy` `statusLine` 数据并原样透传给下游命令（如 `agybar`） |
| `agy-pulse version` | 查看当前版本号 |

### 安全认证（默认开启 Token 鉴权）

- 首次启动会自动生成高强度随机 Token（格式 `ap_...`）并以 `0600` 权限保存在 `~/.local/state/agy-pulse/auth.token`。
- 除 `/api/health` 与 `/api/auth*` 外，所有 `/api/sessions`、`/api/events`、`/api/hook`、`/api/telemetry` 接口默认校验 Token；浏览器访问时可通过 `/?token=...` 一键登录或在弹窗粘贴 `agy-pulse token` 输出的密钥（登录成功后写入 `HttpOnly` Cookie 并清除 URL 参数）。
- 本地 `agy-pulse hook` 与 `agy-pulse statusline-tee` 会自动读取 `auth.token` 或 `AGY_PULSE_TOKEN` 并附带 `Authorization: Bearer` 请求头。
- 如需轮换密钥，执行 `agy-pulse token --rotate && agy-pulse restart`。

### 可选：与 `agybar` 状态栏联动

在 `~/.gemini/antigravity-cli/settings.json` 中用 `statusline-tee` 包裹 `agybar`：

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

## 发版流程（GitHub Releases）

本仓库配置了 [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) 与 [`.github/workflows/release.yml`](./.github/workflows/release.yml)。推送语义化版本 Tag 即自动完成测试、跨平台编译（`darwin/arm64`、`darwin/amd64`、`linux/amd64`、`linux/arm64`）、生成 `checksums.txt` 并发布 GitHub Release（同时附带 `install.sh`）：

```bash
git tag v0.1.0
git push origin v0.1.0
```

---

## 开源协议

[MIT](./LICENSE)
