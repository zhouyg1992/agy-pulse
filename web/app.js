// AGY Pulse — Client-side SSE telemetry, Canvas 2D topology & inspector
import { createPulseAudio } from "./audio.js";
import {
  isValidLLMStyle,
  resetExtendedLLMStyleState,
  drawExtendedLLMStyle,
} from "./llm-styles.js";

const audio = createPulseAudio();

const savedProviderFilter = (() => {
  try {
    const v = localStorage.getItem("agy-pulse.provider") || "all";
    return v === "agy" || v === "codex" ? v : "all";
  } catch {
    return "all";
  }
})();

const savedTheme = (() => {
  try {
    return localStorage.getItem("agy-pulse.theme") === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
})();

const savedLLMStyle = (() => {
  try {
    const stored = localStorage.getItem("agy-pulse.llmStyle") || "";
    return isValidLLMStyle(stored) ? stored : "morph-matrix";
  } catch {
    return "morph-matrix";
  }
})();

const state = {
  sessions: [],
  activeSessionId: "",
  steps: [],
  hooks: [],
  telemetry: null,
  hooksInstalled: false,
  autoFollow: true,
  autoScroll: true,
  filter: "all",
  providerFilter: savedProviderFilter,
  lastAutoSwitchAt: 0,
  lastActiveEventAt: 0,
  liveState: "idle",
  waitingReason: "",
  waitingEpisodeId: 0,
  waitingDismissKey: 0,
  modelName: "—",
  simulating: false,
  replayTimers: [],
  activeTools: new Map(), // category -> { name, expiresAt }
  lastToolCategory: "",
  pendingToolCategories: [],
  morphToolHold: null, // { category: string, until: number }
  llmThinkingUntil: 0,
  morphTransient: null, // { kind: "done" | "error", until: number }
  theme: savedTheme,
  llmStyle: savedLLMStyle,
  lastActivityText: "Waiting for live agy activity…",
};

// DOM references
const dom = {
  livePill: document.getElementById("live-pill"),
  livePillText: document.getElementById("live-pill-text"),
  agentSwitch: document.getElementById("agent-switch"),
  dotAgy: document.getElementById("dot-agy"),
  dotCodex: document.getElementById("dot-codex"),
  sessionSelect: document.getElementById("session-select"),
  followBtn: document.getElementById("follow-btn"),
  modelBadgeText: document.getElementById("model-badge-text"),
  contextBadge: document.getElementById("context-badge"),
  contextBadgeText: document.getElementById("context-badge-text"),
  hooksDot: document.getElementById("hooks-dot"),
  hooksBadgeText: document.getElementById("hooks-badge-text"),
  replayBtn: document.getElementById("replay-btn"),
  simulateBtn: document.getElementById("simulate-btn"),
  audioControl: document.getElementById("audio-control"),
  audioBtn: document.getElementById("audio-btn"),
  audioIconOff: document.getElementById("audio-icon-off"),
  audioIconOn: document.getElementById("audio-icon-on"),
  audioMenuBtn: document.getElementById("audio-menu-btn"),
  audioPopover: document.getElementById("audio-popover"),
  audioStatusTag: document.getElementById("audio-status-tag"),
  audioVolume: document.getElementById("audio-volume"),
  audioVolumeVal: document.getElementById("audio-volume-val"),
  audioWaitToggle: document.getElementById("audio-wait-toggle"),
  audioWaitTestBtn: document.getElementById("audio-wait-test-btn"),
  audioTestBtn: document.getElementById("audio-test-btn"),
  themeBtn: document.getElementById("theme-btn"),
  themeIconSun: document.getElementById("theme-icon-sun"),
  themeIconMoon: document.getElementById("theme-icon-moon"),
  moreControl: document.getElementById("more-control"),
  moreMenuBtn: document.getElementById("more-menu-btn"),
  morePopover: document.getElementById("more-popover"),
  moreReplayBtn: document.getElementById("more-replay-btn"),
  moreSimulateBtn: document.getElementById("more-simulate-btn"),
  moreSimulateText: document.getElementById("more-simulate-text"),
  moreModelText: document.getElementById("more-model-text"),
  moreHooksDot: document.getElementById("more-hooks-dot"),
  moreHooksText: document.getElementById("more-hooks-text"),
  sseConnLabel: document.getElementById("sse-conn-label"),
  hudCaptionText: document.getElementById("hud-caption-text"),
  llmStyleBar: document.getElementById("llm-style-bar"),
  kpiInput: document.getElementById("kpi-input"),
  kpiCache: document.getElementById("kpi-cache"),
  kpiOutput: document.getElementById("kpi-output"),
  kpiRounds: document.getElementById("kpi-rounds"),
  kpiTools: document.getElementById("kpi-tools"),
  waterfallBars: document.getElementById("waterfall-bars"),
  waterfallTooltip: document.getElementById("waterfall-tooltip"),
  timelineScroll: document.getElementById("timeline-scroll"),
  timelineList: document.getElementById("timeline-list"),
  autoscrollBtn: document.getElementById("autoscroll-btn"),
  canvasStage: document.getElementById("canvas-stage"),
  canvas: document.getElementById("topology-canvas"),
  authOverlay: document.getElementById("auth-overlay"),
  authForm: document.getElementById("auth-form"),
  authTokenInput: document.getElementById("auth-token-input"),
  authError: document.getElementById("auth-error"),
};

// ---------------------------------------------------------------------------
// Canvas 2D Animated Topology Engine
// ---------------------------------------------------------------------------
const particles = [];
const ripples = [];
let canvasW = 800;
let canvasH = 380;
let dpr = Math.min(window.devicePixelRatio || 1, 2);

const THEME_PALETTES = {
  dark: {
    isLight: false,
    cyan: "#22d3ee",
    amber: "#f59e0b",
    amberHot: "#fde68a",
    sparkCore: "#fffbeb",
    emerald: "#10b981",
    emeraldText: "#6ee7b7",
    coral: "#f43f5e",
    border: "#253047",
    borderIdle: "#33415c",
    grid: "rgba(35, 43, 62, 0.16)",
    dashIdle: "#2f3c57",
    nodeBg: "#121826",
    chassisBg: "rgba(12, 16, 26, 0.90)",
    nodeText: "#e5e7eb",
    muted: "#7c8aa6",
    satBg: "#121826",
    satLitBg: "rgba(16, 185, 129, 0.20)",
    satBorder: "#2d3a55",
    pillBg: "rgba(245, 158, 11, 0.18)",
    pillStroke: "rgba(245, 158, 11, 0.55)",
    pillText: "#fde68a",
    horizonBg: "#06080d",
  },
  light: {
    isLight: true,
    cyan: "#0891b2",
    amber: "#d97706",
    amberHot: "#b45309",
    sparkCore: "#ffffff",
    emerald: "#059669",
    emeraldText: "#047857",
    coral: "#e11d48",
    border: "#cbd5e1",
    borderIdle: "#94a3b8",
    grid: "rgba(148, 163, 184, 0.12)",
    dashIdle: "#94a3b8",
    nodeBg: "#ffffff",
    chassisBg: "rgba(255, 255, 255, 0.92)",
    nodeText: "#0f172a",
    muted: "#475569",
    satBg: "#ffffff",
    satLitBg: "rgba(5, 150, 105, 0.14)",
    satBorder: "#cbd5e1",
    pillBg: "rgba(217, 119, 6, 0.14)",
    pillStroke: "rgba(217, 119, 6, 0.5)",
    pillText: "#b45309",
    horizonBg: "#0f172a",
  },
};

const COLORS = { ...THEME_PALETTES[savedTheme] };

function coreFill(alpha) {
  return COLORS.isLight ? `rgba(255, 255, 255, ${alpha})` : `rgba(11, 14, 20, ${alpha})`;
}

function applyTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  state.theme = next;
  document.documentElement.dataset.theme = next;
  Object.assign(COLORS, THEME_PALETTES[next]);

  if (dom.themeIconSun && dom.themeIconMoon) {
    const isLight = next === "light";
    // Show Moon icon when currently in Light mode; show Sun icon when in Dark mode
    dom.themeIconSun.classList.toggle("is-hidden", isLight);
    dom.themeIconMoon.classList.toggle("is-hidden", !isLight);
    if (dom.themeBtn) {
      const label = isLight ? "Switch to dark theme" : "Switch to light theme";
      dom.themeBtn.title = label;
      dom.themeBtn.setAttribute("aria-label", label);
    }
  }

  try {
    localStorage.setItem("agy-pulse.theme", next);
  } catch {
    // ignore storage errors
  }
}

applyTheme(state.theme);

function applyLLMStyle(style) {
  const next = isValidLLMStyle(style) ? style : "morph-matrix";
  state.llmStyle = next;

  if (dom.llmStyleBar) {
    const btns = dom.llmStyleBar.querySelectorAll("[data-llm-style]");
    for (let i = 0; i < btns.length; i++) {
      const btn = btns[i];
      const active = btn.dataset.llmStyle === next;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", active ? "true" : "false");
    }
  }

  try {
    localStorage.setItem("agy-pulse.llmStyle", next);
  } catch {
    // ignore storage errors
  }

  clearPrismTrail();
  resetExtendedLLMStyleState();
}

const SATELLITES = [
  { key: "FS", label: "FS" },
  { key: "SHELL", label: "SHELL" },
  { key: "WEB", label: "WEB" },
  { key: "SUBAGENT", label: "AGENT" },
  { key: "MCP", label: "MCP" },
];

function classifyTool(name) {
  const n = (name || "").toLowerCase();
  if (n.startsWith("mcp_") || n.startsWith("mcp-")) {
    return "MCP";
  }
  if (
    n.includes("write_stdin") ||
    n.includes("exec_command") ||
    n.includes("command") ||
    n.includes("task") ||
    n.includes("shell") ||
    n.includes("exec") ||
    n.includes("bash") ||
    n.includes("terminal")
  ) {
    return "SHELL";
  }
  if (
    n.includes("apply_patch") ||
    n.includes("patch") ||
    n.includes("file") ||
    n.includes("dir") ||
    n.includes("grep") ||
    n.includes("find") ||
    n.includes("read") ||
    n.includes("write") ||
    n.includes("edit") ||
    n.includes("view") ||
    n.includes("list")
  ) {
    return "FS";
  }
  if (n.includes("web") || n.includes("search") || n.includes("browser") || n.includes("url") || n.includes("fetch")) {
    return "WEB";
  }
  if (
    n.includes("subagent") ||
    n.includes("spawn_agent") ||
    n.includes("send_input") ||
    n.includes("wait_agent") ||
    n.includes("close_agent") ||
    n.includes("message") ||
    n.includes("swarm") ||
    n.includes("agent")
  ) {
    return "SUBAGENT";
  }
  return "MCP";
}

function getLayout(w, h) {
  const axisY = h * 0.41;
  const sess = currentSession();
  const isCodex = sess && sess.provider === "codex";
  const user = {
    x: w * 0.11,
    y: axisY,
    r: Math.min(24, w * 0.032, h * 0.08),
    label: "USER",
    sub: "Terminal",
  };
  const agy = {
    x: w * 0.38,
    y: axisY,
    r: Math.min(40, w * 0.054, h * 0.12),
    label: isCodex ? "CODEX CORE" : "AGY CORE",
    sub: isCodex ? "Runtime" : "Orchestrator",
  };
  const llm = {
    x: w * 0.76,
    y: axisY,
    r: Math.min(46, w * 0.062, h * 0.14),
    label: "LLM ENGINE",
    sub: shortModel(state.modelName),
  };

  const dockY = h * 0.81;
  const dockStartX = w * 0.13;
  const dockEndX = w * 0.63;
  const slotW = Math.min(76, Math.max(52, w * 0.095));
  const slotH = 26;
  const toolDock = SATELLITES.map((sat, idx) => {
    const frac = SATELLITES.length > 1 ? idx / (SATELLITES.length - 1) : 0.5;
    return {
      key: sat.key,
      label: sat.label,
      x: dockStartX + (dockEndX - dockStartX) * frac,
      y: dockY,
      w: slotW,
      h: slotH,
    };
  });
  const toolMap = Object.create(null);
  for (const slot of toolDock) {
    toolMap[slot.key] = slot;
  }

  const agyBottomY = agy.y + agy.r + 4;
  const dockTopY = dockY - slotH * 0.5 - 2;
  const toolBusY = Math.round(agyBottomY + (dockTopY - agyBottomY) * 0.50);
  const toolCornerR =
    toolDock.length > 0
      ? Math.max(
          0,
          Math.min(
            7,
            Math.abs(agy.x - toolDock[0].x) * 0.35,
            Math.abs(toolBusY - agyBottomY) * 0.4,
            Math.abs(dockTopY - toolBusY) * 0.4
          )
        )
      : 0;

  return { user, agy, llm, toolDock, toolMap, toolBusY, toolCornerR };
}

// ---------------------------------------------------------------------------
// LLM Engine Visual State & Precomputed Geometries (M1–M5)
// ---------------------------------------------------------------------------
const neuralState = {
  activity: 0.08,
  thinkingRamp: 0,
  spinAngle: 0,
  counterAngle: 0,
  spinSpeed: 0.008,
  lastFrameMs: 0,
  lastConduitPulse: 0,
  lastWaitingPulse: 0,
  impactPower: 0,
  impactPhase: 0,
};

const drag3D = {
  rotY: 0,
  rotX: 0,
  velY: 0,
  velX: 0,
  dragging: false,
  lastX: 0,
  lastY: 0,
  dragDist: 0,
};

function getLiveCacheRatio() {
  for (let i = state.steps.length - 1; i >= 0; i--) {
    const s = state.steps[i];
    if (s.kind === "llm_turn") {
      const total = (s.inputTokens || 0) + (s.cacheReadTokens || 0);
      if (total > 0) {
        return Math.min(0.78, Math.max(0.18, (s.cacheReadTokens || 0) / total));
      }
      break;
    }
  }
  return 0.28;
}

function triggerNeuralSurge(power = 0.85) {
  const scaled = power > 1 ? Math.min(1, power / 14) : power;
  neuralState.impactPower = Math.max(neuralState.impactPower, Math.max(0.55, scaled));
  neuralState.impactPhase = 0;
}

