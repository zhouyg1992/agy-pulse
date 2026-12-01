// AGY Pulse — Client-side SSE telemetry, Canvas 2D topology & inspector

const VALID_LLM_STYLES = new Set(["pointcloud", "brain3d", "singularity", "reactor"]);
const DRAGGABLE_3D_STYLES = new Set(["pointcloud", "brain3d"]);
const savedLlmStyle = (() => {
  try {
    const v = localStorage.getItem("agy-pulse.llm-style") || "pointcloud";
    return VALID_LLM_STYLES.has(v) ? v : "pointcloud";
  } catch {
    return "pointcloud";
  }
})();

const savedTheme = (() => {
  try {
    return localStorage.getItem("agy-pulse.theme") === "light" ? "light" : "dark";
  } catch {
    return "dark";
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
  liveState: "idle",
  modelName: "—",
  simulating: false,
  replayTimers: [],
  activeTools: new Map(), // category -> { name, expiresAt }
  llmThinkingUntil: 0,
  llmStyle: savedLlmStyle,
  theme: savedTheme,
  lastActivityText: "Waiting for live agy activity…",
};

// DOM references
const dom = {
  livePill: document.getElementById("live-pill"),
  livePillText: document.getElementById("live-pill-text"),
  sessionSelect: document.getElementById("session-select"),
  followBtn: document.getElementById("follow-btn"),
  modelBadgeText: document.getElementById("model-badge-text"),
  contextBadge: document.getElementById("context-badge"),
  contextBadgeText: document.getElementById("context-badge-text"),
  hooksDot: document.getElementById("hooks-dot"),
  hooksBadgeText: document.getElementById("hooks-badge-text"),
  replayBtn: document.getElementById("replay-btn"),
  simulateBtn: document.getElementById("simulate-btn"),
  themeBtn: document.getElementById("theme-btn"),
  themeIconSun: document.getElementById("theme-icon-sun"),
  themeIconMoon: document.getElementById("theme-icon-moon"),
  themeBtnText: document.getElementById("theme-btn-text"),
  sseConnLabel: document.getElementById("sse-conn-label"),
  hudCaptionText: document.getElementById("hud-caption-text"),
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
    grid: "rgba(35, 43, 62, 0.35)",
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
    grid: "rgba(148, 163, 184, 0.24)",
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

  if (dom.themeIconSun && dom.themeIconMoon && dom.themeBtnText) {
    const isLight = next === "light";
    // Show Moon icon + "Dark" when currently in Light mode; show Sun icon + "Light" when in Dark mode
    dom.themeIconSun.classList.toggle("is-hidden", isLight);
    dom.themeIconMoon.classList.toggle("is-hidden", !isLight);
    dom.themeBtnText.textContent = isLight ? "Dark" : "Light";
  }

  try {
    localStorage.setItem("agy-pulse.theme", next);
  } catch {
    // ignore storage errors
  }
}

applyTheme(state.theme);

const SATELLITES = [
  { key: "FS", label: "FS" },
  { key: "SHELL", label: "SHELL" },
  { key: "WEB", label: "WEB" },
  { key: "SUBAGENT", label: "AGENT" },
  { key: "MCP", label: "MCP" },
];

function classifyTool(name) {
  const n = (name || "").toLowerCase();
  if (n.includes("file") || n.includes("dir") || n.includes("grep") || n.includes("find")) return "FS";
  if (n.includes("command") || n.includes("task") || n.includes("shell") || n.includes("exec")) return "SHELL";
  if (n.includes("web") || n.includes("search") || n.includes("browser") || n.includes("url")) return "WEB";
  if (n.includes("subagent") || n.includes("message") || n.includes("swarm")) return "SUBAGENT";
  return "MCP";
}

function getLayout(w, h) {
  const user = { x: w * 0.14, y: h * 0.5, r: Math.min(34, w * 0.048), label: "USER", sub: "Terminal" };
  const agy = { x: w * 0.45, y: h * 0.5, r: Math.min(44, w * 0.062), label: "AGY CORE", sub: "Orchestrator" };
  const llm = {
    x: w * 0.75,
    y: h * 0.39,
    r: Math.min(42, w * 0.056, h * 0.13),
    label: "LLM ENGINE",
    sub: shortModel(state.modelName),
  };
  const tool = {
    x: w * 0.77,
    y: h * 0.78,
    r: Math.min(35, w * 0.048, h * 0.11),
    label: "TOOL",
    sub: "Execution",
  };
  return { user, agy, llm, tool };
}

// ---------------------------------------------------------------------------
// LLM Engine Visual State & Precomputed Geometries
// ---------------------------------------------------------------------------
const neuralState = {
  activity: 0.1,
  spinAngle: 0,
  counterAngle: 0,
  spinSpeed: 0.004,
  lastFrameMs: 0,
  lastConduitPulse: 0,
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

function triggerNeuralSurge(count = 10) {
  neuralState.activity = Math.max(neuralState.activity, 0.95);
  const cyanChance = getLiveCacheRatio();
  if (brain3D && brain3D.nodes.length > 0) {
    for (let i = 0; i < Math.min(count, 10); i++) {
      const idx = Math.floor(Math.random() * brain3D.nodes.length);
      fire3DSynapse(idx, Math.random() < cyanChance ? COLORS.cyan : COLORS.amberHot);
    }
  }
}

// Precomputed sculpted twin-hemisphere 78-node 3D Brain for "3D Brain" mode
const brain3D = (() => {
  const outerCount = 64;
  const innerCount = 14;
  const nodes = [];
  const golden = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < outerCount; i++) {
    const y0 = 1 - (i / (outerCount - 1)) * 2;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const theta = golden * i;

    let x = Math.cos(theta) * r0;
    let y = y0;
    let z = Math.sin(theta) * r0;

    // Sculpt brain proportions: wider front-to-back, slightly flatter bottom, twin hemispheres
    x *= 1.08;
    y *= 0.86;
    z *= 1.18;

    const hemi = x >= 0 ? 1 : -1;
    // Subtle longitudinal midline fissure indent along top & front
    if (Math.abs(x) < 0.24 && y < 0.32) {
      y += 0.14 * (1 - Math.abs(x) / 0.24);
    }
    // Gentle hemisphere separation + organic cortical fold ripple
    x += hemi * 0.06;
    const fold = 1 + 0.055 * Math.sin(theta * 5 + y0 * 4);
    x *= fold;
    y *= fold;
    z *= fold;

    nodes.push({
      x,
      y,
      z,
      hemisphere: hemi,
      isCore: false,
      activation: 0,
      neighbors: [],
    });
  }

  // Deep sub-cortical & corpus-callosum bridge nodes linking left & right hemispheres
  for (let i = 0; i < innerCount; i++) {
    const y0 = 1 - ((i + 0.5) / innerCount) * 2;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const theta = golden * (i + 3);
    const shell = 0.44;
    const x = Math.cos(theta) * r0 * shell * 1.1;
    nodes.push({
      x,
      y: y0 * shell * 0.85,
      z: Math.sin(theta) * r0 * shell * 1.15,
      hemisphere: x >= 0 ? 1 : -1,
      isCore: true,
      activation: 0,
      neighbors: [],
    });
  }

  const edges = [];
  const seen = new Set();
  for (let i = 0; i < nodes.length; i++) {
    const cand = [];
    for (let j = 0; j < nodes.length; j++) {
      if (i === j) continue;
      const d = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y, nodes[i].z - nodes[j].z);
      if (d <= 0.62) cand.push({ j, d });
    }
    cand.sort((a, b) => a.d - b.d);
    const cap = nodes[i].isCore ? 5 : 4;
    for (let k = 0; k < Math.min(cap, cand.length); k++) {
      const j = cand[k].j;
      const a = Math.min(i, j);
      const b = Math.max(i, j);
      const key = `${a}-${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const eIdx = edges.length;
      edges.push({ a, b });
      nodes[a].neighbors.push({ eIdx, to: b });
      nodes[b].neighbors.push({ eIdx, to: a });
    }
  }

  return {
    nodes,
    edges,
    pulses: [],
    sparks: [],
    lastFire: 0,
  };
})();

function fire3DSynapse(fromIdx, color) {
  const n = brain3D.nodes[fromIdx];
  if (!n || n.neighbors.length === 0 || brain3D.pulses.length >= 44) return;
  n.activation = 1.0;
  const pick = n.neighbors[Math.floor(Math.random() * n.neighbors.length)];
  const edge = brain3D.edges[pick.eIdx];
  const cyanChance = getLiveCacheRatio();
  brain3D.pulses.push({
    eIdx: pick.eIdx,
    dir: edge.a === fromIdx ? 1 : -1,
    t: 0,
    speed: 0.06 + Math.random() * 0.036,
    color: color || (Math.random() < cyanChance ? COLORS.cyan : COLORS.amberHot),
    depth: 0,
    trail: [],
  });
}

// Precomputed 950-point Stippled 3D Point-Cloud Sphere for "Point Cloud" mode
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

// Precomputed accretion disk particles for "Singularity" mode
const singularityDisk = Array.from({ length: 78 }, (_, i) => ({
  radius: 1.08 + ((i * 19) % 78) / 78 * 1.18,
  angle: (i / 78) * Math.PI * 2 + (i % 3) * 0.4,
  speed: 0.02 + (1 / (1 + (i % 12) * 0.16)) * 0.045,
  size: 1.3 + (i % 4) * 0.55,
  isCyan: i % 4 === 0,
}));

// Precomputed 19 hexagonal honeycomb cells for "Reactor" mode
const reactorCells = (() => {
  const cells = [];
  for (let q = -2; q <= 2; q++) {
    for (let r = -2; r <= 2; r++) {
      if (Math.abs(q + r) <= 2) {
        const ring = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
        cells.push({
          x: Math.sqrt(3) * (q + r / 2),
          y: 1.5 * r,
          ring,
        });
      }
    }
  }
  return cells;
})();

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

function evalBezier(c, t) {
  const u = 1 - t;
  return {
    x: u * u * c.x0 + 2 * u * t * c.cx + t * t * c.x1,
    y: u * u * c.y0 + 2 * u * t * c.cy + t * t * c.y1,
  };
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

function spawnParticleBurst(fromKey, toKey, color, count = 6, bend = 0, speed = 0.022, size = 3.2) {
  const layout = getLayout(canvasW, canvasH);
  const from = layout[fromKey];
  const to = layout[toKey];
  if (!from || !to) return;
  const curve = edgeCurve(from, to, bend);
  for (let i = 0; i < count; i++) {
    particles.push({
      curve,
      t: -i * 0.09,
      speed: speed * (0.9 + Math.random() * 0.25),
      color,
      size: size * (0.85 + Math.random() * 0.35),
      targetKey: toKey,
      trail: [],
    });
  }
}

function spawnRipple(nodeKey, color) {
  const layout = getLayout(canvasW, canvasH);
  const node = layout[nodeKey];
  if (!node) return;
  ripples.push({
    x: node.x,
    y: node.y,
    r: node.r,
    maxR: node.r + 36,
    color,
    alpha: 0.75,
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

function drawConduit(ctx, c, activeGlow = 0, color = COLORS.border) {
  const approxLen = Math.hypot(c.cx - c.x0, c.cy - c.y0) + Math.hypot(c.x1 - c.cx, c.y1 - c.cy);
  const steps = Math.max(18, Math.floor(approxLen / 5.5));
  const lanes = [-3.5, 0, 3.5];
  const isActive = activeGlow > 0.05;
  const flowPhase = performance.now() * 0.012;

  ctx.save();

  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const pos = evalBezier(c, t);
    const { nx, ny } = evalBezierTangent(c, t);

    let wave = 0;
    if (isActive) {
      const w = Math.sin(t * Math.PI * 6 - flowPhase);
      wave = Math.max(0, w) * activeGlow;
    }

    const baseCol = isActive ? color : COLORS.dashIdle;
    const baseAlpha = isActive ? 0.24 + 0.52 * wave : 0.24;

    for (let li = 0; li < lanes.length; li++) {
      const off = lanes[li];
      const dx = pos.x + nx * off;
      const dy = pos.y + ny * off;
      const isHotDot = isActive && wave > 0.58 && (li === 1 || (i + li) % 2 === 0);
      const sz = isHotDot ? 2.1 : 1.5;

      ctx.fillStyle = isHotDot ? hexAlpha(COLORS.sparkCore, Math.min(0.95, 0.45 + 0.55 * wave)) : hexAlpha(baseCol, baseAlpha);
      ctx.fillRect(dx - sz * 0.5, dy - sz * 0.5, sz, sz);
    }
  }

  // Crisp directional chevron arrow at t = 0.52
  const mid = evalBezier(c, 0.52);
  const { tx, ty, nx, ny } = evalBezierTangent(c, 0.52);
  const arrowSize = isActive ? 4.4 : 3.6;
  ctx.beginPath();
  ctx.moveTo(mid.x + tx * arrowSize, mid.y + ty * arrowSize);
  ctx.lineTo(mid.x - tx * arrowSize * 0.7 + nx * arrowSize * 0.75, mid.y - ty * arrowSize * 0.7 + ny * arrowSize * 0.75);
  ctx.lineTo(mid.x - tx * arrowSize * 0.7 - nx * arrowSize * 0.75, mid.y - ty * arrowSize * 0.7 - ny * arrowSize * 0.75);
  ctx.closePath();
  ctx.fillStyle = hexAlpha(isActive ? color : COLORS.dashIdle, isActive ? 0.55 + 0.45 * activeGlow : 0.48);
  ctx.fill();

  ctx.restore();
}

function drawNode(ctx, node, accent, isHot, extraRingPhase = 0) {
  ctx.save();
  // Ambient aura when hot
  if (isHot) {
    const grad = ctx.createRadialGradient(node.x, node.y, node.r * 0.5, node.x, node.y, node.r * 1.9);
    grad.addColorStop(0, hexAlpha(accent, 0.25));
    grad.addColorStop(1, hexAlpha(accent, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.r * 1.9, 0, Math.PI * 2);
    ctx.fill();
  }

  // Concentric pulse ring + active counter-rotating spin rings
  if (extraRingPhase > 0) {
    const pulse = (Math.sin(extraRingPhase * 4) + 1) * 0.5;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.r + 7 + pulse * 8, 0, Math.PI * 2);
    ctx.strokeStyle = hexAlpha(accent, 0.42 - pulse * 0.25);
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (isHot) {
      for (let s = 0; s < 2; s++) {
        const a0 = extraRingPhase * 1.9 + s * Math.PI;
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.r + 5, a0, a0 + 1.05);
        ctx.strokeStyle = hexAlpha(accent, 0.78);
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      for (let s = 0; s < 2; s++) {
        const a1 = -extraRingPhase * 1.35 + s * Math.PI + 0.5;
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.r - 4, a1, a1 + 0.9);
        ctx.strokeStyle = hexAlpha(accent, 0.45);
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
  }

  // Node circle
  ctx.beginPath();
  ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.nodeBg;
  ctx.fill();
  ctx.lineWidth = isHot ? 2.2 : 1.4;
  ctx.strokeStyle = isHot ? accent : COLORS.borderIdle;
  ctx.stroke();

  // Inner ring
  ctx.beginPath();
  ctx.arc(node.x, node.y, node.r - 6, 0, Math.PI * 2);
  ctx.strokeStyle = hexAlpha(accent, isHot ? 0.4 : 0.14);
  ctx.lineWidth = 1;
  ctx.stroke();

  // Node title & subtitle
  ctx.fillStyle = COLORS.nodeText;
  ctx.font = "600 11px 'JetBrains Mono', monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(node.label, node.x, node.y - 4);

  ctx.fillStyle = isHot ? accent : COLORS.muted;
  ctx.font = "500 10px 'JetBrains Mono', monospace";
  ctx.fillText(node.sub || "", node.x, node.y + 11);
  ctx.restore();
}

function stepLLMKinetics(now, isThinking) {
  const dtMs = neuralState.lastFrameMs > 0 ? Math.min(50, Math.max(1, now - neuralState.lastFrameMs)) : 16.6;
  neuralState.lastFrameMs = now;
  const dtScale = dtMs / 16.667;

  const targetActivity = isThinking ? 1.0 : 0.1;
  neuralState.activity += (targetActivity - neuralState.activity) * (isThinking ? 0.16 : 0.045);

  const targetSpin = isThinking ? 0.115 : 0.009;
  neuralState.spinSpeed += (targetSpin - neuralState.spinSpeed) * (isThinking ? 0.14 : 0.04);
  neuralState.spinAngle += neuralState.spinSpeed * dtScale;
  neuralState.counterAngle += neuralState.spinSpeed * 1.15 * dtScale;

  if (!drag3D.dragging) {
    drag3D.rotY += drag3D.velY * dtScale;
    drag3D.rotX += drag3D.velX * dtScale;
    drag3D.velY *= 0.94;
    drag3D.velX *= 0.94;
  }
  drag3D.rotX = Math.max(-0.95, Math.min(0.95, drag3D.rotX));

  return dtScale;
}

function drawLLMLabel(ctx, llmNode, phase, isThinking, placement = "center", offsetY = 0) {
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

    // Line 3: Centered THINKING... pill below the text lines (or subtle rule when idle)
    if (isThinking) {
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

function drawLLMBrain3D(ctx, llmNode, now, isThinking) {
  const phase = now * 0.001;
  const act = neuralState.activity;
  const sphereR = llmNode.r * 1.48;
  const cyanChance = getLiveCacheRatio();

  // Continuous 3D synaptic firing while thinking
  const fireInterval = isThinking ? 38 + Math.random() * 26 : 850;
  if (now - brain3D.lastFire >= fireInterval) {
    brain3D.lastFire = now;
    if (isThinking) {
      const burst = Math.random() < 0.45 ? 2 : 1;
      for (let b = 0; b < burst; b++) {
        const idx = Math.floor(Math.random() * brain3D.nodes.length);
        fire3DSynapse(idx, null);
      }
    } else if (Math.random() < 0.45) {
      const idx = Math.floor(Math.random() * brain3D.nodes.length);
      fire3DSynapse(idx, COLORS.amber);
    }
  }

  const rotY = neuralState.spinAngle * 0.9 + drag3D.rotY;
  const rotX = 0.34 + Math.sin(phase * 0.7) * 0.18 + drag3D.rotX;
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const cosX = Math.cos(rotX);
  const sinX = Math.sin(rotX);

  const project3D = (x, y, z) => {
    const x1 = x * cosY - z * sinY;
    const z1 = x * sinY + z * cosY;
    const y2 = y * cosX - z1 * sinX;
    const z2 = y * sinX + z1 * cosX;
    const persp = 2.75 / (2.75 - z2);
    return {
      sx: llmNode.x + x1 * sphereR * persp,
      sy: llmNode.y + y2 * sphereR * persp,
      z: z2,
      persp,
    };
  };

  const proj = brain3D.nodes.map((n, idx) => {
    n.activation *= 0.92;
    const p = project3D(n.x, n.y, n.z);
    return {
      idx,
      sx: p.sx,
      sy: p.sy,
      z: p.z,
      persp: p.persp,
      act: n.activation,
      isCore: n.isCore,
      hemisphere: n.hemisphere,
    };
  });

  ctx.save();

  // 1. Volumetric sub-surface brain core glow
  const corePulse = 0.85 + 0.15 * Math.sin(phase * 4.5);
  const auraGrad = ctx.createRadialGradient(llmNode.x, llmNode.y, sphereR * 0.08, llmNode.x, llmNode.y, sphereR * 1.65);
  auraGrad.addColorStop(0, hexAlpha(COLORS.amberHot, (0.14 + 0.24 * act) * corePulse));
  auraGrad.addColorStop(0.32, hexAlpha(COLORS.amber, 0.12 + 0.20 * act));
  auraGrad.addColorStop(0.62, hexAlpha(COLORS.cyan, 0.05 + 0.12 * act));
  auraGrad.addColorStop(1, hexAlpha(COLORS.amber, 0));
  ctx.fillStyle = auraGrad;
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, sphereR * 1.65, 0, Math.PI * 2);
  ctx.fill();

  // Tilted 3D holographic equator ring (back half z < 0)
  const eqPts = 40;
  const eqTilt = 0.28;
  const drawEquatorHalf = (frontHalf) => {
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= eqPts; i++) {
      const a = (i / eqPts) * Math.PI * 2 + neuralState.spinAngle * 0.4;
      const ex = Math.cos(a) * 1.32;
      const ez = Math.sin(a) * 1.32;
      const ey = Math.sin(a) * eqTilt;
      const p = project3D(ex, ey, ez);
      const isFront = p.z >= 0;
      if (isFront !== frontHalf) {
        started = false;
        continue;
      }
      if (!started) {
        ctx.moveTo(p.sx, p.sy);
        started = true;
      } else {
        ctx.lineTo(p.sx, p.sy);
      }
    }
    ctx.strokeStyle = hexAlpha(COLORS.cyan, frontHalf ? 0.22 + 0.35 * act : 0.08 + 0.14 * act);
    ctx.lineWidth = frontHalf ? 1.2 : 0.8;
    ctx.stroke();
  };
  drawEquatorHalf(false);

  // 2. Edges sorted by average Z back-to-front
  const sortedEdges = brain3D.edges
    .map((e, i) => ({ e, i, z: (proj[e.a].z + proj[e.b].z) * 0.5 }))
    .sort((u, v) => u.z - v.z);

  for (const item of sortedEdges) {
    const pA = proj[item.e.a];
    const pB = proj[item.e.b];
    const depthAlpha = Math.max(0.14, (item.z + 1.2) * 0.48);
    const heat = Math.max(pA.act, pB.act);
    const bridge = pA.hemisphere !== pB.hemisphere;
    const baseCol = bridge ? COLORS.cyan : item.z > 0 ? COLORS.amber : COLORS.cyan;
    const alpha = (0.14 + 0.22 * act + 0.58 * heat) * depthAlpha;
    ctx.beginPath();
    ctx.moveTo(pA.sx, pA.sy);
    ctx.lineTo(pB.sx, pB.sy);
    ctx.strokeStyle = heat > 0.45 ? hexAlpha(COLORS.amberHot, Math.min(0.95, alpha)) : hexAlpha(baseCol, alpha);
    ctx.lineWidth = heat > 0.45 ? 1.65 : bridge ? 1.05 : 0.85;
    ctx.stroke();
  }

  // 3. 3D traveling synaptic pulses with fading 5-point trails
  for (let i = brain3D.pulses.length - 1; i >= 0; i--) {
    const pl = brain3D.pulses[i];
    pl.t += pl.speed * (1.1 + 0.7 * act);
    if (pl.t >= 1) {
      const edge = brain3D.edges[pl.eIdx];
      const dest = pl.dir === 1 ? edge.b : edge.a;
      brain3D.nodes[dest].activation = 1.0;

      const dp = proj[dest];
      brain3D.sparks.push({
        x: dp.sx,
        y: dp.sy,
        r: 2 * dp.persp,
        maxR: (10 + Math.random() * 5) * dp.persp,
        alpha: 0.85,
        color: pl.color,
      });

      if (pl.depth < 3 && act > 0.3 && Math.random() < 0.72) {
        fire3DSynapse(dest, pl.color);
        if (brain3D.pulses.length > 0) {
          brain3D.pulses[brain3D.pulses.length - 1].depth = pl.depth + 1;
        }
      }
      brain3D.pulses.splice(i, 1);
      continue;
    }

    const edge = brain3D.edges[pl.eIdx];
    const nA = brain3D.nodes[edge.a];
    const nB = brain3D.nodes[edge.b];
    const t = pl.dir === 1 ? pl.t : 1 - pl.t;
    const lx = nA.x + (nB.x - nA.x) * t;
    const ly = nA.y + (nB.y - nA.y) * t;
    const lz = nA.z + (nB.z - nA.z) * t;
    const pos = project3D(lx, ly, lz);

    pl.trail.push(pos);
    if (pl.trail.length > 5) pl.trail.shift();

    for (let j = 0; j < pl.trail.length; j++) {
      const tr = pl.trail[j];
      const frac = (j + 1) / pl.trail.length;
      ctx.beginPath();
      ctx.arc(tr.sx, tr.sy, 2.1 * tr.persp * frac, 0, Math.PI * 2);
      ctx.fillStyle = hexAlpha(pl.color, frac * 0.52);
      ctx.fill();
    }

    ctx.save();
    ctx.beginPath();
    ctx.arc(pos.sx, pos.sy, 2.4 * pos.persp, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.sparkCore;
    ctx.shadowColor = pl.color;
    ctx.shadowBlur = 10;
    ctx.fill();
    ctx.restore();
  }

  // 3D synaptic arrival sparks
  for (let i = brain3D.sparks.length - 1; i >= 0; i--) {
    const sp = brain3D.sparks[i];
    sp.r += 0.85;
    sp.alpha *= 0.86;
    if (sp.alpha < 0.04 || sp.r >= sp.maxR) {
      brain3D.sparks.splice(i, 1);
      continue;
    }
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
    ctx.strokeStyle = hexAlpha(sp.color, sp.alpha);
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }

  // 4. Neurons sorted back-to-front (colored dynamically by cache-hit ratio)
  const sortedNodes = [...proj].sort((a, b) => a.z - b.z);
  const cyanModulo = Math.max(2, Math.round(1 / cyanChance));
  for (const p of sortedNodes) {
    const front = Math.max(0.15, (p.z + 1.2) * 0.45);
    const col = p.isCore || p.idx % cyanModulo === 0 ? COLORS.cyan : COLORS.amber;
    const rad = (1.35 + front * 1.45 + p.act * 2.2) * p.persp * 0.88;

    if (p.act > 0.4) {
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, rad + 3.5 * p.act, 0, Math.PI * 2);
      ctx.strokeStyle = hexAlpha(col, p.act * 0.48 * front);
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(p.sx, p.sy, rad, 0, Math.PI * 2);
    ctx.fillStyle = p.act > 0.55 ? COLORS.sparkCore : hexAlpha(col, Math.min(1, (0.28 + 0.72 * front) * (0.45 + 0.55 * act)));
    ctx.fill();
  }

  // Tilted 3D holographic equator ring (front half z >= 0)
  drawEquatorHalf(true);

  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", sphereR + 20);
  ctx.restore();
}

function drawLLMSingularity(ctx, llmNode, now, isThinking, dtScale) {
  const phase = now * 0.001;
  const act = neuralState.activity;
  const coreR = llmNode.r * 0.78;
  const tilt = -0.31; // -18 deg
  const yScale = 0.36;
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);

  const diskPoint = (radius, angle) => {
    const lx = Math.cos(angle) * radius * llmNode.r;
    const ly = Math.sin(angle) * radius * llmNode.r * yScale;
    return {
      x: llmNode.x + lx * cosT - ly * sinT,
      y: llmNode.y + lx * sinT + ly * cosT,
      depth: Math.sin(angle), // < 0 is back half, >= 0 is front half
    };
  };

  // Advance accretion particles
  const speedMult = (0.35 + 2.2 * act) * dtScale;
  for (const p of singularityDisk) {
    p.angle += p.speed * speedMult;
    if (isThinking) {
      p.radius -= 0.004 * dtScale;
      if (p.radius < 0.88) {
        p.radius = 2.1 + Math.random() * 0.25;
      }
    }
  }

  ctx.save();

  // Outer gravitational lensing glow
  const lensGrad = ctx.createRadialGradient(llmNode.x, llmNode.y, coreR * 0.8, llmNode.x, llmNode.y, llmNode.r * 2.1);
  lensGrad.addColorStop(0, hexAlpha(COLORS.amber, 0.2 + 0.28 * act));
  lensGrad.addColorStop(0.45, hexAlpha(COLORS.cyan, 0.05 + 0.1 * act));
  lensGrad.addColorStop(1, hexAlpha(COLORS.amber, 0));
  ctx.fillStyle = lensGrad;
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, llmNode.r * 2.1, 0, Math.PI * 2);
  ctx.fill();

  // Twin polar relativistic jets perpendicular to the tilted disk
  if (act > 0.18) {
    const jetLen = llmNode.r * (1.2 + 0.9 * act + 0.12 * Math.sin(phase * 8));
    const jx = -sinT;
    const jy = cosT;
    for (const dir of [-1, 1]) {
      const grad = ctx.createLinearGradient(llmNode.x, llmNode.y, llmNode.x + jx * jetLen * dir, llmNode.y + jy * jetLen * dir);
      grad.addColorStop(0, hexAlpha(COLORS.cyan, 0.48 * act));
      grad.addColorStop(0.5, hexAlpha(COLORS.amber, 0.22 * act));
      grad.addColorStop(1, hexAlpha(COLORS.cyan, 0));
      ctx.beginPath();
      ctx.moveTo(llmNode.x - cosT * 5, llmNode.y - sinT * 5);
      ctx.lineTo(llmNode.x + jx * jetLen * dir, llmNode.y + jy * jetLen * dir);
      ctx.lineTo(llmNode.x + cosT * 5, llmNode.y + sinT * 5);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }
  }

  // Back half of accretion disk (depth < 0)
  for (const p of singularityDisk) {
    const pt = diskPoint(p.radius, p.angle);
    if (pt.depth >= 0) continue;
    const col = p.isCyan ? COLORS.cyan : COLORS.amber;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, p.size * 0.85, 0, Math.PI * 2);
    ctx.fillStyle = hexAlpha(col, 0.3 + 0.5 * act);
    ctx.fill();
  }

  // Event horizon pitch-black core + photon sphere rim
  ctx.save();
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, coreR, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.horizonBg;
  ctx.fill();
  ctx.lineWidth = isThinking ? 2.4 : 1.5;
  ctx.strokeStyle = isThinking ? COLORS.amberHot : COLORS.amber;
  ctx.shadowColor = COLORS.amber;
  ctx.shadowBlur = isThinking ? 16 : 6;
  ctx.stroke();
  ctx.restore();

  // Inner cyan cache photon ring
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, coreR + 4, neuralState.spinAngle, neuralState.spinAngle + Math.PI * 1.1);
  ctx.strokeStyle = hexAlpha(COLORS.cyan, 0.25 + 0.65 * act);
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Front half of accretion disk (depth >= 0) passing in front of black hole
  for (const p of singularityDisk) {
    const pt = diskPoint(p.radius, p.angle);
    if (pt.depth < 0) continue;
    const col = p.isCyan ? COLORS.cyan : COLORS.amberHot;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, p.size * (1 + 0.25 * act), 0, Math.PI * 2);
    ctx.fillStyle = hexAlpha(col, 0.55 + 0.45 * act);
    ctx.fill();
  }

  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", llmNode.r * 1.35 + 22);
  ctx.restore();
}

function drawLLMReactor(ctx, llmNode, now, isThinking) {
  const phase = now * 0.001;
  const act = neuralState.activity;
  const r = llmNode.r;

  ctx.save();

  // Outer energy aura
  const auraGrad = ctx.createRadialGradient(llmNode.x, llmNode.y, r * 0.3, llmNode.x, llmNode.y, r * 1.85);
  auraGrad.addColorStop(0, hexAlpha(COLORS.amber, 0.16 + 0.26 * act));
  auraGrad.addColorStop(0.6, hexAlpha(COLORS.cyan, 0.05 + 0.12 * act));
  auraGrad.addColorStop(1, hexAlpha(COLORS.amber, 0));
  ctx.fillStyle = auraGrad;
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, r * 1.85, 0, Math.PI * 2);
  ctx.fill();

  // Outer notched mechanical aperture ring (r + 15)
  const gearR = r + 15;
  const gearRot = neuralState.spinAngle * 0.85;
  for (let i = 0; i < 18; i++) {
    const a = gearRot + (i * Math.PI * 2) / 18;
    const span = 0.16;
    ctx.beginPath();
    ctx.arc(llmNode.x, llmNode.y, gearR, a - span * 0.5, a + span * 0.5);
    ctx.strokeStyle = i % 3 === 0 ? hexAlpha(COLORS.cyan, 0.3 + 0.65 * act) : hexAlpha(COLORS.amber, 0.2 + 0.55 * act);
    ctx.lineWidth = i % 3 === 0 ? 3.2 : 1.8;
    ctx.stroke();
  }

  // 6 pulsing capacitor blocks
  for (let c = 0; c < 6; c++) {
    const a = -neuralState.counterAngle * 0.75 + (c * Math.PI) / 3;
    const pulse = (Math.sin(phase * 6 - c) + 1) * 0.5;
    ctx.beginPath();
    ctx.arc(llmNode.x, llmNode.y, r + 6, a - 0.2, a + 0.2);
    ctx.strokeStyle = hexAlpha(c % 2 === 0 ? COLORS.amber : COLORS.cyan, 0.25 + 0.7 * act * (0.5 + 0.5 * pulse));
    ctx.lineWidth = 3.2;
    ctx.stroke();
  }

  // Reactor core shell
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, r, 0, Math.PI * 2);
  ctx.fillStyle = coreFill(0.90);
  ctx.fill();
  ctx.lineWidth = isThinking ? 2.2 : 1.4;
  ctx.strokeStyle = isThinking ? COLORS.amber : COLORS.borderIdle;
  ctx.stroke();

  // 19 hexagonal honeycomb cells charging in radial ripples
  const hexSize = r * 0.175;
  const waveRing = (neuralState.spinAngle * 1.4) % 3.2;
  for (const cell of reactorCells) {
    const cx = llmNode.x + cell.x * hexSize * 1.08;
    const cy = llmNode.y + cell.y * hexSize * 1.08;
    const dist = Math.abs(cell.ring - waveRing);
    const charge = Math.max(0, 1 - dist * 0.9) * act;
    const col = cell.ring === 0 ? COLORS.amberHot : cell.ring === 1 ? COLORS.amber : COLORS.cyan;

    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const ang = (k * Math.PI) / 3 + Math.PI / 6;
      const vx = cx + Math.cos(ang) * (hexSize * 0.86);
      const vy = cy + Math.sin(ang) * (hexSize * 0.86);
      if (k === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.fillStyle = hexAlpha(col, 0.08 + 0.45 * charge);
    ctx.fill();
    ctx.strokeStyle = hexAlpha(col, 0.22 + 0.7 * charge);
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", r + 34);
  ctx.restore();
}

function drawLLMPointCloud(ctx, llmNode, now, isThinking) {
  const phase = now * 0.001;
  const act = neuralState.activity;
  const sphereR = llmNode.r * 1.48;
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

  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", sphereR * 1.2 + 20);
  ctx.restore();
}

function drawLLMEngine(ctx, llmNode, now, isThinking) {
  const dtScale = stepLLMKinetics(now, isThinking);
  switch (state.llmStyle) {
    case "brain3d":
      drawLLMBrain3D(ctx, llmNode, now, isThinking);
      break;
    case "singularity":
      drawLLMSingularity(ctx, llmNode, now, isThinking, dtScale);
      break;
    case "reactor":
      drawLLMReactor(ctx, llmNode, now, isThinking);
      break;
    default:
      drawLLMPointCloud(ctx, llmNode, now, isThinking);
      break;
  }
}

function drawSatellites(ctx, toolNode, now) {
  const startAngle = -Math.PI * 0.42;
  const stepAngle = (Math.PI * 0.84) / (SATELLITES.length - 1);
  const orbitR = toolNode.r + 28;

  for (let i = 0; i < SATELLITES.length; i++) {
    const sat = SATELLITES[i];
    const ang = startAngle + i * stepAngle;
    const sx = toolNode.x + Math.cos(ang) * orbitR;
    const sy = toolNode.y + Math.sin(ang) * orbitR;
    const activeInfo = state.activeTools.get(sat.key);
    const isLit = activeInfo && activeInfo.expiresAt > now;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(toolNode.x + Math.cos(ang) * toolNode.r, toolNode.y + Math.sin(ang) * toolNode.r);
    ctx.lineTo(sx, sy);
    ctx.strokeStyle = isLit ? COLORS.emerald : COLORS.border;
    ctx.lineWidth = isLit ? 1.8 : 1;
    ctx.stroke();

    ctx.beginPath();
    ctx.roundRect(sx - 20, sy - 9, 40, 18, 4);
    ctx.fillStyle = isLit ? COLORS.satLitBg : COLORS.satBg;
    ctx.fill();
    ctx.strokeStyle = isLit ? COLORS.emerald : COLORS.satBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = isLit ? COLORS.emeraldText : COLORS.muted;
    ctx.font = "600 9px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(sat.label, sx, sy + 0.5);
    ctx.restore();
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
  const isThinking = state.liveState === "thinking" || state.llmThinkingUntil > now;
  const isToolRunning = state.liveState === "tool_running";

  if (isThinking && now - neuralState.lastConduitPulse > 360) {
    neuralState.lastConduitPulse = now;
    spawnParticleBurst("agy", "llm", COLORS.amber, 2, -26, 0.032, 2.6);
  }

  // Conduits
  drawConduit(ctx, edgeCurve(layout.user, layout.agy, 0), state.liveState !== "idle" ? 0.4 : 0, COLORS.cyan);
  drawConduit(ctx, edgeCurve(layout.agy, layout.llm, -26), isThinking ? 0.9 : 0, COLORS.amber);
  drawConduit(ctx, edgeCurve(layout.llm, layout.agy, -26), 0, COLORS.cyan);
  drawConduit(ctx, edgeCurve(layout.agy, layout.tool, 26), isToolRunning ? 0.9 : 0, COLORS.emerald);

  // Ripples
  for (let i = ripples.length - 1; i >= 0; i--) {
    const rp = ripples[i];
    rp.r += 1.4;
    rp.alpha *= 0.94;
    if (rp.alpha < 0.03 || rp.r >= rp.maxR) {
      ripples.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
    ctx.strokeStyle = hexAlpha(rp.color, rp.alpha);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  // Dot-Matrix Burst Particles (3-lane x 3-row illuminated packet clusters)
  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i];
    pt.t += pt.speed;
    if (pt.t > 1) {
      spawnRipple(pt.targetKey, pt.color);
      if (pt.targetKey === "llm") {
        triggerNeuralSurge(8);
      }
      particles.splice(i, 1);
      continue;
    }
    if (pt.t < 0) continue;

    const pos = evalBezier(pt.curve, pt.t);
    const { tx, ty, nx, ny } = evalBezierTangent(pt.curve, pt.t);
    const lanes = [-3.5, 0, 3.5];

    ctx.save();
    ctx.shadowColor = pt.color;
    ctx.shadowBlur = 7;

    for (let row = 0; row < 3; row++) {
      const backDist = row * 4.5;
      const rowAlpha = row === 0 ? 0.98 : row === 1 ? 0.68 : 0.34;
      const sz = row === 0 ? 2.4 : row === 1 ? 2.0 : 1.6;
      const rx = pos.x - tx * backDist;
      const ry = pos.y - ty * backDist;

      for (let li = 0; li < lanes.length; li++) {
        const off = lanes[li];
        const dx = rx + nx * off;
        const dy = ry + ny * off;
        const isHeadCenter = row === 0 && li === 1;
        ctx.fillStyle = isHeadCenter ? COLORS.sparkCore : hexAlpha(pt.color, rowAlpha);
        ctx.fillRect(dx - sz * 0.5, dy - sz * 0.5, sz, sz);
      }
    }
    ctx.restore();
  }

  // Nodes
  const phase = now * 0.001;
  drawNode(ctx, layout.user, COLORS.cyan, state.liveState === "active", 0);
  drawNode(ctx, layout.agy, COLORS.cyan, state.liveState !== "idle", state.liveState !== "idle" ? phase : 0);
  drawLLMEngine(ctx, layout.llm, now, isThinking);
  drawNode(ctx, layout.tool, COLORS.emerald, isToolRunning, isToolRunning ? phase : 0);

  drawSatellites(ctx, layout.tool, now);

  requestAnimationFrame(renderFrame);
}
requestAnimationFrame(renderFrame);

// ---------------------------------------------------------------------------
// Data & Animation Triggers
// ---------------------------------------------------------------------------
function triggerStepAnimation(step) {
  const now = performance.now();
  if (step.kind === "user_input") {
    state.llmThinkingUntil = now + 1800;
    state.lastActivityText = "Prompt sent to AGY orchestrator";
    spawnParticleBurst("user", "agy", COLORS.cyan, 6, 0, 0.025, 3.2);
    setTimeout(() => {
      spawnParticleBurst("agy", "llm", COLORS.amber, 7, -26, 0.022, 3.2);
    }, 220);
  } else if (step.kind === "llm_turn") {
    state.llmThinkingUntil = now + 1500;
    triggerNeuralSurge(10);
    const outCount = Math.max(4, Math.min(14, Math.round((step.outputTokens || 100) / 140)));
    const hasCache = (step.cacheReadTokens || 0) > 0;
    state.lastActivityText = hasCache
      ? `LLM response (${formatCompact(step.cacheReadTokens)} cached, ${formatCompact(step.outputTokens)} out)`
      : `LLM response (${formatCompact(step.outputTokens)} out)`;
    spawnParticleBurst("llm", "agy", hasCache ? COLORS.cyan : COLORS.amber, outCount, 26, 0.024, 3.3);

    if (step.toolCalls && step.toolCalls.length > 0) {
      step.toolCalls.forEach((tc, idx) => {
        const cat = classifyTool(tc.name);
        state.activeTools.set(cat, { name: tc.name, expiresAt: now + 2600 });
        setTimeout(() => {
          spawnParticleBurst("agy", "tool", COLORS.emerald, 5, 26 + (idx % 3) * 10, 0.026, 3.1);
        }, 160 + idx * 80);
      });
      state.lastActivityText = `Dispatching ${step.toolCalls.map((t) => t.name).slice(0, 3).join(", ")}`;
    } else {
      setTimeout(() => {
        spawnParticleBurst("agy", "user", COLORS.cyan, 6, 0, 0.025, 3.2);
      }, 250);
    }
  } else if (step.kind === "tool_result") {
    state.llmThinkingUntil = now + 1400;
    const cat = classifyTool(step.matchedTool);
    state.activeTools.set(cat, { name: step.matchedTool || "tool", expiresAt: now + 1800 });
    state.lastActivityText = `Tool ${step.matchedTool || "result"} returned → feeding back to LLM`;
    spawnParticleBurst("tool", "agy", COLORS.emerald, 5, -26, 0.025, 3.1);
    setTimeout(() => {
      spawnParticleBurst("agy", "llm", COLORS.amber, 5, -26, 0.022, 2.9);
    }, 210);
  }
  updateHudCaption();
}

function triggerHookAnimation(hook) {
  const now = performance.now();
  switch (hook.event) {
    case "PreInvocation":
      state.llmThinkingUntil = now + 4500;
      triggerNeuralSurge(12);
      state.lastActivityText = `Hook: invoking ${shortModel(hook.modelName || state.modelName)}…`;
      spawnParticleBurst("agy", "llm", COLORS.amber, 6, -26, 0.021, 3.1);
      break;
    case "PostToolUse": {
      const cat = classifyTool(hook.toolName);
      state.activeTools.set(cat, { name: hook.toolName || "tool", expiresAt: now + 2400 });
      state.lastActivityText = `Hook: ${hook.toolName || "tool"} completed`;
      spawnParticleBurst("tool", "agy", hook.error ? COLORS.coral : COLORS.emerald, 5, -26, 0.025, 3.1);
      break;
    }
    case "PostInvocation":
      state.llmThinkingUntil = now + 3500;
      state.lastActivityText = "Hook: feeding tool outputs back to LLM";
      spawnParticleBurst("agy", "llm", COLORS.amber, 5, -26, 0.022, 3.0);
      break;
    case "Stop":
      state.llmThinkingUntil = 0;
      state.lastActivityText = `Turn finished (${hook.terminationReason || "IDLE"})`;
      spawnParticleBurst("agy", "user", COLORS.cyan, 6, 0, 0.025, 3.2);
      break;
  }
  updateHudCaption();
}

// ---------------------------------------------------------------------------
// UI Rendering (XSS-safe DOM builders using textContent only)
// ---------------------------------------------------------------------------
function renderAll() {
  renderHeader();
  renderWaterfall();
  renderTimeline();
  updateHudCaption();
}

function renderHeader() {
  const sess = currentSession();
  const live = state.liveState || (sess ? sess.liveState : "idle") || "idle";
  dom.livePill.className = `status-pill state-${live}`;
  dom.livePillText.textContent = live.toUpperCase().replace("_", " ");

  const model = (sess && sess.model) || state.modelName || "—";
  state.modelName = model;
  dom.modelBadgeText.textContent = shortModel(model);

  const tel = state.telemetry || (sess && sess.telemetry);
  if (tel && typeof tel.contextUsedPct === "number") {
    dom.contextBadge.classList.remove("is-hidden");
    dom.contextBadgeText.textContent = `CTX ${tel.contextUsedPct.toFixed(1)}%`;
  } else {
    dom.contextBadge.classList.add("is-hidden");
  }

  dom.hooksDot.className = state.hooksInstalled ? "mini-dot is-on" : "mini-dot";
  dom.hooksBadgeText.textContent = state.hooksInstalled ? "Hooks + Transcript" : "Transcript Mode";

  // Rebuild session dropdown preserving selection
  const prevVal = state.activeSessionId;
  dom.sessionSelect.textContent = "";
  if (state.sessions.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No sessions discovered yet";
    dom.sessionSelect.appendChild(opt);
  } else {
    for (const s of state.sessions) {
      const opt = document.createElement("option");
      opt.value = s.id;
      const prefix = s.liveState !== "idle" ? `[${s.liveState.toUpperCase()}] ` : "";
      opt.textContent = `${prefix}${s.title || s.id.slice(0, 8)} (${s.stepCount})`;
      dom.sessionSelect.appendChild(opt);
    }
    dom.sessionSelect.value = prevVal;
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
function connectSSE() {
  const es = new EventSource("/api/events");

  es.onopen = () => {
    dom.sseConnLabel.textContent = "SSE Connected";
    dom.sseConnLabel.classList.add("is-connected");
  };

  es.onerror = () => {
    dom.sseConnLabel.textContent = "Reconnecting…";
    dom.sseConnLabel.classList.remove("is-connected");
  };

  es.addEventListener("snapshot", (e) => {
    const env = JSON.parse(e.data);
    const snap = env.data || {};
    state.hooksInstalled = Boolean(snap.hooksInstalled);
    state.sessions = snap.sessions || [];
    if (snap.activeSession && !state.simulating) {
      applySessionDetail(snap.activeSession);
    } else {
      renderAll();
    }
  });

  es.addEventListener("session_update", (e) => {
    const env = JSON.parse(e.data);
    const summary = env.data;
    if (!summary || !summary.id) return;
    upsertSessionSummary(summary);
    if (state.simulating) return;

    if (state.autoFollow && summary.liveState !== "idle" && summary.id !== state.activeSessionId) {
      selectSession(summary.id);
      return;
    }
    if (summary.id === state.activeSessionId) {
      state.liveState = summary.liveState || "idle";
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
    if (state.autoFollow && step.conversationId !== state.activeSessionId) {
      selectSession(step.conversationId);
      return;
    }
    if (step.conversationId !== state.activeSessionId) return;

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

function applySessionDetail(detail) {
  state.activeSessionId = detail.summary.id;
  state.liveState = detail.summary.liveState || "idle";
  state.modelName = detail.summary.model || "—";
  state.steps = detail.steps || [];
  state.hooks = detail.hooks || [];
  state.telemetry = detail.telemetry || detail.summary.telemetry || null;
  state.lastActivityText = detail.summary.lastActivity || "Synced session history";
  renderAll();
}

async function selectSession(id) {
  stopReplayAndSim();
  if (!id) return;
  try {
    const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
    if (!res.ok) return;
    const detail = await res.json();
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
function stopReplayAndSim() {
  for (const tid of state.replayTimers) {
    clearTimeout(tid);
  }
  state.replayTimers = [];
  if (state.simulating) {
    state.simulating = false;
    dom.simulateBtn.querySelector("span").textContent = "Simulate Loop";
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
  dom.simulateBtn.querySelector("span").textContent = "Stop Sim";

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
        content: "Inspect the server package and add an SSE heartbeat test.",
      },
    },
    {
      delay: 750,
      type: "hook",
      liveState: "thinking",
      data: { event: "PreInvocation", modelName: "gemini-4-neon-high", invocationNum: 1, timestamp: tsAt(0.75) },
    },
    {
      delay: 2450,
      type: "step",
      liveState: "tool_running",
      data: {
        stepIndex: 1,
        kind: "llm_turn",
        createdAt: tsAt(2.4),
        model: "gemini-4-neon-high",
        inputTokens: 14200,
        cacheReadTokens: 0,
        outputTokens: 310,
        thinking: "Locating server handlers and existing SSE tests before making edits.",
        toolCalls: [
          { name: "read_file", summary: "read_file(server.go)" },
          { name: "run_command", summary: "run_command(go test ./...)" },
        ],
      },
    },
    {
      delay: 3350,
      type: "step",
      liveState: "tool_running",
      data: {
        stepIndex: 2,
        kind: "tool_result",
        matchedTool: "read_file",
        durationMs: 42,
        createdAt: tsAt(3.3),
        content: "package server\n// NewHandler builds the HTTP router...",
      },
    },
    {
      delay: 3950,
      type: "step",
      liveState: "thinking",
      data: {
        stepIndex: 3,
        kind: "tool_result",
        matchedTool: "run_command",
        durationMs: 680,
        createdAt: tsAt(3.9),
        content: "ok   agy-pulse/internal/server   0.214s",
      },
    },
    {
      delay: 4450,
      type: "hook",
      liveState: "thinking",
      data: { event: "PreInvocation", modelName: "gemini-4-neon-high", invocationNum: 2, timestamp: tsAt(4.4) },
    },
    {
      delay: 6150,
      type: "step",
      liveState: "tool_running",
      data: {
        stepIndex: 4,
        kind: "llm_turn",
        createdAt: tsAt(6.1),
        model: "gemini-4-neon-high",
        inputTokens: 1850,
        cacheReadTokens: 14500,
        outputTokens: 490,
        thinking: "Prompt cache hit! Adding TestHeartbeat in server_test.go.",
        toolCalls: [{ name: "edit_file", summary: "edit_file(server_test.go)" }],
      },
    },
    {
      delay: 6950,
      type: "step",
      liveState: "thinking",
      data: {
        stepIndex: 5,
        kind: "tool_result",
        matchedTool: "edit_file",
        durationMs: 18,
        createdAt: tsAt(6.9),
        content: "Edited server_test.go successfully.",
      },
    },
    {
      delay: 8550,
      type: "step",
      liveState: "idle",
      data: {
        stepIndex: 6,
        kind: "llm_turn",
        createdAt: tsAt(8.5),
        model: "gemini-4-neon-high",
        inputTokens: 640,
        cacheReadTokens: 16800,
        outputTokens: 280,
        content: "Added the SSE heartbeat test and verified all packages pass with -race.",
      },
    },
    {
      delay: 9100,
      type: "hook",
      liveState: "idle",
      data: { event: "Stop", terminationReason: "NO_TOOL_CALL", timestamp: tsAt(9.1) },
    },
  ];

  script.forEach((ev) => {
    const tid = setTimeout(() => {
      if (!state.simulating) return;
      state.liveState = ev.liveState;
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
    dom.simulateBtn.querySelector("span").textContent = "Simulate Loop";
  }, 9600);
  state.replayTimers.push(endTid);
}

// ---------------------------------------------------------------------------
// Controls & Helpers
// ---------------------------------------------------------------------------
dom.sessionSelect.addEventListener("change", (e) => {
  selectSession(e.target.value);
});

dom.followBtn.addEventListener("click", () => {
  state.autoFollow = !state.autoFollow;
  dom.followBtn.classList.toggle("is-active", state.autoFollow);
  dom.followBtn.setAttribute("aria-pressed", String(state.autoFollow));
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
if (dom.themeBtn) {
  dom.themeBtn.addEventListener("click", () => {
    applyTheme(state.theme === "light" ? "dark" : "light");
  });
}

function applyLlmStyleButtons() {
  document.querySelectorAll(".style-chip").forEach((btn) => {
    const active = btn.dataset.style === state.llmStyle;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-checked", String(active));
  });
}

document.querySelectorAll(".style-chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    const style = btn.dataset.style;
    if (!VALID_LLM_STYLES.has(style)) return;
    state.llmStyle = style;
    try {
      localStorage.setItem("agy-pulse.llm-style", style);
    } catch {
      // ignore storage errors
    }
    applyLlmStyleButtons();
    const now = performance.now();
    state.llmThinkingUntil = now + 3200;
    state.lastActivityText = `LLM mode: ${btn.textContent} (previewing thinking)`;
    triggerNeuralSurge(12);
    spawnParticleBurst("agy", "llm", COLORS.amber, 6, -26, 0.025, 3.1);
    updateHudCaption();
  });
});

applyLlmStyleButtons();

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
    if (DRAGGABLE_3D_STYLES.has(state.llmStyle)) {
      dom.canvas.style.cursor = "grabbing";
    }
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
    if (DRAGGABLE_3D_STYLES.has(state.llmStyle)) {
      drag3D.rotY += dx * 0.012;
      drag3D.rotX += dy * 0.012;
      drag3D.velY = dx * 0.008;
      drag3D.velX = dy * 0.008;
    }
    return;
  }

  const layout = getLayout(canvasW, canvasH);
  const llm = layout.llm;
  if (Math.hypot(x - llm.x, y - llm.y) <= llm.r * 1.7) {
    dom.canvas.style.cursor = DRAGGABLE_3D_STYLES.has(state.llmStyle) ? "grab" : "pointer";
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
  dom.canvas.style.cursor = DRAGGABLE_3D_STYLES.has(state.llmStyle) ? "grab" : "pointer";

  if (wasClick) {
    const now = performance.now();
    state.llmThinkingUntil = now + 4500;
    state.lastActivityText = `Previewing ${shortModel(state.modelName)} thinking…`;
    triggerNeuralSurge(14);
    spawnParticleBurst("agy", "llm", COLORS.amber, 6, -26, 0.023, 3.1);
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

connectSSE();