// Precomputed 950-point Stippled 3D Point-Cloud Sphere for LLM ENGINE
const pointCloudNet = (() => {
  const pts = [];
  const golden = Math.PI * (3 - Math.sqrt(5));

  // 1. Dense Outer Sphere Shell (680 points)
  const shellCount = 680;
  for (let i = 0; i < shellCount; i++) {
    const y0 = 1 - (i / (shellCount - 1)) * 2;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const theta = golden * i;
    const phi = Math.acos(Math.max(-1, Math.min(1, y0)));
    const rad = 0.96 + ((i * 17) % 19) / 19 * 0.07;
    pts.push({
      x: Math.cos(theta) * r0 * rad,
      y: y0 * rad,
      z: Math.sin(theta) * r0 * rad,
      theta: theta % (Math.PI * 2),
      phi,
      layer: 0,
      size: 1.2 + ((i * 7) % 5) * 0.14,
      seed: (i * 0.6180339) % 1,
    });
  }

  // 2. Sparse Inner Core (150 points)
  const innerCount = 150;
  for (let i = 0; i < innerCount; i++) {
    const y0 = 1 - ((i + 0.5) / innerCount) * 2;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const theta = golden * (i + 11);
    const phi = Math.acos(Math.max(-1, Math.min(1, y0)));
    const rad = 0.36 + ((i * 23) % 29) / 29 * 0.46;
    pts.push({
      x: Math.cos(theta) * r0 * rad,
      y: y0 * rad,
      z: Math.sin(theta) * r0 * rad,
      theta: theta % (Math.PI * 2),
      phi,
      layer: 1,
      size: 1.05 + ((i * 3) % 4) * 0.12,
      seed: ((i + 31) * 0.6180339) % 1,
    });
  }

  // 3. Outer Quantum Dust Halo (120 points)
  const dustCount = 120;
  for (let i = 0; i < dustCount; i++) {
    const y0 = 1 - ((i + 0.5) / dustCount) * 2;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const theta = golden * (i * 3 + 7);
    const phi = Math.acos(Math.max(-1, Math.min(1, y0)));
    const rad = 1.07 + ((i * 37) % 41) / 41 * 0.31;
    pts.push({
      x: Math.cos(theta) * r0 * rad,
      y: y0 * rad,
      z: Math.sin(theta) * r0 * rad,
      theta: theta % (Math.PI * 2),
      phi,
      layer: 2,
      size: 0.95 + (i % 3) * 0.2,
      seed: ((i + 73) * 0.6180339) % 1,
    });
  }

  return pts;
})();

// Precomputed 1,400-point Fibonacci Sphere for Prism Sphere style
const prismSphereNet = (() => {
  const count = 1400;
  const pts = [];
  for (let i = 0; i < count; i++) {
    const y = 1 - ((i + 0.5) / count) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const t = i * 2.39996;
    const x = Math.cos(t) * r;
    const z = Math.sin(t) * r;
    pts.push({
      x,
      y,
      z,
      theta: Math.atan2(z, x),
      seed: (i * 0.6180339) % 1,
      band: i % 2 === 0 ? 1 : -1,
    });
  }
  return pts;
})();

const prismTrail = {
  canvas: null,
  ctx: null,
  size: 0,
  dpr: 0,
  phase: 0,
  spinY: 0,
  spinSpeed: 0.55,
  waveSpeed: 1.2,
  lastTheme: "",
};

function clearPrismTrail() {
  if (!prismTrail.ctx) return;
  const tctx = prismTrail.ctx;
  tctx.save();
  tctx.globalCompositeOperation = "source-over";
  tctx.globalAlpha = 1;
  tctx.clearRect(0, 0, prismTrail.size, prismTrail.size);
  tctx.restore();
}

function ensurePrismTrailBuffer(boxSize) {
  if (!prismTrail.canvas) {
    prismTrail.canvas = document.createElement("canvas");
    prismTrail.ctx = prismTrail.canvas.getContext("2d");
  }
  const currentDpr = dpr || 1;
  if (prismTrail.size !== boxSize || prismTrail.dpr !== currentDpr) {
    prismTrail.size = boxSize;
    prismTrail.dpr = currentDpr;
    prismTrail.canvas.width = Math.max(1, Math.floor(boxSize * currentDpr));
    prismTrail.canvas.height = Math.max(1, Math.floor(boxSize * currentDpr));
    prismTrail.ctx.setTransform(currentDpr, 0, 0, currentDpr, 0, 0);
    prismTrail.lastTheme = state.theme;
    clearPrismTrail();
  } else if (prismTrail.lastTheme !== state.theme) {
    prismTrail.lastTheme = state.theme;
    clearPrismTrail();
  }
  return prismTrail.ctx;
}

applyLLMStyle(state.llmStyle);

function edgeCurve(from, to, bend = 0) {
  const mx = (from.x + to.x) * 0.5;
  const my = (from.y + to.y) * 0.5;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  return {
    x0: from.x,
    y0: from.y,
    cx: mx + nx * bend,
    cy: my + ny * bend,
    x1: to.x,
    y1: to.y,
  };
}

function edgePairKey(a, b) {
  if ((a === "user" && b === "agy") || (a === "agy" && b === "user")) return "user-agy";
  if ((a === "agy" && b === "llm") || (a === "llm" && b === "agy")) return "agy-llm";
  if (a === "agy" && b.startsWith("tool:")) return `agy-${b}`;
  if (b === "agy" && a.startsWith("tool:")) return `agy-${a}`;
  return [a, b].sort().join("-");
}

function resolveAnchorPort(layout, key, role) {
  if (key === "user") {
    return { x: layout.user.x + layout.user.r + 4, y: layout.user.y };
  }
  if (key === "agy") {
    if (role === "to-user") return { x: layout.agy.x - (layout.agy.r + 4), y: layout.agy.y };
    if (role === "to-llm") return { x: layout.agy.x + (layout.agy.r + 4), y: layout.agy.y };
    return { x: layout.agy.x, y: layout.agy.y + (layout.agy.r + 4) };
  }
  if (key === "llm") {
    return { x: layout.llm.x - layout.llm.r * 1.56, y: layout.llm.y };
  }
  if (key.startsWith("tool:")) {
    const slot = layout.toolMap[key.slice(5)];
    if (!slot) return null;
    return { x: slot.x, y: slot.y - slot.h * 0.5 - 2 };
  }
  return layout[key] || null;
}

function buildPolylineConduit(waypoints, cornerRadii = []) {
  const start = { x: waypoints[0].x, y: waypoints[0].y };
  const end = { x: waypoints[waypoints.length - 1].x, y: waypoints[waypoints.length - 1].y };
  const segments = [];
  let cursor = { x: start.x, y: start.y };

  for (let i = 1; i <= waypoints.length - 2; i++) {
    const prev = waypoints[i - 1];
    const curr = waypoints[i];
    const next = waypoints[i + 1];
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const len1 = Math.hypot(dx1, dy1);
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len2 = Math.hypot(dx2, dy2);
    if (len1 < 0.01 || len2 < 0.01) continue;

    const uIn = { x: dx1 / len1, y: dy1 / len1 };
    const uOut = { x: dx2 / len2, y: dy2 / len2 };
    const r = Math.min(cornerRadii[i] || 0, len1 * 0.45, len2 * 0.45);

    if (r > 0.5 && Math.abs(uIn.x * uOut.x + uIn.y * uOut.y) < 0.01) {
      const entry = { x: curr.x - uIn.x * r, y: curr.y - uIn.y * r };
      const exit = { x: curr.x + uOut.x * r, y: curr.y + uOut.y * r };
      const cx = entry.x + uOut.x * r;
      const cy = entry.y + uOut.y * r;
      const startAngle = Math.atan2(entry.y - cy, entry.x - cx);
      const rawEnd = Math.atan2(exit.y - cy, exit.x - cx);
      let dAngle = rawEnd - startAngle;
      while (dAngle > Math.PI) dAngle -= Math.PI * 2;
      while (dAngle < -Math.PI) dAngle += Math.PI * 2;
      const endAngle = startAngle + dAngle;
      const ccw = dAngle < 0;

      const preLen = Math.hypot(entry.x - cursor.x, entry.y - cursor.y);
      if (preLen > 0.01) {
        segments.push({
          kind: "line",
          x0: cursor.x,
          y0: cursor.y,
          x1: entry.x,
          y1: entry.y,
          startLen: 0,
          len: preLen,
        });
      }
      segments.push({
        kind: "arc",
        cx,
        cy,
        r,
        startAngle,
        dAngle,
        endAngle,
        ccw,
        startLen: 0,
        len: r * Math.abs(dAngle),
      });
      cursor = exit;
    } else {
      const segLen = Math.hypot(curr.x - cursor.x, curr.y - cursor.y);
      if (segLen > 0.01) {
        segments.push({
          kind: "line",
          x0: cursor.x,
          y0: cursor.y,
          x1: curr.x,
          y1: curr.y,
          startLen: 0,
          len: segLen,
        });
      }
      cursor = { x: curr.x, y: curr.y };
    }
  }

  const tailLen = Math.hypot(end.x - cursor.x, end.y - cursor.y);
  if (tailLen > 0.01) {
    segments.push({
      kind: "line",
      x0: cursor.x,
      y0: cursor.y,
      x1: end.x,
      y1: end.y,
      startLen: 0,
      len: tailLen,
    });
  }

  let totalLen = 0;
  for (let i = 0; i < segments.length; i++) {
    segments[i].startLen = totalLen;
    totalLen += segments[i].len;
  }

  return { kind: "polyline", start, end, segments, totalLen };
}

function getConduitCurve(layout, fromKey, toKey) {
  if ((fromKey === "user" && toKey === "agy") || (fromKey === "agy" && toKey === "user")) {
    const pFrom = fromKey === "user" ? resolveAnchorPort(layout, "user") : resolveAnchorPort(layout, "agy", "to-user");
    const pTo = toKey === "user" ? resolveAnchorPort(layout, "user") : resolveAnchorPort(layout, "agy", "to-user");
    return edgeCurve(pFrom, pTo, 0);
  }
  if ((fromKey === "agy" && toKey === "llm") || (fromKey === "llm" && toKey === "agy")) {
    const pAgy = resolveAnchorPort(layout, "agy", "to-llm");
    const pLlm = resolveAnchorPort(layout, "llm");
    return fromKey === "agy" ? edgeCurve(pAgy, pLlm, 0) : edgeCurve(pLlm, pAgy, 0);
  }
  if ((fromKey === "agy" && toKey.startsWith("tool:")) || (toKey === "agy" && fromKey.startsWith("tool:"))) {
    const toolKey = fromKey.startsWith("tool:") ? fromKey : toKey;
    const pAgy = resolveAnchorPort(layout, "agy", "to-tool");
    const pTool = resolveAnchorPort(layout, toolKey);
    if (!pTool) return null;
    if (Math.abs(pTool.x - pAgy.x) < 1) {
      return buildPolylineConduit(fromKey === "agy" ? [pAgy, pTool] : [pTool, pAgy]);
    }
    const firstSlot = layout.toolDock[0];
    const lastSlot = layout.toolDock[layout.toolDock.length - 1];
    const slotKey = toolKey.slice(5);
    const isOuter = (firstSlot && firstSlot.key === slotKey) || (lastSlot && lastSlot.key === slotKey);
    const shoulderR = isOuter ? layout.toolCornerR : 0;
    if (fromKey === "agy") {
      return buildPolylineConduit(
        [pAgy, { x: pAgy.x, y: layout.toolBusY }, { x: pTool.x, y: layout.toolBusY }, pTool],
        [0, 0, shoulderR, 0]
      );
    }
    return buildPolylineConduit(
      [pTool, { x: pTool.x, y: layout.toolBusY }, { x: pAgy.x, y: layout.toolBusY }, pAgy],
      [0, shoulderR, 0, 0]
    );
  }
  const from = layout[fromKey];
  const to = layout[toKey];
  if (!from || !to) return null;
  return edgeCurve(from, to, 0);
}

function evalBezier(c, t) {
  const u = 1 - t;
  return {
    x: u * u * c.x0 + 2 * u * t * c.cx + t * t * c.x1,
    y: u * u * c.y0 + 2 * u * t * c.cy + t * t * c.y1,
  };
}

function evalSegmentAt(seg, localDist) {
  const u = seg.len > 0 ? Math.max(0, Math.min(1, localDist / seg.len)) : 0;
  if (seg.kind === "line") {
    return {
      x: seg.x0 + (seg.x1 - seg.x0) * u,
      y: seg.y0 + (seg.y1 - seg.y0) * u,
    };
  }
  const a = seg.startAngle + seg.dAngle * u;
  return {
    x: seg.cx + Math.cos(a) * seg.r,
    y: seg.cy + Math.sin(a) * seg.r,
  };
}

function evalConduit(c, t) {
  if (!c || c.kind !== "polyline") return evalBezier(c, t);
  if (c.totalLen <= 0 || c.segments.length === 0) return { x: c.start.x, y: c.start.y };
  const clampedT = Math.max(0, Math.min(1, t));
  const dist = clampedT * c.totalLen;
  for (let i = 0; i < c.segments.length; i++) {
    const seg = c.segments[i];
    if (dist <= seg.startLen + seg.len || i === c.segments.length - 1) {
      return evalSegmentAt(seg, dist - seg.startLen);
    }
  }
  return { x: c.end.x, y: c.end.y };
}

function sliceConduitPoints(c, tStart, tEnd, arcSubdivs = 6) {
  if (!c || c.kind !== "polyline") {
    const segs = 14;
    const pts = [];
    for (let sIdx = 0; sIdx <= segs; sIdx++) {
      const s = tStart + ((tEnd - tStart) * sIdx) / segs;
      pts.push(evalBezier(c, s));
    }
    return pts;
  }
  const d0 = Math.max(0, tStart) * c.totalLen;
  const d1 = Math.min(1, tEnd) * c.totalLen;
  if (d1 <= d0 || c.totalLen <= 0) {
    return [evalConduit(c, Math.max(0, Math.min(1, tEnd)))];
  }
  const pts = [];
  const pushPoint = (pt) => {
    if (pts.length === 0 || Math.hypot(pt.x - pts[pts.length - 1].x, pt.y - pts[pts.length - 1].y) > 0.01) {
      pts.push(pt);
    }
  };
  for (let i = 0; i < c.segments.length; i++) {
    const seg = c.segments[i];
    const segStart = seg.startLen;
    const segEnd = seg.startLen + seg.len;
    if (segEnd < d0 || segStart > d1) continue;
    const a = Math.max(d0, segStart) - segStart;
    const b = Math.min(d1, segEnd) - segStart;
    if (b < a) continue;
    if (seg.kind === "line") {
      pushPoint(evalSegmentAt(seg, a));
      pushPoint(evalSegmentAt(seg, b));
    } else {
      for (let k = 0; k <= arcSubdivs; k++) {
        pushPoint(evalSegmentAt(seg, a + ((b - a) * k) / arcSubdivs));
      }
    }
  }
  return pts;
}

function traceConduitPath(ctx, c) {
  ctx.beginPath();
  if (c.kind === "polyline") {
    ctx.moveTo(c.start.x, c.start.y);
    for (let i = 0; i < c.segments.length; i++) {
      const seg = c.segments[i];
      if (seg.kind === "line") {
        ctx.lineTo(seg.x1, seg.y1);
      } else {
        ctx.arc(seg.cx, seg.cy, seg.r, seg.startAngle, seg.endAngle, seg.ccw);
      }
    }
    return;
  }
  ctx.moveTo(c.x0, c.y0);
  ctx.quadraticCurveTo(c.cx, c.cy, c.x1, c.y1);
}

function evalBezierTangent(c, t) {
  const u = 1 - t;
  const dx = 2 * u * (c.cx - c.x0) + 2 * t * (c.x1 - c.cx);
  const dy = 2 * u * (c.cy - c.y0) + 2 * t * (c.y1 - c.cy);
  const len = Math.hypot(dx, dy) || 1;
  const tx = dx / len;
  const ty = dy / len;
  return { tx, ty, nx: -ty, ny: tx };
}

function spawnParticleBurst(fromKey, toKey, color, count = 1, _bend = 0, speed = 0.028, size = 2.4, opts = null) {
  const layout = getLayout(canvasW, canvasH);
  const curve = getConduitCurve(layout, fromKey, toKey);
  if (!curve) return;
  const edgeId = edgePairKey(fromKey, toKey);
  const dirKey = `${fromKey}->${toKey}`;

  // Anti-clumping guard: never stack pulses inside t < 0.35 on the same directed rail
  const tooClose = particles.some((pt) => pt.dirKey === dirKey && pt.t < 0.35);
  if (tooClose) return;

  const pulseCount = Math.max(1, Math.min(2, count > 8 ? 2 : 1));
  for (let i = 0; i < pulseCount; i++) {
    particles.push({
      curve,
      edgeId,
      dirKey,
      t: -i * 0.44,
      speed: Math.max(0.024, speed) * (0.97 + Math.random() * 0.06),
      color,
      size: Math.min(2.6, Math.max(1.8, size * 0.78)),
      targetKey: toKey,
      audioCue: i === 0 && opts && opts.audioCue ? opts.audioCue : null,
    });
  }
}

function spawnRipple(nodeKey, color) {
  const layout = getLayout(canvasW, canvasH);
  if (nodeKey.startsWith("tool:")) {
    const slot = layout.toolMap[nodeKey.slice(5)];
    if (!slot) return;
    ripples.push({
      type: "pill",
      x: slot.x,
      y: slot.y,
      w: slot.w,
      h: slot.h,
      expand: 0,
      maxExpand: 20,
      color,
      alpha: 0.68,
    });
    return;
  }
  const node = layout[nodeKey];
  if (!node) return;
  ripples.push({
    type: "circle",
    x: node.x,
    y: node.y,
    r: node.r,
    maxR: node.r + 30,
    color,
    alpha: 0.7,
  });
}

function resizeCanvas() {
  const rect = dom.canvasStage.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvasW = rect.width;
  canvasH = rect.height;
  dom.canvas.width = Math.floor(canvasW * dpr);
  dom.canvas.height = Math.floor(canvasH * dpr);
}

const resizeObserver = new ResizeObserver(resizeCanvas);
resizeObserver.observe(dom.canvasStage);
resizeCanvas();

function drawConduit(ctx, c, activeGlow = 0, color = COLORS.border, isSecondary = false, drawBase = true) {
  if (!c) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const baseAlpha = isSecondary
    ? COLORS.isLight ? 0.26 : 0.18
    : COLORS.isLight ? 0.45 : 0.45;
  const baseWidth = isSecondary ? 1.0 : 1.2;

  if (drawBase) {
    traceConduitPath(ctx, c);
    ctx.strokeStyle = hexAlpha(COLORS.borderIdle, baseAlpha);
    ctx.lineWidth = baseWidth;
    ctx.stroke();
  }

  if (activeGlow > 0.04) {
    traceConduitPath(ctx, c);
    ctx.strokeStyle = hexAlpha(color, 0.14 * activeGlow);
    ctx.lineWidth = 4;
    ctx.stroke();

    traceConduitPath(ctx, c);
    ctx.strokeStyle = hexAlpha(color, 0.45 + 0.50 * activeGlow);
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  ctx.restore();
}

function drawToolBusBase(ctx, layout) {
  const dock = layout.toolDock;
  if (!dock || dock.length === 0) return;

  const pAgy = resolveAnchorPort(layout, "agy", "to-tool");
  const busY = layout.toolBusY;
  const r = layout.toolCornerR || 0;
  const first = dock[0];
  const last = dock[dock.length - 1];
  const pFirst = resolveAnchorPort(layout, `tool:${first.key}`);
  const pLast = resolveAnchorPort(layout, `tool:${last.key}`);
  if (!pAgy || !pFirst || !pLast) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = hexAlpha(COLORS.emerald, COLORS.isLight ? 0.32 : 0.26);
  ctx.lineWidth = 1.0;

  if (dock.length === 1) {
    ctx.beginPath();
    ctx.moveTo(pAgy.x, pAgy.y);
    ctx.lineTo(pFirst.x, pFirst.y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Continuous outer U-frame (first drop -> rounded shoulder -> horizontal bus -> rounded shoulder -> last drop)
  const outerFrame = buildPolylineConduit(
    [pFirst, { x: first.x, y: busY }, { x: last.x, y: busY }, pLast],
    [0, r, r, 0]
  );
  traceConduitPath(ctx, outerFrame);
  ctx.stroke();

  // Central vertical trunk from AGY CORE down to the horizontal bus
  ctx.beginPath();
  ctx.moveTo(pAgy.x, pAgy.y);
  ctx.lineTo(pAgy.x, busY);
  ctx.stroke();

  // Interior vertical drop legs
  for (let i = 1; i <= dock.length - 2; i++) {
    const slot = dock[i];
    const pSlot = resolveAnchorPort(layout, `tool:${slot.key}`);
    if (!pSlot) continue;
    ctx.beginPath();
    ctx.moveTo(slot.x, busY);
    ctx.lineTo(pSlot.x, pSlot.y);
    ctx.stroke();
  }

  ctx.restore();
}

function drawUserAnchor(ctx, node, accent, isHot, isWaiting = false, now = 0) {
  ctx.save();
  if (isWaiting) {
    const t1 = ((now * 0.00075) % 1);
    const t2 = ((now * 0.00075 + 0.5) % 1);
    for (const t of [t1, t2]) {
      const r = node.r * (1.05 + t * 1.15);
      const alpha = (1 - t) * 0.55;
      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = hexAlpha(COLORS.coral, alpha);
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }
  const activeAccent = isWaiting ? COLORS.coral : accent;
  if (isHot || isWaiting) {
    const grad = ctx.createRadialGradient(node.x, node.y, node.r * 0.4, node.x, node.y, node.r * 1.9);
    grad.addColorStop(0, hexAlpha(activeAccent, isWaiting ? 0.30 : 0.24));
    grad.addColorStop(1, hexAlpha(activeAccent, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.r * 1.9, 0, Math.PI * 2);
    ctx.fill();
  }

  // Minimal precision circular anchor
  ctx.beginPath();
  ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.nodeBg;
  ctx.fill();
  ctx.lineWidth = isHot || isWaiting ? 1.8 : 1.3;
  ctx.strokeStyle = isHot || isWaiting ? activeAccent : COLORS.borderIdle;
  ctx.stroke();

  // Inner concentric ring + glowing core dot
  ctx.beginPath();
  ctx.arc(node.x, node.y, node.r * 0.62, 0, Math.PI * 2);
  ctx.strokeStyle = hexAlpha(activeAccent, isHot || isWaiting ? 0.58 : 0.22);
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(node.x, node.y, isHot || isWaiting ? 4.2 : 3.0, 0, Math.PI * 2);
  ctx.fillStyle = isHot || isWaiting ? COLORS.sparkCore : hexAlpha(activeAccent, 0.65);
  ctx.fill();

  // 4 delicate exterior crosshair ticks (6px corner marks)
  const t0 = node.r + 5;
  const t1 = t0 + 6;
  ctx.strokeStyle = hexAlpha(isHot || isWaiting ? activeAccent : COLORS.muted, isHot || isWaiting ? 0.78 : 0.42);
  ctx.lineWidth = 1.1;
  for (let i = 0; i < 4; i++) {
    const a = Math.PI * 0.25 + (i * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(node.x + Math.cos(a) * t0, node.y + Math.sin(a) * t0);
    ctx.lineTo(node.x + Math.cos(a) * t1, node.y + Math.sin(a) * t1);
    ctx.stroke();
  }

  // Crisp USER / Terminal label underneath
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = COLORS.nodeText;
  ctx.font = "600 10.5px 'JetBrains Mono', monospace";
  ctx.fillText(node.label, node.x, node.y + node.r + 16);

  ctx.fillStyle = isWaiting ? COLORS.coral : isHot ? accent : COLORS.muted;
  ctx.font = "500 9.5px 'JetBrains Mono', monospace";
  ctx.fillText(isWaiting ? "Awaiting You" : node.sub || "", node.x, node.y + node.r + 29);
  ctx.restore();
}

function drawAgyRouter(ctx, node, accent, isHot, phase) {
  ctx.save();

  // Radial ambient aura when hot
  if (isHot) {
    const grad = ctx.createRadialGradient(node.x, node.y, node.r * 0.45, node.x, node.y, node.r * 1.9);
    grad.addColorStop(0, hexAlpha(accent, 0.24));
    grad.addColorStop(1, hexAlpha(accent, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.r * 1.9, 0, Math.PI * 2);
    ctx.fill();
  }

  // Pulsing outer ring & counter-rotating segmented arcs when active
  if (isHot && phase > 0) {
    const pulse = (Math.sin(phase * 4) + 1) * 0.5;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.r + 7 + pulse * 6, 0, Math.PI * 2);
    ctx.strokeStyle = hexAlpha(accent, 0.36 - pulse * 0.2);
    ctx.lineWidth = 1.3;
    ctx.stroke();

    for (let s = 0; s < 2; s++) {
      const a0 = phase * 1.9 + s * Math.PI;
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.r + 4.5, a0, a0 + 1.05);
      ctx.strokeStyle = hexAlpha(accent, 0.78);
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
    for (let s = 0; s < 2; s++) {
      const a1 = -phase * 1.35 + s * Math.PI + 0.5;
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.r - 3.5, a1, a1 + 0.9);
      ctx.strokeStyle = hexAlpha(accent, 0.44);
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }
  }

  // Clean circular body
  ctx.beginPath();
  ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.nodeBg;
  ctx.fill();
  ctx.lineWidth = isHot ? 2.0 : 1.35;
  ctx.strokeStyle = isHot ? accent : COLORS.borderIdle;
  ctx.stroke();

  // Inner hairline ring
  ctx.beginPath();
  ctx.arc(node.x, node.y, node.r - 6, 0, Math.PI * 2);
  ctx.strokeStyle = hexAlpha(accent, isHot ? 0.40 : 0.14);
  ctx.lineWidth = 1;
  ctx.stroke();

  // Centered AGY CORE / Orchestrator labels
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = COLORS.nodeText;
  ctx.font = "600 10.5px 'JetBrains Mono', monospace";
  ctx.fillText(node.label, node.x, node.y - 4);

  ctx.fillStyle = isHot ? accent : COLORS.muted;
  ctx.font = "500 9.5px 'JetBrains Mono', monospace";
  ctx.fillText(node.sub || "", node.x, node.y + 10);
  ctx.restore();
}

function drawToolDock(ctx, layout, now) {
  const dock = layout.toolDock;
  if (!dock || dock.length === 0) return;

  ctx.save();
  const first = dock[0];
  const last = dock[dock.length - 1];
  const railLeft = first.x - first.w * 0.56;
  const railRight = last.x + last.w * 0.56;
  const dockY = first.y;

  // Hairline horizontal dock rail behind slots
  ctx.beginPath();
  ctx.moveTo(railLeft, dockY);
  ctx.lineTo(railRight, dockY);
  ctx.strokeStyle = hexAlpha(COLORS.borderIdle, COLORS.isLight ? 0.45 : 0.35);
  ctx.lineWidth = 1;
  ctx.stroke();

  // Tiny monospace header tag centered directly beneath the dock
  const dockCenterX = (first.x + last.x) * 0.5;
  const dockLabelY = Math.min(canvasH - 12, dockY + first.h * 0.5 + 25);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "600 8.5px 'JetBrains Mono', monospace";
  ctx.fillStyle = hexAlpha(COLORS.muted, 0.72);
  ctx.fillText("TOOL EXECUTION DOCK", dockCenterX, dockLabelY);

  for (let i = 0; i < dock.length; i++) {
    const slot = dock[i];
    const activeInfo = state.activeTools.get(slot.key);
    const isLit = Boolean(activeInfo && activeInfo.expiresAt > now);
    const x0 = slot.x - slot.w * 0.5;
    const y0 = slot.y - slot.h * 0.5;

    ctx.save();
    if (isLit) {
      ctx.shadowColor = COLORS.emerald;
      ctx.shadowBlur = COLORS.isLight ? 6 : 12;
    }

    ctx.beginPath();
    ctx.roundRect(x0, y0, slot.w, slot.h, 5);
    ctx.fillStyle = isLit ? COLORS.satLitBg : COLORS.satBg;
    ctx.fill();
    ctx.lineWidth = isLit ? 1.5 : 1.0;
    ctx.strokeStyle = isLit ? COLORS.emerald : COLORS.satBorder;
    ctx.stroke();
    ctx.restore();

    // Top-center port pin dot
    ctx.beginPath();
    ctx.arc(slot.x, y0, 2.0, 0, Math.PI * 2);
    ctx.fillStyle = isLit ? COLORS.sparkCore : hexAlpha(COLORS.emerald, COLORS.isLight ? 0.45 : 0.38);
    ctx.fill();

    // Status LED inside blade left
    ctx.beginPath();
    ctx.arc(x0 + 10, slot.y, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = isLit ? COLORS.emerald : hexAlpha(COLORS.muted, 0.42);
    ctx.fill();

    // Blade label
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "600 9.5px 'JetBrains Mono', monospace";
    ctx.fillStyle = isLit ? COLORS.emeraldText : COLORS.muted;
    ctx.fillText(slot.label, slot.x + 4, slot.y + 0.5);

    // Active tool name readout beneath active slot
    if (isLit && activeInfo.name) {
      const rawName = String(activeInfo.name);
      const disp = rawName.length > 14 ? rawName.slice(0, 13) + "…" : rawName;
      ctx.font = "500 8.5px 'JetBrains Mono', monospace";
      ctx.fillStyle = hexAlpha(COLORS.emeraldText, 0.88);
      ctx.fillText(disp, slot.x, slot.y + slot.h * 0.5 + 10);
    }
  }
  ctx.restore();
}

function stepLLMKinetics(now, isThinking) {
  const dtMs = neuralState.lastFrameMs > 0 ? Math.min(50, Math.max(1, now - neuralState.lastFrameMs)) : 16.6;
  neuralState.lastFrameMs = now;
  const dtScale = dtMs / 16.667;
  const dtSec = dtMs / 1000;

  if (isThinking) {
    neuralState.thinkingRamp = Math.min(1, neuralState.thinkingRamp + dtSec / 1.1);
  } else {
    neuralState.thinkingRamp = Math.max(0, neuralState.thinkingRamp - dtSec / 1.6);
  }

  const accelCurve = Math.pow(neuralState.thinkingRamp, 1.85);
  const damp = Math.min(1, 0.16 * dtScale);

  const targetActivity = 0.08 + 0.92 * accelCurve;
  neuralState.activity += (targetActivity - neuralState.activity) * damp;

  const targetSpin = 0.012 + 0.138 * accelCurve;
  neuralState.spinSpeed += (targetSpin - neuralState.spinSpeed) * damp;
  neuralState.spinAngle += neuralState.spinSpeed * dtScale;
  neuralState.counterAngle += neuralState.spinSpeed * 1.15 * dtScale;

  if (neuralState.impactPower > 0.004) {
    neuralState.impactPower *= Math.pow(0.94, dtScale);
    neuralState.impactPhase += 0.18 * dtScale;
  } else {
    neuralState.impactPower = 0;
  }

  if (!drag3D.dragging) {
    drag3D.rotY += drag3D.velY * dtScale;
    drag3D.rotX += drag3D.velX * dtScale;
    drag3D.velY *= 0.94;
    drag3D.velX *= 0.94;
  }
  drag3D.rotX = Math.max(-0.95, Math.min(0.95, drag3D.rotX));

  return dtScale;
}

function drawLLMLabel(ctx, llmNode, phase, isThinking, placement = "center", offsetY = 0, options = {}) {
  const hideStatusPill = Boolean(options && options.hideStatusPill);
  ctx.save();

  if (placement === "above") {
    const topY = Math.max(12, llmNode.y - offsetY - 34);
    const subText = llmNode.sub || "";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Line 1: "LLM ENGINE"
    ctx.font = "600 11px 'JetBrains Mono', monospace";
    ctx.fillStyle = COLORS.nodeText;
    ctx.fillText(llmNode.label, llmNode.x, topY);

    // Line 2: Model subtitle
    ctx.font = "500 10px 'JetBrains Mono', monospace";
    ctx.fillStyle = isThinking ? COLORS.amberHot : COLORS.muted;
    ctx.fillText(subText, llmNode.x, topY + 13);

    // Line 3: Centered THINKING... pill below the text lines (or subtle rule when idle / hidden)
    if (isThinking && !hideStatusPill) {
      const dots = [".", "..", "..."][Math.floor(phase * 3) % 3];
      const pillText = `THINKING${dots}`;
      ctx.font = "700 9px 'JetBrains Mono', monospace";
      const pillW = ctx.measureText(pillText).width + 18;
      const pillX = llmNode.x - pillW * 0.5;
      const pillY = topY + 29;

      ctx.beginPath();
      ctx.roundRect(pillX, pillY - 8, pillW, 16, 4);
      ctx.fillStyle = COLORS.pillBg;
      ctx.fill();
      ctx.strokeStyle = COLORS.pillStroke;
      ctx.lineWidth = 1;
      ctx.stroke();

      const blink = 0.65 + 0.35 * Math.sin(phase * 6);
      ctx.beginPath();
      ctx.arc(pillX + 6, pillY, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = hexAlpha(COLORS.amber, blink);
      ctx.fill();

      ctx.textAlign = "left";
      ctx.fillStyle = COLORS.pillText;
      ctx.fillText(pillText, pillX + 11, pillY + 0.5);
    } else {
      ctx.beginPath();
      ctx.moveTo(llmNode.x - 14, topY + 23);
      ctx.lineTo(llmNode.x + 14, topY + 23);
      ctx.strokeStyle = hexAlpha(COLORS.cyan, 0.25);
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  ctx.fillStyle = COLORS.nodeText;
  ctx.font = "600 11px 'JetBrains Mono', monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(llmNode.label, llmNode.x, llmNode.y - (isThinking ? 9 : 4));

  ctx.fillStyle = isThinking ? COLORS.amberHot : COLORS.muted;
  ctx.font = "500 10px 'JetBrains Mono', monospace";
  ctx.fillText(llmNode.sub || "", llmNode.x, llmNode.y + (isThinking ? 5 : 11));

  if (isThinking) {
    const blink = 0.65 + 0.35 * Math.sin(phase * 6);
    ctx.fillStyle = hexAlpha(COLORS.amber, blink);
    ctx.font = "700 9px 'JetBrains Mono', monospace";
    const dots = [".", "..", "..."][Math.floor(phase * 3) % 3];
    ctx.fillText(`THINKING ${dots}`, llmNode.x, llmNode.y + 19);
  }
  ctx.restore();
}

function drawLLMPointCloud(ctx, llmNode, now, isThinking) {
  const phase = now * 0.001;
  const act = neuralState.activity;
  const sphereR = llmNode.r * 1.42;
  const cyanChance = getLiveCacheRatio();

  const rotY = neuralState.spinAngle * 0.85 + drag3D.rotY;
  const rotX = 0.30 + Math.sin(phase * 0.55) * 0.18 + drag3D.rotX;
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const cosX = Math.cos(rotX);
  const sinX = Math.sin(rotX);

  ctx.save();

  // Soft volumetric core glow behind the stippled sphere
  const auraGrad = ctx.createRadialGradient(llmNode.x, llmNode.y, sphereR * 0.12, llmNode.x, llmNode.y, sphereR * 1.65);
  auraGrad.addColorStop(0, hexAlpha(COLORS.amberHot, 0.10 + 0.20 * act));
  auraGrad.addColorStop(0.45, hexAlpha(COLORS.amber, 0.07 + 0.14 * act));
  auraGrad.addColorStop(0.75, hexAlpha(COLORS.cyan, 0.03 + 0.07 * act));
  auraGrad.addColorStop(1, hexAlpha(COLORS.amber, 0));
  ctx.fillStyle = auraGrad;
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, sphereR * 1.65, 0, Math.PI * 2);
  ctx.fill();

  // Fine dotted outer instrument perimeter ring
  ctx.save();
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, sphereR * 1.14, 0, Math.PI * 2);
  ctx.setLineDash([1.5, 4.5]);
  ctx.lineDashOffset = -neuralState.spinAngle * 24;
  ctx.strokeStyle = hexAlpha(COLORS.amber, 0.18 + 0.38 * act);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.restore();

  // Project and render 950 micro-points as crisp squares
  const dustDrift = isThinking ? 0.045 : 0.015;
  const cyanThreshold = cyanChance * 0.45;

  for (let i = 0; i < pointCloudNet.length; i++) {
    const p = pointCloudNet[i];
    let px = p.x;
    let py = p.y;
    let pz = p.z;

    if (p.layer === 2) {
      const wobble = 1 + Math.sin(phase * 2.4 + p.seed * 12) * dustDrift;
      px *= wobble;
      py *= wobble;
      pz *= wobble;
    }

    const x1 = px * cosY - pz * sinY;
    const z1 = px * sinY + pz * cosY;
    const y2 = py * cosX - z1 * sinX;
    const z2 = py * sinX + z1 * cosX;
    const persp = 2.8 / (2.8 - z2);

    const sx = llmNode.x + x1 * sphereR * persp;
    const sy = llmNode.y + y2 * sphereR * persp;

    // Depth fade: front hemisphere crisp, back hemisphere faint
    const front = Math.max(0.12, Math.min(1, (z2 + 1.15) * 0.46));

    // Traveling 3D shimmer waves when thinking
    let shimmer = 0;
    if (act > 0.18) {
      const w1 = Math.sin(p.theta * 3 - phase * 6.5 + p.phi * 2.2);
      const w2 = Math.cos(p.phi * 4 + phase * 4.8 - p.theta);
      shimmer = Math.max(0, (w1 * 0.65 + w2 * 0.35 - 0.15) * act);
    }

    const isCyan = p.seed < cyanThreshold;
    let col = isCyan ? COLORS.cyan : COLORS.amber;
    if (shimmer > 0.55) {
      col = COLORS.sparkCore;
    } else if (shimmer > 0.25 && !isCyan) {
      col = COLORS.amberHot;
    }

    const layerAlpha = p.layer === 0 ? 1.0 : p.layer === 1 ? 0.65 : 0.48;
    const alpha = Math.min(1, front * layerAlpha * (0.28 + 0.55 * act + 0.65 * shimmer));
    const sz = p.size * persp * (0.78 + 0.42 * shimmer);

    ctx.fillStyle = hexAlpha(col, alpha);
    ctx.fillRect(sx - sz * 0.5, sy - sz * 0.5, sz, sz);
  }

  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", sphereR * 1.18 + 18);
  ctx.restore();
}

function drawLLMPrismSphere(ctx, llmNode, now, isThinking, dtScale) {
  const phase = now * 0.001;
  const u = neuralState.thinkingRamp;
  const speedCurve = Math.pow(u, 1.85);
  const bloom = u * u * (3 - 2 * u);
  const act = neuralState.activity;
  const cyanThreshold = getLiveCacheRatio() * 0.45;

  const sphereR = llmNode.r * 1.42;
  const boxSize = Math.ceil(sphereR * 4.0);
  const half = boxSize * 0.5;
  const tctx = ensurePrismTrailBuffer(boxSize);

  const dtSec = (dtScale * 16.667) / 1000;
  const targetSpinSpeed = 0.55 + speedCurve * 4.65;
  const targetWaveSpeed = 1.2 + speedCurve * 2.6;
  const speedDamp = Math.min(1, 0.18 * dtScale);
  prismTrail.spinSpeed += (targetSpinSpeed - prismTrail.spinSpeed) * speedDamp;
  prismTrail.waveSpeed += (targetWaveSpeed - prismTrail.waveSpeed) * speedDamp;
  prismTrail.spinY += dtSec * prismTrail.spinSpeed;
  prismTrail.phase += dtSec * prismTrail.waveSpeed;

  const t = prismTrail.phase;
  const a = prismTrail.spinY + drag3D.rotY;
  const b = 0.32 + Math.sin(t * 0.45) * (0.10 + 0.12 * bloom) + drag3D.rotX;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const cb = Math.cos(b);
  const sb = Math.sin(b);

  // Fade previous frame trails transparently without painting an opaque background box
  tctx.save();
  const fadeAlpha = 0.34 - bloom * 0.12;
  tctx.globalCompositeOperation = "destination-out";
  tctx.globalAlpha = 1;
  tctx.fillStyle = `rgba(0, 0, 0, ${fadeAlpha})`;
  tctx.fillRect(0, 0, boxSize, boxSize);

  tctx.globalCompositeOperation = COLORS.isLight ? "source-over" : "screen";
  const baseScale = 1.02 + bloom * 0.18;
  const breathAmp = 0.045 + 0.085 * bloom;
  const rippleAmp = 0.025 + 0.115 * bloom + neuralState.impactPower * 0.04;
  const radiusScale = Math.max(0.65, Math.min(1.0, sphereR / 85));

  for (let i = 0; i < prismSphereNet.length; i++) {
    const p = prismSphereNet[i];
    const globalBreath = 1 + breathAmp * Math.sin(t * 1.05 + p.y * 1.35);
    const ripple = rippleAmp * Math.sin(p.y * 3.2 - t * 1.55) * Math.cos(p.theta * 2.0 + t * 0.85);
    const shellSplit = bloom * p.band * 0.085 * (0.5 + 0.5 * Math.sin(t * 1.25 + p.y * 1.8));
    const br = baseScale * (globalBreath + ripple + shellSplit);

    const x = p.x * br;
    const y = p.y * br;
    const z = p.z * br;

    const X = x * ca + z * sa;
    let Z = -x * sa + z * ca;
    const Y = y * cb - Z * sb;
    Z = y * sb + Z * cb;

    const k = 1 / (1 - Z * 0.28);
    const depth = Math.min(Math.max((Z + 1) / 2, 0), 1);
    let w = 0.5 + 0.5 * Math.sin(p.y * 4.5 - t * 1.8 + p.x * 1.5);
    w *= w;

    const alpha = Math.min(1, (0.16 + 0.80 * depth) * (0.28 + 0.72 * w) * (0.68 + 0.32 * bloom));
    if (alpha < 0.02) continue;

    const isCyan = p.seed < cyanThreshold;
    let col = isCyan ? COLORS.cyan : COLORS.amber;
    if (w > 0.76 && bloom > 0.12) {
      col = COLORS.sparkCore;
    } else if (w > 0.46 && !isCyan) {
      col = COLORS.amberHot;
    }

    const dotR = (0.85 + 1.65 * w) * k * 0.5 * radiusScale * (0.94 + 0.16 * bloom);

    tctx.globalAlpha = alpha;
    tctx.fillStyle = col;
    tctx.beginPath();
    tctx.arc(half + X * k * sphereR, half + Y * k * sphereR, dotR, 0, Math.PI * 2);
    tctx.fill();
  }
  tctx.restore();

  ctx.save();
  const auraGrad = ctx.createRadialGradient(llmNode.x, llmNode.y, sphereR * 0.12, llmNode.x, llmNode.y, sphereR * 1.65);
  auraGrad.addColorStop(0, hexAlpha(COLORS.amberHot, 0.09 + 0.18 * act));
  auraGrad.addColorStop(0.45, hexAlpha(COLORS.amber, 0.06 + 0.13 * act));
  auraGrad.addColorStop(0.75, hexAlpha(COLORS.cyan, 0.03 + 0.06 * act));
  auraGrad.addColorStop(1, hexAlpha(COLORS.amber, 0));
  ctx.fillStyle = auraGrad;
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, sphereR * 1.65, 0, Math.PI * 2);
  ctx.fill();

  ctx.drawImage(prismTrail.canvas, llmNode.x - half, llmNode.y - half, boxSize, boxSize);
  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", sphereR * 1.28 + 18);
  ctx.restore();
}

function getLiveContextPct() {
  const sess = currentSession();
  const tel = state.telemetry || (sess && sess.telemetry);
  if (tel && typeof tel.contextUsedPct === "number") {
    return tel.contextUsedPct;
  }
  return null;
}

function drawLLMEngine(ctx, llmNode, now, isThinking) {
  const dtScale = stepLLMKinetics(now, isThinking);
  if (state.llmStyle === "point-cloud") {
    drawLLMPointCloud(ctx, llmNode, now, isThinking);
  } else if (state.llmStyle === "prism-sphere") {
    drawLLMPrismSphere(ctx, llmNode, now, isThinking, dtScale);
  } else {
    const subTool = state.activeTools.get("SUBAGENT");
    const hasSubagent = Boolean(
      (subTool && subTool.expiresAt > now) ||
        (state.telemetry &&
          Array.isArray(state.telemetry.subagents) &&
          state.telemetry.subagents.some((s) => s.status && s.status !== "done" && s.status !== "idle"))
    );
    const activeToolCategory = state.lastToolCategory || (hasSubagent ? "SUBAGENT" : "");
    drawExtendedLLMStyle(state.llmStyle, ctx, llmNode, now, isThinking, dtScale, {
      COLORS,
      hexAlpha,
      neuralState,
      drag3D,
      cacheRatio: getLiveCacheRatio(),
      contextPct: getLiveContextPct(),
      drawLLMLabel,
      liveState: state.liveState,
      waitingReason: state.waitingReason,
      morphTransient: state.morphTransient,
      morphToolHold: state.morphToolHold,
      hasSubagent,
      activeToolCategory,
      canvasW,
    });
  }
}

function renderFrame(now) {
  const ctx = dom.canvas.getContext("2d");
  if (!ctx) {
    requestAnimationFrame(renderFrame);
    return;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, canvasW, canvasH);

  // Subtle precision grid
  ctx.save();
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  const gridSize = 36;
  for (let x = gridSize; x < canvasW; x += gridSize) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvasH);
    ctx.stroke();
  }
  for (let y = gridSize; y < canvasH; y += gridSize) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvasW, y);
    ctx.stroke();
  }
  ctx.restore();

  const layout = getLayout(canvasW, canvasH);
  const isWaiting = state.liveState === "waiting_user";
  const isThinking = state.liveState === "thinking" || state.llmThinkingUntil > now;

  // Ambient thinking pulse throttled >= 1150ms & only if no agy->llm pulse is in early flight
  if (isThinking && now - neuralState.lastConduitPulse >= 1150) {
    const hasEarlyThinking = particles.some((pt) => pt.dirKey === "agy->llm" && pt.t < 0.6);
    if (!hasEarlyThinking) {
      neuralState.lastConduitPulse = now;
      spawnParticleBurst("agy", "llm", COLORS.amber, 1, 0, 0.026, 2.2, { audioCue: null });
    }
  }

  // Gentle attention pulse toward USER node when waiting for confirmation/input
  if (isWaiting && now - neuralState.lastWaitingPulse >= 2200) {
    neuralState.lastWaitingPulse = now;
    spawnParticleBurst("agy", "user", COLORS.coral, 1, 0, 0.024, 2.3, { audioCue: null });
  }

  // Aggregate active pulse glow & color per canonical edge
  const edgeGlow = Object.create(null);
  const edgeColor = Object.create(null);
  for (let i = 0; i < particles.length; i++) {
    const pt = particles[i];
    if (pt.edgeId && pt.t >= 0 && pt.t <= 1) {
      edgeGlow[pt.edgeId] = Math.min(1, (edgeGlow[pt.edgeId] || 0) + 0.68);
      edgeColor[pt.edgeId] = pt.color;
    }
  }

  // Primary Single Conduits (User <-> AGY <-> LLM)
  drawConduit(
    ctx,
    getConduitCurve(layout, "user", "agy"),
    Math.max(isWaiting ? 0.68 : state.liveState !== "idle" ? 0.35 : 0, edgeGlow["user-agy"] || 0),
    edgeGlow["user-agy"] ? edgeColor["user-agy"] : isWaiting ? COLORS.coral : COLORS.cyan,
    false
  );
  drawConduit(
    ctx,
    getConduitCurve(layout, "agy", "llm"),
    Math.max(isThinking ? 0.72 : 0, edgeGlow["agy-llm"] || 0),
    edgeGlow["agy-llm"] ? edgeColor["agy-llm"] : COLORS.amber,
    false
  );

  // Orthogonal Tool Bus base skeleton + active conduit overlays
  drawToolBusBase(ctx, layout);
  for (let i = 0; i < layout.toolDock.length; i++) {
    const slot = layout.toolDock[i];
    const edgeId = `agy-tool:${slot.key}`;
    const activeInfo = state.activeTools.get(slot.key);
    const isSlotLit = Boolean(activeInfo && activeInfo.expiresAt > now);
    const glow = Math.max(isSlotLit ? 0.68 : 0, edgeGlow[edgeId] || 0);
    if (glow > 0.04) {
      const col = edgeGlow[edgeId] ? edgeColor[edgeId] : COLORS.emerald;
      drawConduit(ctx, getConduitCurve(layout, "agy", `tool:${slot.key}`), glow, col, true, false);
    }
  }

  // Arrival ripples (circular on anchors, pill-shaped on dock slots)
  for (let i = ripples.length - 1; i >= 0; i--) {
    const rp = ripples[i];
    if (rp.type === "pill") {
      rp.expand += 0.85;
      rp.alpha *= 0.91;
      if (rp.alpha < 0.03 || rp.expand >= rp.maxExpand) {
        ripples.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(
        rp.x - rp.w * 0.5 - rp.expand * 0.5,
        rp.y - rp.h * 0.5 - rp.expand * 0.35,
        rp.w + rp.expand,
        rp.h + rp.expand * 0.7,
        5 + rp.expand * 0.2
      );
      ctx.strokeStyle = hexAlpha(rp.color, rp.alpha);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    } else {
      rp.r += 1.25;
      rp.alpha *= 0.92;
      if (rp.alpha < 0.03 || rp.r >= rp.maxR) {
        ripples.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
      ctx.strokeStyle = hexAlpha(rp.color, rp.alpha);
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();
    }
  }

  // P1 Optical Laser Needle Pulses strictly along each single conduit
  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i];
    pt.t += pt.speed;
    if (pt.t > 1) {
      spawnRipple(pt.targetKey, pt.color);
      if (pt.audioCue) {
        if (pt.audioCue.kind === "llm_impact") {
          audio.playLlmImpact({ soft: Boolean(pt.audioCue.soft) });
        } else if (pt.audioCue.kind === "tool_dispatch") {
          audio.playToolDispatch(pt.audioCue.category);
        } else if (pt.audioCue.kind === "turn_complete") {
          audio.playTurnComplete();
        }
      }
      if (pt.targetKey === "llm") {
        neuralState.impactPower = 1.0;
        neuralState.impactPhase = 0;
        triggerNeuralSurge(0.85);
      }
      particles.splice(i, 1);
      continue;
    }
    if (pt.t < 0) continue;

    const tStart = Math.max(0, pt.t - 0.14);
    const tEnd = Math.min(1, pt.t);
    const headPos = evalConduit(pt.curve, tEnd);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (tEnd - tStart > 0.004) {
      const pts = sliceConduitPoints(pt.curve, tStart, tEnd);
      const tailPos = pts[0];
      if (pts.length >= 2 && Math.hypot(headPos.x - tailPos.x, headPos.y - tailPos.y) >= 0.5) {
        // Slim glowing sheath
        const sheathGrad = ctx.createLinearGradient(tailPos.x, tailPos.y, headPos.x, headPos.y);
        sheathGrad.addColorStop(0, hexAlpha(pt.color, 0));
        sheathGrad.addColorStop(1, hexAlpha(pt.color, COLORS.isLight ? 0.18 : 0.24));
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
        ctx.strokeStyle = sheathGrad;
        ctx.lineWidth = 3.8;
        ctx.stroke();

        // Razor-sharp optical laser core
        const coreGrad = ctx.createLinearGradient(tailPos.x, tailPos.y, headPos.x, headPos.y);
        coreGrad.addColorStop(0, hexAlpha(pt.color, 0));
        coreGrad.addColorStop(0.7, hexAlpha(pt.color, 0.92));
        coreGrad.addColorStop(1, COLORS.sparkCore);
        ctx.save();
        ctx.shadowColor = pt.color;
        ctx.shadowBlur = COLORS.isLight ? 3 : 6;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
        ctx.strokeStyle = coreGrad;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Leading pinpoint photon
    ctx.beginPath();
    ctx.arc(headPos.x, headPos.y, 4.8, 0, Math.PI * 2);
    ctx.fillStyle = hexAlpha(pt.color, 0.28);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(headPos.x, headPos.y, 2.1, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.sparkCore;
    ctx.fill();

    ctx.restore();
  }

  // Distinct Node Silhouettes + Tool Execution Dock
  const phase = now * 0.001;
  drawUserAnchor(ctx, layout.user, COLORS.cyan, state.liveState === "active", isWaiting, now);
  drawAgyRouter(ctx, layout.agy, COLORS.cyan, state.liveState !== "idle", state.liveState !== "idle" ? phase : 0);
  drawLLMEngine(ctx, layout.llm, now, isThinking);
  drawToolDock(ctx, layout, now);
  audio.updateThinkingAmbient(neuralState.thinkingRamp, isThinking);

  requestAnimationFrame(renderFrame);
}
requestAnimationFrame(renderFrame);

// ---------------------------------------------------------------------------
// Data & Animation Triggers
// ---------------------------------------------------------------------------
function triggerStepAnimation(step) {
  const now = performance.now();
  if (step.kind === "user_input") {
    const sess = currentSession();
    const isCodex = step.provider === "codex" || (sess && sess.provider === "codex");
    state.morphTransient = null;
    state.morphToolHold = null;
    state.pendingToolCategories = [];
    state.llmThinkingUntil = now + 1800;
    state.lastActivityText = isCodex ? "Prompt sent to Codex" : "Prompt sent to AGY orchestrator";
    audio.playUserSend();
    spawnParticleBurst("user", "agy", COLORS.cyan, 1, 0, 0.028, 2.4);
    setTimeout(() => {
      spawnParticleBurst("agy", "llm", COLORS.amber, 1, 0, 0.026, 2.4, {
        audioCue: { kind: "llm_impact" },
      });
    }, 220);
  } else if (step.kind === "llm_turn") {
    state.llmThinkingUntil = now + 1500;
    triggerNeuralSurge(0.95);
    const outCount = Math.max(1, Math.round((step.outputTokens || 100) / 140));
    const hasCache = (step.cacheReadTokens || 0) > 0;
    const totalContextIn = (step.inputTokens || 0) + (step.cacheReadTokens || 0);
    const cacheRatio = totalContextIn > 0 ? (step.cacheReadTokens || 0) / totalContextIn : 0;
    state.lastActivityText = hasCache
      ? `LLM response (${formatCompact(step.cacheReadTokens)} cached, ${formatCompact(step.outputTokens)} out)`
      : `LLM response (${formatCompact(step.outputTokens)} out)`;
    audio.playLlmTurn({ hasCache, cacheRatio, outputTokens: step.outputTokens || 0 });
    spawnParticleBurst("llm", "agy", hasCache ? COLORS.cyan : COLORS.amber, outCount, 0, 0.028, 2.5);

    if (step.toolCalls && step.toolCalls.length > 0) {
      state.pendingToolCategories = step.toolCalls.map((tc) => classifyTool(tc.name));
      state.lastToolCategory = state.pendingToolCategories[0] || "";
      state.morphToolHold = { category: state.lastToolCategory, until: now + 1350 };
      step.toolCalls.forEach((tc, idx) => {
        const cat = classifyTool(tc.name);
        state.activeTools.set(cat, { name: tc.name, expiresAt: now + 2600 });
        setTimeout(() => {
          spawnParticleBurst("agy", `tool:${cat}`, COLORS.emerald, 1, 0, 0.028, 2.4, {
            audioCue: { kind: "tool_dispatch", category: cat },
          });
        }, 160 + idx * 120);
      });
      state.lastActivityText = `Dispatching ${step.toolCalls.map((t) => t.name).slice(0, 3).join(", ")}`;
    } else {
      state.pendingToolCategories = [];
      state.morphToolHold = null;
      state.morphTransient = { kind: "done", until: now + 1650 };
      setTimeout(() => {
        spawnParticleBurst("agy", "user", COLORS.cyan, 1, 0, 0.028, 2.4, {
          audioCue: { kind: "turn_complete" },
        });
      }, 250);
    }
  } else if (step.kind === "tool_result") {
    state.morphTransient = null;
    state.llmThinkingUntil = now + 1400;
    const cat = classifyTool(step.matchedTool);
    const pendingIdx = state.pendingToolCategories.indexOf(cat);
    if (pendingIdx >= 0) {
      state.pendingToolCategories.splice(pendingIdx, 1);
    }
    if (state.pendingToolCategories.length > 0) {
      state.lastToolCategory = state.pendingToolCategories[0];
      state.morphToolHold = { category: state.lastToolCategory, until: now + 1250 };
    } else {
      state.lastToolCategory = cat;
      // Intentionally keep any active morphToolHold so fast batched calls finish their visual dwell.
    }
    state.activeTools.set(cat, { name: step.matchedTool || "tool", expiresAt: now + 1800 });
    state.lastActivityText = `Tool ${step.matchedTool || "result"} returned → feeding back to LLM`;
    audio.playToolReturn({ category: cat, isError: false, durationMs: step.durationMs || 0 });
    spawnParticleBurst(`tool:${cat}`, "agy", COLORS.emerald, 1, 0, 0.028, 2.4);
    setTimeout(() => {
      spawnParticleBurst("agy", "llm", COLORS.amber, 1, 0, 0.026, 2.4, {
        audioCue: { kind: "llm_impact", soft: true },
      });
    }, 220);
  }
  updateHudCaption();
}

function triggerHookAnimation(hook) {
  const now = performance.now();
  switch (hook.event) {
    case "PreInvocation":
      state.morphTransient = null;
      state.llmThinkingUntil = now + 4500;
      triggerNeuralSurge(0.95);
      state.lastActivityText = `Hook: invoking ${shortModel(hook.modelName || state.modelName)}…`;
      spawnParticleBurst("agy", "llm", COLORS.amber, 1, 0, 0.026, 2.4, {
        audioCue: { kind: "llm_impact" },
      });
      break;
    case "PostToolUse": {
      const cat = classifyTool(hook.toolName);
      state.lastToolCategory = cat;
      if (hook.error) {
        state.morphToolHold = null;
        state.morphTransient = { kind: "error", until: now + 2000 };
      } else if (!(state.morphToolHold && state.morphToolHold.until > now + 400 && state.morphToolHold.category === cat)) {
        state.morphToolHold = { category: cat, until: now + 1200 };
      }
      state.activeTools.set(cat, { name: hook.toolName || "tool", expiresAt: now + 2400 });
      state.lastActivityText = `Hook: ${hook.toolName || "tool"} completed`;
      audio.playToolReturn({ category: cat, isError: Boolean(hook.error), durationMs: 0 });
      spawnParticleBurst(`tool:${cat}`, "agy", hook.error ? COLORS.coral : COLORS.emerald, 1, 0, 0.028, 2.4);
      break;
    }
    case "PostInvocation":
      state.llmThinkingUntil = now + 3500;
      state.lastActivityText = "Hook: feeding tool outputs back to LLM";
      spawnParticleBurst("agy", "llm", COLORS.amber, 1, 0, 0.026, 2.4, {
        audioCue: { kind: "llm_impact", soft: true },
      });
      break;
    case "Stop":
      state.llmThinkingUntil = 0;
      state.morphToolHold = null;
      state.pendingToolCategories = [];
      if (!(state.morphTransient && state.morphTransient.kind === "done" && state.morphTransient.until > now)) {
        state.morphTransient = { kind: "done", until: now + 1500 };
      }
      state.lastActivityText = `Turn finished (${hook.terminationReason || "IDLE"})`;
      spawnParticleBurst("agy", "user", COLORS.cyan, 1, 0, 0.028, 2.4, {
        audioCue: { kind: "turn_complete" },
      });
      break;
  }
  updateHudCaption();
}

// ---------------------------------------------------------------------------
// UI Rendering (XSS-safe DOM builders using textContent only)
// ---------------------------------------------------------------------------
function syncWaitingAlert() {
  const isWaiting = state.liveState === "waiting_user";
  const dismissed = isWaiting && state.waitingDismissKey !== 0 && state.waitingDismissKey === state.waitingEpisodeId;
  const initialDelayMs = state.waitingReason === "approval" ? 1500 : 400;
  audio.setWaitingAlert(isWaiting && !dismissed, {
    initialDelayMs,
    intervalMs: 4500,
    maxCycles: 40,
  });
}

function setLiveState(nextState, waitingReason = "") {
  const normalized = nextState || "idle";
  if (normalized === "waiting_user") {
    if (state.liveState !== "waiting_user") {
      state.waitingEpisodeId += 1;
      state.waitingDismissKey = 0;
    }
    state.liveState = "waiting_user";
    state.waitingReason = waitingReason || state.waitingReason || "input";
  } else {
    state.liveState = normalized;
    state.waitingReason = "";
    state.waitingDismissKey = 0;
  }
  syncWaitingAlert();
}

function formatWaitingPillText(reason, dismissed) {
  let label = "WAITING INPUT";
  if (reason === "approval") label = "WAITING APPROVAL";
  else if (reason === "question") label = "WAITING DECISION";
  else if (reason === "feedback") label = "WAITING FEEDBACK";
  return dismissed ? `${label} · MUTED` : label;
}

function renderAll() {
  renderHeader();
  renderWaterfall();
  renderTimeline();
  updateHudCaption();
}

function renderHeader() {
  const sess = currentSession();
  const live = state.liveState || (sess ? sess.liveState : "idle") || "idle";
  const reason = state.waitingReason || (sess ? sess.waitingReason : "") || "";
  const isWaiting = live === "waiting_user";
  const isMuted = isWaiting && state.waitingDismissKey !== 0 && state.waitingDismissKey === state.waitingEpisodeId;

  dom.livePill.className = `status-pill state-${live}${isMuted ? " is-muted" : ""}`;
  dom.livePillText.textContent = isWaiting
    ? formatWaitingPillText(reason, isMuted)
    : live.toUpperCase().replace("_", " ");
  dom.livePill.title = isWaiting
    ? isMuted
      ? "Click to resume waiting beep reminder"
      : "Click to silence beep reminder for this prompt"
    : "";

  const model = (sess && sess.model) || state.modelName || "—";
  state.modelName = model;
  const shortModelName = shortModel(model);
  dom.modelBadgeText.textContent = shortModelName;
  if (dom.moreModelText) dom.moreModelText.textContent = shortModelName;

  const tel = state.telemetry || (sess && sess.telemetry);
  if (tel && typeof tel.contextUsedPct === "number") {
    dom.contextBadge.classList.remove("is-hidden");
    dom.contextBadgeText.textContent = `CTX ${tel.contextUsedPct.toFixed(1)}%`;
  } else {
    dom.contextBadge.classList.add("is-hidden");
  }

  const hooksText = state.hooksInstalled ? "Hooks + Transcript" : "Transcript Mode";
  dom.hooksDot.className = state.hooksInstalled ? "mini-dot is-on" : "mini-dot";
  dom.hooksBadgeText.textContent = hooksText;
  if (dom.moreHooksDot) dom.moreHooksDot.className = state.hooksInstalled ? "mini-dot is-on" : "mini-dot";
  if (dom.moreHooksText) dom.moreHooksText.textContent = hooksText;

  // Live indicator dots on Agent Switcher
  const agyLive = state.sessions.some((s) => sessionProvider(s) === "agy" && s.liveState !== "idle");
  const codexLive = state.sessions.some((s) => sessionProvider(s) === "codex" && s.liveState !== "idle");
  if (dom.dotAgy) dom.dotAgy.classList.toggle("is-live", agyLive);
  if (dom.dotCodex) dom.dotCodex.classList.toggle("is-live", codexLive);

  // Rebuild session dropdown preserving selection (filtered by providerFilter)
  const visible = filteredSessions();
  const prevVal = state.activeSessionId;
  dom.sessionSelect.textContent = "";
  if (visible.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent =
      state.providerFilter === "codex"
        ? "No Codex sessions discovered yet"
        : state.providerFilter === "agy"
          ? "No AGY sessions discovered yet"
          : "No sessions discovered yet";
    dom.sessionSelect.appendChild(opt);
  } else {
    for (const s of visible) {
      const opt = document.createElement("option");
      opt.value = s.id;
      const srcTag = s.provider === "codex" ? "[CODEX] " : "[AGY] ";
      const prefix = s.liveState !== "idle" ? `[${s.liveState.toUpperCase()}] ` : "";
      opt.textContent = `${srcTag}${prefix}${s.title || s.id.slice(0, 8)} (${s.stepCount})`;
      dom.sessionSelect.appendChild(opt);
    }
    if (visible.some((s) => s.id === prevVal)) {
      dom.sessionSelect.value = prevVal;
    }
  }
}

function updateHudCaption() {
  const sess = currentSession();
  const txt = state.lastActivityText || (sess && sess.lastActivity) || "Waiting for live agy activity…";
  dom.hudCaptionText.textContent = txt;
}

function renderWaterfall() {
  let totalIn = 0;
  let totalCache = 0;
  let totalOut = 0;
  let rounds = 0;
  let tools = 0;

  const llmSteps = [];
  for (const s of state.steps) {
    if (s.kind === "llm_turn") {
      rounds++;
      totalIn += s.inputTokens || 0;
      totalCache += s.cacheReadTokens || 0;
      totalOut += s.outputTokens || 0;
      tools += (s.toolCalls && s.toolCalls.length) || 0;
      llmSteps.push(s);
    }
  }

  const totalContextIn = totalIn + totalCache;
  const hitPct = totalContextIn > 0 ? Math.round((totalCache / totalContextIn) * 100) : 0;

  dom.kpiInput.textContent = formatCompact(totalIn);
  dom.kpiCache.textContent = "";
  dom.kpiCache.appendChild(document.createTextNode(formatCompact(totalCache) + " "));
  const pctEl = document.createElement("small");
  pctEl.textContent = `(${hitPct}%)`;
  dom.kpiCache.appendChild(pctEl);
  dom.kpiOutput.textContent = formatCompact(totalOut);
  dom.kpiRounds.textContent = String(rounds);
  dom.kpiTools.textContent = String(tools);

  dom.waterfallBars.textContent = "";
  if (llmSteps.length === 0) {
    const empty = document.createElement("div");
    empty.className = "wf-empty";
    empty.textContent = "No LLM turns recorded in this session yet";
    dom.waterfallBars.appendChild(empty);
    return;
  }

  let maxTokens = 1;
  for (const s of llmSteps) {
    const sum = (s.inputTokens || 0) + (s.cacheReadTokens || 0) + (s.outputTokens || 0);
    if (sum > maxTokens) maxTokens = sum;
  }

  llmSteps.forEach((s, idx) => {
    const col = document.createElement("div");
    col.className = "wf-col";
    const stack = document.createElement("div");
    stack.className = "wf-stack";

    const sum = (s.inputTokens || 0) + (s.cacheReadTokens || 0) + (s.outputTokens || 0);
    const totalHeightPct = Math.max(8, Math.round((sum / maxTokens) * 100));
    stack.style.height = `${totalHeightPct}%`;

    if ((s.cacheReadTokens || 0) > 0) {
      const seg = document.createElement("div");
      seg.className = "wf-seg-cache";
      seg.style.flexGrow = String(s.cacheReadTokens);
      stack.appendChild(seg);
    }
    if ((s.inputTokens || 0) > 0) {
      const seg = document.createElement("div");
      seg.className = "wf-seg-input";
      seg.style.flexGrow = String(s.inputTokens);
      stack.appendChild(seg);
    }
    if ((s.outputTokens || 0) > 0) {
      const seg = document.createElement("div");
      seg.className = "wf-seg-output";
      seg.style.flexGrow = String(s.outputTokens);
      stack.appendChild(seg);
    }

    col.addEventListener("mouseenter", () => {
      dom.waterfallTooltip.classList.remove("is-hidden");
      dom.waterfallTooltip.textContent =
        `R${idx + 1} · cache ${formatCompact(s.cacheReadTokens || 0)} · in ${formatCompact(s.inputTokens || 0)} · out ${formatCompact(s.outputTokens || 0)}`;
    });
    col.addEventListener("mouseleave", () => {
      dom.waterfallTooltip.classList.add("is-hidden");
    });

    col.appendChild(stack);
    dom.waterfallBars.appendChild(col);
  });
}

function renderTimeline() {
  dom.timelineList.textContent = "";

  const merged = [];
  for (const s of state.steps) {
    merged.push({ itemType: "step", ts: s.createdAt || "", data: s });
  }
  for (const h of state.hooks) {
    merged.push({ itemType: "hook", ts: h.timestamp || "", data: h });
  }
  merged.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));

  const filtered = merged.filter((item) => {
    if (state.filter === "all") return true;
    if (item.itemType === "hook") return state.filter === "hooks";
    const s = item.data;
    if (state.filter === "thinking") return Boolean(s.thinking);
    if (state.filter === "tools") return s.kind === "tool_result" || (s.toolCalls && s.toolCalls.length > 0);
    if (state.filter === "messages") return s.kind === "user_input" || (s.kind === "llm_turn" && Boolean(s.content));
    return true;
  });

  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-timeline";
    empty.textContent = "No events match this filter. Start a conversation in agy or click Simulate Loop.";
    dom.timelineList.appendChild(empty);
    return;
  }

  // Render at most the latest 160 entries to keep DOM snappy
  const slice = filtered.length > 160 ? filtered.slice(filtered.length - 160) : filtered;
  for (const item of slice) {
    if (item.itemType === "hook") {
      dom.timelineList.appendChild(buildHookNode(item.data));
    } else {
      dom.timelineList.appendChild(buildStepCard(item.data));
    }
  }

  if (state.autoScroll) {
    dom.timelineScroll.scrollTop = dom.timelineScroll.scrollHeight;
  }
}

function buildStepCard(step) {
  const card = document.createElement("article");
  card.className = "ev-card";

  const head = document.createElement("div");
  head.className = "ev-head";

  const headLeft = document.createElement("div");
  headLeft.className = "ev-head-left";

  const role = document.createElement("span");
  role.className = "ev-role";
  const meta = document.createElement("span");
  meta.className = "ev-meta";

  if (step.kind === "user_input") {
    card.classList.add("ev-card-user");
    role.classList.add("role-user");
    role.textContent = "USER";
    meta.textContent = `#${step.stepIndex}`;
  } else if (step.kind === "llm_turn") {
    card.classList.add("ev-card-llm");
    role.classList.add("role-llm");
    role.textContent = "LLM";
    const tokStr = `${formatCompact(step.inputTokens || 0)} in · ${formatCompact(step.cacheReadTokens || 0)} cache · ${formatCompact(step.outputTokens || 0)} out`;
    meta.textContent = `${shortModel(step.model)} · ${tokStr}`;
  } else if (step.kind === "tool_result") {
    card.classList.add("ev-card-tool");
    role.classList.add("role-tool");
    role.textContent = "TOOL";
    const dur = step.durationMs > 0 ? ` · ${step.durationMs}ms` : "";
    meta.textContent = `${step.matchedTool || "output"}${dur}`;
  } else {
    role.textContent = step.rawType || "STEP";
    meta.textContent = `#${step.stepIndex}`;
  }

  const timeEl = document.createElement("span");
  timeEl.className = "ev-time";
  timeEl.textContent = formatClock(step.createdAt);

  headLeft.appendChild(role);
  headLeft.appendChild(meta);
  head.appendChild(headLeft);
  head.appendChild(timeEl);
  card.appendChild(head);

  if (step.thinking) {
    const details = document.createElement("details");
    details.className = "ev-thinking";
    const summary = document.createElement("summary");
    summary.textContent = `Thinking trace (${step.thinking.length} chars)`;
    const thinkBody = document.createElement("div");
    thinkBody.className = "ev-thinking-text";
    thinkBody.textContent = step.thinking;
    details.appendChild(summary);
    details.appendChild(thinkBody);
    card.appendChild(details);
  }

  if (step.toolCalls && step.toolCalls.length > 0) {
    const chips = document.createElement("div");
    chips.className = "tool-chips";
    for (const tc of step.toolCalls) {
      const chip = document.createElement("span");
      chip.className = "tool-chip";
      chip.textContent = tc.summary || tc.name;
      chip.title = tc.summary || tc.name;
      chips.appendChild(chip);
    }
    card.appendChild(chips);
  }

  if (step.content) {
    const body = document.createElement("div");
    body.className = step.kind === "tool_result" ? "ev-body ev-body-mono" : "ev-body";
    body.textContent = step.content;
    card.appendChild(body);

    if (step.content.length > 260 || step.content.split("\n").length > 6) {
      const exp = document.createElement("button");
      exp.type = "button";
      exp.className = "expand-btn";
      exp.textContent = "Expand";
      exp.addEventListener("click", () => {
        const expanded = body.classList.toggle("is-expanded");
        exp.textContent = expanded ? "Collapse" : "Expand";
      });
      card.appendChild(exp);
    }
  }

  return card;
}

function buildHookNode(hook) {
  const row = document.createElement("div");
  row.className = hook.error ? "hook-chip-row is-error" : "hook-chip-row";

  const left = document.createElement("span");
  const pill = document.createElement("span");
  pill.className = "hook-pill";
  pill.textContent = hook.event;
  left.appendChild(pill);

  const detailParts = [];
  if (hook.toolName) detailParts.push(hook.toolName);
  if (hook.invocationNum) detailParts.push(`round #${hook.invocationNum}`);
  if (hook.terminationReason) detailParts.push(hook.terminationReason);
  if (hook.error) detailParts.push(`err: ${hook.error}`);
  if (detailParts.length > 0) {
    left.appendChild(document.createTextNode(" · " + detailParts.join(" · ")));
  }

  const timeEl = document.createElement("span");
  timeEl.className = "ev-time";
  timeEl.textContent = formatClock(hook.timestamp);

  row.appendChild(left);
  row.appendChild(timeEl);
  return row;
}

// ---------------------------------------------------------------------------
// SSE & REST Fetching
// ---------------------------------------------------------------------------
let sseSource = null;
let authCheckInFlight = false;

function showAuthOverlay(errMsg = "") {
  if (!dom.authOverlay) return;
  dom.authOverlay.classList.remove("is-hidden");
  if (dom.authError) {
    if (errMsg) {
      dom.authError.textContent = errMsg;
      dom.authError.classList.remove("is-hidden");
    } else {
      dom.authError.textContent = "";
      dom.authError.classList.add("is-hidden");
    }
  }
  if (dom.authTokenInput) {
    dom.authTokenInput.focus();
  }
}

function hideAuthOverlay() {
  if (!dom.authOverlay) return;
  dom.authOverlay.classList.add("is-hidden");
  if (dom.authError) {
    dom.authError.textContent = "";
    dom.authError.classList.add("is-hidden");
  }
}

async function verifyAuthStatusAndGate() {
  if (authCheckInFlight) return;
  authCheckInFlight = true;
  try {
    const res = await fetch("/api/auth/status", { cache: "no-store" });
    if (!res.ok) return;
    const status = await res.json();
    if (status.authRequired && !status.authenticated) {
      if (sseSource) {
        sseSource.close();
        sseSource = null;
      }
      dom.sseConnLabel.textContent = "Locked";
      dom.sseConnLabel.classList.remove("is-connected");
      showAuthOverlay("Authentication required");
    }
  } catch {
    // ignore transient network check errors
  } finally {
    authCheckInFlight = false;
  }
}

async function bootstrapAuthAndConnect() {
  try {
    const res = await fetch("/api/auth/status", { cache: "no-store" });
    if (res.ok) {
      const status = await res.json();
      if (status.authRequired && !status.authenticated) {
        dom.sseConnLabel.textContent = "Locked";
        dom.sseConnLabel.classList.remove("is-connected");
        showAuthOverlay();
        return;
      }
    }
  } catch {
    // fall through to EventSource if status probe fails transiently
  }
  hideAuthOverlay();
  connectSSE();
}

if (dom.authForm) {
  dom.authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const token = dom.authTokenInput ? dom.authTokenInput.value.trim() : "";
    if (!token) {
      showAuthOverlay("Please enter an access token");
      return;
    }
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (!res.ok) {
        let msg = "Invalid access token";
        try {
          const data = await res.json();
          if (data && data.error) msg = data.error;
        } catch {
          // ignore json parse failure
        }
        showAuthOverlay(msg);
        return;
      }
      if (dom.authTokenInput) dom.authTokenInput.value = "";
      hideAuthOverlay();
      connectSSE();
    } catch {
      showAuthOverlay("Failed to reach server");
    }
  });
}

function connectSSE() {
  if (sseSource) {
    sseSource.close();
    sseSource = null;
  }
  const es = new EventSource("/api/events");
  sseSource = es;

  es.onopen = () => {
    dom.sseConnLabel.textContent = "SSE Connected";
    dom.sseConnLabel.classList.add("is-connected");
  };

  es.onerror = () => {
    dom.sseConnLabel.textContent = "Reconnecting…";
    dom.sseConnLabel.classList.remove("is-connected");
    verifyAuthStatusAndGate();
  };

  es.addEventListener("snapshot", (e) => {
    const env = JSON.parse(e.data);
    const snap = env.data || {};
    state.hooksInstalled = Boolean(snap.hooksInstalled);
    state.sessions = snap.sessions || [];
    if (state.simulating) return;
    if (snap.activeSession && matchesProviderFilter(sessionProvider(snap.activeSession.summary))) {
      applySessionDetail(snap.activeSession);
    } else {
      const matching = filteredSessions();
      if (matching.length > 0) {
        selectSession(matching[0].id);
      } else {
        renderAll();
      }
    }
  });

  es.addEventListener("session_update", (e) => {
    const env = JSON.parse(e.data);
    const summary = env.data;
    if (!summary || !summary.id) return;
    upsertSessionSummary(summary);
    if (state.simulating) return;

    if (summary.liveState !== "idle" && canAutoSwitch(summary.id, sessionProvider(summary), summary.liveState === "waiting_user")) {
      state.lastAutoSwitchAt = performance.now();
      selectSession(summary.id);
      return;
    }
    if (summary.id === state.activeSessionId) {
      state.lastActiveEventAt = performance.now();
      setLiveState(summary.liveState || "idle", summary.waitingReason || "");
      if (summary.model) state.modelName = summary.model;
      if (summary.lastActivity) state.lastActivityText = summary.lastActivity;
    }
    renderHeader();
    updateHudCaption();
  });

  es.addEventListener("step", (e) => {
    const env = JSON.parse(e.data);
    const step = env.data;
    if (!step || state.simulating) return;
    const stepSess = state.sessions.find((s) => s.id === step.conversationId);
    const stepProv = step.provider || sessionProvider(stepSess);
    if (canAutoSwitch(step.conversationId, stepProv)) {
      state.lastAutoSwitchAt = performance.now();
      selectSession(step.conversationId);
      return;
    }
    if (step.conversationId !== state.activeSessionId) return;

    state.lastActiveEventAt = performance.now();
    state.steps.push(step);
    triggerStepAnimation(step);
    renderWaterfall();
    renderTimeline();
  });

  es.addEventListener("hook", (e) => {
    const env = JSON.parse(e.data);
    const hook = env.data;
    if (!hook || state.simulating) return;
    if (hook.conversationId !== state.activeSessionId) return;

    state.lastActiveEventAt = performance.now();
    state.hooks.push(hook);
    triggerHookAnimation(hook);
    renderTimeline();
  });

  es.addEventListener("telemetry", (e) => {
    const env = JSON.parse(e.data);
    const tel = env.data;
    if (!tel || state.simulating) return;
    if (tel.conversationId !== state.activeSessionId) return;

    state.telemetry = tel;
    renderHeader();
  });
}

let selectSeq = 0;

function applySessionDetail(detail) {
  state.activeSessionId = detail.summary.id;
  state.morphTransient = null;
  state.morphToolHold = null;
  state.pendingToolCategories = [];
  const nextLiveState = detail.summary.liveState || "idle";
  let restoredToolCat = "";
  const detailSteps = detail.steps || [];
  if (nextLiveState === "tool_running") {
    for (let i = detailSteps.length - 1; i >= 0; i--) {
      const s = detailSteps[i];
      if (s.kind === "llm_turn" && s.toolCalls && s.toolCalls.length > 0) {
        restoredToolCat = classifyTool(s.toolCalls[0].name);
        break;
      }
    }
  }
  state.lastToolCategory = restoredToolCat;
  setLiveState(nextLiveState, detail.summary.waitingReason || "");
  state.modelName = detail.summary.model || "—";
  state.steps = detailSteps;
  state.hooks = detail.hooks || [];
  state.telemetry = detail.telemetry || detail.summary.telemetry || null;
  state.lastActivityText = detail.summary.lastActivity || "Synced session history";
  state.lastActiveEventAt = performance.now();
  renderAll();
}

async function selectSession(id) {
  stopReplayAndSim();
  if (!id) return;
  const reqSeq = ++selectSeq;
  try {
    const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
    if (res.status === 401) {
      if (sseSource) {
        sseSource.close();
        sseSource = null;
      }
      showAuthOverlay("Authentication required");
      return;
    }
    if (!res.ok || reqSeq !== selectSeq) return;
    const detail = await res.json();
    if (reqSeq !== selectSeq) return;
    applySessionDetail(detail);
  } catch (err) {
    console.error("Failed to fetch session:", err);
  }
}

function upsertSessionSummary(summary) {
  const idx = state.sessions.findIndex((s) => s.id === summary.id);
  if (idx >= 0) {
    state.sessions[idx] = summary;
  } else {
    state.sessions.unshift(summary);
  }
  state.sessions.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

// ---------------------------------------------------------------------------
// Replay & Interactive Simulation
// ---------------------------------------------------------------------------
function setSimulatingUI(active) {
  const topSpan = dom.simulateBtn ? dom.simulateBtn.querySelector("span") : null;
  if (topSpan) topSpan.textContent = active ? "Stop Sim" : "Simulate";
  if (dom.moreSimulateText) dom.moreSimulateText.textContent = active ? "Stop Simulation" : "Simulate Loop";
  if (dom.moreSimulateBtn) dom.moreSimulateBtn.classList.toggle("is-active", active);
}

function stopReplayAndSim() {
  for (const tid of state.replayTimers) {
    clearTimeout(tid);
  }
  state.replayTimers = [];
  state.morphTransient = null;
  state.morphToolHold = null;
  state.lastToolCategory = "";
  state.pendingToolCategories = [];
  if (state.simulating) {
    state.simulating = false;
    setSimulatingUI(false);
    setLiveState("idle");
  }
}

function replayCurrentSession() {
  if (state.steps.length === 0) return;
  stopReplayAndSim();

  const sourceSteps = [...state.steps];
  state.steps = [];
  state.hooks = [];
  renderWaterfall();
  renderTimeline();

  sourceSteps.forEach((step, idx) => {
    const tid = setTimeout(() => {
      state.steps.push(step);
      state.liveState =
        step.kind === "user_input"
          ? "thinking"
          : step.kind === "llm_turn" && step.toolCalls && step.toolCalls.length > 0
            ? "tool_running"
            : step.kind === "tool_result"
              ? "thinking"
              : "idle";
      if (step.model) state.modelName = step.model;
      triggerStepAnimation(step);
      renderHeader();
      renderWaterfall();
      renderTimeline();
    }, idx * 550);
    state.replayTimers.push(tid);
  });
}

function runSimulation() {
  if (state.simulating) {
    stopReplayAndSim();
    if (state.activeSessionId) selectSession(state.activeSessionId);
    return;
  }
  stopReplayAndSim();
  state.simulating = true;
  setSimulatingUI(true);

  state.steps = [];
  state.hooks = [];
  state.modelName = "gemini-4-neon-high";
  renderAll();

  const baseTs = Date.now();
  const tsAt = (sec) => new Date(baseTs + sec * 1000).toISOString();

  const script = [
    {
      delay: 150,
      type: "step",
      liveState: "thinking",
      data: {
        stepIndex: 0,
        kind: "user_input",
        createdAt: tsAt(0),
        content: "Inspect server handlers, search docs, verify MCP, and delegate a test audit.",
      },
    },
    {
      delay: 750,
      type: "hook",
      liveState: "thinking",
      data: { event: "PreInvocation", modelName: "gemini-4-neon-high", invocationNum: 1, timestamp: tsAt(0.75) },
    },
    {
      delay: 2350,
      type: "step",
      liveState: "tool_running",
      data: {
        stepIndex: 1,
        kind: "llm_turn",
        createdAt: tsAt(2.35),
        model: "gemini-4-neon-high",
        inputTokens: 14200,
        cacheReadTokens: 0,
        outputTokens: 310,
        thinking: "Locating server handlers and running existing tests before editing.",
        toolCalls: [
          { name: "read_file", summary: "read_file(server.go)" },
          { name: "run_command", summary: "run_command(go test ./...)" },
        ],
      },
    },
    {
      delay: 3950,
      type: "step",
      liveState: "tool_running",
      data: {
        stepIndex: 2,
        kind: "tool_result",
        matchedTool: "read_file",
        durationMs: 42,
        createdAt: tsAt(3.95),
        content: "package server\n// NewHandler builds the HTTP router...",
      },
    },
    {
      delay: 5550,
      type: "step",
      liveState: "thinking",
      data: {
        stepIndex: 3,
        kind: "tool_result",
        matchedTool: "run_command",
        durationMs: 680,
        createdAt: tsAt(5.55),
        content: "ok   agy-pulse/internal/server   0.214s",
      },
    },
    {
      delay: 6150,
      type: "hook",
      liveState: "thinking",
      data: { event: "PreInvocation", modelName: "gemini-4-neon-high", invocationNum: 2, timestamp: tsAt(6.15) },
    },
    {
      delay: 11250,
      type: "step",
      liveState: "tool_running",
      data: {
        stepIndex: 4,
        kind: "llm_turn",
        createdAt: tsAt(11.25),
        model: "gemini-4-neon-high",
        inputTokens: 1850,
        cacheReadTokens: 14500,
        outputTokens: 490,
        thinking: "Deep reasoning complete! Checking web docs and MCP schema in parallel.",
        toolCalls: [
          { name: "search_web", summary: "search_web(SSE heartbeat spec)" },
          { name: "mcp_docs_lookup", summary: "mcp_docs_lookup(telemetry schema)" },
        ],
      },
    },
    {
      delay: 12950,
      type: "step",
      liveState: "tool_running",
      data: {
        stepIndex: 5,
        kind: "tool_result",
        matchedTool: "search_web",
        durationMs: 320,
        createdAt: tsAt(12.95),
        content: "SSE keepalive comments should flush periodically every 15s.",
      },
    },
    {
      delay: 14650,
      type: "step",
      liveState: "thinking",
      data: {
        stepIndex: 6,
        kind: "tool_result",
        matchedTool: "mcp_docs_lookup",
        durationMs: 140,
        createdAt: tsAt(14.65),
        content: "Matched telemetry schema v2.",
      },
    },
    {
      delay: 16150,
      type: "step",
      liveState: "tool_running",
      data: {
        stepIndex: 7,
        kind: "llm_turn",
        createdAt: tsAt(16.15),
        model: "gemini-4-neon-high",
        inputTokens: 1120,
        cacheReadTokens: 15600,
        outputTokens: 210,
        thinking: "Delegating race-condition audit to a subagent.",
        toolCalls: [{ name: "invoke_subagent", summary: "invoke_subagent(SSE Test Auditor)" }],
      },
    },
    {
      delay: 18050,
      type: "step",
      liveState: "thinking",
      data: {
        stepIndex: 8,
        kind: "tool_result",
        matchedTool: "invoke_subagent",
        durationMs: 1850,
        createdAt: tsAt(18.05),
        content: "Subagent verified no races under go test -race.",
      },
    },
    {
      delay: 18950,
      type: "step",
      liveState: "waiting_user",
      waitingReason: "question",
      data: {
        stepIndex: 9,
        kind: "llm_turn",
        createdAt: tsAt(18.95),
        model: "gemini-4-neon-high",
        inputTokens: 920,
        cacheReadTokens: 16200,
        outputTokens: 140,
        thinking: "Checking whether to run the full race detector suite before wrapping up.",
        toolCalls: [{ name: "ask_question", summary: "ask_question(Run go test -race?)" }],
      },
    },
    {
      delay: 21450,
      type: "step",
      liveState: "thinking",
      data: {
        stepIndex: 10,
        kind: "tool_result",
        matchedTool: "ask_question",
        durationMs: 2500,
        createdAt: tsAt(21.45),
        content: "A1: Yes, run full -race verification",
      },
    },
    {
      delay: 22750,
      type: "step",
      liveState: "idle",
      data: {
        stepIndex: 11,
        kind: "llm_turn",
        createdAt: tsAt(22.75),
        model: "gemini-4-neon-high",
        inputTokens: 640,
        cacheReadTokens: 16800,
        outputTokens: 280,
        content: "Added the SSE heartbeat test and verified all packages pass with -race.",
      },
    },
    {
      delay: 23250,
      type: "hook",
      liveState: "idle",
      data: { event: "Stop", terminationReason: "NO_TOOL_CALL", timestamp: tsAt(23.25) },
    },
  ];

  script.forEach((ev) => {
    const tid = setTimeout(() => {
      if (!state.simulating) return;
      setLiveState(ev.liveState, ev.waitingReason || "");
      if (ev.type === "step") {
        state.steps.push(ev.data);
        triggerStepAnimation(ev.data);
      } else {
        state.hooks.push(ev.data);
        triggerHookAnimation(ev.data);
      }
      renderHeader();
      renderWaterfall();
      renderTimeline();
    }, ev.delay);
    state.replayTimers.push(tid);
  });

  const endTid = setTimeout(() => {
    state.simulating = false;
    setSimulatingUI(false);
    setLiveState("idle");
  }, 23850);
  state.replayTimers.push(endTid);
}

// ---------------------------------------------------------------------------
// Controls & Helpers
// ---------------------------------------------------------------------------
function sessionProvider(s) {
  return s && s.provider === "codex" ? "codex" : "agy";
}

function matchesProviderFilter(provider) {
  return state.providerFilter === "all" || (provider || "agy") === state.providerFilter;
}

function filteredSessions() {
  return state.sessions.filter((s) => matchesProviderFilter(sessionProvider(s)));
}

function setAutoFollow(enabled) {
  state.autoFollow = Boolean(enabled);
  dom.followBtn.classList.toggle("is-active", state.autoFollow);
  dom.followBtn.setAttribute("aria-pressed", String(state.autoFollow));
}

function canAutoSwitch(targetId, targetProvider, urgent = false) {
  if (!state.autoFollow || !targetId || targetId === state.activeSessionId) return false;
  if (!matchesProviderFilter(targetProvider)) return false;
  if (urgent && state.liveState !== "waiting_user") return true;
  const now = performance.now();
  if (state.liveState !== "idle" && now - state.lastActiveEventAt < 5000) return false;
  return now - state.lastAutoSwitchAt >= 2000;
}

function applyProviderFilter(next, switchIfNeeded = true) {
  const valid = next === "agy" || next === "codex" ? next : "all";
  state.providerFilter = valid;
  try {
    localStorage.setItem("agy-pulse.provider", valid);
  } catch {
    // ignore storage errors
  }

  document.querySelectorAll(".agent-chip").forEach((btn) => {
    const active = btn.dataset.provider === valid;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-checked", String(active));
  });

  if (switchIfNeeded) {
    const cur = currentSession();
    const curMatches = cur && matchesProviderFilter(sessionProvider(cur));
    if (!curMatches) {
      const matching = filteredSessions();
      if (matching.length > 0) {
        selectSession(matching[0].id);
        return;
      }
      stopReplayAndSim();
      state.activeSessionId = "";
      setLiveState("idle");
      state.modelName = "—";
      state.steps = [];
      state.hooks = [];
      state.telemetry = null;
      state.lastActivityText =
        valid === "codex"
          ? "No Codex sessions discovered yet"
          : valid === "agy"
            ? "No AGY sessions discovered yet"
            : "No sessions discovered yet";
      renderAll();
      return;
    }
  }
  renderHeader();
}

document.querySelectorAll(".agent-chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    applyProviderFilter(btn.dataset.provider, true);
  });
});

applyProviderFilter(state.providerFilter, false);

dom.sessionSelect.addEventListener("change", (e) => {
  setAutoFollow(false);
  selectSession(e.target.value);
});

dom.followBtn.addEventListener("click", () => {
  setAutoFollow(!state.autoFollow);
});

dom.autoscrollBtn.addEventListener("click", () => {
  state.autoScroll = !state.autoScroll;
  dom.autoscrollBtn.classList.toggle("is-active", state.autoScroll);
  dom.autoscrollBtn.setAttribute("aria-pressed", String(state.autoScroll));
});

document.querySelectorAll(".filter-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".filter-tab").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    state.filter = btn.dataset.filter || "all";
    renderTimeline();
  });
});

dom.replayBtn.addEventListener("click", replayCurrentSession);
dom.simulateBtn.addEventListener("click", runSimulation);

// Audio Controls & Popover
const AUDIO_PRESET_LABELS = {
  telemetry: "Telemetry",
  ambient: "Ambient",
  notify: "Notify",
};

function renderAudioControls() {
  const a = audio.getState();
  const presetLabel = AUDIO_PRESET_LABELS[a.preset] || "Telemetry";
  if (dom.audioBtn) {
    dom.audioBtn.classList.toggle("is-active", a.enabled);
    dom.audioBtn.setAttribute("aria-pressed", String(a.enabled));
    const title = a.enabled ? `Audio FX: ${presetLabel} (click to mute)` : "Audio FX: Muted (click to enable)";
    dom.audioBtn.title = title;
    dom.audioBtn.setAttribute("aria-label", title);
  }
  if (dom.audioIconOff && dom.audioIconOn) {
    dom.audioIconOff.classList.toggle("is-hidden", a.enabled);
    dom.audioIconOn.classList.toggle("is-hidden", !a.enabled);
  }
  if (dom.audioStatusTag) {
    dom.audioStatusTag.textContent = a.enabled ? `On · ${presetLabel}` : `Muted · ${presetLabel}`;
    dom.audioStatusTag.classList.toggle("is-on", a.enabled);
  }
  if (dom.audioPopover) {
    dom.audioPopover.querySelectorAll("[data-audio-preset]").forEach((btn) => {
      const active = btn.dataset.audioPreset === a.preset;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });
  }
  const volPct = Math.round(a.volume * 100);
  if (dom.audioVolume) dom.audioVolume.value = String(volPct);
  if (dom.audioVolumeVal) dom.audioVolumeVal.textContent = `${volPct}%`;
  if (dom.audioWaitToggle) {
    dom.audioWaitToggle.classList.toggle("is-active", a.waitAlert);
    dom.audioWaitToggle.setAttribute("aria-pressed", String(a.waitAlert));
  }
}

function setMorePopoverOpen(open) {
  if (!dom.morePopover || !dom.moreMenuBtn) return;
  dom.morePopover.classList.toggle("is-hidden", !open);
  dom.moreMenuBtn.classList.toggle("is-open", open);
  dom.moreMenuBtn.setAttribute("aria-expanded", String(open));
}

function setAudioPopoverOpen(open) {
  if (!dom.audioPopover || !dom.audioMenuBtn) return;
  if (open) setMorePopoverOpen(false);
  dom.audioPopover.classList.toggle("is-hidden", !open);
  dom.audioMenuBtn.classList.toggle("is-open", open);
  dom.audioMenuBtn.setAttribute("aria-expanded", String(open));
}

renderAudioControls();

const unlockAudioOnGesture = () => {
  if (audio.getState().enabled) {
    audio.unlock();
  }
};
window.addEventListener("pointerdown", unlockAudioOnGesture, { passive: true });
window.addEventListener("keydown", unlockAudioOnGesture, { passive: true });
document.addEventListener("visibilitychange", () => {
  audio.setBackgrounded(document.hidden);
});

if (dom.audioBtn) {
  dom.audioBtn.addEventListener("click", () => {
    const next = !audio.getState().enabled;
    audio.setEnabled(next, { playCue: true });
    renderAudioControls();
  });
}

if (dom.audioMenuBtn) {
  dom.audioMenuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isClosed = dom.audioPopover && dom.audioPopover.classList.contains("is-hidden");
    setAudioPopoverOpen(Boolean(isClosed));
  });
}

if (dom.audioPopover) {
  dom.audioPopover.addEventListener("click", (e) => {
    const presetBtn = e.target.closest("[data-audio-preset]");
    if (presetBtn) {
      audio.setPreset(presetBtn.dataset.audioPreset);
      renderAudioControls();
      if (audio.getState().enabled) {
        audio.playPreview();
      }
    }
  });
}

if (dom.audioVolume) {
  dom.audioVolume.addEventListener("input", (e) => {
    const pct = Number(e.target.value);
    audio.setVolume(pct / 100);
    if (dom.audioVolumeVal) dom.audioVolumeVal.textContent = `${Math.round(pct)}%`;
  });
}

if (dom.audioTestBtn) {
  dom.audioTestBtn.addEventListener("click", () => {
    audio.playPreview();
  });
}

if (dom.audioWaitToggle) {
  dom.audioWaitToggle.addEventListener("click", () => {
    const next = !audio.getState().waitAlert;
    audio.setWaitAlertEnabled(next);
    renderAudioControls();
  });
}

if (dom.audioWaitTestBtn) {
  dom.audioWaitTestBtn.addEventListener("click", () => {
    audio.unlock().then((ok) => {
      if (ok) audio.playWaitingBeep({ force: true });
    });
  });
}

if (dom.livePill) {
  dom.livePill.addEventListener("click", () => {
    if (state.liveState !== "waiting_user") return;
    state.waitingDismissKey =
      state.waitingDismissKey === state.waitingEpisodeId ? 0 : state.waitingEpisodeId;
    syncWaitingAlert();
    renderHeader();
  });
}

if (dom.moreMenuBtn) {
  dom.moreMenuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isClosed = dom.morePopover && dom.morePopover.classList.contains("is-hidden");
    if (isClosed) setAudioPopoverOpen(false);
    setMorePopoverOpen(Boolean(isClosed));
  });
}

if (dom.moreReplayBtn) {
  dom.moreReplayBtn.addEventListener("click", () => {
    setMorePopoverOpen(false);
    replayCurrentSession();
  });
}

if (dom.moreSimulateBtn) {
  dom.moreSimulateBtn.addEventListener("click", () => {
    setMorePopoverOpen(false);
    runSimulation();
  });
}

document.addEventListener("click", (e) => {
  if (dom.audioPopover && !dom.audioPopover.classList.contains("is-hidden")) {
    if (dom.audioControl && !dom.audioControl.contains(e.target)) {
      setAudioPopoverOpen(false);
    }
  }
  if (dom.morePopover && !dom.morePopover.classList.contains("is-hidden")) {
    if (dom.moreControl && !dom.moreControl.contains(e.target)) {
      setMorePopoverOpen(false);
    }
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (dom.audioPopover && !dom.audioPopover.classList.contains("is-hidden")) {
      setAudioPopoverOpen(false);
    }
    if (dom.morePopover && !dom.morePopover.classList.contains("is-hidden")) {
      setMorePopoverOpen(false);
    }
  }
});

if (dom.themeBtn) {
  dom.themeBtn.addEventListener("click", () => {
    applyTheme(state.theme === "light" ? "dark" : "light");
  });
}
if (dom.llmStyleBar) {
  dom.llmStyleBar.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-llm-style]");
    if (btn) {
      applyLLMStyle(btn.dataset.llmStyle);
    }
  });
}

dom.canvas.addEventListener("pointerdown", (e) => {
  const rect = dom.canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const layout = getLayout(canvasW, canvasH);
  const llm = layout.llm;
  if (Math.hypot(x - llm.x, y - llm.y) <= llm.r * 1.7) {
    drag3D.dragging = true;
    drag3D.lastX = x;
    drag3D.lastY = y;
    drag3D.dragDist = 0;
    dom.canvas.setPointerCapture(e.pointerId);
    dom.canvas.style.cursor = "grabbing";
  }
});

dom.canvas.addEventListener("pointermove", (e) => {
  const rect = dom.canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;

  if (drag3D.dragging) {
    const dx = x - drag3D.lastX;
    const dy = y - drag3D.lastY;
    drag3D.dragDist += Math.hypot(dx, dy);
    drag3D.lastX = x;
    drag3D.lastY = y;
    drag3D.rotY += dx * 0.012;
    drag3D.rotX += dy * 0.012;
    drag3D.velY = dx * 0.008;
    drag3D.velX = dy * 0.008;
    return;
  }

  const layout = getLayout(canvasW, canvasH);
  const llm = layout.llm;
  if (Math.hypot(x - llm.x, y - llm.y) <= llm.r * 1.7) {
    dom.canvas.style.cursor = "grab";
  } else {
    dom.canvas.style.cursor = "default";
  }
});

const finishCanvasPointer = (e) => {
  if (!drag3D.dragging) return;
  const wasClick = drag3D.dragDist < 6;
  drag3D.dragging = false;
  if (dom.canvas.hasPointerCapture(e.pointerId)) {
    dom.canvas.releasePointerCapture(e.pointerId);
  }
  dom.canvas.style.cursor = "grab";

  if (wasClick) {
    const now = performance.now();
    state.llmThinkingUntil = now + 4500;
    state.lastActivityText = `Previewing ${shortModel(state.modelName)} thinking…`;
    triggerNeuralSurge(1.0);
    audio.playNeuralSurge();
    spawnParticleBurst("agy", "llm", COLORS.amber, 1, 0, 0.026, 2.4, {
      audioCue: { kind: "llm_impact", soft: true },
    });
    updateHudCaption();
  }
};

dom.canvas.addEventListener("pointerup", finishCanvasPointer);
dom.canvas.addEventListener("pointercancel", finishCanvasPointer);

function currentSession() {
  return state.sessions.find((s) => s.id === state.activeSessionId) || null;
}

function shortModel(name) {
  if (!name || name === "—") return "—";
  return name.replace(/^models\//, "");
}

function formatCompact(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return (num / 1_000_000).toFixed(2) + "M";
  if (num >= 1_000) return (num / 1_000).toFixed(1) + "k";
  return String(num);
}

function formatClock(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function hexAlpha(hex, alpha) {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

bootstrapAuthAndConnect();
